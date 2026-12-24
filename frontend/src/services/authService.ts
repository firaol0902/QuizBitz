import { apiRequest } from '../lib/apiClient';
import type { AuthProviders, CurrentUser } from '../types/auth';

export const authService = {
  getProviders: () => apiRequest<AuthProviders>('/auth/providers'),
  me: () => apiRequest<CurrentUser>('/auth/me'),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
  login: (email: string, password: string) =>
    apiRequest<CurrentUser>('/auth/password-login', { method: 'POST', body: { email, password } }),
  register: (displayName: string, email: string, password: string) =>
    apiRequest<CurrentUser>('/auth/register', { method: 'POST', body: { displayName, email, password } }),
  /** OAuth needs a full page navigation, not a fetch. */
  startGoogleLogin: (returnTo: string) =>
    window.location.assign(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`),
};
