import { useCountdown } from '../../hooks/useCountdown';

const RADIUS = 44;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

interface CountdownTimerProps {
  endsAt: number;
  durationSeconds: number;
  size?: 'player' | 'projector';
}

export function CountdownTimer({ endsAt, durationSeconds, size = 'player' }: CountdownTimerProps) {
  const seconds = useCountdown(endsAt);
  const urgent = seconds <= 5;
  const box = size === 'projector' ? 'size-28 text-5xl lg:size-36 lg:text-6xl' : 'size-16 text-2xl';

  return (
    <div
      role="timer"
      aria-label={`${seconds} seconds left`}
      className={`relative grid shrink-0 place-items-center font-black tabular-nums ${box} ${
        urgent && seconds > 0 ? 'animate-urgent text-sun' : ''
      }`}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 -rotate-90">
        <circle cx="50" cy="50" r={RADIUS} fill="none" strokeWidth="9" className="stroke-raised" />
        <circle
          cx="50"
          cy="50"
          r={RADIUS}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - Math.min(1, seconds / durationSeconds))}
          className={`transition-[stroke-dashoffset] duration-1000 ease-linear ${
            urgent ? 'stroke-sun' : 'stroke-electric-bright'
          }`}
        />
      </svg>
      <span aria-hidden="true">{seconds}</span>
    </div>
  );
}
