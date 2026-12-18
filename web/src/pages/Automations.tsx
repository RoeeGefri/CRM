import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, Field, Modal, PageHead } from '../components/ui';
import { fmtDateTime } from '../format';
import { TRIGGERS } from '../automationMeta';

interface Row {
  id: number;
  name: string;
  is_active: boolean;
  trigger_type: number;
  flow_name: string | null;
  state_name: string | null;
  field_name: string | null;
  last_run_at: string | null;
}

export default function Automations() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [depth, setDepth] = useState<number | ''>('');
  const [depthMsg, setDepthMsg] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    api.get<Row[]>('/automations').then(setRows, setError);
    api.get<{ max_automation_depth: number }>('/automations/settings').then((s) => setDepth(s.max_automation_depth), setError);
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const a = await api.post<{ id: number }>('/automations', { name, trigger_type: 3, actions: [] });
      nav(`/automations/${a.id}`);
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div>
      <PageHead title="אוטומציות">
        <button onClick={() => setAdding(true)}>אוטומציה חדשה</button>
      </PageHead>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>שם</th>
            <th>טריגר</th>
            <th>מצב</th>
            <th>ריצה אחרונה</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="clickable" onClick={() => nav(`/automations/${r.id}`)}>
              <td>{r.name}</td>
              <td>
                {TRIGGERS[r.trigger_type]}
                {r.flow_name ? ` · ${r.flow_name}` : ''}
                {r.state_name ? ` · ${r.state_name}` : ''}
                {r.field_name ? ` · ${r.field_name}` : ''}
              </td>
              <td>{r.is_active ? <span className="badge green">פעילה</span> : <span className="badge gray">לא פעילה</span>}</td>
              <td>{fmtDateTime(r.last_run_at)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="muted">
                אין אוטומציות
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="card section" style={{ maxWidth: 520 }}>
        <h3>הגדרות</h3>
        <div className="row">
          <span>עומק מקסימלי לשרשרת אוטומציות</span>
          <input type="number" min={0} max={50} value={depth} onChange={(e) => setDepth(e.target.value === '' ? '' : Number(e.target.value))} style={{ width: 80 }} />
          <button
            className="secondary"
            onClick={async () => {
              try {
                await api.put('/automations/settings', { max_automation_depth: depth });
                setDepthMsg('נשמר');
              } catch (e) {
                setError(e);
              }
            }}
          >
            שמירה
          </button>
          <span className="small muted">{depthMsg}</span>
        </div>
        <p className="small muted">אוטומציה שמפעילה אוטומציה אחרת יוצרת שרשרת. ריצה עמוקה יותר נכשלת עם שגיאה.</p>
      </div>

      {adding && (
        <Modal title="אוטומציה חדשה" onClose={() => setAdding(false)}>
          <form className="form" onSubmit={create}>
            <Field label="שם">
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <div className="small muted">האוטומציה נוצרת לא פעילה. את הטריגר והפעולות מגדירים בגרף.</div>
            <div className="form-actions">
              <button type="submit">יצירה</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
