import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { errMsg, fmtTime } from '../../lib/format';
import { withCache } from '../../lib/offline';
import { Alert, Icon, Loading, useToast } from '../../components/ui';
import { Count, greeting, initials, rise } from '../../components/dash';

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** The registrar's home: what is open, the two things done most at the desk, and the last few marks with Undo. */
export function RegistrarHome() {
  const qc = useQueryClient();
  const toast = useToast();
  const { account } = useAuth();
  const q = useQuery({ queryKey: ['role-dashboard', 'registrar'], queryFn: () => withCache('role-dashboard', () => api.roleDashboard(null)), refetchInterval: 15_000 });
  if (q.isLoading) return <div className="page"><Loading /></div>;
  if (q.error || !q.data) return <div className="page"><Alert>{errMsg(q.error ?? 'Could not load your home screen.')}</Alert></div>;
  const d = q.data;
  const first = (account?.full_name ?? '').split(' ')[0] || 'there';
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const l = d.open_lists[0];

  return (
    <div className="page stack dash" style={{ gap: 14, paddingTop: 28 }}>
      <div className="dash-rise" style={rise(0)}>
        <div className="muted small">{today} · Registrar</div>
        <h1 style={{ margin: 0, fontSize: 30 }}>{greeting().replace('good ', 'Good ')}, {first}</h1>
      </div>

      <div className="card dash-rise" style={rise(1)}>
        {l ? (
          <>
            <div className="row between"><span className="dash-live"><i />Open now{d.open_lists.length > 1 ? ` · ${d.open_lists.length} lists open` : ''}</span><span className="muted small">Open {ago(l.opened_at)}</span></div>
            <div className="dash-title" style={{ margin: '8px 0 2px' }}>{l.title}</div>
            <div className="muted small">{l.event_name}</div>
            <div className="row" style={{ margin: '14px 0 2px', gap: 26 }}>
              <div><div className="dash-big" style={{ fontSize: 46 }}><Count n={l.present} /></div><div className="muted small">present</div></div>
              <div><div className="dash-big" style={{ fontSize: 46, color: 'var(--c3)' }}><Count n={l.mine} /></div><div className="muted small">marked by you</div></div>
            </div>
          </>
        ) : (
          <>
            <div className="dash-title">No list is open right now</div>
            <p className="muted small" style={{ margin: '4px 0 0' }}>When an admin opens a list it shows up here.</p>
          </>
        )}
      </div>

      <div className="dash-two dash-rise" style={rise(2)}>
        <Link to="/registrar/mark" className="dash-tile"><b>Mark someone present</b><span>Find a person</span></Link>
        {l ? <Link to={`/venue/${l.id}`} className="dash-tile alt"><b>Venue screen</b><span>Show the QR code</span></Link>
          : <Link to="/signups" className="dash-tile alt"><b>Sign-ups</b><span>Open a sign-up list</span></Link>}
      </div>

      <div className="card dash-rise" style={rise(3)}>
        <div className="row between"><h2 className="dash-h">Sign-ups open now</h2><span className="muted small">{d.open_signups.length}</span></div>
        <div style={{ marginTop: 6 }}>
          {d.open_signups.map((x) => (
            <div className="dash-item" key={x.id}>
              <div className="grow">{x.title}<div className="muted small">{x.multi_day ? 'Several days' : 'One day'} · {x.today} signed up today</div></div>
              <Link to={`/signups/${x.id}`} className="btn small">Open</Link>
            </div>
          ))}
          {!d.open_signups.length && <div className="muted small">No sign-up list is open.</div>}
        </div>
      </div>

      <div className="card dash-rise" style={rise(4)}>
        <div className="row between"><h2 className="dash-h">Your recent marks</h2><span className="muted small">Last {Math.max(d.mine_recent.length, 4)}</span></div>
        <div style={{ marginTop: 6 }}>
          {d.mine_recent.map((r) => (
            <div className="dash-item" key={r.id}>
              <span className="dash-av">{initials(r.name)}</span>
              <div className="grow">{r.name}<div className="muted small">{fmtTime(r.at)} · {r.list}</div></div>
              <button className="btn small" style={{ color: 'var(--accent)' }}
                onClick={async () => { try { await api.undo(r.id); toast(`${r.name} un-marked.`); void qc.invalidateQueries({ queryKey: ['role-dashboard'] }); void qc.invalidateQueries({ queryKey: ['present'] }); } catch (e) { toast(errMsg(e)); } }}>Undo</button>
            </div>
          ))}
          {!d.mine_recent.length && <div className="muted small">Nobody marked by you yet.</div>}
        </div>
      </div>
      <div className="muted small dash-rise" style={{ ...rise(5), textAlign: 'center' }}><Icon name="lock" size={14} /> Registrars see only what is needed at the desk: no figures for other lists, people records or accounts.</div>
    </div>
  );
}
