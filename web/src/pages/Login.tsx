import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox } from '../components/ui';
import type { User } from '../types';
import type { SupabaseClient } from '@supabase/supabase-js';

declare global {
  interface Window {
    google?: any;
  }
}

interface Cfg {
  googleClientId: string | null;
  supabase: { url: string; anonKey: string } | null;
  devLogin: boolean;
}

export default function Login() {
  const { setUser } = useAuth();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [email, setEmail] = useState('');
  const btn = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<Cfg>('/auth/config').then(setCfg, setError);
  }, []);

  // Digital Frame: Google login through the business system's Supabase Auth. After the redirect back,
  // the Supabase session's access token is handed to our server, which checks that it is a partner.
  useEffect(() => {
    if (!cfg?.supabase) return;
    let gone = false;
    import('@supabase/supabase-js').then(async ({ createClient }) => {
      const client = createClient(cfg.supabase!.url, cfg.supabase!.anonKey, {
        auth: { flowType: 'pkce', detectSessionInUrl: true, storageKey: 'crm-supabase-auth' },
      });
      if (gone) return;
      setSb(client);
      const { data } = await client.auth.getSession();
      if (!data.session) return;
      try {
        const u = await api.post<User>('/auth/supabase', { access_token: data.session.access_token });
        await client.auth.signOut({ scope: 'local' }); // our own cookie keeps the login from here
        window.history.replaceState(null, '', window.location.pathname);
        setUser(u);
      } catch (e) {
        await client.auth.signOut({ scope: 'local' });
        setError(e);
      }
    }, setError);
    return () => {
      gone = true;
    };
  }, [cfg?.supabase, setUser]);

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
        {cfg?.supabase ? (
          <>
            <p className="muted">כניסה עם חשבון הגוגל של מערכת הניהול. נכנסים רק שותפים פעילים.</p>
            <button
              disabled={!sb}
              onClick={() =>
                sb!.auth
                  .signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + window.location.pathname } })
                  .then(({ error: e }) => e && setError(e))
              }
            >
              התחברות עם Google
            </button>
          </>
        ) : (
          <p className="muted">כניסה עם חשבון גוגל. אין הרשמה: מנהל מוסיף משתמשים.</p>
        )}
        {cfg?.supabase ? null : cfg?.googleClientId ? (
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
