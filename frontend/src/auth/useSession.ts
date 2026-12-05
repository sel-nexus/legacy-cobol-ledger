/** Own tab-local session lifecycle with server validation and fail-closed routing. */
import { createContext, createElement, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, SESSION_KEY, SESSION_EXPIRED_EVENT } from '../api';
import type { LoginResponse, User } from '../types';
import { me, logout } from './authApi';

/** Expose identity only after the server has validated a session. */
interface SessionState {
  user: User | null;
  loading: boolean;
  error: string;
  accept: (session: LoginResponse) => void;
  signOut: () => Promise<void>;
  retry: () => void;
}
const SessionContext = createContext<SessionState | null>(null);

/** Validate saved sessions and propagate revocation or expiry to every route. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(sessionStorage.getItem(SESSION_KEY)));
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const token = sessionStorage.getItem(SESSION_KEY);
    if (!token) { setLoading(false); return; }
    setLoading(true);
    setError('');
    me().then(identity => {
      if (active && token === sessionStorage.getItem(SESSION_KEY)) setUser(identity);
    }).catch(failure => {
      if (!active || token !== sessionStorage.getItem(SESSION_KEY)) return;
      setUser(null);
      if (!(failure instanceof ApiError && failure.status === 401)) {
        setError(failure instanceof Error ? failure.message : 'Unable to verify your session. Try again.');
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    /** Clear rendered identity when the shared transport denies a session. */
    function expired() { setUser(null); setError(''); setLoading(false); setExpiresAt(null); }
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  }, []);

  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(() => {
      sessionStorage.removeItem(SESSION_KEY);
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }, Math.max(0, Date.parse(expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  /** Store only the opaque token from the successful backend response. */
  function accept(session: LoginResponse) {
    sessionStorage.setItem(SESSION_KEY, session.token);
    setUser(session.user);
    setExpiresAt(session.expiresAt);
    setLoading(false);
    setError('');
  }
  /** Keep the session recoverable when server-side revocation cannot be confirmed. */
  async function signOut() {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      await logout();
      sessionStorage.removeItem(SESSION_KEY);
      setUser(null);
      setExpiresAt(null);
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) {
        setError(failure instanceof Error ? failure.message : 'Unable to sign out. Try again.');
      }
    } finally { setLoading(false); }
  }
  /** Retry server validation without trusting the saved token locally. */
  function retry() { setRevision(value => value + 1); }
  return createElement(SessionContext.Provider, { value: { user, loading, error, accept, signOut, retry } }, children);
}

/** Require a shared provider so identity never drifts between pages. */
export function useSession(): SessionState {
  const session = useContext(SessionContext);
  if (!session) throw new Error('SessionProvider is required.');
  return session;
}
