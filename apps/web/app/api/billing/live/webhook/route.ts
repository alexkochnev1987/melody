import { database } from '@/lib/db';
import { fulfillLivePurchase, reverseLivePurchase } from '@/lib/billing/live-store';
import { readLiveStripeEvent } from '@/lib/billing/live-stripe';
import { verifyStripeSignature } from '@/lib/billing/stripe';
import { liveBillingMode } from '@/lib/billing/live-config';

export async function POST(req:Request){
  if(liveBillingMode()!=='ready')return new Response('Not configured',{status:503});
  const secret=process.env.STRIPE_LIVE_WEBHOOK_SECRET;
  if(!secret?.startsWith('whsec_'))return new Response('Not configured',{status:503});
  const signature=req.headers.get('stripe-signature');
  if(!signature)return new Response('Invalid signature',{status:400});
  const body=await req.text();
  if(!verifyStripeSignature(body,signature,secret))return new Response('Invalid signature',{status:400});
  let event;
  try{event=readLiveStripeEvent(body);}catch{return new Response('Invalid event',{status:400});}
  if(!event)return Response.json({received:true});
  try{
    const db=await database();
    const result=event.kind==='paid'?await fulfillLivePurchase(db,event.session):await reverseLivePurchase(db,event.reversal);
    if(result==='mismatch')return new Response('Session mismatch',{status:409});
    return Response.json({received:true});
  }catch(error){
    console.error('Live billing webhook failed:',error instanceof Error?error.name:'UnknownError');
    return new Response('Retry later',{status:503});
  }
}
