import { Navigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Card } from '../components/ui/Card';
import { LoadingIndicator } from '../components/ui/Feedback';
import { useAsync } from '../hooks/useAsync';
import { authService } from '../services/authService';

const CALLBACK_ERRORS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'That sign-in attempt expired or did not start here. Please try again.',
  email_not_verified: 'Your Google account email is not verified, so it cannot be used here.',
  not_configured: 'Google sign-in is not configured on this server.',
  failed: 'Google sign-in did not complete. Please try again.',
};

/** Only same-site paths, mirroring the server's own check. */
function safeReturnTo(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

export function LoginPage() {
  const [params] = useSearchParams();
  const { state: auth } = useAuth();
  const { state, reload } = useAsync(authService.getProviders);
  const returnTo = safeReturnTo(params.get('returnTo'));
  const callbackError = params.get('error');

  if (auth.status === 'signedIn') return <Navigate to={returnTo} replace />;

  const googleReady = state.status === 'success' && state.data.google;

  return (
    <div className="grid flex-1 place-items-center">
      <title>Sign in · QuizBlitz</title>
      <Card className="flex w-full max-w-md animate-rise flex-col gap-5 text-center">
        <h1 className="text-3xl font-black">Sign in to play</h1>
        <p className="text-muted">Your Google account keeps your score yours, even if you reconnect.</p>
        {callbackError && (
          <p role="alert" className="text-danger">
            {CALLBACK_ERRORS[callbackError] ?? CALLBACK_ERRORS.failed}
          </p>
        )}
        {state.status === 'loading' ? (
          <LoadingIndicator />
        ) : (
          <button
            type="button"
            disabled={!googleReady}
            onClick={() => authService.startGoogleLogin(returnTo)}
            className="min-h-14 rounded-2xl bg-white px-6 text-lg font-bold text-slate-800 transition
              hover:bg-slate-100 disabled:opacity-60"
          >
            Continue with Google
          </button>
        )}
        {state.status === 'success' && !state.data.google && (
          <p role="alert" className="text-sm text-sun">
            Google sign-in is not configured on this server. An administrator needs to set
            GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; there is no other way to sign in.
          </p>
        )}
        {state.status === 'error' && (
          <div role="alert" className="text-sm text-danger">
            The server could not be reached.{' '}
            <button type="button" className="underline" onClick={reload}>
              Try again
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
