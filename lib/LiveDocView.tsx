'use client';

import React from 'react';
import {
  buildLiveDocIframeSrc,
  getLiveDocStageAccount,
  LIVEDOC_STAGE_ACCOUNT_EVENT,
  liveDocStageAccountEpoch,
  resolveLiveDocBaseUrl,
  type LiveDocEmbedRole,
  type LiveDocRuntimeSettings,
  type LiveDocStageAccount,
  type LiveDocStageAccountDetail,
} from '@/lib/livedoc/client';
import { useI18n } from '@/lib/i18n';
import { authFetch } from '@/lib/kloudSession';
import {
  isToolbarMobileUserAgent,
  postLivedocRoleToIframe,
} from '@/lib/useToolbarIsMobile';
import {
  LIVEDOC_IFRAME_RELOAD_EVENT,
  LIVEDOC_IFRAME_SLOW_MS,
  requestLiveDocIframeReload,
} from '@/lib/livedoc/iframeReload';
import styles from '@/styles/LiveDocView.module.css';

/* In-meeting surfaces are always dark (2026-10 redesign); the document itself stays white. */
const darkStageStyle: React.CSSProperties = {
  background: 'var(--km-stage, #17181c)',
  fontFamily: 'var(--km-font)',
};
const darkTitleStyle: React.CSSProperties = { color: 'var(--km-stage-text, #e8eaed)' };
const darkDetailStyle: React.CSSProperties = { color: 'var(--km-stage-muted, #9aa0a6)' };
const retryButtonStyle: React.CSSProperties = {
  minHeight: 40,
  padding: '0 20px',
  borderRadius: 999,
  background: 'var(--km-on-dark-accent, #c9c8ff)',
  color: '#1f1d6b',
  fontFamily: 'inherit',
  fontWeight: 700,
};
const loadingDotStyle: React.CSSProperties = {
  width: 28,
  height: 28,
  margin: '0 auto 14px',
  borderRadius: '50%',
  border: '2px solid rgba(255, 255, 255, 0.14)',
  borderTopColor: 'var(--km-on-dark-accent, #c9c8ff)',
  animation: 'km-livedoc-spin 0.8s linear infinite',
};
const spinnerKeyframes = `@keyframes km-livedoc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .km-livedoc-spinner { animation-duration: 2.4s !important; } }`;

interface LiveDocViewProps {
  meetingRoomName: string;
  participantName?: string;
  livedocInstanceId: string | null;
  hostInitError: string | null;
  /** Host only: start creating the document session again after it failed */
  onRetryHostInit?: () => void;
  hostInitInProgress: boolean;
  isHost: boolean;
  /** SkyMeet 实时身份：host / colhost / presenter / participant */
  livedocRole: LiveDocEmbedRole;
}

export function LiveDocView({
  meetingRoomName,
  participantName,
  livedocInstanceId,
  hostInitError,
  onRetryHostInit,
  hostInitInProgress,
  isHost,
  livedocRole,
}: LiveDocViewProps) {
  const { t, locale } = useI18n();
  const [userToken, setUserToken] = React.useState<string | null>(null);
  const [isKloudLogin, setIsKloudLogin] = React.useState(false);
  const [tokenError, setTokenError] = React.useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = React.useState(true);
  const [pluginLoaded, setPluginLoaded] = React.useState(false);
  const [runtimeSettings, setRuntimeSettings] = React.useState<LiveDocRuntimeSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = React.useState(true);
  const [iframeReloadKey, setIframeReloadKey] = React.useState(0);
  const [loadSlow, setLoadSlow] = React.useState(false);
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const livedocRoleRef = React.useRef(livedocRole);
  livedocRoleRef.current = livedocRole;
  /** iframe 首次加载用的 languageid；之后切语言只走 postMessage，避免重载 */
  const srcLanguageIdRef = React.useRef<0 | 1 | null>(null);

  React.useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      let cancelled = false;
      setSettingsLoading(true);
      authFetch('/api/settings?scope=livedoc')
        .then((res) => (res.ok ? res.json() : ({} as Record<string, unknown>)))
        .then((data) => {
          if (cancelled) return;
          const raw = (data as Record<string, unknown>).livedoc_debug_enabled;
          const debugEnabled =
            raw === true || raw === 'true' || raw === '1' || raw === 1;
          const debugUrl =
            typeof (data as Record<string, unknown>).livedoc_debug_url === 'string'
              ? String((data as Record<string, unknown>).livedoc_debug_url)
              : '';
          setRuntimeSettings({ debugEnabled, debugUrl });
        })
        .catch(() => {
          if (!cancelled) setRuntimeSettings({ debugEnabled: false, debugUrl: '' });
        })
        .finally(() => {
          if (!cancelled) setSettingsLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setRuntimeSettings({ debugEnabled: false, debugUrl: '' });
    setSettingsLoading(false);
  }, []);

  React.useEffect(() => {
    const name = participantName?.trim() || 'Guest';
    let cancelled = false;
    const epoch = liveDocStageAccountEpoch(meetingRoomName);
    const applyAccount = (account: LiveDocStageAccount) => {
      setUserToken(account.token);
      setIsKloudLogin(account.isKloudLogin);
      setTokenError(null);
    };
    const onReplace = (event: Event) => {
      const detail = (event as CustomEvent<LiveDocStageAccountDetail>).detail;
      if (cancelled || detail?.roomName !== meetingRoomName || !detail.account) return;
      applyAccount(detail.account);
    };
    window.addEventListener(LIVEDOC_STAGE_ACCOUNT_EVENT, onReplace);
    setTokenLoading(true);
    setTokenError(null);
    getLiveDocStageAccount(name, meetingRoomName)
      .then((account) => {
        if (!cancelled && liveDocStageAccountEpoch(meetingRoomName) === epoch) applyAccount(account);
      })
      .catch((e) => {
        if (!cancelled) {
          setUserToken(null);
          setTokenError((e as Error).message ?? String(e));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTokenLoading(false);
        }
      });
    return () => {
      cancelled = true;
      window.removeEventListener(LIVEDOC_STAGE_ACCOUNT_EVENT, onReplace);
    };
  }, [participantName, meetingRoomName]);

  React.useEffect(() => {
    setPluginLoaded(false);
    srcLanguageIdRef.current = null;
    setIframeReloadKey(0);
    setLoadSlow(false);
  }, [livedocInstanceId, runtimeSettings?.debugEnabled, runtimeSettings?.debugUrl]);

  React.useLayoutEffect(() => {
    const handler = (e: MessageEvent) => {
      const data = e.data as { type?: unknown } | null;
      if (!data || typeof data !== 'object' || data.type !== 'onkloudloaded') return;
      const cw = iframeRef.current?.contentWindow;
      if (!cw || e.source !== cw) return;
      setPluginLoaded(true);
      setLoadSlow(false);
      // 移动端与 Dev MainStage created() 一致：默认关闭右侧栏，勿用 Show:1 顶开
      const showPanel = isToolbarMobileUserAgent() ? 0 : 1;
      cw.postMessage({ type: 'Kloud-ShowFilePanel', Show: showPanel }, '*');
      // 插件就绪后同步当前 SkyMeet 身份（批注工具条权限）
      cw.postMessage({ type: 'onRoleChanged', role: livedocRoleRef.current }, '*');
      postLivedocRoleToIframe(livedocRoleRef.current);
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // 挂上 iframe 后 60s 仍无 onkloudloaded → 提示"仍在加载"并给出重新加载按钮。
  // 不自动重载：网络慢时自动重载会让加载从头再来，反而更慢。
  React.useEffect(() => {
    if (!livedocInstanceId || !userToken || tokenLoading || settingsLoading || pluginLoaded || loadSlow) {
      return;
    }
    const timer = window.setTimeout(() => setLoadSlow(true), LIVEDOC_IFRAME_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [livedocInstanceId, userToken, tokenLoading, settingsLoading, pluginLoaded, iframeReloadKey, loadSlow]);

  // 会议中身份变更时实时推送到插件
  React.useEffect(() => {
    if (!pluginLoaded) return;
    const cw = iframeRef.current?.contentWindow;
    if (cw) {
      cw.postMessage({ type: 'onRoleChanged', role: livedocRole }, '*');
    }
    postLivedocRoleToIframe(livedocRole);
  }, [livedocRole, pluginLoaded]);

  // 切语言：通知 iframe，不改 src（App.vue ReceiveLanguageChange：1=en，其它=cn）
  React.useEffect(() => {
    if (!pluginLoaded) return;
    const cw = iframeRef.current?.contentWindow;
    if (!cw) return;
    const languageid = locale === 'zh' ? 0 : 1;
    cw.postMessage({ type: 'changeLang', languageid }, '*');
  }, [locale, pluginLoaded]);

  const handleManualReload = React.useCallback(() => {
    setLoadSlow(false);
    setPluginLoaded(false);
    setIframeReloadKey((key) => key + 1);
  }, []);

  // 视图遮罩和 Doc AI 弹窗的「重新加载」走同一条：重挂 iframe，再等 60s。
  React.useEffect(() => {
    window.addEventListener(LIVEDOC_IFRAME_RELOAD_EVENT, handleManualReload);
    return () => window.removeEventListener(LIVEDOC_IFRAME_RELOAD_EVENT, handleManualReload);
  }, [handleManualReload]);

  if (isHost && hostInitError) {
    return (
      <div className={styles.container} style={darkStageStyle}>
        <div className={styles.message} role="alert">
          <p className={styles.messageTitle} style={darkTitleStyle}>{t('livedoc.errorFriendly')}</p>
          {onRetryHostInit && (
            <button
              type="button"
              className={styles.retryButton}
              style={retryButtonStyle}
              onClick={onRetryHostInit}
            >
              {t('livedoc.tryAgain')}
            </button>
          )}
          {/* Raw server reply stays available for support, folded away */}
          <details className={styles.errorDetails}>
            <summary style={darkDetailStyle}>{t('livedoc.errorDetails')}</summary>
            <p className={styles.messageDetail} style={darkDetailStyle}>{hostInitError}</p>
          </details>
        </div>
      </div>
    );
  }

  if (!livedocInstanceId) {
    return (
      <div className={styles.container} style={darkStageStyle}>
        <div className={styles.message} role="status">
          <style>{spinnerKeyframes}</style>
          <div className="km-livedoc-spinner" style={loadingDotStyle} aria-hidden />
          <p className={styles.messageTitle} style={darkTitleStyle}>
            {isHost && hostInitInProgress
              ? t('livedoc.creating')
              : isHost
                ? t('livedoc.preparing')
                : t('livedoc.waitingHost')}
          </p>
          <p className={styles.messageDetail} style={darkDetailStyle}>
            {t('livedoc.room', { room: meetingRoomName })}
          </p>
        </div>
      </div>
    );
  }

  if (tokenLoading || settingsLoading) {
    return (
      <div className={styles.container} style={darkStageStyle}>
        <div className={styles.message} role="status">
          <style>{spinnerKeyframes}</style>
          <div className="km-livedoc-spinner" style={loadingDotStyle} aria-hidden />
          <p className={styles.messageTitle} style={darkTitleStyle}>{t('livedoc.fetchingToken')}</p>
        </div>
      </div>
    );
  }

  if (tokenError || !userToken) {
    return (
      <div className={styles.container} style={darkStageStyle}>
        <div className={styles.message} role="alert">
          <p className={styles.messageTitle} style={darkTitleStyle}>{t('livedoc.loadFailed')}</p>
          <p className={styles.messageDetail} style={darkDetailStyle}>
            {tokenError ?? t('livedoc.missingToken')}
          </p>
        </div>
      </div>
    );
  }

  const languageId = locale === 'zh' ? 0 : 1;
  // src 的 languageid / role 都固定在首次加载：后续只走 postMessage，避免 iframe 重载
  if (srcLanguageIdRef.current === null) {
    srcLanguageIdRef.current = languageId;
  }
  const src = buildLiveDocIframeSrc(
    livedocInstanceId,
    userToken,
    srcLanguageIdRef.current,
    runtimeSettings,
    isKloudLogin,
  );
  const baseUrl = resolveLiveDocBaseUrl(runtimeSettings);

  return (
    <div className={styles.container} style={darkStageStyle}>
      <iframe
        ref={iframeRef}
        key={`${livedocInstanceId}-${baseUrl}-${iframeReloadKey}`}
        id="sharedIframePlayer"
        title="LiveDoc"
        data-livedoc-ready={pluginLoaded ? 'true' : undefined}
        src={src}
        className={styles.iframe}
        allow="clipboard-read; clipboard-write;fullscreen *; autoplay *"
        sandbox="allow-scripts allow-forms allow-popups allow-pointer-lock allow-same-origin allow-modals"
      />
      {!pluginLoaded && (
        <div className={styles.loadingOverlay} style={darkStageStyle}>
          <div className={styles.message} role="status">
            <style>{spinnerKeyframes}</style>
            <div className="km-livedoc-spinner" style={loadingDotStyle} aria-hidden />
            <p className={styles.messageTitle} style={darkTitleStyle}>
              {loadSlow ? t('livedoc.stillLoading') : t('livedoc.loading')}
            </p>
            {loadSlow && (
              <>
                <p className={styles.messageDetail} style={darkDetailStyle}>{t('livedoc.stillLoadingDetail')}</p>
                <button
                  type="button"
                  className={styles.retryButton}
                  style={retryButtonStyle}
                  onClick={requestLiveDocIframeReload}
                >
                  {t('livedoc.retry')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
