import { POINTS } from '../pages/host/quizDraft';
import type { QuizDraft, QuizQuestion } from '../types/quiz';

export const GAME_CODE_LENGTH = 6;
export const LIMITS = { nickname: 20, title: 80, description: 160, question: 160, option: 75 };

// These checks help the person typing. The server must repeat every one of them.

export function validateGameCode(code: string): string | undefined {
  return /^\d{6}$/.test(code) ? undefined : 'Enter the six-digit code from the big screen';
}

export function validateNickname(nickname: string): string | undefined {
  const { length } = nickname.trim();
  if (length === 0) return 'Choose a nickname';
  if (length > LIMITS.nickname) return `Use ${LIMITS.nickname} characters or fewer`;
  return undefined;
}

const pointsError = (question: QuizQuestion) =>
  Number.isInteger(question.points) && question.points >= POINTS.min && question.points <= POINTS.max
    ? undefined
    : `Use a whole number from ${POINTS.min} to ${POINTS.max}`;

/**
 * A draft only needs a title; everything else may be unfinished. Points must still be valid,
 * because the server checks them on every save.
 */
export function validateDraft(draft: QuizDraft): Record<string, string> {
  const errors: Record<string, string> = draft.title.trim() ? {} : { title: 'Give the quiz a title' };
  for (const question of draft.questions) {
    const points = pointsError(question);
    if (points) errors[`${question.id}:points`] = points;
  }
  return errors;
}

/**
 * Everything a quiz needs before it can be played. Returns messages keyed by field: `title`,
 * `questions`, or an id of a question or option.
 */
export function validateQuiz(draft: QuizDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.title.trim()) errors.title = 'Give the quiz a title';
  if (draft.questions.length === 0) errors.questions = 'Add at least one question';

  for (const question of draft.questions) {
    if (!question.text.trim()) errors[question.id] = 'Write the question';
    const seen = new Set<string>();
    for (const option of question.options) {
      const text = option.text.trim().toLowerCase();
      if (!text) errors[option.id] = 'Fill in this answer';
      else if (seen.has(text)) errors[option.id] = 'This answer is already used';
      seen.add(text);
    }
    if (!question.options.some((option) => option.id === question.correctOptionId)) {
      errors[`${question.id}:correct`] = 'Mark the correct answer';
    }
    const points = pointsError(question);
    if (points) errors[`${question.id}:points`] = points;
  }
  return errors;
}

/**
 * Maps the server's validation paths (`questions.0.options.2`) onto the editor's field keys, so
 * errors the server finds are shown on the same fields as the ones found here.
 */
export function mapServerProblems(draft: QuizDraft, problems: { path?: string; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const { path = '', message } of problems) {
    const [root, index, field, optionIndex] = path.split('.');
    const question = root === 'questions' && index !== undefined ? draft.questions[Number(index)] : undefined;
    if (root === 'title') errors.title = message;
    else if (!question) errors.questions = message;
    else if (field === 'text') errors[question.id] = message;
    else if (field === 'options' && optionIndex !== undefined) {
      const option = question.options[Number(optionIndex)];
      if (option) errors[option.id] = message;
    } else if (field === 'correctIndex') errors[`${question.id}:correct`] = message;
    else if (field === 'points') errors[`${question.id}:points`] = message;
    else errors[question.id] = message;
  }
  return errors;
}
