import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { PlayerList } from '../../components/game/PlayerChip';
import { Podium } from '../../components/game/Podium';
import { Button, ButtonLink } from '../../components/ui/Button';
import { errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import type { FeedbackResult, StateOf } from '../../types/game';
import { formatNumber } from '../../utils/format';

function PlayerScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center gap-6 p-4 text-center">
      <title>{`${title} · QuizBlitz`}</title>
      {children}
    </main>
  );
}

export function PlayerLobby({ state }: { state: StateOf<'lobby'> }) {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  // A player can be in only one open game, so leaving is how they become free to join or host
  // another before this one starts.
  async function leave() {
    setLeaving(true);
    setFailed(null);
    try {
      await gameService.leave(state.gameId);
      await navigate('/');
    } catch (error) {
      setFailed(errorMessage(error));
      setLeaving(false);
    }
  }

  return (
    <PlayerScreen title="Lobby">
      <h1 className="text-4xl font-black">You’re in!</h1>
      <p role="status" className="text-lg text-muted">
        {state.quizTitle} starts when the host is ready.
      </p>
      <PlayerList players={state.players} meId={state.me?.id} />
      <Button variant="secondary" disabled={leaving} onClick={() => void leave()}>
        Leave game
      </Button>
      {failed && (
        <p role="alert" className="text-danger">
          {failed}
        </p>
      )}
    </PlayerScreen>
  );
}

const FEEDBACK: Record<FeedbackResult, { heading: string; style: string }> = {
  correct: { heading: 'Correct!', style: 'text-success' },
  wrong: { heading: 'Not this time', style: 'text-danger' },
  timeout: { heading: 'Time’s up', style: 'text-sun' },
};

function signed(points: number) {
  if (points > 0) return `+${formatNumber(points)}`;
  if (points < 0) return `−${formatNumber(-points)}`;
  return '0';
}

/** Right or wrong and the points; the correct option stays hidden until the final results. */
export function PlayerFeedback({ state }: { state: StateOf<'feedback'> }) {
  const result = FEEDBACK[state.result];
  const last = state.number === state.total;
  return (
    <PlayerScreen title="Answer">
      <div role="status">
        <h1 className={`animate-pop text-5xl font-black ${result.style}`}>{result.heading}</h1>
        <p className="mt-2 text-2xl font-bold">
          {signed(state.pointsDelta)} {Math.abs(state.pointsDelta) === 1 ? 'point' : 'points'}
        </p>
      </div>
      <p className="text-xl font-bold tabular-nums">Score: {formatNumber(state.myScore)}</p>
      <p className="text-muted">
        {last ? 'That was the last question.' : `Question ${state.number + 1} of ${state.total} is next.`}
      </p>
    </PlayerScreen>
  );
}

export function PlayerFinished({ state }: { state: StateOf<'finished'> }) {
  return (
    <PlayerScreen title="All done">
      <h1 className="text-4xl font-black">All done!</h1>
      <p className="text-2xl font-bold tabular-nums">Your score: {formatNumber(state.myScore)}</p>
      <p role="status" className="text-lg text-muted">
        {state.finishedCount} of {state.playerCount} players finished. Final results appear when everyone is done or
        the host ends the game.
      </p>
    </PlayerScreen>
  );
}

export function PlayerPodium({ state }: { state: StateOf<'podium'> }) {
  const mine = state.leaderboard.find((entry) => entry.playerId === state.me?.id);
  return (
    <PlayerScreen title="Final results">
      <h1 className="text-4xl font-black">Final results</h1>
      {mine && (
        <p className="text-xl font-bold">
          You finished in place {mine.rank} with {formatNumber(mine.score)} points
        </p>
      )}
      <Podium entries={state.leaderboard} />
      <div className="flex flex-wrap justify-center gap-3">
        <ButtonLink to={`/games/${state.gameId}/results`} variant="secondary">
          Full results
        </ButtonLink>
        <ButtonLink to="/join" variant="accent">
          Play again
        </ButtonLink>
      </div>
    </PlayerScreen>
  );
}

export function PlayerCancelled() {
  return (
    <PlayerScreen title="Game ended">
      <h1 className="text-4xl font-black">Game ended</h1>
      <p className="text-lg text-muted">This game was ended before it finished.</p>
      <ButtonLink to="/join" variant="accent">
        Join another game
      </ButtonLink>
    </PlayerScreen>
  );
}
