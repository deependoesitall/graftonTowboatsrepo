'use client';
// Visible on every admin page while Sinclair Shop-now test mode is on.
// "Turn off test mode" uses the same Restore payload as Settings → Email.
import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { adminFetch, getAdminToken } from '@/lib/admin-auth';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import {
  SINCLAIR_TEST_MODE_EVENT,
  SINCLAIR_TEST_MODE_WARNING,
  notifySinclairTestModeChanged,
  restoreSinclairTestModePayload,
  type SinclairTestModeStatus,
} from '@/lib/sinclair-email-test-mode';

export function SinclairTestModeBanner() {
  const path = usePathname();
  const { confirm, dialog } = useConfirm();
  const [status, setStatus] = useState<SinclairTestModeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (): Promise<boolean> => {
    if (!getAdminToken()) {
      setStatus(null);
      return false;
    }
    try {
      const res = await adminFetch('/api/admin/sinclair-email-test-mode');
      if (!res.ok) {
        setStatus(null);
        return false;
      }
      const data = await res.json();
      setStatus({
        sinclair_email_test_mode: !!data.sinclair_email_test_mode,
        can_restore: !!data.can_restore,
        sinclair_order_emails: String(data.sinclair_order_emails || ''),
      });
      return true;
    } catch {
      setStatus(null);
      return false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let resolved = false;

    async function refresh() {
      const ok = await load();
      if (!cancelled) resolved = ok || !getAdminToken();
    }

    refresh();

    function onChange() {
      refresh();
    }
    window.addEventListener(SINCLAIR_TEST_MODE_EVENT, onChange);

    // Login happens on /admin without remounting the layout — poll briefly
    // until a session shows up, then stop.
    const poll = window.setInterval(() => {
      if (cancelled || resolved) return;
      if (getAdminToken()) refresh();
    }, 1500);

    return () => {
      cancelled = true;
      window.removeEventListener(SINCLAIR_TEST_MODE_EVENT, onChange);
      window.clearInterval(poll);
    };
  }, [path, load]);

  async function turnOff() {
    const ok = await confirm({
      title: "Turn off Sinclair's test mode?",
      message: "The next Shop-now email will go to Sinclair's store inboxes, not the test inbox.",
      cancelLabel: 'Keep test mode on',
      actions: [{ id: 'ok', label: 'Turn off test mode', variant: 'primary' }],
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    const payload = restoreSinclairTestModePayload(status?.sinclair_order_emails);
    const res = await adminFetch('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    setBusy(false);
    if (!res.ok) {
      let msg = 'Could not turn off test mode. Try again.';
      try {
        const err = await res.json();
        if (err?.error) msg = `Error: ${err.error}`;
      } catch { /* keep generic message */ }
      setError(msg);
      return;
    }
    notifySinclairTestModeChanged(false);
    setStatus(s => (s ? { ...s, sinclair_email_test_mode: false } : s));
  }

  if (!status?.sinclair_email_test_mode) return dialog;

  return (
    <>
      <div className="bg-amber-400 text-red-950 border-b-2 border-red-800 px-3 py-2.5" role="alert">
        <div className="w-full max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
          <div className="flex items-start gap-2 flex-1 min-w-0">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-800" aria-hidden />
            <p className="text-sm sm:text-base font-bold leading-snug">
              {SINCLAIR_TEST_MODE_WARNING}
            </p>
          </div>
          {status.can_restore && (
            <button
              type="button"
              onClick={turnOff}
              disabled={busy}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 bg-red-800 hover:bg-red-900 text-white font-bold text-sm px-3 py-2 rounded-lg disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Turn off test mode
            </button>
          )}
        </div>
        {error && (
          <p className="w-full max-w-7xl mx-auto mt-2 text-sm font-semibold text-red-950">
            {error}
          </p>
        )}
      </div>
      {dialog}
    </>
  );
}
