'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import ParticipantNetwork from '@/lib/ParticipantNetwork';
import styles from '../../../styles/Home.module.css';
import { TopToolbar } from '../components/TopToolbar';
import { useTx } from '../components/ui';
import { joinPathFromInput, roomIdFromJoinInput } from '@/lib/roomUrl';
import { MAC_APP_AVAILABLE } from '@/lib/desktopRelease';

/* Mainland China requires the ICP filing number at the foot of the home page. kloud.cn is filed as
   沪ICP备2025147909号-3; other hosts (kloudmeet.com, localhost) don't show it. */
const ICP_FILING = '沪ICP备2025147909号-3';
const ICP_HOST = /(^|\.)kloud\.cn$/i;

export function AnonymousView({
  onSignIn,
  onSignUp,
  onOpenHelp,
  toast,
}: {
  onSignIn: () => void;
  onSignUp: () => void;
  onOpenHelp: () => void;
  toast: { show: (t: string) => void };
}) {
  const { t } = useI18n();
  const tx = useTx();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [scheduledModalData, setScheduledModalData] = useState<any>(null);
  const [countdown, setCountdown] = useState<string>('');
  const [warningMessage, setWarningMessage] = useState<string | null>(null);

  /* Set after mount: the server render doesn't know the host. */
  const [showIcp, setShowIcp] = useState(false);
  useEffect(() => {
    setShowIcp(ICP_HOST.test(window.location.hostname));
  }, []);

  useEffect(() => {
    if (!scheduledModalData?.scheduledFor) return;
    const tick = () => {
      const target = new Date(scheduledModalData.scheduledFor).getTime();
      const diffMs = target - Date.now();
      if (diffMs <= 0) {
        setCountdown('00:00');
        return;
      }
      const totalSec = Math.floor(diffMs / 1000);
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      setCountdown(`${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`);
    };
    tick();
    const intv = setInterval(tick, 1000);
    return () => clearInterval(intv);
  }, [scheduledModalData]);

  const handleJoin = async () => {
    const raw = code.trim();
    if (!raw) {
      setWarningMessage(t('anon.meetingCodeEmpty'));
      return;
    }
    if (isJoining) return;

    const roomId = roomIdFromJoinInput(raw);
    const roomPathTarget = joinPathFromInput(raw);

    if (!roomId || !roomPathTarget) {
      toast.show(t('anon.enterValidCode'));
      return;
    }

    setIsJoining(true);

    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(roomId)}`);

      // 1. Non-Existing
      if (!res.ok) {
        setWarningMessage(t('anon.meetingNotFound'));
        setIsJoining(false);
        return;
      }

      const data = await res.json();

      // 2. Already Finished
      if (data.status === 'ENDED' && !data.isPersonalRoom) {
        setWarningMessage(t('anon.meetingEnded'));
        setIsJoining(false);
        return;
      }

      // 6. Already In Progress
      if (data.isActive) {
        router.push(roomPathTarget);
        return;
      }

      // Check Scheduling
      if (data.scheduledFor) {
        const diffMs = new Date(data.scheduledFor).getTime() - Date.now();

        if (diffMs > 0) {
          // 4 & 5. Scheduled for Future (> 1Hr & < 1Hr) handled by the inline card
          setScheduledModalData(data);
          setIsJoining(false);
          return;
        } else {
          // 3. Past Start Date (But Not Started)
          toast.show(t('anon.pastStartTime'));
          router.push(roomPathTarget);
          return;
        }
      }

      // Valid Path (3, 4, 5, 6)
      router.push(roomPathTarget);
    } catch (e) {
      console.error(e);
      setWarningMessage(t('anon.apiError'));
      setIsJoining(false);
    }
  };

  const scheduledDiffMs = scheduledModalData
    ? new Date(scheduledModalData.scheduledFor).getTime() - Date.now()
    : 0;

  return (
    <div className={styles.anonWrapper}>
      {/* Soft grid and brand glow behind the join card (decorative) */}
      <div className={`${styles.anonBackdrop} km-night-drift`} aria-hidden="true">
        <ParticipantNetwork className={styles.anonNetwork} />
      </div>
      <TopToolbar
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onOpenHelp={onOpenHelp}
        hideAvatar={true}
      />

      <div className={styles.anonContainer}>
        {/* ── Product name, tagline and join ── */}
        <section className={styles.anonHero}>
          <h1 className={styles.anonTitle}>Kloud Meet</h1>
          <p className={styles.anonSubtitle}>
            {tx(
              'anon.tagline',
              'Kloud Pilot joins every meeting and works with your team and customers.',
            )}
          </p>

          <div className={styles.anonJoin}>
            <div className={styles.anonJoinGroup}>
            <label
              className={`${styles.codeField}${warningMessage ? ` ${styles.codeFieldError}` : ''}`}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2" y="6" width="20" height="12" rx="2.5"></rect>
                <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"></path>
              </svg>
              <span className={styles.srOnly}>{t('anon.enterMeetingCode')}</span>
              <input
                placeholder={t('anon.enterMeetingCode')}
                value={code}
                autoComplete="off"
                aria-invalid={!!warningMessage}
                aria-describedby={warningMessage ? 'anon-join-error' : undefined}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (warningMessage) setWarningMessage(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
              />
            </label>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnFill} ${styles.anonJoinBtn}`}
              onClick={handleJoin}
              disabled={isJoining}
              aria-busy={isJoining}
            >
              {isJoining && (
                <svg
                  className={styles.spinner}
                  viewBox="0 0 24 24"
                  fill="none"
                  width="18"
                  height="18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 11-6.219-8.56"></path>
                </svg>
              )}
              {isJoining ? t('common.joining') : t('anon.joinMeeting')}
            </button>
            </div>
            <p className={styles.anonJoinHint}>
              {tx('anon.joinHint', 'Join from your browser — no account needed.')}
            </p>
          </div>

          {/* Join errors — inline instead of a blocking dialog */}
          {warningMessage && (
            <div className={styles.anonAlert} role="alert" id="anon-join-error">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9"></circle>
                <path d="M12 8v5M12 16h.01"></path>
              </svg>
              <span className={styles.anonAlertText}>{warningMessage}</span>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.anonAlertClose}`}
                onClick={() => setWarningMessage(null)}
                aria-label={t('common.close')}
                title={t('common.close')}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          )}

          {/* Scheduled meeting — inline card */}
          {scheduledModalData && (
            <div className={styles.scheduledCard} role="status">
              <div className={styles.scheduledEyebrow}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="5" width="18" height="16" rx="3"></rect>
                  <path d="M3 10h18M8 3v4M16 3v4"></path>
                </svg>
                {t('anon.scheduledMeeting')}
              </div>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.scheduledClose}`}
                onClick={() => setScheduledModalData(null)}
                aria-label={t('common.close')}
                title={t('common.close')}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
              <p className={styles.scheduledTitle}>
                {t('anon.hostedBy', {
                  title: scheduledModalData.title || scheduledModalData.roomName,
                  host: scheduledModalData.createdByMember?.fullName || 'Host',
                })}
              </p>
              <p className={styles.scheduledMeta}>
                {t('anon.scheduledFor')}{' '}
                <strong>{new Date(scheduledModalData.scheduledFor).toLocaleString()}</strong>
              </p>
              {scheduledDiffMs > 60 * 60 * 1000 ? (
                <p className={styles.scheduledNote}>{t('anon.moreThanHour')}</p>
              ) : (
                <div className={styles.scheduledFoot}>
                  <div>
                    <div className={styles.scheduledCountLabel}>{t('anon.startingIn')}</div>
                    <div className={styles.scheduledCount}>{countdown}</div>
                  </div>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnFill}`}
                    onClick={() => {
                      router.push(`/rooms/${scheduledModalData.roomName}`);
                      setScheduledModalData(null);
                    }}
                  >
                    {t('anon.joinAnyway')}
                  </button>
                </div>
              )}
            </div>
          )}

          <p className={`${styles.anonFootText} ${styles.anonFootFirst}`}>
            {t('anon.hostPrivilege')}
            <button type="button" className={styles.linkBtn} onClick={onSignIn}>
              {t('anon.signInHere')}
            </button>
          </p>
          <p className={styles.anonFootText}>
            {t('anon.noAccount')}
            <button type="button" className={styles.linkBtn} onClick={onSignUp}>
              {t('nav.signUp')}
            </button>
          </p>

        </section>

      </div>

      {/* Download Desktop App - hidden on mobile */}
      <div className={`${styles.downloadRow} ${styles.anonDownloads} ${styles.mobileHidden}`}>
        <a href="/download" className={`${styles.anonFootText} ${styles.downloadRowLink}`}>
          {t('nav.downloadDesktop')}
        </a>
        <a
          href="/api/download?os=win"
          className={styles.downloadBtn}
          id="download-desktop-app-btn"
          title="Download Kloud Meet for Windows"
        >
          <svg
            className={styles.downloadBtnIcon}
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801" />
          </svg>
          <span className={styles.downloadBtnLabel}>Windows App</span>
          <svg
            className={styles.downloadBtnArrow}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            width="13"
            height="13"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        </a>

        {MAC_APP_AVAILABLE && (
          <a
            href="/download"
            className={styles.downloadBtn}
            id="download-desktop-app-mac-btn"
            title="Download Kloud Meet for Mac"
          >
            <svg
              className={styles.downloadBtnIcon}
              viewBox="0 0 24 24"
              width="15"
              height="15"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="12" fill="currentColor" />
              <path
                d="M13.2 6.5h-2.4l-4.5 11h2.3l1.2-3.2h4.4l1.2 3.2h2.3l-4.5-11zm-2.8 6.2l1.6-4.3 1.6 4.3h-3.2z"
                fill="#fff"
              />
            </svg>
            <span className={styles.downloadBtnLabel}>macOS App</span>
            <svg
              className={styles.downloadBtnArrow}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              width="13"
              height="13"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </a>
        )}
      </div>

      {showIcp && (
        <footer className={styles.anonIcp}>
          <a href="https://beian.miit.gov.cn" target="_blank" rel="noopener noreferrer">
            {ICP_FILING}
          </a>
        </footer>
      )}
    </div>
  );
}
