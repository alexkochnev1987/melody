'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const links = [
  { href: '/', label: 'Главная' },
  { href: '/admin', label: 'Все игры' },
  { href: '/admin/my-games', label: 'Мои игры' },
  { href: '/admin#my-rooms', label: 'Мои комнаты' },
  { href: '/profile', label: 'Моя статистика' },
  { href: '/billing', label: 'AI-кредиты' },
];

export default function SiteNavigation({ children, billingNewTab = false }: { children?: ReactNode; billingNewTab?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); }
    }
    function onOutside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [open]);
  return <div className="site-nav" ref={container}>
    <button ref={toggle} type="button" className="secondary site-nav__toggle" aria-expanded={open} aria-controls="site-navigation" aria-label={open ? 'Закрыть меню' : 'Открыть меню'} onClick={() => setOpen(value => !value)}>
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none">
        {open ? <path d="M5 5l14 14M19 5L5 19" /> : <path d="M4 6h16M4 12h16M4 18h16" />}
      </svg>
    </button>
    <nav id="site-navigation" className={`site-nav__links${open ? ' site-nav__links--open' : ''}`} aria-label="Главная навигация">
      {links.map(({ href, label }) => <Link key={href} href={href} target={href === '/billing' && billingNewTab ? '_blank' : undefined} rel={href === '/billing' && billingNewTab ? 'noopener noreferrer' : undefined} aria-current={pathname === href ? 'page' : undefined} onClick={() => setOpen(false)}>{label}</Link>)}
      {children && <div className="site-nav__account">{children}</div>}
    </nav>
  </div>;
}
