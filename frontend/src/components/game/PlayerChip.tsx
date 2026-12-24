export function PlayerChip({ nickname, isMe = false }: { nickname: string; isMe?: boolean }) {
  return (
    <span
      className={`inline-block max-w-full animate-pop truncate rounded-full px-4 py-2 font-bold ${
        isMe ? 'bg-sun text-navy' : 'bg-raised'
      }`}
    >
      {nickname}
      {isMe && ' (you)'}
    </span>
  );
}

export function PlayerList({ players, meId }: { players: { id: string; nickname: string }[]; meId?: string }) {
  return (
    <ul aria-label="Players" className="flex w-full flex-wrap justify-center gap-2">
      {players.map((player) => (
        <li key={player.id} className="max-w-full">
          <PlayerChip nickname={player.nickname} isMe={player.id === meId} />
        </li>
      ))}
    </ul>
  );
}
