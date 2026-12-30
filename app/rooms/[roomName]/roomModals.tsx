'use client';

import React from 'react';
import { useI18n } from '@/lib/i18n';
import { buildInviteLinkForClipboard } from '@/lib/KloudMeetToolbar';
import { RECORDING_MODES, type RecordingMode } from '@/lib/recordingControls';

interface MeetingReadyModalProps {
  /** 桌面端客户端（决定复制的邀请链接形式） */
  isDesktop: boolean;
  onClose: () => void;
}

interface RecordConsentModalProps {
  suggestDesktop?: boolean;
  notesLive: boolean;
  onClose: () => void;
  /** 确认开始录制 */
  onStart: (mode: RecordingMode) => void;
}

/** 主持人首次入会后的「会议已就绪」弹窗，可复制邀请链接 */
export function MeetingReadyModal({ isDesktop, onClose }: MeetingReadyModalProps) {
  const { t } = useI18n();
  return (
    <div className="kloud-modal-overlay" onMouseDown={onClose}>
      <div className="kloud-modal" onMouseDown={e => e.stopPropagation()}>
        <div className="kloud-modal-header">
          <h3>{t('meeting.readyTitle')}</h3>
          <button className="kloud-modal-close" onClick={onClose} aria-label={t('common.close')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" width="18" height="18" aria-hidden><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="kloud-modal-body">
          <button className="kloud-btn-primary" onClick={() => {
            navigator.clipboard.writeText(buildInviteLinkForClipboard(isDesktop));
          }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16"><path d="M16 21v-2a4 4 0 00-4-4H5c-1.2 0-2-.8-2-2v-2c0-1.2.8-2 2-2h4a4 4 0 014 4v2" /><circle cx="8.5" cy="7" r="4" /><line x1="20" y1="8" x2="20" y2="14" /><line x1="23" y1="11" x2="17" y2="11" /></svg>
            {t('meeting.readyAddOthers')}
          </button>
          <div className="kloud-modal-text" style={{ margin: '16px 0' }}>
            {t('meeting.readyShareHint')}
          </div>
          <div className="kloud-meeting-link-box">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {typeof window !== 'undefined' ? window.location.href.split('?')[0] : ''}
            </span>
            <button onClick={() => {
              navigator.clipboard.writeText(buildInviteLinkForClipboard(isDesktop));
            }} title={t('meeting.readyCopyLink')} aria-label={t('meeting.readyCopyLink')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 开始云录制前的同意确认，并选择录制模式 */
export function RecordConsentModal({ notesLive, suggestDesktop, onClose, onStart }: RecordConsentModalProps) {
  const { t } = useI18n();
  const [mode, setMode] = React.useState<RecordingMode>('ai_notes');
  return (
    <div className="kloud-modal-overlay" onMouseDown={onClose}>
      <div className="kloud-modal kloud-modal-center" onMouseDown={e => e.stopPropagation()}>
        <div className="kloud-modal-body">
          {/* Icon + title */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="#9D9BF5" strokeWidth="1.5" width="32" height="32">
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="12" r="3" fill="#ef4444" stroke="none" />
            </svg>
            <h3 className="kloud-modal-title">{t('toolbar.everyoneReady')}</h3>
          </div>
          <p className="kloud-modal-text" style={{ margin: '0 0 16px' }}>
            {t('toolbar.consentNotice')}
          </p>
          <div role="radiogroup" aria-label={t('toolbar.recordingModeLabel')} style={{ margin: '0 0 20px', colorScheme: 'dark' }}>
            <div className="kloud-modal-label" style={{ margin: '0 0 8px' }}>{t('toolbar.recordingModeLabel')}</div>
            {RECORDING_MODES.map((m) => (
              <label key={m} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '6px 0', cursor: 'pointer', fontSize: '13px', color: 'var(--km-stage-text, #e8eaed)' }}>
                <input
                  type="radio"
                  name="km-recording-mode"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                  style={{ marginTop: '2px', accentColor: '#5552D9' }}
                />
                <span>
                  {t(`toolbar.recordingMode.${m}`)}
                  <span style={{ display: 'block', fontSize: '12px', color: 'var(--km-stage-muted, #9aa0a6)' }}>
                    {t(m === 'ai_notes' && notesLive ? 'toolbar.recordingMode.ai_notesLiveHint' : `toolbar.recordingMode.${m}Hint`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {suggestDesktop && mode === 'full' && (
            <p className="kloud-modal-text" style={{ margin: '0 0 16px', fontSize: 13 }}>
              {t('toolbar.cleanShareHint')}{' '}
              <a href="/download" target="_blank" rel="noopener noreferrer" style={{color:'inherit', textDecoration:'underline'}}>
                {t('toolbar.downloadDesktop')}
              </a>
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button className="kloud-btn-text" onClick={onClose}>{t('common.cancel')}</button>
            <button className="kloud-btn-primary" onClick={() => onStart(mode)}>{t('toolbar.startRecording')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
