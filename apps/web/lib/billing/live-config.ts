import { checkoutOrigin } from './stripe';

export function isLiveStripeKey(key: string | undefined): key is string {
  return typeof key === 'string' && /^(sk|rk)_live_\S+$/.test(key);
}

export function liveBillingMode(): 'off'|'ready'|'broken' {
  if(process.env.BILLING_LIVE_ENABLED!=='true')return 'off';
  if(!isLiveStripeKey(process.env.STRIPE_LIVE_SECRET_KEY)||
     !process.env.STRIPE_LIVE_WEBHOOK_SECRET?.startsWith('whsec_')||
     !checkoutOrigin(process.env.BILLING_ORIGIN))return 'broken';
  return 'ready';
}
