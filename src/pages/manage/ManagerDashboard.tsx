import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { errMsg } from '../../lib/format';
import type { RoleDash } from '../../lib/types';
import { Alert, ConfirmDialog, Icon, Loading, useToast } from '../../components/ui';
import { Bars, Count, Curve, QrDownloadButton, Spark, greeting, initials, rise, shortLabel, useGrown } from '../../components/dash';

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Home screen for event managers (their events) and list managers (their lists). */
export function ManagerDashboard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { account } = useAuth();
  const [eventId, setEventId] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; title: string } | null>(null);
  const [opening, setOpening] = useState<{ id: string; title: string } | null>(null);
  const q = useQuery({ queryKey: ['role-dashboard', eventId], queryFn: () => api.roleDashboard(eventId), refetchInterval: 15_000, placeholderData: (prev) => prev });
  const d: RoleDash | undefined = q.data;
  const grown = useGrown();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['role-dashboard'] }); void qc.invalidateQueries({ queryKey: ['lists'] }); void qc.invalidateQueries({ queryKey: ['open-lists'] }); };

  if (q.isLoading) return <div className="page wide"><Loading /></div>;
  if (q.error || !d) return <div className="page wide"><Alert>{errMsg(q.error ?? 'Could not load the dashboard.')}</Alert></div>;

  const isEvent = account?.role === 'manager';
  const first = (account?.full_name ?? '').split(' ')[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const s = d.strip, diff = s.signed_today - s.signed_yesterday;
  const ev = d.event_id ?? '';
  const heldMax = Math.max(1, ...d.event_lists.map((l) => l.total));
  const withReview = d.open_signups.find((x) => x.pending > 0) ?? null;
  const oldOpen = [...d.open_lists].sort((a, b) => a.opened_at.localeCompare(b.opened_at))[0];
  const eventNames = d.events.map((e) => e.name);
  const title = isEvent ? 'Event manager dashboard' : 'List manager dashboard';

  const openCard = (l: RoleDash['open_lists'][number], i: number, withCurve = true) => (
    <div className="card dash-rise" style={rise(i)} key={l.id}>
      <div className="row between"><span className="dash-live"><i />Open now{isEvent ? ' · attendance' : ''}{d.open_lists.length > 1 ? ` · ${d.open_lists.length} open` : ''}</span>
        {l.rotating_qr && <span className="pill">Rotating QR · {l.rotation_seconds} s</span>}</div>
      <div className="row between" style={{ margin: '10px 0 4px', gap: 18 }}>
        <div><div className="dash-title">{l.title}</div>
          <div className="muted small">{isEvent ? `${l.event_name}${l.location_check ? ` · Location check ${l.radius_m} m` : ''}` : `${l.location_check ? `Location check ${l.radius_m} m · ` : ''}open ${ago(l.opened_at)}`} · {l.areas === 'all' ? 'all areas' : `areas ${l.areas}`}</div></div>
        <div style={{ textAlign: 'center' }}><div className="dash-big"><Count n={l.present} /></div><div className="muted small">present</div></div>
      </div>
      {withCurve && <div style={{ margin: '8px 0 12px' }}><Curve data={l.curve} /></div>}
      <div className="row" style={{ gap: 8 }}>
        <Link to={`/venue/${l.id}`} className="btn small">Venue screen</Link>
        <Link to={`/manage/lists/${l.id}`} className="btn small">Manage</Link>
        {!l.rotating_qr && <QrDownloadButton listId={l.id} title={l.title} />}
        <button className="btn small danger" onClick={() => setClosing({ id: l.id, title: l.title })}>Close list</button>
      </div>
    </div>
  );

  return (
    <div className="page wide stack dash" style={{ gap: 18, paddingTop: 28 }}>
      <div className="dash-head dash-rise" style={rise(0)}>
        <div>
          <div className="muted small">{today}{first ? ` · ${greeting()}, ${first}` : ''}</div>
          <h1 style={{ margin: 0, fontSize: 30 }}>{title}</h1>
          {isEvent && (
            <div className="row" style={{ gap: 8, marginTop: 6 }}>
              <span className="muted small">Event</span>
              {d.events.length > 1 ? (
                <select className="input" style={{ width: 'auto', minHeight: 36, fontSize: 14, padding: '0 10px' }} value={ev} onChange={(e) => setEventId(e.target.value)} aria-label="Event">
                  {d.events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              ) : <span className="muted small">{d.events[0]?.name ?? 'none yet'}</span>}
            </div>
          )}
        </div>
        {isEvent && <Link to="/manage/lists" className="btn primary" style={{ borderRadius: 12 }}><Icon name="plus" size={16} />Create list</Link>}
      </div>

      <div className="muted small dash-rise" style={rise(1)}>
        {isEvent
          ? <>You see the events an admin has given you: <b>{eventNames.join(', ') || 'none yet'}</b>.</>
          : <>You manage <b>{s.lists_total} {s.lists_total === 1 ? 'list' : 'lists'}</b>{d.my_lists.length ? `: ${d.my_lists.map((l) => l.title).join(', ')}` : ''}.</>}
      </div>

      <section className="dash-strip" aria-label="Key figures">
        <div className="card dash-stat dash-rise" style={rise(2)}>
          <div className="l">Present right now</div><div className="v"><Count n={s.present_now} /></div>
          <div className="n">{d.open_lists.length ? <span className="dash-live"><i />live</span> : <span>No list is open</span>}{d.open_lists[0] && <Spark data={d.open_lists[0].curve} />}</div>
        </div>
        {isEvent ? (
          <>
            <div className="card dash-stat dash-rise" style={rise(3)}><div className="l">Lists open</div><div className="v"><Count n={s.lists_open} /></div><div className="n"><span>of {s.lists_total} in your events</span></div></div>
            <div className="card dash-stat dash-rise" style={rise(4)}><div className="l">Signed up today</div><div className="v"><Count n={s.signed_today} /></div>
              <div className="n"><span>{diff === 0 ? 'Same as yesterday' : <><b className={diff > 0 ? 'dash-up' : ''}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff)}</b> {diff > 0 ? 'more' : 'fewer'} than yesterday</>}</span></div></div>
          </>
        ) : (
          <>
            <div className="card dash-stat dash-rise" style={rise(3)}><div className="l">Arrived in the last hour</div><div className="v"><Count n={s.arrived_hour} /></div><div className="n"><span>on open lists</span></div></div>
            <div className="card dash-stat dash-rise" style={rise(4)}><div className="l">Marked today</div><div className="v"><Count n={s.marked_today} /></div><div className="n"><span>across your lists</span></div></div>
          </>
        )}
        {isEvent ? (
          <div className="card dash-stat dash-rise" style={rise(5)}><div className="l">Needs attention</div><div className="v" style={s.attention ? { color: 'var(--c4)' } : undefined}><Count n={s.attention} /></div>
            <div className="n"><span>{s.attention ? `across ${s.attention_kinds} ${s.attention_kinds === 1 ? 'thing' : 'things'}, below` : 'All clear'}</span></div></div>
        ) : (
          <div className="card dash-stat dash-rise" style={rise(5)}><div className="l">Your lists open</div><div className="v"><Count n={s.lists_open} /></div><div className="n"><span>of {s.lists_total}</span></div></div>
        )}
      </section>

      {isEvent ? (
        <>
          <section className="dash-now" aria-label="Open now">
            {d.open_lists.slice(0, 1).map((l) => openCard(l, 6))}
            {d.open_signups.slice(0, 1).map((x) => (
              <div className="card dash-rise" style={rise(7)} key={x.id}>
                <span className="dash-live"><i />Open now · sign-up</span>
                <div className="dash-title" style={{ margin: '10px 0 2px' }}>{x.title}</div>
                <div className="muted small">{x.people} {x.people === 1 ? 'person' : 'people'} in all</div>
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
            {!d.open_lists.length && !d.open_signups.length && !d.open_trackers.length && (
              <div className="card dash-rise dash-empty" style={rise(6)}>
                <div className="dash-title">Nothing is open right now</div>
                <p className="muted small" style={{ margin: '4px 0 12px' }}>Open an attendance list, a sign-up day or a tracker date and it shows up here live.</p>
                <div className="row" style={{ gap: 8 }}><Link to="/manage/lists" className="btn small">Attendance lists</Link><Link to="/signups" className="btn small">Sign-ups</Link><Link to="/trackers" className="btn small">Trackers</Link></div>
              </div>
            )}
          </section>

          <section className="dash-cols" aria-label="Attendance and attention">
            <div className="card dash-rise" style={rise(9)}>
              <div className="row between"><h2 className="dash-h">Attendance across the event</h2><span className="muted small">People present per list</span></div>
              {d.event_lists.length === 0 ? <div className="muted small" style={{ marginTop: 12 }}>No lists yet.</div> : (
                <div className="dash-vb">
                  {d.event_lists.map((l, i) => {
                    const done = l.status === 'open' || l.status === 'closed';
                    const h = done ? Math.max(6, Math.round((l.total / heldMax) * 108)) : 14;
                    return (
                      <Link className="dash-col" to={`/manage/lists/${l.id}`} key={l.id} title={`${l.title}: ${l.total}`}>
                        <span>{done ? l.total : '–'}</span>
                        <i className={l.status === 'open' ? 'cur' : done ? '' : 'todo'} style={{ height: grown ? h : 0 }} />
                        <em>{shortLabel(l.title, i)}</em>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="card dash-rise" style={rise(10)}>
              <div className="row between"><h2 className="dash-h">Needs attention</h2><span className="muted small">{s.attention ? `${s.attention} ${s.attention === 1 ? 'thing' : 'things'}` : 'All clear'}</span></div>
              {d.attention.length === 0 ? <div className="muted small" style={{ marginTop: 12 }}>Nothing is waiting for you.</div> : (
                <div style={{ marginTop: 6 }}>
                  {d.attention.map((a) => (
                    <div className="dash-item" key={a.key}>
                      <span className={`dash-badge ${a.key === 'long_open' ? 'blue' : ''}`}>{a.key === 'long_open' ? `${a.hours}h` : a.count}</span>
                      <div className="grow"><div>{a.label}</div>{a.detail && <div className="muted small">{a.detail}</div>}</div>
                      {a.key === 'review' && <Link to={withReview ? `/signups/${withReview.id}` : '/signups'} className="btn small">Review</Link>}
                      {a.key === 'long_open' && oldOpen && <button className="btn small" onClick={() => setClosing({ id: oldOpen.id, title: oldOpen.title })}>Close?</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="dash-cols even" aria-label="Breakdowns">
            <div className="card dash-rise" style={rise(11)}>
              <h2 className="dash-h">Area participation</h2>
              <div className="muted small" style={{ marginBottom: 6 }}>{d.focus ? `${d.focus.title} · people present` : 'No list yet'}</div>
              <Bars rows={d.focus?.areas ?? []} />
            </div>
            <div className="card dash-rise" style={rise(12)}>
              <h2 className="dash-h">Sign-ups by voice part</h2>
              <div className="muted small" style={{ marginBottom: 6 }}>{d.signup_focus ? `${d.signup_focus.title}${d.signup_focus.multi_day ? ' · all days' : ''}` : 'No sign-up list shared with you'}</div>
              <Bars rows={d.signup_focus?.voices ?? []} tone="c3" />
            </div>
          </section>
          <section className="card dash-rise" style={rise(13)}>
            <h2 className="dash-h">Not shown to event managers</h2>
            <div className="muted small" style={{ marginTop: 4 }}>People on record, accounts, duplicate people, late marks, the audit log and other events stay with admins.</div>
          </section>
        </>
      ) : (
        <>
          <section className="dash-cols" aria-label="Open now">
            {d.open_lists[0] ? openCard(d.open_lists[0], 6) : (
              <div className="card dash-rise" style={rise(6)}>
                <div className="dash-title">Nothing is open right now</div>
                <p className="muted small" style={{ margin: '4px 0 0' }}>When you open one of your lists it shows up here live, with who has just arrived.</p>
              </div>
            )}
            <div className="card dash-rise" style={rise(7)}>
              <div className="row between"><h2 className="dash-h">Latest arrivals</h2><span className="muted small">Newest first</span></div>
              <div style={{ marginTop: 6 }}>
                {d.arrivals.map((a, i) => (
                  <div className="dash-item" key={`${a.at}-${i}`}>
                    <span className="dash-av">{initials(a.name)}</span>
                    <div className="grow">{a.name}{a.area && <div className="muted small">{a.area}</div>}</div>
                    <span className="muted small">{ago(a.at)}</span>
                  </div>
                ))}
                {!d.arrivals.length && <div className="muted small">Nobody has arrived yet.</div>}
              </div>
            </div>
          </section>
          <section className="dash-cols even" aria-label="Breakdowns">
            <div className="card dash-rise" style={rise(8)}>
              <h2 className="dash-h">Area participation</h2>
              <div className="muted small" style={{ marginBottom: 6 }}>{d.focus ? `${d.focus.title} · people present` : 'No list yet'}</div>
              <Bars rows={d.focus?.areas ?? []} />
            </div>
            <div className="card dash-rise" style={rise(9)}>
              <div className="row between"><h2 className="dash-h">Your lists</h2><Link to="/manage/lists" className="small">All lists</Link></div>
              <div style={{ marginTop: 6 }}>
                {d.my_lists.map((l) => (
                  <div className="dash-item" key={l.id}>
                    <div className="grow">{l.title}<div className="muted small">{l.event_name} · {l.status === 'open' ? `open · ${l.total} present` : l.status === 'draft' ? 'not opened yet' : `${l.status} · ${l.total} present`}</div></div>
                    {l.status === 'draft' && <button className="btn small" onClick={() => setOpening({ id: l.id, title: l.title })}>Open</button>}
                    <Link to={`/manage/lists/${l.id}`} className="btn small">Manage</Link>
                  </div>
                ))}
                {!d.my_lists.length && <div className="muted small">No lists have been shared with you yet.</div>}
              </div>
            </div>
          </section>
          <section className="card dash-rise" style={rise(10)}>
            <h2 className="dash-h">Not shown to list managers</h2>
            <div className="muted small" style={{ marginTop: 4 }}>Events, other lists, people records, accounts, late marks and the audit log stay with admins and event managers.</div>
          </section>
        </>
      )}

      {closing && <ConfirmDialog title={`Close “${closing.title}”?`} danger confirmLabel="Close registration"
        body={<p>Nobody will be able to mark attendance for this list afterwards. You can re-open it later if needed.</p>}
        onClose={() => setClosing(null)} onConfirm={async () => { await api.closeList(closing.id); toast('Registration closed.'); reload(); }} />}
      {opening && <ConfirmDialog title={`Open “${opening.title}”?`} confirmLabel="Open registration"
        body={<p>People will be able to mark attendance for this list straight away.</p>}
        onClose={() => setOpening(null)} onConfirm={async () => { await api.openListById(opening.id); toast('Registration opened.'); reload(); }} />}
    </div>
  );
}
