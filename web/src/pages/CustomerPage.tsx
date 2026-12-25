import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import CustomerForm from '../components/CustomerForm';
import CustomerEvents from '../components/CustomerEvents';
import CustomerLeads from '../components/CustomerLeads';
import NewReminder from '../components/NewReminder';
import ReminderList from '../components/ReminderList';
import { ErrorBox, Modal, PageHead } from '../components/ui';
import { customerName, fmtDate, fmtDateTime, fmtPhone } from '../format';
import { CUSTOMER_FIELDS, GENDER_LABEL, type Customer } from '../types';


export default function CustomerPage() {
  const { id } = useParams();
  const [c, setC] = useState<Customer | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [remindersKey, setRemindersKey] = useState(0); // changes after adding one, so the list below reloads

  useEffect(() => {
    api.get<Customer>(`/customers/${id}`).then(setC, setError);
  }, [id]);

  if (error) return <ErrorBox error={error} />;
  if (!c) return <div className="loading">טוען…</div>;

  const show = (key: keyof Customer, kind: string) => {
    const v = c[key];
    if (v === null || v === '') return <span className="muted">—</span>;
    if (kind === 'date') return fmtDate(String(v));
    if (kind === 'phone') return <span dir="ltr">{fmtPhone(String(v))}</span>;
    if (kind === 'gender') return GENDER_LABEL[Number(v)];
    return String(v);
  };

  const links = { customer: { id: c.id, name: customerName(c) } };

  return (
    <div>
      <div className="small">
        <Link to="/customers">לקוחות</Link> /
      </div>
      <PageHead title={customerName(c)}>
        <button className="secondary" onClick={() => setReminding(true)}>
          ⏰ תזכורת חדשה
        </button>
        <Link to={`/messages?customer=${c.id}`}>
          <button className="secondary">הודעות</button>
        </Link>
        <button className="secondary" onClick={() => setEditing(true)}>
          עדכון לקוח
        </button>
      </PageHead>
      <div className="card">
        <dl className="props">
          {CUSTOMER_FIELDS.map((f) => (
            <div key={f.key} style={{ display: 'contents' }}>
              <dt>{f.label}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{show(f.key, f.kind)}</dd>
            </div>
          ))}
          <dt>תאריך יצירה</dt>
          <dd>{fmtDateTime(c.created_at)}</dd>
          <dt>תאריך עדכון</dt>
          <dd>{fmtDateTime(c.updated_at)}</dd>
        </dl>
      </div>
      <CustomerEvents customer={c} />
      <CustomerLeads customerId={c.id} />
      <div className="section">
        <ReminderList key={remindersKey} heading={<h3>התזכורות שלי</h3>} links={links} />
      </div>
      <NewReminder links={reminding ? links : null} onClose={() => setReminding(false)} onSaved={() => setRemindersKey((k) => k + 1)} />
      {editing && (
        <Modal title="עדכון לקוח" onClose={() => setEditing(false)}>
          <CustomerForm
            customer={c}
            onSaved={(u) => {
              setC(u);
              setEditing(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
}
