import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { get, post } from './api';

export interface Me {
  id: number;
  name: string;
  username: string;
  role: string;
  roleName: string;
  isOwner: boolean;
  discountLimitPercent: number;
  mustChangePassword: boolean;
  permissions: string[];
  seenTips?: string[];
}
export type Settings = Record<string, string>;

interface Ctx {
  user: Me | null;
  settings: Settings;
  loading: boolean;
  can: (...perms: string[]) => boolean;
  refresh: () => Promise<void>;
  setUser: (u: Me | null) => void;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const r = await get('/auth/me');
      setUser(r.user);
      setSettings(r.settings);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const onExpired = () => setUser(null);
    const onMust = () => setUser((u) => (u ? { ...u, mustChangePassword: true } : u));
    window.addEventListener('auth:expired', onExpired);
    window.addEventListener('auth:must-change', onMust);
    return () => {
      window.removeEventListener('auth:expired', onExpired);
      window.removeEventListener('auth:must-change', onMust);
    };
  }, [refresh]);

  const can = useCallback((...perms: string[]) => !!user && perms.some((p) => user.permissions.includes(p)), [user]);
  const logout = async () => {
    await post('/auth/logout').catch(() => undefined);
    setUser(null);
  };

  return <AuthCtx.Provider value={{ user, settings, loading, can, refresh, setUser, logout }}>{children}</AuthCtx.Provider>;
}
