import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from './ui';

/** A district that has an Apostle Area. People choose from these; the area comes with the district. */
export interface DistrictOption { id: string; name: string; area_id: string; area: string }

/** Loads the districts to choose from. `failed` is true when the list could not be loaded or is empty, so a form can fall back to typing. */
export function useDistricts(key: unknown[], fetcher: () => Promise<DistrictOption[]>, enabled = true) {
  const q = useQuery({ queryKey: key, queryFn: fetcher, enabled, staleTime: 5 * 60_000, retry: 1 });
  const options = q.data ?? [];
  return { options, ready: q.isSuccess && options.length > 0, loading: enabled && q.isLoading, failed: q.isError || (q.isSuccess && options.length === 0) };
}

const rank = (name: string, area: string, q: string) => {
  const n = name.toLowerCase();
  if (n.startsWith(q)) return 0;
  if (n.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  if (n.includes(q)) return 2;
  return area.toLowerCase().includes(q) ? 3 : 9;
};

function Marked({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<b className="combo-hit">{text.slice(i, i + q.length)}</b>{text.slice(i + q.length)}</>;
}

/**
 * A searchable list of districts, grouped by Apostle Area. Typing narrows it on every letter (the area name works too);
 * only a district from the list can be chosen. `legacy` shows a district that is on record but not in the list.
 */
export function DistrictPicker({ options, value, onPick, placeholder = 'Type to search for your district', ariaLabel = 'District', legacy }: {
  options: DistrictOption[]; value: string | null; onPick: (o: DistrictOption | null) => void; placeholder?: string; ariaLabel?: string; legacy?: string;
}) {
  const uid = useId();
  const selected = options.find((o) => o.id === value) ?? null;
  const [q, setQ] = useState('');
  const [typing, setTyping] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const s = q.trim().toLowerCase();
  const items = useMemo(() => {
    if (!typing || !s) return options;
    return options.filter((o) => rank(o.name, o.area, s) < 9).sort((a, b) => rank(a.name, a.area, s) - rank(b.name, b.area, s) || a.name.localeCompare(b.name));
  }, [options, s, typing]);
  useEffect(() => { setActive(0); }, [s, open]);
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const pick = (o: DistrictOption) => { onPick(o); setQ(''); setTyping(false); setOpen(false); };
  const text = typing ? q : selected?.name ?? legacy ?? '';
  let lastArea = '';
  return (
    <div className="combo">
      <input className="input" role="combobox" aria-expanded={open} aria-controls={uid} aria-autocomplete="list" aria-label={ariaLabel}
        autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={selected || legacy ? '' : placeholder} value={text}
        onFocus={(e) => { setOpen(true); e.target.select(); }}
        onBlur={() => { setOpen(false); setTyping(false); setQ(''); }}
        onChange={(e) => { setQ(e.target.value); setTyping(true); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(items.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === 'Enter' && open && items[active]) { e.preventDefault(); pick(items[active]!); }
          else if (e.key === 'Escape') setOpen(false);
        }} />
      {(selected || legacy) && !typing && <button type="button" className="combo-x" aria-label="Clear" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(null)}>×</button>}
      {open && (
        <div ref={ref} className="combo-list" role="listbox" id={uid}>
          {items.length === 0 ? <div className="combo-empty">No district matches “{q.trim()}”. Check the spelling, or ask the registrar.</div> : items.map((o, i) => {
            const head = o.area !== lastArea && (!typing || !s);
            if (head) lastArea = o.area;
            return (
              <div key={o.id}>
                {head && <div className="combo-grp">{o.area}</div>}
                <button type="button" role="option" aria-selected={i === active} className={`combo-opt ${i === active ? 'on' : ''}`}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                  <Marked text={o.name} q={typing ? q.trim() : ''} />
                  {typing && s && <span className="combo-sub">{o.area}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The area that goes with the chosen district. It is shown, never typed. */
export function AreaLocked({ name }: { name: string | null }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className={`area-locked ${name ? 'on' : ''}`} aria-live="polite"><Icon name="lock" size={16} /><span>{name ?? 'Fills in when you choose your district'}</span></div>
      <span className="hint">Set from your district. You cannot change it.</span>
    </div>
  );
}
