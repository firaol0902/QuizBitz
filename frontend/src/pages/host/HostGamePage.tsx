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
import { HostCancelled, HostLobby, HostPodium, HostQuestion, HostReveal, HostStandings } from './HostScreens';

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
    case 'question':
      return <HostQuestion state={state} />;
    case 'reveal':
      return <HostReveal state={state} />;
    case 'leaderboard':
      return <HostStandings state={state} />;
    case 'podium':
      return <HostPodium state={state} />;
    case 'cancelled':
      return <HostCancelled />;
  }
}

function advanceLabel(state: GameState): string | null {
  switch (state.phase) {
    case 'lobby':
      return 'Start game';
    case 'question':
      return 'Reveal answer';
    case 'reveal':
      return 'Show leaderboard';
    case 'leaderboard':
      return state.isFinalQuestion ? 'Show podium' : 'Next question';
    default:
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
  const label = advanceLabel(state);
  const over = state.phase === 'podium' || state.phase === 'cancelled';

  async function advance() {
    setBusy(true);
    setActionError(null);
    try {
      await session.advance();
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
      {/* Stays mounted between phases, so the host can keep pressing Enter to advance. */}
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
          {label ? (
            <Button
              variant="accent"
              disabled={busy || status !== 'connected' || (state.phase === 'lobby' && state.players.length === 0)}
              onClick={() => void advance()}
            >
              {label}
            </Button>
          ) : (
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
          The game stops for everyone. Answers so far stay recorded, but no final results are saved.
        </ConfirmDialog>
      )}
    </div>
  );
}
