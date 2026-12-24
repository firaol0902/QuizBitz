import { httpAdminService } from './adminService';
import type { AdminService, GameService, QuizService } from './contracts';
import { httpGameService } from './gameService';
import { httpQuizService } from './quizService';

/** Every service talks to the real backend. Tests replace these with vi.mock. */
export const quizService: QuizService = httpQuizService;
export const gameService: GameService = httpGameService;
export const adminService: AdminService = httpAdminService;
