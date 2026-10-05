import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Permission, Reach } from '@schoolbridge/shared';
import { api, getTokens, setTokens } from './api';

export interface Grant {
  reach: Reach;
  all: boolean;
  sectionIds: string[];
  floorIds: string[];
}

export interface Me {
  user: { id: string; name: string; phone: string; roleId: string | null; hasPassword: boolean; mustChangePassword: boolean };
  role: { id: string; name: string; key: string | null };
  access: Partial<Record<Permission, Grant>>;
  school: { id: string; name: string; code: string; timezone: string; settings: any };
  scope: { all: boolean; floorIds: string[]; ownSectionIds: string[]; teachingSectionIds: string[]; sectionIds: string[] };
  floors: { id: string; name: string }[];
  sections: { id: string; grade: string; name: string; floorId: string | null }[];
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  login: (tokens: { accessToken: string; refreshToken: string }) => Promise<void>;
  logout: () => void;
  reload: () => Promise<void>;
  /** Holds this power anywhere. */
  can: (...permissions: Permission[]) => boolean;
  /** The power reaches this class. */
  canIn: (permission: Permission, sectionId: string) => boolean;
  /** The classes a power reaches. */
  sectionsFor: (permission: Permission) => Me['sections'];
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

  const canIn = (permission: Permission, sectionId: string) => {
    const g = me?.access[permission];
    return Boolean(g && (g.all || g.sectionIds.includes(sectionId)));
  };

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
    can: (...permissions) => permissions.some((p) => Boolean(me?.access[p])),
    canIn,
    sectionsFor: (permission) => (me ? me.sections.filter((s) => canIn(permission, s.id)) : []),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
