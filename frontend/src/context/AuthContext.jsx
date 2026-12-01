import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';
import { hasStoredSession, http, setSessionLostHandler } from '../services/http.js';
import { endSession, mappers, startSession } from '../services/apiStore.js';
import { setTimeZone } from '../services/format.js';
import { can } from '../services/permissions.js';

const AuthContext = createContext(null);

function begin(me) {
  const u = mappers.me(me);
  if (me.hotel?.time_zone) setTimeZone(me.hotel.time_zone);
  startSession(u);
  return u;
}

/**
 * Session state backed by JWT (Django SimpleJWT).
 * status: 'restoring' (checking a stored refresh token after a page reload) | 'ready'.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(() => (hasStoredSession() ? 'restoring' : 'ready'));
  const [notice, setNotice] = useState('');

  // After a browser refresh: exchange the stored refresh token and load /me.
  useEffect(() => {
    if (status !== 'restoring') return;
    let live = true;
    http
      .get('me/')
      .then((me) => live && setUser(begin(me)))
      .catch((e) => live && e.status === 0 && setNotice(e.detail))
      .finally(() => live && setStatus('ready'));
    return () => {
      live = false;
    };
  }, [status]);

  useEffect(() => {
    setSessionLostHandler(() => {
      endSession();
      setUser((u) => {
        if (u) setNotice('Your session has expired. Please sign in again.');
        return null;
      });
    });
  }, []);

  const login = useCallback(async (username, password, remember) => {
    const me = await api.login(username, password, remember);
    const u = begin(me);
    setNotice('');
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    endSession();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, status, notice, clearNotice: () => setNotice(''), login, logout, can: (p) => can(user, p) }),
    [user, status, notice, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
