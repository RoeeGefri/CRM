import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler } from './api';
import type { User } from './types';

interface AuthState {
  user: User | null | undefined; // undefined = still loading
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
  isAdmin: boolean;
}

const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    api.get<User>('/auth/me').then(setUser, () => setUser(null));
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {});
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, setUser, logout, isAdmin: user?.role === 1 }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
