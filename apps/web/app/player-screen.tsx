'use client';

import { getPlayerView, type PlayerSnapshot } from '@/lib/player-view';
import SongBoard from './song-board';
import { AuctionBidForm, AuctionSummary } from './auction-panel';
import RoundResult from './round-result';

type Props = {
  state: PlayerSnapshot;
  playerId: string;
  showTable: boolean;
  onShowTable: (show: boolean) => void;
  room: string;
  connected: boolean;
  busy: boolean;
  onBuzz: () => void;
  onChoose: (songId: string) => void;
  onBid: (points: number, seconds: number) => void;
  recoveryCode?: string;
  recoveryBusy: boolean;
  onRefreshRecovery: () => void;
};

export default function PlayerScreen({ state, playerId, room, connected, busy, onBuzz, onChoose, onBid, showTable, onShowTable,
}: Props) {
  const view = getPlayerView(state, playerId, connected, busy);
  const choosing = state.status === 'revealed' && state.chooserId === playerId &&
    state.choiceOpen !== false;
  const ownLeadingBid = state.status === 'bidding' && state.currentBid?.playerId === playerId;
  const previousBid = state.status === 'bidding'
    ? [...(state.bidHistory ?? [])].reverse().find(bid => bid.playerId === playerId)
    : null;
  const canShowStop = !state.auctionEnabled ||
    ['openAnswer', 'secondBuzzed'].includes(state.status);
  const bidding = state.auctionEnabled === true && state.status === 'bidding';
  const preparing = state.auctionEnabled === true && state.status === 'selected';
  const compact = (bidding || preparing) && !showTable;
  const ranked = [...state.players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ru'));
  const position = ranked.findIndex(participant => participant.id === playerId);
  const ahead = position > 0 ? ranked[position - 1] : null;
  const behind = position >= 0 && position + 1 < ranked.length ? ranked[position + 1] : null;
  const neighbors = [
    ...(ahead ? [{ player: ahead, gap: ahead.score - view.score, arrow: '↑', label: 'Игрок впереди' }] : []),
    ...(behind ? [{ player: behind, gap: view.score - behind.score, arrow: '↓', label: 'Игрок позади' }] : []),
  ];
  const neighborGaps = neighbors.length > 0 && (
    <div role="group" aria-label="Разница в очках с соседями по таблице" className="player-screen__neighbor-gaps">
      {neighbors.map(({ player, gap, arrow, label }) => (
        <div className="player-screen__neighbor-gap" key={player.id}>
          <span role="img" aria-label={label}>{arrow}</span>
          <span className="player-screen__neighbor-name" title={player.name}>{player.name}</span>
          <strong>{gap === 0 ? 'поровну' : `${gap} очк.`}</strong>
        </div>
      ))}
    </div>
  );
  const onStop = () => {
    if (!view.canBuzz) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(25);
    onBuzz();
  };

  return (
    <section className={`player-screen${choosing && !showTable ? ' player-screen--choosing' : compact ? ' player-screen--auction' : ''}`} aria-label="Экран игрока">
      <div className="player-screen__meta">
        <span className="eyebrow">КОМНАТА {room}</span>
        <span className={connected ? 'connection' : 'connection offline'}>
          {connected ? '● На связи' : '● Нет связи'}
        </span>
      </div>

      {compact && <div className="player-screen__auction-balance">Баланс: <strong>{view.score} очков</strong></div>}
      <div className="player-screen__identity">
        <span className="player-screen__eyebrow">ИГРОК</span>
        <strong title={view.name}>{view.name}</strong>
      </div>

      <div className="player-screen__stats" aria-label="Личный счёт и место в рейтинге">
        <div className="player-screen__stat">
          <span>Твои очки</span>
          <strong>{view.score}</strong>
        </div>
        <div className="player-screen__stat">
          <span>Место в игре</span>
          <strong>{view.rank || '—'}<small> / {view.playersCount}</small></strong>
        </div>
      </div>

      {!showTable && <div aria-label="Разница до соседей по таблице" className="player-screen__gaps">
        <span>↑ До следующего места: <strong>{ahead ? ahead.score - view.score + 1 : 'Ты лидер'}</strong>{ahead ? ' очк.' : ''}</span>
        <span>↓ Отрыв: <strong>{behind ? view.score - behind.score : 'Последнее место'}</strong>{behind ? ' очк.' : ''}</span>
      </div>}
      <nav aria-label="Навигация игрока" className="player-screen__navigation">
        <button type="button" aria-pressed={!showTable} className={!showTable ? '' : 'secondary'} onClick={() => onShowTable(false)}>🎮 Игра</button>
        <button type="button" aria-pressed={showTable} className={showTable ? '' : 'secondary'} onClick={() => onShowTable(true)}>🏆 Таблица</button>
      </nav>
      {showTable && <section aria-label="Таблица результатов" className="player-screen__leaderboard">
        {neighborGaps}
        {ranked.map((participant,index) =>
          <div key={participant.id} className={`player-screen__leaderboard-row${participant.id===playerId ? ' player-screen__leaderboard-row--self' : ''}`}>
            <span>{index+1}. {participant.name}{participant.id===playerId?' (ты)':''}</span><strong>{participant.score}</strong>
          </div>)}
      </section>}
      {!showTable && <div className="player-screen__center" aria-live="polite" aria-atomic="true">
        <span className="player-screen__round">РАУНД {state.round} ИЗ {state.totalRounds} · {state.song.availablePoints ?? state.song.points} ОЧКОВ</span>
        <h1>{choosing ? 'Твой выбор!' : view.title}</h1>
        <p>{choosing ? 'Выбери категорию и мелодию' : view.description}</p>
        {state.auctionEnabled && (state.status === 'playing' || state.status === 'buzzed') && state.currentBid &&
          <div className="player-screen__active-bid">
            <strong>{state.players.find(p => p.id === state.currentBid?.playerId)?.name ?? 'Игрок'} · {state.currentBid.points} очков / {state.currentBid.seconds} с</strong>
            {state.status === 'playing' && <span>Осталось ~{Math.max(0, Math.ceil(state.remainingSeconds ?? state.currentBid.seconds))} с</span>}
          </div>}
        {view.answer && choosing && state.song.title && <div className="player-screen__compact-result" role="status"><strong>{state.roundResult?.playerId === playerId ? `✓ Угадано · +${state.roundResult.points} очков` : 'Предыдущая мелодия'}</strong><span>{state.song.title} — {state.song.artist}</span></div>}
        {view.answer && !choosing && <RoundResult song={state.song} result={state.roundResult} players={state.players} />}
        {(bidding || preparing) && <div className="player-screen__auction">
          <AuctionSummary bid={state.currentBid} players={state.players}
            category={state.song.category ?? 'Разное'} nominal={state.song.points} introHint={state.introHint} compact />
          {neighborGaps && <div className="player-screen__auction-gaps">{neighborGaps}</div>}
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
          <strong>✓ Твоя ставка принята</strong>
          <span>{state.currentBid?.points} очков · {state.currentBid?.seconds} секунд</span>
          <small>Теперь тебя может перебить только другой участник.</small>
        </div> : <>
          {previousBid && <div className="player-screen__bid-previous" role="status">
            Твою ставку {previousBid.points} очков / {previousBid.seconds} секунд перебили.
          </div>}
          <AuctionBidForm key={state.song.id}
            bid={state.currentBid}
            nominal={state.song.points} balance={state.players.find(p => p.id === playerId)?.score ?? 0}
            disabled={!connected || busy} onBid={onBid} />
        </>}
      </div>}

      {!showTable && !choosing && !bidding && !preparing && canShowStop && state.status !== 'revealed' && state.status !== 'finished' && <div className="player-screen__action">
        <button
          type="button"
          className={`player-screen__stop${view.canBuzz ? ' player-screen__stop--active' : ''}`}
          disabled={!view.canBuzz}
          aria-label={view.canBuzz ? 'Я знаю ответ. Нажать STOP' : view.buttonLabel}
          onClick={onStop}
        >
          <strong>{view.buttonLabel}</strong>
          <span>{view.buttonHint}</span>
        </button>
      </div>}
    </section>
  );
}
