import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import CustomerForm from '../components/CustomerForm';
import { ErrorBox, Modal, PageHead } from '../components/ui';
import { customerName, fmtDate, fmtDateTime, fmtPhone } from '../format';
import { CUSTOMER_FIELDS, GENDER_LABEL, type Customer } from '../types';

// Extra sections (events, messages) are added by later stages.
export const CUSTOMER_SECTIONS: React.ComponentType<{ customer: Customer }>[] = [];

export default function CustomerPage() {
  const { id } = useParams();
  const [c, setC] = useState<Customer | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);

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

  return (
    <div>
      <div className="small">
        <Link to="/customers">לקוחות</Link> /
      </div>
      <PageHead title={customerName(c)}>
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
      {CUSTOMER_SECTIONS.map((S, i) => (
        <S key={i} customer={c} />
      ))}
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
