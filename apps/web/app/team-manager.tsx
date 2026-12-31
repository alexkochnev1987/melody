'use client';
import { useState } from 'react';
import { TEAM_COLORS, type Competition } from '@/lib/competitors';

export function TeamManager({ state, disabled, onCommand, makeId }: { state: Competition & { teamsEditable?: boolean }; disabled: boolean; onCommand: (command: Record<string, unknown>) => Promise<void>; makeId: () => string }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(TEAM_COLORS[0]);
  const teams = state.teams ?? [];
  if (!state.teamsEditable && !teams.length) return null;
  return <section className="panel team-manager"><h2>Команды</h2>
    <p className="muted">{state.teamsEditable ? 'Распределите игроков до первой ставки или начала игры. Остальные играют за себя.' : 'Состав команд зафиксирован до конца игры.'}</p>
    {state.teamsEditable && <form onSubmit={async e => { e.preventDefault(); if (!name.trim()) return; await onCommand({type:'createTeam', teamId:makeId(), name, color}); setName(''); }}>
      <label>Название команды<input value={name} onChange={e=>setName(e.target.value)} maxLength={40} disabled={disabled} /></label>
      <label>Цвет<select value={color} onChange={e=>setColor(e.target.value)} disabled={disabled}>{TEAM_COLORS.map((value,i)=><option key={value} value={value}>{['Синий','Красный','Зелёный','Фиолетовый','Оранжевый','Бирюзовый'][i]}</option>)}</select></label>
      <button disabled={disabled || !name.trim() || teams.length >=20}>Создать команду</button>
    </form>}
    {teams.map(team=><div className="team-manager__row" key={team.id}><span><span style={{color:team.color}}>● </span>{team.name} · {state.players.filter(p=>p.teamId===team.id).length}</span>{state.teamsEditable && <button className="secondary" disabled={disabled} onClick={()=>void onCommand({type:'deleteTeam',teamId:team.id})}>Удалить</button>}</div>)}
    {state.players.map(player=><label className="team-manager__row" key={player.id}><span>{player.name}</span><select aria-label={`Команда игрока ${player.name}`} disabled={disabled || !state.teamsEditable} value={player.teamId ?? ''} onChange={e=>void onCommand({type:'assignTeam',playerId:player.id,teamId:e.target.value || null})}><option value="">Сам за себя</option>{teams.map(team=><option key={team.id} value={team.id}>{team.name}</option>)}</select></label>)}
  </section>;
}
