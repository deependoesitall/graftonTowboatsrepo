'use client';
// src/components/admin/CustomerLoginsPanel.tsx
// Boat crew logins. "+" by a boat adds a login, "+" by a company adds a boat,
// New company adds all three; each can send the welcome email in the same
// step. Any row can set a new password and resend.
// Each company also shows who it bills, its company logins (one login for
// every boat), Add boats for several at once, and Rename for boats and the
// company.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2, CheckCircle2, KeyRound, Loader2, Mail, Pencil, Plus, Search, Ship, Trash2,
} from 'lucide-react';
import { adminFetch } from '@/lib/admin-auth';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { AddCrewForm, type AddCrewDone } from '@/components/admin/AddCrewForm';
import { AddBoatsForm } from '@/components/admin/AddBoatsForm';
import { removeCompanyLogin, renameBoat, renameCompany, sendSetPasswordLink } from '@/lib/crew-setup';
import { MIN_PASSWORD_LENGTH } from '@/lib/password-rules';
import { OnboardSendCard, type OnboardCardData } from '@/components/admin/OnboardSendCard';
import { NewSignupsPanel, ctDay } from '@/components/admin/NewSignupsPanel';

type Member = {
  id: string;
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string;
  signed_up_at?: string | null;
  last_sign_in_at?: string | null;
  vessel_id: string | null;
  vessel_name: string | null;
  company_id: string | null;
  company_name: string | null;
};

type CompanyLogin = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  signed_up_at?: string | null;
  last_sign_in_at?: string | null;
};

type CompanyGroup = {
  id: string;
  name: string;
  company_logins?: CompanyLogin[];
  vessels: { id: string; name: string; courtesy_before?: boolean; members: Member[] }[];
};

/** Rename in place: the name turns into a box with Save and Cancel. */
function RenameInline({ value, label, onSave }: { value: string; label: string; onSave: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!editing) {
    return (
      <button type="button" onClick={() => { setName(value); setErr(''); setEditing(true); }}
        aria-label={`Rename ${value}`} title={`Rename ${label}`}
        className="text-[11px] font-bold uppercase tracking-wide text-gray-400 hover:text-brand-navy inline-flex items-center gap-1 px-1.5 py-1">
        <Pencil className="w-3 h-3" /> Rename
      </button>
    );
  }
  async function save() {
    if (!name.trim() || busy) return;
    setBusy(true); setErr('');
    try { await onSave(name.trim()); setEditing(false); }
    catch (e) { setErr(e instanceof Error ? e.message : 'That did not save.'); }
    finally { setBusy(false); }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <input className="input-base text-sm py-1 w-48" value={name} autoFocus
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } if (e.key === 'Escape') setEditing(false); }} />
      <button type="button" onClick={save} disabled={busy || !name.trim()}
        className="btn-primary text-xs px-3 py-1.5 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      <button type="button" onClick={() => setEditing(false)} className="text-xs text-gray-400 hover:text-gray-600 px-1">Cancel</button>
      {err && <span className="text-xs text-red-600 w-full">{err}</span>}
    </span>
  );
}

export function CustomerLoginsPanel() {
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<CompanyGroup[]>([]);
  const [companyLoginsReady, setCompanyLoginsReady] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  /**
   * The send card. The password is only ever in plain text between Jen typing
   * it and closing this card, so it opens right after a login is created
   * ('top') or a row's password is set (that member's id).
   */
  const [card, setCard] = useState<(OnboardCardData & { at: string }) | null>(null);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  /** Which "+" form is open: 'company', 'boat:<company id>' or 'login:<boat id>'. */
  const [adding, setAdding] = useState<string | null>(null);
  const [signupsKey, setSignupsKey] = useState(0);
  const [linkSending, setLinkSending] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  // Login addresses that bounced or are blocked, from the Email list.
  const [bounced, setBounced] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    adminFetch('/api/admin/contacts?problems=1').then((r) => r.json())
      .then((j) => setBounced(new Map((j.problems || []).map((p: { email: string; status: string }) => [p.email, p.status]))))
      .catch(() => {});
  }, []);

  const load = useCallback(async (q?: string) => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (q?.trim()) params.set('q', q.trim());
    const res = await adminFetch(`/api/admin/vessel-members?${params}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || 'Could not load logins');
      setCompanies([]);
    } else {
      setCompanies(json.companies || []);
      setCompanyLoginsReady(json.company_logins_ready !== false);
    }
    setLoading(false);
  }, []);

  // Initial load + debounced search
  useEffect(() => {
    const t = setTimeout(() => load(search), search ? 250 : 0);
    return () => clearTimeout(t);
  }, [search, load]);

  async function setMemberPassword(member: Member) {
    if (!member.vessel_id) {
      setError('Missing boat for this login');
      return;
    }
    const next = pwValue.trim();
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }
    setPwSaving(true);
    setError('');
    try {
      const res = await adminFetch(`/api/admin/vessels/${member.vessel_id}/members`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: member.user_id, password: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not set password');
        return;
      }
      setOk('');
      setCard({
        at: member.id,
        name: member.display_name || '',
        email: member.email || '',
        vessel: member.vessel_name || '',
        password: next,
      });
      setPwFor(null);
      setPwValue('');
    } finally {
      setPwSaving(false);
    }
  }

  function openAdd(key: string) {
    setAdding(a => (a === key ? null : key));
    setError(''); setOk('');
  }

  async function added(r: AddCrewDone) {
    setAdding(null);
    setOk(r.message);
    setError(r.error || '');
    if (r.card && r.boatId) setCard({ ...r.card, at: `boat:${r.boatId}` });
    setSignupsKey(k => k + 1);
    await load(search);
  }

  async function emailSetPasswordLink(key: string, email: string | null, name: string | null, where: string) {
    if (!email) { setError('This login has no email.'); return; }
    setLinkSending(key); setError(''); setOk('');
    try {
      await sendSetPasswordLink(email, (name || '').split(/\s+/)[0] || '', where);
      setOk(`Set-password link sent to ${email}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The email did not send.');
    } finally {
      setLinkSending(null);
    }
  }

  async function deleteCompanyLogin(company: CompanyGroup, login: CompanyLogin) {
    const yes = await confirm({
      title: 'Delete this company login?',
      message: `They will not be able to order for ${company.name} boats. Every boat's order history stays.`,
      danger: true,
      actions: [{ id: 'ok', label: 'Delete login', variant: 'danger' }],
    });
    if (!yes) return;
    setDeletingId(login.user_id); setError(''); setOk('');
    try {
      await removeCompanyLogin(company.id, login.user_id);
      setOk(`Company login removed for ${login.display_name || login.email || 'that person'}`);
      await load(search);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete login');
    } finally {
      setDeletingId(null);
    }
  }

  async function deleteMember(member: Member) {
    if (!member.vessel_id) {
      setError('Missing boat for this login');
      return;
    }
    const ok = await confirm({
      title: 'Delete this login?',
      message: 'They will not be able to sign in. Boat order history stays.',
      danger: true,
      actions: [{ id: 'ok', label: 'Delete login', variant: 'danger' }],
    });
    if (!ok) return;
    setDeletingId(member.id);
    setError('');
    setOk('');
    try {
      const res = await adminFetch(`/api/admin/vessels/${member.vessel_id}/members`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: member.user_id, member_id: member.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not delete login');
        return;
      }
      setOk(`Login removed for ${member.display_name || member.email || 'crew member'}`);
      await load(search);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-brand-gold/30 bg-brand-sand/30 px-5 py-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display font-bold text-brand-navy text-lg flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-brand-gold" /> Boat crew logins
          </h2>
          <p className="text-sm text-gray-500 mt-1 max-w-xl">
            Tap + by a boat to add a login, or + by a company to add a boat. Crew can also reset
            their own password from Sign in → Forgot password.
          </p>
          <Link href="/admin/emails?tab=contacts&view=accounts" className="text-sm font-semibold text-brand-navy underline mt-1 inline-block">
            See every login in one list, and add them to the email list
          </Link>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => openAdd('company')}
            className="btn-primary text-sm px-3 py-2 min-h-[44px] flex items-center gap-1.5">
            <Building2 className="w-4 h-4" /> New company
          </button>
          <Link href="/admin/customers/onboard"
            className="btn-outline text-sm px-3 py-2 min-h-[44px] flex items-center gap-1.5">
            <Ship className="w-4 h-4" /> From the deliveries ledger
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-3">{error}</div>
      )}
      {ok && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-sm px-4 py-3 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {ok}
        </div>
      )}

      <NewSignupsPanel key={signupsKey} onLinked={() => load(search)} />

      {adding === 'company' && (
        <AddCrewForm mode={{ kind: 'company' }} onDone={added} onCancel={() => setAdding(null)} />
      )}

      <div className="card-base overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[14rem] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input type="search" className="input-base pl-9 text-sm"
              placeholder="Search name, email, boat, company…"
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <button type="button" onClick={() => load(search)}
            className="btn-outline text-xs px-3 py-1.5">Refresh</button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-brand-river">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : companies.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-gray-400">No boats or logins yet. Start with New company.</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {companies.map(company => (
              <div key={company.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-1 mb-1">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-brand-gold">{company.name}</h3>
                  {company.id !== '_none' && (
                    <>
                      <button type="button" onClick={() => openAdd(`boat:${company.id}`)}
                        aria-label={`Add a boat to ${company.name}`} title={`Add a boat to ${company.name}`}
                        className="p-1.5 -my-1 rounded-full text-brand-gold hover:bg-brand-sand">
                        <Plus className="w-4 h-4" />
                      </button>
                      <RenameInline value={company.name} label="company" onSave={async (n) => {
                        const c = await renameCompany(company.id, n);
                        setOk(`Company renamed to ${c.name}. Past orders keep the name they were placed under.`);
                        await load(search);
                      }} />
                    </>
                  )}
                </div>
                {company.id !== '_none' && (
                  <div className="mb-3 space-y-2">
                    <p className="text-xs text-gray-500">
                      Bills to <span className="font-semibold text-brand-navy">{company.name}</span>
                      {' · '}{company.vessels.length} boat{company.vessels.length === 1 ? '' : 's'}
                      {' · '}{company.vessels.reduce((n, v) => n + v.members.length, 0) + (company.company_logins?.length || 0)} login{(company.vessels.reduce((n, v) => n + v.members.length, 0) + (company.company_logins?.length || 0)) === 1 ? '' : 's'}
                      {' · '}Courtesy billing is turned on by staff per order.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => openAdd(`boats:${company.id}`)}
                        className="btn-outline text-xs px-3 py-1.5 min-h-[36px] inline-flex items-center gap-1.5">
                        <Ship className="w-3.5 h-3.5" /> Add boats
                      </button>
                      <button type="button" onClick={() => openAdd(`companyLogin:${company.id}`)}
                        disabled={!company.vessels.length || !companyLoginsReady}
                        title={!companyLoginsReady ? 'Company logins are not switched on yet' : !company.vessels.length ? 'Add a boat first' : undefined}
                        className="btn-outline text-xs px-3 py-1.5 min-h-[36px] inline-flex items-center gap-1.5 disabled:opacity-40">
                        <KeyRound className="w-3.5 h-3.5" /> Add company login
                      </button>
                    </div>
                    {(company.company_logins?.length || 0) > 0 && (
                      <div className="rounded-xl border border-brand-gold/30 bg-brand-sand/30 overflow-hidden">
                        <p className="px-4 pt-2.5 text-[11px] font-bold uppercase tracking-wide text-brand-green/60">
                          Company logins · order for every boat, see all orders
                        </p>
                        <ul className="divide-y divide-brand-gold/20">
                          {company.company_logins!.map(l => (
                            <li key={l.user_id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="font-semibold text-brand-navy text-sm truncate">{l.display_name || l.email}</p>
                                <p className="text-xs text-gray-400 truncate">{l.email} · All {company.vessels.length} boats</p>
                                {l.signed_up_at && (
                                  <p className="text-[11px] text-gray-400">
                                    Signed up {ctDay(l.signed_up_at)} · {l.last_sign_in_at ? `Last sign-in ${ctDay(l.last_sign_in_at)}` : 'Never signed in'}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <button type="button" disabled={linkSending === l.user_id}
                                  onClick={() => emailSetPasswordLink(l.user_id, l.email, l.display_name, company.name)}
                                  className="text-xs font-bold uppercase tracking-wide text-brand-river hover:text-brand-navy inline-flex items-center gap-1 disabled:opacity-50">
                                  <Mail className="w-3.5 h-3.5" /> {linkSending === l.user_id ? 'Sending…' : 'Email set-password link'}
                                </button>
                                <button type="button" onClick={() => deleteCompanyLogin(company, l)} disabled={deletingId === l.user_id}
                                  className="text-xs font-bold uppercase tracking-wide text-red-600 hover:text-red-800 disabled:opacity-50 inline-flex items-center gap-1">
                                  <Trash2 className="w-3.5 h-3.5" /> {deletingId === l.user_id ? 'Deleting…' : 'Delete'}
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
                <div className="space-y-4">
                  {adding === `boat:${company.id}` && (
                    <AddCrewForm mode={{ kind: 'boat', company: { id: company.id, name: company.name } }}
                      onDone={added} onCancel={() => setAdding(null)} />
                  )}
                  {adding === `boats:${company.id}` && (
                    <AddBoatsForm company={{ id: company.id, name: company.name }}
                      existing={company.vessels.map(v => v.name)}
                      onDone={(r) => { setAdding(null); setOk(r.message); setError(r.error || ''); void load(search); }}
                      onCancel={() => setAdding(null)} />
                  )}
                  {adding === `companyLogin:${company.id}` && company.vessels[0] && (
                    <AddCrewForm
                      mode={{ kind: 'companyLogin', company: { id: company.id, name: company.name },
                        firstBoat: { id: company.vessels[0].id, name: company.vessels[0].name }, boatCount: company.vessels.length }}
                      onDone={added} onCancel={() => setAdding(null)} />
                  )}
                  {company.vessels.map(vessel => (
                    <div key={vessel.id} className="rounded-xl border border-gray-100 bg-gray-50/60 overflow-hidden">
                      <div className="px-4 py-2.5 bg-white border-b border-gray-100 flex items-center gap-2">
                        <Ship className="w-4 h-4 text-brand-river" />
                        <span className="font-semibold text-brand-navy text-sm">{vessel.name}</span>
                        {vessel.id !== '_none' && (
                          <button type="button" onClick={() => openAdd(`login:${vessel.id}`)}
                            aria-label={`Add a login to ${vessel.name}`} title={`Add a login to ${vessel.name}`}
                            className="p-1.5 -my-1 rounded-full text-brand-river hover:bg-gray-100">
                            <Plus className="w-4 h-4" />
                          </button>
                        )}
                        {vessel.id !== '_none' && (
                          <RenameInline value={vessel.name} label="boat" onSave={async (n) => {
                            const v = await renameBoat(vessel.id, n);
                            setOk(`Renamed ${vessel.name} to ${v.name}. Its orders and logins stay with it.`);
                            await load(search);
                          }} />
                        )}
                        {vessel.courtesy_before && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800"
                            title="The order screen pre-selects courtesy billing for this boat. Staff can change it per order.">
                            Courtesy billing before
                          </span>
                        )}
                        <span className="text-xs text-gray-400 ml-auto">
                          {vessel.members.length} login{vessel.members.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      {adding === `login:${vessel.id}` && (
                        <div className="p-3">
                          <AddCrewForm mode={{ kind: 'login', boat: { id: vessel.id, name: vessel.name } }}
                            onDone={added} onCancel={() => setAdding(null)} />
                        </div>
                      )}
                      {card?.at === `boat:${vessel.id}` && (
                        <div className="p-3">
                          <OnboardSendCard data={card} onClose={() => setCard(null)} />
                        </div>
                      )}
                      <ul className="divide-y divide-gray-100">
                        {vessel.members.map(m => (
                          <li key={m.id} className="px-4 py-3 bg-white">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="font-semibold text-brand-navy text-sm truncate">
                                  {m.display_name || m.email || 'Unnamed'}
                                </p>
                                <p className="text-xs text-gray-400 truncate">
                                  {m.email} · <span className="capitalize">{m.role}</span>
                                </p>
                                {m.email && bounced.has(m.email.toLowerCase()) && (
                                  <Link href="/admin/emails?tab=contacts&status=problem"
                                    className="inline-block mt-0.5 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 hover:bg-red-100">
                                    Email {bounced.get(m.email.toLowerCase()) === 'suppressed' ? 'blocked' : 'bounced'} · fix it
                                  </Link>
                                )}
                                {m.signed_up_at && (
                                  <p className="text-[11px] text-gray-400">
                                    Signed up {ctDay(m.signed_up_at)} · {m.last_sign_in_at ? `Last sign-in ${ctDay(m.last_sign_in_at)}` : 'Never signed in'}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = pwFor === m.id ? null : m.id;
                                    setPwFor(next);
                                    setPwValue('');
                                    setError('');
                                  }}
                                  className="text-xs font-bold uppercase tracking-wide text-brand-river hover:text-brand-navy"
                                >
                                  Send onboarding
                                </button>
                                <button type="button" disabled={linkSending === m.id}
                                  onClick={() => emailSetPasswordLink(m.id, m.email, m.display_name, m.vessel_name || '')}
                                  className="text-xs font-bold uppercase tracking-wide text-brand-river hover:text-brand-navy inline-flex items-center gap-1 disabled:opacity-50">
                                  <Mail className="w-3.5 h-3.5" /> {linkSending === m.id ? 'Sending…' : 'Email set-password link'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteMember(m)}
                                  disabled={deletingId === m.id}
                                  className="text-xs font-bold uppercase tracking-wide text-red-600 hover:text-red-800 disabled:opacity-50 inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  {deletingId === m.id ? 'Deleting…' : 'Delete'}
                                </button>
                              </div>
                            </div>
                            {pwFor === m.id && (
                              <div className="mt-3 space-y-2">
                                <div className="flex flex-wrap items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg p-2.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={pwValue}
                                    onChange={e => setPwValue(e.target.value)}
                                    onKeyDown={e => e.key === 'Enter' && setMemberPassword(m)}
                                    placeholder={`Type new password (min ${MIN_PASSWORD_LENGTH} chars)`}
                                    className="input-base text-sm flex-1 min-w-[12rem]"
                                    autoComplete="off"
                                  />
                                  <button type="button" onClick={() => setMemberPassword(m)}
                                    disabled={pwSaving || pwValue.trim().length < MIN_PASSWORD_LENGTH}
                                    className="btn-primary text-xs px-3 py-2 disabled:opacity-50 whitespace-nowrap">
                                    {pwSaving ? 'Saving…' : 'Set & continue'}
                                  </button>
                                  <button type="button"
                                    onClick={() => { setPwFor(null); setPwValue(''); }}
                                    className="text-xs text-gray-400 hover:text-gray-600 px-2">
                                    Cancel
                                  </button>
                                </div>
                                <p className="text-[11px] text-gray-400 px-1">
                                  Type a new password. Their old one stops working. Next you can email it, copy it, or read it to them.
                                </p>
                              </div>
                            )}
                            {card?.at === m.id && (
                              <div className="mt-3">
                                <OnboardSendCard data={card} onClose={() => setCard(null)} />
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
