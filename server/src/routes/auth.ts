import { Router, type Request } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';
import { AppError, badRequest } from '../errors.js';
import { devLogin, googleLogin } from '../users/service.js';
import { supabaseLogin } from '../users/partners.js';
import { endSession, requireUser, startSession } from '../auth/session.js';

export const authRouter = Router();
const google = new OAuth2Client();

// Dev login is for localhost only. A tunnel (ngrok, cloudflared) or the Vite proxy also connects from
// 127.0.0.1, so the request must also name localhost as its host and carry no forwarding headers.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'x-real-ip'];
export function isLocalRequest(req: Request): boolean {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return false;
  if (!LOCAL_HOST.test(req.headers.host ?? '')) return false;
  return !FORWARDED.some((h) => req.headers[h] !== undefined);
}
export const devLoginAllowed = (req: Request) => config.devLogin && isLocalRequest(req);

// What the login screen needs to know.
authRouter.get('/config', (req, res) => {
  const supabase = config.authProvider === 'supabase';
  res.json({
    googleClientId: supabase ? null : config.googleClientId || null,
    supabase: supabase ? { url: config.supabaseUrl, anonKey: config.supabaseAnonKey } : null,
    devLogin: devLoginAllowed(req),
  });
});

// כניסה דרך Supabase (Digital Frame): the access token from the business system's Google login.
authRouter.post('/supabase', async (req, res) => {
  if (config.authProvider !== 'supabase') throw new AppError(404, 'not_found', 'לא נמצא');
  const token = req.body?.access_token;
  if (typeof token !== 'string' || !token) throw badRequest('missing_token', 'חסר אסימון כניסה');
  const user = await supabaseLogin(token);
  startSession(res, user);
  res.json(user);
});

// כניסה עם גוגל: the browser sends the Google ID token; we verify it and take email + sub.
authRouter.post('/google', async (req, res) => {
  if (!config.googleClientId || config.authProvider === 'supabase') throw new AppError(500, 'google_not_configured', 'כניסה עם גוגל לא מוגדרת');
  const credential = req.body?.credential;
  if (typeof credential !== 'string') throw badRequest('missing_credential', 'חסר אסימון גוגל');
  let payload;
  try {
    const ticket = await google.verifyIdToken({ idToken: credential, audience: config.googleClientId });
    payload = ticket.getPayload();
  } catch {
    throw new AppError(401, 'login_not_allowed', 'אין הרשאת כניסה');
  }
  if (!payload?.email || !payload.sub || payload.email_verified === false) {
    throw new AppError(401, 'login_not_allowed', 'אין הרשאת כניסה');
  }
  const user = await googleLogin(payload.email, payload.sub);
  startSession(res, user);
  res.json(user);
});

// Dev login: only when DEV_LOGIN=true and not in production.
authRouter.post('/dev-login', async (req, res) => {
  if (!devLoginAllowed(req)) throw new AppError(404, 'not_found', 'לא נמצא');
  const user = await devLogin(String(req.body?.email ?? ''));
  startSession(res, user);
  res.json(user);
});

authRouter.post('/logout', (_req, res) => {
  endSession(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireUser, (req, res) => {
  res.json(req.user);
});
