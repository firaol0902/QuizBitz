import { useCallback, useState, useSyncExternalStore } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useGameSession } from '../../hooks/useGameSession';
import { errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import type { GameSession } from '../../services/contracts';
import type { GameState } from '../../types/game';
import { formatGameCode } from '../../utils/format';
import { HostCancelled, HostLobby, HostPodium, HostRunning } from './HostScreens';

export function HostGamePage() {
  const { gameId = '' } = useParams();
  const open = useCallback(() => gameService.connect(gameId), [gameId]);
  const connection = useGameSession(open);

  if (connection.status === 'connected') return <HostView session={connection.session} />;
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      {connection.status === 'connecting' ? (
        <LoadingIndicator label="Connecting to the game…" />
      ) : (
        <div className="flex flex-col items-center">
          <ErrorMessage>{connection.message}</ErrorMessage>
          <ButtonLink to="/host">Back to your quizzes</ButtonLink>
        </div>
      )}
    </main>
  );
}

function renderPhase(state: GameState) {
  switch (state.phase) {
    case 'lobby':
      return <HostLobby state={state} />;
    case 'running':
      return <HostRunning state={state} />;
    case 'podium':
      return <HostPodium state={state} />;
    case 'cancelled':
      return <HostCancelled />;
    default:
      // question, feedback and finished are player phases; a host is never sent them.
      return null;
  }
}

function HostView({ session }: { session: GameSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const status = useSyncExternalStore(session.subscribe, session.getStatus);
  const navigate = useNavigate();
  const [ending, setEnding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const over = state.phase === 'podium' || state.phase === 'cancelled';

  async function start() {
    setBusy(true);
    setActionError(null);
    try {
      await session.start();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <title>{`${state.quizTitle} · QuizBlitz`}</title>
      <main className="flex flex-1 flex-col items-center justify-center gap-8 p-4 text-center lg:p-10">
        {renderPhase(state)}
      </main>
      <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface p-3 lg:px-10">
        <div className="flex flex-wrap items-center gap-3 font-bold">
          <span>Code {formatGameCode(state.code)}</span>
          {status === 'reconnecting' && <StatusBadge tone="accent">Reconnecting…</StatusBadge>}
          {actionError && (
            <span role="alert" className="text-danger">
              {actionError}
            </span>
          )}
        </div>
        <div className="flex gap-3">
          {!over && (
            <Button variant="secondary" onClick={() => setEnding(true)}>
              End game
            </Button>
          )}
          {state.phase === 'podium' && (
            <ButtonLink to={`/games/${state.gameId}/results`} variant="secondary">
              Full results
            </ButtonLink>
          )}
          {state.phase === 'lobby' && (
            <Button
              variant="accent"
              disabled={busy || status !== 'connected' || state.players.length === 0}
              onClick={() => void start()}
            >
              Start game
            </Button>
          )}
          {over && (
            <Button variant="accent" onClick={() => void navigate('/host')}>
              Back to dashboard
            </Button>
          )}
        </div>
      </footer>
      {ending && (
        <ConfirmDialog
          title="End this game?"
          confirmLabel="End game"
          onClose={() => setEnding(false)}
          onConfirm={() => session.end()}
        >
          {state.phase === 'lobby'
            ? 'The game is cancelled and players are told.'
            : 'The game finishes now for everyone. Scores so far become the final results, and unanswered questions earn nothing.'}
        </ConfirmDialog>
      )}
    </div>
  );
}
