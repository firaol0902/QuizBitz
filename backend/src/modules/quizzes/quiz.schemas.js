import { z } from 'zod';

export const OPTIONS_PER_QUESTION = 4;
export const MAX_QUESTIONS = 50;
export const TIME_LIMITS = [5, 10, 20, 30, 45, 60, 90, 120];
/** What a correct answer earns, chosen by the author per question (harder questions, more points). */
export const POINTS = Object.freeze({ min: 1, max: 100, default: 10 });

const text = (max) => z.string().trim().max(max);

/**
 * What a client may send when saving. Drafts may be incomplete (empty texts, no correct answer);
 * completeness is checked separately when publishing. Unknown keys are stripped, so a client
 * cannot set ownerId, status or isCorrect directly.
 */
export const quizInputSchema = z.object({
  title: text(120).min(1, 'Give the quiz a title'),
  description: text(500).default(''),
  questions: z
    .array(
      z.object({
        // Present for questions loaded from the server; new questions have none.
        id: z.uuid().optional(),
        text: text(300),
        timeLimitSeconds: z.number().int().refine((value) => TIME_LIMITS.includes(value), {
          message: `must be one of ${TIME_LIMITS.join(', ')}`,
        }),
        points: z
          .number()
          .int('Use a whole number')
          .min(POINTS.min, `Use ${POINTS.min} to ${POINTS.max} points`)
          .max(POINTS.max, `Use ${POINTS.min} to ${POINTS.max} points`)
          .default(POINTS.default),
        options: z.array(z.object({ text: text(120) })).length(OPTIONS_PER_QUESTION),
        correctIndex: z.number().int().min(0).max(OPTIONS_PER_QUESTION - 1).nullable(),
      }),
    )
    .max(MAX_QUESTIONS),
});

export const quizIdParams = z.object({ quizId: z.uuid() });

/** Problems that stop a quiz from being played, as `{ path, message }`. Empty means publishable. */
export function publishProblems(quiz) {
  const problems = [];
  if (!quiz.title.trim()) problems.push({ path: 'title', message: 'Give the quiz a title' });
  if (quiz.questions.length === 0) problems.push({ path: 'questions', message: 'Add at least one question' });

  quiz.questions.forEach((question, i) => {
    if (!question.text.trim()) problems.push({ path: `questions.${i}.text`, message: 'Write the question' });
    const seen = new Set();
    question.options.forEach((option, j) => {
      const normalized = option.text.trim().toLowerCase();
      if (!normalized) problems.push({ path: `questions.${i}.options.${j}`, message: 'Fill in this answer' });
      else if (seen.has(normalized)) {
        problems.push({ path: `questions.${i}.options.${j}`, message: 'This answer is already used' });
      }
      seen.add(normalized);
    });
    if (question.correctIndex === null || question.correctIndex === undefined) {
      problems.push({ path: `questions.${i}.correctIndex`, message: 'Mark the correct answer' });
    }
  });
  return problems;
}
