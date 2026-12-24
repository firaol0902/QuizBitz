/**
 * The only place in the frontend that may call fetch (enforced by ESLint).
 *
 * - Same-origin only, with cookies (`credentials: 'same-origin'`). Auth tokens live in HttpOnly
 *   cookies that JavaScript cannot read; nothing is ever put in web storage.
 * - State-changing requests echo the readable `csrf_token` cookie in `X-CSRF-Token`.
 * - On 401 the client calls POST /auth/refresh once and retries the request once. Concurrent
 *   401s share one refresh, and a failed refresh is never retried, so there is no loop.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: { path?: string; message: string }[];

  constructor(status: number, code: string, message: string, details: ApiError['details'] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface RequestOptions {
  method?: Method;
  body?: unknown;
  signal?: AbortSignal;
}

const UNSAFE: ReadonlySet<Method> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const REFRESH_PATH = '/auth/refresh';
// A 401 from these means "wrong credentials", not "session expired", so refreshing is pointless.
const NO_REFRESH = new Set<string>([REFRESH_PATH, '/auth/password-login', '/auth/register']);

export function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

const sessionEndedListeners = new Set<() => void>();
/** Notified when the session can no longer be refreshed, so the app can show "signed out". */
export function onSessionEnded(listener: () => void) {
  sessionEndedListeners.add(listener);
  return () => {
    sessionEndedListeners.delete(listener);
  };
}

function send(path: string, { method = 'GET', body, signal }: RequestOptions) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (UNSAFE.has(method)) {
    const csrf = readCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  return fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function toError(response: Response): Promise<ApiError> {
  // A proxy in front of the API may answer with HTML, so tolerate non-JSON bodies.
  const payload = (await response.json().catch(() => undefined)) as
    | { error?: { code?: string; message?: string; details?: ApiError['details'] } }
    | undefined;
  const error = payload?.error;
  return new ApiError(
    response.status,
    error?.code ?? 'UNKNOWN_ERROR',
    error?.message ?? `Request failed (${response.status})`,
    error?.details ?? [],
  );
}

let refreshing: Promise<boolean> | null = null;

/** Rotates the session's refresh token. Resolves false when the session cannot be renewed. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= send(REFRESH_PATH, { method: 'POST' })
    .then((response) => {
      if (!response.ok) sessionEndedListeners.forEach((listener) => listener());
      return response.ok;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function apiRequest<T>(path: `/${string}`, options: RequestOptions = {}): Promise<T> {
  let response = await send(path, options);

  if (response.status === 401 && !NO_REFRESH.has(path)) {
    if (await refreshSession()) response = await send(path, options);
  }
  if (!response.ok) throw await toError(response);

  // The API wraps every success as { data }; 204 responses have no body.
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => undefined)) as { data: T } | undefined;
  return payload?.data as T;
}

/** A message safe to show: the server's own wording for API errors, a generic one otherwise. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  if (error instanceof ApiError) return error.message;
  return fallback;
}
