import { io, type Socket } from 'socket.io-client';
import { ApiError, apiRequest, refreshSession } from '../lib/apiClient';
import type { CachedLeaderboard, ConnectionStatus, GameResults, GameState, HostOverview, HostStatus, PlayedGame } from '../types/game';
import type { GameService, GameSession } from './contracts';

type Ack = { ok: true; state?: ServerState } | { ok: false; error: { code: string; message: string } };
type ServerState = GameState & { serverTime: number };

const ACK_TIMEOUT_MS = 8000;

/**
 * Countdown timers must agree across devices whose clocks differ. Every state carries the
 * server's time, so deadlines are converted to this device's clock before the UI sees them.
 */
export function toLocalClock(state: ServerState, receivedAt: number): GameState {
  const { serverTime, ...rest } = state;
  const offset = serverTime - receivedAt;
  if (rest.phase === 'question') return { ...rest, question: { ...rest.question, endsAt: rest.question.endsAt - offset } };
  if (rest.phase === 'feedback') return { ...rest, nextAt: rest.nextAt - offset };
  return rest;
}

function emitWithAck(socket: Socket, event: string, payload: object): Promise<Ack> {
  return socket
    .timeout(ACK_TIMEOUT_MS)
    .emitWithAck(event, payload)
    .catch(() => ({ ok: false as const, error: { code: 'TIMEOUT', message: 'The server did not respond. Check your connection.' } }));
}

function ensureOk(reply: Ack): asserts reply is Extract<Ack, { ok: true }> {
  if (!reply.ok) throw new ApiError(0, reply.error.code, reply.error.message);
}

/**
 * Opens an authenticated Socket.IO connection (the HttpOnly session cookie travels with the
 * handshake) and subscribes to one game. Socket.IO reconnects by itself; every reconnect
 * re-subscribes and receives the current state, so a dropped phone picks up where it was.
 */
function connectToGame(gameId: string): Promise<GameSession> {
  return new Promise((resolve, reject) => {
    const socket = io({ path: '/socket.io', withCredentials: true });
    const listeners = new Set<() => void>();
    let state: GameState | null = null;
    let status: ConnectionStatus = 'connected';
    let settled = false;
    let refreshedOnce = false;

    const notify = () => listeners.forEach((listener) => listener());
    const accept = (next: ServerState) => {
      state = toLocalClock(next, Date.now());
      notify();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.disconnect();
      reject(error);
    };

    const session: GameSession = {
      getState: () => state as GameState,
      getStatus: () => status,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async submitAnswer(questionId, optionId) {
        ensureOk(await emitWithAck(socket, 'game:answer', { gameId, questionId, optionId }));
      },
      async start() {
        ensureOk(await emitWithAck(socket, 'host:start', { gameId }));
      },
      async end() {
        ensureOk(await emitWithAck(socket, 'host:end', { gameId }));
      },
      dispose() {
        listeners.clear();
        socket.disconnect();
      },
    };

    socket.on('game:state', accept);
    socket.on('connect', async () => {
      const reply = await emitWithAck(socket, 'game:watch', { gameId });
      if (!reply.ok) return fail(new ApiError(0, reply.error.code, reply.error.message));
      if (reply.state) accept(reply.state);
      status = 'connected';
      notify();
      if (!settled) {
        settled = true;
        resolve(session);
      }
    });
    socket.on('disconnect', () => {
      status = 'reconnecting';
      notify();
    });
    socket.on('connect_error', async (error) => {
      // The access cookie expired: rotate it once, then let Socket.IO try again.
      if (error.message === 'SESSION_EXPIRED' && !refreshedOnce) {
        refreshedOnce = true;
        if (await refreshSession()) return socket.connect();
      }
      if (error.message === 'SESSION_EXPIRED' || error.message === 'AUTH_REQUIRED') {
        return fail(new ApiError(401, 'AUTH_REQUIRED', 'Your session has ended. Please sign in again.'));
      }
      if (!settled) fail(new ApiError(0, 'CONNECTION_FAILED', 'Could not connect to the game server.'));
    });
  });
}

export const httpGameService: GameService = {
  create: (quizId) => apiRequest('/api/games', { method: 'POST', body: { quizId } }),
  join: (code, nickname) => apiRequest('/api/games/join', { method: 'POST', body: { code, nickname } }),
  leave: (gameId) => apiRequest(`/api/games/${encodeURIComponent(gameId)}/leave`, { method: 'POST' }),
  connect: connectToGame,
  hostOverview: () => apiRequest<HostOverview>('/api/host/overview'),
  hostStatus: () => apiRequest<HostStatus>('/api/host/status'),
  claimHost: () => apiRequest<HostStatus>('/api/host/claim', { method: 'POST' }),
  results: (gameId) => apiRequest<GameResults>(`/api/games/${encodeURIComponent(gameId)}/results`),
  leaderboard: (gameId) => apiRequest<CachedLeaderboard>(`/api/games/${encodeURIComponent(gameId)}/leaderboard`),
  myGames: () => apiRequest<PlayedGame[]>('/api/me/games'),
};
