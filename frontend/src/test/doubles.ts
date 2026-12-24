import { vi } from 'vitest';
import type { GameSession } from '../services/contracts';
import type { CurrentUser } from '../types/auth';
import type { ConnectionStatus, GameState } from '../types/game';

/**
 * Test doubles for the service layer. They exist only in tests; the application itself has no
 * mock or demo services. Each test file swaps the real modules for these with vi.mock.
 */
export const quizService = {
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  remove: vi.fn(),
};
export const gameService = {
  create: vi.fn(),
  join: vi.fn(),
  leave: vi.fn(),
  connect: vi.fn(),
  hostOverview: vi.fn(),
  hostStatus: vi.fn(),
  claimHost: vi.fn(),
  results: vi.fn(),
  leaderboard: vi.fn(),
  myGames: vi.fn(),
};
export const adminService = {
  getOverview: vi.fn(),
  listUsers: vi.fn(),
  getCacheStats: vi.fn(),
  evictLeaderboard: vi.fn(),
  listSessions: vi.fn(),
  revokeSession: vi.fn(),
};
export const authService = {
  getProviders: vi.fn(),
  me: vi.fn(),
  logout: vi.fn(),
  startGoogleLogin: vi.fn(),
};

export const servicesModule = { quizService, gameService, adminService };
export const authModule = { authService };

export const ADMIN: CurrentUser = { id: 'admin-1', email: 'host@example.com', displayName: 'Hana Host', avatarUrl: null, role: 'admin' };
export const PLAYER: CurrentUser = { id: 'user-1', email: 'ada@example.com', displayName: 'Ada Player', avatarUrl: null, role: 'user' };

export function resetDoubles() {
  for (const group of [quizService, gameService, adminService, authService]) {
    Object.values(group).forEach((fn) => fn.mockReset());
  }
  authService.getProviders.mockResolvedValue({ google: true });
  gameService.hostStatus.mockResolvedValue({ taken: false, hostName: null, isMe: false });
}

export async function signInAs(user: CurrentUser | null) {
  const { ApiError } = await import('../lib/apiClient');
  if (user) authService.me.mockResolvedValue(user);
  else authService.me.mockRejectedValue(new ApiError(401, 'AUTH_REQUIRED', 'Sign in to continue'));
}

/** A controllable stand-in for a live Socket.IO game session. */
export function createSessionDouble(initial: GameState) {
  let state = initial;
  let status: ConnectionStatus = 'connected';
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const session = {
    getState: () => state,
    getStatus: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    submitAnswer: vi.fn(async (_questionId: string, _optionId: string) => {}),
    start: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
    dispose: vi.fn(),
  } satisfies GameSession;
  return {
    session,
    push(next: GameState) {
      state = next;
      notify();
    },
    setStatus(next: ConnectionStatus) {
      status = next;
      notify();
    },
  };
}
