import { useState } from 'react';
import { api } from '../api';
import { customerName, fmtPhone } from '../format';
import type { Customer } from '../types';
import { ErrorBox } from './ui';

// Finds a customer by last name or phone and hands it back. Used where a customer is chosen from the outside.
export default function CustomerPicker({ onPick, action = 'בחירה' }: { onPick: (c: Customer) => void; action?: string }) {
  const [field, setField] = useState<'last_name' | 'phone'>('last_name');
  const [value, setValue] = useState('');
  const [found, setFound] = useState<Customer[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function search() {
    if (!value.trim()) return;
    setError(null);
    try {
      setFound(await api.post<Customer[]>('/customers/search', { filters: [{ field, value }] }));
    } catch (e) {
      setFound(null);
      setError(e);
    }
  }

  return (
    <div className="picker">
      <div className="row">
        <select value={field} onChange={(e) => setField(e.target.value as 'last_name' | 'phone')} style={{ width: 'auto' }}>
          <option value="last_name">שם משפחה</option>
          <option value="phone">טלפון</option>
        </select>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault(); // don't submit the form around the picker
              search();
            }
          }}
          style={{ width: 180 }}
        />
        <button type="button" className="secondary" onClick={search}>
          חיפוש
        </button>
      </div>
      <ErrorBox error={error} />
      {found?.map((c) => (
        <div key={c.id} className="row">
          <span>
            {customerName(c)} {c.phone && <span dir="ltr">· {fmtPhone(c.phone)}</span>}
          </span>
          <button type="button" className="link" onClick={() => onPick(c)}>
            {action}
          </button>
        </div>
      ))}
      {found && !found.length && <div className="small muted">לא נמצא לקוח</div>}
    </div>
  );
}
