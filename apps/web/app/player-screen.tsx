'use client';

import { getPlayerView, type PlayerSnapshot } from '@/lib/player-view';
import SongBoard from './song-board';
import { AuctionBidForm, AuctionSummary } from './auction-panel';
import RoundResult from './round-result';
import { useState } from 'react';

type Props = {
  state: PlayerSnapshot;
  playerId: string;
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

export default function PlayerScreen({ state, playerId, room, connected, busy, onBuzz, onChoose, onBid,
}: Props) {
  const [showTable, setShowTable] = useState(false);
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
  const auctionLayout = !showTable && (bidding || preparing);
  const remaining = Math.max(0, Math.ceil(state.remainingSeconds ?? state.currentBid?.seconds ?? 0));
  const timer = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const navigation = <nav aria-label="Навигация игрока" className="player-screen__navigation">
    <button type="button" aria-pressed={!showTable} className={!showTable ? '' : 'secondary'} onClick={() => setShowTable(false)}>🎮 Игра</button>
    <button type="button" aria-pressed={showTable} className={showTable ? '' : 'secondary'} onClick={() => setShowTable(true)}>🏆 Таблица</button>
  </nav>;
  const onStop = () => {
    if (!view.canBuzz) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(25);
    onBuzz();
  };

  return (
    <section className={`player-screen${choosing && !showTable ? ' player-screen--choosing' : auctionLayout ? ' player-screen--auction' : ''}`} aria-label="Экран игрока">
      <div className="player-screen__information">
      <div className="player-screen__meta">
        <span className="eyebrow">КОМНАТА {room}</span>
        <span className={connected ? 'connection' : 'connection offline'}>
          {connected ? '● На связи' : '● Нет связи'}
        </span>
      </div>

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

      <div aria-label="Разница до соседей по таблице" className="player-screen__gaps">
        {(() => {
          const ranked=[...state.players].sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'ru'));
          const position=ranked.findIndex(p=>p.id===playerId);
          const above=position>0?ranked[position-1]:null;
          const below=position>=0&&position<ranked.length-1?ranked[position+1]:null;
          return <>
            <span>↑ До следующего места: <strong>{above ? above.score-view.score+1 : 'Ты лидер'}</strong>{above?' очк.':''}</span>
            <span>↓ Отрыв: <strong>{below ? view.score-below.score : 'Последнее место'}</strong>{below?' очк.':''}</span>
          </>;
        })()}
      </div>
      {!auctionLayout && navigation}
      {showTable && <section aria-label="Таблица результатов" className="player-screen__leaderboard">
        {[...state.players].sort((a,b) => b.score-a.score || a.name.localeCompare(b.name,'ru')).map((participant,index) =>
          <div key={participant.id} className={`player-screen__leaderboard-row${participant.id===playerId ? ' player-screen__leaderboard-row--self' : ''}`}>
            <span>{index+1}. {participant.name}{participant.id===playerId?' (ты)':''}</span><strong>{participant.score}</strong>
          </div>)}
      </section>}
      {!showTable && <>
      <div className="player-screen__center" aria-live="polite" aria-atomic={!auctionLayout}>
        <span className="player-screen__round">РАУНД {state.round} ИЗ {state.totalRounds}{!auctionLayout && ` · ${state.song.availablePoints ?? state.song.points} ОЧКОВ`}</span>
        <h1>{choosing ? 'Твой выбор!' : view.title}</h1>
        {(!auctionLayout || !connected) && <p>{choosing ? 'Выбери категорию и мелодию' : view.description}</p>}
        {state.auctionEnabled && (state.status === 'playing' || state.status === 'buzzed') && state.currentBid &&
          <div className="player-screen__active-bid">
            <strong>{state.players.find(p => p.id === state.currentBid?.playerId)?.name ?? 'Игрок'} · {state.currentBid.points} очков / {state.currentBid.seconds} с</strong>
            {state.status === 'playing' && <>
              <span className="player-screen__timer" aria-label="Оставшееся время">{timer}</span>
              <progress aria-label="Оставшееся время фрагмента" max={state.currentBid.seconds} value={Math.min(remaining, state.currentBid.seconds)} />
              <span>{state.playbackActive ? 'Осталось времени' : 'Ожидаем воспроизведение'}</span>
            </>}
          </div>}
        {view.answer && choosing && state.song.title && <div className="player-screen__compact-result" role="status"><strong>{state.roundResult?.playerId === playerId ? `✓ Угадано · +${state.roundResult.points} очков` : 'Предыдущая мелодия'}</strong><span>{state.song.title} — {state.song.artist}</span></div>}
        {view.answer && !choosing && <RoundResult song={state.song} result={state.roundResult} players={state.players} />}
        {(bidding || preparing) && <div className="player-screen__auction">
          <AuctionSummary bid={state.currentBid} players={state.players}
            category={state.song.category ?? 'Разное'} nominal={state.song.points} introHint={state.introHint} compact />
        </div>}
        {state.revealedHints && state.revealedHints.length > 0 && !choosing &&
          <div className="player-screen__hints">
            {state.revealedHints.map((hint, i) => <p key={i}>💡 {hint}</p>)}
          </div>
        }
        {choosing && <div className="player-screen__picker">
          <SongBoard compact songs={state.board ?? []} disabled={busy || !connected} onChoose={onChoose} />
        </div>}
      </div>
      </>}
      </div>

      {!showTable && <>
      {bidding && <div className="player-screen__bid-action">
        {ownLeadingBid ? <div className="player-screen__bid-confirmation" role="status">
          <strong>✓ Твоя ставка принята</strong>
          <span>{state.currentBid?.points} очков · {state.currentBid?.seconds} секунд</span>
          <small>Теперь тебя может перебить только другой участник.</small>
        </div> : <>
          {previousBid && <div className="player-screen__bid-previous" role="status">
            Твою ставку {previousBid.points} очков / {previousBid.seconds} секунд перебили.
          </div>}
          <AuctionBidForm key={state.song.id}
            bid={state.currentBid} players={state.players} category={state.song.category ?? 'Разное'}
            nominal={state.song.points} balance={state.players.find(p => p.id === playerId)?.score ?? 0}
            disabled={!connected || busy} onBid={onBid} />
        </>}
      </div>}

      {!choosing && !bidding && !preparing && canShowStop && state.status !== 'revealed' && state.status !== 'finished' && <div className="player-screen__action">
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
      </>}
      {auctionLayout && navigation}
    </section>
  );
}
