import { safeHintSourceUrl } from '@/lib/hint-source';

export default function HintSourceLink({ url }: { url?: string | null }) {
  const href = safeHintSourceUrl(url);
  return href ? <a className="search-link" href={href} target="_blank" rel="noopener noreferrer">Источник подсказки</a> : null;
}
