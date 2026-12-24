import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/apiClient';
import { ADMIN, createSessionDouble, gameService, quizService, resetDoubles, signInAs } from '../../test/doubles';
import { renderApp } from '../../test/renderApp';
import type { GameState } from '../../types/game';

vi.mock('../../services', async () => (await import('../../test/doubles')).servicesModule);
vi.mock('../../services/authService', async () => (await import('../../test/doubles')).authModule);

const emptyOverview = { stats: { quizCount: 0, publishedCount: 0, gamesFinished: 0, uniquePlayers: 0 }, liveGames: [], recentGames: [] };
const summary = (overrides: object) => ({
  id: 'q1',
  title: 'Space Race',
  description: 'Planets',
  status: 'draft',
  questionCount: 3,
  gameCount: 0,
  updatedAt: '2026-12-20T10:00:00Z',
  ...overrides,
});

beforeEach(async () => {
  resetDoubles();
  await signInAs(ADMIN);
  gameService.hostOverview.mockResolvedValue(emptyOverview);
});

describe('host dashboard', () => {
  it('shows an empty state with a way to create the first quiz', async () => {
    quizService.list.mockResolvedValue([]);
    renderApp('/host');
    expect(await screen.findByText('No quizzes yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create your first quiz' })).toHaveAttribute('href', '/host/quizzes/new');
  });

  it('shows real statistics and lets only published quizzes be hosted', async () => {
    gameService.hostOverview.mockResolvedValue({ ...emptyOverview, stats: { quizCount: 2, publishedCount: 1, gamesFinished: 4, uniquePlayers: 17 } });
    quizService.list.mockResolvedValue([summary({}), summary({ id: 'q2', title: 'Web', status: 'published' })]);
    renderApp('/host');
    expect(await screen.findByText('17')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Host Space Race' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Host Web' })).toBeEnabled();
  });

  it('creates a real game and opens the host screen', async () => {
    quizService.list.mockResolvedValue([summary({ status: 'published' })]);
    gameService.create.mockResolvedValue({ gameId: 'g1', code: '123456' });
    gameService.connect.mockReturnValue(new Promise(() => {}));
    renderApp('/host');
    fireEvent.click(await screen.findByRole('button', { name: 'Host Space Race' }));
    expect(await screen.findByText('Connecting to the game…')).toBeInTheDocument();
    expect(gameService.create).toHaveBeenCalledWith('q1');
    expect(gameService.connect).toHaveBeenCalledWith('g1');
  });

  it('publishes through the API and shows the server’s refusal', async () => {
    quizService.list.mockResolvedValue([summary({})]);
    quizService.publish.mockRejectedValue(new ApiError(422, 'QUIZ_INCOMPLETE', 'Finish the quiz before publishing it.'));
    renderApp('/host');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish Space Race' }));
    expect(await screen.findByText('Finish the quiz before publishing it.')).toBeInTheDocument();
  });

  it('deletes only after confirmation and says when history was kept', async () => {
    quizService.list.mockResolvedValue([summary({})]);
    quizService.remove.mockResolvedValue({ archived: true });
    renderApp('/host');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Space Race' }));
    expect(quizService.remove).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete quiz' }));
    expect(await screen.findByText(/past game results are kept/)).toBeInTheDocument();
    expect(quizService.remove).toHaveBeenCalledWith('q1');
  });

  it('shows a delete refusal from the server in the dialog', async () => {
    quizService.list.mockResolvedValue([summary({})]);
    quizService.remove.mockRejectedValue(new ApiError(409, 'QUIZ_IN_PLAY', 'This quiz is being played right now. End the game first.'));
    renderApp('/host');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Space Race' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete quiz' }));
    expect(await within(screen.getByRole('dialog')).findByText(/being played right now/)).toBeInTheDocument();
  });

  it('reports a failed load instead of showing an empty list', async () => {
    quizService.list.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong'));
    renderApp('/host');
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText('No quizzes yet')).not.toBeInTheDocument();
  });
});

describe('quiz builder', () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const savedQuiz = (status: string) => ({ id: 'new-id', status, title: 'My quiz', description: '', updatedAt: '', questions: [] });

  beforeEach(() => {
    quizService.list.mockResolvedValue([]);
  });

  it('saves a draft that only has a title', async () => {
    quizService.create.mockResolvedValue(savedQuiz('draft'));
    renderApp('/host/quizzes/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Save draft' }));
    expect(screen.getByText('Give the quiz a title')).toBeInTheDocument();
    expect(quizService.create).not.toHaveBeenCalled();

    type('Title', 'My quiz');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('heading', { name: 'Your quizzes' })).toBeInTheDocument();
    const [draft] = quizService.create.mock.calls[0]!;
    expect(draft.title).toBe('My quiz');
    expect(quizService.publish).not.toHaveBeenCalled();
  });

  it('requires a complete quiz to publish, then creates and publishes it', async () => {
    quizService.create.mockResolvedValue(savedQuiz('draft'));
    quizService.publish.mockResolvedValue(savedQuiz('published'));
    renderApp('/host/quizzes/new');
    await screen.findByLabelText('Title');
    type('Title', 'My quiz');
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    expect(screen.getByText('Mark the correct answer')).toBeInTheDocument();

    type('Question text', 'One plus one?');
    ['1', '2', '3', '4'].forEach((value, i) => type(`Answer ${i + 1}`, value));
    fireEvent.click(screen.getByRole('radio', { name: 'Answer 2 is correct' }));
    fireEvent.change(screen.getByLabelText('Time to answer'), { target: { value: '30' } });
    expect(screen.getByLabelText('Points for a correct answer')).toHaveValue(10);
    type('Points for a correct answer', '50');
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));

    expect(await screen.findByRole('heading', { name: 'Your quizzes' })).toBeInTheDocument();
    const [draft] = quizService.create.mock.calls[0]!;
    expect(draft.questions[0]).toMatchObject({ text: 'One plus one?', timeLimitSeconds: 30, points: 50 });
    expect(draft.questions[0].correctOptionId).toBe(draft.questions[0].options[1].id);
    expect(quizService.publish).toHaveBeenCalledWith('new-id');
  });

  it.each(['0', '101', '2.5', ''])('refuses %j points before calling the server', async (points) => {
    renderApp('/host/quizzes/new');
    await screen.findByLabelText('Title');
    type('Title', 'My quiz');
    type('Points for a correct answer', points);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(screen.getByText('Use a whole number from 1 to 100')).toBeInTheDocument();
    expect(screen.getByLabelText('Points for a correct answer')).toHaveAttribute('aria-invalid', 'true');
    expect(quizService.create).not.toHaveBeenCalled();
  });

  it('shows the server’s validation errors on the matching fields and stays on the page', async () => {
    quizService.get.mockResolvedValue({
      id: 'q1',
      status: 'published',
      title: 'Live quiz',
      description: '',
      updatedAt: '',
      questions: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          saved: true,
          text: 'Q?',
          timeLimitSeconds: 20,
          points: 10,
          options: ['a', 'b', 'c', 'd'].map((t, i) => ({ id: `o${i}`, text: t })),
          correctOptionId: 'o0',
        },
      ],
    });
    quizService.update.mockRejectedValue(
      new ApiError(422, 'QUIZ_INCOMPLETE', 'A published quiz must stay complete.', [{ path: 'questions.0.options.2', message: 'Too similar' }]),
    );
    renderApp('/host/quizzes/q1');
    fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Too similar')).toBeInTheDocument();
    expect(screen.getByText('A published quiz must stay complete.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Edit quiz' })).toBeInTheDocument();
  });
});

describe('hosting a live game', () => {
  const base = { gameId: 'g1', code: '482913', quizTitle: 'Space Race', questionCount: 2, me: null, myScore: 0 };
  const hostQuestion = (number: number, text: string, points: number) => ({
    id: `q${number}`,
    number,
    text,
    points,
    durationSeconds: 20,
    correctOptionId: `q${number}o1`,
    options: ['Earth', 'Jupiter', 'Mars', 'Venus'].map((t, i) => ({ id: `q${number}o${i}`, text: t, count: i === 1 ? 1 : 0 })),
    answered: 1,
    correct: 1,
    timedOut: 0,
  });
  const running = {
    ...base,
    phase: 'running',
    players: [{ id: 'p1', nickname: 'Ada', connected: true }, { id: 'p2', nickname: 'Bob', connected: false }],
    progress: [
      { id: 'p2', nickname: 'Bob', connected: false, score: 0, rank: 2, completed: 0, finished: false },
      { id: 'p1', nickname: 'Ada', connected: true, score: 30, rank: 1, completed: 2, finished: true },
    ],
    leaderboard: [],
    questions: [hostQuestion(1, 'Which planet spins fastest?', 30), hostQuestion(2, 'Which planet is red?', 15)],
    finishedCount: 1,
  } as GameState;

  it('shows players as they join and starts the game on the server', async () => {
    const double = createSessionDouble({ ...base, phase: 'lobby', players: [] } as GameState);
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/host/games/g1');

    expect(await screen.findByLabelText('Game code 4 8 2 9 1 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start game' })).toBeDisabled();
    act(() => double.push({ ...base, phase: 'lobby', players: [{ id: 'p1', nickname: 'Ada', connected: true }] } as GameState));
    // The page may still be subscribing to the session when this update arrives; it applies the
    // update once subscribed, so wait for it rather than checking synchronously.
    expect(await screen.findByText('1 player ready')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start game' }));
    expect(double.session.start).toHaveBeenCalledOnce();
    act(() => double.push(running));
    expect(await screen.findByText('1 of 2 players finished')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start game' })).not.toBeInTheDocument();
  });

  it('shows each player’s progress and score, best first', async () => {
    gameService.connect.mockResolvedValue(createSessionDouble(running).session);
    renderApp('/host/games/g1');
    const table = await screen.findByRole('region', { name: 'Player progress' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual(['1AdaFinished30', '2Bob(offline)0 of 20']);
  });

  it('previews every question with its answer and points, moving forward and back without affecting players', async () => {
    const double = createSessionDouble(running);
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/host/games/g1');
    const preview = await screen.findByRole('region', { name: 'Question preview' });
    expect(within(preview).getByText('Which planet spins fastest?')).toBeInTheDocument();
    expect(within(preview).getByText(/30 points/)).toBeInTheDocument();
    expect(within(preview).getByText('Correct answer')).toBeInTheDocument();
    expect(within(preview).getByRole('button', { name: 'Previous' })).toBeDisabled();

    fireEvent.click(within(preview).getByRole('button', { name: 'Next' }));
    expect(within(preview).getByText('Which planet is red?')).toBeInTheDocument();
    expect(within(preview).getByText(/15 points/)).toBeInTheDocument();
    expect(within(preview).getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.click(within(preview).getByRole('button', { name: 'Previous' }));
    expect(within(preview).getByText('Which planet spins fastest?')).toBeInTheDocument();

    // Previewing is local to the host's screen: nothing is sent to the server.
    expect(double.session.start).not.toHaveBeenCalled();
    expect(double.session.end).not.toHaveBeenCalled();
  });

  it('finishes a running game with the scores so far, after confirmation', async () => {
    const double = createSessionDouble(running);
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/host/games/g1');
    fireEvent.click(await screen.findByRole('button', { name: 'End game' }));
    expect(within(screen.getByRole('dialog')).getByText(/Scores so far become the final results/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End game' }));
    await vi.waitFor(() => expect(double.session.end).toHaveBeenCalledOnce());
  });

  it('shows the server’s reason when an action is refused', async () => {
    const double = createSessionDouble({ ...base, phase: 'lobby', players: [{ id: 'p1', nickname: 'Ada' }] } as GameState);
    double.session.start.mockRejectedValue(new ApiError(0, 'NOT_GAME_HOST', 'Only the host can control this game'));
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/host/games/g1');
    fireEvent.click(await screen.findByRole('button', { name: 'Start game' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the host can control this game');
  });

  it('ends the game only after confirmation', async () => {
    const double = createSessionDouble({ ...base, phase: 'lobby', players: [] } as GameState);
    gameService.connect.mockResolvedValue(double.session);
    renderApp('/host/games/g1');
    fireEvent.click(await screen.findByRole('button', { name: 'End game' }));
    expect(double.session.end).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End game' }));
    await vi.waitFor(() => expect(double.session.end).toHaveBeenCalledOnce());
  });

  it('reports a game the host cannot open', async () => {
    gameService.connect.mockRejectedValue(new ApiError(0, 'NOT_GAME_HOST', 'Only the host can control this game'));
    renderApp('/host/games/g1');
    expect(await screen.findByText('Only the host can control this game')).toBeInTheDocument();
  });
});
