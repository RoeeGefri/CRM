import { useEffect, useState } from 'react';
import { api } from '../api';
import type { EventRow, Flow, FlowFull, UserOption } from '../types';
import { ErrorBox, Field } from './ui';

// פתיחת אירוע: customer (given), flow, start state (only when the flow has several), owner (optional).
export default function OpenEventForm({ customerId, onOpened }: { customerId: number; onOpened: (e: EventRow) => void }) {
  const [flows, setFlows] = useState<Flow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [flow, setFlow] = useState<FlowFull | null>(null);
  const [startId, setStartId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api.get<Flow[]>('/flows').then((f) => setFlows(f.filter((x) => x.is_active)), setError);
    api.get<UserOption[]>('/users/options').then(setUsers, setError);
  }, []);

  const starts = flow?.states.filter((s) => s.is_start) ?? [];

  async function pickFlow(id: string) {
    setStartId('');
    setFlow(id ? await api.get<FlowFull>(`/flows/${id}`) : null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      onOpened(
        await api.post<EventRow>('/events', {
          customer_id: customerId,
          flow_id: flow?.id,
          start_state_id: startId || null,
          owner_user_id: ownerId || null,
        }),
      );
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="סדרה">
        <select value={flow?.id ?? ''} onChange={(e) => pickFlow(e.target.value)} required>
          <option value="">בחירה…</option>
          {flows.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </Field>
      {starts.length > 1 && (
        <Field label="מצב התחלה">
          <select value={startId} onChange={(e) => setStartId(e.target.value)} required>
            <option value="">בחירה…</option>
            {starts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="אחראי (לא חובה)">
        <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          <option value="">—</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name}
            </option>
          ))}
        </select>
      </Field>
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="submit">פתיחת אירוע</button>
      </div>
    </form>
  );
}
