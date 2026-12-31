import { competitors, competitorKey, contribution, type Competition } from '@/lib/competitors';

export default function HostRanking({ players, teams, startingPoints, auctionEnabled, bidLeaderId }: Competition & { bidLeaderId?: string }) {
  const state = { players, teams, startingPoints, auctionEnabled };
  const ranking = competitors(state).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
  const leader = bidLeaderId ? competitorKey(state, bidLeaderId) : null;
  return <>
    <div className="host-ranking__title"><h2>Таблица лидеров</h2><span className="muted">Игроков: {players.length}</span></div>
    {!players.length && <p className="muted">Пока никого нет. Поделитесь кодом комнаты.</p>}
    <ol className="host-ranking">
      {ranking.map((p, index) => <li className={p.id === leader ? 'score score--bidder' : 'score'} key={p.id}>
        <span className="rank">{index + 1}</span>{p.team ? <div><strong>{p.team && <span style={{color:p.team.color}}>● </span>}{p.name}{p.id === leader && <small>Лидер торгов</small>}</strong>
        {p.team && <details><summary>{p.members.length} участника</summary>{p.members.map(member => <div key={member.id}>{member.name}: {contribution(state, member) > 0 ? '+' : ''}{contribution(state, member)}</div>)}</details>}</div> : <strong>{p.name}{p.id === leader && <small>Лидер торгов</small>}</strong>}<b>{p.score}</b>
      </li>)}
    </ol>
    <a className="display-link" href="#host-score-editor">Изменить счёт</a>
  </>;
}
