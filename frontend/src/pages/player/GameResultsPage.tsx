import { useCallback } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import type { CachedLeaderboard, ReviewQuestion } from '../../types/game';
import { formatDateTime, formatNumber } from '../../utils/format';
import { Table } from '../admin/Table';

const CACHE_TEXT: Record<CachedLeaderboard['cache']['status'], { label: string; detail: string; className: string }> = {
  HIT: { label: 'Cache HIT', detail: 'Rankings were served from Redis.', className: 'bg-success/20 text-success' },
  MISS: {
    label: 'Cache MISS',
    detail: 'Rankings were not in Redis, so they were computed from PostgreSQL and stored in Redis.',
    className: 'bg-sun/20 text-sun',
  },
  BYPASS: {
    label: 'Cache unavailable',
    detail: 'Redis could not be reached, so PostgreSQL answered directly.',
    className: 'bg-danger/20 text-danger',
  },
};

/** What the server said about where this ranking came from. */
function CacheBadge({ cache, onCheckAgain }: { cache: CachedLeaderboard['cache']; onCheckAgain: () => void }) {
  const text = CACHE_TEXT[cache.status];
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm" role="status" aria-label="Leaderboard cache status">
      <span className={`rounded-full px-3 py-1 font-black ${text.className}`}>{text.label}</span>
      <span className="text-muted">
        {text.detail}
        {cache.ttlSeconds !== null && ` The cached copy expires in ${formatNumber(cache.ttlSeconds)} seconds.`}
      </span>
      <Button variant="secondary" onClick={onCheckAgain}>
        Load rankings again
      </Button>
    </div>
  );
}

function YourAnswer({ question }: { question: ReviewQuestion }) {
  const { mine } = question;
  if (!mine) return null;
  const chosen = question.options.find((option) => option.id === mine.optionId);
  const points = mine.pointsAwarded > 0 ? `+${mine.pointsAwarded}` : mine.pointsAwarded < 0 ? `−${-mine.pointsAwarded}` : '0';
  return (
    <p className={`font-bold ${mine.isCorrect ? 'text-success' : 'text-danger'}`}>
      {chosen ? `You answered “${chosen.text}”` : 'You ran out of time'}
      {` · ${mine.isCorrect ? 'correct' : 'wrong'} · ${points} points`}
    </p>
  );
}

/** Every question with its correct answer. The server only sends these once the game has finished. */
function QuestionReview({ questions }: { questions: ReviewQuestion[] }) {
  if (questions.length === 0) return null;
  return (
    <section aria-labelledby="review-heading" className="flex flex-col gap-4">
      <h2 id="review-heading" className="text-2xl font-black">
        Answers
      </h2>
      <ol className="flex flex-col gap-4">
        {questions.map((question) => (
          <li key={question.id} className="flex flex-col gap-2 rounded-3xl border border-line bg-surface p-5">
            <p className="text-sm font-bold text-muted">
              Question {question.number} · {formatNumber(question.points)} points
            </p>
            <p className="text-lg font-black wrap-anywhere">{question.text}</p>
            <ul className="flex flex-col gap-1">
              {question.options.map((option) => {
                const correct = option.id === question.correctOptionId;
                return (
                  <li key={option.id} className={`flex justify-between gap-3 ${correct ? 'font-black text-success' : 'text-muted'}`}>
                    <span className="wrap-anywhere">
                      {option.text}
                      {correct && ' ✓ correct answer'}
                    </span>
                    <span className="shrink-0 tabular-nums">{option.chosenCount} chose</span>
                  </li>
                );
              })}
            </ul>
            {question.timedOutCount > 0 && (
              <p className="text-sm text-muted">{question.timedOutCount} ran out of time</p>
            )}
            <YourAnswer question={question} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export function GameResultsPage() {
  const { gameId = '' } = useParams();
  const loadResults = useCallback(() => gameService.results(gameId), [gameId]);
  const loadBoard = useCallback(() => gameService.leaderboard(gameId), [gameId]);
  const { state, reload } = useAsync(loadResults);
  // Rankings come from the Redis-cached leaderboard endpoint; the per-player correct-answer
  // counts and game details come from the saved results.
  const { state: board, reload: reloadBoard } = useAsync(loadBoard);

  if (state.status === 'loading' || board.status === 'loading') return <LoadingIndicator />;
  if (state.status === 'error' || board.status === 'error') {
    const retry = () => {
      reload();
      reloadBoard();
    };
    const error = state.status === 'error' ? state.error : board.status === 'error' ? board.error : null;
    return <ErrorMessage onRetry={retry}>{errorMessage(error, 'These results could not be loaded.')}</ErrorMessage>;
  }

  const { game, results, questions } = state.data;
  const byPlayer = new Map(results.map((row) => [row.playerId, row]));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={game.quizTitle}
        description={`Final results${game.endedAt ? ` · ${formatDateTime(game.endedAt)}` : ''} · ${game.questionCount} questions`}
        action={
          <ButtonLink to={game.viewerIsHost ? '/host' : '/me/games'} variant="secondary">
            {game.viewerIsHost ? 'Back to dashboard' : 'My games'}
          </ButtonLink>
        }
      />
      <CacheBadge cache={board.data.cache} onCheckAgain={reloadBoard} />
      <Table label="Final results" columns={['Place', 'Player', 'Correct', 'Points']}>
        {board.data.entries.map((entry) => {
          const saved = byPlayer.get(entry.playerId);
          return (
            <tr key={entry.playerId} className={saved?.isMe ? 'bg-electric' : undefined}>
              <td className="font-black">{entry.rank}</td>
              <td className="font-bold wrap-anywhere">
                {entry.nickname}
                {saved?.isMe && ' (you)'}
              </td>
              <td>{saved ? `${saved.correctCount} of ${game.questionCount}` : '–'}</td>
              <td className="tabular-nums">{formatNumber(entry.score)}</td>
            </tr>
          );
        })}
      </Table>
      <QuestionReview questions={questions ?? []} />
    </div>
  );
}
