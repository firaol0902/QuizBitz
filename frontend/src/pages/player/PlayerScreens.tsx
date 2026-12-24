import type { ReactNode } from 'react';
import { AnswerOption } from '../../components/game/AnswerOption';
import { Leaderboard } from '../../components/game/Leaderboard';
import { PlayerList } from '../../components/game/PlayerChip';
import { Podium } from '../../components/game/Podium';
import { ButtonLink } from '../../components/ui/Button';
import type { StateOf } from '../../types/game';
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
  return (
    <PlayerScreen title="Lobby">
      <h1 className="text-4xl font-black">You’re in!</h1>
      <p role="status" className="text-lg text-muted">
        {state.quizTitle} starts when the host is ready.
      </p>
      <PlayerList players={state.players} meId={state.me?.id} />
    </PlayerScreen>
  );
}

export function PlayerReveal({ state }: { state: StateOf<'reveal'> }) {
  const correctIndex = state.question.options.findIndex(
    (option) => option.id === state.correctOptionId,
  );
  const correct = state.question.options[correctIndex];

  let result = { heading: 'Not this time', style: 'text-danger' };
  if (state.myAnswerId === state.correctOptionId) {
    result = { heading: 'Correct!', style: 'text-success' };
  } else if (!state.myAnswerId) {
    result = { heading: 'Time’s up', style: 'text-sun' };
  }

  return (
    <PlayerScreen title="Answer">
      <div role="status">
        <h1 className={`animate-pop text-5xl font-black ${result.style}`}>{result.heading}</h1>
        <p className="mt-2 text-2xl font-bold">+{formatNumber(state.myPoints)} points</p>
      </div>
      <p className="text-lg text-muted">{state.question.text}</p>
      {correct && (
        <div className="h-40 w-full max-w-sm">
          <AnswerOption index={correctIndex} text={correct.text} state="correct" />
        </div>
      )}
    </PlayerScreen>
  );
}

export function PlayerStandings({ state }: { state: StateOf<'leaderboard'> }) {
  return (
    <PlayerScreen title="Leaderboard">
      <h1 className="text-4xl font-black">Leaderboard</h1>
      <Leaderboard entries={state.leaderboard} meId={state.me?.id} />
      <p className="text-muted">
        {state.isFinalQuestion ? 'Final results are next.' : 'Next question coming up.'}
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
      <p className="text-lg text-muted">The host ended this game early.</p>
      <ButtonLink to="/join" variant="accent">
        Join another game
      </ButtonLink>
    </PlayerScreen>
  );
}
