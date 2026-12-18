import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import CustomerForm from '../components/CustomerForm';
import Filters, { type Filter, type FilterDef } from '../components/Filters';
import { ErrorBox, Modal, PageHead } from '../components/ui';
import { fmtDate, fmtPhone } from '../format';
import { CUSTOMER_FIELDS, type Customer } from '../types';

const DEFS: FilterDef[] = CUSTOMER_FIELDS.filter((f) => f.kind !== 'notes').map((f) => ({
  key: f.key,
  label: f.label,
  kind: f.kind === 'date' ? 'date' : f.kind === 'gender' ? 'select' : 'text',
  options:
    f.kind === 'gender'
      ? [
          { value: '1', label: 'זכר' },
          { value: '2', label: 'נקבה' },
        ]
      : undefined,
}));

export default function Customers() {
  const nav = useNavigate();
  const [filters, setFilters] = useState<Filter[]>([]);
  const [rows, setRows] = useState<Customer[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [adding, setAdding] = useState(false);

  const search = () => {
    setError(null);
    api
      .post<Customer[]>('/customers/search', { filters: filters.filter((f) => f.value !== '') })
      .then(setRows, setError);
  };
  useEffect(search, []);

  return (
    <div>
      <PageHead title="לקוחות">
        <button onClick={() => setAdding(true)}>הקמת לקוח</button>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <Filters defs={DEFS} filters={filters} onChange={setFilters} />
        <button onClick={search}>חיפוש</button>
      </div>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>שם</th>
            <th>ת״ז</th>
            <th>טלפון</th>
            <th>מייל</th>
            <th>עיר</th>
            <th>תאריך יצירה</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="clickable" onClick={() => nav(`/customers/${c.id}`)}>
              <td>
                {c.first_name} {c.last_name}
              </td>
              <td>{c.id_number}</td>
              <td dir="ltr" style={{ textAlign: 'right' }}>
                {fmtPhone(c.phone)}
              </td>
              <td>{c.email}</td>
              <td>{c.city}</td>
              <td>{fmtDate(c.created_at)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={6} className="muted">
                אין לקוחות
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {adding && (
        <Modal title="הקמת לקוח" onClose={() => setAdding(false)}>
          <CustomerForm onSaved={(c) => nav(`/customers/${c.id}`)} />
        </Modal>
      )}
    </div>
  );
}
