import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { fmtDate } from '../format';
import type { Customer, EventRow } from '../types';
import OpenEventForm from './OpenEventForm';
import { ErrorBox, Modal } from './ui';

// אירועים של לקוח, shown on the customer page.
export default function CustomerEvents({ customer }: { customer: Customer }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<EventRow[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    api.get<EventRow[]>(`/events/by-customer/${customer.id}`).then(setRows, setError);
  }, [customer.id]);

  return (
    <div className="section">
      <div className="page-head">
        <h3>אירועים</h3>
        <button onClick={() => setOpening(true)}>פתיחת אירוע</button>
      </div>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>סדרה</th>
            <th>מצב נוכחי</th>
            <th>אחראי</th>
            <th>תאריך פתיחה</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} className="clickable" onClick={() => nav(`/events/${e.id}`)}>
              <td>{e.flow_name}</td>
              <td>
                <span className={`badge ${e.current_state_is_end ? 'gray' : ''}`}>{e.current_state_name}</span>
              </td>
              <td>{e.owner_name}</td>
              <td>{fmtDate(e.opened_date)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="muted">
                אין אירועים
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {opening && (
        <Modal title="פתיחת אירוע" onClose={() => setOpening(false)}>
          <OpenEventForm customerId={customer.id} onOpened={(e) => nav(`/events/${e.id}`)} />
        </Modal>
      )}
    </div>
  );
}
