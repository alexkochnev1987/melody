import { z } from 'zod';
import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { creditPack, CREDIT_PACKS } from '@/lib/billing/catalog';
import { liveWallet, beginLivePurchase, attachLiveSession, fulfillLivePurchase } from '@/lib/billing/live-store';
import { recoverExpiredCredits } from '@/lib/billing/credit-operations';
import { checkoutOrigin } from '@/lib/billing/stripe';
import { createLiveCheckout, readLivePaidSession } from '@/lib/billing/live-stripe';
import { isLiveStripeKey, liveBillingMode } from '@/lib/billing/live-config';

const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const input=z.object({credits:z.number().int(),purchaseId:z.string().uuid()});
async function customer(req:Request){
  if(liveBillingMode()!=='ready')return null;
  const session=await(await getAuth()).api.getSession({headers:req.headers});
  return session?.user.emailVerified?session.user:null;
}
export async function GET(req:Request){
  try{
    if(liveBillingMode()!=='ready')return json({error:'Реальная оплата временно недоступна.'},503);
    const user=await customer(req);
    if(!user)return json({error:'Войди в Melody с подтверждённым email.'},403);
    const db=await database();
    await liveWallet(db,user.id);
    await recoverExpiredCredits(db,user.id);
    const key=process.env.STRIPE_LIVE_SECRET_KEY;
    if(isLiveStripeKey(key)){
      const {rows}=await db.query<{id:string;stripe_session_id:string}>(`SELECT id,stripe_session_id FROM ai_credit_purchases
        WHERE user_id=$1 AND paid_at IS NULL AND stripe_session_id IS NOT NULL AND created_at>now()-interval '2 days'
        ORDER BY created_at DESC LIMIT 3`,[user.id]);
      for(const purchase of rows){
        try{
          const response=await fetch('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(purchase.stripe_session_id),
            {headers:{Authorization:'Bearer '+key},cache:'no-store',signal:AbortSignal.timeout(8000)});
          if(!response.ok)continue;
          const paid=readLivePaidSession(await response.json());
          if(paid?.purchaseId===purchase.id)await fulfillLivePurchase(db,paid);
        }catch(error){console.error('Live checkout recovery failed:',error instanceof Error?error.name:'UnknownError');}
      }
    }
    return json({mode:'live',balance:await liveWallet(db,user.id),packs:CREDIT_PACKS});
  }catch{return json({error:'Не удалось загрузить баланс.'},503);}
}
export async function POST(req:Request){
  try{
    if(liveBillingMode()!=='ready')return json({error:'Реальная оплата временно недоступна.'},503);
    const user=await customer(req);
    if(!user)return json({error:'Войди в Melody с подтверждённым email.'},403);
    const origin=checkoutOrigin(process.env.BILLING_ORIGIN);
    const key=process.env.STRIPE_LIVE_SECRET_KEY;
    if(!origin||!isLiveStripeKey(key)||!process.env.STRIPE_LIVE_WEBHOOK_SECRET?.startsWith('whsec_'))
      return json({error:'Оплата ещё не настроена.'},503);
    if(req.headers.get('origin')!==origin)return json({error:'Недопустимый источник запроса.'},403);
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return json({error:'Выберите пакет кредитов.'},400);
    const pack=creditPack(parsed.data.credits);
    if(!pack)return json({error:'Выберите пакет кредитов.'},400);
    const db=await database();
    const purchase=await beginLivePurchase(db,user.id,parsed.data.purchaseId,pack);
    if(!purchase)return json({error:'Начните новую покупку.'},409);
    if(purchase.checkout_url&&purchase.stripe_session_id)return json({url:purchase.checkout_url});
    const stripe=await createLiveCheckout(key,origin,purchase.id,pack);
    await attachLiveSession(db,purchase.id,user.id,stripe.id,stripe.url);
    return json({url:stripe.url});
  }catch(error){
    console.error('Live checkout failed:',error instanceof Error?error.name:'UnknownError');
    return json({error:'Не удалось открыть оплату. Попробуйте ещё раз.'},502);
  }
}
