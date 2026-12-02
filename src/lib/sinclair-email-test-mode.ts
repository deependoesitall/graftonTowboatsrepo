// Shared Sinclair Shop-now test-mode copy and the Restore payload.
// The live flag is admin_settings.sinclair_email_test_mode — do not invent another.
//
// This module is imported by client components, so it must not import
// src/lib/email.ts (that file pulls in pdfkit, which Next cannot bundle
// for the browser). The fallback inbox list is the same string as
// DEFAULT_SINCLAIR_ORDER_EMAILS in email.ts.

/** Known Sinclair desk — used only when the held store list is blank. */
export const SINCLAIR_HELD_EMAILS_FALLBACK =
  'sinclairfoods@jerseyville-il.net, dwittman@jerseyville-il.net';

export const SINCLAIR_TEST_MODE_WARNING =
  "Sinclair's test mode is ON. Real orders are NOT going to Sinclair's, only to the test inbox.";

/** Browser event so the admin banner and Settings stay in sync. */
export const SINCLAIR_TEST_MODE_EVENT = 'gts:sinclair-test-mode';

export type SinclairTestModeStatus = {
  sinclair_email_test_mode: boolean;
  can_restore: boolean;
  sinclair_order_emails: string;
};

/** Same payload Settings EMAIL "Restore Sinclair's emails" sends. */
export function restoreSinclairTestModePayload(heldEmails?: string | null) {
  const held = (heldEmails || '').trim() || SINCLAIR_HELD_EMAILS_FALLBACK;
  return {
    sinclair_email_test_mode: false as const,
    sinclair_order_emails: held,
  };
}

export function notifySinclairTestModeChanged(on: boolean) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SINCLAIR_TEST_MODE_EVENT, { detail: { on } }));
}
