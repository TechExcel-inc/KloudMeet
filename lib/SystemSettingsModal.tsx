import { TeamSettingsPanel } from './settings/TeamSettingsPanel';
import React, { useState, useEffect } from 'react';
import styles from '../styles/SystemSettingsModal.module.css';
import { useI18n } from './i18n';
import { authFetch, authHeaders } from '@/lib/kloudSession';
import { SpeechSettingsPanel } from './settings/SpeechSettingsPanel';
import { KloudIntegrationPanel } from './settings/KloudIntegrationPanel';

export type AccountSettingsTab = 'team' | 'general' | 'kloud' | 'aws' | 'livekit' | 'telnyx' | 'speech';

interface SystemSettingsModalProps {
  onClose: () => void;
  onSave: () => void;
  /** Tab to open on (e.g. 'kloud' when coming back from connecting Kloud). */
  initialTab?: AccountSettingsTab;
  /** Messages from the Kloud Integration tab (linked, unlinked). */
  onNotice?: (message: string) => void;
  /** Opened inside a meeting: connecting Kloud would leave the meeting, so it is offered from the home page. */
  inMeeting?: boolean;
  onOpenCompany?: () => void;
}

type TabType = AccountSettingsTab;

/**
 * Account Settings. Kloud Integration is open to every signed-in person (the link has its own
 * owner/admin checks). General, AWS S3, LiveKit and Telnyx are the site's own keys: the server lets
 * only SiMeet staff read or change them, until per-account System Admins exist.
 */
export function SystemSettingsModal({ onClose, onSave, initialTab, onNotice, inMeeting, onOpenCompany }: SystemSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>(initialTab ?? (inMeeting ? 'team' : 'general'));
  /** null while loading; false when the server says these settings are staff-only. */
  const [canEditPlatform, setCanEditPlatform] = useState<boolean | null>(null);
  const { t } = useI18n();
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // General Settings
  const [notesTranscript, setNotesTranscript] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [liveDocDebugEnabled, setLiveDocDebugEnabled] = useState(false);
  const [liveDocDebugUrl, setLiveDocDebugUrl] = useState('');
  
  // AWS Settings
  const [awsAccessKey, setAwsAccessKey] = useState('');
  const [awsSecretKey, setAwsSecretKey] = useState('');
  const [awsRegion, setAwsRegion] = useState('');
  const [awsBucket, setAwsBucket] = useState('');

  // LiveKit Settings
  const [livekitUrl, setLivekitUrl] = useState('');
  const [livekitApiKey, setLivekitApiKey] = useState('');
  const [livekitApiSecret, setLivekitApiSecret] = useState('');

  // Telnyx Settings
  const [telnyxAppKey, setTelnyxAppKey] = useState('');

  // Load settings from API on mount
  useEffect(() => {
    setIsLoading(true);
    authFetch('/api/settings')
      .then((res) => {
        const allowed = res.ok;
        setCanEditPlatform(allowed);
        if (!allowed) {
          // Not staff: open on the tab this person can use.
          if (inMeeting && initialTab && !['team', 'kloud'].includes(initialTab)) setActiveTab('team');
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && typeof data === 'object' && !data.error) {
          setNotesTranscript(data.notes_transcript_default === '1');
          setOrgName(data.org_name || '');
          if (process.env.NODE_ENV === 'development') {
            const debugRaw = data.livedoc_debug_enabled;
            setLiveDocDebugEnabled(
              debugRaw === true || debugRaw === 'true' || debugRaw === '1' || debugRaw === 1,
            );
            setLiveDocDebugUrl(data.livedoc_debug_url || '');
          } else {
            setLiveDocDebugEnabled(false);
            setLiveDocDebugUrl('');
          }
          setAwsAccessKey(data.aws_access_key || '');
          setAwsSecretKey(data.aws_secret_key || '');
          setAwsRegion(data.aws_region || '');
          setAwsBucket(data.aws_bucket || '');
          setLivekitUrl(data.livekit_url || '');
          setLivekitApiKey(data.livekit_api_key || '');
          setLivekitApiSecret(data.livekit_api_secret || '');
          setTelnyxAppKey(data.telnyx_app_key || '');
        }
      })
      .catch((err) => {
        console.error('Failed to load settings:', err);
        setCanEditPlatform(false);
      })
      .finally(() => setIsLoading(false));
  }, [initialTab, inMeeting]);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const res = await authFetch('/api/settings', {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          org_name: orgName,
          notes_transcript_default: notesTranscript ? '1' : '0',
          ...(process.env.NODE_ENV === 'development'
            ? {
                livedoc_debug_enabled: liveDocDebugEnabled ? '1' : '0',
                livedoc_debug_url: liveDocDebugUrl.trim(),
              }
            : {}),
          aws_access_key: awsAccessKey,
          aws_secret_key: awsSecretKey,
          aws_region: awsRegion,
          aws_bucket: awsBucket,
          livekit_url: livekitUrl,
          livekit_api_key: livekitApiKey,
          livekit_api_secret: livekitApiSecret,
          telnyx_app_key: telnyxAppKey,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        let err: unknown = text;
        try {
          err = text ? JSON.parse(text) : {};
        } catch {
          // Keep plain-text error body when JSON parsing fails.
        }
        console.error('Save settings error:', err);
        throw new Error('Failed to save settings');
      }
      onSave();
    } catch (err) {
      console.error('Failed to save settings:', err);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className={styles.overlay}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>{t(inMeeting ? 'settings.title' : 'team.system')}</h2>
            {inMeeting && <p className={styles.subtitle}>{t('settings.subtitle')}</p>}
          </div>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="20" height="20">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        <div className={styles.layout}>
          {/* Sidebar Tabs */}
          <div className={styles.sidebar}>
            {inMeeting && <>
              <button className={activeTab === 'team' ? styles.tabActive : styles.tab}
                onClick={() => setActiveTab('team')}>{t('team.title')}</button>
              <button className={activeTab === 'kloud' ? styles.tabActive : styles.tab}
                onClick={() => setActiveTab('kloud')}>{t('settings.kloudIntegration')}</button>
            </>}
            {canEditPlatform && <>
            {inMeeting && <span className={styles.systemLabel}>{t('team.system')}</span>}
            <button 
              className={activeTab === 'general' ? styles.tabActive : styles.tab} 
              onClick={() => setActiveTab('general')}
            >
              {t('settings.general')}
            </button>
            <button 
              className={activeTab === 'aws' ? styles.tabActive : styles.tab} 
              onClick={() => setActiveTab('aws')}
            >
              {t('settings.awsStorage')}
            </button>
            <button 
              className={activeTab === 'livekit' ? styles.tabActive : styles.tab} 
              onClick={() => setActiveTab('livekit')}
            >
              {t('settings.livekitServer')}
            </button>
            <button 
              className={activeTab === 'telnyx' ? styles.tabActive : styles.tab} 
              onClick={() => setActiveTab('telnyx')}
            >
              {t('settings.telnyxMessaging')}
            </button>
            <button
              className={activeTab === 'speech' ? styles.tabActive : styles.tab}
              onClick={() => setActiveTab('speech')}
            >
              {t('settings.speech')}
            </button>
            </>}
          </div>

          {/* Main Content Area */}
          <div className={styles.contentArea}>
            {activeTab === 'team' ? <TeamSettingsPanel onOpenCompany={onOpenCompany} /> : activeTab === 'kloud' ? (
              <KloudIntegrationPanel onNotice={onNotice} inMeeting={inMeeting} />
            ) : isLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3rem', color: 'var(--km-text-muted)' }}>
                {t('settings.loadingSettings')}
              </div>
            ) : canEditPlatform === false ? (
              <div className={styles.staffNote}>{t('settings.staffOnly')}</div>
            ) : (
              <>
                {activeTab === 'speech' && <SpeechSettingsPanel />}

                {activeTab === 'general' && (
                  <div className={styles.formGroup}>
                    <h3 className={styles.sectionTitle}>{t('settings.generalSettings')}</h3>
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.orgName')}</label>
                      <input 
                        type="text" 
                        autoComplete="off" 
                        className={styles.input} 
                        value={orgName} 
                        onChange={e => setOrgName(e.target.value)} 
                        placeholder={t('settings.orgNamePlaceholder')} 
                      />
                      <p className={styles.helperText}>{t('settings.orgNameHelper')}</p>
                    </div>
                    <div className={styles.inputRow}>
                      <label className={styles.checkboxRow}>
                        <input type="checkbox" checked={notesTranscript}
                          onChange={e => setNotesTranscript(e.target.checked)} />
                        <span>{t('settings.notesTranscript')}</span>
                      </label>
                      <p className={styles.helperText}>{t('settings.notesTranscriptHint')}</p>
                    </div>
                    {process.env.NODE_ENV === 'development' && (
                      <>
                        <div className={styles.inputRow}>
                          <label className={styles.checkboxRow}>
                            <input
                              type="checkbox"
                              checked={liveDocDebugEnabled}
                              onChange={(e) => setLiveDocDebugEnabled(e.target.checked)}
                            />
                            <span>{t('settings.enableDebugMode')}</span>
                          </label>
                          <p className={styles.helperText}>{t('settings.enableDebugModeHelper')}</p>
                        </div>
                        {liveDocDebugEnabled && (
                          <div className={styles.inputRow}>
                            <label className={styles.label}>{t('settings.localHostUrl')}</label>
                            <input
                              type="text"
                              className={styles.input}
                              value={liveDocDebugUrl}
                              onChange={(e) => setLiveDocDebugUrl(e.target.value)}
                              placeholder="http://localhost:8081"
                            />
                            <p className={styles.helperText}>{t('settings.localHostUrlHelper')}</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {activeTab === 'aws' && (
                  <div className={styles.formGroup}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
                      <svg viewBox="0 0 24 24" fill="#ff9900" width="24" height="24">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14.5v-9l6 4.5-6 4.5z"/>
                      </svg>
                      <h3 className={styles.sectionTitle} style={{ margin: 0 }}>{t('settings.awsStorageKeys')}</h3>
                    </div>
                    
                    <div className={styles.alertBox}>
                      <strong>{t('settings.securityNote')}</strong> {t('settings.securityDesc')}
                    </div>

                    <div className={styles.inputRow} style={{ marginTop: '1.5rem' }}>
                      <label className={styles.label}>{t('settings.awsAccessKey')}</label>
                      <input 
                        type="text" 
                        autoComplete="off" 
                        className={styles.input} 
                        value={awsAccessKey} 
                        onChange={e => setAwsAccessKey(e.target.value)} 
                        placeholder="AKIAIOSFODNN7EXAMPLE" 
                      />
                    </div>
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.awsSecretKey')}</label>
                      <input 
                        type="password" 
                        autoComplete="new-password" 
                        className={styles.input} 
                        value={awsSecretKey} 
                        onChange={e => setAwsSecretKey(e.target.value)} 
                        placeholder="••••••••••••••••••••••••••••••••••••••••" 
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                      <div className={styles.inputRow}>
                        <label className={styles.label}>{t('settings.awsRegion')}</label>
                        <input 
                          type="text" 
                          autoComplete="off" 
                          className={styles.input} 
                          value={awsRegion} 
                          onChange={e => setAwsRegion(e.target.value)} 
                          placeholder="us-east-1" 
                        />
                      </div>
                      <div className={styles.inputRow}>
                        <label className={styles.label}>{t('settings.s3Bucket')}</label>
                        <input 
                          type="text" 
                          autoComplete="off" 
                          className={styles.input} 
                          value={awsBucket} 
                          onChange={e => setAwsBucket(e.target.value)} 
                          placeholder="my-company-recordings" 
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'livekit' && (
                  <div className={styles.formGroup}>
                    <h3 className={styles.sectionTitle}>{t('settings.livekitServer')}</h3>
                    <p className={styles.helperText} style={{ marginBottom: '1.5rem' }}>{t('settings.livekitDesc')}</p>
                    
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.livekitUrl')}</label>
                      <input 
                        type="text" 
                        autoComplete="off" 
                        className={styles.input} 
                        value={livekitUrl} 
                        onChange={e => setLivekitUrl(e.target.value)} 
                        placeholder="wss://your-instance.livekit.cloud" 
                      />
                    </div>
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.apiKey')}</label>
                      <input 
                        type="text" 
                        autoComplete="off" 
                        className={styles.input} 
                        value={livekitApiKey} 
                        onChange={e => setLivekitApiKey(e.target.value)} 
                        placeholder="APIxxxxxxxxxxxx" 
                      />
                    </div>
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.apiSecret')}</label>
                      <input 
                        type="password" 
                        autoComplete="new-password" 
                        className={styles.input} 
                        value={livekitApiSecret} 
                        onChange={e => setLivekitApiSecret(e.target.value)} 
                        placeholder="••••••••••••••••••••••••••••••••••••••••" 
                      />
                    </div>
                  </div>
                )}

                {activeTab === 'telnyx' && (
                  <div className={styles.formGroup}>
                    <h3 className={styles.sectionTitle}>{t('settings.telnyxMessaging')}</h3>
                    <p className={styles.helperText} style={{ marginBottom: '1.5rem' }}>{t('settings.telnyxDesc')}</p>
                    
                    <div className={styles.inputRow}>
                      <label className={styles.label}>{t('settings.telnyxAppKey')}</label>
                      <input 
                        type="password" 
                        autoComplete="new-password" 
                        className={styles.input} 
                        value={telnyxAppKey} 
                        onChange={e => setTelnyxAppKey(e.target.value)} 
                        placeholder="••••••••••••••••••••••••••••••••••••••••" 
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          {activeTab === 'team' || activeTab === 'kloud' || activeTab === 'speech' || canEditPlatform === false ? (
            <button className={styles.btnOutline} onClick={onClose}>
              {t('settings.close')}
            </button>
          ) : (
            <>
              <button className={styles.btnOutline} onClick={onClose} disabled={isSaving}>
                {t('common.cancel')}
              </button>
              <button className={styles.btnSolid} onClick={handleSave} disabled={isSaving || isLoading}>
                {isSaving ? t('common.saving') : t('settings.saveSettings')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
