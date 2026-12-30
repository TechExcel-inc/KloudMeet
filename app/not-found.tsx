'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import styles from '@/styles/SlowLoadHint.module.css';

/** Unknown URLs: a Kloud page with a way home, instead of Next's bare default 404. */
export default function NotFound() {
  const { t } = useI18n();
  // Keys not in the locale files yet fall back to English (t() returns the key when missing).
  const tx = (key: string, fallback: string) => {
    const s = t(key);
    return s === key ? fallback : s;
  };

  // Same theme rule as the download page: dark unless the user chose light.
  useEffect(() => {
    const stored = window.localStorage.getItem('kloud-theme');
    document.documentElement.setAttribute('data-theme', stored === 'light' ? 'light' : 'dark');
  }, []);

  return (
    <main className={styles.errorPage}>
      <h1 className={styles.errorTitle}>{tx('notFound.title', 'This page isn’t here')}</h1>
      <p className={styles.errorText}>
        {tx('notFound.hint', 'The link may be mistyped, or the meeting or recording it points to may have been removed.')}
      </p>
      <Link href="/" className={styles.homeLink}>
        {tx('notFound.home', 'Go to Kloud Meet')}
      </Link>
    </main>
  );
}
