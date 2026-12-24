import { useState } from 'react';
import { AnswerOption, type AnswerOptionState } from '../../components/game/AnswerOption';
import { CountdownTimer } from '../../components/game/CountdownTimer';
import type { StateOf } from '../../types/game';
import { errorMessage } from '../../lib/apiClient';
import { formatNumber } from '../../utils/format';

interface PlayerQuestionProps {
  state: StateOf<'question'>;
  onAnswer: (questionId: string, optionId: string) => Promise<void>;
}

/** Fills exactly one viewport height so nothing scrolls while the clock is running. */
export function PlayerQuestion({ state, onAnswer }: PlayerQuestionProps) {
  const { question, submitted, myScore } = state;
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // After a reload mid-scoring the server says "submitted" without saying which option it was.
  const chosenId = pendingId ?? (submitted ? 'submitted' : null);

  async function choose(optionId: string) {
    setPendingId(optionId);
    setFailed(null);
    try {
      await onAnswer(question.id, optionId);
    } catch (error) {
      // e.g. "This question is no longer open" when the answer arrived after the deadline.
      setPendingId(null);
      setFailed(errorMessage(error, 'Your answer was not sent. Try again.'));
    }
  }

  function optionState(optionId: string): AnswerOptionState {
    if (!chosenId) return 'idle';
    return optionId === chosenId ? 'selected' : 'dimmed';
  }

  let message = 'Pick your answer';
  if (failed) message = failed;
  else if (submitted) message = 'Answer locked in…';
  else if (pendingId) message = 'Sending…';

  return (
    <main className="mx-auto flex h-dvh max-w-3xl flex-col gap-3 overflow-hidden p-3 sm:p-6">
      <title>{`Question ${question.number} · QuizBlitz`}</title>
      <div className="flex items-center justify-between font-bold text-muted">
        <span>
          {question.number} of {question.total}
        </span>
        <CountdownTimer endsAt={question.endsAt} durationSeconds={question.durationSeconds} />
        <span className="tabular-nums">{formatNumber(myScore)} pts</span>
      </div>
      <p className="text-center text-sm font-bold text-sun">
        Worth {formatNumber(question.points)} {question.points === 1 ? 'point' : 'points'}
      </p>
      <h1 className="text-center text-xl leading-tight font-black wrap-anywhere sm:text-3xl short:text-lg short:leading-tight">
        {question.text}
      </h1>
      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-3">
        {question.options.map((option, i) => (
          <AnswerOption
            key={option.id}
            index={i}
            text={option.text}
            state={optionState(option.id)}
            disabled={chosenId !== null}
            onSelect={() => void choose(option.id)}
          />
        ))}
      </div>
      <p role="status" className={`text-center font-bold ${failed ? 'text-danger' : 'text-muted'}`}>
        {message}
      </p>
    </main>
  );
}
