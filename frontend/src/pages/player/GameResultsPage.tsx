import { useCallback } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '../../components/layout/PageHeader';
import { ButtonLink } from '../../components/ui/Button';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import { formatDateTime, formatNumber } from '../../utils/format';
import { Table } from '../admin/Table';

export function GameResultsPage() {
  const { gameId = '' } = useParams();
  const load = useCallback(() => gameService.results(gameId), [gameId]);
  const { state, reload } = useAsync(load);

  if (state.status === 'loading') return <LoadingIndicator />;
  if (state.status === 'error') {
    return <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'These results could not be loaded.')}</ErrorMessage>;
  }

  const { game, results } = state.data;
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
      <Table label="Final results" columns={['Place', 'Player', 'Correct', 'Points']}>
        {results.map((row) => (
          <tr key={row.playerId} className={row.isMe ? 'bg-electric' : undefined}>
            <td className="font-black">{row.rank}</td>
            <td className="font-bold wrap-anywhere">
              {row.nickname}
              {row.isMe && ' (you)'}
            </td>
            <td>
              {row.correctCount} of {game.questionCount}
            </td>
            <td className="tabular-nums">{formatNumber(row.score)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
