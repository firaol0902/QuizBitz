import type { AnswerChoice } from './quiz';

export interface Player {
  id: string;
  nickname: string;
  /** Whether the player has a live connection right now. */
  connected?: boolean;
}

export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  score: number;
  rank: number;
}

/** A player's current question. It deliberately has no field for the correct answer. */
export interface LiveQuestion {
  id: string;
  text: string;
  options: AnswerChoice[];
  number: number;
  total: number;
  /** What a correct answer earns. */
  points: number;
  /** Epoch milliseconds on this device's clock (corrected for the server's clock). */
  endsAt: number;
  durationSeconds: number;
}

/** A question as only the host sees it: with its answer and live counts, for previewing. */
export interface HostQuestionView {
  id: string;
  number: number;
  text: string;
  points: number;
  durationSeconds: number;
  correctOptionId: string;
  /** count: how many players chose this option so far. */
  options: (AnswerChoice & { count: number })[];
  answered: number;
  correct: number;
  timedOut: number;
}

/** One row of the host's live progress table. */
export interface PlayerProgress {
  id: string;
  nickname: string;
  connected: boolean;
  score: number;
  rank: number;
  /** Questions this player has completed (answered or timed out). */
  completed: number;
  finished: boolean;
}

export type FeedbackResult = 'correct' | 'wrong' | 'timeout';

interface GameBase {
  gameId: string;
  code: string;
  quizTitle: string;
  questionCount: number;
  players: Player[];
  /** The viewing player, or null for the host. */
  me: Player | null;
  myScore: number;
}

/**
 * Self-paced games: after the host starts, each player moves through the questions alone.
 * Players see `question` → `feedback` → … → `finished` → `podium`; the host sees `running`.
 */
export type GameState = GameBase &
  (
    | { phase: 'lobby' }
    | { phase: 'question'; question: LiveQuestion; submitted: boolean }
    | {
        phase: 'feedback';
        /** Right, wrong or out of time; never which option was correct. */
        result: FeedbackResult;
        /** The change to the score: the question's points, or up to -10. */
        pointsDelta: number;
        number: number;
        total: number;
        /** When the next question opens (this device's clock). */
        nextAt: number;
      }
    | { phase: 'finished'; finishedCount: number; playerCount: number }
    | {
        phase: 'running';
        progress: PlayerProgress[];
        leaderboard: LeaderboardEntry[];
        questions: HostQuestionView[];
        finishedCount: number;
      }
    | { phase: 'podium'; leaderboard: LeaderboardEntry[]; questions?: HostQuestionView[] }
    | { phase: 'cancelled' }
  );

export type GamePhase = GameState['phase'];
export type StateOf<P extends GamePhase> = Extract<GameState, { phase: P }>;

export type ConnectionStatus = 'connected' | 'reconnecting';

export interface HostOverview {
  stats: { quizCount: number; publishedCount: number; gamesFinished: number; uniquePlayers: number };
  liveGames: { id: string; code: string; status: 'lobby' | 'in_progress'; quizTitle: string; playerCount: number; createdAt: string }[];
  recentGames: {
    id: string;
    code: string;
    status: 'finished' | 'cancelled';
    quizTitle: string;
    playerCount: number;
    endedAt: string | null;
    winners: string[];
  }[];
}

/**
 * Where the server got a leaderboard: Redis (HIT), PostgreSQL then stored in Redis (MISS), or
 * PostgreSQL alone because Redis was unavailable (BYPASS). Reported by the server, never guessed.
 */
export type CacheStatus = 'HIT' | 'MISS' | 'BYPASS';

export interface CachedLeaderboard {
  entries: LeaderboardEntry[];
  /** ttlSeconds: what Redis reports is left on the cached copy; null on BYPASS. */
  cache: { status: CacheStatus; ttlSeconds: number | null };
}

export interface GameResults {
  game: {
    id: string;
    code: string;
    quizTitle: string;
    startedAt: string | null;
    endedAt: string | null;
    questionCount: number;
    viewerIsHost: boolean;
  };
  results: { playerId: string; nickname: string; rank: number; score: number; correctCount: number; isMe: boolean }[];
  /** Every question with its correct answer, revealed once the game has finished. */
  questions: ReviewQuestion[];
}

export interface ReviewQuestion {
  id: string;
  number: number;
  text: string;
  points: number;
  correctOptionId: string | null;
  options: (AnswerChoice & { chosenCount: number })[];
  timedOutCount: number;
  /** The viewing player's answer: null option when time ran out; null when never reached or for the host. */
  mine: { optionId: string | null; isCorrect: boolean; pointsAwarded: number } | null;
}

export interface PlayedGame {
  gameId: string;
  code: string;
  quizTitle: string;
  status: 'lobby' | 'in_progress' | 'finished' | 'cancelled';
  nickname: string;
  playerCount: number;
  joinedAt: string;
  endedAt: string | null;
  rank: number | null;
  score: number;
  correctCount: number | null;
}

/** The single Hosting class: whoever holds it is the only host (admin) until they sign out. */
export interface HostStatus {
  taken: boolean;
  hostName: string | null;
  isMe: boolean;
}
