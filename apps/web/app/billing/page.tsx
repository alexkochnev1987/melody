'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CREDIT_PACKS } from '@/lib/billing/catalog';
import { LIVE_BILLING_ENDPOINT, loadLiveBalance, type LiveBalance } from '@/lib/billing/live-client';
import { ErrorToast } from '../components/toast-provider';
import layoutStyles from '../components/ui/layout.module.css';
import styles from './page.module.css';

export default function BillingPage() {
  const [wallet,setWallet]=useState<LiveBalance|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const active=useRef(false);
  const attempt=useRef<{credits:number;purchaseId:string}|null>(null);
  const refresh=useCallback(()=>{
    setError('');
    setLoading(true);
    void loadLiveBalance().then(setWallet).catch(e=>{
      setWallet(null);
      setError(e instanceof Error?e.message:'Не удалось загрузить баланс.');
    }).finally(()=>setLoading(false));
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    const status=new URLSearchParams(window.location.search).get('checkout');
    void loadLiveBalance(controller.signal).then(data=>{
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
    if(active.current||wallet?.mode!=='live'||loading)return;
    active.current=true;
    setBusy(true);setError('');setNotice('');
    if(attempt.current?.credits!==credits) attempt.current={credits,purchaseId:crypto.randomUUID()};
    try {
      const res=await fetch(LIVE_BILLING_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempt.current)});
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
  return <main className={`${layoutStyles.shell} ${layoutStyles["admin-shell"]}`}>
    <header className={layoutStyles.header}><Link className={layoutStyles.brand} href="/">♫ melody<span className={layoutStyles["brand-dot"]}>.</span></Link><Link className={layoutStyles["admin-link"]} href="/admin">Все игры</Link></header>
    <section className={`${layoutStyles.panel} ${styles.wallet}`}>
      <span className={layoutStyles.eyebrow}>STRIPE CHECKOUT</span><h2>AI-кредиты</h2>
      <p className={layoutStyles.muted}>Оплата настоящими деньгами через Stripe. Кредиты используются для AI-песен и проверенных подсказок.</p>
      <ErrorToast message={error}/>
      {notice&&<p role="status">{notice}</p>}
      {loading&&<p role="status">Загружаем баланс…</p>}
      {!loading&&!wallet&&<p>{error || 'Кошелёк недоступен.'} <Link className={layoutStyles["search-link"]} href="/admin">Войти в Melody</Link></p>}
      {wallet&&<>
        <p>Доступно: <strong>{wallet.balance} кредитов</strong></p>
        <div className={layoutStyles.stack}>{CREDIT_PACKS.map(pack=><button type="button" className="secondary" disabled={busy||loading} key={pack.credits} onClick={()=>void buy(pack.credits)}>{pack.credits} кредитов · ${pack.cents/100}</button>)}</div>
      </>}
      <button type="button" className="secondary" disabled={busy||loading} onClick={refresh}>Обновить баланс</button>
    </section>
  </main>;
}
