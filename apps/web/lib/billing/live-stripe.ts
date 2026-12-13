import { z } from 'zod';
import type { CreditPack } from './catalog';
import type { LivePaidSession, LiveReversal } from './live-store';
import { checkoutOrigin } from './stripe';
import { isLiveStripeKey } from './live-config';

const sessionSchema=z.object({id:z.string().regex(/^cs_live_[A-Za-z0-9_]+$/),url:z.string().url(),livemode:z.literal(true)});
const paidSchema=z.object({
  id:z.string().regex(/^cs_live_[A-Za-z0-9_]+$/),object:z.literal('checkout.session'),livemode:z.literal(true),
  mode:z.literal('payment'),status:z.literal('complete'),payment_status:z.literal('paid'),
  amount_total:z.number().int().positive(),currency:z.literal('usd'),
  payment_intent:z.string().regex(/^pi_[A-Za-z0-9_]+$/),
  client_reference_id:z.string().uuid(),metadata:z.object({melody_purchase_id:z.string().uuid()}),
});
const eventSchema=z.object({type:z.string(),livemode:z.literal(true),data:z.object({object:z.unknown()})});
const refundSchema=z.object({object:z.literal('charge'),livemode:z.literal(true),payment_intent:z.string().regex(/^pi_[A-Za-z0-9_]+$/),amount_refunded:z.number().int().nonnegative()});
const disputeSchema=z.object({object:z.literal('dispute'),livemode:z.literal(true),payment_intent:z.string().regex(/^pi_[A-Za-z0-9_]+$/)});

export type LiveStripeEvent={kind:'paid';session:LivePaidSession}|{kind:'reversal';reversal:LiveReversal}|null;
export function readLivePaidSession(value:unknown):LivePaidSession|null{
  const parsed=paidSchema.safeParse(value);
  if(!parsed.success)return null;
  const s=parsed.data;
  if(s.client_reference_id!==s.metadata.melody_purchase_id)return null;
  return {purchaseId:s.client_reference_id,sessionId:s.id,paymentIntentId:s.payment_intent,cents:s.amount_total,currency:s.currency};
}
export function readLiveStripeEvent(body:string):LiveStripeEvent {
  const event=eventSchema.parse(JSON.parse(body));
  if(event.type==='checkout.session.completed'){
    const session=readLivePaidSession(event.data.object);
    return session?{kind:'paid',session}:null;
  }
  if(event.type==='charge.refunded'){
    const parsed=refundSchema.safeParse(event.data.object);
    if(!parsed.success)return null;
    return {kind:'reversal',reversal:{paymentIntentId:parsed.data.payment_intent,refundedCents:parsed.data.amount_refunded}};
  }
  if(event.type==='charge.dispute.created'){
    const parsed=disputeSchema.safeParse(event.data.object);
    if(!parsed.success)return null;
    return {kind:'reversal',reversal:{paymentIntentId:parsed.data.payment_intent,disputed:true}};
  }
  return null;
}

export async function createLiveCheckout(key:string,origin:string,id:string,pack:CreditPack,fetcher:typeof fetch=fetch){
  if(!isLiveStripeKey(key)||!checkoutOrigin(origin))throw new Error('Live Stripe configuration required');
  const body=new URLSearchParams({
    mode:'payment','allowed_payment_method_types[0]':'card',
    'line_items[0][price_data][currency]':'usd',
    'line_items[0][price_data][unit_amount]':String(pack.cents),
    'line_items[0][price_data][product_data][name]':'Melody: '+pack.credits+' AI credits',
    'line_items[0][quantity]':'1',
    client_reference_id:id,'metadata[melody_purchase_id]':id,
    'payment_intent_data[metadata][melody_purchase_id]':id,
    success_url:origin+'/billing?checkout=success',
    cancel_url:origin+'/billing?checkout=cancelled',
  });
  const response=await fetcher('https://api.stripe.com/v1/checkout/sessions',{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'melody-live-'+id},
    body,cache:'no-store',signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error('Stripe Checkout unavailable');
  const session=sessionSchema.parse(await response.json());
  const url=new URL(session.url);
  if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.username||url.password||url.port)throw new Error('Invalid Checkout URL');
  return session;
}
