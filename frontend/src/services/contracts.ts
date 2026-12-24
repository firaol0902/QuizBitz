import type { AdminOverview, CacheStats, Role, UserPage, UserSession } from '../types/admin';
import type { ConnectionStatus, GameResults, GameState, HostOverview, PlayedGame } from '../types/game';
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
  submitAnswer(optionId: string): Promise<void>;
  /** Host only: moves to the next phase. */
  advance(): Promise<void>;
  /** Host only: ends the game for everyone. */
  end(): Promise<void>;
  dispose(): void;
}

export interface GameService {
  create(quizId: string): Promise<{ gameId: string; code: string }>;
  join(code: string, nickname: string): Promise<{ gameId: string }>;
  leave(gameId: string): Promise<void>;
  connect(gameId: string): Promise<GameSession>;
  hostOverview(): Promise<HostOverview>;
  results(gameId: string): Promise<GameResults>;
  myGames(): Promise<PlayedGame[]>;
}

export interface UserQuery {
  search?: string;
  role?: Role;
}

export interface AdminService {
  getOverview(): Promise<AdminOverview>;
  listUsers(query: UserQuery): Promise<UserPage>;
  setRole(userId: string, role: Role): Promise<void>;
  getCacheStats(): Promise<CacheStats>;
  listSessions(): Promise<UserSession[]>;
  revokeSession(sessionId: string): Promise<void>;
}
