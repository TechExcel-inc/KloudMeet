'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft } from 'lucide-react';
import { LOCALE_OPTIONS, useI18n } from '@/lib/i18n';
import styles from '../styles/Home.module.css';

export function AvatarLanguageMenu({ flyoutRef, closeMenu, menuStyles }: {
  menuStyles?: Record<string, string>;
  flyoutRef: React.RefObject<HTMLDivElement>;
  closeMenu: () => void;
}) {
  const { t, locale, setLocale } = useI18n();
  const [languageOpen, setLanguageOpen] = useState(false);
  const [langStyle, setLangStyle] = useState<React.CSSProperties | null>(null);
  const langAnchorRef = useRef<HTMLDivElement>(null);
  const langCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentLocale = LOCALE_OPTIONS.find((opt) => opt.code === locale) ?? LOCALE_OPTIONS[0];

  const clearLangClose = () => {
    if (langCloseTimerRef.current) {
      clearTimeout(langCloseTimerRef.current);
      langCloseTimerRef.current = null;
    }
  };

  const placeLang = React.useCallback(() => {
    const rect = langAnchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flyoutWidth = flyoutRef.current?.offsetWidth || 168;
    const halfHeight = (flyoutRef.current?.offsetHeight || 0) / 2;
    const gap = 8;
    const openLeft = rect.left >= flyoutWidth + gap + 8;
    setLangStyle({
      position: 'fixed',
      top: Math.min(Math.max(8 + halfHeight, rect.top + rect.height / 2), window.innerHeight - 8 - halfHeight),
      maxHeight: 'calc(100dvh - 16px)',
      overflowY: 'auto',
      boxSizing: 'border-box',
      transform: 'translateY(-50%)',
      zIndex: 13000,
      ...(openLeft
        ? { right: window.innerWidth - rect.left + gap, left: 'auto' }
        : { left: Math.min(rect.right + gap, window.innerWidth - flyoutWidth - 8), right: 'auto' }),
    });
  }, [flyoutRef]);

  const openLang = () => {
    clearLangClose();
    placeLang();
    setLanguageOpen(true);
  };

  const scheduleCloseLang = () => {
    clearLangClose();
    langCloseTimerRef.current = setTimeout(() => setLanguageOpen(false), 120);
  };

  React.useLayoutEffect(() => {
    if (!languageOpen) return;
    placeLang();
    const onMove = () => placeLang();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [languageOpen, placeLang]);

  useEffect(() => () => clearLangClose(), []);

  return (
    <>
      <div
        ref={langAnchorRef}
        className={styles.langMenuAnchor}
        onPointerEnter={event => { if (event.pointerType === 'mouse') openLang(); }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleCloseLang(); }}
      >
        <button
          type="button"
          className={menuStyles ? (languageOpen ? menuStyles.menuItemOn : menuStyles.menuItem) : `${styles.orgDropdownItem} ${styles.avatarMenuRow}${languageOpen ? ` ${styles.orgDropdownItemActive}` : ''}`}
          aria-expanded={languageOpen}
          aria-haspopup="listbox"
          onClick={() => {
            if (languageOpen) {
              setLanguageOpen(false);
              return;
            }
            openLang();
          }}
        >
          {t('eadPilot.language')}
          <span className={styles.langRowMeta}>
            <span className={menuStyles?.menuHint ?? styles.langBadge}>{currentLocale.shortCode}</span>
            <ChevronLeft className={styles.langChevron} size={16} aria-hidden="true" />
          </span>
        </button>
      </div>
      {languageOpen && langStyle && createPortal(
        <div
          ref={flyoutRef}
          className={menuStyles ? `${menuStyles.menu} ${menuStyles.languageFlyout}` : styles.langFlyout}
          style={langStyle}
          role="listbox"
          aria-label={t('eadPilot.language')}
          onPointerEnter={event => { if (event.pointerType === 'mouse') openLang(); }}
          onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleCloseLang(); }}
        >
          {LOCALE_OPTIONS.map((option) => {
            const selected = option.code === locale;
            return (
              <button
                key={option.code}
                type="button"
                role="option"
                aria-selected={selected}
                className={menuStyles ? (selected ? menuStyles.menuItemOn : menuStyles.menuItem) : `${styles.langFlyoutItem}${selected ? ` ${styles.langFlyoutItemOn}` : ''}`}
                onClick={() => {
                  setLocale(option.code);
                  closeMenu();
                }}
              >
                <span>{option.label}</span>
                <span className={styles.langFlyoutMeta}>
                  {selected && <Check size={14} aria-hidden="true" />}
                  <span className={menuStyles?.menuHint ?? styles.langBadge}>{option.shortCode}</span>
                </span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
