const COLORS = ['bg-answer-a', 'bg-answer-b', 'bg-answer-c', 'bg-answer-d'];
const LETTERS = ['A', 'B', 'C', 'D'];

export type AnswerOptionState = 'idle' | 'selected' | 'dimmed' | 'correct';

const STATES: Record<AnswerOptionState, string> = {
  idle: '',
  selected: 'ring-4 ring-sun',
  dimmed: 'opacity-40',
  correct: 'ring-4 ring-white motion-safe:animate-pop',
};

const STATE_LABELS: Partial<Record<AnswerOptionState, string>> = {
  selected: 'Your answer',
  correct: 'Correct answer',
};

interface AnswerOptionProps {
  index: number;
  text: string;
  state?: AnswerOptionState;
  size?: 'player' | 'projector';
  /** Number of players who chose this option; shown after the reveal. */
  count?: number;
  /** Makes the option a button. */
  onSelect?: () => void;
  disabled?: boolean;
}

export function AnswerOption({
  index,
  text,
  state = 'idle',
  size = 'player',
  count,
  onSelect,
  disabled,
}: AnswerOptionProps) {
  // On phones the ring and the status line already confirm the choice, and space is tight.
  const label = size === 'player' && state === 'selected' ? undefined : STATE_LABELS[state];
  const sizing =
    size === 'projector'
      ? 'min-h-24 flex-row gap-4 p-4 text-2xl lg:min-h-32 lg:gap-6 lg:p-6 lg:text-4xl'
      : 'min-h-0 flex-col justify-center gap-2 p-3 text-center text-base leading-tight sm:text-xl short:gap-1 short:p-2 short:text-sm';
  const className = `flex h-full w-full items-center rounded-3xl font-extrabold text-white
    transition ${COLORS[index % COLORS.length]} ${sizing} ${STATES[state]}`;

  const content = (
    <>
      {/* The letter identifies the option without relying on colour. */}
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-black/25 text-lg lg:size-12 short:size-7 short:text-sm">
        {LETTERS[index]}
      </span>
      <span className="min-w-0 wrap-anywhere">{text}</span>
      {label && <span className="rounded-full bg-black/35 px-3 py-1 text-sm">{label}</span>}
      {count !== undefined && (
        <span className="ml-auto tabular-nums" aria-label={`${count} answers`}>
          {count}
        </span>
      )}
    </>
  );

  if (!onSelect) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={state === 'selected'}
      className={`${className} enabled:hover:brightness-110 enabled:active:scale-95`}
    >
      {content}
    </button>
  );
}
