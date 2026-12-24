import { useState } from 'react';
import { AnswerOption } from '../../components/game/AnswerOption';
import { PlayerList } from '../../components/game/PlayerChip';
import { Podium } from '../../components/game/Podium';
import { Button } from '../../components/ui/Button';
import type { HostQuestionView, StateOf } from '../../types/game';
import { formatGameCode, formatNumber } from '../../utils/format';

const HEADING = 'text-4xl font-black lg:text-6xl';

export function HostLobby({ state }: { state: StateOf<'lobby'> }) {
  const { host, origin } = window.location;
  return (
    <>
      <h1 className={HEADING}>{state.quizTitle}</h1>
      <div>
        <p className="text-xl text-muted lg:text-3xl">
          Join at{' '}
          <a href={`${origin}/join?code=${state.code}`} className="font-bold text-white underline">
            {host}/join
          </a>{' '}
          with code
        </p>
        <p
          aria-label={`Game code ${state.code.split('').join(' ')}`}
          className="text-[clamp(4rem,17vw,16rem)] leading-none font-black whitespace-nowrap text-sun tabular-nums"
        >
          {formatGameCode(state.code)}
        </p>
      </div>
      <p role="status" className="text-xl font-bold lg:text-3xl">
        {state.players.length === 0
          ? 'Waiting for players…'
          : `${state.players.length} ${state.players.length === 1 ? 'player' : 'players'} ready`}
      </p>
      <div className="lg:text-2xl">
        <PlayerList players={state.players} />
      </div>
    </>
  );
}

function QuestionPreview({ questions }: { questions: HostQuestionView[] }) {
  const [index, setIndex] = useState(0);
  const question = questions[Math.min(index, questions.length - 1)];
  if (!question) return null;
  const last = questions.length - 1;

  return (
    <section aria-label="Question preview" className="flex w-full flex-col gap-4 rounded-3xl bg-surface p-4 text-left lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black lg:text-2xl">
          Question {question.number} of {questions.length}
        </h2>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            Previous
          </Button>
          <Button variant="secondary" disabled={index >= last} onClick={() => setIndex(index + 1)}>
            Next
          </Button>
        </div>
      </div>
      <p className="text-sm font-bold text-muted">
        <span className="text-sun">{formatNumber(question.points)} points</span> · {question.durationSeconds} seconds ·
        Preview only, players are not affected
      </p>
      <p className="text-2xl leading-tight font-black wrap-anywhere lg:text-3xl">{question.text}</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {question.options.map((option, i) => (
          <li key={option.id} className="h-24">
            <AnswerOption
              index={i}
              text={option.text}
              count={option.count}
              state={option.id === question.correctOptionId ? 'correct' : 'dimmed'}
            />
          </li>
        ))}
      </ul>
      <p className="font-bold text-muted tabular-nums">
        {question.answered} answered · {question.correct} correct · {question.timedOut} ran out of time
      </p>
    </section>
  );
}

function ProgressTable({ state }: { state: StateOf<'running'> }) {
  const rows = [...state.progress].sort((a, b) => a.rank - b.rank);
  return (
    <section aria-label="Player progress" className="w-full rounded-3xl bg-surface p-4 text-left lg:p-6">
      <h2 className="mb-3 text-xl font-black lg:text-2xl">Live standings</h2>
      <table className="w-full">
        <thead className="text-sm text-muted">
          <tr>
            <th scope="col" className="py-1 text-left">#</th>
            <th scope="col" className="py-1 text-left">Player</th>
            <th scope="col" className="py-1 text-left">Progress</th>
            <th scope="col" className="py-1 text-right">Score</th>
          </tr>
        </thead>
        <tbody className="font-bold">
          {rows.map((player) => (
            <tr key={player.id} className="border-t border-line">
              <td className="py-2 pr-2 text-muted">{player.rank}</td>
              <td className="max-w-40 truncate py-2 pr-2">
                {player.nickname}
                {!player.connected && <span className="ml-2 text-sm text-muted">(offline)</span>}
              </td>
              <td className="py-2 pr-2 tabular-nums">
                {player.finished ? (
                  <span className="text-success">Finished</span>
                ) : (
                  `${player.completed} of ${state.questionCount}`
                )}
              </td>
              <td className="py-2 text-right tabular-nums">{formatNumber(player.score)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Players move through the questions at their own pace; the host watches and can preview. */
export function HostRunning({ state }: { state: StateOf<'running'> }) {
  return (
    <>
      <div>
        <h1 className={HEADING}>{state.quizTitle}</h1>
        <p role="status" className="mt-2 text-xl font-bold lg:text-2xl">
          {state.finishedCount} of {state.players.length} players finished
        </p>
      </div>
      <div className="grid w-full max-w-7xl items-start gap-6 lg:grid-cols-[2fr_3fr]">
        <ProgressTable state={state} />
        <QuestionPreview questions={state.questions} />
      </div>
    </>
  );
}

export function HostPodium({ state }: { state: StateOf<'podium'> }) {
  return (
    <>
      <h1 className={HEADING}>Final results</h1>
      <Podium entries={state.leaderboard} />
    </>
  );
}

export function HostCancelled() {
  return (
    <>
      <h1 className={HEADING}>Game ended</h1>
      <p className="text-xl text-muted">This game was ended before it started. Players have been told.</p>
    </>
  );
}
