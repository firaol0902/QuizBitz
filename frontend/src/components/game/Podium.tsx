import type { LeaderboardEntry } from '../../types/game';
import { formatNumber } from '../../utils/format';

// The DOM keeps rank order for screen readers; `order-*` places first place in the middle.
const PLACES = [
  { order: 'order-2', height: 'h-44 lg:h-64', color: 'bg-sun text-navy' },
  { order: 'order-1', height: 'h-32 lg:h-48', color: 'bg-electric' },
  { order: 'order-3', height: 'h-24 lg:h-36', color: 'bg-answer-b' },
];
const CONFETTI_COLORS = ['bg-sun', 'bg-electric-bright', 'bg-answer-a', 'bg-success'];

function Confetti() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden motion-reduce:hidden">
      {Array.from({ length: 24 }, (_, i) => (
        <span
          key={i}
          className={`absolute top-0 h-4 w-2 animate-confetti rounded-sm ${CONFETTI_COLORS[i % 4]}`}
          style={{ left: `${(i * 37) % 100}%`, animationDelay: `${-((i * 0.61) % 3.5)}s` }}
        />
      ))}
    </div>
  );
}

export function Podium({ entries }: { entries: LeaderboardEntry[] }) {
  return (
    <>
      <Confetti />
      <ol aria-label="Winners" className="flex w-full max-w-3xl items-end gap-2 sm:gap-4">
        {entries.slice(0, PLACES.length).map((entry, i) => {
          const place = PLACES[i];
          return (
            <li key={entry.playerId} className={`min-w-0 flex-1 text-center ${place?.order}`}>
              <p className="truncate text-lg font-extrabold lg:text-3xl">{entry.nickname}</p>
              <p className="mb-2 text-muted tabular-nums lg:text-xl">{formatNumber(entry.score)}</p>
              <div
                className={`grid animate-rise place-items-center rounded-t-3xl text-5xl font-black
                  lg:text-7xl ${place?.height} ${place?.color}`}
              >
                {entry.rank}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
