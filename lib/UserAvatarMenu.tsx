'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, Check, ChevronLeft, Settings2 } from 'lucide-react';
import { LOCALE_OPTIONS, useI18n } from '@/lib/i18n';
import { useIsAccountAdmin } from '@/lib/useIsAccountAdmin';
import { CalendarSubscribeModal } from '@/lib/CalendarSubscribeModal';
import { useBillingEnabled } from '@/lib/billing/useBillingSummary';
import styles from '../styles/Home.module.css';

export interface UserAvatarMenuUser {
  displayName: string;
  avatarUrl?: string;
  email?: string;
}

export interface UserAvatarMenuProps {
  user?: UserAvatarMenuUser | null;
  onSignIn?: () => void;
  onOpenProfile?: () => void;
  onOpenSettings?: () => void;
  onOpenDesktopApp?: () => void;
  onSignOut?: () => void;
  showLanguage?: boolean;
  onOpenPilotSetup?: () => void;
  /** Open the EAD Pilot plugin running on this computer */
  onOpenPilot?: () => void;
}

export function UserAvatarMenu({
  user,
  onSignIn,
  onOpenProfile,
  onOpenSettings,
  onOpenDesktopApp,
  onSignOut,
  showLanguage,
  onOpenPilotSetup,
  onOpenPilot,
}: UserAvatarMenuProps) {
  const { t, locale, setLocale } = useI18n();
  const [languageOpen, setLanguageOpen] = useState(false);
  const [langStyle, setLangStyle] = useState<React.CSSProperties | null>(null);
  const isAccountAdmin = useIsAccountAdmin();
  const billingEnabled = useBillingEnabled();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showCalendarSubscribe, setShowCalendarSubscribe] = useState(false);
  // A dead avatar URL (expired upload, blocked host) falls back to the initial instead of a broken image.
  const [avatarFailed, setAvatarFailed] = useState(false);
  useEffect(() => setAvatarFailed(false), [user?.avatarUrl]);
  const menuRef = useRef<HTMLDivElement>(null);
  const langAnchorRef = useRef<HTMLDivElement>(null);
  const langFlyoutRef = useRef<HTMLDivElement>(null);
  const langCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentLocale = LOCALE_OPTIONS.find((opt) => opt.code === locale) ?? LOCALE_OPTIONS[0];

  const clearLangClose = () => {
    if (langCloseTimerRef.current) {
      clearTimeout(langCloseTimerRef.current);
      langCloseTimerRef.current = null;
    }
  };

  const placeLang = () => {
    const rect = langAnchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const flyoutWidth = 168;
    const gap = 8;
    const openLeft = rect.left >= flyoutWidth + gap + 8;
    setLangStyle({
      position: 'fixed',
      top: Math.min(Math.max(8, rect.top + rect.height / 2), window.innerHeight - 8),
      transform: 'translateY(-50%)',
      zIndex: 13000,
      ...(openLeft
        ? { right: window.innerWidth - rect.left + gap, left: 'auto' }
        : { left: Math.min(rect.right + gap, window.innerWidth - flyoutWidth - 8), right: 'auto' }),
    });
  };

  const openLang = () => {
    clearLangClose();
    placeLang();
    setLanguageOpen(true);
  };

  const scheduleCloseLang = () => {
    clearLangClose();
    langCloseTimerRef.current = setTimeout(() => setLanguageOpen(false), 120);
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (langFlyoutRef.current?.contains(target)) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setLanguageOpen(false);
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!languageOpen) return;
    const onMove = () => placeLang();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [languageOpen]);

  useEffect(() => () => clearLangClose(), []);

  if (!user) {
    if (!onSignIn) return null;
    return (
      <button
        className={styles.avatarBtn}
        onClick={onSignIn}
        aria-label={t('nav.signIn')}
        title={t('nav.signIn')}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
          <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"></path>
          <circle cx="12" cy="7" r="4"></circle>
        </svg>
      </button>
    );
  }

  const closeMenu = () => {
    setLanguageOpen(false);
    setMenuOpen(false);
  };

  return (
    <div style={{ position: 'relative' }} ref={menuRef}>
      <button
        className={styles.avatarBtn}
        onClick={() => { setLanguageOpen(false); setMenuOpen(!menuOpen); }}
        aria-expanded={menuOpen}
        aria-label={t('nav.userMenu')}
        title={t('nav.userMenu')}
        style={{ overflow: 'hidden' }}
      >
        {user.avatarUrl && !avatarFailed ? (
          <Image
            src={user.avatarUrl}
            alt=""
            width={40}
            height={40}
            unoptimized
            // Google profile photos often refuse requests that carry a referrer.
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>{user.displayName.charAt(0).toUpperCase()}</span>
        )}
      </button>
      {menuOpen && (
        <div className={styles.orgDropdownMenu} style={{ right: 0, left: 'auto', marginTop: '0.5rem' }}>
          {/* Who is signed in. (Account switching isn't built yet, so no switcher is shown.) */}
          <div className={styles.orgDropdownSection}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 10px' }}>
              <div style={{ width: '28px', height: '28px', flex: 'none', borderRadius: '50%', background: 'var(--km-primary, #5E5CE6)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 700 }}>
                {user.displayName.charAt(0).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.displayName}</div>
                {user.email && (
                  <div style={{ fontSize: '12px', opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</div>
                )}
              </div>
            </div>
          </div>
          <div className={styles.orgDropdownSection}>
            <button
              className={styles.orgDropdownItem}
              onClick={() => {
                closeMenu();
                onOpenProfile?.();
              }}
            >
              {t('nav.myProfile')}
            </button>
            <button
              className={styles.orgDropdownItem}
              onClick={() => {
                closeMenu();
                setShowCalendarSubscribe(true);
              }}
            >
              {t('calendar.subscribe.menuItem')}
            </button>
            {/* Hidden while BILLING_ENABLED is off (summary answers { enabled: false }). */}
            {billingEnabled && (
              <Link
                className={styles.orgDropdownItem}
                href="/account/billing"
                onClick={closeMenu}
                style={{ textDecoration: 'none', boxSizing: 'border-box' }}
              >
                {t('nav.planBilling')}
              </Link>
            )}
            {isAccountAdmin && (
              <Link
                className={styles.orgDropdownItem}
                href="/account/company"
                onClick={closeMenu}
                style={{ textDecoration: 'none', boxSizing: 'border-box' }}
              >
                {t('nav.companySettings')}
              </Link>
            )}
            {/* Account Settings: Kloud Integration for everyone; the site's keys inside stay staff-only (server-enforced). */}
            {onOpenSettings && (
              <button
                className={styles.orgDropdownItem}
                onClick={() => {
                  closeMenu();
                  onOpenSettings();
                }}
              >
                {t('nav.systemSettings')}
              </button>
            )}
            <button
              className={styles.orgDropdownItem}
              onClick={() => {
                closeMenu();
                onOpenDesktopApp?.();
              }}
            >
              {t('toolbar.openDesktop.menuItem')}
            </button>
            {onOpenPilotSetup && <button type="button" className={`${styles.orgDropdownItem} ${styles.avatarMenuRow}`}
              onClick={() => { closeMenu(); onOpenPilotSetup(); }}>
              {t('eadPilot.setup')} <Settings2 size={15} aria-hidden="true" />
            </button>}
            {onOpenPilot && <button type="button" className={`${styles.orgDropdownItem} ${styles.avatarMenuRow}`}
              onClick={() => { closeMenu(); onOpenPilot(); }}>
              {t('eadPilot.open')} <ArrowUpRight size={15} aria-hidden="true" />
            </button>}
            {showLanguage && (
              <div
                ref={langAnchorRef}
                className={styles.langMenuAnchor}
                onMouseEnter={openLang}
                onMouseLeave={scheduleCloseLang}
              >
                <button
                  type="button"
                  className={`${styles.orgDropdownItem} ${styles.avatarMenuRow}${languageOpen ? ` ${styles.orgDropdownItemActive}` : ''}`}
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
                    <span className={styles.langBadge}>{currentLocale.shortCode}</span>
                    <ChevronLeft className={styles.langChevron} size={16} aria-hidden="true" />
                  </span>
                </button>
              </div>
            )}
            <button
              className={styles.orgDropdownItem}
              onClick={() => {
                closeMenu();
                onSignOut?.();
              }}
              style={{ color: '#ef4444' }}
            >
              {t('nav.signOut')}
            </button>
          </div>
        </div>
      )}
      {showLanguage && languageOpen && langStyle && createPortal(
        <div
          ref={langFlyoutRef}
          className={styles.langFlyout}
          style={langStyle}
          role="listbox"
          aria-label={t('eadPilot.language')}
          onMouseEnter={openLang}
          onMouseLeave={scheduleCloseLang}
        >
          {LOCALE_OPTIONS.map((option) => {
            const selected = option.code === locale;
            return (
              <button
                key={option.code}
                type="button"
                role="option"
                aria-selected={selected}
                className={`${styles.langFlyoutItem}${selected ? ` ${styles.langFlyoutItemOn}` : ''}`}
                onClick={() => {
                  setLocale(option.code);
                  closeMenu();
                }}
              >
                <span>{option.label}</span>
                <span className={styles.langFlyoutMeta}>
                  {selected && <Check size={14} aria-hidden="true" />}
                  <span className={styles.langBadge}>{option.shortCode}</span>
                </span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
      {showCalendarSubscribe && (
        <CalendarSubscribeModal onClose={() => setShowCalendarSubscribe(false)} />
      )}
    </div>
  );
}
