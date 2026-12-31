import type { Team } from '@/lib/competitors';
type RoundResultProps = {
  song: { title?: string; artist?: string };
  result?: { playerId: string; points: number } | null;
  players: { id: string; name: string; teamId?: string }[];
  teams?: Team[];
};

/** Same reveal card on TV/host and all mobile devices. Never render before public song is revealed. */
export default function RoundResult({ song, result, players, teams }: RoundResultProps) {
  if (!song.title || !song.artist) return null;
  const winner = result ? players.find(player => player.id === result.playerId) : null;

  const team = teams?.find(t => t.id === winner?.teamId);
  return <section className="round-result" aria-label="Правильный ответ" role="status">
    <span className="round-result__eyebrow">♫ ПРАВИЛЬНЫЙ ОТВЕТ</span>
    <h2>{song.title}</h2>
    <p className="round-result__artist">{song.artist}</p>
    {result ? <p className="round-result__winner">
      ✓ {team ? `${winner?.name ?? 'Игрок'} принёс команде «${team.name}»` : `Угадал ${winner?.name ?? 'Игрок'}`} · +{result.points} очков
    </p> : <p className="round-result__no-winner">Никто не угадал — ведущий открыл ответ</p>}
  </section>;
}
