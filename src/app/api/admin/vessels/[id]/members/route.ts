// src/app/api/admin/vessels/[id]/members/route.ts
// GET    — list members for a vessel
// POST   — create a crew login and link them to the vessel
//          ({ password_link: true } instead of a password: random, unknown
//          password; the caller then emails a set-password link)
// PATCH  — set/reset a member's password (typed only; staff types it).
//          { check_only: true } verifies the typed password against Auth
//          without changing it.
// DELETE — remove the boat-login link and the auth user. Boat + orders stay.
import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth-server';
import { vesselNameKey, orderMatchesVessel, normalizeCrewRole } from '@/lib/vessel-membership';
import { MIN_PASSWORD_LENGTH } from '@/lib/password-rules';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('vessel_members')
    .select('*')
    .eq('vessel_id', id)
    .order('created_at');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ members: data ?? [] });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: vesselId } = await ctx.params;

  const body = await req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  // "Email a set-password link": nobody types a password. The account gets a
  // long random one no one knows, and the link lets them choose their own.
  const password = body.password_link === true
    ? randomBytes(24).toString('base64url')
    : String(body.password || '');
  const firstName = String(body.first_name || '').trim();
  const lastName = String(body.last_name || '').trim();
  const role = normalizeCrewRole(body.role);

  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'Valid email required' }, { status: 400 });
  }
  if (password.trim().length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` },
      { status: 400 },
    );
  }
  if (!firstName) {
    return NextResponse.json({ error: 'First name required' }, { status: 400 });
  }

  const supabase = createServiceClient();

  const { data: vessel, error: vErr } = await supabase
    .from('vessels')
    .select('id, name, company:companies(id, name)')
    .eq('id', vesselId)
    .single();
  if (vErr || !vessel) {
    return NextResponse.json({ error: 'Vessel not found' }, { status: 404 });
  }

  const companyRel = (vessel as { company?: { name?: string } | { name?: string }[] | null }).company;
  const companyName = Array.isArray(companyRel) ? companyRel[0]?.name : companyRel?.name;
  const displayName = [firstName, lastName].filter(Boolean).join(' ');
  const pw = password.trim();
  const meta = {
    first_name: firstName,
    last_name: lastName,
    vessel_id: vesselId,
    company_name: companyName || null,
  };

  const ensured = await ensureCrewAuthUser(supabase, { email, password: pw, meta });
  if ('error' in ensured) {
    return NextResponse.json({ error: ensured.error }, { status: ensured.status });
  }
  const userId = ensured.user.id;

  await supabase.from('customer_profiles').upsert({
    user_id: userId,
    first_name: firstName,
    last_name: lastName || null,
    contact_name: displayName,
    company_name: companyName || null,
  }, { onConflict: 'user_id' });

  const { data: member, error: mErr } = await supabase
    .from('vessel_members')
    .upsert({
      vessel_id: vesselId,
      user_id: userId,
      role,
      display_name: displayName,
      email,
    }, { onConflict: 'vessel_id,user_id' })
    .select('*')
    .single();

  if (mErr) {
    return NextResponse.json({ error: mErr.message }, { status: 500 });
  }

  // Link this boat's existing orders so the new login sees history on first sign-in.
  if (companyName) {
    const key = vesselNameKey(vessel.name);
    const { data: hist } = await supabase
      .from('orders')
      .select('id, company_name, vessel_name, vessel_id')
      .is('vessel_id', null)
      .ilike('company_name', companyName);
    const ids = (hist || [])
      .filter((o: { vessel_name: string | null; company_name: string | null }) =>
        orderMatchesVessel(o, companyName, key))
      .map((o: { id: string }) => o.id);
    if (ids.length) {
      await supabase.from('orders').update({ vessel_id: vesselId }).in('id', ids);
    }
  }

  return NextResponse.json({
    member,
    vessel: { id: vessel.id, name: vessel.name, company_name: companyName },
  });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: vesselId } = await ctx.params;

  const body = await req.json().catch(() => ({}));
  const userId = String(body.user_id || '').trim();
  const memberId = String(body.member_id || '').trim();
  const password = String(body.password || '');

  if (password.trim().length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` },
      { status: 400 },
    );
  }

  const supabase = createServiceClient();

  // Resolve the membership row — must belong to THIS vessel.
  let memberQuery = supabase
    .from('vessel_members')
    .select('id, user_id, vessel_id, email, display_name')
    .eq('vessel_id', vesselId);

  if (userId) memberQuery = memberQuery.eq('user_id', userId);
  else if (memberId) memberQuery = memberQuery.eq('id', memberId);
  else {
    return NextResponse.json(
      { error: 'user_id or member_id required' },
      { status: 400 },
    );
  }

  const { data: member, error: mErr } = await memberQuery.maybeSingle();
  if (mErr) return NextResponse.json({ error: mErr.message }, { status: 500 });
  if (!member?.user_id) {
    return NextResponse.json(
      { error: 'That login is not a member of this boat' },
      { status: 404 },
    );
  }

  if (body.check_only === true) {
    const email = String(member.email || '').trim();
    if (!email) {
      return NextResponse.json(
        { error: 'This login has no email, so the password cannot be checked.' },
        { status: 400 },
      );
    }
    const checked = await crewPasswordMatches(email, password.trim());
    if ('error' in checked) {
      return NextResponse.json({ error: checked.error }, { status: checked.status });
    }
    return NextResponse.json({ match: checked.match });
  }

  const { error: authErr } = await supabase.auth.admin.updateUserById(
    member.user_id,
    { password: password.trim() },
  );
  if (authErr) {
    const mapped = mapCrewAuthError(authErr.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;
  const { id: vesselId } = await ctx.params;

  const body = await req.json().catch(() => ({}));
  const userId = String(body.user_id || '').trim();
  const memberId = String(body.member_id || '').trim();

  if (!userId && !memberId) {
    return NextResponse.json(
      { error: 'user_id or member_id required' },
      { status: 400 },
    );
  }

  const supabase = createServiceClient();

  let memberQuery = supabase
    .from('vessel_members')
    .select('id, user_id, vessel_id, email, display_name')
    .eq('vessel_id', vesselId);

  if (userId) memberQuery = memberQuery.eq('user_id', userId);
  else memberQuery = memberQuery.eq('id', memberId);

  const { data: member, error: mErr } = await memberQuery.maybeSingle();
  if (mErr) return NextResponse.json({ error: mErr.message }, { status: 500 });
  if (!member?.user_id) {
    return NextResponse.json(
      { error: 'That login is not a member of this boat' },
      { status: 404 },
    );
  }

  const uid = member.user_id;

  const { error: unlinkErr } = await supabase
    .from('vessel_members')
    .delete()
    .eq('user_id', uid);
  if (unlinkErr) return NextResponse.json({ error: unlinkErr.message }, { status: 500 });

  await supabase.from('customer_profiles').delete().eq('user_id', uid);

  const { error: authErr } = await supabase.auth.admin.deleteUser(uid);
  if (authErr) {
    return NextResponse.json({ error: authErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

type ServiceClient = ReturnType<typeof createServiceClient>;

function mapCrewAuthError(message: string | undefined): { status: number; error: string } {
  const msg = (message || '').trim() || 'Failed to create login';
  if (/at least \d+ characters/i.test(msg)) {
    return { status: 400, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (/pwned|leaked password|weak.?password|not strong enough|compromised/i.test(msg)) {
    return {
      status: 400,
      error: 'That password is too common. Use a different one — six or more characters is enough.',
    };
  }
  if (/already|registered|exists/i.test(msg)) {
    return { status: 409, error: 'That email already has a login. Set a new password on the existing row, or use a different email.' };
  }
  return { status: 500, error: msg };
}

/** Sign in with the anon key so we learn whether the typed password is current,
 *  without writing a new hash. Session is local to this request. */
async function crewPasswordMatches(email: string, password: string): Promise<
  { match: boolean } | { error: string; status: number }
> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return { error: 'Auth is not configured.', status: 500 };
  }
  const client = createSupabaseClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (!error) {
    await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
    return { match: true };
  }
  if (/invalid login|invalid credentials|invalid_grant|wrong password/i.test(error.message || '')) {
    return { match: false };
  }
  return { error: error.message || 'Could not check that password.', status: 502 };
}

async function findAuthUserByEmail(supabase: ServiceClient, email: string) {
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) return { user: null as { id: string } | null, error };
  const user = (data.users || []).find(u => (u.email || '').toLowerCase() === email) || null;
  return { user, error: null };
}

async function ensureCrewAuthUser(
  supabase: ServiceClient,
  opts: { email: string; password: string; meta: Record<string, unknown> },
): Promise<{ user: { id: string } } | { error: string; status: number }> {
  const { data: created, error: authErr } = await supabase.auth.admin.createUser({
    email: opts.email,
    password: opts.password,
    email_confirm: true,
    user_metadata: opts.meta,
  });
  if (!authErr && created?.user) return { user: created.user };

  const exists = /already|registered|exists/i.test(authErr?.message || '');
  if (!exists) return mapCrewAuthError(authErr?.message);

  const found = await findAuthUserByEmail(supabase, opts.email);
  if (!found.user) return mapCrewAuthError(authErr?.message);

  const { error: updErr } = await supabase.auth.admin.updateUserById(found.user.id, {
    password: opts.password,
    email_confirm: true,
    user_metadata: opts.meta,
  });
  if (updErr) return mapCrewAuthError(updErr.message);
  return { user: found.user };
}
