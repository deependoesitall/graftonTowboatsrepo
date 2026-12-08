// src/app/api/admin/companies/[id]/logins/route.ts
//
// Company logins: one person who orders for every boat under a company
// (an office contact), with all those boats' orders in one history.
//
// GET    → { logins: [{ user_id, email, display_name, created_at }] }
// POST   { email, display_name? } → make an account that already exists
//        (made through the normal Add login step) a company login: it is put
//        on every boat under the company, and migration 107's trigger puts it
//        on boats added later.
// DELETE { user_id } → takes it off the company and its boats. If that leaves
//        the account on no boat at all, the account is deleted, the same as
//        Delete on a crew login. Orders stay.
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth-server';
import { listAuthUsers } from '@/lib/auth-user-dates';
import { COMPANY_LOGIN_ROLE } from '@/lib/company-boats';

type Ctx = { params: Promise<{ id: string }> };

/** Missing table = migration 107 not run yet. Say so in plain words. */
function tableMissing(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === '42P01' || err.code === 'PGRST205' || /company_logins/.test(err.message || '');
}
const NOT_READY = 'Company logins are not switched on yet. Deepen needs to run update 107 first.';

export async function GET(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: companyId } = await ctx.params;
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('company_logins')
    .select('user_id, email, display_name, created_at')
    .eq('company_id', companyId)
    .order('created_at');
  if (tableMissing(error)) return NextResponse.json({ logins: [], ready: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ logins: data ?? [], ready: true });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: companyId } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!email.includes('@')) return NextResponse.json({ error: 'Valid email required' }, { status: 400 });

  const supabase = createServiceClient();
  const { data: boats, error: bErr } = await supabase
    .from('vessels').select('id').eq('company_id', companyId);
  if (bErr) return NextResponse.json({ error: bErr.message }, { status: 500 });
  if (!boats?.length) return NextResponse.json({ error: 'Add a boat to this company first.' }, { status: 400 });

  let user: { id: string; email: string | null } | undefined;
  try {
    user = (await listAuthUsers(supabase)).find(u => (u.email || '').toLowerCase() === email);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not look up the account' }, { status: 500 });
  }
  if (!user) return NextResponse.json({ error: 'No account with that email yet.' }, { status: 404 });

  // Keep the name Jen typed, else whatever the account already shows on a boat.
  let displayName = String(body.display_name || '').trim();
  if (!displayName) {
    const { data: first } = await supabase
      .from('vessel_members').select('display_name').eq('user_id', user.id).limit(1).maybeSingle();
    displayName = first?.display_name || '';
  }

  const { error: clErr } = await supabase
    .from('company_logins')
    .upsert({ company_id: companyId, user_id: user.id, email, display_name: displayName || null },
      { onConflict: 'company_id,user_id' });
  if (tableMissing(clErr)) return NextResponse.json({ error: NOT_READY }, { status: 409 });
  if (clErr) return NextResponse.json({ error: clErr.message }, { status: 500 });

  const rows = boats.map(b => ({
    vessel_id: b.id, user_id: user!.id, role: COMPANY_LOGIN_ROLE, display_name: displayName || null, email,
  }));
  const { error: vmErr } = await supabase
    .from('vessel_members').upsert(rows, { onConflict: 'vessel_id,user_id' });
  if (vmErr) return NextResponse.json({ error: vmErr.message }, { status: 500 });

  return NextResponse.json({ ok: true, user_id: user.id, boats: boats.length });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: companyId } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const userId = String(body.user_id || '').trim();
  if (!userId) return NextResponse.json({ error: 'user_id required' }, { status: 400 });

  const supabase = createServiceClient();
  const { error: clErr } = await supabase
    .from('company_logins').delete().eq('company_id', companyId).eq('user_id', userId);
  if (tableMissing(clErr)) return NextResponse.json({ error: NOT_READY }, { status: 409 });
  if (clErr) return NextResponse.json({ error: clErr.message }, { status: 500 });

  const { data: boats } = await supabase.from('vessels').select('id').eq('company_id', companyId);
  const ids = (boats || []).map(b => b.id);
  if (ids.length) {
    const { error } = await supabase.from('vessel_members').delete().eq('user_id', userId).in('vessel_id', ids);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const [{ count: stillOnBoats }, { count: stillCompany }] = await Promise.all([
    supabase.from('vessel_members').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('company_logins').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);
  let deletedAccount = false;
  if (!stillOnBoats && !stillCompany) {
    await supabase.from('customer_profiles').delete().eq('user_id', userId);
    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    deletedAccount = true;
  }
  return NextResponse.json({ ok: true, deleted_account: deletedAccount });
}
