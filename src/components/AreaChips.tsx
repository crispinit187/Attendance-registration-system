import { NOT_SET } from '../lib/entryFilter';
import { useLookups } from '../lib/auth';

/** Tick one or several areas. Nothing ticked means every area. "Not set" picks people who gave no area. */
export function AreaChips({ value, onChange, only, label = 'Areas' }: { value: string[]; onChange: (v: string[]) => void; only?: string[]; label?: string }) {
  const { areas } = useLookups();
  const names = (only?.length ? areas.filter((a) => only.includes(a.id)) : areas).map((a) => a.name);
  const flip = (x: string) => onChange(value.includes(x) ? value.filter((y) => y !== x) : [...value, x]);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="muted small">{label}</span>
      <div className="chips">
        <button type="button" className={`chip ${value.length ? '' : 'on'}`} aria-pressed={!value.length} onClick={() => onChange([])}>All areas</button>
        {names.map((n) => <button type="button" key={n} className={`chip ${value.includes(n) ? 'on' : ''}`} aria-pressed={value.includes(n)} onClick={() => flip(n)}>{n}</button>)}
        <button type="button" className={`chip ${value.includes(NOT_SET) ? 'on' : ''}`} aria-pressed={value.includes(NOT_SET)} onClick={() => flip(NOT_SET)}>Not set</button>
      </div>
    </div>
  );
}
