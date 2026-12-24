import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, onSessionEnded } from '../lib/apiClient';
import { authService } from '../services/authService';
import type { CurrentUser } from '../types/auth';

type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'error' }
  | { status: 'signedIn'; user: CurrentUser };

interface AuthContextValue {
  state: AuthState;
  reload: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Who is signed in, according to the server. The browser never sees a token: it asks /auth/me,
 * and the HttpOnly cookies decide the answer. Client-side role checks only choose what to show;
 * the API enforces every permission itself.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    authService.me().then(
      (user) => active && setState({ status: 'signedIn', user }),
      (error: unknown) => {
        if (!active) return;
        setState(error instanceof ApiError && error.status === 401 ? { status: 'signedOut' } : { status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [version]);

  useEffect(() => onSessionEnded(() => setState({ status: 'signedOut' })), []);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  const logout = useCallback(async () => {
    await authService.logout();
    setState({ status: 'signedOut' });
  }, []);

  const value = useMemo(() => ({ state, reload, logout }), [state, reload, logout]);
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth() {
  const value = use(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

export function useCurrentUser(): CurrentUser | null {
  const { state } = useAuth();
  return state.status === 'signedIn' ? state.user : null;
}
