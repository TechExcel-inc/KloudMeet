'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { handleKloudSessionExpired } from '@/lib/handleKloudSessionExpired';
import { useI18n } from '@/lib/i18n';
import { authHeaders } from '@/lib/kloudSession';
import { createOrUpdateInstantAccount } from '@/lib/livedoc/client';
import { parseKloudMemberIdFromIdentity } from '@/lib/meetingOwner';
import {
  CHAT_ALL_IDENTITY,
  formatChatTime,
  messageSegments,
  type ChatAttachment,
  type ChatMention,
  type ChatMessageKind,
  type ChatQuote,
} from '@/lib/chatProtocol';
import styles from '@/styles/MeetingChatHistory.module.css';

interface MeetingInfo {
  id: number;
  title: string | null;
  roomName: string;
  startedAt: string;
  endedAt: string | null;
}

interface HistoryMessage {
  clientMessageId: string;
  senderIdentity: string;
  senderName: string;
  message: string;
  timestamp: number;
  kind?: ChatMessageKind;
  attachment?: ChatAttachment;
  mentions?: ChatMention[];
  quote?: ChatQuote;
}

interface HistoryResponse {
  meeting: MeetingInfo;
  messages: HistoryMessage[];
  total: number;
  totalPages: number;
}

interface StoredAuthUser {
  id?: string | number;
  username?: string;
  displayName?: string;
  email?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/* Avatar colours from the board, one per sender, the same every time. */
const AVATAR_COLORS = ['#8D8BEF', '#4FB8A3', '#E2A64B', '#E07A95', '#5B9BE6', '#C285D6'];

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/* Follow the theme chosen on the home page (pre-meeting pages share html[data-theme]). */
function useStoredTheme(): void {
  React.useEffect(() => {
    const root = document.documentElement;
    if (root.hasAttribute('data-theme')) return;
    try {
      const stored = window.localStorage.getItem('kloud-theme');
      if (stored === 'dark' || stored === 'light') root.setAttribute('data-theme', stored);
    } catch {
      /* ignore */
    }
  }, []);
}

function getStoredAuthUser(): StoredAuthUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem('kloudUser') ?? sessionStorage.getItem('kloudUser');
    if (!stored) return null;
    const parsed = JSON.parse(stored) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as StoredAuthUser;
  } catch {
    return null;
  }
}

function isOwnHistoryMessage(message: HistoryMessage, currentUser: StoredAuthUser | null): boolean {
  if (!currentUser) return false;
  const userId = currentUser.id == null ? null : String(currentUser.id);
  if (userId) {
    const senderMemberId = parseKloudMemberIdFromIdentity(message.senderIdentity);
    if (senderMemberId !== null && String(senderMemberId) === userId) return true;
    if (message.senderIdentity === `km_${userId}` || message.senderIdentity.startsWith(`km_${userId}_`)) {
      return true;
    }
  }

  const ownNames = [currentUser.username, currentUser.displayName, currentUser.email]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim());
  return ownNames.some((value) => value === message.senderIdentity || value === message.senderName);
}

function resolveLiveDocOpenUrl(attachment: ChatAttachment): string {
  const base = (process.env.NEXT_PUBLIC_LIVEDOC_BASE_URL ?? 'https://kloud.cn').replace(/\/$/, '');
  return `${base}/liveDoc/${attachment.itemId}`;
}

/** MeetingChatHistoryPage — 显示指定会议的完整会后聊天记录。 */
export default function MeetingChatHistoryPage(): React.ReactElement {
  const params = useParams<{ meetingId: string }>();
  const { t, locale } = useI18n();
  const [meeting, setMeeting] = React.useState<MeetingInfo | null>(null);
  const [messages, setMessages] = React.useState<HistoryMessage[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);
  const [currentUser, setCurrentUser] = React.useState<StoredAuthUser | null>(null);
  const [openingItemId, setOpeningItemId] = React.useState<number | null>(null);
  const [flashId, setFlashId] = React.useState<string | null>(null);
  useStoredTheme();
  const flashTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setCurrentUser(getStoredAuthUser());
  }, []);

  React.useEffect(() => {
    const controller = new AbortController();

    const loadHistory = async (): Promise<void> => {
      setLoading(true);
      setError(false);
      try {
        const headers = authHeaders();
        const firstResponse = await fetch(
          `/api/meeting-chat/${encodeURIComponent(params.meetingId)}?page=1&pageSize=500`,
          { headers, cache: 'no-store', signal: controller.signal },
        );
        if (firstResponse.status === 401) {
          handleKloudSessionExpired();
          return;
        }
        if (!firstResponse.ok) {
          setError(true);
          return;
        }

        const firstPage = await firstResponse.json() as HistoryResponse;
        const remainingPages =
          firstPage.totalPages > 1
            ? await Promise.all(
              Array.from({ length: firstPage.totalPages - 1 }, (_, index) =>
                fetch(
                  `/api/meeting-chat/${encodeURIComponent(params.meetingId)}?page=${index + 2}&pageSize=500`,
                  { headers, cache: 'no-store', signal: controller.signal },
                ).then(async (response): Promise<HistoryResponse> => {
                  if (!response.ok) throw new Error('Failed to load chat history page');
                  return response.json() as Promise<HistoryResponse>;
                }),
              ),
            )
            : [];

        setMeeting(firstPage.meeting);
        setMessages([
          ...firstPage.messages,
          ...remainingPages.flatMap((page) => page.messages),
        ]);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        if (loadError instanceof Error && loadError.name === 'AbortError') return;
        setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void loadHistory();
    return () => {
      controller.abort();
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, [params.meetingId]);

  const jumpToQuote = (id: string) => {
    if (!id) return;
    const node = document.getElementById(`chat-history-${id}`);
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlashId(id);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlashId(null), 1400);
  };

  const openLivedocAttachment = React.useCallback(async (attachment: ChatAttachment) => {
    setOpeningItemId(attachment.itemId);
    try {
      // Same PeerTime identity used during in-meeting upload / LessonMember sync.
      const displayName =
        currentUser?.displayName?.trim() ||
        currentUser?.username?.trim() ||
        currentUser?.email?.trim() ||
        'Guest';
      const peerTimeToken = await createOrUpdateInstantAccount(displayName);
      const response = await fetch(
        `/api/livedoc/document-access?itemId=${encodeURIComponent(String(attachment.itemId))}`,
        {
          headers: {
            ...authHeaders(),
            UserToken: peerTimeToken,
          },
          cache: 'no-store',
        },
      );
      if (response.status === 401) {
        handleKloudSessionExpired();
        return;
      }
      if (response.status === 403) {
        window.alert(t('chatHistory.noAccess') || 'No permission to open this document');
        return;
      }
      if (!response.ok) {
        window.alert(t('chatHistory.openFailed') || 'Failed to open document');
        return;
      }
      window.open(resolveLiveDocOpenUrl(attachment), '_blank', 'noopener,noreferrer');
    } catch {
      window.alert(t('chatHistory.openFailed') || 'Failed to open document');
    } finally {
      setOpeningItemId(null);
    }
  }, [currentUser, t]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.backLink}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          {t('common.back')}
        </Link>
        <span className={styles.divider} aria-hidden="true" />
        <span className={styles.headIcon} aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
          </svg>
        </span>
        <div className={styles.heading}>
          <h1>{t('chatHistory.title')}</h1>
          {meeting && (
            <p>
              <span className={styles.meetingName}>{meeting.title || meeting.roomName}</span>
              <span className={styles.messageCount}> · {messages.length} {t('chatHistory.messages')}</span>
            </p>
          )}
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.panel}>
          <div className={styles.content}>
            {loading && <div className={styles.state}>{t('chatHistory.loading')}</div>}
            {!loading && error && (
              <div className={`${styles.state} ${styles.error}`}>{t('chatHistory.loadFailed')}</div>
            )}
            {!loading && !error && messages.length === 0 && (
              <div className={styles.state}>{t('chatHistory.empty')}</div>
            )}
            {!loading && !error && messages.length > 0 && (
              <div className={styles.messageList}>
                {messages.map((message) => {
                  const isOwn = isOwnHistoryMessage(message, currentUser);
                  const isLivedoc =
                    message.kind === 'livedoc' || !!message.attachment;
                  const segments = messageSegments(message.message, message.mentions);
                  return (
                    <article
                      key={message.clientMessageId}
                      id={`chat-history-${message.clientMessageId}`}
                      className={`${styles.messageRow} ${isOwn ? styles.messageRowOwn : ''}${flashId === message.clientMessageId ? ` ${styles.flash}` : ''}`}
                    >
                      <div
                        className={`${styles.avatar} ${isOwn ? styles.avatarOwn : ''}`}
                        style={isOwn ? undefined : ({ '--avatar': avatarColor(message.senderIdentity || message.senderName) } as React.CSSProperties)}
                      >
                        {getInitials(message.senderName)}
                      </div>
                      <div className={`${styles.messageBody} ${isOwn ? styles.messageBodyOwn : ''}`}>
                        <div className={styles.messageMeta}>
                          <strong>{message.senderName}</strong>
                          <time
                            dateTime={new Date(message.timestamp).toISOString()}
                            title={new Date(message.timestamp).toLocaleString()}
                          >
                            {formatChatTime(message.timestamp, Date.now(), locale)}
                          </time>
                        </div>
                        {isLivedoc && message.attachment ? (
                          <button
                            type="button"
                            className={styles.livedocCard}
                            disabled={openingItemId === message.attachment.itemId}
                            onClick={() => {
                              void openLivedocAttachment(message.attachment!);
                            }}
                          >
                            <span className={styles.docIcon} aria-hidden="true">
                              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                                <path d="M14 3v5h5" />
                                <path d="M9 13h6M9 17h4" />
                              </svg>
                            </span>
                            <span className={styles.docText}>
                              <span className={styles.livedocCardTitle}>
                                {message.attachment.fileName || message.message}
                              </span>
                              <span className={styles.livedocCardMeta}>
                                {openingItemId === message.attachment.itemId ? (
                                  <>
                                    <span className={styles.spinner} aria-hidden="true" />
                                    {t('chatHistory.opening') || 'Opening…'}
                                  </>
                                ) : (
                                  <>
                                    {t('chatHistory.openDoc') || 'Open document'}
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <path d="M7 17L17 7M9 7h8v8" />
                                    </svg>
                                  </>
                                )}
                              </span>
                            </span>
                          </button>
                        ) : (
                          <p>
                            {segments.map((segment, index) =>
                              segment.identity ? (
                                <strong
                                  key={`${segment.identity}-${index}`}
                                  className={
                                    segment.identity === CHAT_ALL_IDENTITY ? styles.mentionMe : styles.mention
                                  }
                                >
                                  {segment.text}
                                </strong>
                              ) : (
                                <span key={index}>{segment.text}</span>
                              ),
                            )}
                          </p>
                        )}
                        {message.quote ? (
                          <button
                            type="button"
                            className={styles.quote}
                            onClick={() => jumpToQuote(message.quote?.clientMessageId ?? '')}
                          >
                            <span className={styles.quoteBar} aria-hidden="true" />
                            <span className={styles.quoteText}>
                              <b>{message.quote.senderName}</b>: {message.quote.preview}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
