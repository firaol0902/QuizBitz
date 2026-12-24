import { describe, expect, it } from 'vitest';
import { toInput } from './quizService';

describe('quiz payload', () => {
  it('sends the correct answer by position and only server-issued question ids', () => {
    const input = toInput({
      title: 'T',
      description: '',
      questions: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          saved: true,
          text: 'Saved?',
          timeLimitSeconds: 30,
          points: 40,
          options: [
            { id: 'a', text: 'A' },
            { id: 'b', text: 'B' },
            { id: 'c', text: 'C' },
            { id: 'd', text: 'D' },
          ],
          correctOptionId: 'c',
        },
        {
          id: 'question-7',
          saved: false,
          text: 'New?',
          timeLimitSeconds: 20,
          points: 10,
          options: [{ id: 'w', text: 'W' }, { id: 'x', text: 'X' }, { id: 'y', text: 'Y' }, { id: 'z', text: 'Z' }],
          correctOptionId: null,
        },
      ],
    });
    expect(input.questions[0]).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      text: 'Saved?',
      timeLimitSeconds: 30,
      points: 40,
      options: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }],
      correctIndex: 2,
    });
    expect(input.questions[1]).not.toHaveProperty('id');
    expect(input.questions[1]?.correctIndex).toBeNull();
  });
});

import { toLocalClock } from './gameService';

describe('clock correction', () => {
  it('moves question deadlines onto this device’s clock', () => {
    const state = {
      gameId: 'g',
      code: '123456',
      quizTitle: 'Q',
      players: [],
      me: null,
      myScore: 0,
      questionCount: 1,
      phase: 'question' as const,
      submitted: false,
      question: { id: 'q', text: 'T', options: [], number: 1, total: 1, points: 10, endsAt: 20_000, durationSeconds: 20 },
      serverTime: 5_000,
    };
    // This device's clock runs 2 s behind the server's.
    const local = toLocalClock(state, 3_000);
    expect(local).not.toHaveProperty('serverTime');
    expect('question' in local && local.question.endsAt).toBe(18_000);
  });

  it('moves the next-question time after feedback onto this device’s clock', () => {
    const state = {
      gameId: 'g', code: '123456', quizTitle: 'Q', questionCount: 2, players: [], me: null, myScore: 10,
      phase: 'feedback' as const, result: 'correct' as const, pointsDelta: 10, number: 1, total: 2,
      nextAt: 7_000, serverTime: 5_000,
    };
    const local = toLocalClock(state, 3_000);
    expect(local.phase === 'feedback' && local.nextAt).toBe(5_000);
  });
});
