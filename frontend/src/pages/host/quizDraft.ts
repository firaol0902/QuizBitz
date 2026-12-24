import type { QuizQuestion } from '../../types/quiz';
import { createId } from '../../utils/createId';

export const OPTIONS_PER_QUESTION = 4;
/** Must match the server's accepted durations. */
export const TIME_LIMITS = [5, 10, 20, 30, 45, 60, 90, 120];
export const DEFAULT_TIME_LIMIT = 20;

export function createQuestion(): QuizQuestion {
  return {
    id: createId('question'),
    saved: false,
    text: '',
    timeLimitSeconds: DEFAULT_TIME_LIMIT,
    options: Array.from({ length: OPTIONS_PER_QUESTION }, () => ({ id: createId('option'), text: '' })),
    correctOptionId: null,
  };
}
