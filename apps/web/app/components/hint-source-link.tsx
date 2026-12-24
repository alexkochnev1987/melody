import { safeHintSourceUrl } from '@/lib/hint-source';
import layoutStyles from './ui/layout.module.css';

export default function HintSourceLink({ url }: { url?: string | null }) {
  const href = safeHintSourceUrl(url);
  return href ? <a className={layoutStyles["search-link"]} href={href} target="_blank" rel="noopener noreferrer">Источник подсказки</a> : null;
}
