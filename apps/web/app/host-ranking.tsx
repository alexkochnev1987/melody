import type { Player } from '@/lib/game';

export default function HostRanking({ players, bidLeaderId }: { players: Player[]; bidLeaderId?: string }) {
  const ranking = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
  return <>
    <div className="host-ranking__title"><h2>Таблица лидеров</h2><span className="muted">Игроков: {players.length}</span></div>
    {!players.length && <p className="muted">Пока никого нет. Поделитесь кодом комнаты.</p>}
    <ol className="host-ranking">
      {ranking.map((p, index) => <li className={p.id === bidLeaderId ? 'score score--bidder' : 'score'} key={p.id}>
        <span className="rank">{index + 1}</span><strong>{p.name}{p.id === bidLeaderId && <small>Лидер торгов</small>}</strong><b>{p.score}</b>
      </li>)}
    </ol>
    <a className="display-link" href="#host-score-editor">Изменить счёт</a>
  </>;
}
