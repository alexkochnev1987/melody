import styles from './round-result.module.css';

type RoundResultProps = {
  song: { title?: string; artist?: string };
  result?: { playerId: string; points: number } | null;
  players: { id: string; name: string }[];
};

/** Same reveal card on TV/host and all mobile devices. Never render before public song is revealed. */
export default function RoundResult({ song, result, players }: RoundResultProps) {
  if (!song.title || !song.artist) return null;
  const winner = result ? players.find(player => player.id === result.playerId) : null;

  return <section className={styles.result} aria-label="Правильный ответ" role="status">
    <span className={styles.eyebrow}>♫ ПРАВИЛЬНЫЙ ОТВЕТ</span>
    <h2>{song.title}</h2>
    <p className={styles.artist}>{song.artist}</p>
    {result ? <p className={styles.winner}>
      ✓ Угадал {winner?.name ?? 'Игрок'} · +{result.points} очков
    </p> : <p className={styles.noWinner}>Никто не угадал — ведущий открыл ответ</p>}
  </section>;
}
