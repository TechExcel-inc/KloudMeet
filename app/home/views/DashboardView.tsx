'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { generateRoomId } from '@/lib/client-utils';
import { ScheduleMeetingModal } from '@/lib/ScheduleMeetingModal';
import { SystemSettingsModal, type AccountSettingsTab } from '@/lib/SystemSettingsModal';
import { REOPEN_ACCOUNT_SETTINGS_KEY } from '@/lib/settings/KloudIntegrationPanel';
import { PortraitLibrary } from '@/lib/PortraitLibrary';
import { MyProfileModal } from '@/lib/MyProfileModal';
import { useI18n } from '@/lib/i18n';
import { HelpModal } from '@/lib/HelpModal';
import { useDesktopAppLaunch } from '@/lib/useDesktopAppLaunch';
import { handleKloudSessionExpired } from '@/lib/handleKloudSessionExpired';
import { authFetch, authHeaders, getKloudSessionBearer } from '@/lib/kloudSession';
import { recordingReplayPath } from '@/lib/recordingReplayPath';
import { recordingListKey } from '@/lib/recordingShortKey';
import { joinPathFromInput, roomIdFromJoinInput, roomPath } from '@/lib/roomUrl';
import { recordingClock, recordingModeOf } from '@/lib/recordingControls';
import { joinLevelOf } from '@/lib/meetingAccess';
import {
  inviteCalendarLines,
  isCalendarEligible,
  toCalendarMeetingFromClient,
} from '@/lib/calendar/menu';
import { ActiveMeetingConflictModal } from '@/lib/ActiveMeetingConflictModal';
import {
  checkMeetingStartGuard,
  endMeetingByHost,
  markActiveRoomForDirectJoin,
  type ActiveMeetingInfo,
  type MeetingStartIntent,
} from '@/lib/meetingStartGuard';
import { CalendarDays, CalendarPlus, ChevronDown, Globe, Hash, Keyboard, Link2, Lock, MessageSquare, Pencil, Shield, Trash2, User, UserPlus, Video, X } from 'lucide-react';
import { PersonalRoomIdDialog } from '@/lib/PersonalRoomIdDialog';
import {
  isPersonalIdPromptVisible,
  parsePersonalIdPromptState,
  personalIdPromptKey,
  snoozePersonalIdPrompt,
} from '@/lib/personalRoomId';
import { MeetingRoomPicker, type HostRoom } from '../components/MeetingRoomPicker';
import styles from '../../../styles/Home.module.css';
import type { AuthUser, SignupStep } from '../types';
import { KloudLogo } from '../components/KloudLogo';
import { TopToolbar } from '../components/TopToolbar';
import ParticipantNetwork from '@/lib/ParticipantNetwork';
import { useTx } from '../components/ui';
import { MeetingDatePicker, fromYmd, toYmd, type Ymd } from '../components/MeetingDatePicker';
import type { ToastAction } from '../components/useToast';

/** Put the row menu on the viewport. Open upward when the list below would cover it. */
function placeRowMenu(anchor: HTMLElement, menu: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  const gap = 4;
  const margin = 8;
  menu.style.maxHeight = '';
  const height = menu.scrollHeight;
  const width = menu.offsetWidth;
  const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  const openUp = spaceBelow < height && spaceAbove > spaceBelow;
  const room = Math.max(0, openUp ? spaceAbove : spaceBelow);
  const cap = Math.min(height, room > 0 ? room : height, window.innerHeight - margin * 2);
  menu.style.maxHeight = `${cap}px`;
  const used = Math.min(height, cap);
  const top = openUp ? Math.max(margin, rect.top - gap - used) : rect.bottom + gap;
  const left = Math.min(Math.max(margin, rect.right - width), window.innerWidth - width - margin);
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

/** How many recent meetings the home page looks at for "Up next" and "Recent replays". */

type MeetingListScope = 'all' | 'hosted';

type ListRecording = {
  title?: string;
  timerStartMs?: number; pausedAtMs?: number;
  id: number; shareKey?: string; storageProvider: string; mode: string; status: string;
  durationSeconds: number | null; mediaStartedAt?: string; createdAt: string;
};

const LIST_PLACE = 'skymeet-meeting-list-place';

type ListPlace = {
  scroll: number;
  page: number;
  pageSize: number;
  scope: MeetingListScope;
  viewer?: string;
  hosts?: number[];
  jump: Ymd | null;
  selected: number | null;
};

function readListPlace(): ListPlace | null {
  try {
    const raw = sessionStorage.getItem(LIST_PLACE);
    if (!raw) return null;
    const place = JSON.parse(raw) as Partial<ListPlace>;
    if (typeof place.scroll !== 'number' || !Number.isFinite(place.scroll)) return null;
    if (typeof place.page !== 'number' || place.page < 1) return null;
    if (place.scope !== 'all' && place.scope !== 'hosted') return null;
    const jump = typeof place.jump === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(place.jump) ? place.jump : null;
    return {
      scroll: Math.max(0, place.scroll),
      page: place.page,
      pageSize: typeof place.pageSize === 'number' && place.pageSize > 0 ? place.pageSize : 15,
      scope: place.scope, viewer: place.viewer, hosts: place.hosts,
      jump,
      selected: typeof place.selected === 'number' ? place.selected : null,
    };
  } catch {
    return null;
  }
}

/** Go to date: the list starts at the picked day — everything dated before the next day's midnight. */
function jumpBefore(day: Ymd | null): string | null {
  if (!day) return null;
  const next = fromYmd(day);
  next.setDate(next.getDate() + 1);
  return next.toISOString();
}

/** When this meeting happened. A reused personal room is dated by its latest recording, not the day the row was created. */
function meetingWhen(m: {
  scheduledFor?: string | null;
  createdAt?: string | null;
  actualStartedAt?: string | null;
  endedAt?: string | null;
  recordings?: Array<{ createdAt?: string | null }>;
}): number {
  if (m.scheduledFor) {
    const scheduled = new Date(m.scheduledFor).getTime();
    if (!Number.isNaN(scheduled)) return scheduled;
  }
  let latest = 0;
  const stamps = [m.createdAt, m.actualStartedAt, m.endedAt, ...(m.recordings ?? []).map((r) => r.createdAt)];
  for (const stamp of stamps) {
    if (!stamp) continue;
    const time = new Date(stamp).getTime();
    if (!Number.isNaN(time) && time > latest) latest = time;
  }
  return latest;
}

function meetingsQuery(page: number, size: number, search: string, scope: MeetingListScope, hosts: string, jumpDay: Ymd | null = null): string {
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(size),
  });
  const term = search.trim();
  if (term) qs.set('search', term);
  if (scope === 'hosted') qs.set(hosts ? 'hosts' : 'scope', hosts || 'hosted');
  const before = jumpBefore(jumpDay);
  if (before) qs.set('before', before);
  return qs.toString();
}

/** The pager shows this many page numbers at a time; « » jump a whole group. */
const PAGE_GROUP_SIZE = 5;

export function DashboardView({
  user,
  onSignOut,
  onUpdateUser,
  onOpenHelp,
  onOpenDesktopApp,
  toast,
}: {
  user: AuthUser;
  onSignOut: () => void;
  onUpdateUser: (u: AuthUser) => void;
  onOpenHelp: () => void;
  onOpenDesktopApp: () => void;
  toast: { show: (t: string, action?: ToastAction) => void };
}) {
  const { t, locale } = useI18n();
  const tx = useTx();
  const router = useRouter();
  const [joinCode, setJoinCode] = useState('');
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<AccountSettingsTab | undefined>(undefined);

  // Back from connecting Kloud in Account Settings → Kloud Integration: open it again on that tab.
  useEffect(() => {
    let reopen: string | null = null;
    try {
      reopen = sessionStorage.getItem(REOPEN_ACCOUNT_SETTINGS_KEY);
      if (reopen) sessionStorage.removeItem(REOPEN_ACCOUNT_SETTINGS_KEY);
    } catch {
      // Storage blocked: nothing to reopen.
    }
    if (reopen === 'kloud') {
      setSettingsTab('kloud');
      setShowSettingsModal(true);
    }
  }, []);
  const [showPortraits, setShowPortraits] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<any>(null);
  const [personalRoomId, setPersonalRoomId] = useState<string | null>(null);
  // Members without a personal meeting ID get a prompt to set one (until "Not now")
  const [personalRoomChecked, setPersonalRoomChecked] = useState(false);
  const [showPersonalIdDialog, setShowPersonalIdDialog] = useState(false);
  const [personalIdPromptOpen, setPersonalIdPromptOpen] = useState(() => {
    try {
      return isPersonalIdPromptVisible(
        parsePersonalIdPromptState(localStorage.getItem(personalIdPromptKey(user.id))),
        Date.now(),
      );
    } catch {
      return true;
    }
  });
  
  const [isJoining, setIsJoining] = useState(false);
  const [isCreatingMeeting, setIsCreatingMeeting] = useState(false);
  const creatingMeetingRef = useRef(false);
  const [scheduledModalData, setScheduledModalData] = useState<any>(null);
  const [countdown, setCountdown] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);

  const [dbMeetings, setDbMeetings] = useState<any[]>([]);
  const [totalMeetings, setTotalMeetings] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [loadingMeetings, setLoadingMeetings] = useState(false);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const [earlyStartMeeting, setEarlyStartMeeting] = useState<any>(null);
  const [deletingMeeting, setDeletingMeeting] = useState<any>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  // meetingView removed — all meetings shown together
  const [searchQuery, setSearchQuery] = useState('');
  const [meetingScope, setMeetingScope] = useState<MeetingListScope>('hosted');
  const [roomIds, setRoomIds] = useState<number[]>([]);
  const [teamRooms, setTeamRooms] = useState<HostRoom[]>([]);
  const [roomsFailed, setRoomsFailed] = useState(false);
  const self = Number(user.id);
  const rooms = [
    { id: self, name: user.displayName || user.username, roomId: personalRoomId },
    ...teamRooms.filter(r => r.id !== self),
  ];
  const selectedRooms = roomIds.flatMap(id => rooms.filter(r => r.id === id));
  const hosts = roomIds.join(',');
  const loadRooms = useCallback(async () => {
    try {
      const response = await fetch('/api/account/meetings/rooms', {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      if (!response.ok) throw new Error();
      const data: { rooms: HostRoom[] } = await response.json();
      setTeamRooms(data.rooms);
      setRoomIds(prev => prev.filter(id => data.rooms.some(room => room.id === id)));
      setRoomsFailed(false);
    } catch { setRoomsFailed(true); }
  }, [user.token]);
  useEffect(() => { void loadRooms(); }, [loadRooms]);
  const [inviteMenuRoomName, setInviteMenuRoomName] = useState<string | null>(null);
  // Row selection for click and keyboard (↑ ↓ Home End move, Enter runs the row's main action)
  const [selectedMeetingId, setSelectedMeetingId] = useState<number | null>(null);
  const meetingCardRefs = useRef(new Map<number, HTMLElement>());
  // Go to date: the list starts at this day (and runs back from it); null = the whole list
  const [jumpDate, setJumpDate] = useState<Ymd | null>(null);
  const [datePicker, setDatePicker] = useState<{ anchor: HTMLElement; day: Ymd } | null>(null);
  // The list scrolls inside its card; a new page, size, scope or date starts at the top
  const [segmentExpansion, setSegmentExpansion] = useState<Partial<Record<number, boolean>>>({});
  const meetingListScrollRef = useRef<HTMLDivElement>(null);
  const savedList = useRef<ListPlace | null>(null);
  useLayoutEffect(() => {
    const place = readListPlace();
    if (!place) return;
    if (place.viewer && place.viewer !== String(user.id)) return;
    if (Array.isArray(place.hosts) && place.hosts.every(Number.isInteger)) setRoomIds(place.hosts);
    savedList.current = place;
    setPage(place.page);
    setPageSize(place.pageSize);
    setMeetingScope(place.scope);
    setJumpDate(place.jump);
    setSelectedMeetingId(place.selected);
    if (place.selected != null) setSegmentExpansion({ [place.selected]: true });
  }, []);
  useEffect(() => {
    if (savedList.current) return;
    meetingListScrollRef.current?.scrollTo({ top: 0 });
  }, [page, pageSize, meetingScope, jumpDate]);
  const listFetched = useRef(false);
  useLayoutEffect(() => {
    const place = savedList.current;
    if (!place || !listFetched.current || loadingMeetings || page !== place.page) return;
    const id = place.selected;
    const card = id != null ? meetingCardRefs.current.get(id) : undefined;
    if (!card) return;
    if (selectedMeetingId !== id) setSelectedMeetingId(id);
    card.scrollIntoView({ block: 'center', inline: 'nearest' });
    savedList.current = null;
    try { sessionStorage.removeItem(LIST_PLACE); } catch { /* ignore */ }
  }, [loadingMeetings, dbMeetings, page, selectedMeetingId]);
  const [meetingConflict, setMeetingConflict] = useState<{
    activeMeeting: ActiveMeetingInfo;
    pendingIntent: MeetingStartIntent;
  } | null>(null);
  const [endingActiveMeeting, setEndingActiveMeeting] = useState(false);
  const userToken = user.token;
  const userId = user.id;


  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const menuAnchorRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!inviteMenuRoomName) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-invite-menu-anchor="true"], [data-invite-menu="true"]')) {
        setInviteMenuRoomName(null);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [inviteMenuRoomName]);

  useLayoutEffect(() => {
    if (!inviteMenuRoomName) return;
    const anchor = menuAnchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const place = () => {
      if (!anchor.isConnected) return;
      placeRowMenu(anchor, menu);
    };
    place();
    const scroller = meetingListScrollRef.current;
    const onScroll = () => {
      if (!anchor.isConnected) return;
      if (scroller) {
        const row = anchor.getBoundingClientRect();
        const box = scroller.getBoundingClientRect();
        if (row.bottom <= box.top + 4 || row.top >= box.bottom - 4) {
          setInviteMenuRoomName(null);
          return;
        }
      }
      place();
    };
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', place);
    return () => {
      scroller?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', place);
    };
  }, [inviteMenuRoomName]);

  // Fetch personal room ID from profile
  useEffect(() => {
    if (!userToken) return;
    fetch('/api/account/profile', {
      headers: { Authorization: `Bearer ${userToken}` }
    })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!data) return;
        if (data.personalRoomId) setPersonalRoomId(data.personalRoomId);
        setPersonalRoomChecked(true);
      })
      .catch(() => {});
  }, [userToken]);

  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const pageRef = useRef(page);
  pageRef.current = page;
  const pageSizeRef = useRef(pageSize);
  pageSizeRef.current = pageSize;
  const meetingScopeRef = useRef(meetingScope);
  meetingScopeRef.current = meetingScope;
  const jumpDateRef = useRef(jumpDate);
  jumpDateRef.current = jumpDate;
  const liveIdsRef = useRef('');
  liveIdsRef.current = dbMeetings
    .map((m) => Number(m.id))
    .filter((id) => Number.isInteger(id) && id > 0)
    .join(',');
  const meetingsFetchGenRef = useRef(0);
  const loadedPageRef = useRef({ page, pageSize });
  const reportPageError = useRef(() => toast.show(t('dash.networkError')));
  reportPageError.current = () => toast.show(t('dash.networkError'));
  const prevScopeRef = useRef(meetingScope);
  const prevJumpDateRef = useRef(jumpDate);

  const fetchMeetings = useCallback((searchTerm?: string, pageOverride?: number) => {
    const term = searchTerm ?? searchQueryRef.current;
    if (!userToken && !userId) {
      listFetched.current = true;
      return;
    }
    const currentPage = pageOverride ?? pageRef.current;
    const gen = ++meetingsFetchGenRef.current;
    setLoadingMeetings(true);
    const size = pageSizeRef.current;
    const qs = meetingsQuery(currentPage, size, term, meetingScopeRef.current, hosts, jumpDateRef.current);
    fetch(`/api/account/meetings?${qs}`, {
      headers: { Authorization: `Bearer ${userToken}` }
    })
      .then(res => {
        if (!res.ok) throw new Error('Failed to load meetings');
        return res.json();
      })
      .then(data => {
        if (gen !== meetingsFetchGenRef.current) return;
        if (!Array.isArray(data?.meetings) || (data.page != null && data.page !== currentPage)) {
          throw new Error('Invalid meeting page');
        }
        const sorted = data.meetings.sort((a: any, b: any) => meetingWhen(b) - meetingWhen(a));
        loadedPageRef.current = { page: currentPage, pageSize: size };
        setDbMeetings(sorted);
        setTotalMeetings(data.total || 0);
      })
      .catch(() => {
        if (gen !== meetingsFetchGenRef.current) return;
        // Keep the pager aligned with the rows still on screen if navigation fails.
        setPage(loadedPageRef.current.page);
        setPageSize(loadedPageRef.current.pageSize);
        reportPageError.current();
      })
      .finally(() => {
        if (gen !== meetingsFetchGenRef.current) return;
        listFetched.current = true;
        setLoadingMeetings(false);
      });
  }, [userId, userToken, hosts]);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings, page, pageSize]);

  const prevSearchQueryRef = useRef(searchQuery);
  useEffect(() => {
    if (prevSearchQueryRef.current === searchQuery) return;
    prevSearchQueryRef.current = searchQuery;
    const timer = setTimeout(() => {
      if (pageRef.current !== 1) {
        setPage(1);
      } else {
        fetchMeetings(searchQuery, 1);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchMeetings]);

  useEffect(() => {
    if (savedList.current) {
      prevScopeRef.current = meetingScope;
      return;
    }
    if (prevScopeRef.current === meetingScope) return;
    prevScopeRef.current = meetingScope;
    if (pageRef.current !== 1) {
      setPage(1);
      return;
    }
    fetchMeetings(searchQueryRef.current, 1);
  }, [meetingScope, fetchMeetings]);

  useEffect(() => {
    if (savedList.current) {
      prevJumpDateRef.current = jumpDate;
      return;
    }
    if (prevJumpDateRef.current === jumpDate) return;
    prevJumpDateRef.current = jumpDate;
    if (pageRef.current !== 1) {
      setPage(1);
      return;
    }
    fetchMeetings(searchQueryRef.current, 1);
  }, [jumpDate, fetchMeetings]);

  // The picker's dots: which days of a month have meetings (same scope and search as the list)
  const loadMeetingDays = useCallback(
    (first: Date, next: Date) => {
      const qs = new URLSearchParams({ from: first.toISOString(), to: next.toISOString() });
      const term = searchQueryRef.current.trim();
      if (term) qs.set('search', term);
      if (meetingScopeRef.current === 'hosted') qs.set(hosts ? 'hosts' : 'scope', hosts || 'hosted');
      return fetch(`/api/account/meetings/days?${qs}`, {
        headers: { Authorization: `Bearer ${userToken}` },
      })
        .then((res) => (res.ok ? res.json() : { dates: [] }))
        .then((d: { dates?: string[] }) => new Set((d.dates || []).map((iso) => toYmd(new Date(iso)))));
    },
    [userToken, hosts],
  );


  // Polling fallback to check processing recordings
  useEffect(() => {
    if (!userToken) return;
    
    // Check if any meetings in the current list have a PROCESSING/UPLOADING recording
    const hasProcessing = dbMeetings.some(m => 
      m.recordings?.some((r: any) => ['PROCESSING', 'UPLOADING'].includes(r.status))
    );

    if (!hasProcessing) return;

    const gen = meetingsFetchGenRef.current;
    let busy = false;
    let disposed = false;
    const intervalId = setInterval(() => {
      if (busy || disposed) return;
      busy = true;
      fetch('/api/account/recordings/sync', {
        headers: { Authorization: `Bearer ${userToken}` }
      })
      .then(res => {
        // The webhook can finish before sync, in which case updatedCount is zero.
        if (!disposed && gen === meetingsFetchGenRef.current && res.ok) {
          // Re-fetch meetings silently without setting loading state
            const qs = meetingsQuery(page, pageSize, searchQueryRef.current, meetingScopeRef.current, hosts, jumpDateRef.current);
            return fetch(`/api/account/meetings?${qs}`, {
              headers: { Authorization: `Bearer ${userToken}` }
            })
              .then(res => res.ok ? res.json() : null)
              .then(d => {
                if (!disposed && gen === meetingsFetchGenRef.current && Array.isArray(d?.meetings)) {
                  const sorted = d.meetings.sort((a: any, b: any) => meetingWhen(b) - meetingWhen(a));
                  setDbMeetings(sorted);
                  setTotalMeetings(d.total || 0);
                }
              });
        }
      })
      .catch(console.error)
      .finally(() => { busy = false; });
    }, 5000);

    return () => { disposed = true; clearInterval(intervalId); };
  }, [userToken, dbMeetings, page, pageSize, hosts]);

  // 有 Live 会议时每 30s 静默拉状态，只合并有变化的条目
  const hasLiveMeeting = dbMeetings.some((m) => m.isActive);
  useEffect(() => {
    if (!userToken || !hasLiveMeeting) return;

    const mergeLiveStatus = (prev: any[], freshList: any[]) => {
      const byId = new Map(freshList.map((m) => [m.id, m]));
      let anyChanged = false;
      const next = prev.map((old) => {
        const fresh = byId.get(old.id);
        if (!fresh) return old;
        // Older status-only endpoints omit this field. An explicit empty list still clears it.
        const recordings = fresh.recordings ?? old.recordings;
        const same =
          JSON.stringify(old.recordings) === JSON.stringify(recordings) &&
          old.status === fresh.status &&
          old.isActive === fresh.isActive &&
          old.isIdle === fresh.isIdle &&
          String(old.endedAt ?? '') === String(fresh.endedAt ?? '') &&
          String(old.actualStartedAt ?? '') === String(fresh.actualStartedAt ?? '') &&
          String(old.rejoinableUntil ?? '') === String(fresh.rejoinableUntil ?? '') &&
          old.roomName === fresh.roomName &&
          old.actualDurationMinutes === fresh.actualDurationMinutes &&
          old.endedReason === fresh.endedReason;
        if (same) return old;
        anyChanged = true;
        return {
          ...old,
          status: fresh.status,
          recordings,
          isActive: fresh.isActive,
          isIdle: fresh.isIdle,
          endedAt: fresh.endedAt,
          endedReason: fresh.endedReason,
          actualStartedAt: fresh.actualStartedAt,
          actualDurationMinutes: fresh.actualDurationMinutes,
          roomName: fresh.roomName,
          rejoinableUntil: fresh.rejoinableUntil,
        };
      });
      return anyChanged ? next : prev;
    };

    const intervalId = setInterval(() => {
      const ids = liveIdsRef.current;
      if (!ids) return;
      const gen = meetingsFetchGenRef.current;
      fetch(`/api/account/meetings?ids=${ids}${meetingScope === 'hosted' && hosts ? '&hosts=' + hosts : ''}`, {
        headers: { Authorization: `Bearer ${userToken}` },
      })
        .then((res) => res.json())
        .then((d) => {
          if (gen !== meetingsFetchGenRef.current || !d.meetings) return;
          setDbMeetings((prev) => mergeLiveStatus(prev, d.meetings));
        })
        .catch(console.error);
    }, 30000);

    return () => clearInterval(intervalId);
  }, [userToken, hasLiveMeeting, hosts, meetingScope]);

  useEffect(() => {
    if (!scheduledModalData?.scheduledFor) return;
    const tick = () => {
      const target = new Date(scheduledModalData.scheduledFor).getTime();
      const diffMs = target - Date.now();
      if (diffMs <= 0) {
        setCountdown("00:00");
        toast.show(t('dash.meetingStarting'));
        router.push(`/rooms/${scheduledModalData.roomName}`);
        setScheduledModalData(null);
        return;
      }
      if (diffMs > 3600000) {
        setCountdown("MORE_THAN_HOUR");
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
  }, [scheduledModalData, router, userId, toast, t]);

  const handleDeleteMeeting = async (roomName: string) => {
    setDeleteLoading(true);
    try {
      const res = await fetch(`/api/meetings/${roomName}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${user.token}` },
      });
      if (res.ok) {
        setDbMeetings(prev => prev.filter(m => m.roomName !== roomName));
        toast.show(t('dash.meetingDeleted'));
      } else {
        toast.show(t('dash.deleteFailure'));
      }
    } catch {
      toast.show(t('dash.networkError'));
    } finally {
      setDeleteLoading(false);
      setDeletingMeeting(null);
    }
  };

  const formatInviteWhen = (meeting: any): string => {
    if (!meeting?.scheduledFor) return 'To be announced';
    try {
      return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: meeting.timezone || undefined,
      }).format(new Date(meeting.scheduledFor));
    } catch {
      return new Date(meeting.scheduledFor).toLocaleString();
    }
  };

  const personalRoomLink = (id: string) => `${window.location.origin}/rooms/${encodeURIComponent(id)}`;

  const copyPersonalRoomLink = (id: string) => {
    navigator.clipboard?.writeText(personalRoomLink(id));
    toast.show(t('schedule.linkCopied'));
  };

  const snoozePersonalIdPromptNow = () => {
    setPersonalIdPromptOpen(false);
    try {
      const key = personalIdPromptKey(user.id);
      const next = snoozePersonalIdPrompt(parsePersonalIdPromptState(localStorage.getItem(key)), Date.now());
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private mode: hidden for this visit only */
    }
  };

  const handlePersonalIdSaved = (id: string) => {
    setShowPersonalIdDialog(false);
    setPersonalRoomId(id);
    toast.show(tx('personalId.savedToast', 'Your meeting ID is {id}', { id }), {
      label: tx('personalId.copyLink', 'Copy link'),
      onClick: () => copyPersonalRoomLink(id),
    });
  };

  const copyMeetingLink = (meeting: any, finishedPath?: string) => {
    const link = new URL(finishedPath ?? roomPath(meeting.roomName), window.location.origin).href;
    navigator.clipboard?.writeText(link);
    toast.show(t('schedule.linkCopied'));
    setInviteMenuRoomName(null);
  };

  const copyMeetingInvite = (meeting: any) => {
    const link = `${window.location.origin}${roomPath(meeting.roomName)}`;
    const hostName =
      meeting?.createdByMember?.fullName ||
      meeting?.createdByMember?.username ||
      user?.displayName ||
      user?.username ||
      'Host';
    const description = typeof meeting?.description === 'string' ? meeting.description.trim() : '';
    const inviteText = [
      `You are invited to a Kloud Meeting`,
      '',
      `${meeting.title || meeting.roomName || 'Untitled Meeting'}`,
      `Host: ${hostName}`,
      `When: ${formatInviteWhen(meeting)}`,
      meeting?.timezone ? `Time Zone: ${meeting.timezone}` : '',
      meeting?.durationMinutes ? `Duration: ${meeting.durationMinutes} minutes` : '',
      description ? `Description: ${description}` : '',
      `Meeting ID: ${meeting.roomName}`,
      `Join meeting: ${link}`,
      ...(isCalendarEligible(meeting)
        ? inviteCalendarLines(
            toCalendarMeetingFromClient(meeting, { hostName }),
            window.location.origin,
            t,
          )
        : []),
      '',
      'Please join a few minutes early to test your audio and video setup.',
    ]
      .filter(Boolean)
      .join('\n');
    navigator.clipboard?.writeText(inviteText);
    toast.show(t('schedule.inviteCopied'));
    setInviteMenuRoomName(null);
  };

  const copyFinishedInvite = (title: string, path: string) => {
    const link = new URL(path, window.location.origin).href;
    navigator.clipboard?.writeText(t('dash.finishedInviteText', { title, link }));
    toast.show(t('schedule.inviteCopied'));
    setInviteMenuRoomName(null);
  };

  const executeMeetingIntent = useCallback(
    async (intent: MeetingStartIntent) => {
      if (intent.type === 'personalRoom') {
        router.push(`/rooms/${intent.roomName}`);
        return;
      }
      if (intent.type === 'startScheduled') {
        router.push(`/rooms/${intent.roomName}`);
        return;
      }

      if (creatingMeetingRef.current || isCreatingMeeting) return;
      creatingMeetingRef.current = true;
      setIsCreatingMeeting(true);

      const roomId = generateRoomId();
      try {
        if (userToken) {
          const res = await authFetch('/api/meetings', {
            method: 'POST',
            headers: authHeaders({
              'Content-Type': 'application/json',
              Authorization: `Bearer ${userToken}`,
            }),
            body: JSON.stringify({ roomName: roomId }),
          });
          if (!res.ok) {
            toast.show(t('dash.networkError'));
            creatingMeetingRef.current = false;
            setIsCreatingMeeting(false);
            return;
          }
        }
        router.push(`/rooms/${roomId}`);
      } catch (e) {
        console.error('Failed to register meeting:', e);
        toast.show(t('dash.networkError'));
        creatingMeetingRef.current = false;
        setIsCreatingMeeting(false);
      }
    },
    [isCreatingMeeting, router, t, toast, userToken],
  );

  const runMeetingStartGuard = useCallback(
    async (intent: MeetingStartIntent): Promise<boolean> => {
      const token = userToken ?? getKloudSessionBearer();
      if (!token) {
        await executeMeetingIntent(intent);
        return true;
      }
      try {
        const result = await checkMeetingStartGuard(token, intent);
        if (result.action === 'redirect') {
          if (result.meetingId) {
            try {
              localStorage.setItem('activeMeetingId', String(result.meetingId));
            } catch {
              /* ignore */
            }
          }
          markActiveRoomForDirectJoin(result.roomName);
          router.push(`/rooms/${result.roomName}`);
          return true;
        }
        if (result.action === 'conflict') {
          setMeetingConflict({
            activeMeeting: result.activeMeeting,
            pendingIntent: result.pendingIntent,
          });
          return false;
        }
        await executeMeetingIntent(intent);
        return true;
      } catch (e) {
        console.error('[meetingStartGuard]', e);
        toast.show(t('dash.networkError'));
        return false;
      }
    },
    [executeMeetingIntent, router, t, toast, userToken],
  );

  const handleNewMeeting = () => {
    void runMeetingStartGuard({ type: 'newMeeting' });
  };

  const handleMyRoomClick = () => {
    if (!personalRoomId) return;
    void runMeetingStartGuard({ type: 'personalRoom', roomName: personalRoomId });
  };

  const handleStartMeetingClick = (m: { roomName: string; scheduledFor?: string | null }) => {
    const intent: MeetingStartIntent = {
      type: 'startScheduled',
      roomName: m.roomName,
    };

    void (async () => {
      if (m.scheduledFor) {
        const diff = new Date(m.scheduledFor).getTime() - Date.now();
        if (Math.abs(diff) > 15 * 60 * 1000) {
          setEarlyStartMeeting(m);
          return;
        }
      }
      await runMeetingStartGuard(intent);
    })();
  };

  const handleConflictContinue = () => {
    if (!meetingConflict) return;
    const { roomName, id } = meetingConflict.activeMeeting;
    setMeetingConflict(null);
    try {
      if (id) localStorage.setItem('activeMeetingId', String(id));
    } catch {
      /* ignore */
    }
    markActiveRoomForDirectJoin(roomName);
    router.push(`/rooms/${roomName}`);
  };

  const handleConflictStartNew = async () => {
    if (!meetingConflict) return;
    const token = user?.token ?? getKloudSessionBearer();
    if (!token) return;
    setEndingActiveMeeting(true);
    const { activeMeeting, pendingIntent } = meetingConflict;
    const ok = await endMeetingByHost(token, activeMeeting.roomName);
    if (!ok) {
      toast.show(t('dash.conflict.endFailed'));
      setEndingActiveMeeting(false);
      return;
    }
    try {
      localStorage.removeItem('activeMeetingId');
      localStorage.removeItem('activeMeetingStartedAt');
    } catch {
      /* ignore */
    }
    setMeetingConflict(null);
    setEndingActiveMeeting(false);
    fetchMeetings();

    if (pendingIntent.type === 'startScheduled') {
      const meeting =
        dbMeetings.find((x) => x.roomName === pendingIntent.roomName) ?? {
          roomName: pendingIntent.roomName,
        };
      if (meeting.scheduledFor) {
        const diff = new Date(meeting.scheduledFor).getTime() - Date.now();
        if (Math.abs(diff) > 15 * 60 * 1000) {
          setEarlyStartMeeting(meeting);
          return;
        }
      }
    }
    await executeMeetingIntent(pendingIntent);
  };

  const handleJoinMeeting = async () => {
    const raw = joinCode.trim();
    if (!raw) {
      setWarningMessage(t('dash.enterValidCode'));
      return;
    }
    if (isJoining) return;
    
    const roomId = roomIdFromJoinInput(raw);
    const target = joinPathFromInput(raw);

    if (!roomId || !target) {
      toast.show(t('anon.enterValidCode'));
      return;
    }
    
    setIsJoining(true);

    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(roomId)}`, {
        headers: authHeaders(),
      });
      
      // 1. Non-Existing
      if (!res.ok) {
        setWarningMessage(t('dash.meetingNotFoundDash'));
        setIsJoining(false);
        return;
      }
      
      const data = await res.json();
      // 2. Already Finished（专属会议室归档后仍可由主持人再开新场）
      if (data.status === 'ENDED' && !data.isPersonalRoom) {
        setWarningMessage(t('anon.meetingEnded'));
        setIsJoining(false);
        return;
      }
      
      // 6. Already In Progress
      if (data.isActive) {
        router.push(target);
        return;
      }

      // Check Scheduling
      if (data.scheduledFor) {
        const diffMs = new Date(data.scheduledFor).getTime() - Date.now();
        
        if (diffMs > 0) {
          // 4 & 5. Scheduled for Future
          setScheduledModalData(data);
          setIsJoining(false);
          return;
        } else {
          // 3. Past Start Date (But Not Started)
          toast.show(t('anon.pastStartTime'));
          router.push(target);
          return;
        }
      }
      
      // Valid routing
      router.push(target);
    } catch(e) {
      console.error(e);
      setWarningMessage(t('anon.apiError'));
      setIsJoining(false);
    }
  };

  // Group meetings by date for Figma card layout
  const userTZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const toLocalDateStr = (date: Date) =>
    date.toLocaleDateString('en-CA', { timeZone: userTZ }); // produces YYYY-MM-DD

  const getDisplayDate = (m: any) => {
    const d = new Date(meetingWhen(m) || Date.now());
    const dateStr = toLocalDateStr(d);
    const todayStr = toLocalDateStr(new Date());
    const tomorrowDate = new Date(); tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const yesterdayDate = new Date(); yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const tomorrowStr = toLocalDateStr(tomorrowDate);
    const yesterdayStr = toLocalDateStr(yesterdayDate);
    if (dateStr === todayStr) return t('dash.today');
    if (dateStr === tomorrowStr) return t('dash.tomorrow');
    if (dateStr === yesterdayStr) return t('dash.yesterday');
    return d.toLocaleDateString(locale, { month: 'long', day: 'numeric', timeZone: userTZ });
  };

  const filteredMeetings = dbMeetings.slice();

  // Upcoming = live now, or scheduled from an hour ago on (late starts still belong here).
  // Everything else is history, grouped by day under it.
  const isUpcomingMeeting = (m: any) =>
    !!m.isActive ||
    (m.status !== 'ENDED' &&
      m.status !== 'FINISHED' &&
      m.status !== 'CANCELED' &&
      !!m.scheduledFor &&
      new Date(m.scheduledFor).getTime() >= currentTime - 60 * 60 * 1000);
  // A picked date shows that day and the ones before it; what's coming up returns with "Today"
  const upcomingMeetings = jumpDate ? [] : filteredMeetings
    .filter(isUpcomingMeeting)
    .sort(
      (a: any, b: any) =>
        Number(!!b.isActive) - Number(!!a.isActive) ||
        new Date(a.scheduledFor || a.createdAt).getTime() - new Date(b.scheduledFor || b.createdAt).getTime(),
    );
  const historyMeetings = jumpDate ? filteredMeetings : filteredMeetings.filter((m: any) => !isUpcomingMeeting(m));

  const groupedMeetings = historyMeetings.reduce((acc: Record<string, any[]>, m) => {
    const label = getDisplayDate(m);
    if (!acc[label]) acc[label] = [];
    acc[label].push(m);
    return acc;
  }, {});

  // Rows in display order (across date groups) for arrow-key navigation
  const orderedMeetings = [...upcomingMeetings, ...Object.values(groupedMeetings).flat()];
  const tabStopMeetingId = orderedMeetings.some((m) => m.id === selectedMeetingId)
    ? selectedMeetingId
    : orderedMeetings[0]?.id;

  const selectMeetingAt = (index: number) => {
    const m = orderedMeetings[Math.max(0, Math.min(index, orderedMeetings.length - 1))];
    if (!m) return;
    setSelectedMeetingId(m.id);
    meetingCardRefs.current.get(m.id)?.focus();
  };

  const moveMeetingSelection = (delta: number) => {
    const idx = orderedMeetings.findIndex((m) => m.id === selectedMeetingId);
    if (idx === -1) selectMeetingAt(delta > 0 ? 0 : orderedMeetings.length - 1);
    else selectMeetingAt(idx + delta);
  };

  const handleMeetingCardKeyDown = (e: React.KeyboardEvent<HTMLElement>, open?: () => void) => {
    // Keys on the buttons inside the row keep their own behaviour
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveMeetingSelection(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      selectMeetingAt(e.key === 'Home' ? 0 : orderedMeetings.length - 1);
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      open();
    }
  };

  const anyDashModalOpen = Boolean(
    showScheduleModal ||
    showSettingsModal ||
    showPortraits ||
    showProfileModal ||
    editingMeeting ||
    scheduledModalData ||
    warningMessage ||
    earlyStartMeeting ||
    deletingMeeting ||
    meetingConflict,
  );
  const moveMeetingSelectionRef = useRef(moveMeetingSelection);
  moveMeetingSelectionRef.current = moveMeetingSelection;

  // Arrow keys with nothing focused (e.g. after a click on the page background) step into the list.
  // Inputs, buttons and rows handle their own keys, so typing in the search or code field is untouched.
  useEffect(() => {
    if (anyDashModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      e.preventDefault();
      moveMeetingSelectionRef.current(e.key === 'ArrowDown' ? 1 : -1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anyDashModalOpen]);


  /* ── Display helpers (presentation only) ── */
  const greetingHour = new Date(currentTime).getHours();
  // The name is styled on its own; its place in the sentence depends on the language
  const NAME_SLOT = '\u0001';
  const greeting =
    greetingHour < 12
      ? tx('dash.greeting.morning', 'Good morning, {name}', { name: NAME_SLOT })
      : greetingHour < 18
        ? tx('dash.greeting.afternoon', 'Good afternoon, {name}', { name: NAME_SLOT })
        : tx('dash.greeting.evening', 'Good evening, {name}', { name: NAME_SLOT });
  const [greetingBefore, greetingAfter = ''] = greeting.split(NAME_SLOT);
  const todayLabel = new Date(currentTime).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
  // Today's line under the title, from the meetings on this page of the list.
  // (A picked date keeps the line from the whole list, since live and upcoming meetings aren't in view)
  const summaryCountsRef = useRef({ live: 0, soon: 0 });
  if (!jumpDate) {
    summaryCountsRef.current = {
      live: dbMeetings.filter((m) => m.isActive).length,
      soon: dbMeetings.filter((m) => {
        if (m.isActive || m.status === 'ENDED' || m.status === 'CANCELED' || !m.scheduledFor) return false;
        const diff = new Date(m.scheduledFor).getTime() - currentTime;
        return diff > 0 && diff <= 60 * 60 * 1000;
      }).length,
    };
  }
  const { live: liveCount, soon: soonCount } = summaryCountsRef.current;
  const summaryParts = [
    ...(liveCount > 0 ? [{ key: 'live', text: tx('dash.summaryLive', '{n} in progress', { n: liveCount }) }] : []),
    ...(soonCount > 0 ? [{ key: 'soon', text: tx('dash.summarySoon', '{n} starting soon', { n: soonCount }) }] : []),
  ];
  const hasJoinCode = joinCode.trim().length > 0;
  const totalPages = Math.ceil(totalMeetings / pageSize) || 1;


  const copyIcon = (size: number) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width={size} height={size} aria-hidden="true">
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
    </svg>
  );
  const videoIcon = (size: number) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width={size} height={size} aria-hidden="true">
      <rect x="3" y="6" width="12" height="12" rx="3" />
      <path d="M15 10l6-3v10l-6-3z" />
    </svg>
  );
  const playIcon = (size: number) => (
    <svg viewBox="0 0 24 24" fill="currentColor" width={size} height={size} aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
  );
  const dotsIcon = (size: number) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" width={size} height={size} aria-hidden="true">
      <path d="M6 12h.01M12 12h.01M18 12h.01" />
    </svg>
  );
  const recIcon = (size: number) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
  const renderRowMenu = (
    m: any,
    opts: { invite: boolean; edit: boolean; remove: boolean; finishedPath?: string; openFinished?: () => void },
  ) => {
    const { finishedPath } = opts;
    return inviteMenuRoomName === m.roomName && typeof document !== 'undefined' ? (
      createPortal(
        <div
          ref={menuRef}
          data-invite-menu="true"
          className={`${styles.dropdownMenu} ${styles.inviteMenu} ${styles.inviteMenuFloating}`}
          role="menu"
        >
          <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon}`} onClick={() => copyMeetingLink(m, opts.finishedPath)}>
            <Link2 size={16} aria-hidden="true" />
            <span>{t('schedule.copyLink')}</span>
          </button>
          {finishedPath ? (
            <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon}`} onClick={() => copyFinishedInvite(m.title || m.roomName, finishedPath)}>
              <UserPlus size={16} aria-hidden="true" />
              <span>{t('dash.inviteToViewFinished')}</span>
            </button>
          ) : opts.invite && (
            <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon}`} onClick={() => copyMeetingInvite(m)}>
              <UserPlus size={16} aria-hidden="true" />
              <span>{t('dash.invite')}</span>
            </button>
          )}
          {(opts.edit || opts.remove || opts.openFinished) && <div className={styles.dropdownSeparator} role="separator" />}
          {opts.edit && (
            <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon}`} onClick={() => {
              setInviteMenuRoomName(null);
              setEditingMeeting(m);
            }}>
              <Pencil size={16} aria-hidden="true" />
              <span>{t('dash.editMeeting')}</span>
            </button>
          )}
          {opts.remove && (
            <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon} ${styles.dropdownItemDanger}`} onClick={() => {
              setInviteMenuRoomName(null);
              setDeletingMeeting(m);
            }}>
              <Trash2 size={16} aria-hidden="true" />
              <span>{t('dash.deleteMeeting')}</span>
            </button>
          )}
          {opts.openFinished && (
            <button type="button" role="menuitem" className={`${styles.dropdownItem} ${styles.dropdownItemIcon}`} onClick={() => {
              setInviteMenuRoomName(null);
              opts.openFinished?.();
            }}>
              <MessageSquare size={16} aria-hidden="true" />
              <span>{t('dash.open')}</span>
            </button>
          )}
        </div>,
        document.body,
      )
    ) : null;
  };

  /** Personal-room sessions are archived as "<id>_<meetingId>"; show the room ID people type. */
  const displayRoomCode = (m: any): string => {
    const archived = /^(.+)_(\d+)$/.exec(m.roomName || '');
    return archived && Number(archived[2]) === m.id ? archived[1] : m.roomName;
  };

  const renderMeetingRow = (m: any, i: number, upcoming: boolean) => {
    const d = new Date(meetingWhen(m) || Date.now());
    const segments = ((m.recordings ?? []) as ListRecording[])
      .filter(row => ['READY', 'PROCESSING', 'UPLOADING'].includes(row.status))
      .map(row => m.isActive && row.status === 'PROCESSING' && row.timerStartMs
        ? { ...row, durationSeconds: Math.max(0, Math.floor(((row.pausedAtMs ?? currentTime) - row.timerStartMs) / 1000)) }
        : row);
    const recording = segments.find(row => row.status === 'READY');
    const processingRecording = !recording && segments.find(row => row.status !== 'READY');
    const multiple = segments.length > 1;
    const expanded = segmentExpansion[m.id] ?? multiple;
    const toggleSegments = () => setSegmentExpansion(prev => ({ ...prev, [m.id]: !expanded }));
    const isHost = m.createdByMemberId === self;
    const isLive = !!m.isActive;
    const canceled = m.status === 'CANCELED';
    const happened =
      m.status === 'ENDED' ||
      m.status === 'FINISHED' ||
      !!m.actualStartedAt ||
      (m._count?.participants ?? 0) > 0 ||
      !!recording ||
      !!processingRecording;
    // A past meeting that took place reads as finished, even if nobody closed it
    const finished = !isLive && !upcoming && !canceled && happened;
    const notHeld = !isLive && !upcoming && !canceled && !happened;
    const diffMs = m.scheduledFor ? new Date(m.scheduledFor).getTime() - currentTime : -1;
    const cardMenuOpen = inviteMenuRoomName === m.roomName;
    const timeText = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: userTZ });

    const elapsedMin =
      isLive && m.actualStartedAt
        ? Math.max(0, Math.floor((currentTime - new Date(m.actualStartedAt).getTime()) / 60000))
        : null;
    const heldMin =
      m.actualDurationMinutes ||
      (m.endedAt && m.actualStartedAt
        ? Math.max(1, Math.round((new Date(m.endedAt).getTime() - new Date(m.actualStartedAt).getTime()) / 60000))
        : null);
    const totalRecorded = segments.reduce((sum, row) => sum + (row.durationSeconds ?? 0), 0);
    const durationText = segments.length
      ? segments.every(row => row.durationSeconds != null)
        ? recordingClock(totalRecorded)
        : segments.some(row => row.status !== 'READY') ? t('common.processing') : '—'
      : elapsedMin !== null
        ? tx('dash.elapsed', '{n} min in', { n: elapsedMin })
        : finished
          ? heldMin
            ? t('dash.mins', { n: heldMin })
            : ''
          : m.durationMinutes
            ? t('dash.mins', { n: m.durationMinutes })
            : '';

    // One status chip per row (the host and access tags are separate), only when it says something the row doesn't already show
    let chip: { cls: string; text: string; title?: string; live?: boolean; rec?: boolean } | null = null;
    if (isLive) chip = { cls: styles.statusInProgress, text: t('dash.statusInProgress'), live: true };
    else if (canceled) chip = { cls: styles.statusCanceled, text: t('dash.statusCanceled') };
    else if (upcoming && m.scheduledFor) {
      if (diffMs <= 0) chip = { cls: styles.statusPastDue, text: t('dash.statusPastDue') };
      else if (diffMs <= 60 * 60 * 1000)
        chip = { cls: styles.statusSoon, text: t('dash.startsIn', { time: t('dash.mins', { n: Math.ceil(diffMs / 60000) }) }) };
      else if (diffMs < 24 * 60 * 60 * 1000)
        chip = { cls: styles.statusScheduled, text: tx('dash.inHours', 'In {n} h', { n: Math.round(diffMs / 3600000) }) };
      else
        chip = {
          cls: styles.statusScheduled,
          text: d.toLocaleDateString(locale, { month: 'short', day: 'numeric', weekday: 'short', timeZone: userTZ }),
        };
    } else if (recording) {
      const notesOnly = recording.storageProvider === 'NONE' || recordingModeOf(recording.mode) === 'ai_notes';
      chip = {
        cls: styles.statusFinished,
        rec: true,
        text: notesOnly ? tx('dash.tagAiNotes', 'AI Notes') : tx('dash.tagRecorded', 'Recorded'),
      };
    }
    else if (processingRecording) chip = { cls: styles.statusFinished, rec: true, text: t('common.processing') };
    else if (notHeld) chip = { cls: styles.statusPastDue, text: t('dash.statusPastDue') };

    const hostLabel = m.createdByMember?.fullName || m.createdByMember?.username || '';
    // Meetings from before access levels join as Public
    const accessLevel = joinLevelOf(m.accessLevel);
    const access = {
      PUBLIC: { icon: <Globe size={12} aria-hidden="true" />, text: t('prejoin.accessLevelPublic') },
      PROTECTED: { icon: <Shield size={12} aria-hidden="true" />, text: t('prejoin.accessLevelProtected') },
      PRIVATE: { icon: <Lock size={12} aria-hidden="true" />, text: t('prejoin.accessLevelPrivate') },
    }[accessLevel];
    const attendeeNames: string[] = m.attendeeNames ?? [];
    const attendeeCount: number = m._count?.participants ?? 0;
    const moreAttendees = Math.max(0, attendeeCount - attendeeNames.length);
    const instant = !m.title && !m.scheduledFor;
    const displayTitle = m.title || (instant ? tx('dash.instantMeeting', 'Instant meeting') : m.roomName || t('dash.untitledMeeting'));
    const showCode = (upcoming || isLive) && !!m.roomName;

    const replay = recording ?? processingRecording;
    const replayPath = (row: ListRecording) => row.shareKey
      ? recordingReplayPath(recordingListKey(row.shareKey))
      : `/recordings/${encodeURIComponent(row.id)}`;
    const play = (row: ListRecording) => {
      if (row.status !== 'READY') return;
      try {
        sessionStorage.setItem(LIST_PLACE, JSON.stringify({
          scroll: meetingListScrollRef.current?.scrollTop ?? 0,
          page, pageSize, scope: meetingScope, viewer: String(user.id), hosts: roomIds, jump: jumpDate, selected: m.id,
        } satisfies ListPlace));
      } catch { /* Storage may be unavailable. */ }
      router.push(replayPath(row));
    };
    const finishedPath = finished && !multiple
      ? replay ? replayPath(replay) : `/meeting/${m.id}/chat`
      : undefined;
    const openFinished = finishedPath ? () => replay ? play(replay) : router.push(finishedPath) : undefined;
    const canOpenRoom = notHeld || (!isLive && !finished && !canceled && !!m.scheduledFor);
    const showEdit = isHost && (canOpenRoom || finished);
    let primary: { label: string; icon: React.ReactNode; fill?: boolean; onClick: () => void; title?: string } | null = null;
    if (isLive) primary = { label: t('common.join'), icon: videoIcon(15), fill: true, onClick: () => router.push(`/rooms/${m.roomName}`) };
    else if (multiple) primary = {
      label: t('dash.segments', { n: segments.length }),
      icon: <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>,
      onClick: toggleSegments,
    };
    else if (openFinished && replay) primary = {
      label: recording ? t('common.play') : t('common.processing'),
      icon: playIcon(12),
      onClick: openFinished,
      title: t('dash.replayTitle'),
    };
    else if (openFinished) primary = {
      label: t('dash.open'),
      icon: <MessageSquare size={14} aria-hidden="true" />,
      onClick: openFinished,
    };
    else if (canOpenRoom) primary = {
      label: t('dash.open'),
      icon: videoIcon(14),
      onClick: () => isHost ? handleStartMeetingClick(m) : router.push(`/rooms/${m.roomName}`),
    };

    return (
      <article
        key={m.id || i}
        ref={(el) => {
          if (el) meetingCardRefs.current.set(m.id, el);
          else meetingCardRefs.current.delete(m.id);
        }}
        tabIndex={m.id === tabStopMeetingId ? 0 : -1}
        aria-label={displayTitle}
        className={`${isLive ? styles.meetingCardLive : styles.meetingCard}${
          m.id === selectedMeetingId ? ` ${styles.meetingCardSelected}` : ''
        }${cardMenuOpen ? ` ${styles.meetingCardInviteMenuOpen}` : ''}`}
        onClick={() => setSelectedMeetingId(m.id)}
        onFocus={() => setSelectedMeetingId(m.id)}
        onKeyDown={(e) => handleMeetingCardKeyDown(e, primary?.onClick ?? openFinished)}
        onDoubleClick={() => {
          if (isHost) setEditingMeeting(m);
        }}
      >
        <div className={styles.meetingCardTime}>
          <div className={styles.meetingCardClock}>{timeText}</div>
          {durationText && <div className={styles.meetingCardDuration}>{durationText}</div>}
        </div>

        <div className={styles.meetingCardTitleRow}>
          <h4 className={`${styles.meetingCardTitle}${instant ? ` ${styles.meetingCardTitleQuiet}` : ''}`}>{displayTitle}</h4>
          {hostLabel && (
            <span className={`${styles.statusBadge} ${styles.rowTag}`} title={tx('dash.hostedBy', 'Host: {name}', { name: hostLabel })}>
              <User size={12} aria-hidden="true" />
              <span className={styles.srOnly}>{t('dash.host')}</span>
              <span className={styles.rowTagText}>{hostLabel}{m.createdByMember?.personalRoomId && ' · ' + m.createdByMember.personalRoomId}</span>
            </span>
          )}
          <span className={`${styles.statusBadge} ${styles.rowTag}`}>
            {access.icon}
            {access.text}
          </span>
          {chip && (!multiple || isLive) && (
            <span className={`${styles.statusBadge} ${chip.cls}`} title={chip.title}>
              {chip.live && <span className={styles.liveDot} aria-hidden="true" />}
              {chip.rec && recIcon(11)}
              {chip.text}
            </span>
          )}
        </div>

        <div className={styles.meetingCardMeta}>
          {attendeeCount > 0 && (
            <span className={styles.meetingCardMetaItem} title={`${t('dash.attendees')} (${attendeeCount}): ${attendeeNames.join(', ')}${moreAttendees > 0 ? ` +${moreAttendees}` : ''}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="13" height="13" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              {attendeeNames.length > 0 ? (
                <>
                  <span className={styles.attendeeNames}>{attendeeNames.join(tx('dash.listSep', ', '))}</span>
                  {moreAttendees > 0 && <span className={styles.attendeeMore}>+{moreAttendees}</span>}
                </>
              ) : (
                attendeeCount
              )}
            </span>
          )}
          {showCode && (
            <button
              type="button"
              className={styles.meetingCodeBtn}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard?.writeText(displayRoomCode(m));
                toast.show(tx('dash.codeCopied', 'Meeting code copied'));
              }}
              title={tx('dash.copyCode', 'Copy meeting code')}
            >
              {displayRoomCode(m)}
              {copyIcon(13)}
            </button>
          )}
        </div>

        <div className={styles.meetingCardActions}>
          {showEdit && (
            <button
              type="button"
              className={`${styles.rowAction} ${styles.rowEditAction}`}
              onClick={() => setEditingMeeting(m)}
              title={t('dash.editMeeting')}
            >
              <Pencil size={13} aria-hidden="true" />
              {t('common.edit')}
            </button>
          )}
          {isLive && segments.length > 0 && (
            <button className={styles.rowAction} type="button" aria-expanded={expanded} onClick={toggleSegments}>
              {t('dash.segments', { n: segments.length })} {expanded ? '▴' : '▾'}
            </button>
          )}
          {primary ? (
            <button
              type="button"
              className={`${styles.rowAction}${primary.fill ? ` ${styles.rowActionPrimary}` : ''}`}
              onClick={primary.onClick}
              aria-expanded={multiple && !isLive ? expanded : undefined}
              disabled={!!processingRecording && !multiple && !isLive}
              title={primary.title}
            >
              {primary.icon}
              {primary.label}
            </button>
          ) : (
            <span className={styles.rowActionSpacer} aria-hidden="true" />
          )}
          {m.roomName && (
            <div
              data-invite-menu-anchor="true"
              className={styles.anchor}
              ref={cardMenuOpen ? menuAnchorRef : undefined}
            >
              <button
                type="button"
                title={tx('dash.moreActions', 'More actions')}
                aria-label={tx('dash.moreActions', 'More actions')}
                aria-haspopup="menu"
                aria-expanded={cardMenuOpen}
                className={styles.iconBtn}
                onClick={() => setInviteMenuRoomName((prev) => (prev === m.roomName ? null : m.roomName))}
              >
                {dotsIcon(18)}
              </button>
              {renderRowMenu(m, {
                invite: !canceled,
                finishedPath,
                openFinished,
                edit: isHost,
                remove: isHost && !isLive,
              })}
            </div>
          )}
        </div>
        {expanded && (multiple || isLive) && segments.length > 0 && (
          <div className={styles.recordingList} onDoubleClick={event => event.stopPropagation()}>
            {segments.map((row, index) => {
              const title = row.title || (multiple ? t('dash.segmentTitle', { n: index + 1 }) : displayTitle);
              const notes = row.storageProvider === 'NONE' || recordingModeOf(row.mode) === 'ai_notes';
              const start = new Date(row.mediaStartedAt || row.createdAt);
              const ready = row.status === 'READY';
              return (
                <button type="button" className={styles.recordingRow} key={row.id} disabled={!ready}
                  onClick={() => play(row)}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <span className={styles.recordingLabel}>
                    <strong title={title}>{title}</strong>
                    <span>{t(notes ? 'toolbar.recordingMode.ai_notes' : 'toolbar.recordingMode.full')}</span>
                  </span>
                  <time>{start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: userTZ })}</time>
                  <span>{row.durationSeconds != null ? recordingClock(row.durationSeconds) : '—'}</span>
                  <span>{ready ? <>{playIcon(11)} {t('common.play')}</> :
                    t(row.status === 'PROCESSING' && isLive ? 'toolbar.recording' : 'common.processing')}</span>
                </button>
              );
            })}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className={`${styles.anonWrapper} ${styles.dashPage}`}>
      <div className={`${styles.dashBackdrop} km-night-drift`} aria-hidden="true">
        <ParticipantNetwork area="top" className={styles.anonNetwork} />
      </div>
      <TopToolbar 
        user={user} 
        onSignOut={onSignOut} 
        onOpenSettings={tab => { setSettingsTab(tab); setShowSettingsModal(true); }}
        onOpenPortraits={() => setShowPortraits(true)}
        onOpenProfile={() => setShowProfileModal(true)}
        onOpenHelp={onOpenHelp}
        onOpenDesktopApp={onOpenDesktopApp}
        hideAvatar={false} 
        tagline={tx('dash.meetingListTagline', 'The interactive meeting platform where AI agents learn and work with your teams and customers.')}
      />

      <div className={styles.dashMain}>
        {/* ── Join with a code (or a personal meeting ID) first, then start a new meeting ── */}
        <section className={styles.dashHero}>
          <div className={styles.dashTitleBlock}>
            <h1 className={styles.dashTitle}>
              {greetingBefore}
              <span className={styles.dashTitleName}>{user.displayName}</span>
              {greetingAfter}
            </h1>
            <div className={styles.dashSummary}>
              {todayLabel}
              {summaryParts.length > 0 && (
                <>
                  <span className={styles.dashSummaryDot} aria-hidden="true">·</span>
                  {summaryParts.map((part, i) => (
                    <React.Fragment key={part.key}>
                      {i > 0 && tx('dash.listSep', ', ')}
                      <span className={part.key === 'live' ? styles.dashSummaryLive : undefined}>{part.text}</span>
                    </React.Fragment>
                  ))}
                </>
              )}
              <span className={styles.dashSummaryDot} aria-hidden="true">·</span>
              <MeetingRoomPicker rooms={rooms} selected={selectedRooms.length ? selectedRooms : [rooms[0]]}
                reload={loadRooms} failed={roomsFailed} onCopy={copyPersonalRoomLink}
                onChange={ids => {
                  setRoomIds(ids);
                  setMeetingScope('hosted');
                  setPage(1);
                  setJumpDate(null);
                  setSearchQuery('');
                  setSelectedMeetingId(null);
                  meetingListScrollRef.current?.scrollTo(0, 0);
                  if (hosts !== ids.join(',') || meetingScope !== 'hosted') {
                    setDbMeetings([]);
                    setTotalMeetings(0);
                  }
                }} />
            </div>
          </div>
          <div className={styles.actionBar}>
            <div className={styles.joinGroup}>
              <label
                className={`${styles.joinField}${warningMessage ? ` ${styles.joinFieldError}` : ''}`}
                htmlFor="dash-join-code"
              >
                <Keyboard size={18} aria-hidden="true" />
                <span className={styles.srOnly}>{t('dash.joinWithCode')}</span>
                <input
                  id="dash-join-code"
                  className={styles.joinFieldInput}
                  placeholder={tx('dash.joinAnyCode', 'Code, link or personal ID')}
                  value={joinCode}
                  autoComplete="off"
                  aria-invalid={!!warningMessage}
                  aria-describedby={warningMessage ? 'dash-join-error' : undefined}
                  onChange={(e) => {
                    setJoinCode(e.target.value);
                    if (warningMessage) setWarningMessage(null);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && handleJoinMeeting()}
                />
                <button
                  type="button"
                  className={`${styles.joinTextBtn}${hasJoinCode ? ` ${styles.joinTextBtnReady}` : ''}`}
                  onClick={handleJoinMeeting}
                  disabled={!hasJoinCode}
                  aria-busy={isJoining}
                >
                  {isJoining ? t('common.joining') : t('common.join')}
                </button>
              </label>
            </div>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
              onClick={handleNewMeeting}
              disabled={isCreatingMeeting}
              aria-busy={isCreatingMeeting}
              title={t('dash.newMeetingHint')}
            >
              <Video size={18} aria-hidden="true" />
              {isCreatingMeeting ? t('common.loading') : t('dash.newMeeting')}
            </button>
          </div>

          {/* Join errors — inline instead of a blocking dialog */}
          {warningMessage && (
            <div className={styles.anonAlert} role="alert" id="dash-join-error">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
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
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          )}

          {personalRoomChecked && !personalRoomId && personalIdPromptOpen && (
            <div className={styles.personalIdPrompt} role="region" aria-labelledby="personal-id-prompt-title">
              <span className={styles.personalIdPromptIcon} aria-hidden="true">
                <Hash size={18} />
              </span>
              <div className={styles.personalIdPromptText}>
                <b id="personal-id-prompt-title">{tx('personalId.promptTitle', 'Get your personal meeting ID')}</b>
                <span>{tx('personalId.promptBody', 'One short ID that always reaches you. Share it once; people type it to join you.')}</span>
              </div>
              <div className={styles.personalIdPromptActions}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnFill} ${styles.btnFlat}`}
                  onClick={() => setShowPersonalIdDialog(true)}
                >
                  {tx('personalId.setUp', 'Set up')}
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnText}`}
                  onClick={snoozePersonalIdPromptNow}
                >
                  {tx('personalId.notNow', 'Not now')}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className={styles.meetingListSection}>
          <div className={styles.meetingListHeader}>
            <h2 className={styles.srOnly}>{t('dash.yourMeetings')}</h2>
            {/* All meetings / hosted by me: the two filter choices as tabs */}
            <div className={styles.scopeTabs} role="group" aria-label={t('dash.filterShow')}>
              {([
                ['hosted', roomIds.some(id => id !== self) ? 'rooms.meetings' : 'dash.filterHosted', 'rooms.hint'],
                ['all', 'rooms.personal', 'dash.filterAllHint'],
              ] as const).map(([scope, labelKey, hintKey]) => {
                const selected = meetingScope === scope;
                return (
                  <button
                    key={scope}
                    type="button"
                    aria-pressed={selected}
                    title={t(hintKey)}
                    className={`${styles.scopeTab}${selected ? ` ${styles.scopeTabActive}` : ''}`}
                    onClick={() => setMeetingScope(scope)}
                  >
                    {t(labelKey)}
                    {selected && !loadingMeetings && <span className={styles.scopeCount}>{totalMeetings}</span>}
                  </button>
                );
              })}
            </div>

            {/* Go to date is on: the picked day, to change it or to clear it */}
            {jumpDate && (() => {
              const d = fromYmd(jumpDate);
              const sameYear = d.getFullYear() === new Date(currentTime).getFullYear();
              const short = d.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
              const long = d.toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });
              const open = datePicker?.day === jumpDate && datePicker.anchor.dataset.jumpChip === 'true';
              return (
                <span className={styles.dateJumpChip}>
                  <button
                    type="button"
                    data-jump-chip="true"
                    className={styles.dateJumpChipMain}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    title={tx('dash.jumpChipHint', 'Showing meetings on or before {date}', { date: long })}
                    onClick={(e) => {
                      const anchor = e.currentTarget;
                      setDatePicker((cur) => (cur?.anchor === anchor ? null : { anchor, day: jumpDate }));
                    }}
                  >
                    <CalendarDays size={15} aria-hidden="true" />
                    {short}
                  </button>
                  <button
                    type="button"
                    className={styles.dateJumpChipClear}
                    aria-label={tx('dash.clearDate', 'Clear date')}
                    title={tx('dash.clearDate', 'Clear date')}
                    onClick={() => {
                      setDatePicker(null);
                      setJumpDate(null);
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </span>
              );
            })()}

            <label className={styles.meetingSearchWrapper}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" width="17" height="17" className={styles.meetingSearchIcon} aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <span className={styles.srOnly}>{t('dash.searchMeetings')}</span>
              <input
                type="search"
                className={styles.meetingSearchInput}
                placeholder={t('dash.searchMeetings')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>

            <button
              type="button"
              className={styles.scheduleBtn}
              onClick={() => setShowScheduleModal(true)}
              title={t('dash.scheduleHint')}
              aria-label={tx('dash.scheduleAction', 'Schedule')}
            >
              <CalendarPlus size={16} aria-hidden="true" />
              <span className={styles.scheduleBtnText}>{tx('dash.scheduleAction', 'Schedule')}</span>
            </button>
          </div>

          {loadingMeetings ? (
            <div className={styles.meetingLoadingState} role="status">
              <div className={styles.meetingLoadingSpinner} aria-hidden="true" />
              <p className={styles.meetingLoadingTitle}>{t('dash.loadingMeetings')}</p>
            </div>
          ) : orderedMeetings.length === 0 ? (
            <div className={styles.meetingEmptyState}>
              <span className={styles.meetingEmptyIcon} aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="16" rx="3" />
                  <path d="M3 10h18M8 3v4M16 3v4" />
                </svg>
              </span>
              <p className={styles.meetingEmptyTitle}>{t('dash.noMeetings')}</p>
              <p className={styles.meetingEmptyText}>{t('dash.emptyMeetingsHint')}</p>
            </div>
          ) : (
            <>
            <div className={styles.meetingCardsList} ref={meetingListScrollRef}>
              {upcomingMeetings.length > 0 && (
                <div className={styles.meetingDateGroup}>
                  <h3 className={`${styles.meetingDateLabel} ${styles.meetingSectionLabel}`}>
                    {tx('dash.sectionUpcoming', 'Upcoming')}
                    <span className={styles.meetingDateSub}>{tx('dash.sectionUpcomingHint', 'Live now and later')}</span>
                    <span className={styles.meetingSectionCount}>{tx('dash.countMeetings', '{n} meetings', { n: upcomingMeetings.length })}</span>
                  </h3>
                  <div className={styles.meetingCardsGroup}>
                    {upcomingMeetings.map((m: any, i: number) => renderMeetingRow(m, i, true))}
                  </div>
                </div>
              )}
              {historyMeetings.length > 0 && upcomingMeetings.length > 0 && (
                <h3 className={`${styles.meetingDateLabel} ${styles.meetingSectionLabel}`}>
                  {tx('dash.sectionHistory', 'Past meetings')}
                </h3>
              )}
              {Object.entries(groupedMeetings).map(([dateLabel, meetings]) => {
                const first = (meetings as any[])[0];
                const d = new Date((first ? meetingWhen(first) : 0) || Date.now());
                const full = d.toLocaleDateString(locale, { month: 'long', day: 'numeric', timeZone: userTZ });
                const day = toYmd(d);
                const open = datePicker?.day === day && datePicker.anchor.dataset.jumpChip !== 'true';
                return (
                <div key={dateLabel} className={styles.meetingDateGroup}>
                  <h3 className={`${styles.meetingDateLabel} ${styles.meetingDaySubLabel}`}>
                    {/* The day label opens "Go to date" */}
                    <button
                      type="button"
                      className={`${styles.dateJumpBtn}${open ? ` ${styles.dateJumpBtnOpen}` : ''}`}
                      aria-haspopup="dialog"
                      aria-expanded={open}
                      title={tx('dash.goToDate', 'Go to date')}
                      onClick={(e) => {
                        const anchor = e.currentTarget;
                        setDatePicker((cur) => (cur?.anchor === anchor ? null : { anchor, day }));
                      }}
                    >
                      {dateLabel}
                      {/* Only "Today" / "Yesterday" / "Tomorrow" get the date beside them */}
                      {full !== dateLabel && <span className={styles.meetingDateSub}>{full}</span>}
                      <ChevronDown size={14} strokeWidth={2.25} className={styles.dateJumpChevron} aria-hidden="true" />
                    </button>
                  </h3>
                  <div className={styles.meetingCardsGroup}>
                    {(meetings as any[]).map((m, i) => renderMeetingRow(m, i, false))}
                  </div>
                </div>
                );
              })}
            </div>

              {/* Pagination: stays at the card's foot while the list scrolls */}
              <div className={styles.paginationFooter}>
                <div className={styles.paginationLeft}>
                  <select
                    className={styles.pageSizeSelect}
                    value={pageSize}
                    aria-label={t('dash.page', { n: pageSize })}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  >
                    <option value={15}>{t('dash.page', { n: 15 })}</option>
                    <option value={25}>{t('dash.page', { n: 25 })}</option>
                    <option value={50}>{t('dash.page', { n: 50 })}</option>
                    <option value={100}>{t('dash.page', { n: 100 })}</option>
                  </select>
                  <span className={styles.totalFiles}>{totalMeetings} {t('dash.totalRecords')}</span>
                </div>
                <div className={styles.paginationRight}>
                  <button
                    type="button"
                    className={styles.pageArrow}
                    disabled={page <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    aria-label={tx('dash.prevPage', 'Previous page')}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
                  </button>
                  {(() => {
                    // Pages in groups of PAGE_GROUP_SIZE (1–5, 6–10, …)
                    const groupStart = Math.floor((page - 1) / PAGE_GROUP_SIZE) * PAGE_GROUP_SIZE + 1;
                    const groupEnd = Math.min(totalPages, groupStart + PAGE_GROUP_SIZE - 1);
                    const pages = [];
                    for (let i = groupStart; i <= groupEnd; i++) {
                      pages.push(
                        <button
                          key={i}
                          type="button"
                          className={page === i ? styles.pageNumActive : styles.pageNum}
                          aria-current={page === i ? 'page' : undefined}
                          onClick={() => setPage(i)}
                        >
                          {i}
                        </button>
                      );
                    }
                    const groupLabelPrev = tx('dash.prevPageGroup', 'Previous {n} pages', { n: PAGE_GROUP_SIZE });
                    const groupLabelNext = tx('dash.nextPageGroup', 'Next {n} pages', { n: PAGE_GROUP_SIZE });
                    return (
                      <>
                        {totalPages > PAGE_GROUP_SIZE && (
                          <button
                            type="button"
                            className={styles.pageArrow}
                            disabled={groupStart <= 1}
                            onClick={() => setPage(groupStart - PAGE_GROUP_SIZE)}
                            title={groupLabelPrev}
                            aria-label={groupLabelPrev}
                          >
                            «
                          </button>
                        )}
                        {pages}
                        {totalPages > PAGE_GROUP_SIZE && (
                          <button
                            type="button"
                            className={styles.pageArrow}
                            disabled={groupEnd >= totalPages}
                            onClick={() => setPage(groupEnd + 1)}
                            title={groupLabelNext}
                            aria-label={groupLabelNext}
                          >
                            »
                          </button>
                        )}
                      </>
                    );
                  })()}
                  <button
                    type="button"
                    className={styles.pageArrow}
                    disabled={page >= Math.ceil(totalMeetings / pageSize)}
                    onClick={() => setPage(p => Math.min(Math.ceil(totalMeetings / pageSize), p + 1))}
                    aria-label={tx('dash.nextPage', 'Next page')}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>{/* end dashMain */}

      {datePicker && (
        <MeetingDatePicker
          anchor={datePicker.anchor}
          locale={locale}
          value={jumpDate}
          initialDay={datePicker.day}
          loadMonth={loadMeetingDays}
          onSelect={(day) => {
            setDatePicker(null);
            setJumpDate(day === toYmd(new Date()) ? null : day);
          }}
          onToday={() => {
            setDatePicker(null);
            setJumpDate(null);
          }}
          onClose={() => {
            const { anchor } = datePicker;
            setDatePicker(null);
            if (anchor.isConnected) anchor.focus();
          }}
        />
      )}

      {scheduledModalData && (
        <div className={styles.dashModalOverlay}>
          <div className={styles.dashModalContent} role="dialog" aria-modal="true" aria-labelledby="dash-scheduled-title">
            <h2 id="dash-scheduled-title" className={styles.dialogTitle}>{t('anon.scheduledMeeting')}</h2>
            <p className={styles.dialogText}>
              {t('anon.hostedBy', { title: scheduledModalData.title || scheduledModalData.roomName, host: scheduledModalData.createdByMember?.fullName || 'Host' })}
            </p>
            {(() => {
              const diffMs = new Date(scheduledModalData.scheduledFor).getTime() - Date.now();
              return diffMs > 60 * 60 * 1000 ? (
                <div className={styles.dialogInfo}>
                  <p className={`${styles.dialogText} ${styles.dialogTextMuted}`}>{t('anon.scheduledFor')} <strong>{new Date(scheduledModalData.scheduledFor).toLocaleString()}</strong></p>
                  <p className={styles.dialogText} style={{ marginTop: 6 }}>{t('anon.moreThanHour')}</p>
                </div>
              ) : (
                <div className={styles.dialogCountdown}>
                  <div className={styles.dialogCountdownLabel}>{t('anon.startingIn')}</div>
                  <div className={styles.dialogCountdownValue}>{countdown}</div>
                </div>
              );
            })()}
            <div className={styles.dialogActions}>
              <button 
                type="button"
                onClick={() => setScheduledModalData(null)} 
                className={`${styles.btn} ${styles.btnSm} ${styles.btnText}`}
              >
                {t('common.close')}
              </button>
              {new Date(scheduledModalData.scheduledFor).getTime() - Date.now() <= 60 * 60 * 1000 && (
                <button 
                  type="button"
                  onClick={() => {
                    setScheduledModalData(null);
                    router.push(`/rooms/${scheduledModalData.roomName}`);
                  }} 
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnFill} ${styles.btnFlat}`}
                >
                  {scheduledModalData.createdByMemberId === self ? t('dash.startMeetingBtn') : t('anon.joinAnyway')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showScheduleModal && (
        <ScheduleMeetingModal 
          user={user}
          onClose={() => setShowScheduleModal(false)}
          onSave={() => {
            setShowScheduleModal(false);
            fetchMeetings();
          }} 
        />
      )}

      {editingMeeting && (
        <ScheduleMeetingModal 
          user={user}
          existingMeeting={editingMeeting}
          onClose={() => setEditingMeeting(null)}
          onSave={() => {
            setEditingMeeting(null);
            fetchMeetings();
          }} 
        />
      )}

      {meetingConflict && (
        <ActiveMeetingConflictModal
          activeMeeting={meetingConflict.activeMeeting}
          ending={endingActiveMeeting}
          onContinue={handleConflictContinue}
          onStartNew={() => void handleConflictStartNew()}
          onCancel={() => {
            if (!endingActiveMeeting) setMeetingConflict(null);
          }}
        />
      )}

      {earlyStartMeeting && (
        <div className={styles.dashModalOverlay}>
          <div className={styles.dashModalContent} role="dialog" aria-modal="true" aria-labelledby="dash-early-title">
            <h2 id="dash-early-title" className={styles.dialogTitle}>{t('dash.earlyStart.title')}</h2>
            <p className={styles.dialogText}>
              {t('dash.earlyStart.message', { time: new Date(earlyStartMeeting.scheduledFor).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) })}
            </p>
            <p className={styles.dialogText}>{t('dash.earlyStart.confirm')}</p>
            <div className={styles.dialogActions}>
              <button 
                type="button"
                onClick={() => setEarlyStartMeeting(null)}
                className={`${styles.btn} ${styles.btnSm} ${styles.btnText}`}
              >
                {t('common.cancel')}
              </button>
              <button 
                type="button"
                onClick={() => {
                  const m = earlyStartMeeting;
                  setEarlyStartMeeting(null);
                  if (m) {
                    void runMeetingStartGuard({
                      type: 'startScheduled',
                      roomName: m.roomName,
                    });
                  }
                }}
                className={`${styles.btn} ${styles.btnSm} ${styles.btnFill} ${styles.btnFlat}`}
              >
                {t('dash.earlyStart.yes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettingsModal && (
        <SystemSettingsModal 
          initialTab={settingsTab}
          onNotice={(message) => toast.show(message)}
          onClose={() => {
            setShowSettingsModal(false);
            setSettingsTab(undefined);
          }}
          onSave={() => {
            setShowSettingsModal(false);
            toast.show(t('dash.settingsSaved'));
          }}
        />
      )}

      <PersonalRoomIdDialog
        open={showPersonalIdDialog}
        token={userToken}
        onClose={() => setShowPersonalIdDialog(false)}
        onSaved={handlePersonalIdSaved}
      />

      {showPortraits && (
        <PortraitLibrary key={userToken} token={userToken} onClose={() => setShowPortraits(false)} />
      )}
      {showProfileModal && (
        <MyProfileModal 
          user={user} 
          onClose={() => setShowProfileModal(false)}
          onSave={({ personalRoomId: newId, avatarUrl: newAvatar, displayName: newName }) => {
            setPersonalRoomId(newId || null);
            // Update user state so top-right avatar + name refresh immediately
            if (newAvatar || newName) {
              const updated = {
                ...user,
                ...(newAvatar ? { avatarUrl: newAvatar } : {}),
                ...(newName ? { displayName: newName } : {}),
              };
              // Keep localStorage in sync
              try { localStorage.setItem('kloudUser', JSON.stringify(updated)); } catch {}
              onUpdateUser(updated);
            }
          }}
          toast={toast}
        />
      )}

      {/* ── Delete Confirmation Dialog ── */}
      {deletingMeeting && (
        <div className={styles.dashModalOverlay} style={{ zIndex: 9999 }}>
          <div className={styles.dashModalContent} role="alertdialog" aria-modal="true" aria-labelledby="dash-delete-title">
            <h2 id="dash-delete-title" className={styles.dialogTitle}>{t('dash.deleteMeetingConfirm')}</h2>
            <p className={styles.dialogText}>
              {t('dash.willBeDeleted', { name: deletingMeeting.title || deletingMeeting.roomName })}
            </p>
            <div className={styles.dialogActions}>
              <button
                type="button"
                onClick={() => setDeletingMeeting(null)}
                className={`${styles.btn} ${styles.btnSm} ${styles.btnText}`}
                disabled={deleteLoading}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteMeeting(deletingMeeting.roomName)}
                className={`${styles.btn} ${styles.btnSm} ${styles.btnDanger}`}
                disabled={deleteLoading}
                aria-busy={deleteLoading}
              >
                {deleteLoading ? t('common.deleting') : t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
