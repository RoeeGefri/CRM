import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import FlowGraph from '../components/FlowGraph';
import NewReminder from '../components/NewReminder';
import ReminderList from '../components/ReminderList';
import { ErrorBox, PageHead } from '../components/ui';
import { fmtDate, fmtDateTime } from '../format';
import type { EventRow, FlowFull, FlowState, HistoryRow, UserOption } from '../types';

type EventDetail = EventRow & { next_states: FlowState[] };


export default function EventPage() {
  const { id } = useParams();
  const [ev, setEv] = useState<EventDetail | null>(null);
  const [flow, setFlow] = useState<FlowFull | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [reminding, setReminding] = useState(false);
  const [remindersKey, setRemindersKey] = useState(0); // changes after adding one, so the list below reloads

  async function load() {
    try {
      const e = await api.get<EventDetail>(`/events/${id}`);
      setEv(e);
      setHistory(await api.get<HistoryRow[]>(`/events/${id}/history`));
      if (!flow || flow.id !== e.flow_id) setFlow(await api.get<FlowFull>(`/flows/${e.flow_id}`));
    } catch (err) {
      setError(err);
    }
  }
  useEffect(() => {
    load();
    api.get<UserOption[]>('/users/options').then(setUsers, () => {});
  }, [id]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e);
    }
  }

  if (!ev) return error ? <ErrorBox error={error} /> : <div className="loading">טוען…</div>;
  const links = { customer: { id: ev.customer_id, name: ev.customer_name }, eventId: ev.id };
  const canUndo = history.filter((h) => !h.is_canceled).length > 1;

  return (
    <div>
      <div className="small">
        <Link to="/events">אירועים</Link> / <Link to={`/customers/${ev.customer_id}`}>{ev.customer_name}</Link> /
      </div>
      <PageHead title={`${ev.flow_name} · ${ev.customer_name}`}>
        <span className={`badge ${ev.current_state_is_end ? 'gray' : ''}`}>{ev.current_state_name}</span>
        <button className="secondary" onClick={() => setReminding(true)}>
          ⏰ תזכורת חדשה
        </button>
      </PageHead>
      <NewReminder links={reminding ? links : null} onClose={() => setReminding(false)} onSaved={() => setRemindersKey((k) => k + 1)} />
      <ErrorBox error={error} />

      <div className="cards">
        <div className="card">
          <dl className="props">
            <dt>לקוח</dt>
            <dd>
              <Link to={`/customers/${ev.customer_id}`}>{ev.customer_name}</Link>
            </dd>
            <dt>סדרה</dt>
            <dd>{ev.flow_name}</dd>
            <dt>תאריך פתיחה</dt>
            <dd>{fmtDate(ev.opened_date)}</dd>
            <dt>מצב נוכחי</dt>
            <dd>{ev.current_state_name}</dd>
            <dt>אחראי</dt>
            <dd>
              <select
                value={ev.owner_user_id ?? ''}
                onChange={(e) => run(() => api.patch(`/events/${ev.id}/owner`, { owner_user_id: e.target.value || null }))}
                style={{ width: 'auto' }}
              >
                <option value="">— ללא —</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
                {ev.owner_user_id && !users.some((u) => u.id === ev.owner_user_id) && (
                  <option value={ev.owner_user_id}>{ev.owner_name}</option>
                )}
              </select>
            </dd>
          </dl>
        </div>
        <div className="card">
          <h3>מעבר מצב</h3>
          {ev.next_states.length ? (
            <div className="row">
              {ev.next_states.map((s) => (
                <button key={s.id} onClick={() => run(() => api.post(`/events/${ev.id}/move`, { to_state_id: s.id }))}>
                  ← {s.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">אין מעברים מהמצב הזה</p>
          )}
          <div className="section">
            <button
              className="secondary"
              disabled={!canUndo}
              onClick={() => confirm('לבטל את הצעד האחרון?') && run(() => api.post(`/events/${ev.id}/undo`))}
            >
              ↶ ביטול הצעד האחרון
            </button>
          </div>
        </div>
      </div>

      {flow && (
        <div className="section">
          <FlowGraph flow={flow} highlight={ev.current_state_id} height={260} />
        </div>
      )}

      <div className="section">
        <ReminderList key={remindersKey} heading={<h3>התזכורות שלי</h3>} links={links} />
      </div>

      <div className="section">
        <h3>היסטוריה</h3>
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>ממצב</th>
              <th>למצב</th>
              <th>מתי</th>
              <th>מי</th>
              <th>בוטל</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.id} className={h.is_canceled ? 'canceled' : ''}>
                <td>{h.seq}</td>
                <td>{h.from_state_name ?? '—'}</td>
                <td>{h.to_state_name}</td>
                <td>{fmtDateTime(h.changed_at)}</td>
                <td>{h.changed_by_name ?? 'אוטומציה'}</td>
                <td style={{ textDecoration: 'none' }}>
                  {h.is_canceled ? `${fmtDateTime(h.canceled_at)} · ${h.canceled_by_name ?? ''}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
