import type { Metadata } from 'next';
import './theme.css';
import './components/ui/controls.css';
import './components/ui/layout.module.css';
import { ToastProvider } from './components/toast-provider';
export const metadata: Metadata = { title: 'Melody — угадай мелодию', description: 'Музыкальная игра для друзей' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="ru"><body><ToastProvider>{children}</ToastProvider></body></html>; }
