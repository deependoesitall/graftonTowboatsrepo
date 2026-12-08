// src/lib/crew-setup.ts
//
// The steps every "add a customer" form in the admin takes, in one place:
// add a company, add a boat, put a login on a boat, send the welcome email.
// Customers → Logins, its New sign-ups list and Emails → New customer all use
// these, and each one calls the same admin APIs it always did.
//
// Client side (uses the admin session through adminFetch).
import { adminFetch } from '@/lib/admin-auth';

type Named = { id: string; name: string };

async function post(url: string, body: unknown): Promise<{ ok: boolean; j: Record<string, unknown> & { error?: string } }> {
  const res = await adminFetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { ok: res.ok, j: await res.json().catch(() => ({})) };
}

/** Same company spelled with different case or punctuation. */
export function companyNameKey(name: string): string {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Reuses a company already on file (the deliveries ledger adds companies with
 * no boats yet, and they do not show in Logins until they have one), so New
 * company never fails on a name that is already taken.
 */
export async function addCompany(name: string): Promise<Named> {
  try {
    const res = await adminFetch('/api/admin/companies');
    const list = res.ok ? ((await res.json()).companies as Named[] | undefined) || [] : [];
    const hit = list.find(c => companyNameKey(c.name) === companyNameKey(name));
    if (hit) return { id: hit.id, name: hit.name };
  } catch { /* fall through to adding it */ }
  const { ok, j } = await post('/api/admin/companies', { name: name.trim() });
  const c = j.company as Named | undefined;
  if (!ok || !c?.id) throw new Error(j.error || 'Could not add the company.');
  return { id: c.id, name: c.name };
}

/** Reuses a boat of the same name under that company rather than making a second. */
export async function addBoat(companyId: string, name: string): Promise<Named> {
  const { ok, j } = await post('/api/admin/vessels', { company_id: companyId, name: name.trim(), backfill_orders: true });
  const v = j.vessel as Named | undefined;
  if (!ok || !v?.id) throw new Error(j.error || 'Could not add the boat.');
  return { id: v.id, name: v.name };
}

/** Put an account that already exists on a boat. Its password is not touched. */
export async function linkAccountToBoat(account: { user_id?: string; email?: string }, vesselId: string, role: string): Promise<void> {
  const { ok, j } = await post('/api/admin/signups', { ...account, vessel_id: vesselId, role });
  if (!ok) throw new Error(j.error || 'Could not link the account.');
}

export async function accountExists(email: string): Promise<boolean> {
  const res = await fetch('/api/auth/check-email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  const j = await res.json().catch(() => ({}));
  return j.exists === true;
}

export type WelcomeVars = { firstName: string; vesselName: string; loginEmail: string; password: string };

export async function sendWelcomeEmail(to: string, vars: WelcomeVars, test = false): Promise<{ to?: string }> {
  const { ok, j } = await post('/api/admin/customer-email', { template: 'welcome', to: [to.trim()], vars, ...(test ? { test: true } : {}) });
  if (!ok) throw new Error(j.error || 'The email did not send.');
  return { to: j.to as string | undefined };
}

export type NewLogin = {
  first: string; last: string; email: string; password: string; role: string; sendWelcome: boolean;
  /** Email a set-password link instead of a typed password. */
  passwordLink?: boolean;
};
export type LoginResult = { linkedExisting: boolean; emailed: boolean; emailError?: string };

/**
 * Put a login on a boat. If the email already has an account, that account
 * is linked to the boat as it is (no new password, no welcome email, since
 * there is no password to put in it). Otherwise the login is created and,
 * when asked, the welcome email goes out with the password just set.
 */
export async function addLoginToBoat(boat: Named, login: NewLogin): Promise<LoginResult> {
  const email = login.email.trim().toLowerCase();
  if (await accountExists(email)) {
    await linkAccountToBoat({ email }, boat.id, login.role);
    return { linkedExisting: true, emailed: false };
  }
  const { ok, j } = await post(`/api/admin/vessels/${boat.id}/members`, {
    // The login needs a first name; with none typed it is filed as "<boat> crew".
    first_name: login.first.trim() || `${boat.name} crew`,
    last_name: login.last.trim(),
    email,
    ...(login.passwordLink ? { password_link: true } : { password: login.password.trim() }),
    role: login.role,
  });
  if (!ok) throw new Error(j.error || 'Could not create the login.');
  if (login.passwordLink) {
    try {
      await sendSetPasswordLink(email, login.first.trim(), boat.name);
      return { linkedExisting: false, emailed: true };
    } catch (e) {
      return { linkedExisting: false, emailed: false, emailError: e instanceof Error ? e.message : 'The email did not send.' };
    }
  }
  if (!login.sendWelcome) return { linkedExisting: false, emailed: false };
  try {
    await sendWelcomeEmail(email, {
      firstName: login.first.trim(), vesselName: boat.name, loginEmail: email, password: login.password.trim(),
    });
    return { linkedExisting: false, emailed: true };
  } catch (e) {
    return { linkedExisting: false, emailed: false, emailError: e instanceof Error ? e.message : 'The email did not send.' };
  }
}

/** Email a one-time link that opens Set New Password. Goes only to that login. */
export async function sendSetPasswordLink(email: string, firstName: string, boatName: string): Promise<void> {
  const { ok, j } = await post('/api/admin/set-password-link', { email: email.trim().toLowerCase(), first_name: firstName, boat_name: boatName });
  if (!ok) throw new Error(j.error || 'The email did not send.');
}

/** Add boats: several at once under one company. */
export async function addBoats(companyId: string, names: string[]): Promise<{ added: Named[]; skipped: string[] }> {
  const { ok, j } = await post('/api/admin/vessels', { company_id: companyId, names });
  if (!ok) throw new Error(j.error || 'Could not add the boats.');
  return { added: (j.vessels as Named[]) || [], skipped: (j.skipped as string[]) || [] };
}

async function send(method: 'PATCH' | 'DELETE', url: string, body: unknown) {
  const res = await adminFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'That did not save.');
  return j as Record<string, unknown>;
}

/** Rename a boat. Its order history stays with it. */
export async function renameBoat(boatId: string, name: string): Promise<Named> {
  const j = await send('PATCH', '/api/admin/vessels', { id: boatId, name });
  return j.vessel as Named;
}

/** Rename a company (same route the deliveries ledger uses). */
export async function renameCompany(companyId: string, name: string): Promise<Named> {
  const j = await send('PATCH', '/api/admin/companies', { id: companyId, name: name.trim() });
  return j.company as Named;
}

/** Make an existing login a company login: every boat, now and later. */
export async function addCompanyLogin(companyId: string, email: string, displayName: string): Promise<{ boats: number }> {
  const { ok, j } = await post(`/api/admin/companies/${companyId}/logins`, { email: email.trim().toLowerCase(), display_name: displayName.trim() });
  if (!ok) throw new Error(j.error || 'Could not make the company login.');
  return { boats: Number(j.boats) || 0 };
}

export async function removeCompanyLogin(companyId: string, userId: string): Promise<{ deletedAccount: boolean }> {
  const j = await send('DELETE', `/api/admin/companies/${companyId}/logins`, { user_id: userId });
  return { deletedAccount: j.deleted_account === true };
}
