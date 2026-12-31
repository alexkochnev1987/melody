'use client';

import { competitors, competitorKey, sameCompetitor, competitorLabel } from '@/lib/competitors';
import { getPlayerView, type PlayerSnapshot } from '@/lib/player-view';
import SongBoard from './song-board';
import { AuctionBidForm, AuctionSummary } from './auction-panel';
import RoundResult from './round-result';
import ConnectionStatus, { type ConnectionState } from './connection-status';

type Props = {
  state: PlayerSnapshot;
  playerId: string;
  showTable: boolean;
  onShowTable: (show: boolean) => void;
  room: string;
  connected: boolean;
  connectionStatus: ConnectionState;
  onReconnect: () => Promise<void>;
  busy: boolean;
  onBuzz: () => void;
  onChoose: (songId: string) => void;
  onBid: (points: number, seconds: number) => void;
  recoveryCode?: string;
  recoveryBusy: boolean;
  onRefreshRecovery: () => void;
};

export default function PlayerScreen({ state, playerId, room, connected, connectionStatus, onReconnect, busy, onBuzz, onChoose, onBid, showTable, onShowTable,
}: Props) {
  const view = getPlayerView(state, playerId, connected, busy);
  const choosing = state.status === 'revealed' && sameCompetitor(state, state.chooserId, playerId) &&
    state.choiceOpen !== false;
  const ownLeadingBid = state.status === 'bidding' && sameCompetitor(state, state.currentBid?.playerId, playerId);
  const previousBid = state.status === 'bidding'
    ? [...(state.bidHistory ?? [])].reverse().find(bid => sameCompetitor(state, bid.playerId, playerId))
    : null;
  const canShowStop = !state.auctionEnabled ||
    ['openAnswer', 'secondBuzzed'].includes(state.status) || (state.status === 'playing' && !!view.team && sameCompetitor(state, state.currentBid?.playerId, playerId));
  const openWithoutBid = state.auctionEnabled && state.status === 'openAnswer' && !state.currentBid;
  const bidding = state.auctionEnabled === true && state.status === 'bidding';
  const preparing = state.auctionEnabled === true && state.status === 'selected';
  const compact = (bidding || preparing) && !showTable;
  const ranked = competitors(state).sort((a,b) => b.score-a.score || a.name.localeCompare(b.name,'ru'));
  const selfKey = competitorKey(state, playerId);
  const onStop = () => {
    if (!view.canBuzz) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(25);
    onBuzz();
  };

  return (
    <section className={`player-screen${choosing && !showTable ? ' player-screen--choosing' : compact ? ' player-screen--auction' : ''}`} aria-label="Экран игрока">
      <div className="player-screen__meta">
        <span className="eyebrow">КОМНАТА {room}</span>
        <ConnectionStatus status={connectionStatus} onReconnect={onReconnect} />
      </div>

      {compact && <div className="player-screen__auction-balance">Баланс: <strong>{view.score} очков</strong></div>}
      <div className="player-screen__identity">
        <span className="player-screen__eyebrow">ИГРОК</span>
        <strong title={view.name}>{view.name}</strong>
        {view.team && <span style={{color: view.team.color}}>Команда «{view.team.name}» · мой вклад: {view.contribution > 0 ? '+' : ''}{view.contribution}</span>}
      </div>

      <div className="player-screen__stats" aria-label="Личный счёт и место в рейтинге">
        <div className="player-screen__stat">
          <span>{view.team ? 'Баланс команды' : 'Твои очки'}</span>
          <strong>{view.score}</strong>
        </div>
        <div className="player-screen__stat">
          <span>Место в игре</span>
          <strong>{view.rank || '—'}<small> / {view.playersCount}</small></strong>
        </div>
      </div>

      <div aria-label="Разница до соседей по таблице" className="player-screen__gaps">
        {(() => {
          const position=ranked.findIndex(p=>p.id===selfKey);
          const above=position>0?ranked[position-1]:null;
          const below=position>=0&&position<ranked.length-1?ranked[position+1]:null;
          return <>
            <span>↑ До следующего места: <strong>{above ? above.score-view.score+1 : 'Ты лидер'}</strong>{above?' очк.':''}</span>
            <span>↓ Отрыв: <strong>{below ? view.score-below.score : 'Последнее место'}</strong>{below?' очк.':''}</span>
          </>;
        })()}
      </div>
      <nav aria-label="Навигация игрока" className="player-screen__navigation">
        <button type="button" aria-pressed={!showTable} className={!showTable ? '' : 'secondary'} onClick={() => onShowTable(false)}>🎮 Игра</button>
        <button type="button" aria-pressed={showTable} className={showTable ? '' : 'secondary'} onClick={() => onShowTable(true)}>🏆 Таблица</button>
      </nav>
      {showTable && <section aria-label="Таблица результатов" className="player-screen__leaderboard">
        {ranked.map((participant,index) =>
          <div key={participant.id} className={`player-screen__leaderboard-row${participant.id===selfKey ? ' player-screen__leaderboard-row--self' : ''}`}>
            <span>{index+1}. {participant.name}{participant.id===selfKey?' (ты)':''}</span><strong>{participant.score}</strong>
          </div>)}
      </section>}
      {!showTable && <div className="player-screen__center" aria-live="polite" aria-atomic="true">
        <span className="player-screen__round">РАУНД {state.round} ИЗ {state.totalRounds} · {state.song.availablePoints ?? state.song.points} ОЧКОВ</span>
        <h1>{choosing ? 'Твой выбор!' : view.title}</h1>
        <p>{choosing ? 'Выбери категорию и мелодию' : view.description}</p>
        {state.auctionEnabled && (state.status === 'playing' || state.status === 'buzzed') && state.currentBid &&
          <div className="player-screen__active-bid">
            <strong>{competitorLabel(state, state.currentBid?.playerId)} · {state.currentBid.points} очков / {state.currentBid.seconds} с</strong>
            {state.status === 'playing' && <span>Осталось ~{Math.max(0, Math.ceil(state.remainingSeconds ?? state.currentBid.seconds))} с</span>}
          </div>}
        {view.answer && choosing && state.song.title && <div className="player-screen__compact-result" role="status"><strong>{state.roundResult && sameCompetitor(state, state.roundResult.playerId, playerId) ? `✓ Угадано · +${state.roundResult.points} очков` : 'Предыдущая мелодия'}</strong><span>{state.song.title} — {state.song.artist}</span></div>}
        {view.answer && !choosing && <RoundResult song={state.song} result={state.roundResult} players={state.players} teams={state.teams} />}
        {(bidding || preparing) && <div className="player-screen__auction">
          <AuctionSummary bid={state.currentBid} players={state.players} teams={state.teams}
            category={state.song.category ?? 'Разное'} nominal={state.song.points} introHint={state.introHint} compact
            withoutAuction={preparing && state.skipAuction && !state.currentBid} />
        </div>}
        {state.revealedHints && state.revealedHints.length > 0 && !choosing &&
          <div className="player-screen__hints">
            {state.revealedHints.map((hint, i) => <p key={i}>💡 {hint}</p>)}
          </div>
        }
        {choosing && <div className="player-screen__picker">
          <SongBoard compact songs={state.board ?? []} disabled={busy || !connected} onChoose={onChoose} />
        </div>}
      </div>}

      {bidding && <div className="player-screen__bid-action" hidden={showTable}>
        {ownLeadingBid ? <div className="player-screen__bid-confirmation" role="status">
          <strong>{view.team ? '✓ Ставка команды принята' : '✓ Твоя ставка принята'}</strong>
          <span>{state.currentBid?.points} очков · {state.currentBid?.seconds} секунд</span>
          <small>{view.team ? 'Перебить ставку может только другой участник соревнования.' : 'Теперь тебя может перебить только другой участник.'}</small>
        </div> : <>
          {previousBid && <div className="player-screen__bid-previous" role="status">
            Твою ставку {previousBid.points} очков / {previousBid.seconds} секунд перебили.
          </div>}
          <AuctionBidForm key={state.song.id}
            bid={state.currentBid}
            nominal={state.song.points} balance={view.score}
            disabled={!connected || busy} onBid={onBid} />
        </>}
      </div>}

      {(!showTable || openWithoutBid) && !choosing && !bidding && !preparing && canShowStop && state.status !== 'revealed' && state.status !== 'finished' && <div className="player-screen__action">
        <button
          type="button"
          className={`player-screen__stop${view.canBuzz ? ' player-screen__stop--active' : ''}`}
          disabled={!view.canBuzz}
          aria-label={view.canBuzz && view.buttonLabel === 'STOP' ? 'Я знаю ответ. Нажать STOP' : view.buttonLabel}
          onClick={onStop}
        >
          <strong>{view.buttonLabel}</strong>
          <span>{view.buttonHint}</span>
        </button>
      </div>}
    </section>
  );
}
