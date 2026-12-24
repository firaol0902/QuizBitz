import { act, fireEvent, screen } from '@testing-library/react';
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
    fireEvent.click(await screen.findByRole('button', { name: 'Let’s go' }));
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

  it('shows other refusals, such as a game that already started', async () => {
    gameService.join.mockRejectedValue(new ApiError(409, 'GAME_ALREADY_STARTED', 'This game has already started'));
    renderApp('/join?code=482913');
    fireEvent.click(await screen.findByRole('button', { name: 'Let’s go' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This game has already started');
  });
});

describe('playing', () => {
  const base = { gameId: 'g1', code: '482913', quizTitle: 'Space Race', players: [{ id: 'p1', nickname: '<b>Ada</b>' }], me: { id: 'p1', nickname: '<b>Ada</b>' }, myScore: 0 };
  const question = { id: 'q', text: 'Which planet has the shortest day?', options: ['Earth', 'Jupiter', 'Mars', 'Venus'].map((t, i) => ({ id: `o${i}`, text: t })), number: 1, total: 2, endsAt: Date.now() + 20_000, durationSeconds: 20 };
  const asking = { ...base, phase: 'question', question, answeredCount: 0, myAnswerId: null } as GameState;

  async function open(state: GameState) {
    const double = createSessionDouble(state);
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/play/g1');
    // The connecting screen also has a <main>; wait until it has gone.
    await vi.waitFor(() => expect(screen.queryByText('Joining…')).not.toBeInTheDocument());
    await vi.waitFor(() => expect(screen.queryByText('Checking your session…')).not.toBeInTheDocument());
    return double;
  }

  it('renders nicknames as text, never markup', async () => {
    await open({ ...base, phase: 'lobby' } as GameState);
    expect(screen.getByText(/<b>Ada<\/b>/)).toBeInTheDocument();
  });

  it('sends the chosen answer to the server and locks it once the server confirms', async () => {
    const double = await open(asking);
    expect(screen.getByRole('timer')).toHaveAccessibleName(/^(20|19) seconds left$/);
    fireEvent.click(screen.getByRole('button', { name: /Jupiter/ }));
    expect(double.session.submitAnswer).toHaveBeenCalledWith('o1');
    act(() => double.push({ ...asking, myAnswerId: 'o1' } as GameState));
    expect(screen.getByText(/locked in/)).toBeInTheDocument();
    screen.getAllByRole('button').forEach((button) => expect(button).toBeDisabled());
  });

  it('shows why an answer was refused and lets the player try again', async () => {
    const double = await open(asking);
    double.session.submitAnswer.mockRejectedValueOnce(new ApiError(0, 'QUESTION_CLOSED', 'This question is no longer open'));
    fireEvent.click(screen.getByRole('button', { name: /Mars/ }));
    expect(await screen.findByText('This question is no longer open')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mars/ })).toBeEnabled();
  });

  it('shows the result the server sent at the reveal', async () => {
    await open({ ...base, myScore: 940, phase: 'reveal', question, correctOptionId: 'o1', answerCounts: {}, myAnswerId: 'o1', myPoints: 940 } as GameState);
    expect(screen.getByRole('heading', { name: 'Correct!' })).toBeInTheDocument();
    expect(screen.getByText('+940 points')).toBeInTheDocument();
  });

  it('says time is up when no answer was recorded', async () => {
    await open({ ...base, phase: 'reveal', question, correctOptionId: 'o1', answerCounts: {}, myAnswerId: null, myPoints: 0 } as GameState);
    expect(screen.getByRole('heading', { name: 'Time’s up' })).toBeInTheDocument();
  });

  it('shows the final podium with a link to the saved results', async () => {
    await open({ ...base, phase: 'podium', leaderboard: [{ playerId: 'p1', nickname: 'Ada', score: 940, rank: 1 }] } as GameState);
    expect(screen.getByText('You finished in place 1 with 940 points')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Full results' })).toHaveAttribute('href', '/games/g1/results');
  });

  it('tells players when the host ends the game, and when the connection drops', async () => {
    const double = await open({ ...base, phase: 'lobby' } as GameState);
    act(() => double.setStatus('reconnecting'));
    expect(screen.getByText(/reconnecting/i)).toBeInTheDocument();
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

  it('shows saved results with the player highlighted', async () => {
    gameService.results.mockResolvedValue({
      game: { id: 'g1', code: '1', quizTitle: 'Space Race', startedAt: null, endedAt: '2026-12-24T10:20:00Z', questionCount: 5, viewerIsHost: false },
      results: [
        { playerId: 'p2', nickname: 'Bob', rank: 1, score: 5000, correctCount: 5, isMe: false },
        { playerId: 'p1', nickname: 'Ada', rank: 2, score: 4200, correctCount: 4, isMe: true },
      ],
    });
    renderApp('/games/g1/results');
    expect(await screen.findByText('Ada (you)')).toBeInTheDocument();
    expect(screen.getByText('4 of 5')).toBeInTheDocument();
  });
});
