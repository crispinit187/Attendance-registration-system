import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import { fmtWhen } from '../../lib/audit';
import { Alert, Icon, useToast } from '../../components/ui';

/** How many days old a backup may be before the dashboard asks for a new one. */
export const BACKUP_STALE_DAYS = 7;
export const backupAgeDays = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

/** One-tap full backup, built on this device: a zip with a readable workbook, CSV files with ids, and one JSON file. */
export function BackupPanel() {
  const { account } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const last = useQuery({ queryKey: ['last-backup'], queryFn: api.lastBackup, retry: false });
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState({ done: 0, total: 1, label: '' });
  const [err, setErr] = useState('');

  const run = async () => {
    setErr(''); setBusy(true); setStep({ done: 0, total: 1, label: 'Starting' });
    try {
      const { makeBackup } = await import('../../lib/backup');
      const r = await makeBackup(account?.full_name || account?.email || 'Admin', (done, total, label) => setStep({ done, total, label }));
      await api.logBackup(r.rows, r.tables, { file: r.file });
      await qc.invalidateQueries({ queryKey: ['last-backup'] });
      await qc.invalidateQueries({ queryKey: ['audit'] });
      toast(`Backup saved: ${r.rows.toLocaleString()} rows`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const l = last.data;
  const age = l ? backupAgeDays(l.made_at) : null;
  const pct = Math.round((step.done / Math.max(1, step.total)) * 100);
  return (
    <div className="card stack" style={{ gap: 14 }}>
      <div className="row between" style={{ gap: 12, alignItems: 'flex-start' }}>
        <div>
          <b>Full backup</b>
          <div className="muted small" style={{ marginTop: 2 }}>
            {last.isLoading ? 'Checking the last backup…' : last.error ? 'Run SQL file 39 to turn backups on.' : l
              ? `Last backup ${fmtWhen(l.made_at)}${l.by ? ` by ${l.by}` : ''} · ${l.rows.toLocaleString()} rows${age !== null && age >= BACKUP_STALE_DAYS ? ` · ${age} days ago` : ''}`
              : 'No backup has been made yet.'}
          </div>
        </div>
        <button className="btn primary" onClick={run} disabled={busy || !!last.error}><Icon name="down" size={16} />{busy ? 'Working…' : 'Back up now'}</button>
      </div>
      {busy && (
        <div>
          <div className="bar"><div className="track" style={{ gridColumn: '1 / -1' }}><div className="fill" style={{ width: `${pct}%` }} /></div></div>
          <div className="muted small" style={{ marginTop: 4 }}>{step.label}</div>
        </div>
      )}
      {err && <Alert>{err}</Alert>}
      <Alert kind="warn">The file contains names and phone numbers. Keep it private and store a copy somewhere safe, such as your Google Drive. The free Supabase plan does not make backups for you.</Alert>
      <div className="small">
        <b>What you get (one .zip):</b> backup.xlsx (People, Sign-ups, Attendance, Structure, Accounts, readable), a csv folder with one file per table and the real ids, and data.json (everything in one file). Accounts list name, email and role only, never passwords. The audit log is not included.
      </div>
      <details className="small">
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>How to restore</summary>
        <ol style={{ margin: '8px 0 0', paddingLeft: 20, lineHeight: 1.6 }}>
          <li>Unzip the file. manifest.json lists the tables in the order to restore them (parents first).</li>
          <li>In Supabase, open Table Editor, pick the table, then Insert, Import data from CSV, and choose the matching file from the csv folder. Do the tables in the manifest order.</li>
          <li>Sign-in accounts live in Supabase Auth and cannot be restored from the file. Invite each person again from the Accounts page, using the list in backup.xlsx.</li>
          <li>Past attendance keeps the details saved at the time, so old reports stay the same after a restore.</li>
        </ol>
      </details>
    </div>
  );
}
