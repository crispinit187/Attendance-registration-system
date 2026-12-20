import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import type { ProfileInput, SignupDetailInfo, SignupMatch } from '../../lib/types';
import { Alert, Modal, useToast } from '../../components/ui';
import { PersonForm } from '../../components/PersonForm';

/** What the form needs to start from; both the entries list and the days grid fill this in. */
export interface EditTarget {
  id: string; title_id: string | null; title_specify: string | null; full_name: string; area_id: string | null;
  voice_part_id: string | null; district: string | null; contact: string | null; choir_id?: string | null;
}

/**
 * Staff correct someone's details after they signed up (wrong spelling, wrong voice part, wrong phone number).
 * Every change is recorded in the audit log with the old and the new value.
 */
export function EditPersonDialog({ target, list, onClose, onSaved }: { target: EditTarget; list: SignupDetailInfo; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { account } = useAuth();
  const [pending, setPending] = useState<{ v: ProfileInput; status: string; matches: SignupMatch[] } | null>(null);
  const [err, setErr] = useState('');
  const hidden = account?.role === 'registrar';   // registrars never see phone numbers
  const init: ProfileInput = {
    title_id: target.title_id, title_specify: target.title_specify ?? '', full_name: target.full_name, area_id: target.area_id,
    voice_part_id: target.voice_part_id, district: target.district ?? '', contact: target.contact ?? '', congregation: '',
    // Only a list that asks for a choir shows (and changes) it; otherwise it is left as it is
    choir_id: list.choir_ids?.length ? (target.choir_id ?? null) : undefined,
  };
  const save = async (v: ProfileInput, force: boolean) => {
    setErr('');
    try {
      const r = await api.signupUpdate(target.id, v, force);
      if (r.status === 'saved') {
        for (const k of ['people', 'structure-mismatches', 'structure-tree', 'structure-suggestions', 'structure-links']) void qc.invalidateQueries({ queryKey: [k] });
        onSaved();
      } else setPending({ v, status: r.status, matches: r.matches ?? [] });
    } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <Modal title="Edit sign-up" onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        <p className="muted small" style={{ margin: 0 }}>Correct anything that was typed wrongly. If this person is also in People, what you change here is changed there too. Past attendance keeps what it was saved with. The change is saved in the audit log with the old and the new value.</p>
        {hidden && <p className="muted small" style={{ margin: 0 }}>Phone numbers are hidden for registrars. Leave the phone box empty to keep the current number, or type a new one to replace it.</p>}
        {err && <Alert>{err}</Alert>}
        <PersonForm relaxed initial={init} submitLabel="Save changes" voiceIds={list.voice_part_ids} areaIds={list.allowed_area_ids} choirIds={list.choir_ids} onSubmit={(v) => save(v, false)}
          extra={pending && (
            <div className="alert warn stack" style={{ gap: 8 }}>
              <b>{pending.status === 'already' ? 'This name is already on the list in the same district.' : 'A very similar name is already on this list.'}</b>
              {pending.matches.map((m) => <div key={m.id} className="small">{m.name}</div>)}
              <button type="button" className="btn small" onClick={() => void save(pending.v, true).catch((x) => toast(errMsg(x)))}>Save anyway, it is a different person</button>
            </div>
          )} />
      </div>
    </Modal>
  );
}
