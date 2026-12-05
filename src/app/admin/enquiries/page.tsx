'use client';
// src/app/admin/enquiries/page.tsx
//
// Website enquiries: what people typed into the contact form on the website,
// newest first. Jen and Mary Karen tick each one "handled" once they've replied.
// Spam the form parked is hidden unless "Show spam" is on.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, Loader2, Mail, Phone, ShieldAlert } from 'lucide-react';
import { adminFetch, getAdminRole, isGtsRole } from '@/lib/admin-auth';
import { cn } from '@/lib/utils';

type Enquiry = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  vessel: string | null;
  message: string;
  created_at: string;
  email_failed: boolean;
  is_spam: boolean;
  handled: boolean;
  handled_at: string | null;
  handled_by: string | null;
};

/** "Dec 1, 2026, 7:36 AM" in Central time. */
function when(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export default function EnquiriesPage() {
  const [rows, setRows] = useState<Enquiry[] | null>(null);
  const [handledSupported, setHandledSupported] = useState(true);
  const [error, setError] = useState('');
  const [showSpam, setShowSpam] = useState(false);
  const [hideHandled, setHideHandled] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => { setAllowed(isGtsRole(getAdminRole())); }, []);

  const load = useCallback(async () => {
    const res = await adminFetch('/api/admin/website-enquiries');
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setRows(j.enquiries || []);
      setHandledSupported(j.handled_supported !== false);
      setError('');
    } else {
      setError(j.error || 'Could not load website enquiries.');
    }
  }, []);
  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  async function setHandled(r: Enquiry, handled: boolean) {
    setBusyId(r.id); setError('');
    try {
      const res = await adminFetch('/api/admin/website-enquiries', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: r.id, handled }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error || 'Could not save that. Please try again.'); return; }
      setRows(prev => (prev || []).map(x => x.id === r.id
        ? { ...x, handled: !!j.enquiry?.handled, handled_at: j.enquiry?.handled_at ?? null, handled_by: j.enquiry?.handled_by ?? null }
        : x));
    } finally {
      setBusyId(null);
    }
  }

  const counts = useMemo(() => {
    const real = (rows || []).filter(r => !r.is_spam);
    return { open: real.filter(r => !r.handled).length, spam: (rows || []).filter(r => r.is_spam).length };
  }, [rows]);

  const visible = useMemo(() => (rows || []).filter(r =>
    (showSpam || !r.is_spam) && !(hideHandled && handledSupported && r.handled),
  ), [rows, showSpam, hideHandled, handledSupported]);

  if (allowed === false) {
    return <p className="text-sm text-gray-600">Website enquiries are only for Grafton Towboat Services staff.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-brand-green">Website enquiries</h1>
          <p className="text-sm text-gray-600">
            Messages from the contact form on the website. Tick &ldquo;Mark handled&rdquo; once you have replied.
            {rows && <> {counts.open === 0 ? 'Nothing is waiting for a reply.' : `${counts.open} waiting for a reply.`}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {handledSupported && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={hideHandled} onChange={e => setHideHandled(e.target.checked)} className="w-4 h-4" />
              Hide handled
            </label>
          )}
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={showSpam} onChange={e => setShowSpam(e.target.checked)} className="w-4 h-4" />
            Show spam{rows && counts.spam > 0 ? ` (${counts.spam})` : ''}
          </label>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      {!handledSupported && rows && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You can read every enquiry here, but ticking them off is not switched on yet.
        </div>
      )}

      {rows === null && !error && (
        <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
      )}

      {rows && visible.length === 0 && (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">
          {rows.length === 0 ? 'No enquiries yet.' : 'Nothing to show. Change the filters to see more.'}
        </div>
      )}

      <ul className="space-y-3">
        {visible.map(r => (
          <li key={r.id} className={cn(
            'rounded-xl border bg-white p-4 shadow-sm',
            r.is_spam ? 'border-gray-200 opacity-70' : r.handled ? 'border-gray-200' : 'border-brand-green/40',
          )}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-gray-900">{r.name}</span>
                  {r.vessel && <span className="text-sm text-gray-600">{r.vessel}</span>}
                  {r.is_spam && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-gray-600">
                      <ShieldAlert className="w-3 h-3" /> Spam
                    </span>
                  )}
                  {r.email_failed && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800">
                      Email did not send
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {r.email && (
                    <a href={`mailto:${r.email}`} className="inline-flex items-center gap-1 text-brand-green hover:underline break-all">
                      <Mail className="w-3.5 h-3.5 shrink-0" /> {r.email}
                    </a>
                  )}
                  {r.phone && (
                    <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-brand-green hover:underline">
                      <Phone className="w-3.5 h-3.5 shrink-0" /> {r.phone}
                    </a>
                  )}
                  <span className="text-gray-500">{when(r.created_at)}</span>
                </div>
              </div>

              {handledSupported && (
                <button
                  type="button"
                  onClick={() => setHandled(r, !r.handled)}
                  disabled={busyId === r.id}
                  aria-pressed={r.handled}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold transition-colors disabled:opacity-60',
                    r.handled
                      ? 'border-green-300 bg-green-50 text-green-800 hover:bg-green-100'
                      : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50',
                  )}
                >
                  {busyId === r.id
                    ? <Loader2 className="w-4 h-4 animate-spin" />
                    : r.handled ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                  {r.handled ? 'Handled' : 'Mark handled'}
                </button>
              )}
            </div>

            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">{r.message}</p>

            {r.handled && (
              <p className="mt-2 text-xs text-gray-500">
                Handled{r.handled_by ? ` by ${r.handled_by}` : ''}{r.handled_at ? ` on ${when(r.handled_at)}` : ''}.
                {' '}Tap &ldquo;Handled&rdquo; again to undo.
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
