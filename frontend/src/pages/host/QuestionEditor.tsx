import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/TextField';
import type { QuizQuestion } from '../../types/quiz';
import { LIMITS } from '../../utils/validation';
import { POINTS, TIME_LIMITS } from './quizDraft';

interface QuestionEditorProps {
  number: number;
  question: QuizQuestion;
  errors: Record<string, string>;
  onChange: (question: QuizQuestion) => void;
  onRemove: () => void;
}

export function QuestionEditor({ number, question, errors, onChange, onRemove }: QuestionEditorProps) {
  const correctError = errors[`${question.id}:correct`];

  return (
    <fieldset className="flex min-w-0 flex-col gap-4 rounded-3xl border border-line bg-surface p-5 sm:p-6">
      <legend className="sr-only">Question {number}</legend>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-black">Question {number}</h2>
        <Button variant="secondary" aria-label={`Remove question ${number}`} onClick={onRemove}>
          Remove
        </Button>
      </div>
      <TextField
        label="Question text"
        value={question.text}
        maxLength={LIMITS.question}
        error={errors[question.id]}
        onChange={(event) => onChange({ ...question, text: event.target.value })}
      />
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <label className="flex flex-wrap items-center gap-3 font-bold">
          Time to answer
          <select
            value={question.timeLimitSeconds}
            onChange={(event) => onChange({ ...question, timeLimitSeconds: Number(event.target.value) })}
            className="min-h-11 rounded-2xl border-2 border-line bg-navy px-3 text-white"
          >
            {TIME_LIMITS.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds} seconds
              </option>
            ))}
          </select>
        </label>
        <div className="w-56">
          <TextField
            label="Points for a correct answer"
            type="number"
            inputMode="numeric"
            min={POINTS.min}
            max={POINTS.max}
            step={1}
            value={Number.isNaN(question.points) ? '' : question.points}
            hint={`${POINTS.min}–${POINTS.max}; harder questions deserve more`}
            error={errors[`${question.id}:points`]}
            onChange={(event) => onChange({ ...question, points: event.target.valueAsNumber })}
          />
        </div>
      </div>
      <p className="text-sm text-muted">Select the circle next to the correct answer.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {question.options.map((option, i) => (
          <div key={option.id} className="flex items-start gap-3">
            <input
              type="radio"
              name={`correct-${question.id}`}
              aria-label={`Answer ${i + 1} is correct`}
              aria-invalid={correctError ? true : undefined}
              checked={question.correctOptionId === option.id}
              onChange={() => onChange({ ...question, correctOptionId: option.id })}
              className="mt-3 size-6 shrink-0 accent-sun"
            />
            <div className="min-w-0 flex-1">
              <TextField
                label={`Answer ${i + 1}`}
                hideLabel
                placeholder={`Answer ${i + 1}`}
                value={option.text}
                maxLength={LIMITS.option}
                error={errors[option.id]}
                onChange={(event) =>
                  onChange({
                    ...question,
                    options: question.options.map((item) =>
                      item.id === option.id ? { ...item, text: event.target.value } : item,
                    ),
                  })
                }
              />
            </div>
          </div>
        ))}
      </div>
      {correctError && (
        <p role="alert" className="text-sm text-danger">
          {correctError}
        </p>
      )}
    </fieldset>
  );
}
