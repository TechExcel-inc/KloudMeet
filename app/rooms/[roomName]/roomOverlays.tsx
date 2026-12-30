'use client';

import React from 'react';
import { recordingClock, type RecordingState } from '@/lib/recordingControls';
import { useI18n } from '@/lib/i18n';
import type { RemoteControlRequest } from '@/lib/RemoteControlOverlay';
import { E2EE_UNSUPPORTED, isEncryptionError } from './roomConstants';
import s from '@/styles/StageDialog.module.css';

const svg = (d: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICON_STOP = svg(<rect x="6" y="6" width="12" height="12" rx="2" />);
const ICON_END = svg(<path d="M3 13.5c5-5 13-5 18 0l-2.2 2.2a1.2 1.2 0 0 1-1.6.1l-2.3-1.7a1.2 1.2 0 0 1-.5-1v-1.5a10 10 0 0 0-4.8 0v1.5a1.2 1.2 0 0 1-.5 1l-2.3 1.7a1.2 1.2 0 0 1-1.6-.1z" />);
const ICON_MOVED = svg(<><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v5h-5" /></>);
const ICON_REMOVED = svg(<><circle cx="9" cy="8" r="3.5" /><path d="M3 20a6 6 0 0 1 12 0M17 8l4 4M21 8l-4 4" /></>);
const ICON_OFFLINE = svg(<><path d="M2 8.8a15 15 0 0 1 20 0M5.5 12.4a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0" /><path d="M12 19.5v.01M3 3l18 18" /></>);
const ICON_HAND = svg(<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4.5a1.5 1.5 0 0 1 3 0V11m0-.5v-4a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.6a6 6 0 0 1-4.7-2.3L4 14.2a1.6 1.6 0 0 1 2.4-2.1L9 14V8.5" />);
const ICON_SCREEN = svg(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>);
const ICON_CHECK = svg(<path d="M5 12.5l4.5 4.5L19 7.5" />);

/** Full-screen notice when you are out of the meeting (ended, moved, removed, connection lost) */
function LeaveNotice({ icon, tone, title, body, children, extra, id, zIndex = 99999 }: {
  icon: React.ReactNode;
  tone?: 'danger' | 'warn';
  title: React.ReactNode;
  body: React.ReactNode;
  children: React.ReactNode;
  extra?: React.ReactNode;
  id?: string;
  zIndex?: number;
}) {
  const toneClass = tone === 'danger' ? s.tileDanger : tone === 'warn' ? s.tileWarn : '';
  return (
    <div id={id} className={`${s.scrim} ${s.scrimSolid}`} style={{ zIndex }}>
      <div className={`${s.panel} ${s.panelCenter}`} role="alertdialog" aria-modal="true">
        <span className={`${s.tile} ${s.tileLarge} ${toneClass}`} aria-hidden="true">{icon}</span>
        <h2 className={s.title}>{title}</h2>
        <p className={s.body}>{body}</p>
        {extra}
        <div className={s.actions}>{children}</div>
      </div>
    </div>
  );
}

export function StopRecordingDialog({ state, onCancel, onConfirm }: {
  state: RecordingState; onCancel: () => void; onConfirm: () => void;
}) {
  const { t } = useI18n();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); el.close(); };
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="stop-recording-title" aria-describedby="stop-recording-body"
      onCancel={onCancel} className={s.panel}>
      <div className={s.head}>
        <span className={`${s.tile} ${s.tileDanger}`} aria-hidden="true">{ICON_STOP}</span>
        <h2 id="stop-recording-title" className={s.title}>{t('toolbar.segmentTitle')}</h2>
      </div>
      <div className={s.status}>
        <span className={s.recDot} aria-hidden="true" />
        {t(state.mode === 'ai_notes' ? 'toolbar.recordingMode.ai_notes' : 'toolbar.recordingMode.full')}
        {state.timerStartMs && <strong className={s.clock}>
          {recordingClock(((state.pausedAtMs ?? now) - state.timerStartMs) / 1000)}
        </strong>}
      </div>
      <p id="stop-recording-body" className={s.body}>{t('toolbar.segmentBody')}</p>
      <div className={s.actions}>
        <button type="button" className={`${s.btn} ${s.ghost}`} onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className={`${s.btn} ${s.danger}`} onClick={onConfirm}>{t('toolbar.segmentStop')}</button>
      </div>
    </dialog>
  );
}

interface ReturnHomeProps {
  /** "Return Home Now" clicked */
  onReturnHome: () => void;
}

interface DuplicateSessionOverlayProps extends ReturnHomeProps {
  /** Take the meeting back in this tab */
  onRejoin: () => void;
}

interface ConnectErrorOverlayProps {
  /** Why the connection failed (E2EE errors get their own copy) */
  error: string;
  /** Give up joining and go home */
  onCancel: () => void;
  /** Reconnect by hand with a fresh token */
  onRejoin: () => void;
}

interface RecordingSaveOverlayProps {
  /** saving: stopping and saving the recording; saved: saved, about to leave */
  phase: 'saving' | 'saved';
  /** AI Taking Notes: there is no recording to save, only the notes */
  notes?: boolean;
}

interface RemoteControlApprovalDialogProps {
  /** The participant asking for remote control */
  request: RemoteControlRequest;
  onDeny: (identity: string) => void;
  onApprove: (identity: string) => void;
}

interface ShareTakeoverDialogProps {
  /** Display name of the current presenter; "Someone" when empty */
  presenter?: string;
  onCancel: () => void;
  /** Take over: stop their share and start ours */
  onConfirm: () => void;
}

/** What the recorder shows while recording is paused; nothing from the pause goes into the file */
export function RecorderPausedSlate() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        background: 'var(--km-stage, #17181c)',
        color: '#e8eaed',
        fontFamily: 'var(--km-font)',
      }}
    >
      <svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M10 8v8M14 8v8" strokeLinecap="round" />
      </svg>
      <span style={{ fontSize: 28, fontWeight: 600 }}>{t('toolbar.recordingPaused')}</span>
    </div>
  );
}

/** The host ended the meeting */
export function HostEndedOverlay({ onReturnHome }: ReturnHomeProps) {
  const { t } = useI18n();
  return (
    <LeaveNotice icon={ICON_END} tone="danger" title={t('meeting.closedByHostTitle')} body={t('meeting.closedByHostDesc')}>
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={onReturnHome}>{t('meeting.returnHomeNow')}</button>
    </LeaveNotice>
  );
}

/** The same account joined somewhere else, so this tab was disconnected */
export function DuplicateSessionOverlay({ onReturnHome, onRejoin }: DuplicateSessionOverlayProps) {
  const { t } = useI18n();
  return (
    <LeaveNotice icon={ICON_MOVED} title={t('meeting.duplicateSessionTitle')} body={t('meeting.duplicateSessionDesc')}>
      <button type="button" className={`${s.btn} ${s.ghost}`} onClick={onReturnHome}>{t('meeting.returnHomeNow')}</button>
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={onRejoin}>{t('meeting.rejoinMeeting')}</button>
    </LeaveNotice>
  );
}

/** Removed by the host or a co-host */
export function RemovedFromMeetingOverlay({ onReturnHome }: ReturnHomeProps) {
  const { t } = useI18n();
  return (
    <LeaveNotice icon={ICON_REMOVED} tone="danger" title={t('meeting.removedFromMeetingTitle')} body={t('meeting.removedFromMeetingDesc')}>
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={onReturnHome}>{t('meeting.returnHomeNow')}</button>
    </LeaveNotice>
  );
}

/** Connection failed (including E2EE unsupported / encryption errors); go back or rejoin */
export function ConnectErrorOverlay({ error, onCancel, onRejoin }: ConnectErrorOverlayProps) {
  const { t } = useI18n();
  return (
    <LeaveNotice
      id="connect-error-overlay"
      zIndex={99998}
      icon={ICON_OFFLINE}
      tone="warn"
      title={isEncryptionError(error) ? t('meeting.encryptionErrorTitle') : t('meeting.connectionInvalidTitle')}
      body={error === E2EE_UNSUPPORTED
        ? t('meeting.e2eeUnsupported')
        : isEncryptionError(error)
          ? t('meeting.encryptionErrorDesc')
          : t('meeting.connectionInvalidDesc')}
      extra={
        <details className={s.details}>
          <summary>{t('meeting.errorDetails')}</summary>
          <div className={s.detailText}>{error}</div>
        </details>
      }
    >
      <button type="button" className={`${s.btn} ${s.ghost}`} onClick={onCancel}>{t('common.cancel')}</button>
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={onRejoin}>{t('meeting.rejoinMeeting')}</button>
    </LeaveNotice>
  );
}

/** Leaving while recording: full-screen progress while the recording saves */
export function RecordingSaveOverlay({ phase, notes = false }: RecordingSaveOverlayProps) {
  const { t } = useI18n();
  return (
    <div className={`${s.scrim} ${s.scrimSolid}`} style={{ zIndex: 99999 }} role="status">
      {phase === 'saving' ? (
        <div className={s.progress}>
          <div className={s.spinner} aria-hidden="true" />
          <span className={s.progressTitle}>
            <span className={s.recDot} aria-hidden="true" />
            {t(notes ? 'toolbar.savingNotes' : 'toolbar.savingRecording')}
          </span>
          <span className={s.progressNote}>{t('toolbar.leavingMeeting')}</span>
        </div>
      ) : (
        <div className={s.progress}>
          <span className={s.done} aria-hidden="true">{ICON_CHECK}</span>
          <span className={s.progressTitle}>{t(notes ? 'toolbar.notesSaved' : 'toolbar.recordingSaved')}</span>
          <span className={s.progressNote}>{t('toolbar.leavingMeeting')}</span>
        </div>
      )}
    </div>
  );
}

/** Shown to the presenter when someone asks to control their shared screen */
export function RemoteControlApprovalDialog({ request, onDeny, onApprove }: RemoteControlApprovalDialogProps) {
  return (
    <div id="rc-approval-dialog" className={s.scrim} style={{ zIndex: 9999 }}>
      <div className={s.backdrop} onClick={() => onDeny(request.requesterIdentity)} />
      <div className={s.panel} role="alertdialog" aria-modal="true" aria-labelledby="rc-approval-title">
        <div className={s.head}>
          <span className={s.tile} aria-hidden="true">{ICON_HAND}</span>
          <div>
            <h2 id="rc-approval-title" className={s.title}>Remote Control Request</h2>
            <div className={s.subtitle}>Screen sharing permission</div>
          </div>
        </div>
        <p className={s.body}>
          <strong className={s.name}>{request.requesterName || request.requesterIdentity}</strong>{' '}
          is requesting to control your shared screen.
        </p>
        <div className={s.actions}>
          <button type="button" className={`${s.btn} ${s.ghost}`} onClick={() => onDeny(request.requesterIdentity)}>Decline</button>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => onApprove(request.requesterIdentity)}>Allow Control</button>
        </div>
      </div>
    </div>
  );
}

/** Someone else is sharing: confirm taking over the screen share */
export function ShareTakeoverDialog({ presenter, onCancel, onConfirm }: ShareTakeoverDialogProps) {
  const { t } = useI18n();
  return (
    <div id="share-takeover-dialog" className={s.scrim} style={{ zIndex: 9999 }}>
      <div className={s.backdrop} onClick={onCancel} />
      <div className={s.panel} role="alertdialog" aria-modal="true" aria-labelledby="share-takeover-title">
        <div className={s.head}>
          <span className={s.tile} aria-hidden="true">{ICON_SCREEN}</span>
          <div>
            <h2 id="share-takeover-title" className={s.title}>{t('toolbar.shareConflictTitle')}</h2>
            <div className={s.subtitle}>{t('toolbar.shareConflictSubtitle')}</div>
          </div>
        </div>
        <p className={s.body}>
          <strong className={s.name}>{presenter || t('toolbar.shareConflictSomeone')}</strong>
          {' '}
          {t('toolbar.shareConflictBody')}
        </p>
        <div className={s.actions}>
          <button type="button" className={`${s.btn} ${s.ghost}`} onClick={onCancel}>{t('common.cancel')}</button>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={onConfirm}>{t('toolbar.shareConflictConfirm')}</button>
        </div>
      </div>
    </div>
  );
}
