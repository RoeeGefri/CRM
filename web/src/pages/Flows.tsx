import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, Field, Modal, PageHead } from '../components/ui';
import type { Flow } from '../types';

export default function Flows() {
  const nav = useNavigate();
  const [flows, setFlows] = useState<Flow[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '' });
  const [formError, setFormError] = useState<unknown>(null);

  useEffect(() => {
    api.get<Flow[]>('/flows').then(setFlows, setError);
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const f = await api.post<Flow>('/flows', draft);
      nav(`/flows/${f.id}`);
    } catch (err) {
      setFormError(err);
    }
  }

  return (
    <div>
      <PageHead title="סדרות">
        <button onClick={() => setAdding(true)}>הקמת סדרה</button>
      </PageHead>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>שם</th>
            <th>תיאור</th>
            <th>מצב</th>
          </tr>
        </thead>
        <tbody>
          {flows.map((f) => (
            <tr key={f.id} className="clickable" onClick={() => nav(`/flows/${f.id}`)}>
              <td>{f.name}</td>
              <td>{f.description}</td>
              <td>{f.is_active ? <span className="badge green">פעילה</span> : <span className="badge gray">לא פעילה</span>}</td>
            </tr>
          ))}
          {!flows.length && (
            <tr>
              <td colSpan={3} className="muted">
                אין סדרות
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {adding && (
        <Modal title="הקמת סדרה" onClose={() => setAdding(false)}>
          <form className="form" onSubmit={create}>
            <Field label="שם">
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required />
            </Field>
            <Field label="תיאור">
              <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <div className="small muted">הסדרה נוצרת לא פעילה, עד שמגדירים לה מצבים ומעברים.</div>
            <ErrorBox error={formError} />
            <div className="form-actions">
              <button type="submit">יצירה</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
