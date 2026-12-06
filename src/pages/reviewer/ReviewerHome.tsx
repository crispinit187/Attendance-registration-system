import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { errMsg } from '../../lib/format';
import { Alert, Loading } from '../../components/ui';
import { Bars, Count, greeting, rise, shortLabel, useGrown } from '../../components/dash';

/** The reviewer's overview: read only, and limited to the events and lists an admin has shared. */
export function ReviewerHome() {
  const { account } = useAuth();
  const [eventId, setEventId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['role-dashboard', eventId], queryFn: () => api.roleDashboard(eventId), refetchInterval: 30_000, placeholderData: (prev) => prev });
  const grown = useGrown();
  if (q.isLoading) return <div className="page wide"><Loading /></div>;
  if (q.error || !q.data) return <div className="page wide"><Alert>{errMsg(q.error ?? 'Could not load the overview.')}</Alert></div>;
  const d = q.data, es = d.event_stats, ev = d.event_id ?? '';
  const first = (account?.full_name ?? '').split(' ')[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const heldMax = Math.max(1, ...d.event_lists.map((l) => l.total));
  const tp = d.tracker_progress;
  const tpOf = tp ? tp.expected ?? tp.people : 0;

  if (!d.events.length) return (
    <div className="page"><div className="card stack" style={{ gap: 6 }}><h2 style={{ margin: 0 }}>Nothing to review yet</h2><div className="muted">An admin has not given you access to any event or list yet.</div></div></div>
  );

  return (
    <div className="page wide stack dash" style={{ gap: 18, paddingTop: 28 }}>
      <div className="dash-head dash-rise" style={rise(0)}>
        <div>
          <div className="muted small">{today}{first ? ` · ${greeting()}, ${first}` : ''}</div>
          <div className="row" style={{ gap: 12 }}><h1 style={{ margin: 0, fontSize: 30 }}>Reviewer dashboard</h1><span className="dash-ro">View only</span></div>
          <div className="row" style={{ gap: 8, marginTop: 6 }}>
            <span className="muted small">Event</span>
            {d.events.length > 1 ? (
              <select className="input" style={{ width: 'auto', minHeight: 36, fontSize: 14, padding: '0 10px' }} value={ev} onChange={(e) => setEventId(e.target.value)} aria-label="Event">
                {d.events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            ) : <span className="muted small">{d.events[0]?.name}</span>}
          </div>
        </div>
      </div>
      <div className="muted small dash-rise" style={rise(1)}>Read only. You can look at everything an admin has shared with you, and download reports. You cannot change anything.</div>

      <section className="dash-strip" aria-label="Key figures">
        <div className="card dash-stat dash-rise" style={rise(2)}><div className="l">Present across your event</div><div className="v"><Count n={es.total} /></div><div className="n"><span>{d.event_lists.length} {d.event_lists.length === 1 ? 'list' : 'lists'}</span></div></div>
        <div className="card dash-stat dash-rise" style={rise(3)}><div className="l">Highest attendance</div><div className="v"><Count n={es.highest} /></div><div className="n"><span>{es.highest_title ?? '–'}</span></div></div>
        <div className="card dash-stat dash-rise" style={rise(4)}><div className="l">Average per list</div><div className="v"><Count n={es.average} /></div><div className="n"><span>across {es.held} {es.held === 1 ? 'list' : 'lists'} held</span></div></div>
        <div className="card dash-stat dash-rise" style={rise(5)}><div className="l">People who attended</div><div className="v"><Count n={es.people} /></div><div className="n"><span>at least once</span></div></div>
      </section>

      <section className="dash-cols" aria-label="Attendance and trackers">
        <div className="card dash-rise" style={rise(6)}>
          <div className="row between"><h2 className="dash-h">Attendance across the event</h2><span className="muted small">People present per list</span></div>
          {d.event_lists.length === 0 ? <div className="muted small" style={{ marginTop: 12 }}>No lists shared with you yet.</div> : (
            <div className="dash-vb">
              {d.event_lists.map((l, i) => {
                const done = l.status === 'open' || l.status === 'closed';
                const h = done ? Math.max(6, Math.round((l.total / heldMax) * 108)) : 14;
                return (
                  <div className="dash-col" key={l.id} title={`${l.title}: ${l.total}`}>
                    <span>{done ? l.total : '–'}</span>
                    <i className={l.status === 'open' ? 'cur' : done ? '' : 'todo'} style={{ height: grown ? h : 0 }} />
                    <em>{shortLabel(l.title, i)}</em>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="card dash-rise" style={rise(7)}>
          <div className="row between"><h2 className="dash-h">Tracker progress</h2><span className="muted small">{tp?.title ?? ''}</span></div>
          {tp && tp.dates.length ? tp.dates.map((x) => (
            <div className="hbar" key={x.date}>
              <div className="t"><span>{new Date(`${x.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span><span>{x.ticks} of {tpOf}</span></div>
              <div className="track"><div className="fill c3" style={{ width: grown && tpOf ? `${Math.min(100, (100 * x.ticks) / tpOf)}%` : 0, transition: 'width 1s cubic-bezier(.2,.8,.2,1)' }} /></div>
            </div>
          )) : <div className="muted small" style={{ marginTop: 12 }}>No tracker has been shared with you.</div>}
          <div className="row" style={{ marginTop: 8 }}><Link to="/trackers" className="btn small">Open trackers</Link></div>
        </div>
      </section>

      <section className="dash-cols even" aria-label="Breakdowns">
        <div className="card dash-rise" style={rise(8)}><h2 className="dash-h">Area participation</h2><div className="muted small" style={{ marginBottom: 6 }}>{d.focus?.title ?? 'No list yet'}</div><Bars rows={d.focus?.areas ?? []} /></div>
        <div className="card dash-rise" style={rise(9)}><h2 className="dash-h">Voice parts</h2><div className="muted small" style={{ marginBottom: 6 }}>{d.focus?.title ?? 'No list yet'}</div><Bars rows={d.focus?.voices ?? []} tone="c3" /></div>
      </section>

      <section className="card dash-rise" style={rise(10)}>
        <div className="row between"><h2 className="dash-h">Reports</h2><Link to="/review/attendance" className="btn small">Attendance and reports</Link></div>
      </section>
    </div>
  );
}
