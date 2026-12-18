export interface User {
  id: number;
  full_name: string;
  email: string;
  role: number; // 1 admin, 2 user
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export const ROLE_LABEL: Record<number, string> = { 1: 'מנהל', 2: 'משתמש' };
