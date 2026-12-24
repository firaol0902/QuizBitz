import { apiRequest } from '../lib/apiClient';
import type { Quiz, QuizDraft, QuizSummary } from '../types/quiz';
import type { QuizService } from './contracts';

interface QuizDto {
  id: string;
  title: string;
  description: string;
  status: Quiz['status'];
  updatedAt: string;
  questions: {
    id: string;
    text: string;
    timeLimitSeconds: number;
    points: number;
    options: { id: string; text: string }[];
    correctIndex: number | null;
  }[];
}

function fromDto(dto: QuizDto): Quiz {
  return {
    ...dto,
    questions: dto.questions.map((question) => ({
      id: question.id,
      saved: true,
      text: question.text,
      timeLimitSeconds: question.timeLimitSeconds,
      points: question.points,
      options: question.options,
      correctOptionId: question.correctIndex === null ? null : (question.options[question.correctIndex]?.id ?? null),
    })),
  };
}

/** The API identifies the correct answer by position and only accepts ids it issued. */
export function toInput(draft: QuizDraft) {
  return {
    title: draft.title,
    description: draft.description,
    questions: draft.questions.map((question) => {
      const correctIndex = question.options.findIndex((option) => option.id === question.correctOptionId);
      return {
        ...(question.saved ? { id: question.id } : {}),
        text: question.text,
        timeLimitSeconds: question.timeLimitSeconds,
        points: question.points,
        options: question.options.map((option) => ({ text: option.text })),
        correctIndex: correctIndex === -1 ? null : correctIndex,
      };
    }),
  };
}

export const httpQuizService: QuizService = {
  list: () => apiRequest<QuizSummary[]>('/api/quizzes'),
  get: async (id) => fromDto(await apiRequest<QuizDto>(`/api/quizzes/${encodeURIComponent(id)}`)),
  create: async (draft) => fromDto(await apiRequest<QuizDto>('/api/quizzes', { method: 'POST', body: toInput(draft) })),
  update: async (id, draft) =>
    fromDto(await apiRequest<QuizDto>(`/api/quizzes/${encodeURIComponent(id)}`, { method: 'PUT', body: toInput(draft) })),
  publish: async (id) => fromDto(await apiRequest<QuizDto>(`/api/quizzes/${encodeURIComponent(id)}/publish`, { method: 'POST' })),
  unpublish: async (id) =>
    fromDto(await apiRequest<QuizDto>(`/api/quizzes/${encodeURIComponent(id)}/unpublish`, { method: 'POST' })),
  remove: (id) => apiRequest<{ archived: boolean }>(`/api/quizzes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
