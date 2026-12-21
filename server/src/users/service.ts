import { query, one, type Db, pool } from '../db.js';
import { config } from '../config.js';
import { AppError, badRequest, notFound } from '../errors.js';

export const ROLE_ADMIN = 1;
export const ROLE_USER = 2;

export interface User {
  id: number;
  full_name: string;
  email: string;
  google_sub: string | null;
  role: number;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  partner_id?: string | null;
}

// AUTH_PROVIDER=supabase: users are the partners of the business system and are managed there.
const managedOutside = () => new AppError(409, 'users_managed_outside', 'המשתמשים מנוהלים במערכת הניהול (השותפים)');

const noLogin = () => new AppError(401, 'login_not_allowed', 'אין הרשאת כניסה');

const normEmail = (email: string) => email.trim().toLowerCase();

export async function getUser(id: number, db: Db = pool): Promise<User | undefined> {
  return one<User>('SELECT * FROM crm_user WHERE id = $1', [id], db);
}

// כניסה עם גוגל: find by google_sub, else by email. Store google_sub on first login, update last login.
export async function googleLogin(email: string, googleSub: string): Promise<User> {
  let user = await one<User>('SELECT * FROM crm_user WHERE google_sub = $1', [googleSub]);
  if (!user) {
    user = await one<User>('SELECT * FROM crm_user WHERE email = $1', [normEmail(email)]);
    // The email belongs to a user already linked to a different Google account.
    if (user && user.google_sub && user.google_sub !== googleSub) throw noLogin();
  }
  if (!user || !user.is_active) throw noLogin();
  return (await one<User>(
    'UPDATE crm_user SET google_sub = COALESCE(google_sub, $2), last_login_at = now() WHERE id = $1 RETURNING *',
    [user.id, googleSub],
  ))!;
}

// Dev login (localhost only, approved by roee): same checks as Google login, by email only.
export async function devLogin(email: string): Promise<User> {
  if (config.authProvider === 'supabase') {
    const { syncPartners } = await import('./partners.js');
    await syncPartners();
  }
  const user = await one<User>('SELECT * FROM crm_user WHERE email = $1', [normEmail(email)]);
  if (!user || !user.is_active) throw noLogin();
  return (await one<User>('UPDATE crm_user SET last_login_at = now() WHERE id = $1 RETURNING *', [user.id]))!;
}

function checkRole(role: unknown): number {
  if (role !== ROLE_ADMIN && role !== ROLE_USER) throw badRequest('invalid_role', 'תפקיד לא תקין');
  return role;
}

function checkEmail(email: unknown): string {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw badRequest('invalid_email', 'מייל לא תקין');
  }
  return normEmail(email);
}

function checkName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('invalid_name', 'חסר שם מלא');
  return name.trim();
}

async function insertUser(fullName: unknown, email: unknown, role: number): Promise<User> {
  const e = checkEmail(email);
  if (await one('SELECT 1 FROM crm_user WHERE email = $1', [e])) {
    throw new AppError(409, 'email_exists', 'מייל כבר קיים');
  }
  return (await one<User>(
    'INSERT INTO crm_user (full_name, email, role) VALUES ($1, $2, $3) RETURNING *',
    [checkName(fullName), e, role],
  ))!;
}

// הוספת משתמש (admin only; the route checks the role).
export async function addUser(input: { full_name: unknown; email: unknown; role: unknown }): Promise<User> {
  if (config.authProvider === 'supabase') throw managedOutside();
  return insertUser(input.full_name, input.email, checkRole(input.role));
}

// עדכון משתמש: name, role, active. An admin cannot deactivate or demote themselves.
export async function updateUser(
  actor: User,
  id: number,
  changes: { full_name?: unknown; role?: unknown; is_active?: unknown },
): Promise<User> {
  if (config.authProvider === 'supabase') throw managedOutside();
  const user = await getUser(id);
  if (!user) throw notFound('משתמש');
  const fullName = changes.full_name === undefined ? user.full_name : checkName(changes.full_name);
  const role = changes.role === undefined ? user.role : checkRole(changes.role);
  let isActive = user.is_active;
  if (changes.is_active !== undefined) {
    if (typeof changes.is_active !== 'boolean') throw badRequest('invalid_active', 'ערך פעיל לא תקין');
    isActive = changes.is_active;
  }
  if (actor.id === id && (!isActive || role !== ROLE_ADMIN)) {
    throw badRequest('cannot_change_self', 'מנהל לא יכול להשבית את עצמו או להוריד את עצמו מניהול');
  }
  return (await one<User>(
    'UPDATE crm_user SET full_name = $2, role = $3, is_active = $4 WHERE id = $1 RETURNING *',
    [id, fullName, role, isActive],
  ))!;
}

// רשימת משתמשים
export async function listUsers(): Promise<User[]> {
  return query<User>('SELECT * FROM crm_user ORDER BY full_name, id');
}

// יצירת המנהל הראשון: install only (command line), not available from the screens.
export async function createFirstAdmin(fullName: string, email: string): Promise<User> {
  if (await one('SELECT 1 FROM crm_user WHERE role = $1', [ROLE_ADMIN])) {
    throw new AppError(409, 'admin_exists', 'כבר קיים מנהל במערכת');
  }
  return insertUser(fullName, email, ROLE_ADMIN);
}

export async function activeUserOptions(): Promise<{ id: number; full_name: string }[]> {
  if (config.authProvider === 'supabase') {
    const { syncPartners } = await import('./partners.js');
    await syncPartners(60_000);
  }
  return query('SELECT id, full_name FROM crm_user WHERE is_active ORDER BY full_name, id');
}
