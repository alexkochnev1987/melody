'use client';

import { useEffect, useId, useRef, useState } from 'react';
import styles from './player-menu.module.css';

type Props = {
  name: string;
  room: string;
  confirmExit: boolean;
  onExit: () => void;
};

export default function PlayerMenu({ name, room, confirmExit, onExit }: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const restoreExitFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const initial = name.match(/\p{L}|\p{N}/u)?.[0] ?? '?';

  function openMenu() {
    const menu = dialog.current;
    const button = trigger.current;
    if (!menu || !button || menu.open) return;
    const rect = button.getBoundingClientRect();
    menu.style.setProperty('--player-menu-top', `${rect.bottom + 6}px`);
    menu.style.setProperty('--player-menu-right', `${Math.max(12, document.documentElement.clientWidth - rect.right)}px`);
    menu.showModal();
    setOpen(true);
  }

  useEffect(() => {
    if (!confirming && restoreExitFocus.current) {
      restoreExitFocus.current = false;
      exitButton.current?.focus();
    }
  }, [confirming]);

  function cancelExit() {
    restoreExitFocus.current = true;
    setConfirming(false);
  }

  function leave() {
    dialog.current?.close();
    onExit();
  }

  return <>
    <button ref={trigger} type="button" className={styles.trigger} aria-label="Меню игрока"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId} onClick={openMenu}>
      <span aria-hidden="true">{initial.toLocaleUpperCase('ru')}</span>
    </button>
    <dialog
      ref={dialog}
      id={dialogId}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={() => {
        setOpen(false);
        setConfirming(false);
        trigger.current?.focus();
      }}
      onCancel={event => {
        if (confirming) {
          event.preventDefault();
          cancelExit();
        }
      }}
      onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className={styles.surface}>
        {confirming ? <>
          <h2 id={titleId}>Выйти из комнаты?</h2>
          <p id={descriptionId} className={styles.detail}>Игра ещё идёт. Если хочешь продолжить, останься в комнате.</p>
          <button type="button" className={styles.action} ref={element => element?.focus()}
            onClick={cancelExit}>Остаться</button>
          <button type="button" className={styles.danger} onClick={leave}>Выйти из комнаты</button>
        </> : <>
          <h2 id={titleId}>{name.trim() || 'Игрок'}</h2>
          <p id={descriptionId} className={styles.detail}>Комната {room}</p>
          <a className={styles.action} href="/profile">Моя статистика</a>
          <button ref={exitButton} type="button" className={styles.danger} onClick={() => {
            if (confirmExit) setConfirming(true);
            else leave();
          }}>Выйти из комнаты</button>
        </>}
      </div>
    </dialog>
  </>;
}
