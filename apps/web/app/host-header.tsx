'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import styles from './player-menu.module.css';

type Destination = 'leave' | '/admin' | '/profile';
type Props = {
  room: string;
  connected: boolean;
  roundLabel?: string;
  musicPlaying: boolean;
  beforeLeave: () => Promise<void>;
  onExit: () => void;
};

export default function HostHeader({ room, connected, roundLabel, musicPlaying, beforeLeave, onExit }: Props) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const detailsId = useId();
  const dialogId = useId();
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [leaving, setLeaving] = useState(false);
  const focusStay = useCallback((element: HTMLButtonElement | null) => { element?.focus(); }, []);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part.match(/[\p{L}\p{N}]/u)?.[0] ?? '').join('').toLocaleUpperCase('ru');

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/auth/get-session', { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(session => {
        if (!controller.signal.aborted && typeof session?.user?.name === 'string') setName(session.user.name);
      }).catch(() => { /* Keep the fallback avatar if there is no account session. */ });
    return () => controller.abort();
  }, []);

  function openMenu() {
    const menu = dialog.current;
    const rect = trigger.current?.getBoundingClientRect();
    if (!menu || !rect || menu.open) return;
    menu.style.setProperty('--player-menu-top', `${rect.bottom + 6}px`);
    menu.style.setProperty('--player-menu-right', `${Math.max(12, document.documentElement.clientWidth - rect.right)}px`);
    menu.showModal();
    setOpen(true);
  }

  function confirm(next: Destination) {
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDestination(next);
  }

  function stay() {
    setDestination(null);
    const item = previous.current?.dataset.hostDestination;
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`[data-host-destination="${item}"]`)?.focus());
  }

  async function leave() {
    if (!destination || leaving) return;
    setLeaving(true);
    try { await beforeLeave(); }
    finally {
      dialog.current?.close();
      if (destination === 'leave') onExit();
      router.push(destination === 'leave' ? '/admin' : destination);
    }
  }

  return <header className="host-session-header">
    <div className="host-header__title">
      <div className="host-header__brand"><span aria-hidden="true">♫</span> melody.</div>
      <h1>Пульт ведущего</h1>
    </div>
    <button ref={trigger} type="button" className={`${styles.trigger} host-header__avatar`}
      aria-label="Меню ведущего" aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId} onClick={openMenu}>
      {initials ? <span aria-hidden="true">{initials}</span> : <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="8" r="3" /><path d="M5.5 20v-1a6.5 6.5 0 0 1 13 0v1" strokeLinecap="round" />
      </svg>}
      <span className="host-header__chevron" aria-hidden="true">⌄</span>
    </button>
    <div className="host-header__meta">
      <span>Комната <strong>{room}</strong></span>
      <span className={connected ? 'connection' : 'connection offline'}>{connected ? '● На связи' : '● Нет связи'}</span>
    </div>
    {roundLabel && <p className="host-header__round">{roundLabel}</p>}
    <dialog ref={dialog} id={dialogId} className={styles.dialog} aria-labelledby={titleId}
      aria-describedby={detailsId} onClose={() => {
        setDestination(null);
        setLeaving(false);
        setOpen(false);
        trigger.current?.focus();
      }}
      onCancel={event => {
        if (leaving || destination) event.preventDefault();
        if (destination && !leaving) stay();
      }}
      onClick={event => {
        if (event.target === event.currentTarget && !leaving) dialog.current?.close();
      }}>
      <div className={styles.surface}>
        {destination ? <>
          <h2 id={titleId}>{destination === 'leave' ? 'Покинуть комнату?' : 'Остановить музыку и перейти?'}</h2>
          <p id={detailsId} className={styles.detail}>
            {musicPlaying ? 'Музыка остановится. Комната и очки игроков сохранятся.' : 'Комната и очки игроков сохранятся.'}
          </p>
          <button type="button" className={styles.action} ref={focusStay} onClick={stay} disabled={leaving}>Остаться</button>
          <button type="button" className={styles.danger} onClick={() => void leave()} disabled={leaving}>
            {leaving ? 'Останавливаем…' : destination === 'leave' ? 'Покинуть комнату' : 'Остановить и перейти'}
          </button>
        </> : <>
          <h2 id={titleId}>Меню ведущего</h2>
          <p id={detailsId} className={styles.detail}>{name || `Комната ${room}`}</p>
          {([{ url: '/admin', key: 'games', label: 'Мои игры' }, { url: '/profile', key: 'stats', label: 'Моя статистика' }] as const)
            .map(({ url, key, label }) => <Link key={url} className={styles.action} href={url} data-host-destination={key} onNavigate={event => {
              if (musicPlaying) { event.preventDefault(); confirm(url); }
              else dialog.current?.close();
            }}>{label}</Link>)}
          <button type="button" className={styles.danger} data-host-destination="leave" onClick={() => confirm('leave')}>Покинуть комнату</button>
        </>}
      </div>
    </dialog>
  </header>;
}
