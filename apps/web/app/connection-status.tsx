'use client';

import { useState } from 'react';
import styles from './connection-status.module.css';

export type ConnectionState = 'connected' | 'reconnecting' | 'offline';

export default function ConnectionStatus({ status, onReconnect }: {
  status: ConnectionState;
  onReconnect: () => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const current = status === 'connected' ? status : retrying ? 'reconnecting' : status;
  const label = current === 'connected' ? 'На связи' : current === 'reconnecting' ? 'Связь…' : 'Нет связи';
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try { await onReconnect(); } catch { /* Automatic recovery keeps running. */ }
    finally { setRetrying(false); }
  };
  return <div className={styles.status} data-connection={current}>
    {current === 'connected'
      ? <span role="status">● На связи</span>
      : <button type="button" className={styles.retry} disabled={retrying}
          aria-label="Подключиться снова" aria-describedby="connection-state-label" title="Связь восстанавливается автоматически. Нажмите для повторной попытки."
          onClick={() => void retry()}><span id="connection-state-label" role="status" aria-label={current === 'reconnecting' ? 'Подключаемся…' : label}>● {label}</span></button>}
  </div>;
}
