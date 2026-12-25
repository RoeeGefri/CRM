import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtDateTime } from '../format';
import { REMINDER_STATUS, type Reminder } from '../types';
import ReminderForm, { type ReminderLinks } from './ReminderForm';
import { ErrorBox, Modal } from './ui';

// התזכורות שלי. On the reminders page: everything, by status. On a customer or event page: only what belongs to it.
export default function ReminderList({
  links,
  openId,
  onOpened,
  heading,
}: {
  links?: ReminderLinks;
  openId?: number; // a reminder to open right away (from its notification)
  onOpened?: () => void;
  heading: React.ReactNode;
}) {
  const [status, setStatus] = useState('1');
  const [rows, setRows] = useState<Reminder[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [form, setForm] = useState<Reminder | 'new' | null>(null);

  const link = links?.eventId ? `&event_id=${links.eventId}` : links?.customer ? `&customer_id=${links.customer.id}` : '';
  const load = () => api.get<Reminder[]>(`/reminders?status=${status}${link}`).then(setRows, setError);
  useEffect(() => {
    load();
  }, [status, link]);
  useEffect(() => {
    if (!openId) return;
    api.get<Reminder[]>('/reminders?status=all').then((all) => {
      const r = all.find((x) => x.id === openId);
      if (r) setForm(r);
      else setError(new Error('התזכורת לא נמצאה'));
    }, setError);
  }, [openId]);

  const close = () => {
    setForm(null);
    onOpened?.();
  };

  async function cancel(r: Reminder) {
    setError(null);
    try {
      await api.post(`/reminders/${r.id}/cancel`);
    } catch (e) {
      setError(e);
    }
    load();
  }

  return (
    <div>
      <div className="page-head">
        {heading}
        <div className="actions">
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }} aria-label="סטטוס">
            <option value="1">ממתינות</option>
            <option value="2">קפצו</option>
            <option value="3">בוטלו</option>
            <option value="all">הכל</option>
          </select>
          <button onClick={() => setForm('new')}>תזכורת חדשה</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>מתי</th>
            <th>מה להזכיר</th>
            {!links && <th>לקוח</th>}
            {!links?.eventId && <th>אירוע</th>}
            <th>סטטוס</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.remind_at)}</td>
              <td style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</td>
              {!links && <td>{r.customer_id && <Link to={`/customers/${r.customer_id}`}>{r.customer_name}</Link>}</td>}
              {!links?.eventId && <td>{r.event_id && <Link to={`/events/${r.event_id}`}>{r.flow_name}</Link>}</td>}
              <td>
                <span className={`badge ${REMINDER_STATUS[r.status].cls}`}>{REMINDER_STATUS[r.status].label}</span>
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="link" onClick={() => setForm(r)}>
                  עדכון
                </button>{' '}
                {r.status === 1 && (
                  <button className="link" onClick={() => cancel(r)}>
                    ביטול
                  </button>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={6} className="muted">
                אין תזכורות
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {form && (
        <Modal title={form === 'new' ? 'תזכורת חדשה' : 'עדכון תזכורת'} onClose={close}>
          <ReminderForm
            reminder={form === 'new' ? undefined : form}
            links={links}
            onSaved={() => {
              close();
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
