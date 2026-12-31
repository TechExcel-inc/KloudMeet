'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import styles from '@/styles/SlowLoadHint.module.css';

/** Unknown URLs: a Kloud page with a way home, instead of Next's bare default 404. */
export default function NotFound() {
  const [canGoBack, setCanGoBack] = useState(false);
  const { t } = useI18n();
  // Keys not in the locale files yet fall back to English (t() returns the key when missing).
  const tx = (key: string, fallback: string) => {
    const s = t(key);
    return s === key ? fallback : s;
  };

  // Same theme rule as the download page: dark unless the user chose light.
  useEffect(() => {
    setCanGoBack(window.history.length > 1);
    const stored = window.localStorage.getItem('kloud-theme');
    document.documentElement.setAttribute('data-theme', stored === 'light' ? 'light' : 'dark');
  }, []);

  return (
    <main className={styles.errorPage}>
      {/* The same card as the error page, with a search icon in place of its warning. */}
      <div className={styles.errorCard}>
        <span className={styles.errorIcon} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9"
            strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5M8.5 8.5l5 5M13.5 8.5l-5 5" />
          </svg>
        </span>
        <h1 className={styles.errorTitle}>{tx('notFound.title', 'This page isn’t here')}</h1>
        <p className={styles.errorText}>
          {tx('notFound.hint', 'The link may be mistyped, or the meeting or recording it points to may have been removed.')}
        </p>
        <Link href="/" className={styles.homeLink}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
          </svg>
          {tx('notFound.home', 'Go to Kloud Meet')}
        </Link>
        {canGoBack && <button type="button" className={styles.reload} onClick={() => window.history.back()}>
          {t('common.back')}
        </button>}
      </div>
    </main>
  );
}
