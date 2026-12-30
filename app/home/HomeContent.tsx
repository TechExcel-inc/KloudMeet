'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { HelpModal } from '@/lib/HelpModal';
import { useDesktopAppLaunch } from '@/lib/useDesktopAppLaunch';
import { handleKloudSessionExpired } from '@/lib/handleKloudSessionExpired';
import { consumeMeetingClosedNotice } from '@/lib/meetingClosedNotice';
import { safeReplayNext } from '@/lib/recordingReplayPath';
import { joinPathFromInput, roomIdFromJoinInput } from '@/lib/roomUrl';
import { SlowLoadHint } from '@/lib/SlowLoadHint';
import styles from '../../styles/Home.module.css';
import type { AuthUser, PageView } from './types';
import { useToast } from './components/useToast';
import { AnonymousView } from './views/AnonymousView';
import { LoginView } from './views/LoginView';
import { SignupView } from './views/SignupView';
import { DashboardView } from './views/DashboardView';
import { ForgotPasswordView } from './views/ForgotPasswordView';

/** The Kloud sign-in check must not hold the page: on a slow or blocked link the home page shows after this. */
const SSO_CHECK_TIMEOUT_MS = 8000;

export function HomeContent() {
  const { openDesktopEntry, desktopLaunchModal } = useDesktopAppLaunch();
  const [view, setView] = useState<PageView>('anonymous');
  const [signupSource, setSignupSource] = useState<PageView>('login');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  // 旧的会议列表链接是 /?code=房间号。手机点开应直接进房间，不必先等首页登录检查。
  useEffect(() => {
    const code = searchParams.get('code');
    if (!code || !roomIdFromJoinInput(code)) return;
    router.replace(joinPathFromInput(code));
  }, [searchParams, router]);

  useEffect(() => {
    const notice = consumeMeetingClosedNotice();
    if (notice) toast.show(notice);
  }, [toast]);

  // Handle SSO token via URL
  useEffect(() => {
    const ssoToken = searchParams.get('sso_token');
    const errorMsg = searchParams.get('error');
    const linked = searchParams.get('linked');

    if (errorMsg) {
      toast.show(errorMsg);
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (linked === 'google' || linked === 'kloud') {
      // Back from "Connect" in My Profile.
      toast.show(linked === 'google' ? 'Google account connected' : 'Kloud account connected');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (ssoToken) {
      const via = searchParams.get('via') === 'kloud' ? 'Kloud' : 'Google';
      fetch('/api/auth/profile', {
        headers: { Authorization: `Bearer ${ssoToken}` }
      })
      .then(async (res) => {
        if (res.status === 401) {
          handleKloudSessionExpired();
          return null;
        }
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          return { __ssoError: (err as { error?: string }).error || 'Failed to get profile' };
        }
        return res.json();
      })
      .then(data => {
        if (data === null) return;
        if (data && typeof data === 'object' && '__ssoError' in data) {
          toast.show((data as { __ssoError: string }).__ssoError);
          return;
        }
        if (!data.error) {
          const u: AuthUser = {
            id: data.id,
            username: data.username,
            displayName: data.fullName || data.username,
            email: data.email,
            avatarUrl: data.avatarUrl,
            token: ssoToken,
          };
          localStorage.setItem('kloudUser', JSON.stringify(u));
          handleAuthSuccess(u);
          toast.show(`Signed in with ${via}`);
        } else {
          toast.show(data.error || 'Failed to get profile');
        }
      })
      .catch(err => {
        console.error('SSO profile error', err);
        toast.show(`Network error logging in with ${via}`);
      })
      .finally(() => {
        setAuthInitialized(true);
        window.history.replaceState({}, document.title, window.location.pathname);
      });
    }
  }, [searchParams]);

  // Restore session from localStorage — validate token with /api/auth/profile
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = localStorage.getItem('kloudUser');
        if (!stored) return;
        const parsed = JSON.parse(stored) as AuthUser;
        if (!cancelled) {
          setUser(parsed);
          setView('dashboard');
          setAuthInitialized(true);
        }
        if (!parsed?.token) {
          return;
        }
        const res = await fetch('/api/auth/profile', {
          headers: { Authorization: `Bearer ${parsed.token}` },
        });
        if (cancelled) return;
        if (res.status === 401) {
          handleKloudSessionExpired();
          return;
        }
        if (!res.ok) {
          setUser(parsed);
          setView('dashboard');
          return;
        }
        const data = await res.json().catch(() => null);
        if (!data || typeof data !== 'object' || !data.id) {
          setUser(parsed);
          setView('dashboard');
          return;
        }
        const u: AuthUser = {
          id: data.id,
          username: data.username,
          displayName: data.fullName || data.username,
          email: data.email,
          avatarUrl: data.avatarUrl,
          token: parsed.token,
        };
        localStorage.setItem('kloudUser', JSON.stringify(u));
        setUser(u);
        setView('dashboard');
      } catch {
        if (!cancelled) {
          try {
            const stored = localStorage.getItem('kloudUser');
            if (stored) {
              setUser(JSON.parse(stored) as AuthUser);
              setView('dashboard');
            }
          } catch {
            /* ignore */
          } finally {
            setAuthInitialized(true);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ═══ SSO: Auto-login via shared cross-subdomain cookie (set by kloud.cn) ═══
  // Only fires if there's no existing localStorage session.
  useEffect(() => {
    let cancelled = false;
    // Skip if we already have a local session — the restore effect above handles it.
    if (localStorage.getItem('kloudUser')) return;
    if (searchParams.get('sso_token')) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), SSO_CHECK_TIMEOUT_MS);
    (async () => {
      try {
        const res = await fetch('/api/auth/sso', { signal: controller.signal });
        if (cancelled || !res.ok) return;

        const data = await res.json();
        if (!data || !data.token || !data.user) return;

        const u: AuthUser = {
          id: data.user.id,
          username: data.user.username,
          displayName: data.user.fullName || data.user.username,
          email: data.user.email,
          avatarUrl: data.user.avatarUrl,
          token: data.token,
        };
        localStorage.setItem('kloudUser', JSON.stringify(u));
        if (!cancelled) {
          setUser(u);
          setView('dashboard');
        }
      } catch {
        /* No SSO cookie available, or the check timed out — fall through to anonymous view */
      } finally {
        window.clearTimeout(timeout);
        if (!cancelled) setAuthInitialized(true);
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [searchParams]);

  useEffect(() => {
    if (!authInitialized || user) return;
    // "Create an account" from a meeting's sign-in card: sign up, then back to the meeting.
    if (safeReplayNext(searchParams.get('next')) && searchParams.get('signup') !== '1') {
      setView('login');
      return;
    }
    // Deep links from the marketing site (kloudmeet.com): ?signup=1 / ?signin=1
    if (searchParams.get('signup') === '1') {
      setSignupSource('anonymous');
      setView('signup');
    } else if (searchParams.get('signin') === '1') {
      setView('login');
    }
  }, [authInitialized, user, searchParams]);

  useEffect(() => {
    if (!authInitialized || !user) return;
    const next = safeReplayNext(searchParams.get('next'));
    if (next) router.replace(next);
  }, [authInitialized, user, searchParams, router]);

  const handleAuthSuccess = (u: AuthUser) => {
    setUser(u);
    const next = safeReplayNext(searchParams.get('next'));
    if (next) {
      router.replace(next);
      return;
    }
    setView('dashboard');
  };

  const handleSignOut = () => {
    localStorage.removeItem('kloudUser');
    setUser(null);
    setView('anonymous');
  };

  return (
    <>
      {toast.el}
      <div className={styles.bgGlow} />
      {!authInitialized && (
        <div className={styles.authInitializing} aria-label="Loading">
          <div className={styles.meetingLoadingSpinner} />
          <SlowLoadHint />
        </div>
      )}
      {authInitialized && view === 'anonymous' && (
        <AnonymousView onSignIn={() => setView('login')} onSignUp={() => { setSignupSource('anonymous'); setView('signup'); }} onOpenHelp={() => setShowHelp(true)} toast={toast} />
      )}
      {authInitialized && view === 'login' && (
        <LoginView
          onBack={() => setView('anonymous')}
          onLoginSuccess={handleAuthSuccess}
          onSignUp={() => { setSignupSource('login'); setView('signup'); }}
          onForgotPassword={() => setView('forgot-password')}
          onOpenHelp={() => setShowHelp(true)}
          toast={toast}
        />
      )}
      {authInitialized && view === 'forgot-password' && (
        <ForgotPasswordView
          onBack={() => setView('login')}
          onOpenHelp={() => setShowHelp(true)}
          toast={toast}
        />
      )}
      {authInitialized && view === 'signup' && (
        <SignupView
          onBack={() => setView(signupSource)}
          onSignupSuccess={handleAuthSuccess}
          onOpenHelp={() => setShowHelp(true)}
          toast={toast}
        />
      )}
      {authInitialized && view === 'dashboard' && user && (
        <DashboardView
          user={user}
          onSignOut={handleSignOut}
          onUpdateUser={setUser}
          onOpenHelp={() => setShowHelp(true)}
          onOpenDesktopApp={() => openDesktopEntry('outsideMeeting')}
          toast={toast}
        />
      )}

      {desktopLaunchModal}
      <HelpModal isOpen={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}
