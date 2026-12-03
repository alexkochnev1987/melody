'use client';

import { useRef, useState } from 'react';
import { MIN_BID_SECONDS, MAX_BID_SECONDS, MAX_BID_POINTS, type Player } from '@/lib/game';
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
  const editingPoints = useRef(false);
  const editingSeconds = useRef(false);
  const minPoints = Math.max(nominal, bid?.points ?? nominal);
  const maxPoints = Math.min(balance, MAX_BID_POINTS);
  const maxSeconds = Math.min(MAX_BID_SECONDS, bid?.seconds ?? MAX_BID_SECONDS);
  const pointsInput = pointsDraft ?? String(minPoints);
  const secondsInput = secondsDraft ?? String(maxSeconds);
  const points = Number(pointsInput);
  const seconds = Number(secondsInput);
  const isIntegerDraft = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
  const hasValidPoints = isIntegerDraft(pointsInput) && points >= minPoints && points <= maxPoints;
  const hasValidSeconds = isIntegerDraft(secondsInput) && seconds >= MIN_BID_SECONDS && seconds <= maxSeconds;
  const improves = !bid || points > bid.points || seconds < bid.seconds;
  const good = balance > 0 && hasValidPoints && hasValidSeconds && improves;
  const reason = balance <= 0 ? 'Очки закончились — ты пока не можешь делать ставки'
    : maxPoints < minPoints ? `На балансе ${balance} очков, а нужно минимум ${minPoints}`
      : !hasValidPoints ? `Очки: целое число от ${minPoints} до ${maxPoints}`
          : !hasValidSeconds ? (maxSeconds === MIN_BID_SECONDS ? `Время: только ${MIN_BID_SECONDS} с` : `Время: целое число от ${MIN_BID_SECONDS} до ${maxSeconds} с`)
            : !improves ? 'Добавь очки или сократи время' : '';

  const nudges = {
    lessPoints: () => setPointsInput(String(Math.max(minPoints, points - 10))),
    morePoints: () => setPointsInput(String(Math.min(maxPoints, points + 10))),
    lessTime: () => setSecondsInput(String(seconds - 1)),
    moreTime: () => setSecondsInput(String(seconds + 1)),
  };
  const nudgeDisabled = {
    lessPoints: disabled || !hasValidPoints || points <= minPoints,
    morePoints: disabled || !hasValidPoints || points >= maxPoints,
    lessTime: disabled || !hasValidSeconds || seconds <= MIN_BID_SECONDS,
    moreTime: disabled || !hasValidSeconds || seconds >= maxSeconds,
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
          <input id="auction-points" type="number" inputMode="numeric" min={minPoints} max={maxPoints} step="1" aria-invalid={!hasValidPoints}
            value={pointsInput}
            onChange={e => { editingPoints.current = true; setPointsInput(e.target.value); }}
            onBlur={event => {
              if (editingPoints.current && (!hasValidPoints || !event.currentTarget.validity.valid)) setPointsInput('');
              editingPoints.current = false;
            }}
            aria-label="Очки ставки" />
          {nudge('morePoints', 'Увеличить ставку на 10 очков', '+')}
        </div>
      </div>
      <div>
        <label htmlFor="auction-seconds">Секунды</label>
        <div className="auction-bid-form__stepper">
          {nudge('lessTime', 'Уменьшить время на 1 секунду', '−')}
          <input id="auction-seconds" type="number" inputMode="numeric" min={MIN_BID_SECONDS} max={maxSeconds} step="1" aria-invalid={!hasValidSeconds}
            value={secondsInput}
            onChange={e => { editingSeconds.current = true; setSecondsInput(e.target.value); }}
            onBlur={event => {
              if (editingSeconds.current && (!hasValidSeconds || !event.currentTarget.validity.valid)) setSecondsInput('');
              editingSeconds.current = false;
            }}
            aria-label="Время ставки в секундах" />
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
    <button type="button" className="auction-bid-form__submit" disabled={disabled || !good} onClick={() => { if (!disabled && good) onBid(points, seconds); }}>
      <span>{bid ? 'Перебить ставку' : 'Сделать ставку'}</span>
      {good && <span className="auction-bid-form__amount"> · {points} очк. / {seconds} с</span>}
    </button>
  </section>;
}
