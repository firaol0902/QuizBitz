import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, PLAYER, authService, quizService, gameService, resetDoubles, signInAs } from './test/doubles';
import { renderApp } from './test/renderApp';

vi.mock('./services', async () => (await import('./test/doubles')).servicesModule);
vi.mock('./services/authService', async () => (await import('./test/doubles')).authModule);

beforeEach(() => {
  resetDoubles();
  quizService.list.mockResolvedValue([]);
  gameService.myGames.mockResolvedValue([]);
  gameService.hostOverview.mockResolvedValue({ stats: { quizCount: 0, publishedCount: 0, gamesFinished: 0, uniquePlayers: 0 }, liveGames: [], recentGames: [] });
});

describe('route protection', () => {
  it.each(['/join', '/host', '/admin', '/me/games'])('sends signed-out visitors from %s to sign in', async (path) => {
    await signInAs(null);
    renderApp(path);
    expect(await screen.findByRole('heading', { name: 'Sign in to play' })).toBeInTheDocument();
  });

  it.each(['/host', '/admin/users'])('tells players that %s is for admins', async (path) => {
    await signInAs(PLAYER);
    renderApp(path);
    expect(await screen.findByRole('heading', { name: 'Admins only' })).toBeInTheDocument();
    expect(quizService.list).not.toHaveBeenCalled();
  });

  it('shows hosting to admins', async () => {
    await signInAs(ADMIN);
    renderApp('/host');
    expect(await screen.findByRole('heading', { name: 'Your quizzes' })).toBeInTheDocument();
  });

  it('shows host and admin links only to admins', async () => {
    await signInAs(PLAYER);
    renderApp('/');
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My games' })).toBeInTheDocument();
  });
});

describe('login', () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('signs in with email and password and returns to the page that asked', async () => {
    await signInAs(null);
    authService.login.mockImplementation(async () => {
      await signInAs(PLAYER);
      return PLAYER;
    });
    renderApp('/login?returnTo=/me/games');
    type('Email', 'ada@example.com');
    type('Password', 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(authService.login).toHaveBeenCalledWith('ada@example.com', 'correct horse battery'));
    expect(await screen.findByRole('heading', { name: 'My games' })).toBeInTheDocument();
  });

  it('shows the server’s answer for wrong credentials', async () => {
    await signInAs(null);
    const { ApiError } = await import('./lib/apiClient');
    authService.login.mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect'));
    renderApp('/login');
    type('Email', 'ada@example.com');
    type('Password', 'wrong');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
  });

  it('creates an account, checking the password length first', async () => {
    await signInAs(null);
    authService.register.mockResolvedValue(PLAYER);
    renderApp('/login');
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    type('Name', 'Ada');
    type('Email', 'ada@example.com');
    type('Password', 'short');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use at least 10 characters')).toBeInTheDocument();
    expect(authService.register).not.toHaveBeenCalled();
    type('Password', 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await vi.waitFor(() => expect(authService.register).toHaveBeenCalledWith('Ada', 'ada@example.com', 'correct horse battery'));
  });

  it('offers Google only when the server has it configured, and never a demo login', async () => {
    await signInAs(null);
    renderApp('/login');
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  });

  it('starts Google sign-in, never returning off-site', async () => {
    await signInAs(null);
    authService.getProviders.mockResolvedValue({ google: true, password: true });
    renderApp('/login?returnTo=//evil.test');
    (await screen.findByRole('button', { name: 'Continue with Google' })).click();
    expect(authService.startGoogleLogin).toHaveBeenCalledWith('/');
  });

  it('explains a cancelled Google sign-in', async () => {
    await signInAs(null);
    renderApp('/login?error=cancelled');
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled');
  });
});

describe('server status', () => {
  it('shows online when ready', async () => {
    await signInAs(null);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { status: 'ok' } })));
    renderApp('/');
    expect(await screen.findByText('Server online')).toBeInTheDocument();
  });

  it('shows unavailable when not ready', async () => {
    await signInAs(null);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 503 })));
    renderApp('/');
    expect(await screen.findByText('Server unavailable')).toBeInTheDocument();
  });
});

it('renders the not-found page', async () => {
  await signInAs(null);
  renderApp('/nope');
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
});
