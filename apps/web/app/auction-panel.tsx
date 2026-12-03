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
export function AuctionSummary({ bid, players, category, nominal, introHint, compact = false, host = false }: Shared & { compact?: boolean; host?: boolean }) {
  const leader = bid ? players.find(player => player.id === bid.playerId) : null;
  return <section className={`auction-summary${compact ? ' auction-summary--player' : ''}`} aria-live="polite">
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
    </div> : <div className="auction-summary__empty">{host ? 'Ставок пока нет' : 'Ставок пока нет — стань первым!'}</div>}
  </section>;
}

type FormProps = Pick<Shared, 'bid' | 'nominal'> & {
  disabled: boolean;
  onBid: (points: number, seconds: number) => void;
  balance: number;
};

export function AuctionBidForm({ bid, nominal, balance, disabled, onBid }: FormProps) {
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
  const reason = balance <= 0 ? 'Очки закончились — ты пока не можешь делать ставки'
    : pointsInput === '' || secondsInput === '' ? 'Введи очки и секунды'
    : !Number.isSafeInteger(points) || points < nominal || points > 100000
      ? `Не меньше ${nominal} и не больше 100 000 очков`
      : points > balance ? `На балансе ${balance} очков. Ставка не может быть выше`
        : !Number.isSafeInteger(seconds) || seconds < 2 ? 'Минимум 2 секунды, только целое число'
          : !good ? 'Повысь очки или сократи время, не ухудшая другое' : '';

  const nudges = {
    lessPoints: () => setPointsInput(String(points - 10)),
    morePoints: () => setPointsInput(String(points + 10)),
    lessTime: () => setSecondsInput(String(Math.max(2, seconds - 1))),
    moreTime: () => setSecondsInput(String(seconds + 1)),
  };
  const nudgeDisabled = {
    lessPoints: disabled || points - 10 < nominal,
    morePoints: disabled || points + 10 > Math.min(balance, 100000),
    lessTime: disabled || seconds <= 2,
    moreTime: disabled || seconds >= 86400,
  };
  const nudge = (key: keyof typeof nudges, label: string, short: string) => (
    <button type="button" className="secondary" disabled={nudgeDisabled[key]} onClick={nudges[key]} aria-label={label}>{short}</button>
  );

  return <section className="auction-bid-form" aria-label="Сделать ставку">
    <p className="auction-bid-form__balance">Твой баланс: <strong>{balance} очков</strong></p>
    <div className="auction-bid-form__fields">
      <div>
        <label htmlFor="auction-points">Очки</label>
        <div className="auction-bid-form__stepper">
          {nudge('lessPoints', 'Уменьшить ставку на 10 очков', '−')}
          <input id="auction-points" type="number" inputMode="numeric" min={nominal} max={100000} step="10"
            value={pointsInput} onChange={e => setPointsInput(e.target.value)} aria-label="Очки ставки" />
          {nudge('morePoints', 'Увеличить ставку на 10 очков', '+')}
        </div>
      </div>
      <div>
        <label htmlFor="auction-seconds">Секунды</label>
        <div className="auction-bid-form__stepper">
          {nudge('lessTime', 'Уменьшить время на 1 секунду', '−')}
          <input id="auction-seconds" type="number" inputMode="numeric" min="2" step="1"
            value={secondsInput} onChange={e => setSecondsInput(e.target.value)} aria-label="Время ставки в секундах" />
          {nudge('moreTime', 'Увеличить время на 1 секунду', '+')}
        </div>
      </div>
    </div>
    <div className="auction-bid-form__quick">
      {nudge('lessPoints', 'Уменьшить ставку на 10 очков', '−10 очков')}
      {nudge('morePoints', 'Увеличить ставку на 10 очков', '+10 очков')}
      {nudge('lessTime', 'Уменьшить время на 1 секунду', '−1 секунда')}
      {nudge('moreTime', 'Увеличить время на 1 секунду', '+1 секунда')}
    </div>
    <div className="auction-bid-form__feedback">
      {reason && <p className="auction-bid-form__error" role="status">{reason}</p>}
      <p className="auction-bid-form__rules">Угадал: +{pointsInput && Number.isSafeInteger(points) ? points : '—'} · Ошибка или время вышло: −{pointsInput && Number.isSafeInteger(points) ? points : '—'}</p>
    </div>
    <button type="button" className="auction-bid-form__submit" disabled={disabled || !good} onClick={() => onBid(points, seconds)}>
      <span>{bid ? 'Перебить ставку' : 'Сделать ставку'}</span>
      {good && <span className="auction-bid-form__amount"> · {points} очк. / {seconds} с</span>}
    </button>
  </section>;
}
