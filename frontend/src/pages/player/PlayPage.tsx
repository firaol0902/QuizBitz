import { useCallback, useSyncExternalStore } from 'react';
import { useParams } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useGameSession } from '../../hooks/useGameSession';
import { gameService } from '../../services';
import type { GameSession } from '../../services/contracts';
import { PlayerQuestion } from './PlayerQuestion';
import { PlayerCancelled, PlayerFeedback, PlayerFinished, PlayerLobby, PlayerPodium } from './PlayerScreens';

export function PlayPage() {
  const { gameId = '' } = useParams();
  const open = useCallback(() => gameService.connect(gameId), [gameId]);
  const connection = useGameSession(open);

  if (connection.status === 'connected') return <PlayerView session={connection.session} />;
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      {connection.status === 'connecting' ? (
        <LoadingIndicator label="Joining…" />
      ) : (
        <div className="flex flex-col items-center">
          <ErrorMessage>{connection.message}</ErrorMessage>
          <ButtonLink to="/join">Try another code</ButtonLink>
        </div>
      )}
    </main>
  );
}

function PlayerScreen({ session }: { session: GameSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  switch (state.phase) {
    case 'lobby':
      return <PlayerLobby state={state} />;
    case 'question':
      // The key resets the submission state for every question.
      return <PlayerQuestion key={state.question.id} state={state} onAnswer={session.submitAnswer} />;
    case 'feedback':
      return <PlayerFeedback state={state} />;
    case 'finished':
      return <PlayerFinished state={state} />;
    case 'running':
      // Only the host is sent this phase.
      return null;
    case 'podium':
      return <PlayerPodium state={state} />;
    case 'cancelled':
      return <PlayerCancelled />;
  }
}

function PlayerView({ session }: { session: GameSession }) {
  const status = useSyncExternalStore(session.subscribe, session.getStatus);
  return (
    <>
      {status === 'reconnecting' && (
        <div role="status" className="fixed inset-x-0 top-2 z-10 flex justify-center">
          <StatusBadge tone="accent">Connection lost, reconnecting…</StatusBadge>
        </div>
      )}
      <PlayerScreen session={session} />
    </>
  );
}
