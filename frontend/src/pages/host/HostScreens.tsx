import { AnswerOption } from '../../components/game/AnswerOption';
import { CountdownTimer } from '../../components/game/CountdownTimer';
import { Leaderboard } from '../../components/game/Leaderboard';
import { PlayerList } from '../../components/game/PlayerChip';
import { Podium } from '../../components/game/Podium';
import type { StateOf } from '../../types/game';
import { formatGameCode } from '../../utils/format';

// 48px or more from the lg breakpoint up, which covers projectors.
const LONG_QUESTION = 100;
function QuestionText({ text }: { text: string }) {
  const size =
    text.length > LONG_QUESTION ? 'lg:text-[clamp(3rem,3vw,4.5rem)]' : 'lg:text-[clamp(3rem,4vw,5.5rem)]';
  return (
    <h1 className={`max-w-7xl text-3xl leading-tight font-black wrap-anywhere ${size}`}>{text}</h1>
  );
}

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

export function HostQuestion({ state }: { state: StateOf<'question'> }) {
  const { question } = state;
  return (
    <>
      <div className="flex w-full max-w-7xl items-center justify-between text-xl font-bold lg:text-3xl">
        <span className="flex-1 text-left text-muted">
          {question.number} of {question.total}
        </span>
        <CountdownTimer
          key={question.id}
          endsAt={question.endsAt}
          durationSeconds={question.durationSeconds}
          size="projector"
        />
        <span className="flex-1 text-right tabular-nums">
          <span className="text-sun">{state.answeredCount}</span> of {state.players.length} answered
        </span>
      </div>
      <QuestionText text={question.text} />
      <ul className="grid w-full max-w-7xl gap-4 sm:grid-cols-2 lg:gap-6">
        {question.options.map((option, i) => (
          <li key={option.id}>
            <AnswerOption index={i} text={option.text} size="projector" />
          </li>
        ))}
      </ul>
    </>
  );
}

export function HostReveal({ state }: { state: StateOf<'reveal'> }) {
  return (
    <>
      <QuestionText text={state.question.text} />
      <ul className="grid w-full max-w-7xl gap-4 sm:grid-cols-2 lg:gap-6">
        {state.question.options.map((option, i) => (
          <li key={option.id}>
            <AnswerOption
              index={i}
              text={option.text}
              size="projector"
              count={state.answerCounts[option.id] ?? 0}
              state={option.id === state.correctOptionId ? 'correct' : 'dimmed'}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

export function HostStandings({ state }: { state: StateOf<'leaderboard'> }) {
  return (
    <>
      <h1 className={HEADING}>Leaderboard</h1>
      <Leaderboard entries={state.leaderboard} size="projector" />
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
      <p className="text-xl text-muted">This game was ended before the last question. Players have been told.</p>
    </>
  );
}
