import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/apiClient';
import { PLAYER, createSessionDouble, gameService, resetDoubles, signInAs } from '../../test/doubles';
import { renderApp } from '../../test/renderApp';
import type { GameState } from '../../types/game';

vi.mock('../../services', async () => (await import('../../test/doubles')).servicesModule);
vi.mock('../../services/authService', async () => (await import('../../test/doubles')).authModule);

beforeEach(async () => {
  resetDoubles();
  await signInAs(PLAYER);
});

describe('joining', () => {
  it('validates the code and nickname before calling the server', async () => {
    renderApp('/join');
    fireEvent.change(await screen.findByLabelText('Nickname'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Let’s go' }));
    expect(screen.getByText(/six-digit code/)).toBeInTheDocument();
    expect(screen.getByText('Choose a nickname')).toBeInTheDocument();
    expect(gameService.join).not.toHaveBeenCalled();
  });

  it('keeps only digits, pre-fills the code from the join link and the nickname from the account', async () => {
    renderApp('/join?code=123456');
    const code = await screen.findByLabelText('Game code');
    expect(code).toHaveValue('123456');
    fireEvent.change(code, { target: { value: '98a7 6543210' } });
    expect(code).toHaveValue('987654');
    expect(screen.getByLabelText('Nickname')).toHaveValue('Ada');
  });

  it('joins the real game and opens it', async () => {
    gameService.join.mockResolvedValue({ gameId: 'g1' });
    gameService.connect.mockReturnValue(new Promise(() => {}));
    renderApp('/join?code=482913');
    // The nickname is pre-filled from the signed-in account once it has loaded; submitting
    // before that would (correctly) fail validation.
    expect(await screen.findByLabelText('Nickname')).toHaveValue('Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Let’s go' }));
    expect(await screen.findByText('Joining…', { selector: '[role=status]' })).toBeInTheDocument();
    expect(gameService.join).toHaveBeenCalledWith('482913', 'Ada');
    expect(gameService.connect).toHaveBeenCalledWith('g1');
  });

  it.each([
    ['GAME_NOT_FOUND', 'No game found with that code', 'Game code'],
    ['NICKNAME_TAKEN', 'Someone in this game already has that nickname', 'Nickname'],
  ])('shows %s on the right field', async (code, message, field) => {
    gameService.join.mockRejectedValue(new ApiError(409, code, message));
    renderApp('/join?code=482913');
    fireEvent.click(await screen.findByRole('button', { name: 'Let’s go' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(field)).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains that a player hosting a room cannot join another one', async () => {
    gameService.join.mockRejectedValue(new ApiError(409, 'ALREADY_HOSTING', 'You are already hosting an open game. End it before you host or join another.'));
    renderApp('/join?code=482913');
    fireEvent.click(await screen.findByRole('button', { name: 'Let’s go' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are already hosting an open game');
  });

  it('shows other refusals, such as a game that already started', async () => {
    gameService.join.mockRejectedValue(new ApiError(409, 'GAME_ALREADY_STARTED', 'This game has already started'));
    renderApp('/join?code=482913');
    fireEvent.click(await screen.findByRole('button', { name: 'Let’s go' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This game has already started');
  });
});

describe('playing', () => {
  const base = { gameId: 'g1', code: '482913', quizTitle: 'Space Race', questionCount: 2, players: [{ id: 'p1', nickname: '<b>Ada</b>' }], me: { id: 'p1', nickname: '<b>Ada</b>' }, myScore: 0 };
  const question = { id: 'q', text: 'Which planet has the shortest day?', options: ['Earth', 'Jupiter', 'Mars', 'Venus'].map((t, i) => ({ id: `o${i}`, text: t })), number: 1, total: 2, points: 30, endsAt: Date.now() + 20_000, durationSeconds: 20 };
  const asking = { ...base, phase: 'question', question, submitted: false } as GameState;
  const feedback = (result: string, pointsDelta: number, myScore: number, number = 1) =>
    ({ ...base, myScore, phase: 'feedback', result, pointsDelta, number, total: 2, nextAt: Date.now() + 2000 }) as GameState;

  async function open(state: GameState) {
    const double = createSessionDouble(state);
    gameService.connect.mockResolvedValue(double.session);
    // Wait until the game screen has rendered from the session, not merely until the loading
    // screens are gone (there is a moment between them when neither is shown).
    let rendered = false;
    const getState = double.session.getState;
    double.session.getState = () => {
      rendered = true;
      return getState();
    };
    renderApp('/play/g1');
    await vi.waitFor(() => {
      expect(rendered).toBe(true);
      expect(screen.queryByText('Joining…')).not.toBeInTheDocument();
      expect(screen.queryByText('Checking your session…')).not.toBeInTheDocument();
    });
    return double;
  }

  it('renders nicknames as text, never markup', async () => {
    await open({ ...base, phase: 'lobby' } as GameState);
    expect(screen.getByText(/<b>Ada<\/b>/)).toBeInTheDocument();
  });

  it('lets a player leave the lobby, freeing them to join another game', async () => {
    await open({ ...base, phase: 'lobby' } as GameState);
    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
    await vi.waitFor(() => expect(gameService.leave).toHaveBeenCalledWith('g1'));
    expect(await screen.findByRole('link', { name: 'Enter the Class room' })).toBeInTheDocument();
  });

  it('shows why leaving was refused', async () => {
    gameService.leave.mockRejectedValue(new ApiError(409, 'GAME_ALREADY_STARTED', 'You can only leave before the game starts'));
    await open({ ...base, phase: 'lobby' } as GameState);
    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You can only leave before the game starts');
  });

  it('shows what the question is worth, sends the answer for that question, and locks it', async () => {
    const double = await open(asking);
    // Counts down from the server's 20-second deadline; a slow test run may already be a few
    // seconds in, so accept anything from 10 to 20 rather than exactly 20 or 19.
    expect(screen.getByRole('timer')).toHaveAccessibleName(/^(1\d|20) seconds left$/);
    expect(screen.getByText('Worth 30 points')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Jupiter/ }));
    expect(double.session.submitAnswer).toHaveBeenCalledWith('q', 'o1');
    act(() => double.push({ ...asking, submitted: true } as GameState));
    expect(await screen.findByText(/locked in/)).toBeInTheDocument();
    screen.getAllByRole('button').forEach((button) => expect(button).toBeDisabled());
  });

  it('shows why an answer was refused and lets the player try again', async () => {
    const double = await open(asking);
    double.session.submitAnswer.mockRejectedValueOnce(new ApiError(0, 'QUESTION_CLOSED', 'This question is no longer open'));
    fireEvent.click(screen.getByRole('button', { name: /Mars/ }));
    expect(await screen.findByText('This question is no longer open')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mars/ })).toBeEnabled();
  });

  it('says the answer was right with the question’s points, without revealing any option', async () => {
    await open(feedback('correct', 30, 30));
    expect(screen.getByRole('heading', { name: 'Correct!' })).toBeInTheDocument();
    expect(screen.getByText('+30 points')).toBeInTheDocument();
    expect(screen.getByText('Score: 30')).toBeInTheDocument();
    expect(screen.getByText('Question 2 of 2 is next.')).toBeInTheDocument();
    expect(screen.queryByText('Correct answer')).not.toBeInTheDocument();
  });

  it.each([
    ['wrong', -10, 'Not this time', '−10 points'],
    ['timeout', -10, 'Time’s up', '−10 points'],
    ['wrong', 0, 'Not this time', '0 points'],
  ])('shows a %s answer costing %i', async (result, delta, heading, points) => {
    await open(feedback(result, delta, 20));
    expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.getByText(points)).toBeInTheDocument();
  });

  it('moves straight on to the next question the server opens', async () => {
    const double = await open(feedback('correct', 30, 30));
    act(() => double.push({ ...asking, myScore: 30, question: { ...question, id: 'q2', number: 2, text: 'Which planet is red?', points: 15 } } as GameState));
    expect(await screen.findByText('Which planet is red?')).toBeInTheDocument();
    expect(screen.getByText('Worth 15 points')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mars/ })).toBeEnabled();
  });

  it('waits for the others after the last question', async () => {
    await open({ ...base, myScore: 45, phase: 'finished', finishedCount: 1, playerCount: 3 } as GameState);
    expect(screen.getByRole('heading', { name: 'All done!' })).toBeInTheDocument();
    expect(screen.getByText('Your score: 45')).toBeInTheDocument();
    expect(screen.getByText(/1 of 3 players finished/)).toBeInTheDocument();
  });

  it('shows the final podium with a link to the saved results', async () => {
    await open({ ...base, phase: 'podium', leaderboard: [{ playerId: 'p1', nickname: 'Ada', score: 940, rank: 1 }] } as GameState);
    expect(screen.getByText('You finished in place 1 with 940 points')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Full results' })).toHaveAttribute('href', '/games/g1/results');
  });

  it('tells players when the host ends the game, and when the connection drops', async () => {
    const double = await open({ ...base, phase: 'lobby' } as GameState);
    act(() => double.setStatus('reconnecting'));
    expect(await screen.findByText(/reconnecting/i)).toBeInTheDocument();
    act(() => double.push({ ...base, phase: 'cancelled' } as GameState));
    expect(screen.getByRole('heading', { name: 'Game ended' })).toBeInTheDocument();
  });

  it('reports a game the player has not joined', async () => {
    gameService.connect.mockRejectedValue(new ApiError(0, 'NOT_IN_GAME', 'Join this game first'));
    renderApp('/play/g1');
    expect(await screen.findByText('Join this game first')).toBeInTheDocument();
  });
});

describe('history', () => {
  it('lists the player’s real games with links to results', async () => {
    gameService.myGames.mockResolvedValue([
      { gameId: 'g1', code: '1', quizTitle: 'Space Race', status: 'finished', nickname: 'Ada', playerCount: 8, joinedAt: '2026-12-24T10:00:00Z', endedAt: '2026-12-24T10:20:00Z', rank: 2, score: 4200, correctCount: 4 },
    ]);
    renderApp('/me/games');
    expect(await screen.findByText('Place 2 · 4,200 pts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Results' })).toHaveAttribute('href', '/games/g1/results');
  });

  describe('saved results', () => {
    const entries = [
      { playerId: 'p2', nickname: 'Bob', rank: 1, score: 5000 },
      { playerId: 'p1', nickname: 'Ada', rank: 2, score: 4200 },
    ];
    beforeEach(() => {
      gameService.results.mockResolvedValue({
        game: { id: 'g1', code: '1', quizTitle: 'Space Race', startedAt: null, endedAt: '2026-12-24T10:20:00Z', questionCount: 5, viewerIsHost: false },
        results: [
          { playerId: 'p2', nickname: 'Bob', rank: 1, score: 5000, correctCount: 5, isMe: false },
          { playerId: 'p1', nickname: 'Ada', rank: 2, score: 4200, correctCount: 4, isMe: true },
        ],
        questions: [
          {
            id: 'q1',
            number: 1,
            text: 'Which planet is red?',
            points: 30,
            correctOptionId: 'o2',
            options: [
              { id: 'o1', text: 'Venus', chosenCount: 1 },
              { id: 'o2', text: 'Mars', chosenCount: 1 },
            ],
            timedOutCount: 0,
            mine: { optionId: 'o1', isCorrect: false, pointsAwarded: -10 },
          },
        ],
      });
    });

    it('ranks players from the cached leaderboard, with the player highlighted', async () => {
      gameService.leaderboard.mockResolvedValue({ entries, cache: { status: 'HIT', ttlSeconds: 3500 } });
      renderApp('/games/g1/results');
      expect(await screen.findByText('Ada (you)')).toBeInTheDocument();
      expect(gameService.leaderboard).toHaveBeenCalledWith('g1');
      expect(screen.getByText('4 of 5')).toBeInTheDocument();
      const rows = screen.getAllByRole('row').slice(1);
      expect(rows.map((row) => row.textContent)).toEqual(['1Bob5 of 55,000', '2Ada (you)4 of 54,200']);
    });

    it.each([
      ['HIT', 3500, 'Cache HIT', 'served from Redis', 'expires in 3,500 seconds'],
      ['MISS', 3600, 'Cache MISS', 'computed from PostgreSQL and stored in Redis', 'expires in 3,600 seconds'],
      ['BYPASS', null, 'Cache unavailable', 'Redis could not be reached', null],
    ] as const)('shows the cache status the server reported: %s', async (status, ttlSeconds, label, detail, expiry) => {
      gameService.leaderboard.mockResolvedValue({ entries, cache: { status, ttlSeconds } });
      renderApp('/games/g1/results');
      const badge = await screen.findByRole('status', { name: 'Leaderboard cache status' });
      expect(badge).toHaveTextContent(label);
      expect(badge).toHaveTextContent(detail);
      if (expiry) expect(badge).toHaveTextContent(expiry);
      else expect(badge).not.toHaveTextContent('expires');
    });

    it('reveals each question’s correct answer and the player’s own answer and points', async () => {
      gameService.leaderboard.mockResolvedValue({ entries, cache: { status: 'HIT', ttlSeconds: 3500 } });
      renderApp('/games/g1/results');
      const review = await screen.findByRole('region', { name: 'Answers' });
      expect(within(review).getByText('Question 1 · 30 points')).toBeInTheDocument();
      expect(within(review).getByText(/Mars ✓ correct answer/)).toBeInTheDocument();
      expect(within(review).getByText('You answered “Venus” · wrong · −10 points')).toBeInTheDocument();
    });

    it('asks the server again, showing the new status, when rankings are reloaded', async () => {
      gameService.leaderboard
        .mockResolvedValueOnce({ entries, cache: { status: 'MISS', ttlSeconds: 3600 } })
        .mockResolvedValueOnce({ entries, cache: { status: 'HIT', ttlSeconds: 3599 } });
      renderApp('/games/g1/results');
      expect(await screen.findByText('Cache MISS')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Load rankings again' }));
      expect(await screen.findByText('Cache HIT')).toBeInTheDocument();
      expect(gameService.leaderboard).toHaveBeenCalledTimes(2);
    });

    it('reports a leaderboard that cannot be loaded instead of showing an empty ranking', async () => {
      const { ApiError } = await import('../../lib/apiClient');
      gameService.leaderboard.mockRejectedValue(new ApiError(404, 'GAME_NOT_FOUND', 'Game not found'));
      renderApp('/games/g1/results');
      expect(await screen.findByText('Game not found')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });
  });
});
