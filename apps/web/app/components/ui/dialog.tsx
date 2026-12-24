'use client';

import { useEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import styles from './dialog.module.css';

type DialogProps = ComponentPropsWithoutRef<'dialog'> & { open: boolean };

export function Dialog({ open, children, className, onClose, ...props }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element || element.open === open) return;
    if (open) element.showModal();
    else element.close();
  }, [open]);

  return (
    <dialog
      {...props}
      ref={dialog}
      className={className ? styles.dialog + ' ' + className : styles.dialog}
      onClose={event => {
        if (!event.currentTarget.open) onClose?.(event);
      }}
    >
      {open && children}
    </dialog>
  );
}
