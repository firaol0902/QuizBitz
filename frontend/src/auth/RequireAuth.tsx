import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Card } from '../components/ui/Card';
import { ErrorMessage, LoadingIndicator } from '../components/ui/Feedback';
import type { Role } from '../types/admin';
import { useAuth } from './AuthContext';

/** Sends signed-out visitors to the login page and back here afterwards. */
export function RequireAuth({ role, children }: { role?: Role; children: ReactNode }) {
  const { state, reload } = useAuth();
  const location = useLocation();

  if (state.status === 'loading') return <LoadingIndicator label="Checking your session…" />;
  if (state.status === 'error') {
    return <ErrorMessage onRetry={reload}>The server could not be reached.</ErrorMessage>;
  }
  if (state.status === 'signedOut') {
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />;
  }
  if (role && state.user.role !== role) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <title>Not allowed · QuizBlitz</title>
        <h1 className="text-3xl font-black">Admins only</h1>
        <p className="mt-2 text-muted">
          You are signed in as {state.user.displayName}. Hosting quizzes and the admin panel need an admin
          account; an existing admin can grant it.
        </p>
      </Card>
    );
  }
  return children;
}
