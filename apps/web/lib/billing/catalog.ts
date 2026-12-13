export const CREDIT_PACKS = [
  { credits: 100, cents: 100 },
  { credits: 500, cents: 500 },
  { credits: 1000, cents: 1000 },
] as const;
export type CreditPack = typeof CREDIT_PACKS[number];
export function creditPack(value: unknown): CreditPack | undefined {
  return CREDIT_PACKS.find(pack => pack.credits === value);
}
export function sandboxTester(email: string, verified: boolean, enabled: string | undefined, allowlist: string | undefined): boolean {
  return enabled === 'true' && verified && Boolean(email) &&
    (allowlist ?? '').split(',').some(entry => entry.trim().toLowerCase() === email.toLowerCase());
}
