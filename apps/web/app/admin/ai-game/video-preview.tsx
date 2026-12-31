'use client';

import styles from './wizard.module.css';

/** Only mounts the existing video URL after the user expands the preview.
 * Collapsing it removes the iframe, stopping playback without leaving the wizard. */
export default function WizardVideoPreview({ youtubeId, startSeconds = 0, title, open, onOpenChange }: {
  youtubeId: string; startSeconds?: number; title: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  if (!/^[\w-]{11}$/.test(youtubeId)) return null;
  const start = Number.isSafeInteger(startSeconds) && startSeconds >= 0 && startSeconds <= 86400 ? startSeconds : 0;
  return <details className={styles.videoPreview} open={open} onToggle={event => {
    if (event.currentTarget.open !== open) onOpenChange(event.currentTarget.open);
  }}>
    <summary>{open ? 'Свернуть видео' : '▶ Проверить видео'}</summary>
    {open && <>
      <div className="video"><iframe key={`${youtubeId}:${start}`} title={`Предпросмотр ${title}`} src={`https://www.youtube.com/embed/${youtubeId}?start=${start}&playsinline=1`} allow="encrypted-media; picture-in-picture" allowFullScreen /></div>
      <p className="hint">Начало: {start} сек. Если видео недоступно здесь, проверь ссылку на YouTube.</p>
      <a className="search-link" href={`https://www.youtube.com/watch?v=${youtubeId}&t=${start}s`} target="_blank" rel="noreferrer">Открыть на YouTube ↗</a>
    </>}
  </details>;
}
