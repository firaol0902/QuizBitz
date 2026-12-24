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

/** What is broadcast during a question. It deliberately has no field for the correct answer. */
export interface LiveQuestion {
  id: string;
  text: string;
  options: AnswerChoice[];
  number: number;
  total: number;
  /** Epoch milliseconds on this device's clock (corrected for the server's clock). */
  endsAt: number;
  durationSeconds: number;
}

interface GameBase {
  gameId: string;
  code: string;
  quizTitle: string;
  players: Player[];
  /** The viewing player, or null for the host. */
  me: Player | null;
  myScore: number;
}

export type GameState = GameBase &
  (
    | { phase: 'lobby' }
    | {
        phase: 'question';
        question: LiveQuestion;
        answeredCount: number;
        myAnswerId: string | null;
      }
    | {
        phase: 'reveal';
        question: LiveQuestion;
        correctOptionId: string;
        answerCounts: Record<string, number>;
        myAnswerId: string | null;
        myPoints: number;
      }
    | { phase: 'leaderboard'; leaderboard: LeaderboardEntry[]; isFinalQuestion: boolean }
    | { phase: 'podium'; leaderboard: LeaderboardEntry[] }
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
