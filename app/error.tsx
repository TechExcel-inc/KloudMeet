'use client';

import React from 'react';
import { useI18n } from '@/lib/i18n';
import { isWeChatBrowser } from '@/lib/SlowLoadHint';
import styles from '@/styles/SlowLoadHint.module.css';

/**
 * A page that failed to load its code or crashed: say so, show the error (so a screenshot tells
 * us what happened) and offer a full reload, instead of Next's near-blank default.
 */
export default function PageError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  const [weChat, setWeChat] = React.useState(false);

  React.useEffect(() => {
    setWeChat(isWeChatBrowser());
    console.error('[page error]', error);
  }, [error]);

  return (
    <div className={styles.errorPage} role="alert">
      <div className={styles.errorCard}>
        <span className={styles.errorIcon} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9"
            strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0z" />
            <path d="M12 9v4.5M12 17v.01" />
          </svg>
        </span>
        <h1 className={styles.errorTitle}>{t('loading.errorTitle')}</h1>
        <p className={styles.errorText}>{t('loading.errorHint')}</p>
        {weChat && <p className={styles.errorText}>{t('loading.wechatOpenInBrowser')}</p>}
        <details>
          <summary>{t('meeting.errorDetails')}</summary>
          <p className={styles.errorDetail}>{error.message || error.digest || error.name}</p>
        </details>
        <button type="button" className={styles.reload} onClick={() => window.location.reload()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 11a8 8 0 1 0-2.3 5.7" />
            <path d="M20 4v7h-7" />
          </svg>
          {t('loading.reload')}
        </button>
      </div>
    </div>
  );
}
