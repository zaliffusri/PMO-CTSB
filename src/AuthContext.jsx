import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AUTH_UNAUTHORIZED_EVENT, api, setAuthToken } from './api';

const AuthContext = createContext(null);

function pickRealtimeAuth(res) {
  if (!res?.supabase_realtime_token) return null;
  return {
    supabase_realtime_token: res.supabase_realtime_token,
    supabase_realtime_expires_at: res.supabase_realtime_expires_at,
    supabase_realtime_expires_in: res.supabase_realtime_expires_in,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [realtimeAuth, setRealtimeAuth] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ssoToken = params.get('sso_token');
    if (ssoToken) {
      setAuthToken(ssoToken);
      params.delete('sso_token');
      const next = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', next);
    }

    const token = localStorage.getItem('auth_token');
    if (!token) {
      setChecking(false);
      return;
    }

    api.auth.me()
      .then((res) => {
        setUser(res.user);
        setRealtimeAuth(pickRealtimeAuth(res));
      })
      .catch(() => {
        console.warn('[PMO Auth] session check failed (cleared token)');
        setAuthToken('');
        setUser(null);
        setRealtimeAuth(null);
      })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      setAuthToken('');
      setUser(null);
      setRealtimeAuth(null);
    };
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  const value = useMemo(() => ({
    user,
    realtimeAuth,
    checking,
    isAuthenticated: !!user,
    updateUser(partial) {
      setUser((prev) => (prev ? { ...prev, ...partial } : prev));
    },
    async login(email, password) {
      const res = await api.auth.login({ email, password });
      setAuthToken(res.token);
      setUser(res.user);
      setRealtimeAuth(pickRealtimeAuth(res));
      return res.user;
    },
    async registerAdmin(name, email, password) {
      const res = await api.auth.registerAdmin({ name, email, password });
      setAuthToken(res.token);
      setUser(res.user);
      setRealtimeAuth(pickRealtimeAuth(res));
      return res.user;
    },
    async logout() {
      try {
        await api.auth.logout();
      } catch (e) {
        console.warn('[PMO Auth] logout request failed (local session cleared anyway)', e?.message || e);
      }
      setAuthToken('');
      setUser(null);
      setRealtimeAuth(null);
    },
  }), [user, realtimeAuth, checking]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
