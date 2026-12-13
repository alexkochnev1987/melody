export const LIVE_BILLING_ENDPOINT = '/api/billing/live';

export type LiveBalance = { mode: 'live'; balance: number };

export async function loadLiveBalance(signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<LiveBalance> {
  const response = await fetcher(LIVE_BILLING_ENDPOINT, { cache: 'no-store', signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || 'Не удалось загрузить баланс.');
  if (data?.mode !== 'live' || !Number.isSafeInteger(data.balance)) {
    throw new Error('Получен некорректный баланс. Реальная оплата недоступна.');
  }
  return { mode: 'live', balance: data.balance };
}
