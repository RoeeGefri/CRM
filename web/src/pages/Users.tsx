import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Field, Modal, PageHead } from '../components/ui';
import { fmtDateTime } from '../format';
import { ROLE_LABEL, type User } from '../types';

type Draft = { id?: number; full_name: string; email: string; role: number; is_active: boolean };

export default function Users() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<unknown>(null);

  const load = () => api.get<User[]>('/users').then(setUsers, setError);
  useEffect(() => {
    load();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    try {
      if (edit.id) {
        await api.patch(`/users/${edit.id}`, { full_name: edit.full_name, role: edit.role, is_active: edit.is_active });
      } else {
        await api.post('/users', { full_name: edit.full_name, email: edit.email, role: edit.role });
      }
      setEdit(null);
      load();
    } catch (err) {
      setFormError(err);
    }
  }

  const open = (d: Draft) => {
    setFormError(null);
    setEdit(d);
  };

  return (
    <div>
      <PageHead title="משתמשים">
        <button onClick={() => open({ full_name: '', email: '', role: 2, is_active: true })}>הוספת משתמש</button>
      </PageHead>
      <ErrorBox error={error} />
      <table className="table">
        <thead>
          <tr>
            <th>שם</th>
            <th>מייל</th>
            <th>תפקיד</th>
            <th>פעיל</th>
            <th>כניסה אחרונה</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={u.is_active ? '' : 'inactive'}>
              <td>{u.full_name}</td>
              <td dir="ltr">{u.email}</td>
              <td>{ROLE_LABEL[u.role]}</td>
              <td>{u.is_active ? 'כן' : 'לא'}</td>
              <td>{fmtDateTime(u.last_login_at)}</td>
              <td>
                <button className="link" onClick={() => open({ ...u })}>
                  עריכה
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Modal title={edit.id ? 'עדכון משתמש' : 'הוספת משתמש'} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="form">
            <Field label="שם מלא">
              <input value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} required />
            </Field>
            <Field label="מייל (חשבון גוגל)">
              <input
                type="email"
                dir="ltr"
                value={edit.email}
                disabled={!!edit.id}
                onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                required
              />
            </Field>
            <Field label="תפקיד">
              <select
                value={edit.role}
                disabled={edit.id === me?.id}
                onChange={(e) => setEdit({ ...edit, role: Number(e.target.value) })}
              >
                <option value={1}>מנהל</option>
                <option value={2}>משתמש</option>
              </select>
            </Field>
            {edit.id && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={edit.is_active}
                  disabled={edit.id === me?.id}
                  onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })}
                />
                פעיל
              </label>
            )}
            <ErrorBox error={formError} />
            <div className="form-actions">
              <button type="submit">שמירה</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
