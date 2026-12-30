'use client';

/** How to open Kloud Pilot on its own page (board 29), so the steps have an address to share. No sign-in. */
import { useEffect } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import { PilotHowTo } from '@/lib/PilotHowTo';
import { KloudLogo } from '../../home/components/KloudLogo';
import page from '@/styles/Download.module.css';
import css from '@/styles/PilotHowTo.module.css';

export function PilotHelpPage() {
  const { t } = useI18n();
  useEffect(() => {
    // Same default as the home and download pages, and what KloudLogo assumes for its colour
    const stored = window.localStorage.getItem('kloud-theme');
    document.documentElement.setAttribute('data-theme', stored === 'light' ? 'light' : 'dark');
  }, []);
  return (
    <div className={page.page}>
      <header className={page.header}>
        <Link href="/" className={page.logoLink} aria-label={t('download.backHome')}>
          <KloudLogo variant="nav" />
        </Link>
        <Link href="/" className={page.joinLink}>{t('eadPilot.howTo.home')}</Link>
      </header>
      <main className={css.page}>
        <h1 className={css.pageTitle}>{t('eadPilot.howTo')}</h1>
        <div className={css.pageCard}><PilotHowTo /></div>
      </main>
    </div>
  );
}
