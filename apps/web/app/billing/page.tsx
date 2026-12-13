'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CREDIT_PACKS } from '@/lib/billing/catalog';
import { ErrorToast } from '../components/toast-provider';

type Balance = { mode: 'sandbox'|'live'; balance:number };

async function loadBalance(signal?: AbortSignal): Promise<Balance> {
  let res = await fetch('/api/billing/live', { cache: 'no-store', signal });
  if(res.status===403)res=await fetch('/api/billing', { cache: 'no-store', signal });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Не удалось загрузить баланс.');
  return data;
}
export default function BillingPage() {
  const [wallet,setWallet]=useState<Balance|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const active=useRef(false);
  const attempt=useRef<{credits:number;purchaseId:string}|null>(null);
  const refresh=useCallback(()=>{
    setError('');
    setLoading(true);
    void loadBalance().then(setWallet).catch(e=>{
      setWallet(null);
      setError(e instanceof Error?e.message:'Не удалось загрузить баланс.');
    }).finally(()=>setLoading(false));
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const status=new URLSearchParams(window.location.search).get('checkout');
    void loadBalance(controller.signal).then(data=>{
      if(controller.signal.aborted) return;
      setWallet(data);
      if(status==='success') setNotice('Оплата отправлена. Кредиты появятся после подтверждения Stripe. Обнови баланс, если начисление ещё не отображается.');
      else if(status==='cancelled') setNotice('Оплата отменена. Кредиты не списаны.');
    }).catch(e=>{
      if(controller.signal.aborted) return;
      setWallet(null);
      setError(e instanceof Error?e.message:'Не удалось загрузить баланс.');
    }).finally(()=>{
      if(!controller.signal.aborted) setLoading(false);
    });
    return ()=>controller.abort();
  },[]);
  async function buy(credits:number) {
    if(active.current)return;
    active.current=true;
    setBusy(true);setError('');setNotice('');
    if(attempt.current?.credits!==credits) attempt.current={credits,purchaseId:crypto.randomUUID()};
    try {
      const endpoint=wallet?.mode==='live'?'/api/billing/live':'/api/billing';
      const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempt.current)});
      const data=await res.json();
      if(res.status===409)attempt.current=null;
      if(!res.ok)throw new Error(data.error||'Не удалось открыть оплату.');
      const url=new URL(data.url);
      if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.username||url.password||url.port)throw new Error('Некорректная ссылка оплаты.');
      window.location.assign(url.href);
    } catch(e) {
      setError(e instanceof Error?e.message:'Не удалось открыть оплату.');
      setBusy(false);active.current=false;
    }
  }
  return <main className="shell admin-shell">
    <header><Link className="brand" href="/">♫ melody<span className="brand-dot">.</span></Link><Link className="admin-link" href="/admin">Все игры</Link></header>
    <section className="panel" style={{maxWidth:560,margin:'0 auto'}}>
      <span className="eyebrow">{wallet?.mode==='live'?'STRIPE CHECKOUT':'STRIPE SANDBOX'}</span><h2>{wallet?.mode==='live'?'AI-кредиты':'Тестовые AI-кредиты'}</h2>
      <p className="muted">{wallet?.mode==='live'
        ?'Оплата настоящими деньгами через Stripe. Кредиты используются для AI-песен и проверенных подсказок.'
        :'Только тестовые платежи. Реальные деньги не списываются. Этот баланс пока не связан с генерацией игр.'}</p>
      <ErrorToast message={error}/>
      {notice&&<p role="status">{notice}</p>}
      {loading&&<p role="status">Загружаем баланс…</p>}
      {!loading&&!wallet&&<p>Кошелёк недоступен. <Link className="search-link" href="/admin">Войти в Melody</Link></p>}
      {wallet&&<>
        <p>Доступно: <strong>{wallet.balance} кредитов</strong></p>
        <div className="stack">{CREDIT_PACKS.map(pack=><button type="button" className="secondary" disabled={busy||loading} key={pack.credits} onClick={()=>void buy(pack.credits)}>{pack.credits} кредитов · ${pack.cents/100}</button>)}</div>
      </>}
      <button type="button" className="secondary" disabled={busy||loading} onClick={refresh}>Обновить баланс</button>
    </section>
  </main>;
}
