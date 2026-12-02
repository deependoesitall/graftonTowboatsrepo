import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { DEFAULT_SINCLAIR_ORDER_EMAILS } from '@/lib/email';
import {
  SINCLAIR_TEST_MODE_WARNING,
  restoreSinclairTestModePayload,
} from '@/lib/sinclair-email-test-mode';

test('warning copy is plain and has no layout-direction wording', () => {
  assert.match(SINCLAIR_TEST_MODE_WARNING, /Sinclair's test mode is ON/i);
  assert.match(SINCLAIR_TEST_MODE_WARNING, /NOT going to Sinclair/i);
  assert.match(SINCLAIR_TEST_MODE_WARNING, /test inbox/i);
  assert.doesNotMatch(SINCLAIR_TEST_MODE_WARNING, /\b(left|right|above|below|beside)\b/i);
});

test('restore payload matches Settings Restore: flag off, held inboxes kept', () => {
  const held = 'sinclairfoods@jerseyville-il.net, dwittman@jerseyville-il.net';
  assert.deepEqual(restoreSinclairTestModePayload(held), {
    sinclair_email_test_mode: false,
    sinclair_order_emails: held,
  });
});

test('restore payload refills the known Sinclair desk when held inboxes are blank', () => {
  assert.deepEqual(restoreSinclairTestModePayload(''), {
    sinclair_email_test_mode: false,
    sinclair_order_emails: DEFAULT_SINCLAIR_ORDER_EMAILS,
  });
  assert.deepEqual(restoreSinclairTestModePayload(null), {
    sinclair_email_test_mode: false,
    sinclair_order_emails: DEFAULT_SINCLAIR_ORDER_EMAILS,
  });
});

test('banner turns test mode off through the existing settings PATCH', () => {
  const src = readFileSync('src/components/admin/SinclairTestModeBanner.tsx', 'utf8');
  assert.match(src, /restoreSinclairTestModePayload/);
  assert.match(src, /adminFetch\('\/api\/admin\/settings'/);
  assert.match(src, /method: 'PATCH'/);
  assert.match(src, /Turn off test mode/);
});

test('settings Restore uses the same shared payload helper', () => {
  const src = readFileSync('src/app/admin/settings/page.tsx', 'utf8');
  assert.match(src, /restoreSinclairTestModePayload/);
  assert.match(src, /SINCLAIR_TEST_MODE_WARNING/);
});
