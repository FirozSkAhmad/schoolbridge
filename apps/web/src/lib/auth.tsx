import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Role } from '@schoolbridge/shared';
import { api, getTokens, setTokens } from './api';

export interface Me {
  user: { id: string; name: string; phone: string; roles: Role[]; hasPassword: boolean };
  school: { id: string; name: string; code: string; timezone: string; settings: any };
  scope: { all: boolean; floorIds: string[]; sectionIds: string[]; classSectionIds: string[]; periodSectionIds: string[]; floorSectionIds: string[] };
  sections: { id: string; grade: string; name: string; floorId: string | null }[];
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  login: (tokens: { accessToken: string; refreshToken: string }) => Promise<void>;
  logout: () => void;
  reload: () => Promise<void>;
  has: (...roles: Role[]) => boolean;
}

const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!getTokens()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      setMe(await api.get<Me>('/me'));
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const onLogout = () => {
      setTokens(null);
      setMe(null);
    };
    window.addEventListener('sb:logout', onLogout);
    return () => window.removeEventListener('sb:logout', onLogout);
  }, [reload]);

  const value: AuthState = {
    me,
    loading,
    reload,
    login: async (t) => {
      setTokens(t);
      setLoading(true);
      await reload();
    },
    logout: () => {
      setTokens(null);
      setMe(null);
    },
    has: (...roles) => Boolean(me?.user.roles.some((r) => roles.includes(r))),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
