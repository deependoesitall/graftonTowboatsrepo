'use client';
// src/components/admin/AddCrewForm.tsx
//
// Customers → Logins: the one small form behind every "+".
//   login   — a login on this boat
//   boat    — a boat under this company, with an optional first login
//   company — a company and its first boat, with an optional first login
//   companyLogin — one login for every boat under a company (office contact)
// A login can get a typed password or an emailed set-password link.
// A login whose email already has an account links that account instead.
// All of it goes through src/lib/crew-setup.ts, the same steps the other
// customer forms use.
import { useEffect, useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { CrewRoleField } from '@/components/admin/CrewRoleField';
import { MIN_PASSWORD_LENGTH } from '@/lib/password-rules';
import { isValidEmail } from '@/lib/email-address';
import { accountExists, addBoat, addCompany, addCompanyLogin, addLoginToBoat } from '@/lib/crew-setup';
import { COMPANY_LOGIN_ROLE } from '@/lib/company-boats';
import type { OnboardCardData } from '@/components/admin/OnboardSendCard';

type Named = { id: string; name: string };
export type AddCrewMode =
  | { kind: 'login'; boat: Named }
  | { kind: 'boat'; company: Named }
  | { kind: 'company' }
  | { kind: 'companyLogin'; company: Named; firstBoat: Named; boatCount: number };

export type AddCrewDone = {
  message: string;
  error?: string;
  /** Set when a login was made but not emailed, so the send card can open. */
  card?: OnboardCardData;
  boatId?: string;
};

export function AddCrewForm({ mode, onDone, onCancel }: {
  mode: AddCrewMode;
  onDone: (r: AddCrewDone) => void;
  onCancel: () => void;
}) {
  const [company, setCompany] = useState('');
  const [boat, setBoat] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('cook');
  const [sendWelcome, setSendWelcome] = useState(true);
  const [howIn, setHowIn] = useState<'password' | 'link'>('password');
  const [existing, setExisting] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // What this form already made, so pressing again after an error never
  // makes a second company or boat.
  const made = useRef<{ company?: Named; boat?: Named }>({});

  const addr = email.trim().toLowerCase();
  const emailOk = isValidEmail(addr);
  useEffect(() => {
    setExisting(null);
    if (!emailOk) return;
    const t = window.setTimeout(() => { accountExists(addr).then(setExisting).catch(() => setExisting(null)); }, 350);
    return () => window.clearTimeout(t);
  }, [addr, emailOk]);

  const loginOnly = mode.kind === 'login' || mode.kind === 'companyLogin';
  const wantsLogin = loginOnly || !!email.trim();
  const viaLink = howIn === 'link' && existing !== true;
  const needsPassword = wantsLogin && existing !== true && !viaLink;
  const ready =
    (mode.kind !== 'company' || !!company.trim()) &&
    (loginOnly || !!boat.trim()) &&
    (!wantsLogin || (emailOk && (!needsPassword || password.trim().length >= MIN_PASSWORD_LENGTH)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setError('');
    try {
      let co: Named | undefined = mode.kind === 'boat' ? mode.company : made.current.company;
      if (mode.kind === 'company' && !co) co = made.current.company = await addCompany(company);
      let bt: Named | undefined = mode.kind === 'login' ? mode.boat
        : mode.kind === 'companyLogin' ? mode.firstBoat : made.current.boat;
      if (!bt && co) bt = made.current.boat = await addBoat(co.id, boat);
      if (!bt) throw new Error('Could not add the boat.');
      const where = mode.kind === 'company' ? `${bt.name}, ${co?.name}`
        : mode.kind === 'companyLogin' ? `every ${mode.company.name} boat` : bt.name;

      if (!wantsLogin) {
        onDone({ message: mode.kind === 'company' ? `Added ${co?.name} with ${bt.name}.` : `Added ${bt.name}.`, boatId: bt.id });
        return;
      }
      const parts = name.trim().split(/\s+/);
      const first = parts[0] || '';
      const last = parts.slice(1).join(' ');
      const isCompanyLogin = mode.kind === 'companyLogin';
      const r = await addLoginToBoat(
        isCompanyLogin ? { id: bt.id, name: mode.company.name } : bt,
        { first, last, email: addr, password, role: isCompanyLogin ? COMPANY_LOGIN_ROLE : role, sendWelcome, passwordLink: viaLink },
      );
      if (isCompanyLogin) await addCompanyLogin(mode.company.id, addr, name.trim());
      const who = name.trim() || addr;
      if (r.linkedExisting) {
        onDone({ message: `${addr} already had an account. It is now on ${where}; their password is unchanged.`, boatId: bt.id });
      } else if (r.emailed) {
        onDone({
          message: viaLink
            ? `${who} can sign in for ${where} once they set a password. Set-password link sent to ${addr}.`
            : `${who} can sign in for ${where}. Welcome email sent to ${addr}.`,
          boatId: bt.id,
        });
      } else if (viaLink) {
        onDone({
          message: `${who} has a login for ${where}.`,
          error: `The set-password link did not send${r.emailError ? `: ${r.emailError}` : ''}. Use Send onboarding on their row to set a password instead.`,
          boatId: bt.id,
        });
      } else {
        onDone({
          message: `${who} can sign in for ${where}.`,
          error: r.emailError ? `The welcome email did not send: ${r.emailError}` : undefined,
          card: { name: name.trim(), email: addr, vessel: bt.name, password: password.trim() },
          boatId: bt.id,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const title = mode.kind === 'login' ? `Add a login to ${mode.boat.name}`
    : mode.kind === 'boat' ? `Add a boat to ${mode.company.name}`
    : mode.kind === 'companyLogin' ? `Add a company login to ${mode.company.name}` : 'New company';
  const button = mode.kind === 'login' ? 'Add login' : mode.kind === 'boat' ? 'Add boat'
    : mode.kind === 'companyLogin' ? 'Add company login' : 'Add company';

  return (
    <form onSubmit={submit} className="rounded-xl border border-brand-river/25 bg-white p-3.5 space-y-3">
      <p className="text-sm font-bold text-brand-navy">{title}</p>
      {mode.kind === 'companyLogin' && (
        <p className="text-xs text-gray-500">
          For the office contact. They can order for all {mode.boatCount} {mode.company.name} boat{mode.boatCount === 1 ? '' : 's'},
          and any boat added later, and see every boat&apos;s orders together.
        </p>
      )}

      {!loginOnly && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {mode.kind === 'company' && (
            <input className="input-base" placeholder="Company" value={company} autoFocus autoComplete="off"
              onChange={e => setCompany(e.target.value)} />
          )}
          <input className="input-base" placeholder="Boat" value={boat} autoComplete="off" autoFocus={mode.kind === 'boat'}
            onChange={e => setBoat(e.target.value)} />
        </div>
      )}

      {!loginOnly && (
        <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400 pt-1">First login (optional)</p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <input className="input-base" placeholder="Name" value={name} autoComplete="off" autoFocus={loginOnly}
          onChange={e => setName(e.target.value)} />
        <input className="input-base" placeholder="Email" type="email" inputMode="email" value={email} autoComplete="off"
          onChange={e => setEmail(e.target.value)} />
        {needsPassword && (
          <input className="input-base font-mono" placeholder={`Password (${MIN_PASSWORD_LENGTH}+ characters)`} type="text"
            value={password} autoComplete="off" onChange={e => setPassword(e.target.value)} />
        )}
      </div>
      {existing === true && (
        <p className="text-xs text-brand-river">
          {addr} already has an account. It will be linked to this boat and keeps its own password.
        </p>
      )}
      {wantsLogin && existing !== true && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-700">
          <label className="flex items-center gap-2 min-h-[32px]">
            <input type="radio" name="how-in" className="w-4 h-4" checked={howIn === 'password'} onChange={() => setHowIn('password')} />
            Type a password
          </label>
          <label className="flex items-center gap-2 min-h-[32px]">
            <input type="radio" name="how-in" className="w-4 h-4" checked={howIn === 'link'} onChange={() => setHowIn('link')} />
            Email a set-password link
          </label>
        </div>
      )}
      {wantsLogin && viaLink && (
        <p className="text-xs text-gray-500">They get an email with a button to choose their own password.</p>
      )}
      {wantsLogin && (
        <>
          {mode.kind !== 'companyLogin' && <CrewRoleField value={role} onChange={setRole} />}
          {existing !== true && !viaLink && (
            <label className="flex items-center gap-2 text-sm text-gray-700 min-h-[32px]">
              <input type="checkbox" className="w-4 h-4" checked={sendWelcome} onChange={e => setSendWelcome(e.target.checked)} />
              Email them their login
            </label>
          )}
        </>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={!ready || busy}
          className="btn-primary text-sm min-h-[44px] inline-flex items-center gap-1.5 disabled:opacity-40">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          {button}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-gray-500 hover:text-gray-700 px-2 min-h-[44px]">
          Cancel
        </button>
      </div>
    </form>
  );
}
