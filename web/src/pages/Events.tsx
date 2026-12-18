import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import Filters, { type Filter, type FilterDef } from '../components/Filters';
import { ErrorBox, PageHead } from '../components/ui';
import { fmtDate } from '../format';
import type { EventRow, Flow, FlowFull, UserOption } from '../types';

// חיפוש אירועים: filters (field + value), all must match.
export default function Events() {
  const nav = useNavigate();
  const [rows, setRows] = useState<EventRow[]>([]);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [flows, setFlows] = useState<FlowFull[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [error, setError] = useState<unknown>(null);

  const search = (f = filters) => {
    setError(null);
    api.post<EventRow[]>('/events/search', { filters: f.filter((x) => x.value !== '') }).then(setRows, setError);
  };

  useEffect(() => {
    search();
    api
      .get<Flow[]>('/flows')
      .then((fs) => Promise.all(fs.map((f) => api.get<FlowFull>(`/flows/${f.id}`))))
      .then(setFlows, setError);
    api.get<UserOption[]>('/users/options').then(setUsers, () => {});
  }, []);

  const defs: FilterDef[] = [
    { key: 'flow_id', label: 'סדרה', kind: 'select', options: flows.map((f) => ({ value: String(f.id), label: f.name })) },
    {
      key: 'current_state_id',
      label: 'מצב נוכחי',
      kind: 'select',
      options: flows.flatMap((f) => f.states.map((s) => ({ value: String(s.id), label: `${f.name} · ${s.name}` }))),
    },
    { key: 'owner_user_id', label: 'אחראי', kind: 'select', options: users.map((u) => ({ value: String(u.id), label: u.full_name })) },
    { key: 'opened_date', label: 'תאריך פתיחה', kind: 'date' },
  ];

  return (
    <div>
      <PageHead title="אירועים" />
      <div className="card" style={{ marginBottom: 16 }}>
        <Filters defs={defs} filters={filters} onChange={setFilters} />
        <button onClick={() => search()}>חיפוש</button>
      </div>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>לקוח</th>
            <th>סדרה</th>
            <th>מצב נוכחי</th>
            <th>אחראי</th>
            <th>תאריך פתיחה</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} className="clickable" onClick={() => nav(`/events/${e.id}`)}>
              <td>{e.customer_name}</td>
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
              <td colSpan={5} className="muted">
                אין אירועים
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
