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
    <main className={styles.page}>
      <section className={styles.panel}>
        <header className={styles.header}>
          <Link href="/" className={styles.backLink}>
            <span aria-hidden>←</span>
            {t('common.back')}
          </Link>
          <div className={styles.heading}>
            <h1>{t('chatHistory.title')}</h1>
            {meeting && (
              <p>
                {meeting.title || meeting.roomName}
                <span> · {messages.length} {t('chatHistory.messages')}</span>
              </p>
            )}
          </div>
        </header>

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
                    <div className={`${styles.avatar} ${isOwn ? styles.avatarOwn : ''}`}>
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
                          <span className={styles.livedocCardTitle}>
                            {message.attachment.fileName || message.message}
                          </span>
                          <span className={styles.livedocCardMeta}>
                            {openingItemId === message.attachment.itemId
                              ? (t('chatHistory.opening') || 'Opening…')
                              : (t('chatHistory.openDoc') || 'Open document')}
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
                          {message.quote.senderName}: {message.quote.preview}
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
  );
}
