export interface AnswerChoice {
  id: string;
  text: string;
}

export type QuizStatus = 'draft' | 'published';

/**
 * Authoring view of a question. Only the owning host ever receives `correctOptionId`.
 * Question and option ids from the server are UUIDs; ones created in the editor are local
 * placeholders until the quiz is saved.
 */
export interface QuizQuestion {
  id: string;
  /** True once the question exists on the server. */
  saved: boolean;
  text: string;
  timeLimitSeconds: number;
  /** What a correct answer earns, 1–100. NaN while the field is empty. */
  points: number;
  options: AnswerChoice[];
  correctOptionId: string | null;
}

export interface QuizDraft {
  title: string;
  description: string;
  questions: QuizQuestion[];
}

export interface Quiz extends QuizDraft {
  id: string;
  status: QuizStatus;
  updatedAt: string;
}

export interface QuizSummary {
  id: string;
  title: string;
  description: string;
  status: QuizStatus;
  questionCount: number;
  gameCount: number;
  updatedAt: string;
}
