import { z } from 'zod';
import { getAuth } from '@/lib/auth';
import { database } from '@/lib/db';
import { creditPack, CREDIT_PACKS, sandboxTester } from '@/lib/billing/catalog';
import { attachSession, beginPurchase, wallet } from '@/lib/billing/store';
import { checkoutOrigin, createSandboxCheckout } from '@/lib/billing/stripe';

const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const input=z.object({ credits:z.number().int(), purchaseId:z.string().uuid() });
async function tester(req:Request) {
  if(process.env.BILLING_ENABLED!=='true') return null;
  const session=await (await getAuth()).api.getSession({headers:req.headers});
  return session && sandboxTester(session.user.email,session.user.emailVerified,process.env.BILLING_ENABLED,process.env.BILLING_TEST_EMAILS) ? session.user : null;
}
export async function GET(req:Request) {
  try {
    const user=await tester(req);
    if(!user) return json({error:'Тестовая оплата недоступна.'},403);
    return json({mode:'sandbox',balance:await wallet(await database(),user.id),packs:CREDIT_PACKS});
  } catch { return json({error:'Не удалось загрузить тестовый баланс.'},503); }
}
export async function POST(req:Request) {
  try {
    const user=await tester(req);
    if(!user) return json({error:'Тестовая оплата недоступна.'},403);
    const origin=checkoutOrigin(process.env.BILLING_ORIGIN);
    const key=process.env.STRIPE_SECRET_KEY;
    if(!origin || !key?.startsWith('sk_test_') || !process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) return json({error:'Тестовая оплата ещё не настроена.'},503);
    if(req.headers.get('origin')!==origin) return json({error:'Недопустимый источник запроса.'},403);
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success) return json({error:'Выберите пакет кредитов.'},400);
    const pack=creditPack(parsed.data.credits);
    if(!pack) return json({error:'Выберите пакет кредитов.'},400);
    const db=await database();
    const p=await beginPurchase(db,user.id,parsed.data.purchaseId,pack);
    if(!p) return json({error:'Начните новую покупку.'},409);
    if(p.checkout_url && p.stripe_session_id) return json({url:p.checkout_url});
    const stripe=await createSandboxCheckout(key,origin,p.id,pack);
    await attachSession(db,p.id,user.id,stripe.id,stripe.url);
    return json({url:stripe.url});
  } catch(error) {
    console.error('Sandbox checkout failed:',error instanceof Error?error.name:'UnknownError');
    return json({error:'Не удалось открыть тестовую оплату. Попробуйте ещё раз.'},502);
  }
}
