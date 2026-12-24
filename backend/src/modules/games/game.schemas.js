import { z } from 'zod';

export const gameIdParams = z.object({ gameId: z.uuid() });
export const createGameSchema = z.object({ quizId: z.uuid() });
export const joinGameSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the six-digit code'),
  // Collapsed whitespace, so "Ada" and "Ada  " are the same name. Rendered as text only.
  nickname: z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'Choose a nickname').max(20, 'Use 20 characters or fewer')),
});

// Socket payloads are validated exactly like HTTP bodies.
export const watchEventSchema = z.object({ gameId: z.uuid() });
// questionId names the question being answered, so a late answer can't land on the next one.
export const answerEventSchema = z.object({ gameId: z.uuid(), questionId: z.uuid(), optionId: z.uuid() });
