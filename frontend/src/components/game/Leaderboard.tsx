import type { LeaderboardEntry } from '../../types/game';
import { formatNumber } from '../../utils/format';

const TOP_COUNT = 5;

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  meId?: string;
  size?: 'player' | 'projector';
}

export function Leaderboard({ entries, meId, size = 'player' }: LeaderboardProps) {
  const top = entries.slice(0, TOP_COUNT);
  const mine = entries.find((entry) => entry.playerId === meId);
  const row = size === 'projector' ? 'px-8 py-4 text-3xl lg:text-4xl' : 'px-4 py-3 text-lg';

  return (
    <div className="w-full max-w-3xl">
      <ol className="flex flex-col gap-2">
        {top.map((entry, i) => (
          <li
            key={entry.playerId}
            style={{ animationDelay: `${i * 80}ms` }}
            className={`flex animate-rise items-center gap-4 rounded-2xl font-bold ${row} ${
              entry.playerId === meId ? 'bg-electric' : 'bg-surface'
            }`}
          >
            <span className={`w-8 font-black ${entry.rank === 1 ? 'text-sun' : 'text-muted'}`}>
              {entry.rank}
            </span>
            <span className="min-w-0 flex-1 truncate text-left">{entry.nickname}</span>
            <span className="tabular-nums">{formatNumber(entry.score)}</span>
          </li>
        ))}
      </ol>
      {mine && mine.rank > TOP_COUNT && (
        <p className="mt-4 text-center text-muted">
          You are in place {mine.rank} with {formatNumber(mine.score)} points
        </p>
      )}
    </div>
  );
}
