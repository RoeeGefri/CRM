import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox } from '../components/ui';
import type { User } from '../types';

declare global {
  interface Window {
    google?: any;
  }
}

export default function Login() {
  const { setUser } = useAuth();
  const [cfg, setCfg] = useState<{ googleClientId: string | null; devLogin: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [email, setEmail] = useState('');
  const btn = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<{ googleClientId: string | null; devLogin: boolean }>('/auth/config').then(setCfg, setError);
  }, []);

  // Google Identity Services button.
  useEffect(() => {
    if (!cfg?.googleClientId) return;
    const init = () => {
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: async (r: { credential: string }) => {
          try {
            setUser(await api.post<User>('/auth/google', { credential: r.credential }));
          } catch (e) {
            setError(e);
          }
        },
      });
      window.google.accounts.id.renderButton(btn.current, { theme: 'outline', size: 'large', locale: 'he' });
    };
    if (window.google?.accounts) return init();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = init;
    document.head.appendChild(s);
  }, [cfg?.googleClientId, setUser]);

  async function devLogin(e: React.FormEvent) {
    e.preventDefault();
    try {
      setUser(await api.post<User>('/auth/dev-login', { email }));
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="login">
      <div className="card login-card">
        <h1>CRM</h1>
        <p className="muted">כניסה עם חשבון גוגל. אין הרשמה: מנהל מוסיף משתמשים.</p>
        {cfg?.googleClientId ? (
          <div ref={btn} className="google-btn" />
        ) : (
          cfg && <p className="muted small">כניסה עם גוגל לא מוגדרת (חסר GOOGLE_CLIENT_ID).</p>
        )}
        {cfg?.devLogin && (
          <form onSubmit={devLogin} className="dev-login">
            <div className="small muted">כניסת פיתוח (localhost בלבד)</div>
            <input
              type="email"
              placeholder="מייל של משתמש קיים"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              dir="ltr"
            />
            <button type="submit">כניסה</button>
          </form>
        )}
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
