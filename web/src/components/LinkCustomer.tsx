import { useState } from 'react';
import CustomerPicker from './CustomerPicker';

// Links something without a customer (a conversation, a lead) to an existing customer or a new one.
export default function LinkCustomer({
  onLink,
  name = '',
}: {
  onLink: (body: { customer_id: number } | { customer: { first_name: string; last_name: string } }) => void;
  name?: string; // the name we know, to fill in for a new customer
}) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [first, setFirst] = useState(name.trim().split(/\s+/)[0] ?? '');
  const [last, setLast] = useState(name.trim().split(/\s+/).slice(1).join(' '));
  return (
    <div className="picker">
      <div className="row">
        <b>שיוך ללקוח</b>
        <label className="check">
          <input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} /> לקוח קיים
        </label>
        <label className="check">
          <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> לקוח חדש
        </label>
      </div>
      {mode === 'existing' ? (
        <CustomerPicker action="שיוך" onPick={(c) => onLink({ customer_id: c.id })} />
      ) : (
        <div className="row">
          <input value={first} onChange={(e) => setFirst(e.target.value)} placeholder="שם" style={{ width: 140 }} />
          <input value={last} onChange={(e) => setLast(e.target.value)} placeholder="שם משפחה" style={{ width: 140 }} />
          <button onClick={() => onLink({ customer: { first_name: first, last_name: last } })}>יצירה ושיוך</button>
        </div>
      )}
    </div>
  );
}
