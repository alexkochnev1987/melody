'use client';

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import styles from './toast-provider.module.css';

type Toast = { id: string; message: string };
type ToastActions = { show: (toast: Toast) => void; dismiss: (id: string) => void };
const ToastContext = createContext<ToastActions | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((toast: Toast) => {
    setToasts(current => [...current.filter(item => item.id !== toast.id), toast]);
  }, []);
  const dismiss = useCallback((id: string) => {
    setToasts(current => current.filter(item => item.id !== id));
  }, []);
  const actions = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return <ToastContext.Provider value={actions}>
    {children}
    <section className={styles.viewport} aria-label="Уведомления">
      {toasts.map(toast => <div className={styles.message} key={toast.id}>
        <span className={styles.icon} aria-hidden="true">!</span>
        <p role="alert">{toast.message}</p>
        <button type="button" className={styles.dismiss} aria-label="Закрыть уведомление" onClick={() => dismiss(toast.id)}>×</button>
      </div>)}
    </section>
  </ToastContext.Provider>;
}

// Register a message in the global viewport for the lifetime of its source.
// Clearing the source or leaving its screen removes the corresponding toast.
export function ErrorToast({ message }: { message?: string | null }) {
  const actions = useContext(ToastContext);
  const id = useId();
  useEffect(() => {
    if (!actions || !message) return;
    actions.show({ id, message });
    return () => actions.dismiss(id);
  }, [actions, id, message]);
  return null;
}
