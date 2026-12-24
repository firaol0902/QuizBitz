import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { gameService, quizService } from '../../services';
import type { QuizSummary } from '../../types/quiz';
import { formatDateTime, formatGameCode, formatNumber } from '../../utils/format';
import { StatTile } from '../admin/StatTile';

export function HostDashboardPage() {
  const navigate = useNavigate();
  const loadQuizzes = useCallback(() => quizService.list(), []);
  const loadOverview = useCallback(() => gameService.hostOverview(), []);
  const quizzes = useAsync(loadQuizzes);
  const overview = useAsync(loadOverview);
  const [deleting, setDeleting] = useState<QuizSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reloadAll = () => {
    quizzes.reload();
    overview.reload();
  };

  async function run(quizId: string, action: () => Promise<unknown>) {
    setBusyId(quizId);
    setActionError(null);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  const host = (quiz: QuizSummary) =>
    run(quiz.id, async () => {
      const { gameId } = await gameService.create(quiz.id);
      await navigate(`/host/games/${gameId}`);
    });

  const togglePublished = (quiz: QuizSummary) =>
    run(quiz.id, async () => {
      await (quiz.status === 'published' ? quizService.unpublish(quiz.id) : quizService.publish(quiz.id));
      reloadAll();
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Your quizzes"
        description="Publish a quiz, then host it on the big screen."
        action={
          <ButtonLink to="/host/quizzes/new" variant="accent">
            New quiz
          </ButtonLink>
        }
      />

      {overview.state.status === 'success' && (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Quizzes" value={formatNumber(overview.state.data.stats.quizCount)} />
          <StatTile label="Published" value={formatNumber(overview.state.data.stats.publishedCount)} />
          <StatTile label="Games played" value={formatNumber(overview.state.data.stats.gamesFinished)} />
          <StatTile label="Players reached" value={formatNumber(overview.state.data.stats.uniquePlayers)} />
        </dl>
      )}
      {overview.state.status === 'error' && (
        <ErrorMessage onRetry={overview.reload}>Your game statistics could not be loaded.</ErrorMessage>
      )}

      {overview.state.status === 'success' && overview.state.data.liveGames.length > 0 && (
        <section aria-labelledby="live-games" className="flex flex-col gap-3">
          <h2 id="live-games" className="text-2xl font-black">
            Live now
          </h2>
          <ul className="grid gap-3 md:grid-cols-2">
            {overview.state.data.liveGames.map((game) => (
              <li key={game.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-black wrap-anywhere">{game.quizTitle}</p>
                    <p className="text-sm text-muted">
                      Code {formatGameCode(game.code)} · {game.playerCount}{' '}
                      {game.playerCount === 1 ? 'player' : 'players'} ·{' '}
                      {game.status === 'lobby' ? 'In the lobby' : 'In progress'}
                    </p>
                  </div>
                  <ButtonLink to={`/host/games/${game.id}`} aria-label={`Open game ${game.code}`}>
                    Open
                  </ButtonLink>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      {actionError && (
        <p role="alert" className="text-danger">
          {actionError}
        </p>
      )}
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}

      {quizzes.state.status === 'loading' && <LoadingIndicator />}
      {quizzes.state.status === 'error' && (
        <ErrorMessage onRetry={quizzes.reload}>{errorMessage(quizzes.state.error, 'Your quizzes could not be loaded.')}</ErrorMessage>
      )}
      {quizzes.state.status === 'success' && quizzes.state.data.length === 0 && (
        <Card className="flex flex-col items-center gap-4 text-center">
          <p className="text-xl font-black">No quizzes yet</p>
          <p className="text-muted">Create your first quiz, publish it, and host a game.</p>
          <ButtonLink to="/host/quizzes/new" variant="accent">
            Create your first quiz
          </ButtonLink>
        </Card>
      )}
      {quizzes.state.status === 'success' && quizzes.state.data.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2">
          {quizzes.state.data.map((quiz) => {
            const published = quiz.status === 'published';
            const busy = busyId === quiz.id;
            return (
              <li key={quiz.id}>
                <Card className="flex h-full flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-2xl font-black wrap-anywhere">{quiz.title}</h2>
                    <StatusBadge tone={published ? 'success' : 'neutral'}>{published ? 'Published' : 'Draft'}</StatusBadge>
                  </div>
                  {quiz.description && <p className="text-muted wrap-anywhere">{quiz.description}</p>}
                  <p className="text-sm text-muted">
                    {quiz.questionCount} {quiz.questionCount === 1 ? 'question' : 'questions'}
                    {quiz.gameCount > 0 && `, played ${quiz.gameCount} ${quiz.gameCount === 1 ? 'time' : 'times'}`}, updated{' '}
                    {formatDateTime(quiz.updatedAt)}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-3 pt-2">
                    <Button
                      disabled={!published || busy}
                      title={published ? undefined : 'Publish the quiz to host it'}
                      aria-label={`Host ${quiz.title}`}
                      onClick={() => void host(quiz)}
                    >
                      Host
                    </Button>
                    <ButtonLink to={`/host/quizzes/${quiz.id}`} variant="secondary" aria-label={`Edit ${quiz.title}`}>
                      Edit
                    </ButtonLink>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={`${published ? 'Unpublish' : 'Publish'} ${quiz.title}`}
                      onClick={() => void togglePublished(quiz)}
                    >
                      {published ? 'Unpublish' : 'Publish'}
                    </Button>
                    <Button variant="secondary" disabled={busy} aria-label={`Delete ${quiz.title}`} onClick={() => setDeleting(quiz)}>
                      Delete
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {overview.state.status === 'success' && overview.state.data.recentGames.length > 0 && (
        <section aria-labelledby="recent-games" className="flex flex-col gap-3">
          <h2 id="recent-games" className="text-2xl font-black">
            Recent games
          </h2>
          <ul className="flex flex-col gap-2">
            {overview.state.data.recentGames.map((game) => (
              <li key={game.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="font-bold wrap-anywhere">{game.quizTitle}</p>
                    <p className="text-sm text-muted">
                      {game.endedAt ? formatDateTime(game.endedAt) : ''} · {game.playerCount}{' '}
                      {game.playerCount === 1 ? 'player' : 'players'}
                      {game.status === 'cancelled' ? ' · ended early' : game.winners.length > 0 && ` · won by ${game.winners.join(', ')}`}
                    </p>
                  </div>
                  {game.status === 'finished' && (
                    <Link to={`/games/${game.id}/results`} className="font-bold text-sun underline">
                      Results
                    </Link>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this quiz?"
          confirmLabel="Delete quiz"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const { archived } = await quizService.remove(deleting.id);
            setNotice(
              archived
                ? `“${deleting.title}” was removed from your list. Its past game results are kept.`
                : `“${deleting.title}” was deleted.`,
            );
            reloadAll();
          }}
        >
          “{deleting.title}” and its questions will be removed. If it has been played, past results stay
          available. This cannot be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}
