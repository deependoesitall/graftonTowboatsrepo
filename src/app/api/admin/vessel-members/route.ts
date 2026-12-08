// src/app/api/admin/vessel-members/route.ts
// GET — companies → vessels → members for Jen's Accounts / Logins UI
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/admin-auth-server';
import { listAuthUsers } from '@/lib/auth-user-dates';
import { compareBoatNames } from '@/lib/company-boats';
import { vesselKey } from '@/lib/vessel';

export async function GET(req: NextRequest) {
  const session = requireAdmin(req, { gtsOnly: true });
  if (session instanceof NextResponse) return session;

  const q = (req.nextUrl.searchParams.get('q') || '').trim().toLowerCase();
  const supabase = createServiceClient();

  const { data, error } = await supabase
    .from('vessel_members')
    .select(`
      id,
      user_id,
      email,
      display_name,
      role,
      created_at,
      vessel:vessels(
        id,
        name,
        company:companies(id, name)
      )
    `)
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Signed-up and last-sign-in dates live on the Auth user, not the row.
  const authDates = new Map<string, { created_at: string | null; last_sign_in_at: string | null }>();
  try {
    for (const u of await listAuthUsers(supabase)) authDates.set(u.id, u);
  } catch {
    // Dates are extra; the list still works without them.
  }

  type Row = {
    id: string;
    user_id: string;
    email: string | null;
    display_name: string | null;
    role: string;
    created_at: string;
    vessel?: {
      id?: string;
      name?: string;
      company?: { id?: string; name?: string } | { id?: string; name?: string }[] | null;
    } | {
      id?: string;
      name?: string;
      company?: { id?: string; name?: string } | { id?: string; name?: string }[] | null;
    }[] | null;
  };

  // Company logins (migration 107). Before 107 runs the table is missing and
  // this list is simply empty.
  type CompanyLogin = { company_id: string; user_id: string; email: string | null; display_name: string | null; created_at: string };
  const { data: clRows, error: clErr } = await supabase
    .from('company_logins')
    .select('company_id, user_id, email, display_name, created_at')
    .order('created_at');
  const companyLoginsReady = !clErr;
  const companyLogins = (clRows || []) as CompanyLogin[];
  const isCompanyLogin = new Set(companyLogins.map(c => `${c.company_id}|${c.user_id}`));

  const members = ((data || []) as Row[]).map((row) => {
    const vesselRel = Array.isArray(row.vessel) ? row.vessel[0] : row.vessel;
    const companyRel = vesselRel?.company;
    const company = Array.isArray(companyRel) ? companyRel[0] : companyRel;
    return {
      id: row.id,
      user_id: row.user_id,
      email: row.email,
      display_name: row.display_name,
      role: row.role,
      created_at: row.created_at,
      signed_up_at: authDates.get(row.user_id)?.created_at ?? null,
      last_sign_in_at: authDates.get(row.user_id)?.last_sign_in_at ?? null,
      vessel_id: vesselRel?.id || null,
      vessel_name: vesselRel?.name || null,
      company_id: company?.id || null,
      company_name: company?.name || null,
    };
  }).filter((m) => {
    if (!q) return true;
    const hay = [m.display_name, m.email, m.vessel_name, m.company_name, m.role]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  // Group for UI convenience: company → vessel → members
  const companiesMap = new Map<string, {
    id: string;
    name: string;
    vessels: Map<string, {
      id: string;
      name: string;
      members: typeof members;
    }>;
  }>();

  for (const m of members) {
    const cKey = m.company_id || '_none';
    const cName = m.company_name || 'Unassigned company';
    if (!companiesMap.has(cKey)) {
      companiesMap.set(cKey, { id: cKey, name: cName, vessels: new Map() });
    }
    const company = companiesMap.get(cKey)!;
    const vKey = m.vessel_id || '_none';
    const vName = m.vessel_name || 'Unassigned boat';
    if (!company.vessels.has(vKey)) {
      company.vessels.set(vKey, { id: vKey, name: vName, members: [] });
    }
    // A company login sits on every boat; show it once, with the company.
    if (m.company_id && isCompanyLogin.has(`${m.company_id}|${m.user_id}`)) continue;
    company.vessels.get(vKey)!.members.push(m);
  }

  // Boats with no logins yet still show, so a login can be added to them.
  const { data: allBoats } = await supabase.from('vessels').select('id, name, company:companies(id, name)');
  type BoatRow = { id: string; name: string; company?: { id?: string; name?: string } | { id?: string; name?: string }[] | null };
  for (const b of (allBoats || []) as BoatRow[]) {
    const c = Array.isArray(b.company) ? b.company[0] : b.company;
    if (!c?.id) continue;
    if (q && ![b.name, c.name].join(' ').toLowerCase().includes(q)) continue;
    if (!companiesMap.has(c.id)) companiesMap.set(c.id, { id: c.id, name: c.name || '', vessels: new Map() });
    const company = companiesMap.get(c.id)!;
    if (!company.vessels.has(b.id)) company.vessels.set(b.id, { id: b.id, name: b.name, members: [] });
  }

  // Courtesy billing is set by staff per order; the ledger shows which boats
  // have had it before (the order screen pre-selects it for those). Read only.
  const courtesyKeys = new Set<string>();
  const { data: courtesyRows } = await supabase
    .from('deliveries')
    .select('company_id, vessel_name')
    .or('grocery_mode.eq.sinclair_courtesy,bill_for_groceries.eq.true')
    .limit(5000);
  for (const d of (courtesyRows || []) as Array<{ company_id: string | null; vessel_name: string | null }>) {
    const k = vesselKey(d.vessel_name);
    if (k) courtesyKeys.add(k);
  }

  const companies = [...companiesMap.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({
      id: c.id,
      name: c.name,
      company_logins: companyLogins
        .filter(l => l.company_id === c.id)
        .map(l => ({
          user_id: l.user_id,
          email: l.email,
          display_name: l.display_name,
          signed_up_at: authDates.get(l.user_id)?.created_at ?? null,
          last_sign_in_at: authDates.get(l.user_id)?.last_sign_in_at ?? null,
        })),
      vessels: [...c.vessels.values()]
        .sort((a, b) => compareBoatNames(a.name, b.name))
        .map((v) => ({
          id: v.id,
          name: v.name,
          courtesy_before: courtesyKeys.has(vesselKey(v.name)),
          // Newest account first.
          members: [...v.members].sort((x, y) =>
            Date.parse(y.signed_up_at || y.created_at || '0') - Date.parse(x.signed_up_at || x.created_at || '0')),
        })),
    }));

  return NextResponse.json({ members, companies, company_logins_ready: companyLoginsReady });
}
