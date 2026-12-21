import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { AppError, forbidden } from '../errors.js';
import { getUser, ROLE_ADMIN, type User } from '../users/service.js';
import { syncPartners } from '../users/partners.js';

// The login is a signed cookie holding the user id. No session table: the spec has none.
const COOKIE = 'crm_session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export function startSession(res: Response, user: User): void {
  const token = jwt.sign({ uid: user.id }, config.sessionSecret, { expiresIn: '30d' });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: MAX_AGE_MS,
  });
}

// יציאה
export function endSession(res: Response): void {
  res.clearCookie(COOKIE);
}

// המשתמש המחובר: runs on every request; a deactivated user is kicked out immediately.
export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[COOKIE];
  let uid: number | undefined;
  try {
    uid = token ? (jwt.verify(token, config.sessionSecret) as { uid: number }).uid : undefined;
  } catch {
    uid = undefined;
  }
  // Digital Frame: a partner deactivated in the business system is kicked out within a minute.
  if (uid && config.authProvider === 'supabase') await syncPartners(60_000);
  const user = uid ? await getUser(uid) : undefined;
  if (!user || !user.is_active) {
    endSession(res);
    throw new AppError(401, 'not_logged_in', 'לא מחובר');
  }
  req.user = user;
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (req.user?.role !== ROLE_ADMIN) throw forbidden();
  next();
}
