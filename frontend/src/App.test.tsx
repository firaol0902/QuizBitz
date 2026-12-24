import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, PLAYER, authService, quizService, gameService, resetDoubles, signInAs } from './test/doubles';
import { ApiError } from './lib/apiClient';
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

  it.each(['/host', '/host/quizzes/new', '/admin', '/admin/users'])('tells everyone but the host that %s is for the host', async (path) => {
    await signInAs(PLAYER);
    renderApp(path);
    expect(await screen.findByRole('heading', { name: 'For the host only' })).toBeInTheDocument();
    expect(quizService.list).not.toHaveBeenCalled();
  });

  it('shows hosting to the host (the admin)', async () => {
    await signInAs(ADMIN);
    renderApp('/host');
    expect(await screen.findByRole('heading', { name: 'Your quizzes' })).toBeInTheDocument();
  });

  it('shows the Host and Admin links only to the host', async () => {
    await signInAs(PLAYER);
    renderApp('/');
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Host' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My games' })).toBeInTheDocument();
  });
});

describe('Hosting class and Class room', () => {
  it('lets the first user take a free Hosting class, then opens the host pages', async () => {
    await signInAs(PLAYER);
    gameService.claimHost.mockImplementation(async () => {
      // The server has made this user the admin; the next /auth/me says so.
      authService.me.mockResolvedValue({ ...PLAYER, role: 'admin' });
      return { taken: true, hostName: PLAYER.displayName, isMe: true };
    });
    renderApp('/');
    const take = await screen.findByRole('button', { name: 'Take the Hosting class' });
    // Enabled once the server has said the Hosting class is free.
    await vi.waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    expect(await screen.findByRole('heading', { name: 'Your quizzes' })).toBeInTheDocument();
    expect(gameService.claimHost).toHaveBeenCalledOnce();
  });

  it('shows the Hosting class as in use when someone else holds it, leaving only the Class room', async () => {
    await signInAs(PLAYER);
    gameService.hostStatus.mockResolvedValue({ taken: true, hostName: 'Hana Host', isMe: false });
    renderApp('/');
    expect(await screen.findByRole('button', { name: 'Hosting class in use' })).toBeDisabled();
    expect(screen.getByText('Hana Host')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Enter the Class room' })).toHaveAttribute('href', '/join');
  });

  it('shows why taking the Hosting class was refused', async () => {
    await signInAs(PLAYER);
    gameService.claimHost.mockRejectedValue(new ApiError(409, 'HOST_TAKEN', 'Someone else is hosting right now'));
    renderApp('/');
    const take = await screen.findByRole('button', { name: 'Take the Hosting class' });
    // Enabled once the server has said the Hosting class is free.
    await vi.waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else is hosting right now');
  });

  it('sends the host to their Hosting class, and keeps them out of the Class room', async () => {
    await signInAs(ADMIN);
    gameService.hostStatus.mockResolvedValue({ taken: true, hostName: ADMIN.displayName, isMe: true });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Open Hosting class' })).toHaveAttribute('href', '/host');
    expect(screen.getByRole('button', { name: 'Enter the Class room' })).toBeDisabled();
  });
});

describe('login', () => {
  it('offers only Google sign-in, never a password form or a demo login', async () => {
    await signInAs(null);
    renderApp('/login');
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  });

  it('starts Google sign-in, never returning off-site', async () => {
    await signInAs(null);
    renderApp('/login?returnTo=//evil.test');
    (await screen.findByRole('button', { name: 'Continue with Google' })).click();
    expect(authService.startGoogleLogin).toHaveBeenCalledWith('/');
  });

  it('keeps a same-site return path', async () => {
    await signInAs(null);
    renderApp('/login?returnTo=/me/games');
    (await screen.findByRole('button', { name: 'Continue with Google' })).click();
    expect(authService.startGoogleLogin).toHaveBeenCalledWith('/me/games');
  });

  it('says clearly when Google sign-in is not configured', async () => {
    await signInAs(null);
    authService.getProviders.mockResolvedValue({ google: false });
    renderApp('/login');
    expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in is not configured');
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
  });

  it('explains a cancelled Google sign-in', async () => {
    await signInAs(null);
    renderApp('/login?error=cancelled');
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled');
  });

  it('sends a signed-in user straight on', async () => {
    await signInAs(PLAYER);
    renderApp('/login?returnTo=/me/games');
    expect(await screen.findByRole('heading', { name: 'My games' })).toBeInTheDocument();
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
