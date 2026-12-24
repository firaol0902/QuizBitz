import type { AdminOverview, CacheStats, Role, UserPage, UserSession } from '../types/admin';
import type { CachedLeaderboard, ConnectionStatus, GameResults, GameState, HostOverview, HostStatus, PlayedGame } from '../types/game';
import type { Quiz, QuizDraft, QuizSummary } from '../types/quiz';

export interface QuizService {
  list(): Promise<QuizSummary[]>;
  get(id: string): Promise<Quiz>;
  create(draft: QuizDraft): Promise<Quiz>;
  update(id: string, draft: QuizDraft): Promise<Quiz>;
  publish(id: string): Promise<Quiz>;
  unpublish(id: string): Promise<Quiz>;
  /** `archived` is true when the quiz had game history and was hidden instead of erased. */
  remove(id: string): Promise<{ archived: boolean }>;
}

/** A live connection to one game. The server owns the state; the client only sends intents. */
export interface GameSession {
  getState(): GameState;
  getStatus(): ConnectionStatus;
  subscribe(listener: () => void): () => void;
  /** Answers the player's current question; naming it means a late answer can't land on the next. */
  submitAnswer(questionId: string, optionId: string): Promise<void>;
  /** Host only: starts the game; every player's first question opens. */
  start(): Promise<void>;
  /** Host only: ends the game for everyone (finishing it with the scores so far once started). */
  end(): Promise<void>;
  dispose(): void;
}

export interface GameService {
  create(quizId: string): Promise<{ gameId: string; code: string }>;
  join(code: string, nickname: string): Promise<{ gameId: string }>;
  leave(gameId: string): Promise<void>;
  connect(gameId: string): Promise<GameSession>;
  hostOverview(): Promise<HostOverview>;
  /** Who holds the Hosting class. */
  hostStatus(): Promise<HostStatus>;
  /** Takes the Hosting class, making this user the host (admin) until they sign out. */
  claimHost(): Promise<HostStatus>;
  results(gameId: string): Promise<GameResults>;
  /** The Redis-cached ranking, with the cache status the server reported. */
  leaderboard(gameId: string): Promise<CachedLeaderboard>;
  myGames(): Promise<PlayedGame[]>;
}

export interface UserQuery {
  search?: string;
  role?: Role;
}

export interface AdminService {
  getOverview(): Promise<AdminOverview>;
  listUsers(query: UserQuery): Promise<UserPage>;
  getCacheStats(): Promise<CacheStats>;
  /** Removes one cached leaderboard, so the next read of it is a real MISS. */
  evictLeaderboard(gameId: string): Promise<void>;
  listSessions(): Promise<UserSession[]>;
  revokeSession(sessionId: string): Promise<void>;
}
