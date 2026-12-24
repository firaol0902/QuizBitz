import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { LoadingIndicator } from '../components/ui/Feedback';
import { TextField } from '../components/ui/TextField';
import { useAsync } from '../hooks/useAsync';
import { ApiError, errorMessage } from '../lib/apiClient';
import { authService } from '../services/authService';

const CALLBACK_ERRORS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'That sign-in attempt expired or did not start here. Please try again.',
  email_not_verified: 'Your Google account email is not verified, so it cannot be used here.',
  not_configured: 'Google sign-in is not configured on this server.',
  failed: 'Google sign-in did not complete. Please try again.',
};
const MIN_PASSWORD = 10;

/** Only same-site paths, mirroring the server's own check. */
function safeReturnTo(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

type Mode = 'signIn' | 'register';

export function LoginPage() {
  const [params] = useSearchParams();
  const { state: auth, reload: reloadAuth } = useAuth();
  const { state } = useAsync(authService.getProviders);
  const returnTo = safeReturnTo(params.get('returnTo'));
  const callbackError = params.get('error');

  const [mode, setMode] = useState<Mode>('signIn');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (auth.status === 'signedIn') return <Navigate to={returnTo} replace />;

  const registering = mode === 'register';
  const localErrors: Record<string, string> = {};
  if (registering && !displayName.trim()) localErrors.displayName = 'Enter your name';
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) localErrors.email = 'Enter a valid email address';
  if (!password) localErrors.password = 'Enter your password';
  else if (registering && password.length < MIN_PASSWORD) localErrors.password = `Use at least ${MIN_PASSWORD} characters`;
  const errors = { ...(submitted ? localErrors : {}), ...fieldErrors };

  function switchMode(next: Mode) {
    setMode(next);
    setSubmitted(false);
    setFormError(null);
    setFieldErrors({});
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setFormError(null);
    setFieldErrors({});
    if (Object.keys(localErrors).length > 0) return;
    setBusy(true);
    try {
      if (registering) await authService.register(displayName.trim(), email.trim(), password);
      else await authService.login(email.trim(), password);
      // The server set the session cookies. Ask it who we are now; once the answer is
      // "signed in", the redirect at the top of this component sends us to returnTo.
      reloadAuth();
    } catch (error) {
      if (error instanceof ApiError && error.details.length > 0) {
        setFieldErrors(Object.fromEntries(error.details.map((d) => [d.path?.split('.').pop() ?? '', d.message])));
      }
      setFormError(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <div className="grid flex-1 place-items-center">
      <title>Sign in · QuizBlitz</title>
      <Card className="flex w-full max-w-md animate-rise flex-col gap-5">
        <h1 className="text-center text-3xl font-black">{registering ? 'Create your account' : 'Sign in to play'}</h1>
        <p className="text-center text-muted">Your account keeps your score yours, even if you reconnect.</p>
        {callbackError && (
          <p role="alert" className="text-center text-danger">
            {CALLBACK_ERRORS[callbackError] ?? CALLBACK_ERRORS.failed}
          </p>
        )}

        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {registering && (
            <TextField
              label="Name"
              value={displayName}
              maxLength={100}
              autoComplete="name"
              error={errors.displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          )}
          <TextField
            label="Email"
            type="email"
            value={email}
            maxLength={320}
            autoComplete="email"
            error={errors.email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <TextField
            label="Password"
            type="password"
            value={password}
            maxLength={128}
            autoComplete={registering ? 'new-password' : 'current-password'}
            hint={registering ? `At least ${MIN_PASSWORD} characters` : undefined}
            error={errors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {formError && (
            <p role="alert" className="text-center text-danger">
              {formError}
            </p>
          )}
          <Button type="submit" variant="accent" size="lg" disabled={busy}>
            {registering ? 'Create account' : 'Sign in'}
          </Button>
        </form>

        <p className="text-center text-muted">
          {registering ? 'Already have an account?' : 'New here?'}{' '}
          <button type="button" className="font-bold text-sun underline" onClick={() => switchMode(registering ? 'signIn' : 'register')}>
            {registering ? 'Sign in' : 'Create an account'}
          </button>
        </p>

        {state.status === 'loading' && <LoadingIndicator />}
        {state.status === 'success' && state.data.google && (
          <>
            <p className="text-center text-sm text-muted">or</p>
            <button
              type="button"
              onClick={() => authService.startGoogleLogin(returnTo)}
              className="min-h-14 rounded-2xl bg-white px-6 text-lg font-bold text-slate-800 transition hover:bg-slate-100"
            >
              Continue with Google
            </button>
          </>
        )}
      </Card>
    </div>
  );
}
