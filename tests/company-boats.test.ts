import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  placeholderBoatNames, parseBoatNames, compareBoatNames, cleanBoatName, showInHistory, MAX_BOATS_AT_ONCE,
} from '@/lib/company-boats';
import { buildSetPasswordEmail } from '@/lib/customer-emails';

test('placeholders start at Boat 1 for a new company', () => {
  assert.deepEqual(placeholderBoatNames([], 3), ['Boat 1', 'Boat 2', 'Boat 3']);
});

test('placeholders carry on from the highest Boat N', () => {
  assert.deepEqual(placeholderBoatNames(['Boat 1', 'boat 4', 'Miss Kara'], 2), ['Boat 5', 'Boat 6']);
});

test('placeholders never reuse a name the company has (any spelling)', () => {
  // "Boat #2" and "BOAT 3" count; numbering skips past them.
  assert.deepEqual(placeholderBoatNames(['Boat #2'], 2), ['Boat 3', 'Boat 4']);
});

test('placeholder count is clamped', () => {
  assert.equal(placeholderBoatNames([], 0).length, 0);
  assert.equal(placeholderBoatNames([], -4).length, 0);
  assert.equal(placeholderBoatNames([], 999).length, MAX_BOATS_AT_ONCE);
  assert.equal(placeholderBoatNames([], Number('abc')).length, 0);
});

test('pasted names: one per line, blanks and repeats dropped', () => {
  const r = parseBoatNames('M/V Kara Lynn\n\n  Miss Ellie  \nmv kara lynn\nBoat 1', ['Boat 1']);
  assert.deepEqual(r.names, ['M/V Kara Lynn', 'Miss Ellie']);
  assert.deepEqual(r.skipped, ['mv kara lynn', 'Boat 1']);
});

test('pasted names: commas work too, and the cap holds', () => {
  assert.deepEqual(parseBoatNames('A Boat, Second Boat').names.length, 2);
  const many = Array.from({ length: MAX_BOATS_AT_ONCE + 3 }, (_, i) => `Hull ${i + 1}`).join('\n');
  const r = parseBoatNames(many);
  assert.equal(r.names.length, MAX_BOATS_AT_ONCE);
  assert.equal(r.skipped.length, 3);
});

test('boats sort Boat 2 before Boat 10', () => {
  const sorted = ['Boat 10', 'Boat 2', 'Boat 1'].sort(compareBoatNames);
  assert.deepEqual(sorted, ['Boat 1', 'Boat 2', 'Boat 10']);
});

test('rename cleans spaces and refuses blank', () => {
  assert.deepEqual(cleanBoatName('  Miss   Kara  '), { name: 'Miss Kara', key: 'misskara' });
  assert.ok('error' in cleanBoatName('   '));
  assert.ok('error' in cleanBoatName('...'));
});

test('history: one boat always shows everything', () => {
  assert.equal(showInHistory('boat', 1, false), true);
  assert.equal(showInHistory('boat', 0, false), true);
});

test('history: several boats, This boat filters and All boats shows all', () => {
  assert.equal(showInHistory('boat', 5, false), false);
  assert.equal(showInHistory('boat', 5, true), true);
  assert.equal(showInHistory('all', 5, false), true);
});

test('set-password email carries the link and escapes names', () => {
  const e = buildSetPasswordEmail({
    firstName: 'Kara <b>', vesselName: 'Tennessee Valley Towing', loginEmail: 'k@example.com',
    link: 'https://example.com/auth/confirm?token_hash=abc&type=recovery',
  });
  assert.match(e.subject, /Tennessee Valley Towing/);
  assert.match(e.html, /token_hash=abc&amp;type=recovery/);
  assert.match(e.html, /Kara &lt;b&gt;/);
  assert.match(e.html, /Forgot password/);
  assert.doesNotMatch(e.html, /Password<\/span>/); // no password printed
});
