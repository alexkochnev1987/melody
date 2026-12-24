import type { Player } from '@/lib/game';
import layoutStyles from './components/ui/layout.module.css';
import rankingStyles from './host-ranking.module.css';

export default function HostRanking({ players, bidLeaderId }: { players: Player[]; bidLeaderId?: string }) {
  const ranking = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
  return <>
    <div className={rankingStyles["host-ranking__title"]}><h2>Таблица лидеров</h2><span className={layoutStyles.muted}>Игроков: {players.length}</span></div>
    {!players.length && <p className={layoutStyles.muted}>Пока никого нет. Поделитесь кодом комнаты.</p>}
    <ol className={rankingStyles["host-ranking"]} aria-label="Рейтинг участников">
      {ranking.map((p, index) => <li className={p.id === bidLeaderId ? `${rankingStyles.score} ${rankingStyles["score--bidder"]}` : rankingStyles.score} key={p.id}>
        <span className={rankingStyles.rank}>{index + 1}</span><strong>{p.name}{p.id === bidLeaderId && <small>Лидер торгов</small>}</strong><b>{p.score}</b>
      </li>)}
    </ol>
    <a className={layoutStyles["display-link"]} href="#host-score-editor">Изменить счёт</a>
  </>;
}
