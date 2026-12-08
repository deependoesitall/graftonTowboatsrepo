'use client';
// src/components/admin/AddBoatsForm.tsx
//
// Customers → Logins → Add boats. Several boats under one company in one go:
// "How many boats?" makes Boat 1, Boat 2, … (carrying on from any Boat N the
// company already has), or names can be typed one per line. Boats can be
// renamed any time after, and their orders stay with them.
import { useMemo, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { addBoats } from '@/lib/crew-setup';
import { MAX_BOATS_AT_ONCE, parseBoatNames, placeholderBoatNames } from '@/lib/company-boats';

type Named = { id: string; name: string };

export function AddBoatsForm({ company, existing, onDone, onCancel }: {
  company: Named;
  existing: string[];
  onDone: (r: { message: string; error?: string }) => void;
  onCancel: () => void;
}) {
  const [how, setHow] = useState<'count' | 'names'>('count');
  const [count, setCount] = useState('3');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const names = useMemo(
    () => (how === 'count' ? placeholderBoatNames(existing, Number(count)) : parseBoatNames(text, existing).names),
    [how, count, text, existing],
  );
  const skipped = how === 'names' ? parseBoatNames(text, existing).skipped : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!names.length || busy) return;
    setBusy(true); setError('');
    try {
      const r = await addBoats(company.id, names);
      const n = r.added.length;
      onDone({
        message: `Added ${n} boat${n === 1 ? '' : 's'} to ${company.name}: ${r.added.map(b => b.name).join(', ')}.`,
        error: r.skipped.length ? `Skipped (already there): ${r.skipped.join(', ')}` : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the boats.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-brand-river/25 bg-white p-3.5 space-y-3">
      <p className="text-sm font-bold text-brand-navy">Add boats to {company.name}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-700">
        <label className="flex items-center gap-2 min-h-[32px]">
          <input type="radio" name="boats-how" className="w-4 h-4" checked={how === 'count'} onChange={() => setHow('count')} />
          Number them (Boat 1, Boat 2…)
        </label>
        <label className="flex items-center gap-2 min-h-[32px]">
          <input type="radio" name="boats-how" className="w-4 h-4" checked={how === 'names'} onChange={() => setHow('names')} />
          Type the names
        </label>
      </div>

      {how === 'count' ? (
        <label className="block">
          <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400">How many boats?</span>
          <input type="number" min={1} max={MAX_BOATS_AT_ONCE} inputMode="numeric" autoFocus
            className="input-base mt-1 w-28" value={count} onChange={e => setCount(e.target.value)} />
        </label>
      ) : (
        <label className="block">
          <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400">One boat name per line</span>
          <textarea rows={5} autoFocus className="input-base mt-1" value={text}
            placeholder={'Boat 1\nBoat 2\nBoat 3'} onChange={e => setText(e.target.value)} />
        </label>
      )}

      {names.length > 0 && (
        <p className="text-xs text-gray-500">
          Will add: <span className="font-semibold text-brand-navy">{names.join(', ')}</span>. You can rename any boat later.
        </p>
      )}
      {skipped.length > 0 && (
        <p className="text-xs text-amber-700">Already there or over {MAX_BOATS_AT_ONCE}, so skipped: {skipped.join(', ')}</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={!names.length || busy}
          className="btn-primary text-sm min-h-[44px] inline-flex items-center gap-1.5 disabled:opacity-40">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          Add {names.length || ''} boat{names.length === 1 ? '' : 's'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-gray-500 hover:text-gray-700 px-2 min-h-[44px]">
          Cancel
        </button>
      </div>
    </form>
  );
}
