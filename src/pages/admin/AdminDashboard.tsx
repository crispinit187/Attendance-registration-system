import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeCanvas } from 'qrcode.react';
import { api } from '../../lib/api';
import { scanUrl } from '../../lib/qrurl';
import { describeAudit, fmtWhen } from '../../lib/audit';
import { download, errMsg } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import type { AdminDash } from '../../lib/types';
import { Alert, ConfirmDialog, Icon, Loading, useToast } from '../../components/ui';
import { LateMarks } from '../../components/LateMarks';

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
const safeName = (t: string) => t.replace(/[^\w-]+/g, '_');
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A number that counts up when it first appears and glides to its new value when it changes. */
function useCount(to: number, ms = 1000) {
  const [v, setV] = useState(() => (reduced() ? to : 0));
  const from = useRef(reduced() ? to : 0);
  useEffect(() => {
    if (reduced()) { setV(to); return; }
    const start = performance.now(), a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const val = a + (to - a) * (1 - Math.pow(1 - k, 3));
      setV(Math.round(val)); from.current = val;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}
const Count = ({ n }: { n: number }) => <>{useCount(n)}</>;

/** True one moment after the page appears, so bars and columns can grow from nothing. */
function useGrown(delay = 350) {
  const [on, setOn] = useState(reduced());
  useEffect(() => { const t = setTimeout(() => setOn(true), delay); return () => clearTimeout(t); }, [delay]);
  return on;
}

const shortLabel = (t: string, i: number) => {
  const m = t.match(/^(\S)\S*\s+(\d+)$/);
  return m ? `${m[1]!.toUpperCase()}${m[2]}` : t.length <= 6 ? t : `#${i + 1}`;
};
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'good morning' : h < 17 ? 'good afternoon' : 'good evening'; };
const rise = (i: number) => ({ '--i': i } as React.CSSProperties);

function Spark({ data, w = 74, h = 26 }: { data: number[]; w?: number; h?: number }) {
  const max = Math.max(1, ...data), pts = data.map((d, i) => [(i / Math.max(1, data.length - 1)) * (w - 4) + 2, h - 3 - (d / max) * (h - 6)] as const);
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path className="dash-draw" d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')} fill="none" stroke="var(--c3)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Curve({ data }: { data: number[] }) {
  const W = 400, H = 70, max = Math.max(1, ...data);
  const pts = [0, ...data].map((d, i, a) => [(i / Math.max(1, a.length - 1)) * W, H - 6 - (d / max) * (H - 14)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: '100%', height: 70, display: 'block' }} role="img" aria-label="People arriving since the list opened">
      <path className="dash-fade" d={`${line} L${W} ${H} L0 ${H} Z`} fill="var(--accent-soft)" />
      <path className="dash-draw" d={line} fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Bars({ rows, tone }: { rows: { name: string; n: number }[]; tone?: 'c3' }) {
  const grown = useGrown(), total = rows.reduce((s, r) => s + r.n, 0), max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <div className="muted small">Nothing to show yet.</div>;
  return (
    <>{rows.map((r) => (
      <div className="hbar" key={r.name}>
        <div className="t"><span>{r.name}</span><span>{r.n} · {Math.round((100 * r.n) / Math.max(1, total))}%</span></div>
        <div className="track"><div className={`fill ${tone ?? ''}`} style={{ width: grown ? `${(r.n / max) * 100}%` : 0, transition: 'width 1s cubic-bezier(.2,.8,.2,1)' }} /></div>
      </div>
    ))}</>
  );
}

export function AdminDashboard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { account } = useAuth();
  const [eventId, setEventId] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; title: string } | null>(null);
  const [showLate, setShowLate] = useState(false);
  const q = useQuery({ queryKey: ['admin-dashboard', eventId], queryFn: () => api.adminDashboard(eventId), refetchInterval: 15_000, placeholderData: (prev) => prev });
  const d: AdminDash | undefined = q.data;
  const grown = useGrown();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['admin-dashboard'] }); void qc.invalidateQueries({ queryKey: ['lists'] }); void qc.invalidateQueries({ queryKey: ['open-lists'] }); void qc.invalidateQueries({ queryKey: ['audit'] }); };

  if (q.isLoading) return <div className="page wide"><Loading /></div>;
  if (q.error || !d) return <div className="page wide"><Alert>{errMsg(q.error ?? 'Could not load the dashboard.')}</Alert></div>;

  const first = (account?.full_name ?? '').split(' ')[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const s = d.strip, diff = s.signed_today - s.signed_yesterday;
  const ev = d.event_id ?? '';
  const heldMax = Math.max(1, ...d.event_lists.map((l) => l.total));
  const withReview = d.open_signups.find((x) => x.pending > 0) ?? null;
  const oldOpen = [...d.open_lists].sort((a, b) => a.opened_at.localeCompare(b.opened_at))[0];
  const nothingOpen = !d.open_lists.length && !d.open_signups.length && !d.open_trackers.length;
  const att = d.attention;

  return (
    <div className="page wide stack dash" style={{ gap: 18, paddingTop: 28 }}>
      <div className="dash-head dash-rise" style={rise(0)}>
        <div>
          <div className="muted small">{today}{first ? ` · ${greeting()}, ${first}` : ''}</div>
          <h1 style={{ margin: 0, fontSize: 30 }}>Admin dashboard</h1>
          <div className="row" style={{ gap: 8, marginTop: 6 }}>
            <span className="muted small">Event</span>
            {d.events.length > 1 ? (
              <select className="input" style={{ width: 'auto', minHeight: 36, fontSize: 14, padding: '0 10px' }} value={ev} onChange={(e) => setEventId(e.target.value)} aria-label="Event">
                {d.events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            ) : <span className="muted small">{d.events[0]?.name ?? 'none yet'}</span>}
          </div>
        </div>
        <Link to={ev ? `/admin/lists?new=${ev}` : '/admin/lists'} className="btn primary" style={{ borderRadius: 12 }}><Icon name="plus" size={16} />Create list</Link>
      </div>

      <section className="dash-quick dash-rise" style={rise(1)} aria-label="Quick actions">
        <Link to={ev ? `/admin/lists?new=${ev}` : '/admin/lists'} className="dash-q"><b><Icon name="plus" size={18} /></b>New attendance list</Link>
        <Link to="/signups" className="dash-q"><b><Icon name="list" size={18} /></b>New sign-up list</Link>
        <Link to="/admin/people" className="dash-q"><b><Icon name="user" size={18} /></b>Add a person</Link>
        <Link to="/admin/exports" className="dash-q"><b><Icon name="down" size={18} /></b>Export reports</Link>
      </section>

      <section className="dash-strip" aria-label="Key figures">
        <div className="card dash-stat dash-rise" style={rise(2)}>
          <div className="l">Present right now</div><div className="v"><Count n={s.present_now} /></div>
          <div className="n">{d.open_lists.length ? <span className="dash-live"><i />live</span> : <span>No list is open</span>}{d.open_lists[0] && <Spark data={d.open_lists[0].curve} />}</div>
        </div>
        <div className="card dash-stat dash-rise" style={rise(3)}>
          <div className="l">Signed up today</div><div className="v"><Count n={s.signed_today} /></div>
          <div className="n"><span>{diff === 0 ? 'Same as yesterday' : <><b className={diff > 0 ? 'dash-up' : ''}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff)}</b> {diff > 0 ? 'more' : 'fewer'} than yesterday</>}</span></div>
        </div>
        <div className="card dash-stat dash-rise" style={rise(4)}>
          <div className="l">People on record</div><div className="v"><Count n={s.people} /></div>
          <div className="n"><span>{s.with_accounts} with accounts</span></div>
        </div>
        <div className="card dash-stat dash-rise" style={rise(5)}>
          <div className="l">Needs attention</div><div className="v" style={s.attention ? { color: 'var(--c4)' } : undefined}><Count n={s.attention} /></div>
          <div className="n"><span>{s.attention ? `across ${s.attention_kinds} ${s.attention_kinds === 1 ? 'thing' : 'things'}, below` : 'All clear'}</span></div>
        </div>
      </section>

      <section className="dash-now" aria-label="Open now">
        {d.open_lists.slice(0, 1).map((l) => (
          <div className="card dash-rise" style={rise(6)} key={l.id}>
            <div className="row between"><span className="dash-live"><i />Open now · attendance{d.open_lists.length > 1 ? ` · ${d.open_lists.length} open` : ''}</span>
              {l.rotating_qr && <span className="pill">Rotating QR · {l.rotation_seconds} s</span>}</div>
            <div className="row between" style={{ margin: '10px 0 4px', gap: 18 }}>
              <div><div className="dash-title">{l.title}</div>
                <div className="muted small">{l.event_name}{l.location_check ? ` · Location check ${l.radius_m} m` : ''} · {l.areas === 'all' ? 'all areas' : `areas ${l.areas}`}</div></div>
              <div style={{ textAlign: 'center' }}><div className="dash-big"><Count n={l.present} /></div><div className="muted small">present</div></div>
            </div>
            <div style={{ margin: '8px 0 12px' }}><Curve data={l.curve} /></div>
            <div className="row" style={{ gap: 8 }}>
              <Link to={`/venue/${l.id}`} className="btn small">Venue screen</Link>
              <Link to={`/admin/lists/${l.id}`} className="btn small">Manage</Link>
              {!l.rotating_qr && <QrDownloadButton listId={l.id} title={l.title} />}
              <button className="btn small danger" onClick={() => setClosing({ id: l.id, title: l.title })}>Close list</button>
            </div>
          </div>
        ))}
        {d.open_signups.slice(0, 1).map((x) => (
          <div className="card dash-rise" style={rise(7)} key={x.id}>
            <span className="dash-live"><i />Open now · sign-up</span>
            <div className="dash-title" style={{ margin: '10px 0 2px' }}>{x.title}</div>
            <div className="muted small">{x.multi_day ? (x.day ? `Day open: ${new Date(`${x.day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : 'Several days') : 'One day'} · {x.people} {x.people === 1 ? 'person' : 'people'} in all</div>
            <div className="row" style={{ margin: '12px 0', gap: 22 }}>
              <div><div className="dash-big sm"><Count n={x.today} /></div><div className="muted small">signed up today</div></div>
              <div><div className="dash-big sm" style={x.pending ? { color: 'var(--c4)' } : undefined}><Count n={x.pending} /></div><div className="muted small">waiting review</div></div>
            </div>
            <div className="row" style={{ gap: 8 }}><Link to={`/signups/${x.id}`} className="btn small">Open</Link>{x.pending > 0 && <Link to={`/signups/${x.id}`} className="btn small">Review ({x.pending})</Link>}</div>
          </div>
        ))}
        {d.open_trackers.slice(0, 1).map((t) => {
          const of = t.expected ?? t.people, p = of ? Math.min(100, Math.round((100 * t.ticks) / of)) : 0;
          return (
            <div className="card dash-rise" style={rise(8)} key={t.id}>
              <span className="dash-live"><i />Open now · tracker</span>
              <div className="dash-title" style={{ margin: '10px 0 2px' }}>{t.title}</div>
              <div className="muted small">{t.event_name} · {new Date(`${t.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} is open</div>
              <div className="row" style={{ margin: '12px 0' }}><div><div className="dash-big sm"><Count n={t.ticks} /></div><div className="muted small">ticked of {of} {t.expected != null ? 'expected' : 'on the list'}</div></div></div>
              <div className="track"><div className="fill c3" style={{ width: grown ? `${p}%` : 0, transition: 'width 1s cubic-bezier(.2,.8,.2,1)' }} /></div>
              <div className="row" style={{ marginTop: 12 }}><Link to={`/trackers/${t.event_id}/lists/${t.id}`} className="btn small">Open grid</Link></div>
            </div>
          );
        })}
        {nothingOpen && (
          <div className="card dash-rise dash-empty" style={rise(6)}>
            <div className="dash-title">Nothing is open right now</div>
            <p className="muted small" style={{ margin: '4px 0 12px' }}>Open an attendance list, a sign-up day or a tracker date and it shows up here live.</p>
            <div className="row" style={{ gap: 8 }}><Link to="/admin/lists" className="btn small">Attendance lists</Link><Link to="/signups" className="btn small">Sign-ups</Link><Link to="/trackers" className="btn small">Trackers</Link></div>
          </div>
        )}
      </section>

      <section className="dash-cols" aria-label="Attendance and attention">
        <div className="card dash-rise" style={rise(9)}>
          <div className="row between"><h2 className="dash-h">Attendance across the event</h2><span className="muted small">People present per list</span></div>
          {d.event_lists.length === 0 ? <div className="muted small" style={{ marginTop: 12 }}>No lists yet. <Link to="/admin/lists">Create one</Link>.</div> : (
            <>
              <div className="dash-vb">
                {d.event_lists.map((l, i) => {
                  const done = l.status === 'open' || l.status === 'closed';
                  const h = done ? Math.max(6, Math.round((l.total / heldMax) * 108)) : 14;
                  return (
                    <Link className="dash-col" to={`/admin/lists/${l.id}`} key={l.id} title={`${l.title}: ${l.total}`}>
                      <span>{done ? l.total : '–'}</span>
                      <i className={l.status === 'open' ? 'cur' : done ? '' : 'todo'} style={{ height: grown ? h : 0 }} />
                      <em>{shortLabel(l.title, i)}</em>
                    </Link>
                  );
                })}
              </div>
              <div className="row between" style={{ marginTop: 10 }}><span className="muted small">Tap a column to open that list.</span><Link to="/admin/lists" className="small">All lists</Link></div>
            </>
          )}
        </div>
        <div className="card dash-rise" style={rise(10)}>
          <div className="row between"><h2 className="dash-h">Needs attention</h2><span className="muted small">{s.attention ? `${s.attention} ${s.attention === 1 ? 'thing' : 'things'}` : 'All clear'}</span></div>
          {att.length === 0 ? <div className="muted small" style={{ marginTop: 12 }}>Nothing is waiting for you.</div> : (
            <div style={{ marginTop: 6 }}>
              {att.map((a) => (
                <div className="dash-item" key={a.key}>
                  <span className={`dash-badge ${a.key === 'long_open' ? 'blue' : ''}`}>{a.key === 'long_open' ? `${a.hours}h` : a.count}</span>
                  <div className="grow"><div>{a.label}</div>{a.detail && <div className="muted small">{a.detail}</div>}</div>
                  {a.key === 'review' && <Link to={withReview ? `/signups/${withReview.id}` : '/signups'} className="btn small">Review</Link>}
                  {a.key === 'duplicates' && <Link to="/admin/duplicates" className="btn small">Check</Link>}
                  {a.key === 'late' && <button className="btn small" onClick={() => setShowLate((v) => !v)}>{showLate ? 'Hide' : 'Look'}</button>}
                  {a.key === 'long_open' && oldOpen && <button className="btn small" onClick={() => setClosing({ id: oldOpen.id, title: oldOpen.title })}>Close?</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {showLate && <LateMarks />}

      <section className="dash-cols even" aria-label="Breakdowns">
        <div className="card dash-rise" style={rise(11)}>
          <h2 className="dash-h">Area participation</h2>
          <div className="muted small" style={{ marginBottom: 6 }}>{d.focus ? `${d.focus.title} · people present` : 'No list yet'}</div>
          <Bars rows={d.focus?.areas ?? []} />
        </div>
        <div className="card dash-rise" style={rise(12)}>
          <h2 className="dash-h">Sign-ups by voice part</h2>
          <div className="muted small" style={{ marginBottom: 6 }}>{d.signup_focus ? `${d.signup_focus.title}${d.signup_focus.multi_day ? ' · all days' : ''}` : 'No sign-up list yet'}</div>
          <Bars rows={d.signup_focus?.voices ?? []} tone="c3" />
        </div>
      </section>

      <section className="card dash-rise" style={rise(13)} aria-label="Recent activity">
        <div className="row between"><h2 className="dash-h">Recent activity</h2><Link to="/admin/audit" className="btn small">View audit log</Link></div>
        <div style={{ marginTop: 6 }}>
          {d.recent.slice(0, 4).map((r) => {
            const x = describeAudit(r);
            return (
              <div className="dash-item" key={r.id}>
                <span className="dash-av">{initials(r.actor_name ?? '?')}</span>
                <div className="grow"><b>{r.actor_name ?? 'Someone'}</b> {x.what}{x.why && <div className="muted small">{x.why}</div>}</div>
                <span className="muted small">{fmtWhen(r.at)}</span>
              </div>
            );
          })}
          {!d.recent.length && <div className="muted small">Nothing recorded yet.</div>}
        </div>
      </section>

      {closing && <ConfirmDialog title={`Close “${closing.title}”?`} danger confirmLabel="Close registration"
        body={<p>Nobody will be able to mark attendance for this list afterwards. You can re-open it later if needed.</p>}
        onClose={() => setClosing(null)} onConfirm={async () => { await api.closeList(closing.id); toast('Registration closed.'); reload(); }} />}
    </div>
  );
}

function QrDownloadButton({ listId, title }: { listId: string; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  useEffect(() => {
    if (!url || !busy) return;
    ref.current?.querySelector('canvas')?.toBlob((b) => { if (b) download(b, `${safeName(title)}-QR.png`); setBusy(false); setUrl(null); });
  }, [url, busy, title]);
  return (
    <>
      <button className="btn small" disabled={busy} onClick={async () => {
        setBusy(true);
        try { const q = await api.qr(listId); setUrl(scanUrl(q.list_id, q.token)); } catch (e) { toast(errMsg(e)); setBusy(false); }
      }}>Download QR</button>
      {url && <div ref={ref} style={{ position: 'fixed', left: -9999, top: 0 }}><QRCodeCanvas value={url} size={1024} marginSize={4} level="M" /></div>}
    </>
  );
}
