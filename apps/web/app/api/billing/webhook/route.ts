import { database } from '@/lib/db';
import { fulfillSandboxPurchase } from '@/lib/billing/store';
import { readPaidEvent, verifyStripeSignature } from '@/lib/billing/stripe';
export const runtime='nodejs';

export async function POST(req:Request) {
  const secret=process.env.STRIPE_WEBHOOK_SECRET;
  if(!secret?.startsWith('whsec_')) return new Response('Not configured',{status:503});
  const signature=req.headers.get('stripe-signature');
  if(!signature) return new Response('Invalid signature',{status:400});
  const body=await req.text();
  if(!verifyStripeSignature(body,signature,secret)) return new Response('Invalid signature',{status:400});
  let paid;
  try { paid=readPaidEvent(body); } catch { return new Response('Invalid event',{status:400}); }
  if(!paid) return Response.json({received:true});
  try {
    const result=await fulfillSandboxPurchase(await database(),paid);
    if(result==='mismatch') return new Response('Session mismatch',{status:409});
    return Response.json({received:true});
  } catch(error) {
    console.error('Sandbox fulfillment failed:',error instanceof Error?error.name:'UnknownError');
    return new Response('Retry later',{status:503});
  }
}
