import { checkoutOrigin } from './stripe';

export function liveBillingMode(): 'off'|'ready'|'broken' {
  if(process.env.BILLING_LIVE_ENABLED!=='true')return 'off';
  if(!process.env.STRIPE_LIVE_SECRET_KEY?.startsWith('sk_live_')||
     !process.env.STRIPE_LIVE_WEBHOOK_SECRET?.startsWith('whsec_')||
     !checkoutOrigin(process.env.BILLING_ORIGIN))return 'broken';
  return 'ready';
}
