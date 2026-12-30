'use client';

import * as React from 'react';
import { useI18n } from './i18n';
import styles from '../styles/ShareFullscreenButton.module.css';

const FILL_ATTR = 'data-km-share-fill';

/**
 * Phone, watching someone's screen: the shared screen fills the page, turned on its side while the
 * phone is held upright, so it is as large as the phone allows. This stays inside the page instead
 * of asking the browser for full screen, so no browser notice ("swipe to exit" in English, for
 * several seconds) covers the share; the address bar stays. Back, the button, or the share ending
 * leaves it.
 */
export function ShareFullscreenButton({ hidden }: { hidden: boolean }) {
  const { t } = useI18n();
  const [active, setActive] = React.useState(false);
  const pushedRef = React.useRef(false);

  React.useEffect(() => {
    const root = document.documentElement;
    if (!active) {
      root.removeAttribute(FILL_ATTR);
      return;
    }
    root.setAttribute(FILL_ATTR, '');
    // Back leaves the filled view instead of the meeting
    window.history.pushState({ kmShareFill: true }, '');
    pushedRef.current = true;
    const onPop = () => {
      pushedRef.current = false;
      setActive(false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      root.removeAttribute(FILL_ATTR);
      if (pushedRef.current) {
        pushedRef.current = false;
        window.history.back();
      }
    };
  }, [active]);

  const label = active ? t('meeting.exitFullScreen') : t('meeting.fullScreen');
  return (
    <button
      type="button"
      className={`${styles.button} ${hidden && !active ? styles.hidden : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        setActive((on) => !on);
      }}
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
          d={
            active
              ? 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z'
              : 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z'
          }
        />
      </svg>
    </button>
  );
}
