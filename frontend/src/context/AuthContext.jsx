import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, subscribe, getState, setSessionUser } from '../services/api.js';
import { can } from '../services/permissions.js';

const AuthContext = createContext(null);
const SESSION_KEY = 'omnihotel.session';

function readSession() {
  try {
    return sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [userId, setUserId] = useState(readSession);
  const [user, setUser] = useState(() => {
    const id = readSession();
    const u = id ? getState().users.find((x) => x.id === id && x.active) || null : null;
    setSessionUser(u?.id);
    return u;
  });

  // Keep the user object fresh (e.g. role change / profile rename) and drop deactivated sessions.
  useEffect(() => {
    return subscribe((s) => {
      if (!userId) return;
      const u = s.users.find((x) => x.id === userId);
      setUser(u && u.active ? { ...u } : null);
    });
  }, [userId]);

  const login = useCallback(async (username, password, remember) => {
    const u = await api.login(username, password);
    try {
      (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, u.id);
    } catch {
      /* storage unavailable */
    }
    setSessionUser(u.id);
    setUserId(u.id);
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(() => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
    setSessionUser(null);
    setUserId(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, login, logout, can: (p) => can(user, p) }), [user, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
