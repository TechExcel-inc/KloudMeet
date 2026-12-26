'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import styles from '@/styles/NotFound.module.css';

/** An address that matches no page: say so in the same calm card as the error page, and offer the way home. */
export default function NotFound() {
  const { t } = useI18n();
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <span className={styles.icon} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9"
            strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5" />
          </svg>
        </span>
        <p className={styles.code}>{t('notFound.code')}</p>
        <h1 className={styles.title}>{t('notFound.title')}</h1>
        <p className={styles.text}>{t('notFound.text')}</p>
        <Link href="/" className={styles.home}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
          </svg>
          {t('notFound.home')}
        </Link>
      </div>
    </main>
  );
}
