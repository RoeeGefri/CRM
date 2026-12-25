import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, PageHead } from '../components/ui';
import { fmtDateTime } from '../format';
import { notifyBell } from '../components/Bell';

interface Notification {
  id: number;
  text: string;
  customer_name: string | null;
  event_id: number | null;
  is_read: boolean;
  created_at: string;
}

// ההתראות שלי. Clicking one opens it (marks read) and goes to the event, else the customer, else the reminder.
export default function Notifications() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Notification[]>([]);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<Notification[]>('/notifications').then(setRows, setError);
  useEffect(() => {
    load();
  }, []);

  async function open(n: Notification) {
    const r = await api.post<{ link: string | null }>(`/notifications/${n.id}/open`);
    notifyBell();
    if (r.link) nav(r.link);
    else load();
  }

  return (
    <div>
      <PageHead title="התראות">
        <button
          className="secondary"
          onClick={async () => {
            await api.post('/notifications/read-all');
            notifyBell();
            load();
          }}
        >
          סימון הכל כנקרא
        </button>
      </PageHead>
      <ErrorBox error={error} />
      <table className="table">
        <tbody>
          {rows.map((n) => (
            <tr key={n.id} className="clickable" onClick={() => open(n)} style={{ fontWeight: n.is_read ? 400 : 600 }}>
              <td style={{ width: 16 }}>{n.is_read ? '' : <span className="dot" />}</td>
              <td>{n.text}</td>
              <td className="muted">{n.customer_name}</td>
              <td className="muted small">{fmtDateTime(n.created_at)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="muted">אין התראות</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
