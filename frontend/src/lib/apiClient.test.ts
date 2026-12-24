import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, onSessionEnded } from './apiClient';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function stubFetch(handler: Handler) {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];

beforeEach(() => {
  document.cookie = 'csrf_token=abc123';
});
afterEach(() => {
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('apiRequest', () => {
  it('sends same-origin credentials, JSON and the CSRF header on state-changing requests', async () => {
    const fetchMock = stubFetch(() => Response.json({ data: { ok: true } }, { status: 201 }));
    await expect(apiRequest('/api/x', { method: 'POST', body: { a: 1 } })).resolves.toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe('{"a":1}');
    expect(header(init, 'X-CSRF-Token')).toBe('abc123');
    expect(header(init, 'Content-Type')).toBe('application/json');
  });

  it('does not send the CSRF header on GET', async () => {
    const fetchMock = stubFetch(() => Response.json({ data: [] }));
    await apiRequest('/api/x');
    expect(header(fetchMock.mock.calls[0]![1], 'X-CSRF-Token')).toBeUndefined();
  });

  it('turns error envelopes into ApiError with code and details', async () => {
    stubFetch(() =>
      Response.json(
        { error: { code: 'QUIZ_INCOMPLETE', message: 'Finish it', details: [{ path: 'title', message: 'x' }] } },
        { status: 422 },
      ),
    );
    await expect(apiRequest('/api/x')).rejects.toMatchObject({
      status: 422,
      code: 'QUIZ_INCOMPLETE',
      message: 'Finish it',
      details: [{ path: 'title', message: 'x' }],
    });
  });

  it('tolerates non-JSON error bodies and 204 responses', async () => {
    stubFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(apiRequest('/api/x')).rejects.toMatchObject({ status: 502, code: 'UNKNOWN_ERROR' });
    stubFetch(() => new Response(null, { status: 204 }));
    await expect(apiRequest('/api/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });
});

describe('401 handling', () => {
  it('refreshes once and retries the original request once', async () => {
    let calls = 0;
    const fetchMock = stubFetch((url) => {
      if (url === '/auth/refresh') return new Response(null, { status: 204 });
      calls += 1;
      return calls === 1 ? Response.json({ error: { code: 'SESSION_EXPIRED' } }, { status: 401 }) : Response.json({ data: 'ok' });
    });
    await expect(apiRequest('/api/me')).resolves.toBe('ok');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/auth/refresh', '/api/me']);
    expect(header(fetchMock.mock.calls[1]![1], 'X-CSRF-Token')).toBe('abc123');
  });

  it('gives up after a failed refresh, without looping, and reports the session ended', async () => {
    const ended = vi.fn();
    const stop = onSessionEnded(ended);
    const fetchMock = stubFetch((url) =>
      url === '/auth/refresh'
        ? Response.json({ error: { code: 'REFRESH_FAILED' } }, { status: 401 })
        : Response.json({ error: { code: 'SESSION_EXPIRED', message: 'Sign in' } }, { status: 401 }),
    );
    await expect(apiRequest('/api/me')).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(ended).toHaveBeenCalledOnce();
    stop();
  });

  it('retries only once even if the retry is also 401', async () => {
    const fetchMock = stubFetch((url) =>
      url === '/auth/refresh' ? new Response(null, { status: 204 }) : Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 }),
    );
    await expect(apiRequest('/api/me')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/auth/refresh', '/api/me']);
  });

  it('shares one refresh between concurrent requests', async () => {
    const seen = new Set<string>();
    const fetchMock = stubFetch(async (url) => {
      if (url === '/auth/refresh') {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response(null, { status: 204 });
      }
      if (!seen.has(url)) {
        seen.add(url);
        return Response.json({ error: { code: 'SESSION_EXPIRED' } }, { status: 401 });
      }
      return Response.json({ data: url });
    });
    await expect(Promise.all([apiRequest('/api/a'), apiRequest('/api/b')])).resolves.toEqual(['/api/a', '/api/b']);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/auth/refresh')).toHaveLength(1);
  });

  it('does not refresh when a sign-in attempt is rejected', async () => {
    const fetchMock = stubFetch(() => Response.json({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' } }, { status: 401 }));
    await expect(apiRequest('/auth/password-login', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never tries to refresh a failed refresh', async () => {
    const fetchMock = stubFetch(() => Response.json({ error: { code: 'REFRESH_FAILED' } }, { status: 401 }));
    await expect(apiRequest('/auth/refresh', { method: 'POST' })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
