import { fmtDay } from '../lib/format';

/** Tick the days to look at: all days, one, or several. Nothing ticked means all days. */
export function DayChips({ days, value, onChange, label = 'Days' }: { days: { id: string; day: string }[]; value: string[]; onChange: (v: string[]) => void; label?: string }) {
  const flip = (id: string) => onChange(value.includes(id) ? value.filter((y) => y !== id) : [...value, id]);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="muted small">{label}</span>
      <div className="chips">
        <button type="button" className={`chip ${value.length ? '' : 'on'}`} aria-pressed={!value.length} onClick={() => onChange([])}>All days</button>
        {days.map((d) => <button type="button" key={d.id} className={`chip ${value.includes(d.id) ? 'on' : ''}`} aria-pressed={value.includes(d.id)} onClick={() => flip(d.id)}>{fmtDay(d.day)}</button>)}
      </div>
    </div>
  );
}
