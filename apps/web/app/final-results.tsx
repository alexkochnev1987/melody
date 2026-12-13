import type { ReactNode } from 'react';
import { finalRanking, type FinalPlayer } from '@/lib/final-ranking';
import RoundResult from './round-result';
import ConnectionStatus, { type ConnectionState } from './connection-status';
import styles from './final-results.module.css';

type Props = {
  players: readonly FinalPlayer[];
  playerId?: string;
  room: string;
  totalRounds: number;
  song: { title?: string; artist?: string };
  result?: { playerId: string; points: number } | null;
  connectionStatus: ConnectionState;
  onReconnect: () => Promise<void>;
  onExit?: () => void;
  hostControls?: ReactNode;
  hostReplay?: ReactNode;
};

export default function FinalResults({ players, playerId, room, totalRounds, song, result, connectionStatus, onReconnect, onExit, hostControls, hostReplay }: Props) {
  const ranking = finalRanking(players);
  const leaders = ranking.filter(player => player.rank === 1);
  const self = ranking.find(player => player.id === playerId);
  return <section className={styles.results} aria-label="Итоги игры">
    <div className={styles.meta}><span className="eyebrow">КОМНАТА {room}</span><ConnectionStatus status={connectionStatus} onReconnect={onReconnect} /></div>
    <div className={styles.hero}>
      <span className={styles.trophy} aria-hidden="true">🏆</span>
      <h1>Игра окончена!</h1>
      <p className="muted">Пройдено {totalRounds} из {totalRounds} мелодий</p>
      {leaders.length > 0 && <div className={styles.winner}>
        <span className="eyebrow">{leaders.length === 1 ? 'ПОБЕДИТЕЛЬ' : 'ПОБЕДИТЕЛИ · НИЧЬЯ'}</span>
        <strong>{leaders.map(player => player.name).join(', ')}</strong>
        <b>{leaders[0].score} очков</b>
      </div>}
      {self && <p className={styles.personal}>Твой результат: <strong>{self.rank}-е место · {self.score} очков</strong></p>}
    </div>
    <div className={styles.table}>
      <h2>Итоговая таблица</h2>
      {!ranking.length && <p className="muted">В игре не было участников.</p>}
      <ol aria-label="Итоговые места">
        {ranking.map(participant => <li key={participant.id} className={participant.id === playerId ? styles.self : undefined}>
          <span className={styles.rank}>{participant.rank}</span>
          <strong>{participant.name}{participant.id === playerId && <small> (ты)</small>}</strong>
          <b>{participant.score}</b>
        </li>)}
      </ol>
    </div>
    {song.title && song.artist && <details className={styles.details}>
      <summary>Последняя мелодия</summary>
      <RoundResult song={song} result={result} players={ranking} />
      {hostReplay}
    </details>}
    {hostControls && <details className={styles.details}><summary>Корректировка итогового счёта</summary>{hostControls}</details>}
    {onExit && <button type="button" className="secondary" onClick={onExit}>Выйти из комнаты</button>}
  </section>;
}
