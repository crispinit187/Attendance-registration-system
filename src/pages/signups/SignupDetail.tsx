import { BackButton } from '../../components/BackButton';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg, fmtDateTime, initials } from '../../lib/format';
import type { PersonCard, ProfileInput, SignupDetailInfo, SignupEntry, SignupMatch } from '../../lib/types';
import { Alert, Badge, ConfirmDialog, Field, Icon, Loading, Modal, useToast } from '../../components/ui';
import { PersonForm } from '../../components/PersonForm';
import { StaffTop, useCanAddPerson, useCanEdit, useCanManage, useIsAdmin, useIsReviewer } from './common';
import { TeamPanel } from '../../components/TeamPanel';
import { PasteTab } from './PasteTab';
import { QrTab } from './QrTab';
import { AddPersonDialog } from './AddPersonDialog';
import { AnalyticsTab } from './AnalyticsTab';
import { DetailsTab } from './DetailsTab';
import { EditPersonDialog } from './EditPersonDialog';
import { MultiDayTab, ReviewTab, useSignupGrid } from './MultiDayTab';
import { useLookups } from '../../lib/auth';
import { AreaChips } from '../../components/AreaChips';
import { areaIds, areaPass } from '../../lib/areaFilter';
import { EntryFilterBar } from '../../components/EntryFilterBar';
import { emptyFilt, entryOptions, entryPasses, filtActive, type Filt } from '../../lib/entryFilter';

type Tab = 'entries' | 'paste' | 'qr' | 'grid' | 'review' | 'analytics' | 'details';

export function SignupDetail() {
  const { id = '' } = useParams();
  const isAdmin = useCanManage();   // admins and event managers
  const reallyAdmin = useIsAdmin();
  const canEdit = useCanEdit();
  const qc = useQueryClient();
  const toast = useToast();
  const canAdd = useCanAddPerson();
  const viewOnly = useIsReviewer();
  const [tab, setTab] = useState<Tab | null>(null);
  const [act, setAct] = useState<boolean | null>(null);
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['signup', id], queryFn: () => api.signupGet(id), refetchInterval: 15_000, retry: false });
  const list = q.data;
  const multi = Boolean(list?.multi_day);
  const gridQ = useSignupGrid(multi ? id : '');
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['signup'] }); void qc.invalidateQueries({ queryKey: ['signup-lists'] });
    void qc.invalidateQueries({ queryKey: ['signup-grid'] }); void qc.invalidateQueries({ queryKey: ['signup-entries'] });
  };

  const wrap = (children: React.ReactNode) => (
    <div className={`page ${isAdmin || viewOnly ? 'wide' : ''} stack`} style={isAdmin || viewOnly ? undefined : { paddingTop: 32, gap: 20 }}><StaffTop />{children}</div>
  );
  if (q.isLoading) return wrap(<Loading />);
  if (q.error || !list) return wrap(<Alert>{errMsg(q.error ?? 'Sign-up list not found.')} <Link to="/signups">Back to sign-ups</Link></Alert>);

  const open = list.status === 'open';
  const canFix = canAdd && (isAdmin || open);
  const cur: Tab = tab ?? (multi ? 'grid' : 'entries');
  const waiting = gridQ.data ? gridQ.data.rows.filter((r) => r.status === 'pending').length : 0;
  const people = gridQ.data ? gridQ.data.rows.filter((r) => r.status !== 'pending').length : list.entries;
  const tabIds: Tab[] = viewOnly ? (multi ? ['grid', 'analytics', 'details'] : ['entries', 'analytics', 'details']) : multi ? (isAdmin ? ['grid', 'review', 'analytics', 'details', 'qr'] : ['grid', 'qr']) : (isAdmin ? ['entries', 'paste', 'analytics', 'details', 'qr'] : ['entries', 'paste', 'qr']);
  return wrap(
    <>
      <div className="row between">
        <div>
          <BackButton to="/signups">Sign-ups</BackButton>
          <h1 style={{ margin: '4px 0 0' }}>{list.title}</h1>
          <div className="muted small">Anyone with the QR code or link can sign up while sign-ups are open.</div>
        </div>
        <div className="row" style={{ gap: 14, flexWrap: 'nowrap', alignItems: 'center' }}>
          {canAdd && <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add person</button>}
          <div style={{ textAlign: 'right' }}><div className="count">{multi ? people : list.entries}</div><div className="muted small">{multi ? 'people' : 'signed up'}</div></div>
        </div>
      </div>

      {canEdit && <TeamPanel kind="signup" targetId={list.id} canEdit={reallyAdmin} />}

      {!multi && <div className={`statusbar ${open ? 'open' : ''}`}>
        <div className="row" style={{ gap: 10 }}>
          <span className={`statusline ${open ? 'ok' : 'warn'}`}>{open ? 'Sign-ups open' : 'Sign-ups closed'}</span>
          <span className="muted small">{open ? 'The QR code and link accept sign-ups.' : 'The QR code and link show a “closed” message.'}</span>
        </div>
        {isAdmin && (open
          ? <button className="btn danger" onClick={() => setAct(false)}>Close sign-ups</button>
          : <button className="btn primary" onClick={() => setAct(true)}>Open sign-ups</button>)}
      </div>}

      <div className="tabs" role="tablist" style={{ ['--i' as string]: Math.max(0, tabIds.indexOf(cur)), ['--n' as string]: tabIds.length }}>
        {tabIds.map((t) => (
          <button key={t} role="tab" aria-selected={cur === t} className={cur === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'entries' ? 'Entries' : t === 'paste' ? 'Paste a list' : t === 'grid' ? 'Days' : t === 'review' ? `Review${waiting ? ` (${waiting})` : ''}` : t === 'analytics' ? 'Analytics' : t === 'details' ? 'Details' : canEdit ? 'QR and settings' : 'QR and link'}
          </button>
        ))}
      </div>

      {cur === 'entries' && <EntriesTab list={list} isAdmin={isAdmin} reallyAdmin={reallyAdmin} />}
      {cur === 'paste' && <PasteTab list={list} />}
      {cur === 'grid' && <MultiDayTab list={list} canManage={isAdmin} canFix={canFix} readOnly={viewOnly} />}
      {cur === 'review' && <ReviewTab list={list} />}
      {cur === 'analytics' && <AnalyticsTab list={list} days={gridQ.data?.days ?? []} />}
      {cur === 'details' && <DetailsTab list={list} days={gridQ.data?.days ?? []} />}
      {cur === 'qr' && <QrTab list={list} isAdmin={canEdit} />}
      {adding && <AddPersonDialog list={list} days={gridQ.data?.days ?? []} isManager={isAdmin} onClose={() => setAdding(false)} onChanged={reload} />}

      {act !== null && (
        <ConfirmDialog title={act ? `Open sign-ups for “${list.title}”?` : `Close sign-ups for “${list.title}”?`}
          danger={!act} confirmLabel={act ? 'Open sign-ups' : 'Close sign-ups'}
          body={<p>{act ? 'Anyone with the QR code or the link will be able to sign up straight away.'
            : 'Nobody will be able to sign up any more. The QR code and link show a “closed” message until you open it again. Staff can still add people.'}</p>}
          onClose={() => setAct(null)}
          onConfirm={async () => { await api.signupSetOpen(list.id, act); toast(act ? 'Sign-ups are open.' : 'Sign-ups are closed.'); reload(); }} />
      )}
    </>,
  );
}

const srcLabel = (e: SignupEntry) =>
  e.source === 'public' ? 'QR or link' : e.source === 'paste' ? `Pasted by ${e.added_by_name ?? 'staff'}` : `Added by ${e.added_by_name ?? 'staff'}`;

function EntriesTab({ list, isAdmin, reallyAdmin }: { list: SignupDetailInfo; isAdmin: boolean; reallyAdmin: boolean }) {
  const canAddHere = useCanAddPerson();
  const viewOnly = useIsReviewer();
  const canFix = canAddHere && (isAdmin || list.status === 'open');   // managers any time, registrars while the list is open
  const qc = useQueryClient();
  const toast = useToast();
  const [withRemoved, setWithRemoved] = useState(false);
  const [f, setF] = useState<Filt>(emptyFilt);
  const { titles } = useLookups();
  const tnames = useMemo(() => new Map(titles.map((t) => [t.id, t.name])), [titles]);
  const [editing, setEditing] = useState<SignupEntry | null>(null);
  const [removing, setRemoving] = useState<SignupEntry | null>(null);
  const [purging, setPurging] = useState<SignupEntry | null>(null);   // a removed entry the admin is deleting for good
  const [merging, setMerging] = useState<SignupEntry | null>(null);
  const [similar, setSimilar] = useState<{ entry: SignupEntry; matches: PersonCard[] } | null>(null);
  const [invite, setInvite] = useState<{ entry: SignupEntry; personId: string } | null>(null);
  const rowsQ = useQuery({ queryKey: ['signup-entries', list.id, withRemoved], queryFn: () => api.signupEntries(list.id, withRemoved), refetchInterval: 8_000 });
  const rows = rowsQ.data ?? [];
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['signup-entries'] }); void qc.invalidateQueries({ queryKey: ['signup'] });
    void qc.invalidateQueries({ queryKey: ['signup-lists'] }); void qc.invalidateQueries({ queryKey: ['people'] });
  };
  const opts = useMemo(() => entryOptions(rows, tnames), [rows, tnames]);
  const shown = rows.filter((r) => entryPasses(r, f, tnames, isAdmin));
  const hasChoir = rows.some((r) => r.choir);
  const live = shown.filter((r) => !r.removed);

  const startAccount = async (e: SignupEntry) => {
    try {
      const r = await api.signupToPerson(e.id, false);
      if (r.status === 'similar') setSimilar({ entry: e, matches: r.matches });
      else { reload(); setInvite({ entry: e, personId: r.id }); }
    } catch (x) { toast(errMsg(x)); }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>Everyone who signed up</h3>
          <label className="check small"><input type="checkbox" checked={withRemoved} onChange={(e) => setWithRemoved(e.target.checked)} />Show removed</label>
        </div>
        <EntryFilterBar f={f} setF={setF} opts={opts} shown={shown.length} total={rows.length} withContact={isAdmin} />
        {rowsQ.error && <Alert>{errMsg(rowsQ.error)}</Alert>}
        {rowsQ.isLoading ? <Loading /> : !shown.length ? (
          <p className="muted center" style={{ padding: 24 }}>{rows.length ? 'Nobody matches those filters.' : 'Nobody has signed up yet. Show the QR code, share the link, or paste a list.'}</p>
        ) : (
          <div className="table-wrap" style={{ maxHeight: '60dvh', overflowY: 'auto' }}>
            <table className="tbl entgrid">
              <thead><tr><th className="hide-sm">#</th><th className="namecell">Name</th><th>Area</th><th className="hide-sm">District</th>{hasChoir && <th>Choir</th>}<th>Voice</th>{isAdmin && <th>Contact</th>}<th>Signed up</th><th></th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={r.id} className={r.removed ? 'removed' : ''}>
                    <td className="hide-sm">{i + 1}</td>
                    <td className="namecell"><span className="nm">{r.display_name}</span>{r.district && <div className="sub sm-only">{r.district}</div>}{' '}
                      {r.forced && <Badge kind="warn">possible duplicate</Badge>}{' '}
                      {isAdmin && r.person_id && <Badge kind="accent">linked{r.person_name ? `: ${r.person_name}` : ''}</Badge>}
                      {r.removed && r.removed_reason && <div className="muted small" style={{ textDecoration: 'none' }}>Removed: {r.removed_reason}</div>}
                    </td>
                    <td>{r.area}</td><td className="hide-sm">{r.district}</td>{hasChoir && <td>{r.choir}</td>}<td>{r.voice_part}</td>
                    {isAdmin && <td>{r.contact}</td>}
                    <td>{fmtDateTime(r.created_at)}<div className="muted small">{srcLabel(r)}</div></td>
                    <td style={{ textDecoration: 'none' }}>
                      <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                        {!r.removed && (r.can_edit || canFix) && <button className="btn small" onClick={() => setEditing(r)}>Edit</button>}
                        {!r.removed && reallyAdmin && !r.person_id && <button className="btn small" onClick={() => void startAccount(r)}>Create account</button>}
                        {!r.removed && reallyAdmin && !r.person_id && <button className="btn small ghost" onClick={() => setMerging(r)}>Merge…</button>}
                        {!r.removed && r.can_edit && <button className="btn small danger" onClick={() => setRemoving(r)}>Remove</button>}
                        {r.removed && isAdmin && <button className="btn small" onClick={async () => { try { await api.signupRestore(r.id); toast('Restored.'); reload(); } catch (x) { toast(errMsg(x)); } }}>Restore</button>}
                        {r.removed && reallyAdmin && <button className="btn small danger" onClick={() => setPurging(r)}>Delete forever…</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {reallyAdmin && <p className="muted small" style={{ margin: '10px 0 0' }}>
          <b>Create account</b> adds the person to People and invites them to make an account. <b>Merge…</b> attaches the entry to someone who is already in People, for example after they made their own account.
        </p>}
      </div>

      {(isAdmin || viewOnly) && <SignupExport list={list} rows={live} filtered={filtActive(f)} />}

      {editing && <EditPersonDialog target={editing} list={list} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); toast('Saved.'); }} />}
      {removing && (
        <ConfirmDialog title={`Remove ${removing.display_name}?`} danger askReason confirmLabel="Remove"
          body={<p>They stop counting on this sign-up list. The removal and your reason are saved in the audit log{isAdmin ? ', and you can restore them later' : ''}.</p>}
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => { await api.signupRemove(removing.id, reason); toast('Removed.'); reload(); }} />
      )}
      {purging && (
        <ConfirmDialog title={`Delete ${purging.display_name} forever?`} danger confirmLabel="Delete forever"
          body={<p><b>This cannot be undone.</b> The entry is erased completely. The audit log notes that an entry was deleted from this list, but not who it was.</p>}
          onClose={() => setPurging(null)}
          onConfirm={async () => { await api.signupDeleteEntry(purging.id); toast('Entry deleted.'); reload(); }} />
      )}
      {merging && <MergeDialog entry={merging} onClose={() => setMerging(null)} onDone={() => { setMerging(null); reload(); toast('Attached.'); }} />}
      {similar && (
        <Modal title="Someone like this is already in People" onClose={() => setSimilar(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>Is <b>{similar.entry.display_name}</b> one of these people? Attaching the entry to an existing person keeps their records together.</p>
            {similar.matches.map((m) => (
              <div className="item" key={m.id}>
                <div className="avatar">{initials(m.display_name)}</div>
                <div className="grow"><b>{m.display_name}</b><div className="muted small">{[m.area, m.district].filter(Boolean).join(' · ')}{m.has_account ? ' · has an account' : ''}</div></div>
                <button className="btn small primary" onClick={async () => {
                  try {
                    await api.signupMergeInto(similar.entry.id, m.id); reload();
                    const e = similar.entry; setSimilar(null);
                    if (m.has_account) toast('Attached to the existing person.'); else setInvite({ entry: e, personId: m.id });
                  } catch (x) { toast(errMsg(x)); }
                }}>That is them</button>
              </div>
            ))}
            <button className="btn" onClick={async () => {
              try { const r = await api.signupToPerson(similar.entry.id, true); if (r.status === 'created') { const e = similar.entry; setSimilar(null); reload(); setInvite({ entry: e, personId: r.id }); } }
              catch (x) { toast(errMsg(x)); }
            }}>None of them: add as a new person</button>
          </div>
        </Modal>
      )}
      {invite && <InviteMember entry={invite.entry} personId={invite.personId} onClose={() => { setInvite(null); reload(); }} />}
    </div>
  );
}

function MergeDialog({ entry, onClose, onDone }: { entry: SignupEntry; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState(entry.full_name);
  const res = useQuery({ queryKey: ['merge-search', q], enabled: q.trim().length >= 2, queryFn: () => api.searchPeople(q.trim(), null) });
  return (
    <Modal title={`Attach ${entry.display_name} to a person`} onClose={onClose}>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>Find the person in People. The sign-up entry is then linked to them, so their records stay together.</p>
        <input className="input" placeholder="Search by name…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {res.isLoading && q.trim().length >= 2 ? <Loading /> : res.data?.length === 0 ? <div className="muted small">No one found. Try another spelling, or use Create account instead.</div> : null}
        {res.data?.map((p) => (
          <div className="item" key={p.id}>
            <div className="avatar">{initials(p.display_name)}</div>
            <div className="grow"><b>{p.display_name}</b><div className="muted small">{[p.area, p.district].filter(Boolean).join(' · ')}{p.has_account ? ' · has an account' : ''}</div></div>
            <button className="btn small primary" onClick={async () => { try { await api.signupMergeInto(entry.id, p.id); onDone(); } catch (x) { toast(errMsg(x)); } }}>Attach</button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function InviteMember({ entry, personId, onClose }: { entry: SignupEntry; personId: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Please enter a valid email address.');
    setBusy(true);
    try { await api.invite({ email: email.trim(), full_name: entry.full_name, role: 'member', person_id: personId }); setSent(true); }
    catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  if (sent) return (
    <Modal title="Invitation sent" onClose={onClose}>
      <div className="stack">
        <Alert kind="ok">We emailed {email.trim()} a link to accept the invitation and choose a password. Their sign-up is attached to their account.</Alert>
        <button className="btn primary block" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
  return (
    <Modal title="Create an account" onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <Alert kind="ok">{entry.display_name} is now in People and the sign-up is attached to them.</Alert>
        <Field label="Email for their account" hint="They get an email to confirm it and choose a password. You can also skip this and create the account later from Accounts.">
          <input className="input" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        {err && <Alert>{err}</Alert>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
        <button type="button" className="btn ghost block" onClick={onClose}>Not now</button>
      </form>
    </Modal>
  );
}

export function SignupExport({ list, rows: allRows, filtered }: { list: SignupDetailInfo; rows: SignupEntry[]; filtered: boolean }) {
  const [contact, setContact] = useState(false);
  const [source, setSource] = useState(false);
  const [withStats, setWithStats] = useState(true);
  const [areas, setAreas] = useState<string[]>([]);
  const { areas: lookupAreas } = useLookups();
  const rows = useMemo(() => allRows.filter((r) => areaPass(r.area, areas)), [allRows, areas]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const run = async (format: 'xlsx' | 'pdf') => {
    setErr(''); setBusy(format);
    try {
      const aid = areaIds(areas, lookupAreas);
      const { exportSignups } = await import('../../lib/export');
      await api.logExport('signup', list.id, format, { rows: rows.length, contact, filtered, analytics: withStats, areas: areas.length ? areas : 'all' });
      const stats = withStats ? await api.signupAnalytics(list.id, null, aid.ids, aid.unset) : undefined;
      await exportSignups({ title: list.title }, rows, { includeContact: contact, includeSource: source, areas }, format, stats);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(''); }
  };
  return (
    <div className="card flat stack">
      <h3 style={{ margin: 0 }}>Export</h3>
      <p className="muted small" style={{ margin: 0 }}>{filtered ? 'Exports only the people currently shown by the filters.' : 'Exports everyone on this list.'} Each export is recorded in the audit log.</p>
      <AreaChips value={areas} onChange={setAreas} only={list.allowed_area_ids} />
      <label className="check"><input type="checkbox" checked={withStats} onChange={(e) => setWithStats(e.target.checked)} />Include analytics (figures, charts and tables) in the same file</label>
      <label className="check"><input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} />Include contact numbers</label>
      <label className="check"><input type="checkbox" checked={source} onChange={(e) => setSource(e.target.checked)} />Include how each person signed up</label>
      <div className="row">
        <button className="btn" disabled={!!busy || !rows.length} onClick={() => void run('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button>
        <button className="btn" disabled={!!busy || !rows.length} onClick={() => void run('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
      </div>
      {err && <Alert>{err}</Alert>}
    </div>
  );
}
