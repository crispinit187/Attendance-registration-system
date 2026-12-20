import { NOT_SET, filtActive, emptyFilt, type Filt, type FilterKey } from '../lib/entryFilter';

/** One dropdown: everything, "Not set" (left empty), or one value. */
export function FilterSelect({ all, value, onChange, options }: { all: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <select className="input" style={{ width: 'auto', maxWidth: '100%' }} value={value} onChange={(e) => onChange(e.target.value)} aria-label={all}>
      <option value="">{all}</option>
      <option value={NOT_SET}>Not set</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

const LABEL: Record<FilterKey, string> = { title: 'All titles', area: 'All areas', voice: 'All voice parts', district: 'All districts', choir: 'All choirs' };

/** Search box (every field) plus Title, Area, Voice part and District filters, with a count and a way to clear them. */
export function EntryFilterBar({ f, setF, opts, shown, total, withContact }: {
  f: Filt; setF: (f: Filt) => void; opts: Record<FilterKey, string[]>; shown: number; total: number; withContact: boolean;
}) {
  const set = (k: keyof Filt) => (v: string) => setF({ ...f, [k]: v });
  return (
    <div className="stack" style={{ gap: 6, marginBottom: 10 }}>
      <div className="row efb">
        <input className="input grow" style={{ minWidth: 160 }} value={f.q} onChange={(e) => set('q')(e.target.value)}
          placeholder={withContact ? 'Search name, title, area, district, voice, phone…' : 'Search name, title, area, district, voice…'} />
        {(['title', 'area', 'choir', 'voice', 'district'] as FilterKey[]).filter((k) => k !== 'choir' || opts.choir.length > 0).map((k) => <FilterSelect key={k} all={LABEL[k]} value={f[k]} onChange={set(k)} options={opts[k]} />)}
      </div>
      {filtActive(f) && (
        <div className="row between small muted">
          <span>Showing {shown} of {total}</span>
          <button className="btn small ghost" onClick={() => setF(emptyFilt)}>Clear search and filters</button>
        </div>
      )}
    </div>
  );
}
