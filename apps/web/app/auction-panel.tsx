'use client';

import { useState } from 'react';
import type { Player } from '@/lib/game';
type PublicBid = { playerId: string; points: number; seconds: number; commandId: string };

type Shared = {
  bid?: PublicBid | null;
  players: Player[];
  category: string;
  nominal: number;
  introHint?: string | null;
};

/** Same read-only auction snapshot is shown on player, host and TV. */
export function AuctionSummary({ bid, players, category, nominal, introHint, compact = false }: Shared & { compact?: boolean }) {
  const leader = bid ? players.find(player => player.id === bid.playerId) : null;
  return <section className={`auction-summary${compact ? ' auction-summary--compact' : ''}`} aria-live="polite">
    <div className="auction-summary__heading">
      <span>♫ {category}</span><span>Номинал: {nominal} очков</span>
    </div>
    {introHint && <blockquote className="auction-summary__hint"><span>ШУТОЧНАЯ ПОДСКАЗКА</span>{introHint}</blockquote>}
    {bid ? <div className="auction-summary__leader">
      <div className="auction-summary__label">ЛИДИРУЮЩАЯ СТАВКА</div>
      <strong>{leader?.name ?? 'Игрок'}</strong>
      <div className="auction-summary__values">
        <div><b>{bid.points}</b><span>очков</span></div>
        <span className="auction-summary__divider">/</span>
        <div><b>{bid.seconds}</b><span>секунд</span></div>
      </div>
    </div> : <div className="auction-summary__empty">Ставок пока нет — стань первым!</div>}
  </section>;
}

type FormProps = Shared & {
  disabled: boolean;
  onBid: (points: number, seconds: number) => void;
  balance: number;
};

export function AuctionBidForm({ bid, nominal, balance, disabled, onBid }: FormProps) {
  // Untouched fields follow the leading bid. Typed drafts survive incoming
  // WebSocket updates and are validated against the latest bid before sending.
  const [pointsDraft, setPointsInput] = useState<string | null>(null);
  const [secondsDraft, setSecondsInput] = useState<string | null>(null);
  const pointsInput = pointsDraft ?? String(bid?.points ?? nominal);
  const secondsInput = secondsDraft ?? String(bid?.seconds ?? 10);
  const points = Number(pointsInput);
  const seconds = Number(secondsInput);
  const good = pointsInput.trim() !== '' && secondsInput.trim() !== '' &&
    Number.isSafeInteger(points) && points >= nominal && points <= 100000 && points <= balance && balance > 0 &&
    Number.isSafeInteger(seconds) && seconds >= 2 &&
    (!bid || (points >= bid.points && seconds <= bid.seconds &&
      (points > bid.points || seconds < bid.seconds)));
  const reason = balance <= 0 ? 'Очки закончились — ты пока не можешь делать ставки' : !Number.isSafeInteger(points) || points < nominal || points > 100000
    ? `Не меньше ${nominal} и не больше 100 000 очков`
    : points > balance ? `На балансе ${balance} очков. Ставка не может быть выше` : !Number.isSafeInteger(seconds) || seconds < 2
      ? 'Минимум 2 секунды, только целое число'
      : !good ? 'Увеличь очки или сократи время, не ухудшая другой показатель' : '';

  const minPoints = Math.max(nominal, bid?.points ?? nominal);
  const maxPoints = Math.min(balance, 100000);
  const maxSeconds = bid?.seconds ?? Infinity;

  return <section className="auction-bid-form" aria-label="Сделать ставку">
    <h2 className="auction-bid-form__title">Твоя ставка</h2>
    <div className="auction-bid-form__fields">
      <div className="auction-stepper">
        <label htmlFor="auction-points">Очки</label>
        <div className="auction-stepper__controls">
          <button type="button" className="secondary" aria-label="Уменьшить ставку на 10 очков"
            disabled={disabled || !Number.isSafeInteger(points) || points - 10 < minPoints}
            onClick={() => setPointsInput(String(points - 10))}>−</button>
          <input id="auction-points" type="number" inputMode="numeric" min={minPoints} max={maxPoints} step="1"
            disabled={disabled} value={pointsInput} onChange={e => setPointsInput(e.target.value)} aria-label="Очки ставки" />
          <button type="button" className="secondary" aria-label="Увеличить ставку на 10 очков"
            disabled={disabled || !Number.isSafeInteger(points) || points + 10 > maxPoints}
            onClick={() => setPointsInput(String(points + 10))}>+</button>
        </div>
      </div>
      <div className="auction-stepper">
        <label htmlFor="auction-seconds">Секунды</label>
        <div className="auction-stepper__controls">
          <button type="button" className="secondary" aria-label="Уменьшить время на 1 секунду"
            disabled={disabled || !Number.isSafeInteger(seconds) || seconds <= 2}
            onClick={() => setSecondsInput(String(seconds - 1))}>−</button>
          <input id="auction-seconds" type="number" inputMode="numeric" min="2" max={bid?.seconds} step="1"
            disabled={disabled} value={secondsInput} onChange={e => setSecondsInput(e.target.value)} aria-label="Время ставки в секундах" />
          <button type="button" className="secondary" aria-label="Увеличить время на 1 секунду"
            disabled={disabled || !Number.isSafeInteger(seconds) || seconds >= Math.min(maxSeconds, 86400)}
            onClick={() => setSecondsInput(String(seconds + 1))}>+</button>
        </div>
      </div>
    </div>
    <p className="auction-bid-form__feedback" role="status">{reason || 'Ставка готова к отправке'}</p>
    <p className="auction-bid-form__rules">Угадал: <strong>+{Number.isSafeInteger(points) ? points : '—'}</strong> · Ошибка или время вышло: <b>−{Number.isSafeInteger(points) ? points : '—'}</b></p>
    <button type="button" disabled={disabled || !good} onClick={() => onBid(points,seconds)}>
      {bid ? 'Перебить ставку' : 'Сделать ставку'}
    </button>
  </section>;
}
