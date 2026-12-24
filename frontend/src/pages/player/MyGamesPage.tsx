import { useCallback } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '../../components/layout/PageHeader';
import { ButtonLink } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import { formatDateTime, formatNumber } from '../../utils/format';

const STATUS_LABEL = { lobby: 'In the lobby', in_progress: 'Playing now', finished: 'Finished', cancelled: 'Ended early' };

export function MyGamesPage() {
  const load = useCallback(() => gameService.myGames(), []);
  const { state, reload } = useAsync(load);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My games" description="Every game you have joined with this account." />
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'Your games could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && state.data.length === 0 && (
        <Card className="flex flex-col items-center gap-4 text-center">
          <p className="text-muted">You have not joined a game yet.</p>
          <ButtonLink to="/join" variant="accent">
            Join a game
          </ButtonLink>
        </Card>
      )}
      {state.status === 'success' && state.data.length > 0 && (
        <ul className="flex flex-col gap-3">
          {state.data.map((game) => (
            <li key={game.gameId}>
              <Card className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xl font-black wrap-anywhere">{game.quizTitle}</p>
                  <p className="text-sm text-muted">
                    As {game.nickname} · {formatDateTime(game.joinedAt)} · {game.playerCount}{' '}
                    {game.playerCount === 1 ? 'player' : 'players'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {game.status === 'finished' && game.rank !== null ? (
                    <span className="font-bold">
                      Place {game.rank} · {formatNumber(game.score)} pts
                    </span>
                  ) : (
                    <StatusBadge>{STATUS_LABEL[game.status]}</StatusBadge>
                  )}
                  {game.status === 'finished' && (
                    <Link to={`/games/${game.gameId}/results`} className="font-bold text-sun underline">
                      Results
                    </Link>
                  )}
                  {(game.status === 'lobby' || game.status === 'in_progress') && (
                    <ButtonLink to={`/play/${game.gameId}`} variant="accent">
                      Rejoin
                    </ButtonLink>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
