/** Exact publisher hosts, not suffix matches or user-supplied domains. */
export const HINT_PUBLISHER_HOSTS = [
  'www.billboard.com', 'variety.com', 'www.theguardian.com', 'www.rollingstone.com',
  'www.grammy.com', 'www.bbc.com', 'www.bbc.co.uk', 'www.npr.org', 'pitchfork.com',
  'www.classicfm.com', 'www.kommersant.ru', 'meduza.io', 'www.intermedia.ru',
  'daily.afisha.ru', 'tass.ru',
];
const publishers = new Set(HINT_PUBLISHER_HOSTS);
const MAX_HTML_BYTES = 1_500_000;
const LOOKUP_TIMEOUT_MS = 7000;
export const MAX_EXCERPT_WORDS = 20;

export function publisherSourceUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 1024) return;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !publishers.has(url.hostname) || url.port ||
        url.username || url.password || url.pathname === '/') return;
    url.hash = '';
    // These sources use article paths. Do not fetch a URL with parameters.
    url.search = '';
    return url.href;
  } catch { return undefined; }
}

const entities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  hellip: '…', laquo: '«', raquo: '»',
};
function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return entities[code] ?? whole;
    const value = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value) : whole;
  });
}
function normalize(text: string) {
  return text.normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\s+/gu, ' ').trim();
}

const excluded = new Set(['head','script','style','template','noscript','iframe','svg','canvas','header','footer','nav','aside','form']);
const voidElements = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const breaks = new Set(['p','h1','h2','h3','h4','li','div','article','section','br','blockquote','main','dd','dt']);
export function visibleArticleText(html: string): string {
  // Avoid treating text or fake tags inside raw text elements as article HTML.
  const body = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|iframe|title)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  const stack: { name: string; hidden: boolean }[] = [];
  const visible: string[] = [];
  for (const token of body.matchAll(/<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g)) {
    const value = token[0];
    const hidden = stack[stack.length - 1]?.hidden === true;
    if (value[0] !== '<') {
      if (!hidden) visible.push(decode(value));
      continue;
    }
    const tag = /^<(\/)?([a-z][\w:-]*)\b/i.exec(value);
    if (!tag) continue;
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      let open = stack.length - 1;
      while (open >= 0 && stack[open].name !== name) open--;
      if (open >= 0) stack.length = open;
      if (!hidden && breaks.has(name)) visible.push(' ');
      continue;
    }
    if (!hidden && breaks.has(name)) visible.push(' ');
    if (voidElements.has(name)) continue;
    const attrs = value.slice(tag[0].length);
    const suppressed = excluded.has(name) || /\s(?:hidden\b|aria-hidden\s*=\s*["']?true\b)/i.test(attrs) ||
      /\sstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs);
    stack.push({ name, hidden: hidden || suppressed });
  }
  return normalize(visible.join(''));
}

export function evidenceContext(html: string, excerpt: string): string | undefined {
  const needle = normalize(excerpt);
  if (needle.length < 24 || needle.length > 420 || needle.split(' ').length > MAX_EXCERPT_WORDS) return;
  const text = visibleArticleText(html);
  if (!text) return;
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return;
  // Include only local context so evidence review can identify the recording
  // without passing an entire underlying article to the model.
  return text.slice(Math.max(0, index - 360), index + needle.length + 360).trim();
}

export async function fetchEvidenceContext(raw: string, excerpt: string, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const url = publisherSourceUrl(raw);
  if (!url || signal.aborted) return;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetcher(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: 'text/html' }, signal: bounded,
    });
    if (response.status !== 200 || response.redirected ||
        !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
        Number(response.headers.get('content-length')) > MAX_HTML_BYTES) {
      await response.body?.cancel();
      return;
    }
    reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let size = 0;
    let html = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HTML_BYTES || bounded.aborted) return;
      html += decoder.decode(value, { stream: true });
    }
    return bounded.aborted ? undefined : evidenceContext(html + decoder.decode(), excerpt);
  } catch {
    return;
  } finally {
    await reader?.cancel().catch(() => undefined);
  }
}
