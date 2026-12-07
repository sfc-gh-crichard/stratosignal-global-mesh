import { useCallback, useState } from 'react';
import { History, RotateCcw, Trash2 } from 'lucide-react';
import { TONE_HEX, type Tone } from '@/ui/DetailPanel';

export interface Run<S> {
  id: string;
  at: number;
  title: string;
  outcome: string;
  tone: Tone;
  facts: [string, string][];
  state: S;
}

const MAX = 12;

/** Per-tab scenario history in localStorage, so runs can be compared side by side and replayed. */
export function useRunLog<S>(storageKey: string) {
  const key = `gm.runs.${storageKey}`;
  const [runs, setRuns] = useState<Run<S>[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '[]');
    } catch {
      return [];
    }
  });
  const save = (next: Run<S>[]) => {
    setRuns(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* storage full or disabled: keep in memory */
    }
  };
  const add = useCallback(
    (r: Omit<Run<S>, 'id' | 'at'>) => {
      setRuns((prev) => {
        const next = [{ ...r, id: Math.random().toString(36).slice(2, 9), at: Date.now() }, ...prev].slice(0, MAX);
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [key],
  );
  return { runs, add, clear: () => save([]) };
}

export function RunLog<S>({ runs, onRestore, onClear, empty }: { runs: Run<S>[]; onRestore: (s: S) => void; onClear: () => void; empty: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="label flex items-center gap-1.5">
          <History size={11} /> Run log · compare & replay
        </span>
        {runs.length > 0 && (
          <button onClick={onClear} className="text-slate-500 hover:text-slate-300" title="Clear run log">
            <Trash2 size={11} />
          </button>
        )}
      </div>
      {runs.length === 0 ? (
        <div className="rounded-md bg-white/[0.03] px-2 py-1.5 text-[11px] text-slate-500">{empty}</div>
      ) : (
        <div className="max-h-[168px] space-y-1 overflow-y-auto pr-0.5">
          {runs.map((r) => (
            <button key={r.id} onClick={() => onRestore(r.state)} className="group block w-full rounded-md bg-white/[0.03] px-2 py-1 text-left hover:bg-white/[0.07]" title="Restore these settings">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate font-semibold text-slate-200">{r.title}</span>
                <span className="flex shrink-0 items-center gap-1 font-semibold" style={{ color: TONE_HEX[r.tone] }}>
                  {r.outcome}
                  <RotateCcw size={10} className="text-slate-500 opacity-0 transition group-hover:opacity-100" />
                </span>
              </div>
              <div className="mono truncate text-[9.5px] text-slate-500">{r.facts.map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
