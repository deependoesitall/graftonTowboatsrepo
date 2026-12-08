// src/lib/company-boats.ts
//
// Plain helpers for one company with many boats (Tennessee Valley Towing,
// Dec 2026): placeholder names for adding several boats at once, sorting
// "Boat 2" before "Boat 10", and the "All boats" order history view.
// No database or browser access here, so it is all unit tested.
import { vesselKey } from '@/lib/vessel';

/** Most boats one "Add boats" press will make. */
export const MAX_BOATS_AT_ONCE = 25;

/** Role stored on each boat for a company login (one person, every boat). */
export const COMPANY_LOGIN_ROLE = 'office';

const PLACEHOLDER = /^boat\s*#?\s*(\d+)$/i;

/**
 * Next free "Boat N" names under a company. Numbering carries on from the
 * highest "Boat N" already there, and never reuses a name the company has.
 */
export function placeholderBoatNames(existing: string[], count: number): string[] {
  const n = Math.max(0, Math.min(MAX_BOATS_AT_ONCE, Math.floor(Number(count) || 0)));
  const taken = new Set(existing.map(e => vesselKey(e)).filter(Boolean));
  let next = 1;
  for (const name of existing) {
    const m = String(name || '').trim().match(PLACEHOLDER);
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  const out: string[] = [];
  while (out.length < n) {
    const name = `Boat ${next++}`;
    if (taken.has(vesselKey(name))) continue;
    taken.add(vesselKey(name));
    out.push(name);
  }
  return out;
}

/**
 * Names pasted one per line (or comma separated). Blank lines, repeats, and
 * names the company already has are dropped. Capped at MAX_BOATS_AT_ONCE.
 */
export function parseBoatNames(text: string, existing: string[] = []): { names: string[]; skipped: string[] } {
  const taken = new Set(existing.map(e => vesselKey(e)).filter(Boolean));
  const names: string[] = [];
  const skipped: string[] = [];
  for (const raw of String(text || '').split(/[\n,]+/)) {
    const name = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) continue;
    const key = vesselKey(name);
    if (!key || taken.has(key)) { skipped.push(name); continue; }
    if (names.length >= MAX_BOATS_AT_ONCE) { skipped.push(name); continue; }
    taken.add(key);
    names.push(name);
  }
  return { names, skipped };
}

/** "Boat 2" before "Boat 10". */
export function compareBoatNames(a: string, b: string): number {
  return String(a || '').localeCompare(String(b || ''), 'en', { numeric: true, sensitivity: 'base' });
}

/** Cleaned boat name for a rename, or an error to show. */
export function cleanBoatName(raw: unknown): { name: string; key: string } | { error: string } {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) return { error: 'Type a boat name.' };
  const key = vesselKey(name);
  if (!key) return { error: 'Type a boat name.' };
  return { name, key };
}

/**
 * Account → Past orders for a login on more than one boat. 'all' shows every
 * boat's orders together; 'boat' shows only the boat they are ordering as.
 * A login on one boat always sees everything it can see.
 */
export function showInHistory(
  view: 'boat' | 'all',
  boatCount: number,
  matchesActiveBoat: boolean,
): boolean {
  if (boatCount < 2 || view === 'all') return true;
  return matchesActiveBoat;
}
