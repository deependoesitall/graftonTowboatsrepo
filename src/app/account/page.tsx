'use client';
// src/app/account/page.tsx
import { effectiveCatalogPrice } from '@/lib/catalog-price';
import { useState, useEffect, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Star, History, User, LogOut, Loader2, ShoppingCart,
  RotateCcw, ChevronRight, Save, Package, AlertTriangle, RefreshCw, Ship, PartyPopper
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import {
  isProfileComplete,
  missingProfileFields,
  namesFromUserMetadata,
  mergeGuestVesselIntoProfile,
} from '@/lib/customer-profile';
import { customerOrderStatus, customerShoppingProgress } from '@/lib/customer-order-status';
import { OrderStatusTimeline } from '@/components/order/OrderStatusTimeline';
import {
  getActiveBoat,
  orderMatchesActiveBoat,
  subscribeActiveBoat,
  type ActiveBoat,
} from '@/lib/active-boat';
import { BoatSwitcher } from '@/components/boat/BoatSwitcher';
import { showInHistory } from '@/lib/company-boats';
import { AuthModal } from '@/components/auth/AuthModal';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { CartBar } from '@/components/cart/CartBar';
import { createClient } from '@/lib/supabase/client';
import { getFavoriteProducts, removeFavorite } from '@/lib/favorites';
import { addToCart, saveCart, getCart, saveVesselInfo, getVesselInfo, saveCodPayments, clearCodPayments, type StoredCodPay } from '@/lib/cart';
import { formatCurrency, formatDate, formatQty, isWeighedLine, productDisplayName } from '@/lib/utils';
import { groceryBilledTotal, groceryHandlingFeeAmount } from '@/lib/grocery-handling-fee';
import { Product, Order, VESSEL_TYPES } from '@/types';
import { readCodPayments } from '@/lib/cod-payments';
import { useToast } from '@/hooks/use-toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';

/** Sinclair's grocery charges on the boat dashboard. Never the Grafton Towboat Services delivery fee. */
function SinclairCharges({ order }: { order: Order }) {
  const fee = groceryHandlingFeeAmount(order);
  const rung = order.register_total != null && Number.isFinite(Number(order.register_total));
  const delivered = order.status === 'fulfilled';
  return (
    <div className="mt-3 rounded-xl border border-brand-green/15 bg-white px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-brand-green/60 mb-1.5">
        Sinclair&apos;s charges
      </p>
      {rung ? (
        <>
          <div className="flex justify-between gap-3 text-xs text-brand-navy">
            <span>Register total</span>
            <span className="font-bold tabular-nums">{formatCurrency(Number(order.register_total))}</span>
          </div>
          {fee > 0 && (
            <div className="flex justify-between gap-3 text-xs text-amber-900 mt-1">
              <span>Handling fee</span>
              <span className="font-bold tabular-nums">{formatCurrency(fee)}</span>
            </div>
          )}
          <div className="flex justify-between gap-3 text-sm mt-1.5 pt-1.5 border-t border-brand-green/10">
            <span className="font-bold text-brand-navy">Grocery total</span>
            <span className="font-bold text-brand-navy tabular-nums">{formatCurrency(groceryBilledTotal(order))}</span>
          </div>
          {order.deck_register_total != null && (
            <div className="flex justify-between gap-3 text-xs text-teal-800 mt-1">
              <span>Deck — separate from groceries</span>
              <span className="font-bold tabular-nums">{formatCurrency(Number(order.deck_register_total))}</span>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-brand-green/70 leading-relaxed">
          The amount on this order is still the catalog estimate
          {order.subtotal != null ? ` (${formatCurrency(order.subtotal)})` : ''}.
          Sinclair&apos;s register total, and any handling fee, show here once the order is shopped.
        </p>
      )}
      {order.sinclairs_receipt_url && (
        <a href={order.sinclairs_receipt_url} target="_blank" rel="noreferrer"
          className="inline-block mt-2 text-xs font-bold text-brand-green underline underline-offset-2">
          Sinclair&apos;s register receipt
        </a>
      )}
      <p className="text-[10px] text-brand-green/50 mt-2 leading-snug">
        {delivered
          ? 'Delivered. The Grafton Towboat Services delivery charge was on the delivered email — it is not listed with Sinclair’s charges here.'
          : 'The Grafton Towboat Services delivery charge is not on this page. It goes out on the delivered email when Grafton Towboat Services marks the order delivered.'}
      </p>
    </div>
  );
}

function AccountContent() {
  const { user, loading, signOut, refreshProfile } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const { confirm: confirmDialog, dialog: confirmDialogEl } = useConfirm();
  // Default tab starts as orders; after profile hydrate we may switch to
  // profile when incomplete (unless ?order= deep-link — that always wins).
  const [tab, setTab] = useState<'orders' | 'favorites' | 'profile'>('orders');
  const [authOpen, setAuthOpen] = useState(false);
  // /account?signup=1 (the announcement email's button) opens straight to
  // the create-account form.
  const [signupLink, setSignupLink] = useState(false);
  const [profileHydrated, setProfileHydrated] = useState(false);
  const [defaultTabApplied, setDefaultTabApplied] = useState(false);

  // Past orders
  const [orders, setOrders] = useState<Order[]>([]);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [activeBoat, setActiveBoatState] = useState<ActiveBoat | null>(null);
  // More than one boat: Past orders shows the boat being ordered as, or all boats together.
  const [historyView, setHistoryView] = useState<'boat' | 'all'>('boat');
  const [victoryLap, setVictoryLap] = useState<{ vessel?: string; company?: string; count?: number } | null>(null);

  // Favorites
  const [favorites, setFavorites] = useState<Product[]>([]);
  const [favsLoading, setFavsLoading] = useState(false);

  // Profile — company + vessel are separate (mirrors admin / checkout).
  const [profile, setProfile] = useState({
    first_name: '',
    last_name: '',
    company_name: '',
    vessel_name: '',
    contact_name: '',
    phone: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  // Boats this login is a member of (company · boat) — read-only membership.
  // Preferred company/vessel for checkout autofill live in profile fields above.
  const [boatLinks, setBoatLinks] = useState<Array<{ company: string; boat: string; role: string; vesselId?: string }>>([]);

  useEffect(() => {
    if (loading || user) return;
    if (new URLSearchParams(window.location.search).get('signup') === '1') {
      setSignupLink(true);
      setAuthOpen(true);
    }
  }, [loading, user]);

  // Only trigger data loading once we're sure user is logged in
  useEffect(() => {
    if (loading) return;
    if (!user) return; // just show the sign-in prompt — don't auto-open modal
    loadOrders();
    loadFavorites();
    loadProfile();
    loadBoatLinks();
    setActiveBoatState(getActiveBoat());
    // Guest → account victory: OAuth/email signup just claimed an order
    try {
      const raw = sessionStorage.getItem('gts_guest_victory');
      if (raw) {
        const v = JSON.parse(raw);
        sessionStorage.removeItem('gts_guest_victory');
        setVictoryLap({
          vessel: v.vessel || '',
          company: v.company || '',
          count: 1,
        });
      }
    } catch { /* fine */ }
  }, [user, loading]);

  useEffect(() => subscribeActiveBoat((b) => {
    setActiveBoatState(b);
  }), []);

  // Confirmation email deep-link: /account?order=<id> → always Past Orders.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = new URLSearchParams(window.location.search).get('order');
    if (!id) return;
    setTab('orders');
    setExpandedOrderId(id);
    setDefaultTabApplied(true); // honor deep-link over incomplete-profile default
  }, [user]);

  // Profile-first for incomplete profiles (new Google cooks, empty profiles).
  // Returning users with a complete profile keep Past Orders as the default.
  useEffect(() => {
    if (!user || !profileHydrated || defaultTabApplied) return;
    if (typeof window !== 'undefined') {
      const id = new URLSearchParams(window.location.search).get('order');
      if (id) {
        setDefaultTabApplied(true);
        return;
      }
    }
    if (!isProfileComplete(profile)) {
      setTab('profile');
    }
    setDefaultTabApplied(true);
  }, [user, profileHydrated, defaultTabApplied, profile]);

  // ⚠️ ORDER HISTORY COMES FROM THE SERVER, NOT FROM RLS.
  //
  // This used to select from `orders` directly and trust row-level security to
  // hide other people's rows. The catch is that RLS hiding a row that IS yours
  // — a missing user_id, a boat not linked yet, a policy migration not run —
  // looks exactly like having no orders, so the page confidently told people
  // who had just checked out that they had never ordered.
  //
  // /api/customer/orders decides what "yours" means in one place (own orders,
  // your boat's orders, orders placed with your email), repairs unstamped rows
  // while it is there, and returns a real error when something actually breaks.
  async function loadOrders() {
    setOrdersLoading(true);
    setOrdersError(null);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Your session expired. Please sign in again.');

      const res = await fetch('/api/customer/orders', {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'We could not load your orders just now.');
      }
      const body = await res.json();
      const list = (body.orders as Order[]) || [];
      setOrders(list);
      if ((body.claimed || 0) > 0) {
        setVictoryLap(prev => prev || { count: body.claimed });
      }
    } catch (err) {
      // Deliberately NOT falling back to an empty list — see above.
      setOrders([]);
      setOrdersError(err instanceof Error ? err.message : 'We could not load your orders just now.');
    } finally {
      setOrdersLoading(false);
    }
  }

  async function loadFavorites() {
    setFavsLoading(true);
    try {
      setFavorites(await getFavoriteProducts());
    } catch {
      setFavorites([]);
    } finally {
      setFavsLoading(false);
    }
  }


  async function loadBoatLinks() {
    try {
      const supabase = createClient();
      const { data } = await supabase
        .from('vessel_members')
        .select('role, vessel_id, vessel:vessels(id, name, company:companies(name))');
      const rows = (data || []).map((row: any) => ({
        role: row.role || 'cook',
        boat: row.vessel?.name || '',
        company: row.vessel?.company?.name || '',
        vesselId: String(row.vessel_id || row.vessel?.id || '') || undefined,
      })).filter((r: any) => r.boat);
      setBoatLinks(rows);
    } catch {
      setBoatLinks([]);
    }
  }
  async function loadProfile() {
    try {
      const supabase = createClient();
      const { data } = await supabase.from('customer_profiles').select('*').maybeSingle();

      // Start from DB row (or empty), then layer Google metadata + guest vessel_info
      // only into fields that are still blank — never clobber a saved value.
      let next = {
        first_name: data?.first_name || '',
        last_name: data?.last_name || '',
        company_name: data?.company_name || '',
        vessel_name: data?.vessel_name || '',
        contact_name: data?.contact_name || '',
        phone: data?.phone || '',
      };

      // Google OAuth often lands with an empty customer_profiles row; names live
      // on user.user_metadata (given_name / family_name / full_name).
      const fromGoogle = namesFromUserMetadata(user?.user_metadata as Record<string, unknown> | undefined);
      if (!next.first_name.trim() && fromGoogle.first_name) next.first_name = fromGoogle.first_name;
      if (!next.last_name.trim() && fromGoogle.last_name) next.last_name = fromGoogle.last_name;

      // Guest → account: cart vessel_info from the order they just placed.
      next = mergeGuestVesselIntoProfile(next, getVesselInfo());

      // If membership already links a boat and preferred company/vessel are still
      // empty, seed from the first linked boat (they can edit before saving).
      // boatLinks may not be loaded yet — seed is applied in a follow-up effect.

      setProfile(next);

      // Persist soft merges (Google name / guest vessel) when the DB row was empty
      // for those fields, so checkout autofill works even if they leave without
      // clicking Save. Only upsert when we actually filled something blank.
      const filledSomething =
        (!data?.first_name && !!next.first_name) ||
        (!data?.last_name && !!next.last_name) ||
        (!data?.company_name && !!next.company_name) ||
        (!data?.vessel_name && !!next.vessel_name) ||
        (!data?.contact_name && !!next.contact_name) ||
        (!data?.phone && !!next.phone);
      if (user && filledSomething) {
        const { error } = await supabase.from('customer_profiles').upsert({
          user_id: user.id,
          ...next,
        });
        if (!error) {
          const existing = getVesselInfo();
          saveVesselInfo({
            ...existing,
            company_name: next.company_name || existing.company_name,
            vessel_name: next.vessel_name || existing.vessel_name,
            contact_name: next.contact_name || existing.contact_name,
            phone: next.phone || existing.phone,
          });
          await refreshProfile();
        }
      }
    } catch {
      // no profile yet — still try Google + guest prefills
      const fromGoogle = namesFromUserMetadata(user?.user_metadata as Record<string, unknown> | undefined);
      const merged = mergeGuestVesselIntoProfile({
        first_name: fromGoogle.first_name,
        last_name: fromGoogle.last_name,
        company_name: '',
        vessel_name: '',
        contact_name: '',
        phone: '',
      }, getVesselInfo());
      setProfile(merged);
    } finally {
      setProfileHydrated(true);
    }
  }

  // When vessel_members links boats and preferred company/vessel are still blank,
  // seed from the first linked boat (read-only list stays; fields remain editable).
  useEffect(() => {
    if (!profileHydrated || boatLinks.length === 0) return;
    setProfile(p => {
      if ((p.company_name || '').trim() && (p.vessel_name || '').trim()) return p;
      const first = boatLinks[0];
      return {
        ...p,
        company_name: (p.company_name || '').trim() || first.company || '',
        vessel_name: (p.vessel_name || '').trim() || first.boat || '',
      };
    });
  }, [boatLinks, profileHydrated]);

  async function saveProfile() {
    if (!user) return;
    setSavingProfile(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('customer_profiles').upsert({ user_id: user.id, ...profile });
      if (error) throw error;
      // Keep local cart vessel_info in sync so checkout autofills company + vessel.
      const existing = getVesselInfo();
      saveVesselInfo({
        ...existing,
        company_name: profile.company_name,
        vessel_name: profile.vessel_name,
        contact_name: profile.contact_name,
        phone: profile.phone,
      });
      await refreshProfile();
      toast({ title: 'Profile saved', variant: 'success', duration: 2000 });
    } catch (err: any) {
      toast({ title: 'Could not save profile', description: err?.message || 'Please try again', variant: 'destructive', duration: 3000 });
    } finally {
      setSavingProfile(false);
    }
  }

  /**
   * REPEAT ORDER — brings back the LINES AND THE HEADER.
   *
   * It used to copy line items and nothing else, so the one button whose whole
   * promise is "same as last time" still made a returning captain retype the
   * company, vessel, captain, captain's mobile, vessel email, terminal and
   * delivery method. Every one of those is already snapshotted on the order
   * being repeated — the data was sitting right there, unused.
   *
   * Three other things it got wrong:
   *
   *   · paid_by was HARDCODED to 'vessel', so repeating an order silently
   *     moved every COD line onto the company invoice. A crew member's
   *     personal Tylenol became the boat's, and nothing said so.
   *   · cod_name went with it, losing even the record of whose item it was.
   *   · The toast counted order.items — including the service lines it had
   *     just filtered out — so it reported adding more than it added.
   */
  async function repeatOrder(order: Order) {
    // Services are deliberately not repeated: a parts pickup or a package
    // delivery is a one-off errand, not a standing order.
    const lines = order.items.filter(i => i.item_type !== 'service');
    const droppedServices = order.items.length - lines.length;

    if (lines.length === 0) {
      toast({
        title: 'Nothing to repeat',
        description: `Order ${order.order_number} has no grocery or supply lines.`,
      });
      return;
    }

    // REPLACE, DON'T MERGE. addToCart() adds quantities for a product already
    // in the cart, so repeating on top of an existing cart silently doubled
    // everything. And now that paid_by is preserved, a merge could also fold a
    // COD line into a vessel line and move it onto the company bill.
    const existing = getCart();
    if (existing.length > 0) {
      const ok = await confirmDialog({
        title: 'Replace your current cart?',
        message: `Repeating ${order.order_number} brings back ${lines.length} item${lines.length !== 1 ? 's' : ''}. `
          + `Your cart has ${existing.length} right now — ${existing.length === 1 ? 'it' : 'they'} will be removed.`,
        danger: true,
      });
      if (!ok) return;
    }

    // Live catalog prices — past-order unit_price is a snapshot and goes stale.
    // Batch-fetch products by id; active+available lines get current price/desc/
    // image/pkg/uom/category. Missing / inactive / unavailable / write-ins keep
    // the last known description + unit_price so the line doesn't vanish.
    const ids = Array.from(
      new Set(
        lines
          .map(i => i.product_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );

    type LiveProduct = {
      id: string;
      price: number;
      description: string;
      details?: string | null;
      category: string;
      pkg_size: string | null;
      uom: string | null;
      image_url: string | null;
      is_active: boolean | null;
      is_available: boolean | null;
    };
    const liveById = new Map<string, LiveProduct>();

    if (ids.length > 0) {
      const supabase = createClient();
      const CHUNK = 100;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        const { data } = await supabase
          .from('products')
          .select('id, price, regular_price, sale_start_date, sale_finish_date, description, details, category, pkg_size, uom, image_url, is_active, is_available')
          .in('id', chunk);
        for (const row of (data || []) as LiveProduct[]) {
          liveById.set(row.id, row);
        }
      }
    }

    let staleCount = 0;
    saveCart(lines.map(item => {
      const live = item.product_id ? liveById.get(item.product_id) : undefined;
      const usable =
        !!live &&
        live.is_active !== false &&
        live.is_available !== false;

      if (usable && live) {
        return {
          product_id: item.product_id,
          description: productDisplayName(live),
          category: live.category,
          pkg_size: live.pkg_size,
          uom: live.uom,
          price: effectiveCatalogPrice(live).price,
          quantity: item.quantity,
          image_url: live.image_url,
          // Who was paying stays who was paying.
          paid_by: item.paid_by ?? 'vessel',
          cod_name: item.cod_name ?? '',
        };
      }

      if (item.product_id) staleCount += 1;
      return {
        product_id: item.product_id,
        description: item.description,
        category: item.category,
        pkg_size: item.pkg_size,
        uom: item.uom,
        price: item.unit_price,
        quantity: item.quantity,
        image_url: item.image_url,
        // Who was paying stays who was paying.
        paid_by: item.paid_by ?? 'vessel',
        cod_name: item.cod_name ?? '',
      };
    }));

    // —— The header ————————————————————————————————————————————————————————
    //
    // Restored from the order's own snapshot. The API stores vessel_type
    // resolved to a plain string, so a custom type has to be unpacked back into
    // Other + the free-text field or the select lands on nothing.
    const ext = (order.extended_info || {}) as Record<string, string>;
    const knownType = (VESSEL_TYPES as readonly string[]).includes(order.vessel_type || '');

    saveVesselInfo({
      ...getVesselInfo(),
      company_name:  order.company_name   || '',
      po_number:     order.po_number      || '',
      contact_name:  order.contact_name   || '',
      phone:         order.phone          || '',
      email:         order.customer_email || '',
      vessel_name:   order.vessel_name    || '',
      vessel_type:       knownType ? (order.vessel_type || '') : (order.vessel_type ? 'Other' : ''),
      vessel_type_other: knownType ? '' : (order.vessel_type || ''),
      captain_name:  order.captain_name   || '',
      captain_phone: order.captain_phone  || '',
      vessel_email:  order.vessel_email   || '',
      order_contact_name:  ext.order_contact_name  || '',
      order_contact_title: ext.order_contact_title || '',
      order_contact_phone: ext.order_contact_phone || '',
      order_contact_email: ext.order_contact_email || '',
      terminal_name:   order.terminal_name   || '',
      delivery_method: order.delivery_method || '',
      approach_side:   order.approach_side   || '',
      vhf_channel:     order.vhf_channel     || '',

      // ⚠️ EVERYTHING BELOW IS PER-TRIP AND MUST COME BACK BLANK.
      //
      // A stale arrival date is worse than an empty one: an empty field is
      // caught by validation, while a plausible-looking old date gets submitted
      // and the van turns up for a boat that left last week. Same for a crew
      // change that already happened, and notes about a different run.
      arrival_date: '', arrival_time: '',
      secondary_terminal_name: '', secondary_arrival_date: '',
      secondary_arrival_time: '', secondary_delivery_method: '',
      crew_change: 'no', crew_change_notes: '', crew_arriving: '', crew_departing: '',
      notes: '', eta: '',
    });

    // —— Who pays, per person ——————————————————————————————————————————————
    //
    // Restored from the same snapshot. A boat's crew settle the same way most
    // weeks — Amber by Venmo, Andy by card — so asking again, including for the
    // Venmo handle, is exactly the retyping this button is supposed to remove.
    // The form still shows each choice and still validates it; nothing is
    // submitted on their behalf.
    const storedPay = readCodPayments(order.extended_info);
    if (storedPay.length > 0) {
      const map: Record<string, StoredCodPay> = {};
      storedPay.forEach(p => {
        if (p.method === 'venmo' || p.method === 'cashapp' || p.method === 'credit_card') {
          map[p.name] = { method: p.method, handle: p.handle, phone: p.phone, time: p.contact_time };
        }
      });
      saveCodPayments(map);
    } else {
      // An older order carries no per-person record. Better an empty form than
      // one quietly prefilled from whoever ordered last.
      clearCodPayments();
    }

    const staleNote = staleCount > 0
      ? ` ${staleCount} item${staleCount !== 1 ? 's' : ''} kept last-known price (missing or unavailable in catalog).`
      : '';
    toast({
      title: `${lines.length} item${lines.length !== 1 ? 's' : ''} added to cart`,
      description: (droppedServices > 0
        ? `From ${order.order_number}. ${droppedServices} service line${droppedServices !== 1 ? 's' : ''} not repeated — add those again if you need them.`
        : `From ${order.order_number}. Vessel and delivery details are filled in — just set the date and time.`) + staleNote,
      variant: 'success',
    });
    router.push('/order');
  }

  function favToCart(p: Product) {
    addToCart({
      product_id: p.id, description: productDisplayName(p), category: p.category,
      pkg_size: p.pkg_size, uom: p.uom, price: p.price, quantity: 1,
      image_url: p.image_url, paid_by: 'vessel',
    });
    toast({ title: 'Added to cart', description: productDisplayName(p), variant: 'success', duration: 1500 });
  }

  // Show loading screen while auth resolves
  if (loading) return (
    <div className="min-h-screen">
      <SiteHeader />
    </div>
  );

  if (!user) return (
    <div className="min-h-screen">
      <SiteHeader />
      <div className="max-w-md mx-auto px-4 py-20 text-center">
        <div className="w-14 h-14 bg-brand-green/10 rounded-full flex items-center justify-center mx-auto mb-4">
          <User className="w-7 h-7 text-brand-green" />
        </div>
        <h1 className="gts-heading text-2xl mb-2">My Account</h1>
        <p className="text-brand-green/60 text-sm mb-6">
          Sign in to view your past orders, favorites, and saved vessel info.
        </p>
        <button onClick={() => setAuthOpen(true)} className="btn-primary">Sign In / Create Account</button>
        <p className="mt-4">
          <Link href="/catalog" className="text-brand-orange text-sm font-bold hover:underline">
            Continue as guest →
          </Link>
        </p>
      </div>
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} defaultMode={signupLink ? 'signup' : 'signin'} />
    </div>
  );

  const tabs = [
    { key: 'orders' as const, label: 'Past Orders', icon: History },
    { key: 'favorites' as const, label: 'Favorites', icon: Star },
    { key: 'profile' as const, label: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen pb-28">
      <SiteHeader />
      <div className="max-w-3xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="gts-heading text-2xl">My Account</h1>
            <p className="text-brand-green/60 text-sm">{user.email}</p>
          </div>
          <button onClick={async () => { await signOut(); router.push('/catalog'); }}
            className="flex items-center gap-1.5 text-sm text-brand-green/60 hover:text-brand-green font-semibold transition-colors">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>

        {boatLinks.length > 1 && (
          <div className="mb-4">
            <BoatSwitcher
              variant="panel"
              onChanged={(b) => {
                setActiveBoatState(b);
                setProfile(p => ({
                  ...p,
                  company_name: b.company || p.company_name,
                  vessel_name: b.boat || p.vessel_name,
                }));
              }}
            />
          </div>
        )}
        {boatLinks.length === 1 && (
          <div className="mb-4 rounded-xl border border-brand-gold/20 bg-brand-sand/40 px-4 py-2.5 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wide text-brand-green/50 mb-0.5">Your boat</p>
            <p className="font-semibold text-brand-navy">
              {boatLinks[0].company || 'Company'} · {boatLinks[0].boat}
              <span className="ml-2 text-xs font-normal text-brand-green/50 capitalize">{boatLinks[0].role}</span>
            </p>
          </div>
        )}

        {/* Soft nudge — only while incomplete; gated by saved fields via isProfileComplete */}
        {profileHydrated && !isProfileComplete(profile) && (
          <div className="mb-4 rounded-xl border border-brand-orange/25 bg-brand-orange/5 px-4 py-3 flex gap-3 items-start">
            <div className="w-9 h-9 rounded-full bg-brand-orange/10 flex items-center justify-center shrink-0 mt-0.5">
              <Ship className="w-4 h-4 text-brand-orange" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-brand-navy text-sm">Finish this so checkout autofills</p>
              <p className="text-sm text-brand-green/70 leading-relaxed mt-0.5">
                A quick save of your name, company, and vessel means the next order form
                fills itself in — no retyping on the river. You can keep browsing; this
                is just a friendly reminder
                {missingProfileFields(profile).length > 0
                  ? <> (still need {missingProfileFields(profile).join(', ')})</>
                  : null}.
              </p>
              {tab !== 'profile' && (
                <button
                  type="button"
                  onClick={() => setTab('profile')}
                  className="mt-2 text-xs font-bold uppercase tracking-wide text-brand-orange hover:underline"
                >
                  Open Profile →
                </button>
              )}
            </div>
          </div>
        )}

        {victoryLap && (
          <div className="mb-4 rounded-xl border border-brand-orange/30 bg-gradient-to-br from-white to-brand-yellow/20 px-4 py-3.5 flex gap-3 items-start">
            <div className="w-10 h-10 rounded-full bg-brand-orange/10 flex items-center justify-center shrink-0">
              <PartyPopper className="w-5 h-5 text-brand-orange" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-brand-navy text-sm">Order saved to your account</p>
              <p className="text-sm text-brand-green/70 leading-relaxed mt-0.5">
                {[victoryLap.company, victoryLap.vessel].filter(Boolean).join(' · ') || 'Your guest order'}
                {' '}is on Past Orders
                {victoryLap.count && victoryLap.count > 1 ? ` (${victoryLap.count} linked)` : ''}.
                Finish Profile if anything&rsquo;s still blank — checkout will autofill next time.
              </p>
              <button
                type="button"
                onClick={() => setVictoryLap(null)}
                className="mt-1.5 text-[11px] font-bold uppercase tracking-wide text-brand-orange hover:underline"
              >
                Got it
              </button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-white/70 rounded-xl p-1 mb-6 border border-brand-green/10">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wide transition-colors ${
                tab === key ? 'bg-brand-green text-white' : 'text-brand-green/60 hover:bg-brand-green/5'}`}>
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* —— PAST ORDERS —— */}
        {tab === 'orders' && (
          ordersLoading ? (
            <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-brand-green" /></div>
          ) : ordersError ? (
            /* ⚠️ A LOAD FAILURE IS NEVER SHOWN AS "no orders". Telling a captain
               they have no history when the real problem is our end is how a
               boat gets reordered from scratch. */
            <div className="card-base p-10 text-center border-brand-orange/30">
              <div className="w-16 h-16 bg-brand-orange/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertTriangle className="w-8 h-8 text-brand-orange" />
              </div>
              <p className="font-bold text-brand-green text-base mb-2">We couldn&rsquo;t load your orders</p>
              <p className="text-brand-green/50 text-sm leading-relaxed mb-5 max-w-xs mx-auto">
                {ordersError} Your orders are safe &mdash; this is a problem showing them, not a problem with them.
              </p>
              <button onClick={loadOrders} className="btn-primary inline-flex items-center gap-2">
                <RefreshCw className="w-4 h-4" /> Try again
              </button>
            </div>
          ) : orders.length === 0 ? (
            <div className="card-base p-10 text-center">
              <div className="w-16 h-16 bg-brand-green/5 rounded-full flex items-center justify-center mx-auto mb-4">
                <Package className="w-8 h-8 text-brand-green/20" />
              </div>
              <p className="font-bold text-brand-green text-base mb-2">No past orders yet</p>
              <p className="text-brand-green/50 text-sm leading-relaxed mb-5 max-w-xs mx-auto">
                Place an order once — it shows up here so you can track it and reorder next trip.
              </p>
              <Link href="/catalog" className="btn-primary inline-flex items-center gap-2">
                <ShoppingCart className="w-4 h-4" /> Browse Items
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              {boatLinks.length > 1 && (
                <div className="inline-flex rounded-full bg-brand-sand/60 p-1 gap-0.5" role="group" aria-label="Which orders to show">
                  {([
                    ['boat', activeBoat?.boat ? `${activeBoat.boat} only` : 'This boat'],
                    ['all', `All boats (${boatLinks.length})`],
                  ] as const).map(([v, label]) => (
                    <button key={v} type="button" onClick={() => setHistoryView(v)} aria-pressed={historyView === v}
                      className={`px-4 py-2 rounded-full text-xs font-bold uppercase tracking-wide transition-colors ${
                        historyView === v ? 'bg-brand-navy text-white shadow-sm' : 'text-brand-green/60 hover:text-brand-navy'
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {([
                {
                  title: 'In progress',
                  hint: "Sinclair's shops it, then Grafton Towboat Services delivers it.",
                  list: orders.filter(o => showInHistory(historyView, boatLinks.length, orderMatchesActiveBoat(o, activeBoat)) && o.status !== 'fulfilled' && o.status !== 'cancelled'),
                },
                {
                  title: 'Earlier orders',
                  hint: 'Delivered or cancelled. Sinclair\'s charges stay here. The Grafton Towboat Services delivery fee was on the delivered email.',
                  list: orders.filter(o => showInHistory(historyView, boatLinks.length, orderMatchesActiveBoat(o, activeBoat)) && (o.status === 'fulfilled' || o.status === 'cancelled')),
                },
              ]).filter(section => section.list.length > 0).map(section => (
              <section key={section.title}>
                <div className="mb-2 px-0.5">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-brand-navy">{section.title}</h2>
                  <p className="text-[11px] text-brand-green/50 leading-snug">{section.hint}</p>
                </div>
                <div className="space-y-3">
              {section.list.map(order => {
                const cx = customerOrderStatus(order.status, order.delivery_method);
                const shop = order.status === 'in_progress' ? customerShoppingProgress(order.items) : null;
                const open = expandedOrderId === order.id;
                const toggle = () => setExpandedOrderId(open ? null : order.id);
                return (
                <div key={order.id} className="card-base overflow-hidden">
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    className="w-full text-left p-4 hover:bg-brand-sand/40 transition-colors"
                  >
                  <div className="flex-1 min-w-0 w-full">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="font-mono text-sm font-bold text-brand-green">{order.order_number}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${cx.chipClass}`}>
                        {cx.label}
                      </span>
                    </div>
                    <OrderStatusTimeline status={order.status} deliveryMethod={order.delivery_method} variant="rail" />
                    <p className="text-xs text-brand-green/70 leading-snug mt-2">{cx.nextStep}</p>
                    {shop && shop.total > 0 && (
                      <div className="mt-2">
                        <div className="flex justify-between text-[10px] font-bold uppercase tracking-wide text-amber-800/80">
                          <span>Sinclair&apos;s shopping</span>
                          <span>{shop.done} of {shop.total} lines</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-amber-100 overflow-hidden" role="progressbar" aria-valuenow={shop.done} aria-valuemin={0} aria-valuemax={shop.total} aria-label="Lines Sinclair's has finished">
                          <div className="h-full bg-amber-500 rounded-full" style={{ width: `${Math.round((shop.done / shop.total) * 100)}%` }} />
                        </div>
                      </div>
                    )}
                    <p className="text-sm text-brand-green/70 truncate">
                      {[order.company_name, order.vessel_name].filter(Boolean).join(' · ')}{' · '}{formatDate(order.created_at)}
                    </p>
                    <p className="text-xs text-brand-green/40 mt-0.5">
                      {order.items?.length || 0} line items{' · '}
                      {order.register_total != null ? (
                        <span className="font-bold text-brand-green">{formatCurrency(groceryBilledTotal(order))} Sinclair&apos;s</span>
                      ) : (
                        <span className="font-bold text-brand-green">{formatCurrency(order.subtotal)}</span>
                      )}
                      {(Number(order.discount_total) || 0) > 0 && (
                        <span className="ml-1.5 text-green-600 font-semibold">{`\u2212`}{formatCurrency(Number(order.discount_total))} coupons</span>
                      )}
                    </p>
                    {/* Product thumbnails — the little dopamine strip */}
                    {(order.items || []).some(i => i.image_url) && (
                      <div className="flex items-center gap-1.5 mt-2">
                        {(order.items || []).filter(i => i.image_url).slice(0, 8).map(i => (
                          <div key={i.id} className="w-8 h-8 bg-gray-50 border border-gray-100 rounded overflow-hidden shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={i.image_url!} alt="" loading="lazy" decoding="async"
                              className="w-full h-full object-contain p-0.5" />
                          </div>
                        ))}
                        {(order.items || []).filter(i => i.image_url).length > 8 && (
                          <span className="text-[10px] text-brand-green/40 font-bold">
                            +{(order.items || []).filter(i => i.image_url).length - 8}
                          </span>
                        )}
                      </div>
                    )}
                    <p className="mt-3 inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-brand-green/60">
                      {open ? 'Collapse' : 'Details'}
                      <ChevronRight className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
                    </p>
                  </div>
                  </button>
                  <div className="px-4 pb-3 -mt-1">
                    <button
                      type="button"
                      onClick={() => { void repeatOrder(order); }}
                      className="flex items-center gap-1.5 bg-brand-orange text-white text-xs font-bold uppercase tracking-wide px-3.5 py-2 rounded-full hover:bg-brand-ored transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Repeat Order
                    </button>
                  </div>
                  {open && (
                    <div className="border-t border-brand-green/10 px-4 py-3 space-y-1.5">
                      <button
                        type="button"
                        onClick={toggle}
                        className="w-full mb-2 flex items-center justify-center gap-1.5 rounded-lg border border-brand-green/20 bg-white py-2 text-xs font-bold uppercase tracking-wide text-brand-navy hover:bg-brand-sand/60"
                      >
                        Collapse
                      </button>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-brand-green/50 mb-1">Order details</p>
                      {(() => {
                        const lines = (order.items || []).filter(i => i.item_type !== 'service');
                        const byParent = lines
                          .filter(i => i.is_substitution && i.substitutes_item_id)
                          .reduce((acc, i) => {
                            const k = i.substitutes_item_id as string;
                            (acc[k] ||= []).push(i);
                            return acc;
                          }, {} as Record<string, typeof lines>);
                        const ids = new Set(lines.map(i => i.id));
                        const primaries = lines.filter(i => {
                          if (!i.is_substitution || !i.substitutes_item_id) return true;
                          return !ids.has(i.substitutes_item_id);
                        });
                        if (!primaries.length) {
                          return <p className="text-xs text-brand-green/50">No grocery lines on this order.</p>;
                        }
                        return primaries.map(item => {
                          const oos = item.shopping_status === 'out_of_stock';
                          const kids = byParent[item.id] || [];
                          return (
                            <div key={item.id} className="text-sm">
                              <div className={`flex gap-2 items-start ${oos ? 'opacity-70' : ''}`}>
                                <span className="text-xs font-bold text-brand-green/60 w-12 shrink-0">{formatQty(item.quantity, isWeighedLine(item))}</span>
                                <div className="min-w-0 flex-1">
                                  <p className={`font-semibold text-brand-navy text-xs leading-snug ${oos ? 'line-through' : ''}`}>
                                    {item.description}
                                  </p>
                                  {oos && (
                                    <p className="text-[10px] font-bold text-gray-500 uppercase">Out of stock — not billed</p>
                                  )}
                                  {item.preferred_sub_mode === 'product' && (
                                    <p className="text-[10px] font-bold text-amber-800">Preferred if OOS: {item.preferred_sub_description || 'selected product'}</p>
                                  )}
                                  {item.preferred_sub_mode === 'none' && (
                                    <p className="text-[10px] font-bold text-amber-800">Do not substitute</p>
                                  )}
                                  {item.preferred_sub_mode === 'store_choice' && (
                                    <p className="text-[10px] font-bold text-amber-800">Store chooses substitute</p>
                                  )}
                                  {!oos && (
                                    <p className="text-[11px] text-brand-green/50">{formatCurrency(Number(item.actual_total ?? item.line_total))}</p>
                                  )}
                                </div>
                              </div>
                              {kids.map(sub => {
                                const matched = item.preferred_sub_mode === 'product'
                                  && item.preferred_sub_product_id
                                  && sub.product_id === item.preferred_sub_product_id;
                                return (
                                  <div key={sub.id} className="flex gap-2 items-start ml-6 mt-1 border-l-2 border-amber-400 pl-2">
                                    <span className="text-xs font-bold text-amber-700 w-12 shrink-0">{formatQty(sub.quantity, isWeighedLine(sub))}</span>
                                    <div className="min-w-0 flex-1">
                                      <p className="font-semibold text-amber-800 text-xs leading-snug">{sub.description}</p>
                                      <p className="text-[10px] font-bold text-amber-700 uppercase">
                                        Substituted for original{matched ? ' · Customer preferred' : ''}
                                      </p>
                                      <p className="text-[11px] text-brand-green/50">{formatCurrency(Number(sub.actual_total ?? sub.line_total))}</p>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        });
                      })()}
                      <SinclairCharges order={order} />
                      <button
                        type="button"
                        onClick={toggle}
                        className="w-full mt-3 flex items-center justify-center gap-1.5 rounded-lg bg-brand-green py-2.5 text-xs font-bold uppercase tracking-wide text-white hover:bg-brand-green/90"
                      >
                        Collapse order
                      </button>
                    </div>
                  )}
                </div>
              );})}
                </div>
              </section>
              ))}
              {orders.length > 0 && boatLinks.length > 1 && historyView === 'boat' && orders.filter(o => orderMatchesActiveBoat(o, activeBoat)).length === 0 && (
                <div className="card-base p-8 text-center">
                  <p className="font-bold text-brand-green text-sm mb-1">No orders for this boat yet</p>
                  <p className="text-brand-green/50 text-sm">Pick All boats, switch boats, or place an order while ordering as this one.</p>
                </div>
              )}
            </div>
          )
        )}

        {/* —— FAVORITES —— */}
        {tab === 'favorites' && (
          favsLoading ? (
            <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-brand-green" /></div>
          ) : favorites.length === 0 ? (
            <div className="card-base p-10 text-center">
              <div className="w-16 h-16 bg-brand-orange/5 rounded-full flex items-center justify-center mx-auto mb-4">
                <Star className="w-8 h-8 text-brand-orange/20" />
              </div>
              <p className="font-bold text-brand-green text-base mb-2">No saved favorites yet</p>
              <p className="text-brand-green/50 text-sm leading-relaxed mb-5 max-w-xs mx-auto">
                Tap the star on any catalog item to pin it here for one-tap add next time.
              </p>
              <Link href="/catalog" className="btn-primary inline-flex items-center gap-2">
                <Star className="w-4 h-4" /> Browse Catalog
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {favorites.map(p => (
                <div key={p.id} className="card-base p-3.5 flex items-center gap-3">
                  <button onClick={async () => { await removeFavorite(p.id); loadFavorites(); }}
                    className="text-brand-orange shrink-0" aria-label="Remove from favorites">
                    <Star className="w-5 h-5 fill-brand-orange" />
                  </button>
                  {p.image_url && (
                    <div className="w-11 h-11 bg-gray-50 border border-gray-100 rounded-lg overflow-hidden shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image_url} alt="" loading="lazy" decoding="async"
                        className="w-full h-full object-contain p-0.5" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-brand-green text-sm truncate">{p.description}</p>
                    <p className="text-xs text-brand-green/40">
                      {p.category}{p.pkg_size ? ` · ${p.pkg_size}` : ''}{' · '}<span className="font-bold text-brand-green">{formatCurrency(p.price)}</span>
                    </p>
                  </div>
                  <button onClick={() => favToCart(p)}
                    className="flex items-center gap-1.5 bg-brand-green text-white text-xs font-bold px-3.5 py-2 rounded-full hover:bg-brand-gmed transition-colors shrink-0">
                    <ShoppingCart className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              ))}
            </div>
          )
        )}

        {/* —— PROFILE —— */}
        {tab === 'profile' && (
          <div className="space-y-4">
            {profileHydrated && !isProfileComplete(profile) && (
              <div className="rounded-xl border border-brand-orange/20 bg-white/80 px-4 py-3 text-sm text-brand-green/80 leading-relaxed">
                <span className="font-bold text-brand-navy">Almost ready for one-tap checkout. </span>
                Add your first name, company, and vessel below — we&rsquo;ll remember them for next time.
                Contact name and phone help the store reach you, but they&rsquo;re optional here.
              </div>
            )}

            <div className="card-base p-6 space-y-4">
              <div>
                <h2 className="font-bold text-brand-green mb-1">Your Info</h2>
                <p className="text-xs text-brand-green/50">Shown in the account menu.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label-base">First Name</label>
                  <input className="input-base" placeholder="Jennifer" value={profile.first_name}
                    onChange={e => setProfile(p => ({ ...p, first_name: e.target.value }))} />
                </div>
                <div>
                  <label className="label-base">Last Name <span className="text-gray-400 font-normal normal-case">(optional)</span></label>
                  <input className="input-base" placeholder="Smith" value={profile.last_name}
                    onChange={e => setProfile(p => ({ ...p, last_name: e.target.value }))} />
                </div>
              </div>
            </div>

            <div className="card-base p-6 space-y-4">
              <div>
                <h2 className="font-bold text-brand-green mb-1">Preferred company &amp; vessel</h2>
                <p className="text-xs text-brand-green/50">
                  Separate lines — same as admin. These auto-fill checkout. If you cook for more than one boat, pick the one you use most (or use &ldquo;Use for checkout&rdquo; on a linked boat above).
                </p>
              </div>
              <div>
                <label className="label-base">Company</label>
                <input className="input-base" placeholder="e.g. River Queen LLC" value={profile.company_name}
                  onChange={e => setProfile(p => ({ ...p, company_name: e.target.value }))} />
              </div>
              <div>
                <label className="label-base">Vessel</label>
                <input className="input-base" placeholder="e.g. M/V River Hawk" value={profile.vessel_name}
                  onChange={e => setProfile(p => ({ ...p, vessel_name: e.target.value }))} />
              </div>
              <div>
                <label className="label-base">Contact Name <span className="text-gray-400 font-normal normal-case">(optional)</span></label>
                <input className="input-base" placeholder="Captain Smith" value={profile.contact_name}
                  onChange={e => setProfile(p => ({ ...p, contact_name: e.target.value }))} />
              </div>
              <div>
                <label className="label-base">Phone <span className="text-gray-400 font-normal normal-case">(optional)</span></label>
                <input className="input-base" type="tel" placeholder="(618) 555-0000" value={profile.phone}
                  onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))} />
              </div>
            </div>

            <button onClick={saveProfile} disabled={savingProfile}
              className="btn-primary flex items-center gap-2">
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Profile
            </button>
          </div>
        )}
      </div>
      {confirmDialogEl}
      <CartBar />
    </div>
  );
}

export default function AccountPage() {
  return (
    <Suspense>
      <AccountContent />
    </Suspense>
  );
}
