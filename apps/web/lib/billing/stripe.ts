import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { CreditPack } from './catalog';
import type { PaidSession } from './store';

const checkoutSession = z.object({
  id: z.string().regex(/^cs_test_[a-zA-Z0-9_]+$/),
  url: z.string().url(),
  livemode: z.literal(false),
});
const paidSession = z.object({
  id: z.string().regex(/^cs_test_[a-zA-Z0-9_]+$/),
  object: z.literal('checkout.session'),
  livemode: z.literal(false),
  mode: z.literal('payment'),
  status: z.literal('complete'),
  payment_status: z.literal('paid'),
  amount_total: z.number().int().positive(),
  currency: z.literal('usd'),
  client_reference_id: z.string().uuid(),
  metadata: z.object({ melody_purchase_id: z.string().uuid() }),
});
const eventSchema = z.object({ type: z.string(), livemode: z.boolean(), data: z.object({ object: z.unknown() }) });

export function verifyStripeSignature(body: string, header: string, secret: string, nowSeconds = Math.floor(Date.now()/1000)): boolean {
  const values = header.split(',').map(part => part.trim());
  const times = values.filter(part => part.startsWith('t='));
  if (times.length !== 1 || !/^t=\d+$/.test(times[0])) return false;
  const timestamp = Number(times[0].slice(2));
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds-timestamp)>300) return false;
  const expected = createHmac('sha256',secret).update(timestamp+'.'+body).digest();
  return values.some(part => /^v1=[a-fA-F0-9]{64}$/.test(part) &&
    timingSafeEqual(expected,Buffer.from(part.slice(3),'hex')));
}
export function readPaidEvent(body: string): PaidSession | null {
  const event=eventSchema.parse(JSON.parse(body));
  if (event.livemode || event.type !== 'checkout.session.completed') return null;
  const parsed=paidSession.safeParse(event.data.object);
  if (!parsed.success) return null;
  const s=parsed.data;
  if (s.client_reference_id !== s.metadata.melody_purchase_id) return null;
  return { purchaseId:s.client_reference_id, sessionId:s.id, cents:s.amount_total, currency:s.currency };
}
export function checkoutOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url=new URL(value);
    return url.protocol==='https:' && url.origin===value ? url.origin : null;
  } catch { return null; }
}
export async function createSandboxCheckout(key: string, origin: string, id: string, pack: CreditPack, fetcher: typeof fetch=fetch) {
  if (!key.startsWith('sk_test_') || !checkoutOrigin(origin)) throw new Error('Sandbox configuration required');
  const body=new URLSearchParams({
    mode:'payment',
    'allowed_payment_method_types[0]':'card',
    'line_items[0][price_data][currency]':'usd',
    'line_items[0][price_data][unit_amount]':String(pack.cents),
    'line_items[0][price_data][product_data][name]':'Melody: '+pack.credits+' test credits',
    'line_items[0][quantity]':'1',
    client_reference_id:id,
    'metadata[melody_purchase_id]':id,
    success_url:origin+'/billing?checkout=success',
    cancel_url:origin+'/billing?checkout=cancelled',
  });
  const response=await fetcher('https://api.stripe.com/v1/checkout/sessions',{
    method:'POST', headers:{ Authorization:'Bearer '+key, 'Content-Type':'application/x-www-form-urlencoded', 'Idempotency-Key':'melody-sandbox-'+id },
    body, cache:'no-store', signal:AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Stripe Checkout unavailable');
  const session=checkoutSession.parse(await response.json());
  const url=new URL(session.url);
  if (url.protocol!=='https:' || url.hostname!=='checkout.stripe.com' || url.username || url.password || url.port) throw new Error('Invalid Checkout URL');
  return session;
}
