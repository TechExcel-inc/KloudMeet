'use client';

import { sentenceCase } from './replayTypography';

import type { TalkShare } from './talkShare';
import type { Portrait } from './portraits';
import { narrationAvatar, narrationVoices, WritingAvatarPicker, type AvatarChoice } from './WritingAvatarPicker';

import { connectReplayChecks } from './replayProductChecks';
import { originalFor, type TopicPlan } from './writingTopicPlan';
import { isWritingId } from './replayWriting';
import { PilotApprovalError, WritingRequestError, readWritingResponse, analyzeImprovements, composeWithPilot, preferredAssistant, writingRoute, assistantIds, assistantNames, type Assistant, type ReplayHandoff } from './pilotSummaryTiming';
import { connectWriters, desktopUrl, showWriter, type Writers } from './pilotWriterConnection';
import { formatClock } from './notesReplay/captions';
import { playbackMeetingTitle, writingEditions, editionLanguage, editionSeconds, narrationLanguages, writingFamily } from './writingEditions';
import { ApprovalCountdown, PilotApproval, SpecReview } from './SpecReviewPanel';
import { reviewShots } from './specReview';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, ChevronDown, Scan, Pencil, Play, BookOpen, X, Check, MoreHorizontal, Plus, Sparkles, Trash2, FileDown, Paperclip, ExternalLink, Share2, RefreshCw, Mic, Settings2, History } from 'lucide-react';
import { writingPlayPath } from './writingPlayPath';
import { recordingReplayPath, writingSharePath } from '@/lib/recordingReplayPath';
import { authFetch } from '@/lib/kloudSession';
import { resolveLiveDocBaseUrl } from '@/lib/livedoc/client';
import { saveWritingPdf } from '@/lib/livedoc/saveWritingPdf';
import { useI18n } from '@/lib/i18n';
import {
  DEFAULT_WRITING_LANGUAGE, DEFAULT_WRITING_VOICE, WRITING_DESCRIPTION_LIMIT, WRITING_NAME_LIMIT, improveLengthChoices, writingLengthChoices, writingLengthLabel,
  WRITING_VOICES, availableWritingSuggestions, isSummaryLevel, isWritingLength, isWritingType, isWritingVoice, summaryCardTitle,
  type ReplayWriting, type SummaryLevel, type WritingBrief, type WritingProduct, type WritingLanguage, type WritingSuggestion, type WritingType, type WritingVoice, type WritingLength,
} from '@/lib/replayWriting';
import { PlaybackLanguages } from '@/lib/WritingLanguageSelect';
import { slideSeconds, SUMMARY_RULES, type MeetingPresentation } from '@/lib/meetingPresentation';
import type { ShareShot } from '@/lib/shareShot';
import { writingDocument } from '@/lib/writingDocument';
import { WritingDocumentView, viewShots } from '@/lib/WritingDocumentView';
import s from '@/styles/Replay.module.css';
import { PlayMotionMenu } from '@/lib/PlayMotionMenu';
import { EditWithAI } from '@/lib/EditWithAI';
import type { WritePlan } from '@/lib/editTalk';
import { correctionForms, replaceForms, type ShownName } from '@/lib/meetingCorrections';
import { useCompanyPlayLook } from '@/lib/companyPlayLook';
import { useVideoExport, VideoExportCard, VideoExportDialog } from '@/lib/VideoExportPanel';
import { LipSyncLine, notifyAvatarEdit, useLipSync } from '@/lib/LipSyncStatus';
import { AlignLeft, Clapperboard, Video } from 'lucide-react';
import { SmartVideoDialog } from './SmartVideoDialog';

import { combinePrompts, corrections, improvementIssue, improvementOptions, isAvatarImprovement, type ImprovementOption, type Instructions, type Correction } from './writingImprovements';

/** The suggestion groups, in the order they are shown, and the write types in each. */
const SUGGESTION_GROUPS = [
  { key: 'summary', types: ['brief', 'detail'] },
  { key: 'topics', types: ['recap'] },
  { key: 'engineering', types: ['coding', 'testing'] },
] as const satisfies ReadonlyArray<{ key: string; types: readonly WritingType[] }>;
type SuggestionGroup = (typeof SUGGESTION_GROUPS)[number]['key'];

function WritingProgress({ title, detail, pace }: { title: string; detail: string; pace: number }) {
  const [pct, setPct] = useState(8);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = (Date.now() - started) / pace;
      setPct(Math.min(92, Math.round(8 + 84 * (1 - Math.exp(-elapsed * 3)))));
    }, 200);
    return () => window.clearInterval(timer);
  }, [pace]);
  return <WritingProgressCard title={title} detail={detail} pct={pct} />;
}

function WritingProgressCard({ title, detail, pct }: { title: string; detail: string; pct: number }) {
  return (
    <div className={s.writingProgress} role="status">
      <div className={s.writingProgressHead}>
        <span className={s.writingProgressOrb} aria-hidden="true" />
        <div>
          <strong>{title}</strong>
          <p>{detail}</p>
        </div>
        <span className={s.writingProgressPct}>{pct}%</span>
      </div>
      <div className={s.writingProgressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={title}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type PdfExport = {
  play?: boolean;
  writingId: string;
  /** What is being saved to LiveDoc: the PDF, or the Markdown document */
  kind: 'pdf' | 'markdown';
  stage: 'render' | 'upload' | 'link' | 'done' | 'error';
};

const LAST_ASSISTANT = 'kloudmeet-ai-write-assistant';
const LENGTH_PREF = 'kloudmeet-ai-write-length';

function readLengthPrefs(): Partial<Record<WritingType, WritingLength>> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LENGTH_PREF) ?? '');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const prefs: Partial<Record<WritingType, WritingLength>> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (isWritingType(key) && isWritingLength(value)) prefs[key] = value;
    }
    return prefs;
  } catch {
    return {};
  }
}

type ProductReview = WritingSuggestion & { initialPrompt?: string; initialLanguage?: WritingLanguage; customTopic?: boolean };
const isSpec = (item: { type?: WritingType }) => item.type === 'coding' || item.type === 'testing';

type Draft = Omit<WritingBrief, 'minutes'> & {
  id: string;
  voice: WritingVoice;
  portraitRef?: string | null;
  avatars: AvatarChoice['avatars'];
  language: WritingLanguage;
  languages?: string[];
  rebuildTranslation?: boolean;
  animatePresenter?: boolean;
  minutes: WritingLength | 'auto';
  custom?: boolean;
  plans?: (TopicPlan & { selected: boolean; id: string; sourceId?: string })[];
  mode: 'new' | 'edit' | 'improve' | 'delete' | 'apply' | 'regenerate' | 'restore';
  /** Board 34: an 'edit' opened from the menu or the language chips shows one part of the write: its name, its narrator, or its languages. */
  section?: 'name' | 'voice' | 'languages';
  sourceId?: string;
  checks: ImprovementOption[];
  prompts?: Instructions;
  proposed?: Correction[];
  type?: WritingType;
  productId?: number;
  choices?: number[];
};

const NOBODY: readonly TalkShare[] = [];
const OUTDATED_HIDDEN_KEY = 'kloudmeet.outdatedSummaryHidden';
const IN_PLACE_KEY = 'kloudmeet.fixInPlace';
const SECTION_TITLES = { name: 'replay.write.editTitle', voice: 'replay.write.menuVoice', languages: 'replay.write.menuLanguages' } as const;

/** Identifies the avatars a write plays with, so its lip sync status follows a change. */
function avatarsRef(item?: Pick<ReplayWriting, 'avatars'> & { portraitRef?: string | null }) {
  return item?.avatars?.length ? 'speakers ' + item.avatars.map(({ key, ref }) => key + '=' + ref).join(' ') : item?.portraitRef ?? undefined;
}

export function ReplayWritingPanel({
  transcript, speakers = NOBODY, transcriptEnabled, transcriptRunning, onOpenTranscript, onGenerateTranscript,
  recordingKey, recordingShareKey, sharedWritingId, canManage, canEditWriting = canManage, signedIn, onSignIn, hasTranscript, meetingSeconds, activeWriting, onSmartPlay, onReturn, onSelectionChange, scriptHostRef, playbackHostRef, shots, onSeek, onMeetingTitle,
  onCorrectedNames, onPausePlayback, onPlayFrom,
}: {
  recordingKey: string;
  recordingShareKey: string;
  sharedWritingId?: string;
  canManage: boolean;
  canEditWriting?: boolean;
  signedIn: boolean;
  onSignIn: () => void;
  hasTranscript: boolean;
  /** Who spoke, and how much of the meeting */
  speakers?: readonly TalkShare[];
  transcript?: React.ReactNode;
  transcriptEnabled: boolean;
  transcriptRunning: boolean;
  onOpenTranscript: () => void;
  onGenerateTranscript?: () => void;
  meetingSeconds: number;
  activeWriting?: string;
  onSmartPlay: (id: string, presentation: MeetingPresentation) => void;
  onReturn: () => void;
  onSelectionChange: (id: string | null, presentation: MeetingPresentation | null, headerTitle?: string, writingType?: string) => void;
  /** The meeting's title as the server has it now: a finished summary may have given an untitled meeting one. */
  onMeetingTitle?: (title: string) => void;
  scriptHostRef: (element: HTMLDivElement | null) => void;
  playbackHostRef: (element: HTMLDivElement | null) => void;
  shots?: readonly ShareShot[];
  onSeek?: (sec: number) => void;
  /** Board 35: names people corrected in this meeting, for the speakers and the transcript. */
  onCorrectedNames?: (names: ShownName[]) => void;
  onPausePlayback?: () => void;
  /** Plays the recording itself from a moment. */
  onPlayFrom?: (sec: number) => void;
}) {
  const { t, locale } = useI18n();
  const companyLook = useCompanyPlayLook(recordingKey);
  const pilotFile = useRef<HTMLInputElement>(null);
  const [restoreError, setRestoreError] = useState('');
  const [restoring, setRestoring] = useState(false);
  async function restorePilot(file: File) {
    setRestoreError('');
    setRestoring(true);
    try {
      if (file.size > 4000000) throw Error();
      const data = JSON.parse(await file.text());
      if (data.format !== 'pilot-spec-v1' || data.recording !== recordingKey || 'delivery' in data) throw Error();
      const response = await authFetch('/api/account/ead-pilot/spec/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok || !result.ok || !isWritingId(result.id)) throw Error();
      window.location.assign('/recordings/' + encodeURIComponent(recordingKey) + '?write=' + result.id);
    } catch {
      setRestoreError(t('replay.write.restoreSpecFailed'));
    } finally { setRestoring(false); }
  }
  const router = useRouter();
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const review = reviews[0];
  function startReviews(items: ProductReview[]) {
    setEditing(false);
    setEditFromChooser(false);
    setDraft(undefined);
    setChooser(true);
    setReviews(items);
    setMeetingOnly(false);
    setFailedWrite('');
  }
  const [writers, setWriters] = useState<Writers>();
  const ready = writers?.routes;
  const connecting = useRef<{ controller: AbortController; result: Promise<Writers> }>();
  const [starting, setStarting] = useState(false);
  const [route, setRoute] = useState<Assistant | ''>('');
  const [meetingOnly, setMeetingOnly] = useState(false);
  const assistant = meetingOnly ? '' : route;
  const selectedReady = !!assistant && !!ready?.some(r => r.route === assistant);
  const writerReady = meetingOnly || selectedReady || (starting && !!assistant);
  const pilotUnavailable = !meetingOnly && !!ready && !selectedReady && !starting;
  const writerIssue = pilotUnavailable && (writers?.offline ? 'offline' : assistant ? writers?.issues[assistant] ?? 'unavailable' : 'choose');
  const [pilotFailed, setPilotFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const endpoint = `/api/recordings/${encodeURIComponent(recordingKey)}/writing`;
  const [writings, setWritings] = useState<ReplayWriting[]>([]);
  const [smartVideoId, setSmartVideoId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [requestFailed, setRequestFailed] = useState<boolean | WritingRequestError>(false);
  const [showIssues, setShowIssues] = useState(false);
  const issueId = useId();
  const [suggestions, setSuggestions] = useState<WritingSuggestion[]>();
  const [maxCoverage, setMaxCoverage] = useState(meetingSeconds);
  /** Names people corrected in this meeting: the suggestion cards show them right as well. */
  const [correctedNames, setCorrectedNames] = useState<ShownName[]>([]);
  /** The suggestion the Edit conversation is about, and whether it was opened from the New AI Write window. */
  const [editSuggestion, setEditSuggestion] = useState<WritingSuggestion>();
  const [editFromChooser, setEditFromChooser] = useState(false);
  const [suggestionEdits, setSuggestionEdits] = useState<Record<string, WritePlan>>({});
  const [suggestionFailed, setSuggestionFailed] = useState(false);
  /** When the shown suggestions were made (ISO time), and whether the next analysis should make new ones. */
  const [suggestedAt, setSuggestedAt] = useState<string>();
  const [suggestAgain, setSuggestAgain] = useState(false);
  const [pdfViewer, setPdfViewer] = useState<{ name: string; url: string }>();
  const [pdfViewerOpen, setPdfViewerOpen] = useState(false);
  const pdfViewerDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = pdfViewerDialog.current;
    if (!pdfViewer || !element) return;
    if (!element.open) element.showModal();
    setPdfViewerOpen(true);
  }, [pdfViewer]);
  const [pdfExport, setPdfExport] = useState<PdfExport>();
  const [videoDialog, setVideoDialog] = useState(false);
  const pdfBusy = pdfExport?.stage === 'render' || pdfExport?.stage === 'upload' || pdfExport?.stage === 'link';
  const [shareOpen, setShareOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState<string>();
  const [manualLink, setManualLink] = useState<string>();
  const shareDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (shareOpen && !shareDialog.current?.open) shareDialog.current?.showModal();
  }, [shareOpen]);
  const [sharedWriteMissing, setSharedWriteMissing] = useState(false);
  const [selected, setSelected] = useState(sharedWritingId ?? activeWriting ?? '');
  const [draft, setDraft] = useState<Draft>();
  const [voiceLibrary, setVoiceLibrary] = useState<Portrait[]>([]);
  const narrator = narrationAvatar(voiceLibrary, draft);
  const allowedVoices = narrationVoices(narrator);
  useEffect(() => {
    const fallback = narrator?.defaultVoice;
    if (!draft || !allowedVoices || allowedVoices.includes(draft.voice) || !fallback || !isWritingVoice(fallback)) return;
    setDraft(old => old === draft ? { ...old, voice: fallback } : old);
  }, [draft, allowedVoices, narrator]);
  const [chooser, setChooser] = useState(false);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  // Every suggestion group starts open; a folded one stays folded until it is opened again.
  const defaultFolds = (): ReadonlySet<SuggestionGroup> => new Set<SuggestionGroup>();
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<SuggestionGroup>>(defaultFolds);
  const [summaryLevel, setSummaryLevel] = useState<SummaryLevel>('brief');
  const [chooserFolds, setChooserFolds] = useState<ReadonlySet<SuggestionGroup>>(defaultFolds);
  const [products, setProducts] = useState<WritingProduct[] | null>();
  const catalog = products ?? [];

  const [lengthPrefs, setLengthPrefs] = useState<Partial<Record<WritingType, WritingLength>>>({});
  const [minuteOverrides, setMinuteOverrides] = useState<Record<string, WritingLength>>({});
  useEffect(() => {
    setLengthPrefs(readLengthPrefs());
  }, []);
  function productFor(id: string) {
    return suggestions?.find(item => item.id === id)?.productId ?? writings.find(w => w.id === id)?.product?.id;
  }
  const [failedWrite, setFailedWrite] = useState('');
  const [saving, setSubmitting] = useState(false);
  const [approvalUrl, setApprovalUrl] = useState('');
  const [approvalIssue, setApprovalIssue] = useState<'expired' | 'denied'>();
  const [pilotPhase, setPilotPhase] = useState<'preparing' | 'composing'>();
  const approvalDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = approvalDialog.current;
    if (!approvalUrl || !element) return;
    element.showModal();
    return () => element.close();
  }, [approvalUrl]);
  const timingRequest = useRef<AbortController | null>(null);
  useEffect(() => () => timingRequest.current?.abort(), [endpoint]);
  const submitting = saving;
  const pilotLabel = pilotPhase && t('replay.write.' + pilotPhase, {
    assistant: assistant ? assistantNames[assistant] : 'Pilot X',
  });

  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDetailsElement>(null);
  const actions = useRef<HTMLDetailsElement>(null);
  const canCreate = canEditWriting && hasTranscript;
  // Only the embedded production replay can report these fixed, non-mutating checks.
  useEffect(() => {
    if (loading || window.parent === window) return;
    const disconnect = connectReplayChecks(recordingKey, picker, actions, canCreate);
    const check = (event: MessageEvent) => {
      if (event.source !== window.parent || !/^http:\/\/127\.0\.0\.1:5[12]9[56]$/.test(event.origin) ||
          event.data?.type !== 'pilot-check-replay' || event.data.recording !== recordingKey) return;
      const menu = picker.current;
      const original = menu?.open;
      let pickerWorks = false;
      if (menu && !original) {
        menu.open = true;
        pickerWorks = !!menu.querySelector('button:not([disabled])')?.getClientRects().length;
        menu.open = false;
      }
      const media = document.querySelector('video');
      window.parent.postMessage({
        type: 'pilot-replay-checked', recording: recordingKey,
        checks: { pickerWorks, playbackReady: !!media && media.readyState >= 1 && !media.error,
          writingAvailable: !!canCreate, savedWrites: !!menu }
      }, event.origin);
    };
    window.addEventListener('message', check);
    return () => { disconnect(); window.removeEventListener('message', check); };
  }, [loading, recordingKey, canCreate]);
  const actionMenu = useRef<HTMLDivElement>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  useLayoutEffect(() => {
    const menu = actionMenu.current;
    if (!actionsOpen || !menu) return;
    const panel = menu.closest('.' + s.panel);
    // CSS anchors the dropdown to the trigger. Only constrain it to the visible panel.
    const fitMenu = () => {
      const rect = menu.getBoundingClientRect();
      const bounds = panel?.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const left = Math.max(0, bounds?.left ?? 0);
      const bottom = Math.min(clientHeight, bounds?.bottom ?? clientHeight);
      menu.style.maxWidth = Math.max(0, Math.min(rect.right, clientWidth) - left - 8) + 'px';
      menu.style.maxHeight = Math.max(0, bottom - rect.top - 8) + 'px';
    };
    // Near the bottom of a phone screen only a sliver of the menu fits: bring it into view first.
    const room = (panel?.getBoundingClientRect().bottom ?? Infinity) - menu.getBoundingClientRect().top - 8;
    menu.style.maxHeight = Math.max(0, Math.min(room, document.documentElement.clientHeight - 160)) + 'px';
    menu.style.scrollMarginBottom = '8px';
    menu.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    fitMenu();
    const observer = new ResizeObserver(fitMenu);
    observer.observe(menu);
    if (panel) observer.observe(panel);
    window.addEventListener('resize', fitMenu);
    window.addEventListener('scroll', fitMenu, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fitMenu);
      window.removeEventListener('scroll', fitMenu, true);
    };
  }, [actionsOpen]);
  const dialogMode = draft?.mode ?? (chooser ? 'chooser' : null);
  const dialogOpen = dialogMode !== null;

  useEffect(() => {
    const element = dialog.current;
    if (!dialogOpen || !element) return;
    element.showModal();
    return () => element.close();
  }, [dialogOpen]);

  useEffect(() => {
    if (dialogMode) dialog.current?.querySelector<HTMLElement>('textarea[required], input[required], input[type=checkbox]:enabled, [data-cancel]')?.focus();
  }, [dialogMode]);

  useEffect(() => {
    function closePicker(event: PointerEvent) {
      for (const menu of [picker.current, actions.current]) {
        if (menu && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener('pointerdown', closePicker);
    return () => document.removeEventListener('pointerdown', closePicker);
  }, []);

  const pending = writings.some(item => item.status === 'GENERATING');
  const hasSavedWrite = writings.some(item => item.status !== 'FAILED');
  const transcribeFirst = canEditWriting && !hasTranscript && !transcript && (!!onGenerateTranscript || transcriptRunning);
  const groups = useMemo(() => writingEditions(writings, selected), [writings, selected]);
  const playbackDetails = useMemo(() => groups.editions.map(item => {
    const seconds = editionSeconds(item);
    const languages = narrationLanguages(item).map(lang => t('replay.write.language.' + lang));
    return { item, details: [languages.join(', '), seconds ? '≈ ' + formatClock(seconds) : null].filter(Boolean).join(' · ') };
  }), [groups.editions, t]);
  const [readingTranscript, setReadingTranscript] = useState(false);
  const showingTranscript = readingTranscript && !!transcript;
  useEffect(() => {
    if (!transcriptEnabled || !hasTranscript) setReadingTranscript(false);
  }, [transcriptEnabled, hasTranscript]);
  const current = showingTranscript ? undefined : writings.find(item => item.id === selected);
  // Board 34: an outdated-summary notice someone closed stays closed for that write on this device.
  const [outdatedHidden, setOutdatedHidden] = useState<string[]>([]);
  useEffect(() => {
    try { setOutdatedHidden(JSON.parse(localStorage.getItem(OUTDATED_HIDDEN_KEY) ?? '[]')); } catch { /* none */ }
  }, []);
  function hideOutdated(id: string) {
    const next = [...outdatedHidden.filter(item => item !== id), id].slice(-50);
    setOutdatedHidden(next);
    try { localStorage.setItem(OUTDATED_HIDDEN_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  }
  // Finish pending requests made by older clients. New improvements run entirely on the server.
  const applyingFix = useRef(new Set<string>());
  useEffect(() => {
    if (!canEditWriting) return;
    let ids: string[] = [];
    try { ids = JSON.parse(localStorage.getItem(IN_PLACE_KEY) ?? '[]'); } catch { return; }
    const forget = (id: string) => {
      try { localStorage.setItem(IN_PLACE_KEY, JSON.stringify((JSON.parse(localStorage.getItem(IN_PLACE_KEY) ?? '[]') as string[]).filter(item => item !== id))); } catch { /* none */ }
    };
    for (const id of ids) {
      const copy = writings.find(item => item.id === id);
      if (!copy) { if (!loading) forget(id); continue; }
      if (copy.status === 'FAILED') { forget(id); continue; }
      if (copy.status !== 'READY' || !copy.canApplyRepair || applyingFix.current.has(id)) continue;
      applyingFix.current.add(id);
      void authFetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, applyRepair: true, discardCopy: true }) })
        .then(response => readWritingResponse(response))
        .then(({ writings: saved, selectedId }: { writings: ReplayWriting[]; selectedId?: string }) => {
          forget(id);
          setWritings(saved);
          if (selectedId && selected === id) selectWrite(selectedId);
        })
        .catch(() => forget(id))
        .finally(() => applyingFix.current.delete(id));
    }
  }, [writings, loading, canEditWriting, endpoint, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  // Board 34: the panel opens on the meeting summary; other writes sit under "More writing".
  const [view, setView] = useState<'summary' | 'more'>('summary');
  const tab: 'summary' | 'more' | 'transcript' = showingTranscript ? 'transcript'
    : current ? (writingFamily(current) === 'summary' ? 'summary' : 'more') : view;
  const otherWrites = [...groups.sections.topics, ...groups.sections.specs];
  const video = useVideoExport(recordingKey, current?.presentation ? current.id : undefined);
  // New writes may omit portraitRef until the presentation is ready.
  const [savedAvatar, setSavedAvatar] = useState<{ id: string; ref: string; revision: number }>();
  const avatarRef = current?.status === 'GENERATING' && savedAvatar?.id === current.id
    ? savedAvatar.ref : avatarsRef(current);
  // Keep the player up to date even with Improve closed. Only the editor renders recovery actions.
  const presenter = useLipSync(recordingKey, canEditWriting && current?.presentation && avatarRef ? {
    writingId: current.id, portraitRef: avatarRef, prechecked: !!current.avatars?.length, voice: current.voice,
    editRevision: savedAvatar?.id === current.id ? savedAvatar.revision : undefined,
  } : undefined);
  const lastSelection = useRef<ReplayWriting>();
  useEffect(()=>{
    if (current) { lastSelection.current = current; return; }
    if (loading || !selected || showingTranscript) return;
    const prior = lastSelection.current;
    const replacement = prior?.id === selected && groups.entries.find(item => writingFamily(item) === writingFamily(prior));
    if (replacement) { setSelected(replacement.id); return; }
    if (sharedWritingId) return;
    setSelected(groups.entries[0]?.id ?? '');
  },[current,selected,loading,sharedWritingId,groups.entries,showingTranscript]);
  const presenting = Boolean(current && activeWriting === current.id);

  const p1Pending = current?.presentation && current.product && (current.type === 'coding' || current.type === 'testing') &&
    current.p1Spec?.status !== 'filed' && current.p1Spec?.status !== 'filing';
  const p1WriteId = canManage && p1Pending ? current.id : undefined;
  function fileSelectedSpec() {
    if (!p1WriteId) return;
    const query = new URLSearchParams({ write: p1WriteId });
    setWritings(items => items.map(item => item.id === p1WriteId ? { ...item, p1Spec: { status: 'filing', since: Date.now() } } : item));
    void authFetch(`${endpoint}/p1spec?${query}`, { method: 'POST' }).then(async response => {
      const result = response.ok ? await response.json() : null;
      setWritings(items => items.map(item => item.id === p1WriteId
        ? { ...item, p1Spec: result?.p1Spec ?? { status: 'failed' } } : item));
    }).catch(() => {
      setWritings(items => items.map(item => item.id === p1WriteId ? { ...item, p1Spec: { status: 'failed' } } : item));
    });
  }

  const selectedPresentation = current?.presentation ?? null;
  const headerTitle = playbackMeetingTitle(current, writings);
  // The write as its document: text with each screenshot at the sentence it belongs to.
  const currentDocument = useMemo(
    () => current?.presentation ? writingDocument(current, current.presentation, viewShots(reviewShots(current.presentation, recordingKey, shots))) : null,
    [current, shots, recordingKey],
  );
  const previousDocument = useMemo(
    () => current && current.status !== 'READY' && current.previous?.presentation
      ? writingDocument(current, current.previous.presentation, viewShots(reviewShots(current.previous.presentation, recordingKey, shots))) : null,
    [current, shots, recordingKey],
  );
  useEffect(() => {
    onSelectionChange(selectedPresentation ? selected : null, selectedPresentation, headerTitle, current?.type);
  }, [onSelectionChange, selected, selectedPresentation, headerTitle, current?.type]);

  const namesListener = useRef(onCorrectedNames);
  namesListener.current = onCorrectedNames;
  const meetingTitleListener = useRef(onMeetingTitle);
  meetingTitleListener.current = onMeetingTitle;
  // Ignore only requests started before a summary renamed the meeting.
  const titleRevision = useRef(0);
  const showMeetingTitle = useCallback((title: string | null | undefined, fromSummary = false) => {
    if (typeof title !== 'string' || !title) return;
    if (fromSummary) titleRevision.current++;
    meetingTitleListener.current?.(title);
  }, []);
  const load = useCallback(async (signal: AbortSignal) => {
    const revision = titleRevision.current;
    const response = await authFetch(endpoint, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Could not load AI Writes');
    const { writings: saved, corrections: names, meetingTitle, segmentTitle }: {
      writings: ReplayWriting[]; corrections?: ShownName[]; meetingTitle?: string | null; segmentTitle?: string;
    } = await response.json();
    if (!signal.aborted) {
      setWritings(saved);
      if (names) { setCorrectedNames(names); namesListener.current?.(names); }
      if (revision === titleRevision.current) showMeetingTitle(segmentTitle ?? meetingTitle);
    }
    return saved;
  }, [endpoint, showMeetingTitle]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(entries => {
      if (controller.signal.aborted) return;
      if (sharedWritingId) {
        setSharedWriteMissing(!entries.some(item => item.id === sharedWritingId));
        return;
      }
      const requested = new URLSearchParams(location.search).get('pilotWrite');
      const target = requested && entries.find(item => item.id === requested && item.status === 'READY');
      if (target) { setSelected(target.id); return; }
      const choices=writingEditions(entries).entries;
      const first = choices.find(item => item.status === 'READY') ?? choices[0];
      if (first) setSelected(value => value || first.id);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [load, sharedWritingId, reloads]);

  const hasSummary = writings.some(item => isSummaryLevel(item.type) && item.status !== 'FAILED');
  const shouldSuggest = !review && canCreate && !loading && !loadFailed && (chooser || !hasSavedWrite) && suggestions === undefined && !suggestionFailed;
  const availableSuggestions = useMemo(
    () => {
      const items = availableWritingSuggestions(suggestions ?? [], writings);
      if ((chooser || editFromChooser) && suggestions) {
        for (const w of writings) {
          if (isSummaryLevel(w.type) || w.status !== 'READY' || !w.presentation || w.sourceId || w.editionOf) continue;
          if (items.some(item => originalFor([w], item))) continue;
          // Its next version may have been changed in the Edit conversation.
          const edits = suggestionEdits[w.id];
          items.push({ id: w.id, name: edits?.name ?? w.name, description: edits?.description ?? (w.prompt || w.description), type: w.type ?? 'recap',
            productId: w.product?.id, productName: w.product?.name, minutes: w.minutes, choices: writingLengthChoices(maxCoverage, w.minutes) });
        }
      }
      const names = correctedNames.filter(item => item.kind !== 'fact' && !item.onlyPerson);
      if (!names.length) return items;
      const right = (text: string) => names.reduce((value, item) => replaceForms(value, correctionForms(item), item.after).text, text);
      return items.map(item => ({ ...item, name: right(item.name), description: right(item.description) }));
    },
    [suggestions, writings, chooser, editFromChooser, correctedNames, suggestionEdits, maxCoverage],
  );
  const summaries = (['brief', 'detail'] as const).flatMap(level => {
    const item = availableSuggestions.find(entry => entry.type === level);
    return item ? [item] : [];
  });
  function summaryOptions(editor: boolean) {
    return summaries.map(item => (
      <optgroup key={item.id} label={t('replay.write.kind.' + item.type)}>
        {editor && <option value={item.type + ':auto'}>
          {t('replay.write.kind.' + item.type)} · {t('replay.write.autoLength')}
        </option>}
        {item.choices.map(minutes => (
          <option key={minutes} value={item.type + ':' + minutes}>
            {minutes === item.minutes ? '★ ' : ''}{editor ? t('replay.write.kind.' + item.type) + ' · ' : ''}{writingLengthLabel(minutes, t, !editor)}
          </option>
        ))}
      </optgroup>
    ));
  }
  const pickedSuggestions = availableSuggestions.filter(item => pickedIds.includes(item.id));
  const needsCatalog = canCreate && draft?.mode === 'new';
  useEffect(() => {
    if (!needsCatalog) return;
    const controller = new AbortController();
    void authFetch(`${endpoint}?catalog=1`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Catalog unavailable');
      const result = await response.json();
      if (!controller.signal.aborted) setProducts(Array.isArray(result.products) ? result.products : null);
    }).catch(() => {
      if (!controller.signal.aborted) setProducts(null);
    });
    return () => controller.abort();
  }, [endpoint, needsCatalog, refresh]);
  const showingWriter = canCreate && !review && (chooser || draft?.mode === 'improve' || draft?.mode === 'new' || (!hasSavedWrite && !!suggestions));
  const checkWriters = useCallback((choice?: Assistant, launch = false) => {
    connecting.current?.controller.abort();
    const controller = new AbortController();
    setStarting(!!choice);
    const result = connectWriters(controller.signal, launch ? choice : undefined);
    connecting.current = { controller, result };
    void result.then(found => {
      if (controller.signal.aborted) return;
      setWriters(found);
      if (!choice) {
        let last = null;
        try { last = localStorage.getItem(LAST_ASSISTANT); } catch {}
        setRoute(preferredAssistant(found.routes, last));
      }
    }, () => { /* cancelled when changing assistant or closing the dialog */ }).finally(() => {
      if (controller.signal.aborted) return;
      connecting.current = undefined;
      setStarting(false);
    });
  }, []);
  useEffect(() => {
    setMeetingOnly(false);
    setPilotFailed(false);
    setWriters(undefined);
    setRoute('');
    setStarting(false);
    if (showingWriter) checkWriters();
    return () => { connecting.current?.controller.abort(); connecting.current = undefined; };
  }, [showingWriter, endpoint, checkWriters]);
  useEffect(() => {
    if (!showingWriter || !pilotUnavailable || submitting) return;
    const retry = () => checkWriters(assistant || undefined);
    window.addEventListener('focus', retry);
    return () => window.removeEventListener('focus', retry);
  }, [showingWriter, pilotUnavailable, submitting, assistant, checkWriters]);

  function selectWriter(choice: Assistant | 'meeting', retry = false) {
    setPilotFailed(false);
    setApprovalIssue(undefined);
    setRequestFailed(false);
    setShowIssues(false);
    setMeetingOnly(choice === 'meeting');
    if (choice === 'meeting' || (!retry && ready?.some(r => r.route === choice))) {
      connecting.current?.controller.abort();
      connecting.current = undefined;
      setStarting(false);
      if (choice !== 'meeting') setRoute(choice);
      return;
    }
    setRoute(choice);
    checkWriters(choice, !writers || !!writers.offline || retry && pilotFailed);
  }
  async function waitForWriter(signal: AbortSignal) {
    const pending = connecting.current;
    if (pending) {
      const found = await pending.result;
      signal.throwIfAborted();
      if (!found.routes.some(r => r.route === assistant)) throw Error('Selected assistant is unavailable');
    } else if (!selectedReady) throw Error('Check the selected assistant');
  }
  function rememberAssistant() {
    if (assistant) try { localStorage.setItem(LAST_ASSISTANT, assistant); } catch {}
  }
  async function writingPayload(input: { productId?: number; [key: string]: unknown }, mode: Draft['mode'] = 'new', onReplay?: (send: ReplayHandoff) => void) {
    const settings = input;
    const writer = writingRoute(input.type, mode, meetingOnly);
    if (writer === 'default') return settings;
    if (writer === 'meeting') return { ...settings, productId: undefined, meetingOnly: true };
    if (!assistant) throw Error('Kloud Pilot unavailable');
    // Older services cannot signal their desktop. Keep the launch in the submit gesture.
    if (mode === 'improve' && selectedReady && !starting && !writers?.desktopActivation) showWriter(assistant);
    setPilotFailed(false);
    const controller = new AbortController();
    timingRequest.current = controller;
    setApprovalIssue(undefined);
    try {
      setPilotPhase('preparing');
      await waitForWriter(controller.signal);
      const pilotDraft = await composeWithPilot(endpoint, settings, assistant, controller.signal, setApprovalUrl, undefined,
        () => setPilotPhase('composing'), onReplay);
      rememberAssistant();
      return { ...settings, pilotDraft, pilotRoute: assistant };
    } catch (error) {
      if (error instanceof PilotApprovalError) setApprovalIssue(error.reason);
      else if (!controller.signal.aborted && !(error instanceof WritingRequestError) && !(error instanceof Error && error.name === 'AbortError')) setPilotFailed(true);
      throw error;
    } finally { setApprovalUrl(''); setPilotPhase(undefined); }
  }
  // All Pilot-backed draft paths (including a single topic from a batch) own
  // their own handoff. A rejected save must release the corresponding wizard.
  async function submitWriting(input: { id: string; productId?: number; [key: string]: unknown }, mode: Draft['mode'] = 'new') {
    let handoff: ReplayHandoff | undefined;
    try {
      const payload = await writingPayload(input, mode, send => { handoff = send; });
      const response = await authFetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(handoff ? { ...payload, followReplay: true } : payload),
      });
      const saved = await readWritingResponse(response);
      handoff?.(saved.receipt, recordingReplayPath(recordingKey, saved.selectedId ?? input.id));
      return saved;
    } catch (error) {
      handoff?.();
      throw error;
    }
  }
  const proposing = draft?.custom && !draft.plans;
  const improving = draft?.mode === 'improve';
  function assistantField() {
    return <div className={s.summaryPilot}>
      <label className={s.writingProductField}>{t('replay.write.assistant')}
        <select data-assistant disabled={submitting} value={meetingOnly ? 'meeting' : assistant}
          onChange={e => selectWriter(e.target.value as Assistant | 'meeting')}>
          {!route && <option value="" disabled>{t(ready ? 'replay.write.writer.choose' : 'replay.write.checkPilot')}</option>}
          {assistantIds.map(id => {
            const match = ready?.find(r => r.route === id);
            const status = starting && id === assistant ? 'starting' : desktopUrl(id) && writers?.offline ? 'start'
              : writers?.issues[id] === 'adapter' ? 'needsAdapter' : 'check';
            return <option key={id} value={id}>{assistantNames[id]} · {match?.model ?? t('replay.write.writer.' + status)}</option>;
          })}
          <option value="meeting">{t('replay.write.meetingOnly')}</option>
        </select>
      </label>
      {draft?.mode==='improve' && assistant && <small>{t('replay.write.improveShare')}</small>}
      {!meetingOnly && <small title={t('replay.write.pilotShare')}>{t('replay.write.explore')}</small>}
      {!meetingOnly && !approvalUrl && <>
        {starting && <small role="status">{t('replay.write.writer.starting')}</small>}
        {writerIssue && writerIssue !== 'choose' && <p role="alert" className={s.writingDialogError}>{t('replay.write.writer.' + writerIssue)}</p>}
        {!improving && !proposing && pilotFailed && !writerIssue && <p role="alert" className={s.writingDialogError}>{t('replay.write.pilotRetry')}</p>}
        <div><button type="button" className={s.writingSuggestAgain} disabled={submitting || starting || !ready}
          onClick={() => { setRefresh(n => n + 1); selectWriter(assistant || 'pilot', true); }}>
          {t(!assistant && writers?.offline ? 'replay.write.writer.startCodex' : pilotUnavailable || pilotFailed ? 'replay.write.writer.retry' : 'replay.write.connect')}
        </button></div>
      </>}
      {approvalIssue && !improving && <p role="alert" className={s.writingDialogError}>{t('replay.write.approval.' + approvalIssue)}</p>}
      {analyzing && <div role="status">{t('replay.write.analyzingAreas')}</div>}
    </div>;
  }

  useEffect(() => {
    if (!shouldSuggest) return;
    const controller = new AbortController();
    authFetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recommend: true, ...(suggestAgain ? { refresh: true } : {}) }), signal: controller.signal,
    }).then(response => {
      if (!response.ok) throw new Error('Could not analyze meeting');
      return response.json();
    }).then(result => {
      if (controller.signal.aborted) return;
      setMaxCoverage(result.coverageSeconds || meetingSeconds);
      const subject = typeof result?.meetingTitle === 'string' ? result.meetingTitle : '';
      const list: WritingSuggestion[] = Array.isArray(result?.suggestions) ? result.suggestions : [];
      setSuggestions(list.filter(item => !isSpec(item) || !!item.productId || !!item.productName).map(item => {
        if (item.edited || (item.type !== 'brief' && item.type !== 'detail')) return item;
        const name = summaryCardTitle(item.name, subject) || item.name;
        return name === item.name ? item : { ...item, name };
      }));
      setSuggestedAt(typeof result?.suggestedAt === 'string' ? result.suggestedAt : undefined);
      setMinuteOverrides({});
      setSummaryLevel('brief');
      const brief = list.find(item => item.type === 'brief');
      setPickedIds(brief && !hasSummary ? [brief.id] : []);
      setSuggestAgain(false);
      showMeetingTitle(typeof result?.appliedTitle === 'string' ? result.appliedTitle : undefined, true);
    }).catch(() => {
      if (!controller.signal.aborted) setSuggestionFailed(true);
    });
    return () => controller.abort();
  }, [endpoint, shouldSuggest, suggestAgain, showMeetingTitle, hasSummary]);

  useEffect(() => {
    if (!pending || submitting) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      await load(controller.signal).catch(() => undefined);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 3500);
    }
    timer = window.setTimeout(poll, 3500);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load, pending, submitting]);

  function openTab(next: 'summary' | 'more') {
    closeActions();
    setView(next);
    const target = next === 'summary' ? groups.sections.overview[0] : otherWrites[0];
    if (target) chooseItem(target.id);
    else selectWrite('');
  }

  function openTranscript() {
    if (picker.current) picker.current.open = false;
    setReadingTranscript(true);
    onOpenTranscript();
  }

  function openChooser() {
    closeActions();
    if (picker.current) picker.current.open = false;
    setChooserFolds(defaultFolds());
    setSuggestionFailed(false);
    setSuggestions(undefined);
    setPickedIds([]);
    setFailedWrite('');
    setChooser(true);
  }

  function selectWrite(id: string) {
    setReadingTranscript(false);
    if (picker.current) picker.current.open = false;
    setSelected(id);
    setSharedWriteMissing(false);
    setChooser(false);
    setEditing(false);
    setEditFromChooser(false);
    setDraft(undefined);
    setRequestFailed(false);
  }

  function closeActions() {
    if (actions.current) {
      actions.current.open = false;
      actions.current.querySelector('summary')?.focus();
    }
  }

  function openShare() {
    closeActions();
    setCopiedLink(undefined);
    setManualLink(undefined);
    setShareOpen(true);
  }

  // A suggestion ID may already belong to a superseded edition. Publish only after generation succeeds.
  function suggestionSource(item: WritingSuggestion) {
    return originalFor(writings, item);
  }
  function actionLabel(source?: ReplayWriting) {
    return ' (' + t(source ? 'replay.write.actionImprove' : 'replay.write.actionNew') + ')';
  }
  function newWriteId(id: string, type?: WritingType) {
    return isSummaryLevel(type) || writings.some(w => w.id === id && w.status !== 'FAILED')
      ? crypto.randomUUID() : id;
  }

  function openDraft(brief?: WritingBrief & { id?: string }, item?: ReplayWriting, mode: Draft['mode'] = item?.presentation ? 'edit' : 'new', checks: ImprovementOption[] = [], type?: WritingType) {
    closeActions();
    setShowIssues(false);
    setApprovalIssue(undefined);
    if (activeWriting) onReturn();
    setRequestFailed(false);
    if (item) setChooser(false);
    const choices = mode === 'improve' && item?.presentation ? improveLengthChoices(maxCoverage, brief?.minutes) :
      suggestions?.find(row => row.id === brief?.id)?.choices ??
      writingLengthChoices(maxCoverage, brief?.minutes);
    const prompts: Instructions = {};
    if (mode === 'improve') {
      for (const area of improvementOptions) prompts[area] = area === 'other' ? '' : t(`replay.write.improvement.${area}.prompt`);
      if (!item?.presentation) {
        checks = ['other'];
        prompts.other = item?.prompt || brief?.description || '';
      } else if (canReviewProduct) checks = ['product'];
      else if (!checks.length && !isSpec(item)) {
        checks = ['visuals'];
        if (!item.lipSyncOff && (item.avatars?.some(a => !a.still) || item.portraitRef)) checks.push('avatarIntro', 'avatarClosing');
      }
    }
    const suggestion = mode === 'new' && brief && availableSuggestions.find(row => row.id === brief.id);
    const prior = suggestion && suggestionSource(suggestion);
    setDraft({
      prompts, choices, custom: mode === 'new' && !brief,
      id: prior || (mode === 'improve' && item?.presentation) ? crypto.randomUUID() : item?.id ?? (brief?.id ? newWriteId(brief.id, type) : crypto.randomUUID()),
      name: brief?.name ?? '',
      description: mode === 'improve' && item?.presentation
        ? combinePrompts(checks,prompts)
        : brief?.description ?? '',
      minutes: brief && choices.includes(brief.minutes) ? brief.minutes : 'auto',
      portraitRef: item?.avatars?.length ? null : item?.portraitRef ?? null,
      avatars: item?.avatars ?? [],
      voice: item?.voice ?? DEFAULT_WRITING_VOICE,
      language: item?.language ?? DEFAULT_WRITING_LANGUAGE,
      languages: mode === 'edit' ? groups.editions.map(editionLanguage) : undefined,
      mode,
      checks,
      type: type ?? item?.type ?? (mode === 'new' ? 'recap' : undefined),
      productId: item?.product?.id ?? (brief?.id && (type === 'coding' || type === 'testing') ? productFor(brief.id) : undefined),
      sourceId: prior ? prior.id : mode === 'improve' ? (item?.presentation ? item.id : item?.sourceId) : undefined,
    });
  }

  function openSection(item: ReplayWriting, section: NonNullable<Draft['section']>) {
    openDraft(item, item, 'edit');
    setDraft(prev => prev && { ...prev, section });
  }

  // Board 35: Edit is a conversation in this panel. It stays mounted, so it is still there on return, and what is
  // behind it is only hidden, so AI Play goes on.
  const [editing, setEditing] = useState(false);
  const [editWrite, setEditWrite] = useState<ReplayWriting>();
  if (editWrite && current?.presentation && current !== editWrite) setEditWrite(current);
  const uncertainTerms = useMemo(() =>
    [...new Set(writings.flatMap(item => item.presentation?.reviewTerms ?? []))].slice(0, 8), [writings]);
  // Before anything is written, Edit in the menu is about the suggestion that is picked.
  const menuSuggestion = !current && !hasSavedWrite && canCreate ? pickedSuggestions[0] ?? availableSuggestions[0] : undefined;
  function startEditing() {
    if (!current?.presentation) {
      if (menuSuggestion) editSuggestionWithAI(menuSuggestion);
      return;
    }
    if (actions.current) actions.current.open = false;
    setEditSuggestion(undefined);
    setEditWrite(current);
    setEditing(true);
  }
  function editSuggestionWithAI(item: WritingSuggestion) {
    if (actions.current) actions.current.open = false;
    setEditFromChooser(chooser);
    setChooser(false);
    setEditWrite(undefined);
    setEditSuggestion(item);
    setEditing(true);
  }
  // The card may have been corrected or changed since; a card that is gone keeps what it said.
  const talkSuggestion = editSuggestion && (availableSuggestions.find(item => item.id === editSuggestion.id) ?? editSuggestion);
  function changeSuggestion(id: string, plan: WritePlan) {
    setSuggestions(list => list?.map(item => item.id === id ? { ...item, name: plan.name, description: plan.description, edited: true } : item));
    setSuggestionEdits(edits => ({ ...edits, [id]: plan }));
    const item = availableSuggestions.find(entry => entry.id === id);
    if (item && item.choices.includes(plan.minutes) && plan.minutes !== chosenMinutes(item)) pickMinutes(item, plan.minutes);
  }
  function stopEditing() {
    setEditing(false);
    if (editSuggestion) {
      const { id } = editSuggestion;
      setChooser(editFromChooser);
      setEditFromChooser(false);
      requestAnimationFrame(() => requestAnimationFrame(() =>
        (document.querySelector<HTMLElement>(`[data-edit-suggestion="${id}"]`) ?? actions.current?.querySelector('summary'))?.focus()));
      return;
    }
    requestAnimationFrame(() => actions.current?.querySelector('summary')?.focus());
  }
  async function saveDetails(item: ReplayWriting, name: string, description: string) {
    try {
      const response = await authFetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, name, description, voice: item.voice ?? DEFAULT_WRITING_VOICE, portraitRef: item.portraitRef ?? null,
          languages: groups.editions.map(editionLanguage) }) });
      const { writings: saved }: { writings: ReplayWriting[] } = await readWritingResponse(response);
      setWritings(saved);
      return true;
    } catch {
      return false;
    }
  }

  function cancelDialog() {
    setReviews([]);
    if (draft && chooser) {
      setDraft(undefined);
      setRequestFailed(false);
    } else {
      setChooser(false);
      setDraft(undefined);
      setRequestFailed(false);
    }
  }

  const [analyzing,setAnalyzing] = useState(false);
  async function tailor(entry:Draft) {
    if (!assistant || submitting) return;
    const controller = new AbortController();
    timingRequest.current = controller;
    setApprovalIssue(undefined);
    setPilotFailed(false);
    setAnalyzing(true);
    setSubmitting(true);
    setRequestFailed(false);
    try {
      await waitForWriter(controller.signal);
      const result = await analyzeImprovements(endpoint,{id:entry.id,sourceId:entry.sourceId,voice:entry.voice,minutes:entry.minutes,
        language:entry.language,type:entry.type,name:entry.name,description:entry.description,areas: entry.checks, improveCurrent: entry.mode === 'improve' && !!entry.sourceId && entry.id !== entry.sourceId,prompt:entry.description},assistant,
        controller.signal,setApprovalUrl);
      const prompts = {...entry.prompts};
      for (const area of entry.checks) {
        const suggestion=result.prompts[area];
        if (!isAvatarImprovement(area) && area !== 'other' && typeof suggestion==='string' && suggestion.trim() && suggestion.length<=300 &&
            prompts[area]===t(`replay.write.improvement.${area}.prompt`)) prompts[area]=suggestion.trim();
      }
      setDraft({...entry,prompts,description:combinePrompts(entry.checks,prompts),
        proposed:entry.checks.includes('terms') && Array.isArray(result.terms) ? corrections(result.terms,result.source) : undefined});
    } catch (error) {
      if (error instanceof PilotApprovalError) setApprovalIssue(error.reason);
      else if (!controller.signal.aborted) setRequestFailed(error instanceof WritingRequestError ? error : true);
    }
    finally { setApprovalUrl(''); setSubmitting(false); setAnalyzing(false); }
  }

  async function writeTopics(entry: Draft) {
    setSubmitting(true);
    setRequestFailed(false);
    setPilotFailed(false);
    const remaining = [...(entry.plans ?? [])];
    try {
      if (!entry.plans) {
        if (entry.type !== 'coding' && entry.type !== 'recap') return;
        const response = await authFetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ analyzeTopics: true, prompt: entry.description, type: entry.type,
            productId: entry.productId && entry.productId > 0 ? entry.productId : undefined }),
        });
        if (!response.ok) throw new Error('Topic analysis failed');
        const { plans }: { plans: TopicPlan[] } = await response.json();
        if (!plans.length || plans.some(plan => plan.type !== entry.type)) throw new Error('Invalid topic plan');
        setDraft({ ...entry, plans: plans.map(plan => {
          const item = { ...plan, productId: entry.productId ?? plan.productId };
          return { ...item, selected: true, id: crypto.randomUUID(), sourceId: originalFor(writings, item)?.id };
        }) });
        return;
      }
      if (entry.type === 'coding') {
        startReviews(entry.plans.filter(item => item.selected).map(item =>
          customReview(item.id, item.name, item.prompt, item.productId, entry.minutes, item.sourceId)));
        return;
      }
      let first = '';
      for (const item of entry.plans) {
        if (!item.selected) continue;
        const { writings: saved } = await submitWriting({
            id: item.id, type: item.type, name: item.name.trim(), description: item.prompt.trim(), prompt: item.prompt.trim(),
            productId: item.productId, combinedSpec: item.type === 'coding', sourceId: item.sourceId, areas: ['other'],
            minutes: entry.minutes, voice: entry.voice, language: DEFAULT_WRITING_LANGUAGE,
          });
        setWritings(saved);
        first ||= item.id;
        remaining.splice(remaining.indexOf(item), 1);
      }
      if (first) selectWrite(first);
    } catch (error) {
      if (entry.plans) setDraft({ ...entry, plans: remaining });
      if (!(error instanceof PilotApprovalError) && !(error instanceof Error && error.name === 'AbortError')) setRequestFailed(true);
    } finally {
      setSubmitting(false);
    }
  }

  function customReview(id: string, name: string, description: string, productId: number | undefined,
    length: Draft['minutes'], sourceId?: string): ProductReview {
    const lengths = writingLengthChoices(maxCoverage);
    const minutes = length === 'auto' ? lengths.find(n => n >= 3) ?? lengths[lengths.length - 1] : length;
    return { id: sourceId ?? id, name, description, productId, type: 'coding', minutes, choices: [minutes],
      customTopic: !sourceId, initialPrompt: sourceId ? description : undefined };
  }

  async function save(entry: Draft) {
    if ((entry.mode === 'new' || entry.mode === 'improve') && isSpec(entry)) {
      startReviews([customReview(entry.id, entry.name, entry.description, entry.productId, entry.minutes, entry.sourceId)]);
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setRequestFailed(false);
    try {
      const editing = entry.mode === 'edit';
      const deleting = entry.mode === 'delete';
      const applying = entry.mode === 'apply';
      const restoring = entry.mode === 'restore';
      const { writings: saved, selectedId }: { writings: ReplayWriting[]; selectedId?: string } =
        editing || deleting || applying || restoring ? await readWritingResponse(await authFetch(endpoint, {
          method: deleting ? 'DELETE' : 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(restoring ? { id: entry.id, restoreVersion: true } : applying ? { id: entry.id, applyRepair: true } : deleting ? { id: entry.id }
            : { id: entry.id, name: entry.name, description: entry.description, voice: entry.voice, portraitRef: entry.portraitRef, avatars: entry.avatars, animatePresenter: entry.animatePresenter, languages: entry.languages, rebuildTranslation:entry.rebuildTranslation }),
        }))
          : await submitWriting({ id: entry.id, name: entry.name, description: entry.description, prompt: entry.description, minutes: entry.minutes,
              voice: entry.voice, portraitRef: entry.portraitRef, avatars: entry.avatars, language: entry.mode === 'new' ? DEFAULT_WRITING_LANGUAGE : entry.language, type: entry.type,
              combinedSpec: entry.mode === 'new' && (entry.type === 'coding' || entry.type === 'testing'), productId: entry.mode === 'new' ? entry.productId : undefined, sourceId: entry.sourceId, areas: entry.checks, improveCurrent: entry.mode === 'improve' && !!entry.sourceId && entry.id !== entry.sourceId, regenerate: entry.mode === 'regenerate' }, entry.mode);
      setWritings(saved);
      const shownRef = avatarsRef(entry);
      setSavedAvatar(previous => !deleting && shownRef
        ? { id: selectedId ?? entry.id, ref: shownRef, revision: (previous?.revision ?? 0) + 1 }
        : undefined);
      if (shownRef || avatarsRef(writings.find(w => w.id === entry.id))) {
        notifyAvatarEdit(recordingKey, deleting ? entry.id : selectedId ?? entry.id);
      }
      if (editing && selectedId && selectedId !== selected && activeWriting) onReturn();
      if (entry.mode === 'new') setPickedIds(ids => ids.filter(id => id !== entry.id));
      selectWrite(deleting ? writingEditions(saved).entries[0]?.id ?? '' : selectedId ?? entry.id);
    } catch (error) {
      if (!(error instanceof PilotApprovalError) && !(error instanceof Error && error.name === 'AbortError')) {
        setRequestFailed(error instanceof WritingRequestError ? error : true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function chosenMinutes(
    suggestion: WritingSuggestion,
    overrides: Record<string, WritingLength> = minuteOverrides,
    prefs: Partial<Record<WritingType, WritingLength>> = lengthPrefs,
  ): WritingLength {
    const choices = suggestion.choices;
    const picked = overrides[suggestion.id];
    if (picked && choices.includes(picked)) return picked;
    const remembered = prefs[suggestion.type ?? 'recap'];
    if (!isSummaryLevel(suggestion.type) && remembered && choices.includes(remembered)) return remembered;
    return choices.includes(suggestion.minutes) ? suggestion.minutes : choices[choices.length - 1];
  }

  function pickMinutes(suggestion: WritingSuggestion, minutes: WritingLength) {
    const type = suggestion.type ?? 'recap';
    setMinuteOverrides(prev => {
      const next = { ...prev, [suggestion.id]: minutes };
      for (const item of availableSuggestions) {
        if (item.id === suggestion.id || (item.type ?? 'recap') !== type || next[item.id] !== undefined) continue;
        next[item.id] = chosenMinutes(item, prev, lengthPrefs);
      }
      return next;
    });
    if (isSummaryLevel(type)) return;
    setLengthPrefs(prev => {
      const next = type === 'coding' || type === 'testing'
        ? { ...prev, coding: minutes, testing: minutes }
        : { ...prev, [type]: minutes };
      try { localStorage.setItem(LENGTH_PREF, JSON.stringify(next)); } catch { /* Ask again next time. */ }
      return next;
    });
  }

  async function generateSelected() {
    if (submitting || !pickedSuggestions.length) return;
    const specs = pickedSuggestions.filter(isSpec).map(item => {
      const source = suggestionSource(item);
      return { ...item, id: source?.id ?? item.id, minutes: chosenMinutes(item),
        productId: item.productId ?? source?.product?.id,
        ...(source && suggestionEdits[item.id] ? { initialPrompt: suggestionEdits[item.id].description } : {}) };
    });
    setFailedWrite('');
    setPilotFailed(false);
    setApprovalIssue(undefined);
    if (specs.length) startReviews(specs);
    const other = pickedSuggestions.filter(item => !isSpec(item));
    if (!other.length) return;
    setSubmitting(true);
    let firstStarted: string | undefined;
    let failed = false;
    for (const item of other.sort((a,b) => Number(isSummaryLevel(b.type)) - Number(isSummaryLevel(a.type)))) {
      try {
        const source = suggestionSource(item);
        const id = source ? crypto.randomUUID() : newWriteId(item.id, item.type);
        const { writings: saved } = await submitWriting({
            id, suggestionId: item.id, name: item.name, description: item.description, prompt: item.description,
            fromSuggestion: !isSummaryLevel(item.type) && !source && !writings.some(w => w.id === item.id && w.status === 'READY'),
            sourceId: source?.id, areas: ['other'],
            language: DEFAULT_WRITING_LANGUAGE,
            minutes: chosenMinutes(item), voice: DEFAULT_WRITING_VOICE, type: item.type ?? 'recap',
          });
        setWritings(saved);
        firstStarted ??= id;
        setPickedIds(ids => ids.filter(id => id !== item.id));
      } catch (error) {
        if (error instanceof PilotApprovalError || (error instanceof Error && error.name === 'AbortError')) {
          setSubmitting(false);
          return;
        }
        failed = true;
        setFailedWrite(item.name);
      }
    }
    setSubmitting(false);
    if (!failed && !specs.length && firstStarted) selectWrite(firstStarted);
  }

  function productField(type: 'coding' | 'testing', value: number | undefined, onChange: (id?: number) => void, related: number[] = [], compact = false) {
    const supported = catalog.filter(product => product[type]);
    supported.sort((a, b) => Number(related.includes(b.id)) - Number(related.includes(a.id)));
    return supported.length ? <label className={s.writingProductField}>
      <span className={compact ? s.visuallyHidden : undefined}>{t('replay.write.product')}</span>
      <select disabled={submitting} value={value ?? ''} title={supported.find(product => product.id === value)?.name ?? t('replay.write.autoProducts')}
        onChange={event => onChange(Number(event.target.value) || undefined)}>
        <option value="">{t('replay.write.autoProducts')}</option>
        {supported.map(product => <option key={product.id} value={product.id}>{related.includes(product.id) ? '★ ' : ''}{product.name}{product.id < 0 ? ' · Kloud Pilot' : ''}</option>)}
      </select>
      {!compact && value && value < 0 ? <small>{t('replay.write.localContext')}</small> : null}
    </label> : <p className={s.muted}>{t(products === undefined ? 'replay.write.loadingProducts' :
      products === null ? 'replay.write.catalogRetry' : 'replay.write.productsUnavailable')}</p>;
  }

  function editButton(item: WritingSuggestion) {
    return <button type="button" className={s.suggestionEdit} disabled={submitting}
      aria-label={t('replay.write.edit') + ' · ' + item.name}
      data-edit-suggestion={item.id} onClick={() => editSuggestionWithAI(item)}>
      <Pencil aria-hidden="true" size={13} />{t('replay.write.edit')}
    </button>;
  }

  function suggestionList(folded = foldedGroups, setFolded = setFoldedGroups) {
    const refreshSuggestions = <button type="button" className={s.writingSuggestAgain} disabled={submitting} onClick={() => {
            setPickedIds([]);
            setMinuteOverrides({});
            setSuggestAgain(true);
            setSuggestions(undefined);
          }}>{t('replay.write.suggestAgain')}</button>;
    if (review && chooser) return <>
      {failedWrite && <p role="alert">{failedWrite} · {t('replay.write.startFailed')}</p>}
      <SpecReview key={review.id} endpoint={endpoint} item={review}
        revise={writings.some(w=>w.id===review.id && w.status==='READY')}
        onCancel={cancelDialog} onStarted={() => {
          setPickedIds(ids => ids.filter(id => id !== review.id));
          if (reviews.length === 1) cancelDialog();
          else setReviews(queue => queue.slice(1));
        }}/></>;

    return <>
      {suggestionFailed ? <div role="alert">
        <p>{t('replay.write.analysisFailed')}</p>
        <button type="button" className={s.writingSwitch} onClick={() => setSuggestionFailed(false)}>{t('replay.write.retry')}</button>
      </div> : suggestions === undefined ? (
        <WritingProgress title={t('replay.write.analyzing')} detail={t('replay.write.analysisDetail')} pace={20000} />
      ) : availableSuggestions.length ? <>
        <div className={s.writingSuggestedBy}>
          <span title={suggestedAt ? new Date(suggestedAt).toLocaleString() : undefined}>{t('replay.write.contentLanguage')}</span>
          {refreshSuggestions}
        </div>
        {/* Suggested Topics fold only when there is more than one. Summary and engineering stay open. */}
        {SUGGESTION_GROUPS.map(({ key, types }) => {
          const group = availableSuggestions.filter(suggestion => (types as readonly WritingType[]).includes(suggestion.type ?? 'recap'));
          if (!group.length) return null;
          if (key === 'summary') {
            const active = summaries.find(item => item.type === summaryLevel) ?? summaries[0];
            if (!active || !isSummaryLevel(active.type)) return null;
            return <section key={key}>
              <div className={s.summaryHeader}>
                <h3>{t('replay.write.group.summary')}{chooser && actionLabel(suggestionSource(active))}</h3>
              </div>
              <div className={s.writingSuggestions}>
                <div className={s.writingSuggestionCard}>
                  <label className={s.writingSuggestionChoice}>
                    <input type="checkbox" disabled={submitting} checked={pickedIds.includes(active.id)}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        const owned = new Set(summaries.map(item => item.id));
                        setPickedIds(ids => {
                          const rest = ids.filter(id => !owned.has(id));
                          return checked ? [...rest, active.id] : rest;
                        });
                      }} />
                    <strong>{active.name}</strong>
                    <span className={s.writingSuggestClamp} title={active.description}>{active.description}</span>
                  </label>
                  <div className={s.suggestionFooter}>
                    {editButton(active)}
                    <span className={s.durationPicker}>
                      <span aria-hidden="true">{t('replay.write.kind.' + active.type)} · ~{writingLengthLabel(chosenMinutes(active), t)}</span>
                      <ChevronDown aria-hidden="true" />
                      <select aria-label={t('replay.write.length')} disabled={submitting}
                        value={active.type + ':' + chosenMinutes(active)}
                        onChange={event => {
                          const [level, value] = event.currentTarget.value.split(':');
                          const item = summaries.find(row => row.type === level);
                          if (!item || !isSummaryLevel(level) || !item.choices.includes(Number(value))) return;
                          setSummaryLevel(level);
                          pickMinutes(item, Number(value));
                          setPickedIds(ids => [...ids.filter(id => !summaries.some(row => row.id === id)), item.id]);
                        }}>
                        {summaryOptions(false)}
                      </select>
                    </span>
                  </div>
                </div>
              </div>
            </section>;
          }
          const canFold = group.length > 1;
          const open = !canFold || !folded.has(key);
          const foldLabel = open ? t('replay.collapseItem') : t('replay.expandItem');
          return <section key={key}>
            <h3 className={s.writingSuggestHead}>
              {canFold ? <button type="button" className={s.writingSuggestFold} aria-expanded={open} title={foldLabel}
                onClick={() => setFolded(current => {
                  const next = new Set(current);
                  if (open) next.add(key);
                  else next.delete(key);
                  return next;
                })}>
                <span>{t(`replay.write.group.${key}`)}</span>
                <svg className={open ? s.summaryChevronOpen : s.summaryChevron} width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button> : <span>{t(`replay.write.group.${key}`)}</span>}
            </h3>
            {open && <div className={s.writingSuggestions}>
              {group.map(suggestion => {
                return <div key={suggestion.id} className={s.writingSuggestionCard}>
                  <label className={s.writingSuggestionChoice}>
                    <input type="checkbox" disabled={submitting} checked={pickedIds.includes(suggestion.id)}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        setPickedIds(ids => checked ? [...ids, suggestion.id] : ids.filter(id => id !== suggestion.id));
                      }} />
                    <strong>{suggestion.name}{chooser && actionLabel(suggestionSource(suggestion))}</strong>
                    <span className={s.writingSuggestClamp} title={suggestion.description}>{suggestion.description}</span>
                  </label>
                  <div className={s.suggestionFooter}>
                    {isSpec(suggestion) && suggestion.productName && <span>{suggestion.productName}</span>}
                    {editButton(suggestion)}
                    <span className={s.durationPicker}>
                      <span aria-hidden="true">~{writingLengthLabel(chosenMinutes(suggestion), t)}</span>
                      <ChevronDown aria-hidden="true" />
                      <select aria-label={t('replay.write.length') + ' · ' + suggestion.name}
                        value={chosenMinutes(suggestion)} disabled={submitting}
                        onChange={event => pickMinutes(suggestion, Number(event.currentTarget.value))}>
                        {suggestion.choices.map(minutes => (
                          <option key={minutes} value={minutes}>
                            {minutes === suggestion.minutes ? '★ ' : ''}{writingLengthLabel(minutes, t, true)}
                          </option>
                        ))}
                      </select>
                    </span>
                  </div>
                </div>;
              })}
            </div>}
          </section>;
        })}
        {pickedSuggestions.some(item => item.type === 'recap') && <details className={s.writerSettings} open={pilotUnavailable || pilotFailed || approvalIssue || approvalUrl || (saving && assistant) ? true : undefined}>
          <summary>{t('replay.write.assistant')} · {assistant ? assistantNames[assistant] : t(meetingOnly ? 'replay.write.meetingOnly' : ready ? 'replay.write.pilotUnavailable' : 'replay.write.checkPilot')}</summary>
          {assistantField()}
        </details>}
        {!approvalUrl && <div className={s.writingSuggestActions}>
          <button type="button" className={s.writingSuggestGo} disabled={submitting || !pickedSuggestions.length || (pickedSuggestions.some(item => item.type === 'recap') && !writerReady)}
            onClick={() => void generateSelected()}>
            {saving ? (pilotLabel || t('replay.write.saving')) : pickedSuggestions.length ? t('replay.write.generateBatch', { n: pickedSuggestions.length }) : t('replay.write.generate')}
          </button>
          <button type="button" className={s.writingSwitch} disabled={submitting} onClick={() => openDraft()}>{t('replay.write.customPrompt')}</button>
          {!saving && <span className={s.writingSuggestHint} aria-live="polite">{pickedSuggestions.length
            ? t('replay.write.selectedCount', { n: pickedSuggestions.length }) : t('replay.write.chooseWrite')}</span>}
        </div>}
        {failedWrite && !pilotFailed && <p role="alert">{failedWrite} · {t('replay.write.startFailed')}</p>}
      </> : <div className={s.writingSuggestedBy}>
        <p role="status">{t(suggestions.length ? 'replay.write.covered' : 'replay.write.noSuggestions')}</p>
        {refreshSuggestions}
      </div>}
      {(!availableSuggestions.length || suggestionFailed) &&
        <button type="button" className={s.writingSwitch} disabled={submitting} onClick={() => openDraft()}>{t('replay.write.customPrompt')}</button>}
    </>;
  }

  function pdfUrl(attachmentId: number) {
    return `${resolveLiveDocBaseUrl()}/attachment/${attachmentId}?syncOnlyAnnotations=1`;
  }

  async function copyShareLink(url: string) {
    setCopiedLink(undefined);
    setManualLink(undefined);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(url);
    } catch {
      setManualLink(url);
    }
  }

  function playDocument(item: ReplayWriting, view: 'md' | 'pdf') {
    const path = writingPlayPath(recordingShareKey, item, view);
    // Older writes use the same recording route, which reads its query on mount.
    if (item.code) router.push(path);
    else window.location.assign(path);
  }

  function openPdf(pdf: NonNullable<ReplayWriting['pdf']>) {
    setPdfViewer({ name: pdf.name, url: pdfUrl(pdf.attachmentId) });
  }

  // If the user moved away while exporting, keep the attachment without interrupting their new view.
  const exportSelection = useRef<string | undefined>(undefined);
  useEffect(() => {
    exportSelection.current = selected;
    return () => { exportSelection.current = undefined; };
  }, [selected]);

  async function generatePdf(item: ReplayWriting, play = false, again = false) {
    if (pdfBusy) return;
    const setStage = (stage: PdfExport['stage']) => setPdfExport({ writingId: item.id, kind: 'pdf', stage, play });
    setStage('render');
    try {
      const query = new URLSearchParams({ write: item.id, ...(again ? { again: '1' } : {}) });
      let response = await authFetch(`${endpoint}/pdf?${query}`, { method: 'POST' });
      if (!response.ok) throw new Error('Could not generate PDF');
      if (response.headers.get('Content-Type')?.startsWith('application/pdf')) {
        const revision = response.headers.get('X-Writing-Revision');
        const meetingId = Number(response.headers.get('X-LiveDoc-Meeting'));
        const name = decodeURIComponent(response.headers.get('X-Pdf-Name') ?? 'AI Write.pdf');
        setStage('upload');
        const attachmentId = await saveWritingPdf(meetingId, name, await response.arrayBuffer());
        setStage('link');
        query.set('link', '1');
        response = await authFetch(`${endpoint}/pdf?${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ attachmentId, revision }),
        });
        if (!response.ok) throw new Error('Could not link the LiveDoc attachment');
      }
      const { pdf } = await response.json();
      if (!pdf?.attachmentId) throw new Error('Missing PDF attachment');
      setWritings(items => items.map(entry => entry.id === item.id ? { ...entry, pdf } : entry));
      setStage('done');
      if (play && exportSelection.current === item.id) playDocument(item, 'pdf');
    } catch {
      setStage('error');
    }
  }

  /** Saves the write in LiveDoc as a Markdown document: readable and editable there. */
  async function saveMarkdownDoc(item: ReplayWriting, again = false) {
    if (pdfBusy) return;
    const setStage = (stage: PdfExport['stage']) => setPdfExport({ writingId: item.id, kind: 'markdown', stage });
    setStage('render');
    try {
      const query = new URLSearchParams({ write: item.id, ...(again ? { again: '1' } : {}) });
      let response = await authFetch(`${endpoint}/markdown?${query}`, { method: 'POST' });
      if (!response.ok) throw new Error('Could not prepare the Markdown');
      if (response.headers.get('Content-Type')?.startsWith('text/markdown')) {
        const revision = response.headers.get('X-Writing-Revision');
        const meetingId = Number(response.headers.get('X-LiveDoc-Meeting'));
        const name = decodeURIComponent(response.headers.get('X-Doc-Name') ?? 'AI Write.md');
        setStage('upload');
        const attachmentId = await saveWritingPdf(meetingId, name, await response.arrayBuffer(), 'text/markdown');
        setStage('link');
        query.set('link', '1');
        response = await authFetch(`${endpoint}/markdown?${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ attachmentId, revision }),
        });
        if (!response.ok) throw new Error('Could not link the LiveDoc document');
      }
      const { markdownDoc } = await response.json();
      setWritings(items => items.map(entry => entry.id === item.id ? { ...entry, markdownDoc } : entry));
      setStage('done');
    } catch {
      setStage('error');
    }
  }

  function markdownDocUrl(attachmentId: number) {
    return `${resolveLiveDocBaseUrl()}/attachment/${attachmentId}`;
  }

  function voiceField() {
    if (!draft) return null;
    return (
      <label>{t('replay.write.voice')}
        <span className={s.writingSelect}>
          <select value={draft.voice} onChange={event => {
            const voice = event.target.value;
            if (isWritingVoice(voice)) setDraft({ ...draft, voice });
          }}>
            {(allowedVoices ?? WRITING_VOICES).map(voice => <option key={voice} value={voice}>{t(`replay.write.voice.${voice}`)}</option>)}
          </select>
          <ChevronDown aria-hidden="true" />
        </span>
      </label>
    );
  }

  if (loading && !canCreate) return (
    <div className={s.tabBody}>
      <div className={s.scroll + ' ' + s.writingContent}>
        <WritingProgress title={t('replay.write.analyzing')} detail={t('replay.write.analysisDetail')} pace={20000} />
      </div>
    </div>
  );
  if (loadFailed && !transcript) return (
    <div className={s.tabBody}>
      <p className={s.writingNotice} role="alert">{t('replay.write.loadFailed')}</p>
    </div>
  );

  const writeName = (item: ReplayWriting) => item.name || t(item.id.startsWith('legacy-') ? 'replay.write.legacyName' : 'replay.write.newTitle', { n: item.minutes });

  const original = groups.editions.find(item => !item.editionOf);
  const pickerName = (item: ReplayWriting) => isSummaryLevel(item.type) ? t('replay.write.group.summary') :
    writeName(item.id === selected && original ? original : item);
  const languageLabel = (item: ReplayWriting) => t('replay.write.language.' + editionLanguage(item));
  const pickerMeta = (item: ReplayWriting) => [
    isSummaryLevel(item.type) ? t('replay.write.kind.' + item.type) :
      item.type ? t('replay.write.type.' + item.type) : item.suggestedTopic && t('replay.write.group.engineering'),
    item.product?.name, item.id === selected && current?.presentation ? null : languageLabel(item),
    item.presentation ? t('replay.write.slideCount', { n: item.presentation.slides.length }) : null,
  ].filter(Boolean).join(' · ');
  function chooseItem(id: string) {
    if (id !== selected && activeWriting) onReturn();
    selectWrite(id);
    picker.current?.querySelector('summary')?.focus();
  }
  // A spec file can only come back to a recording whose SiMeet coding or testing spec went to Kloud Pilot.
  const usedPilot = writings.some(item => (item.type === 'coding' || item.type === 'testing') &&
    !!item.product && /^si\s*meet$/i.test(item.product.name.trim()));
  const canReviewProduct = canCreate && current?.presentation && (current.type === 'coding' || current.type === 'testing') &&
    current.product && /^si\s*meet$/i.test(current.product.name.trim());
  function reviewCurrent(entry?:Draft) {
    if (!current || !canReviewProduct) return;
    closeActions();
    setApprovalIssue(undefined);
    if (activeWriting) onReturn();
    setDraft(undefined);
    startReviews([{ ...current, initialPrompt:entry?.description,initialLanguage:entry?.language, choices: [current.minutes], productId: current.product?.id }]);
  }

  const repairOriginal = draft?.mode === 'apply' ? current?.repairOriginal ?? writings.find(item => item.id === current?.sourceId) : undefined;
  const repairSpeakers = draft?.mode === 'apply'
    ? [...new Map(current?.presentation?.slides.flatMap(slide =>
      slide.attribution ? [[slide.attribution.key, slide.attribution.name] as const] : [])).values()]
    : [];
  const live = improving && draft.checks.includes('product');
  const selectedPlans = draft?.plans?.filter(p => p.selected);
  const issue = improving ? improvementIssue(draft, {
    signedIn, canManage: canEditWriting, hasTranscript, canReviewProduct: !!canReviewProduct,
    hasPresenter: !!draft.portraitRef || draft.avatars.some(a => !a.still),
    writerReady, checking: !ready, limit: WRITING_DESCRIPTION_LIMIT,
  }) : undefined;
  const visibleIssue = showIssues ? issue : undefined;
  const feedback = !improving || submitting ? undefined : writerIssue && (showIssues || requestFailed || pilotFailed)
    ? 'writer.' + writerIssue : visibleIssue?.reason ??
    (approvalIssue ? 'approval.' + approvalIssue : pilotFailed ? 'pilotRetry' :
      requestFailed instanceof WritingRequestError ? requestFailed.reason : requestFailed ? 'startFailed' : undefined);
  const validDraft = improving ? !issue : selectedPlans
    ? selectedPlans.length > 0 && (draft?.type === 'coding' || writerReady) && selectedPlans.every(p => p.name.trim() && p.prompt.trim())
    : draft && draft.portraitRef !== '' && (draft.mode !== 'new' || draft.custom || isSpec(draft) || isSummaryLevel(draft.type) || writerReady) &&
      (draft.mode === 'delete' || draft.mode === 'apply' || draft.mode === 'restore' ||
        (draft.mode === 'edit' ? draft.languages?.length && draft.name.trim() : draft.description.trim()));
  return (
    <div className={s.tabBody} data-editing={editing || undefined}>
      {(editWrite || talkSuggestion) && <EditWithAI key={talkSuggestion?.id ?? 'writes'} recordingKey={recordingKey} hidden={!editing} writings={writings}
        write={talkSuggestion ? undefined : editWrite} suggestion={talkSuggestion && { ...talkSuggestion, minutes: chosenMinutes(talkSuggestion) }}
        onPlan={plan => talkSuggestion && changeSuggestion(talkSuggestion.id, plan)}
        onSettings={() => talkSuggestion && openDraft({ ...talkSuggestion, minutes: chosenMinutes(talkSuggestion) }, undefined, 'new', [], talkSuggestion.type)}
        labelOf={item => item.editionOf ? t('replay.edit.version', { language: t('replay.write.language.' + editionLanguage(item)) }) : writeName(item)}
        uncertain={uncertainTerms}
        onBack={stopEditing}
        onSettled={(saved, names) => { setWritings(saved); setCorrectedNames(names); onCorrectedNames?.(names); }}
        onMeetingTitle={title => showMeetingTitle(title, true)}
        onPausePlayback={() => onPausePlayback?.()} onPlayFrom={onPlayFrom}
        onImprove={request => {
          if (!editWrite) return;
          setEditing(false);
          openDraft(editWrite, editWrite, 'improve', ['other']);
          setDraft(entry => entry && { ...entry, prompts: { ...entry.prompts, other: request }, checks: ['other'],
            description: combinePrompts(['other'], { ...entry.prompts, other: request }) });
        }}
        onVoice={() => { if (!editWrite) return; setEditing(false); openSection(editWrite, 'voice'); }}
        onSaveDetails={async (name, description) => !!editWrite && saveDetails(editWrite, name, description)}
        onExportAgain={canManage ? (id, kind) => {
          const item = writings.find(entry => entry.id === id);
          if (item) void (kind === 'pdf' ? generatePdf(item, false, true) : saveMarkdownDoc(item, true));
        } : undefined}
        exported={pdfExport && { id: pdfExport.writingId, kind: pdfExport.kind,
          stage: pdfExport.stage === 'done' || pdfExport.stage === 'error' ? pdfExport.stage : 'busy' }} />}
      <dialog ref={approvalDialog} className={s.writingDialog + ' ' + s.pilotApproval}
        aria-labelledby="pilot-approval-title" aria-describedby={approvalUrl.endsWith('/inline') ? undefined : 'pilot-approval-help'}
        onCancel={event => { event.preventDefault(); timingRequest.current?.abort(); }}>
        <div className={s.writingDialogHeader}>
          <h2 id="pilot-approval-title">{t('replay.write.approvalTitle')}</h2>
          <button type="button" className={s.replayBtn} aria-label={t('replay.write.close')}
            onClick={() => timingRequest.current?.abort()}><X aria-hidden="true" /></button>
        </div>
        {approvalUrl && <ApprovalCountdown key={approvalUrl} />}
        {approvalUrl.endsWith('/inline') ? <PilotApproval url={approvalUrl} /> : <>
          <p id="pilot-approval-help">{t('replay.write.awaitApproval')}</p>
          <div className={s.writingActions}>
            <button type="button" className={s.replayBtn} onClick={() => timingRequest.current?.abort()}>{t('common.cancel')}</button>
            <a className={s.primaryBtn} href={approvalUrl || undefined} target="_blank" rel="noopener noreferrer">{t('replay.write.pilotAllow')} ↗</a>
          </div>
        </>}
      </dialog>
      {pdfViewer && <dialog ref={pdfViewerDialog} className={s.writingPdfViewer}
        aria-labelledby="writing-pdf-title" onClose={() => {
          setPdfViewerOpen(false);
          setPdfViewer(undefined);
        }}>
        <header className={s.writingPdfToolbar}>
          <Paperclip aria-hidden="true" />
          <h2 id="writing-pdf-title">{pdfViewer.name}</h2>
          <a className={s.writingPdfTool} href={pdfViewer.url} target="_blank" rel="noopener noreferrer"
            aria-label={t('replay.write.openPdfTab')} title={t('replay.write.openPdfTab')}>
            <ExternalLink aria-hidden="true" />
          </a>
          <button type="button" className={s.writingPdfTool} aria-label={t('replay.write.close')}
            title={t('replay.write.close')} onClick={() => pdfViewerDialog.current?.close()}>
            <X aria-hidden="true" />
          </button>
        </header>
        {pdfViewerOpen && (
          <iframe className={s.writingPdfFrame} src={pdfViewer.url} title={pdfViewer.name} allow="microphone" allowFullScreen />
        )}
      </dialog>}

      {!loading && hasSavedWrite && <div className={s.writePickerHeader}>
        <h2 id="ai-write-picker-label" className={s.visuallyHidden}>{t(tab === 'summary' ? 'replay.write.tabSummary' : 'replay.write.select')}</h2>
        <div role="tablist" aria-label={t('replay.write.select')} className={s.writeTabs}>
          <button type="button" role="tab" aria-selected={tab === 'summary'} onClick={() => openTab('summary')}>{t('replay.write.tabSummary')}</button>
          {transcript && <button type="button" role="tab" aria-selected={tab === 'transcript'} onClick={openTranscript}>{t('replay.tabTranscript')}</button>}
          <button type="button" role="tab" aria-selected={tab === 'more'} onClick={() => openTab('more')}>{t('replay.write.tabMore')}</button>
        </div>
      </div>}
      {!loading && hasSavedWrite && tab === 'more' && <div className={s.writeMoreHeader}>
        <button type="button" data-replay-write className={s.primaryBtn + ' ' + s.writingIconLabel + ' ' + s.writeNewBtn}
          disabled={!canCreate && signedIn}
          title={signedIn && !canEditWriting ? t('replay.write.readOnly') : undefined}
          onClick={canCreate ? openChooser : onSignIn}><Plus aria-hidden="true" /><span>{t('replay.write.newButton')}</span></button>
      </div>}
      {!loading && <div className={s.writingToolbar} data-current-write={current?.id}>
        {hasSavedWrite ? (showingTranscript || !current ? null :
          <div className={s.writingPickerField}>
          {/* Board 34: the tab already names a lone summary, so a one-item list is not shown. */}
          {(tab !== 'summary' || groups.sections.overview.length > 1) && <details ref={picker} className={s.writingPicker + ' ' + s.writingSavedPicker} onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary className={s.writingSavedTrigger} aria-labelledby="ai-write-picker-label ai-write-picker-value">
              <span id="ai-write-picker-value">
                <span className={s.writingPickerTitle}>
                  {showingTranscript ? t('replay.tabTranscript') : current ? pickerName(current) : t('replay.write.selectPlaceholder')}
                </span>
                {current && <span className={s.writingPickerMeta}>
                  {pickerMeta(current)}
                </span>}
              </span>
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className={s.writingMenu}>
              {(tab === 'summary' ? ['overview'] as const : ['topics', 'specs'] as const).map(key => {
                const items = groups.sections[key];
                if (!items.length) return null;
                const heading = t('replay.write.saved.' + key);
                return <div key={key} role="group" aria-label={heading} className={s.savedGroup}>
                  {key !== 'overview' && <div className={s.savedHeading}>
                    <span>{heading}</span><span className={s.savedCount}>{items.length}</span>
                  </div>}
                  {items.map(item => (
                    <button key={item.id} type="button" aria-current={(!showingTranscript && selected === item.id) || undefined}
                      onClick={() => chooseItem(item.id)}>
                      <span>{pickerName(item)}<small className={s.writingChoiceMeta}>{pickerMeta(item)}</small></span>
                      {item.pdf && <Paperclip role="img" aria-label={t('replay.write.pdfAttachment')} />}
                      {!showingTranscript && selected === item.id && <Check aria-hidden="true" />}
                    </button>
                  ))}
                </div>;
              })}
            </div>
          </details>}
          {current && (groups.editions.length > 0 || groups.jobs.length > 0) &&
            <div className={s.editionTags} role="group" aria-label={t('replay.write.saved.playback')}>
              {playbackDetails.map(({ item, details }) => <button key={item.id} type="button" aria-pressed={item.id === selected}
                aria-description={details} onClick={() => chooseItem(item.id)}>
                {item.id === selected && <Check aria-hidden="true" />}
                {languageLabel(item)}
                <span className={s.playbackDetails} aria-hidden="true">{details}</span>
              </button>)}
              {groups.jobs.map(item => <button key={item.id} type="button" aria-pressed={item.id === selected}
                onClick={() => chooseItem(item.id)}>{languageLabel(item)} · {t(item.status === 'FAILED' ? 'replay.write.retry' : 'replay.write.saving')}</button>)}
              {canEditWriting && current.presentation && !groups.jobs.some(item => item.status === 'GENERATING') &&
                <button type="button" className={s.manageLanguages} onClick={() => openSection(current, 'languages')}>
                  {t('replay.write.languagesButton')}
                </button>}
              <span className={s.selectedPlaybackDetails} aria-hidden="true">
                {playbackDetails.find(({ item }) => item.id === selected)?.details}
              </span>
            </div>}
          </div>
        ) : showingTranscript ? <button className={s.writingSwitch} type="button"
          onClick={() => setReadingTranscript(false)}>← {t('replay.write.suggestions')}</button>
          : <h2 className={s.suggestionsTitle}>{t(canCreate ? 'replay.write.suggestions' : 'replay.write.tab')}</h2>}
        {!showingTranscript && (current || (canManage && usedPilot) || !hasSavedWrite) && <details ref={actions} className={s.writingPicker + ' ' + s.writingActionPicker}
          onToggle={event => setActionsOpen(event.currentTarget.open)}
          onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
          <summary className={s.writingNew + ' ' + s.writingIconLabel} aria-label={t('replay.write.actions')}
            title={t('replay.write.actions')}>
            <MoreHorizontal aria-hidden="true" />
          </summary>
          <div ref={actionMenu} hidden={!actionsOpen} className={s.writingMenu + ' ' + s.writingActionMenu}>
            {/* Board 34: grouped by what a person wants to do. Improve leads and Edit follows; writing it all again comes last.
                Languages are added beside the language chips. */}
            {canEditWriting && current?.presentation && <p className={s.savedHeading}><span>{t('replay.write.menuGroupWrite')}</span></p>}
            {canEditWriting && !hasTranscript && <p className={s.muted}>{t('replay.write.noTranscript')}</p>}
            {canEditWriting && current?.presentation && (
              <button type="button" onClick={() => openDraft(current, current, 'improve')}
                title={t('replay.write.improveHint')}>
                <Sparkles aria-hidden="true" /><span>{t('replay.write.improve')}</span>
              </button>
            )}
            {canEditWriting && <button type="button" disabled={!current?.presentation && !menuSuggestion}
              onClick={startEditing}><Pencil aria-hidden="true" /><span>{t('replay.write.edit')}</span></button>}
            {canEditWriting && current?.previous && current.status !== 'GENERATING' && (
              <button type="button" onClick={() => current && openDraft(current, current, 'restore')}
                title={t('replay.write.restoreHint')}>
                <History aria-hidden="true" /><span>{t('replay.write.restoreMenu')}</span>
              </button>
            )}
            {canEditWriting && <>
              <button type="button" disabled={!current?.presentation}
                onClick={() => current && openSection(current, 'voice')}><Mic aria-hidden="true" /><span>{t('replay.write.menuVoice')}</span></button>
              {canManage && usedPilot && <>
                {restoreError && <p role="alert">{restoreError}</p>}
                <input ref={pilotFile} hidden type="file" accept=".json" onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void restorePilot(file);
                }} />
                <button type="button" disabled={restoring} onClick={() => pilotFile.current?.click()}>
                  <FileDown aria-hidden="true" /><span>{t('replay.write.restoreSpec')}</span>
                </button>
              </>}
              {current?.presentation && !current.sourceId && (
                <button type="button" disabled={!hasTranscript || current.status === 'GENERATING'}
                  onClick={() => openDraft({ ...current, description: current.prompt || current.description }, current, 'regenerate')}
                  title={t('replay.write.menuRegenerateHint')}>
                  <RefreshCw aria-hidden="true" /><span>{t('replay.write.regenerate')}</span>
                </button>
              )}
            </>}
            {current?.presentation && <>
              {canEditWriting && <hr />}
              <p className={s.savedHeading}><span>{t('replay.write.menuGroupPlay')}</span></p>
              {canEditWriting && current.status === 'READY' && <button type="button" onClick={() => {
                closeActions();
                onPausePlayback?.();
                setSmartVideoId(current.id);
              }}><Video aria-hidden="true" /><span>{t('replay.smart.title')}</span></button>}
              <button type="button" onClick={openShare}><Share2 aria-hidden="true" /><span>{t('replay.write.share')}</span></button>
              <button type="button" onClick={() => {
                closeActions();
                playDocument(current, 'md');
              }} title={t('replay.write.liveDocHint')}>
                <BookOpen aria-hidden="true" /><span>{t('replay.write.playLiveDoc')}</span>
              </button>
              {(canManage || current.pdf) && <button type="button" disabled={pdfBusy} onClick={() => {
                closeActions();
                if (current.pdf) playDocument(current, 'pdf');
                else if (canManage) void generatePdf(current, true);
              }} title={t('replay.write.pdfPlayHint')}>
                <FileDown aria-hidden="true" /><span>{t('replay.write.pdfPlay')}</span>
              </button>}
              {(canManage || video.status?.video) && <button type="button" onClick={() => {
                closeActions();
                if (canManage) setVideoDialog(true);
                else void video.fileUrl('mp4').then(url => { if (url) window.location.assign(url); });
              }} title={t('replay.video.menuHint')}>
                <Clapperboard aria-hidden="true" /><span>{t(canManage ? 'replay.video.menu' : 'replay.video.download')}</span>
              </button>}
              {canEditWriting && canManage && <button type="button" disabled={pdfBusy} onClick={() => {
                closeActions();
                if (current.markdownDoc) setPdfViewer({ name: current.markdownDoc.name, url: markdownDocUrl(current.markdownDoc.attachmentId) });
                else void saveMarkdownDoc(current);
              }}><FileDown aria-hidden="true" /><span>{t(current.markdownDoc ? 'replay.write.openMarkdownDoc' : 'replay.write.saveMarkdownDoc')}</span></button>}
              <details className={s.playSettings}>
                <summary><Settings2 aria-hidden="true" /><span>{t('replay.write.menuPlaySettings')}
                  <small>{t('replay.write.menuPlaySettingsHint')}</small></span><ChevronDown aria-hidden="true" /></summary>
                <PlayMotionMenu avatar={!!avatarsRef(current)} company={companyLook} />
              </details>
            </>}
            {!canManage && !signedIn && <><hr /><button type="button" className={s.writingSignIn}
              onClick={onSignIn}>
              {t('replay.write.signIn')}
            </button></>}
            {!canEditWriting && signedIn && <><hr /><p className={s.muted}>{t('replay.write.readOnly')}</p></>}
            {canManage && <>
              <hr />
              <button type="button" disabled={!current || current.status === 'GENERATING'}
                className={s.writingDanger} onClick={() => current && openDraft({ ...current, name: writeName(current) }, current, 'delete')}>
                <Trash2 aria-hidden="true" /><span>{t('replay.write.deleteAction')}</span></button>
            </>}

          </div>
        </details>}
      </div>}
      {sharedWriteMissing && <p className={s.writingNotice} role="status">{t('replay.write.sharedUnavailable')}</p>}
      {shareOpen && current?.presentation && <dialog ref={shareDialog} className={s.writingDialog}
        aria-labelledby="writing-share-title" onClose={() => {
          setShareOpen(false);
          actions.current?.querySelector('summary')?.focus();
        }}>
        <div className={s.writingChooser}>
          <header className={s.writingDialogHeader}>
            <h2 id="writing-share-title">{t('replay.write.shareTitle')}</h2>
            <button type="button" className={s.iconBtn} aria-label={t('replay.write.close')}
              onClick={() => shareDialog.current?.close()}><X aria-hidden="true" /></button>
          </header>
          <div className={s.writingShareLinks}>
            {([
              // One address per row: the page a person opens. A coding tool given the Markdown
              // page's address reads the file behind it.
              ['markdown', current.markdownDoc ? markdownDocUrl(current.markdownDoc.attachmentId)
                : writingSharePath(recordingShareKey, current, 'md')],
              ['playback', writingSharePath(recordingShareKey, current, 'playback')],
              ['pdfPlayback', current.pdf ? writingPlayPath(recordingShareKey, current, 'pdf') : undefined],
              ['liveDoc', current.pdf ? pdfUrl(current.pdf.attachmentId) : undefined],
              ['pdf', current.pdf ? writingSharePath(recordingShareKey, current, 'pdf') : undefined],
            ] as const).map(([kind, path]) => {
              const url = path ? new URL(path, window.location.origin).href : undefined;
              return <div key={kind} className={s.writingShareRow}>
                <div>
                  {url ? <a href={url} target="_blank" rel="noopener noreferrer">{t(`replay.write.shareLink.${kind}`)}</a>
                    : <strong>{t(`replay.write.shareLink.${kind}`)}</strong>}
                  <p>{t(kind === 'markdown' && current.markdownDoc ? 'replay.write.shareDetail.markdownDoc' : `replay.write.shareDetail.${kind}`)}</p>
                </div>
                <div className={s.writingShareButtons}>
                  <button type="button" className={s.replayBtn} disabled={!url}
                    onClick={() => { if (url) void copyShareLink(url); }}>
                    {t(url && copiedLink === url ? 'replay.write.linkCopied' : 'replay.write.copyLink')}
                  </button>
                </div>
                {url && manualLink === url && <label className={s.writingShareFallback}>
                  {t('replay.write.copyManually')}
                  <input type="url" readOnly value={url} onFocus={event => event.currentTarget.select()} />
                </label>}
              </div>;
            })}
          </div>
          {!current.markdownDoc && canManage && <div className={s.writingShareFooter}>
            <p>{t('replay.write.shareMarkdownDocUnavailable')}</p>
            <button type="button" className={s.primaryBtn} disabled={pdfBusy} onClick={() => {
              shareDialog.current?.close();
              void saveMarkdownDoc(current);
            }}>{t('replay.write.saveMarkdownDoc')}</button>
          </div>}
          {!current.pdf && <div className={s.writingShareFooter}>
            <p>{t('replay.write.sharePdfUnavailable')}</p>
            {canManage && <button type="button" className={s.replayBtn} disabled={pdfBusy} onClick={() => {
              shareDialog.current?.close();
              void generatePdf(current);
            }}>{t('replay.write.exportPdf')}</button>}
          </div>}
          <span className={s.visuallyHidden} role="status">{copiedLink ? t('replay.write.linkCopied') : ''}</span>
        </div>
      </dialog>}
      {canEditWriting && current?.presentation && current.id === smartVideoId && <SmartVideoDialog
        recordingKey={recordingKey} presentation={current.presentation} currentVoice={current.voice}
        currentRef={current.avatars?.[0]?.ref ?? current.portraitRef ?? undefined} onClose={() => setSmartVideoId('')}
        onGenerate={async (ref, voice, indices) => {
          const response = await authFetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ smartVideo: true, id: current.id, ref, voice, indices }) });
          const { writings: saved }: { writings: ReplayWriting[] } = await readWritingResponse(response);
          setWritings(saved);
          const next = avatarsRef(saved.find(w => w.id === current.id));
          setSavedAvatar(old => next ? { id: current.id, ref: next, revision: (old?.revision ?? 0) + 1 } : undefined);
          notifyAvatarEdit(recordingKey, current.id);
          setSmartVideoId('');
        }} />}
      {current && video.status && <VideoExportCard status={video.status} canManage={canManage} title={current.name || current.presentation?.title || ''}
        shareKey={recordingShareKey} writingId={current.id} fileUrl={video.fileUrl} saveToLiveDoc={video.saveToLiveDoc}
        onRestart={() => setVideoDialog(true)} onRemove={what => void video.remove(what)} />}
      {current?.presentation && videoDialog && canManage && <VideoExportDialog presentation={current.presentation} writingId={current.id} writingType={current.type} avatar={!!avatarsRef(current)} company={companyLook}
        initial={video.lastOptions ?? video.status?.video?.options ?? video.status?.job?.options} failed={video.requestFailed}
        onStart={video.start} onClose={() => setVideoDialog(false)} />}
      {current && pdfExport?.writingId === current.id && <div className={s.writingPdfStatus}>
        {pdfBusy ? <WritingProgressCard
          title={t(pdfExport.kind === 'markdown' ? 'replay.write.saveMarkdownDoc' : pdfExport.play ? 'replay.write.pdfPlay' : 'replay.write.exportPdf')}
          detail={t(pdfExport.kind === 'markdown' && pdfExport.stage !== 'upload'
            ? `replay.write.mdStage.${pdfExport.stage}` : `replay.write.pdfStage.${pdfExport.stage}`)}
          pct={{ render: 0, upload: 33, link: 67, done: 100, error: 0 }[pdfExport.stage]}
        /> : <div className={s.writingProgress}>
          {pdfExport.stage === 'done' && (pdfExport.kind === 'markdown' ? current.markdownDoc : current.pdf) ? <>
            <div className={s.writingProgressHead} role="status">
              <Check aria-hidden="true" />
              <strong>{t(pdfExport.kind === 'markdown' ? 'replay.write.mdStage.done' : 'replay.write.pdfStage.done')}</strong>
              <span className={s.writingProgressPct}>100%</span>
            </div>
            <div className={s.writingProgressTrack} aria-hidden="true"><span style={{ width: '100%' }} /></div>
            <div className={s.writingPdfStatusActions}>
              <button type="button" className={s.primaryBtn} onClick={() => {
                if (pdfExport.kind === 'markdown') {
                  if (current.markdownDoc) setPdfViewer({ name: current.markdownDoc.name, url: markdownDocUrl(current.markdownDoc.attachmentId) });
                } else if (current.pdf) playDocument(current, 'pdf');
              }}>{t(pdfExport.kind === 'markdown' ? 'replay.write.openMarkdownDoc' : 'replay.write.pdfPlay')}</button>
              <button type="button" className={s.replayBtn} onClick={() => setPdfExport(undefined)}>{t('replay.write.close')}</button>
            </div>
          </> : <>
            <p role="alert">{t(pdfExport.kind === 'markdown' ? 'replay.write.markdownDocFailed' : 'replay.write.pdfTransferFailed')}</p>
            <div className={s.writingPdfStatusActions}>
              <button type="button" className={s.primaryBtn} onClick={() => void (pdfExport.kind === 'markdown' ? saveMarkdownDoc(current) : generatePdf(current, pdfExport.play))}>{t('replay.write.retry')}</button>
              <button type="button" className={s.replayBtn} onClick={() => setPdfExport(undefined)}>{t('replay.write.close')}</button>
            </div>
          </>}
        </div>}
      </div>}

      {dialogOpen && <dialog ref={dialog} className={s.writingDialog} data-review={review ? true : undefined} data-improve={draft?.mode==='improve' || undefined} aria-labelledby="ai-write-dialog-title"
        onCancel={event => {
          event.preventDefault();
          if (!submitting) cancelDialog();
        }}>
        {chooser && !draft ? <div className={s.writingChooser}>
          <div className={s.writingDialogHeader}>
            <h2 id="ai-write-dialog-title">{review ? t('replay.write.group.engineering') : t('replay.write.chooserTitle')}</h2>
            <button type="button" className={s.replayBtn} data-cancel aria-label={t('replay.write.close')}
              disabled={submitting} onClick={cancelDialog}><X aria-hidden="true" /></button>
          </div>
          {suggestionList(chooserFolds, setChooserFolds)}
        </div> : draft && <form noValidate={improving} onSubmit={event => {
          event.preventDefault();
          if (submitting) return;
          if (issue) {
            setShowIssues(true);
            const field = issue.reason === 'chooseImprovement' ? 'input[type=checkbox]:enabled'
              : issue.reason === 'liveUnavailable' ? 'input[name=product]'
              : issue.area ? 'textarea[name="' + issue.area + '"]'
              : issue.reason === 'pilotRetry' || issue.reason === 'checkPilot' ? 'select[data-assistant]' : null;
            const target = field && event.currentTarget.querySelector<HTMLElement>(field);
            if (target) {
              target.focus({ preventScroll: true });
              target.scrollIntoView({ block: 'center' });
            }
            return;
          }
          if (validDraft) {
            if (draft.custom) void writeTopics(draft);
            else if (live) reviewCurrent(draft);
            else void save(draft);
          }
        }}>
          <div className={s.writingDialogHeader}>
            <h2 id="ai-write-dialog-title">{t(draft.custom ? 'replay.write.customPrompt' : draft.mode === 'apply' ? 'replay.write.applyRepair' : draft.mode === 'improve' ? 'replay.write.improve' : draft.mode === 'delete' ? 'replay.write.deleteTitle' : draft.mode === 'edit' && draft.section ? SECTION_TITLES[draft.section] : draft.mode === 'edit' || (draft.mode === 'new' && !draft.custom) ? 'replay.write.editTitle' : draft.mode === 'regenerate' ? 'replay.write.regenerate' : draft.mode === 'restore' ? 'replay.write.restoreTitle' : 'replay.write.newTitle')}</h2>
            <button type="button" className={s.replayBtn} aria-label={t('replay.write.close')} disabled={submitting}
              onClick={cancelDialog}><X aria-hidden="true" /></button>
          </div>
          <fieldset className={s.writingFields} disabled={submitting}>
            {draft.plans ? <>
              <strong>{t('replay.write.reviewPrompts')}</strong>
              {draft.plans.map(item => {
                const update = (patch: Partial<typeof item>) => setDraft({ ...draft,
                  plans: draft.plans?.map(row => row.id === item.id ? { ...row, ...patch } : row) });
                const source = writings.find(w => w.id === item.sourceId);
                const product = catalog.find(p => p.id === item.productId);
                return <section key={item.id} className={s.writingSuggestionCard}>
                  <label className={s.writingSuggestionChoice}>
                    <input type="checkbox" checked={item.selected} onChange={e => update({ selected: e.target.checked })} />
                    <strong>{t(item.type === 'coding' ? 'replay.write.group.engineering' : 'replay.write.meetingTopic')}
                      {actionLabel(source)}{product && ' · ' + product.name}</strong>
                  </label>
                  {item.summary && <small>{item.summary}</small>}
                  {source && <small>{source.name}</small>}
                  <label>{t('replay.write.name')}
                    <input maxLength={WRITING_NAME_LIMIT} value={item.name} onChange={e => update({ name: e.target.value })} />
                  </label>
                  <label>{t('replay.write.aiPrompt')}
                    <textarea rows={5} maxLength={WRITING_DESCRIPTION_LIMIT} value={item.prompt} onChange={e => update({ prompt: e.target.value })} />
                  </label>
                </section>;
              })}
            </> : <>
            {draft.mode === 'apply' ? <>
              <p className={s.writingDeleteNote}>{t('replay.write.applyRepairConfirm', {
                name: repairOriginal ? writeName(repairOriginal) : '',
              })}</p>
              {repairSpeakers.length > 0 && <p className={s.muted}>
                {t('replay.write.repairSpeakerCount', { n: repairSpeakers.length })}{' '}{repairSpeakers.join(', ')}
              </p>}
              <details open>
                <summary>{t('replay.write.reviewRepairedPassages')}</summary>
                <ol className={s.writingRepairPreview}>
                  {current?.presentation?.slides.map((slide, index) => (
                    <li key={index}><strong>{slide.title}</strong><p>{slide.narration}</p></li>
                  ))}
                </ol>
              </details>
              {repairOriginal?.presentation && <details>
                <summary>{t('replay.write.reviewOriginalPassages')}</summary>
                <ol className={s.writingRepairPreview}>
                  {repairOriginal.presentation.slides.map((slide, index) => (
                    <li key={index}><strong>{slide.title}</strong><p>{slide.narration}</p></li>
                  ))}
                </ol>
              </details>}
              {Boolean(current?.presentation?.reviewTerms?.length) && <div>
                <strong>{t('replay.write.reviewTerms')}</strong>
                <ul>{current?.presentation?.reviewTerms?.map(term => <li key={term}>{term}</li>)}</ul>
              </div>}
            </> : draft.mode === 'restore' ? <p className={s.writingDeleteNote}>
              {t('replay.write.restoreConfirm', { time: current?.previous ? new Date(current.previous.at).toLocaleString() : '' })}
            </p> : draft.mode === 'delete' ? <p className={s.writingDeleteNote}>
              {t('replay.write.deleteConfirm', { name: draft.name })}
            </p> : draft.mode === 'improve' ? <>
              {!isSpec(draft) && <p className={s.muted}>{t('replay.write.improveInPlaceHint')}</p>}
              <strong className={s.improveSubject}>{current?.name}</strong>
              {canEditWriting && current?.presentation && draft.sourceId === current.id && <>
                {presenter.status && <LipSyncLine status={presenter.status}
                  onRetry={presenter.retry} onForce={presenter.force} onChangePhoto={() => openSection(current, 'voice')} />}
                {!!current.presentation.reviewTerms?.length && <details className={s.writingReview}>
                  <summary>{t('replay.write.reviewTerms')} · {current.presentation.reviewTerms.length}</summary>
                  <ul>{current.presentation.reviewTerms.map(term => <li key={term}>{term}</li>)}</ul>
                </details>}
                {!!current.presentation.termCorrections?.length && <details className={s.writingReview}>
                  <summary>{t('replay.write.corrected',{n:current.presentation.termCorrections.length})}</summary>
                  {current.presentation.termCorrections.map(pair=><p key={pair.before}>{pair.before} → {pair.after}</p>)}
                </details>}
              </>}
              <div className={s.writingChecks}>
                {improvementOptions.map(area => {
                  if (isAvatarImprovement(area) && isSpec(draft)) return null;
                  if (area==='product' && draft.type!=='coding' && draft.type!=='testing') return null;
                  const checked=draft.checks.includes(area);
                  const unavailable=area==='product' && !canReviewProduct;
                  const label=t(`replay.write.improvement.${area}`);
                  const update=(checks:ImprovementOption[], prompts:Instructions)=>setDraft({...draft,checks,prompts,
                    description:combinePrompts(checks,prompts), proposed:area==='terms'?undefined:draft.proposed});
                  return <div key={area} className={s.improveCard} data-selected={checked}>
                    <label>
                      <input type="checkbox" name={area} disabled={unavailable && !checked} checked={checked} onChange={e=>update(
                        e.target.checked?[...draft.checks,area]:draft.checks.filter(k=>k!==area),draft.prompts!)} />
                      <span>{label}</span>
                      {area==='terms' && draft.proposed && <small role="status">{t('replay.write.termCount',{n:draft.proposed.length})}</small>}
                    </label>
                    {unavailable && <small>{t('replay.write.liveUnavailable')}</small>}
                    {area === 'avatarIntro' || (area === 'avatarClosing' && !checked) ? <small>{draft.prompts?.[area]}</small> : checked && <>
                      {area==='terms' && draft.proposed?.map(pair=><small key={pair.before}>{pair.before} → {pair.after}</small>)}
                      <textarea name={area} aria-label={label+' · '+t('replay.write.improvementPrompt')} rows={3}
                        aria-invalid={visibleIssue?.area === area || undefined}
                        aria-describedby={visibleIssue?.area === area ? issueId : undefined}
                        maxLength={WRITING_DESCRIPTION_LIMIT} required value={draft.prompts?.[area]??''}
                        placeholder={t('replay.write.improvementHint')}
                        onChange={e=>update(draft.checks,{...draft.prompts,[area]:e.target.value})}/>
                      {area==='speakers' && <label className={s.writingComingSoon}>
                        <input type="checkbox" disabled/><span>{t('replay.write.improvement.shared')}</span>
                      </label>}
                    </>}
                  </div>;
                })}
              </div>
              {!visibleIssue && draft.description.length>WRITING_DESCRIPTION_LIMIT && <small role="alert">{t('replay.write.tooLong')}</small>}
              <label>{t('replay.write.length')}
                <span className={s.writingSelect}>
                  <select value={draft.minutes} onChange={event => {
                    const minutes = event.target.value === 'auto' ? 'auto' : Number(event.target.value);
                    if (minutes === 'auto' || isWritingLength(minutes)) setDraft({ ...draft, minutes });
                  }}>
                    <option value="auto">{t('replay.write.autoLength')}</option>
                    {(draft.choices ?? writingLengthChoices(maxCoverage)).map(minutes => <option key={minutes} value={minutes}>{writingLengthLabel(minutes, t)}</option>)}
                  </select>
                  <ChevronDown aria-hidden="true" />
                </span>
              </label>
              {canCreate && assistantField()}
              {assistant && draft.checks.some(k=>k!=='other') && <button type="button" className={s.replayBtn}
                disabled={!draft.description || draft.description.length>WRITING_DESCRIPTION_LIMIT} onClick={()=>tailor(draft)}>
                {t(analyzing?'replay.write.analyzingAreas':'replay.write.tailor')}</button>}
            </> : draft.mode === 'edit' ? <>
              {(!draft.section || draft.section === 'name') && <><label>{t('replay.write.name')}
                <input required maxLength={WRITING_NAME_LIMIT} value={draft.name}
                  onChange={event => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label>{t('replay.write.description')}
                <textarea rows={2} maxLength={WRITING_DESCRIPTION_LIMIT} value={draft.description}
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
              </label></>}
              {(!draft.section || draft.section === 'voice') && voiceField()}
            </> : <>
              {draft.mode === 'new' && <>
                {draft.custom ? <label>{t('replay.write.writingType')}
                  <select value={draft.type} onChange={event => {
                    const type = event.currentTarget.value;
                    if (type === 'recap' || type === 'coding')
                      setDraft({ ...draft, type, productId: undefined });
                  }}>
                    <option value="recap">{t('replay.write.meetingTopic')}</option>
                    <option value="coding">{t('replay.write.group.engineering')}</option>
                  </select>
                </label> : <>
                  <strong>{t(isSummaryLevel(draft.type) ? 'replay.write.group.summary' :
                    draft.type === 'recap' ? 'replay.write.meetingTopic' : 'replay.write.group.engineering')}
                  </strong>
                  <label>{t('replay.write.name')}
                    <input required maxLength={WRITING_NAME_LIMIT} value={draft.name}
                      onChange={event => setDraft({ ...draft, name: event.target.value })} />
                  </label>
                </>}
                {(draft.type === 'coding' || draft.type === 'testing') &&
                  productField(draft.type, draft.productId, productId => setDraft({ ...draft, productId,
                    sourceId: originalFor(writings, { ...draft, productId })?.id }))}
              </>}
              <label>{t(draft.custom ? 'replay.write.topicRequest' : 'replay.write.prompt')}
                <textarea required rows={4} maxLength={WRITING_DESCRIPTION_LIMIT} value={draft.description}
                  placeholder={t(!draft.custom ? 'replay.write.promptExample' : draft.type === 'coding' ? 'replay.write.specExample' : 'replay.write.topicExample')}
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
              </label>
              <div className={s.writingSettings}>
                <label>{t('replay.write.length')}
                  <span className={s.writingSelect}>
                    {draft.mode === 'new' && isSummaryLevel(draft.type) && summaries.length ? (
                      <select value={draft.type + ':' + draft.minutes} onChange={event => {
                        const [level, value] = event.currentTarget.value.split(':');
                        const item = summaries.find(row => row.type === level);
                        const minutes = value === 'auto' ? 'auto' : Number(value);
                        if (!item || !isSummaryLevel(level) || (minutes !== 'auto' && !item.choices.includes(minutes))) return;
                        const previous = summaries.find(row => row.type === draft.type);
                        setDraft({ ...draft, type: level, minutes, choices: item.choices,
                          name: draft.name === previous?.name ? item.name : draft.name,
                          description: draft.description === previous?.description ? item.description : draft.description });
                      }}>
                        {summaryOptions(true)}
                      </select>
                    ) : <select value={draft.minutes} onChange={event => {
                      const minutes = event.target.value === 'auto' ? 'auto' : Number(event.target.value);
                      if (minutes === 'auto' || isWritingLength(minutes)) setDraft({ ...draft, minutes });
                    }}>
                      <option value="auto">{t('replay.write.autoLength')}</option>
                      {(draft.choices ?? writingLengthChoices(maxCoverage)).map(minutes => <option key={minutes} value={minutes}>{writingLengthLabel(minutes, t)}</option>)}
                    </select>}
                    <ChevronDown aria-hidden="true" />
                  </span>
                </label>
                {draft.mode !== 'regenerate' && voiceField()}
              </div>
              {/* Board 34: Regenerate asks only for length and extra direction; voice, avatar and language stay as they are. */}
              {draft.mode === 'regenerate' && <p className={s.muted}>{t('replay.write.regenerateReplaces')}</p>}
            </>}
            {((draft.mode === 'edit' && (!draft.section || draft.section === 'voice')) || (draft.mode === 'new' && !draft.custom) || draft.mode === 'regenerate' || (draft.mode === 'improve' && !isSpec(draft))) &&
              <WritingAvatarPicker onLibrary={setVoiceLibrary} recordingKey={recordingKey} key={draft.id} speakers={speakers}
                value={{ avatars: draft.avatars, portraitRef: draft.portraitRef ?? null }} onChange={(choice, voice) => setDraft(old => old && {
                  ...old, ...choice,
                  voice: voice && isWritingVoice(voice) && (old.mode === 'edit' || old.mode === 'new' || old.mode === 'improve') ? voice : old.voice,
                })} />}
            {draft.mode === 'edit' && (!draft.section || draft.section === 'voice') && avatarsRef(draft) &&
              <label className={s.rebuildTranslation}>
                <input type="checkbox" checked={draft.animatePresenter ?? !current?.lipSyncOff}
                  onChange={event => setDraft({ ...draft, animatePresenter: event.target.checked })} />
                <span>{t('replay.write.animatePresenter')}</span>
              </label>}
            {draft.mode === 'edit' && (!draft.section || draft.section === 'languages') && current?.editionOf && draft.languages?.includes(editionLanguage(current)) && (
              <label className={s.rebuildTranslation}><input type="checkbox" checked={!!draft.rebuildTranslation}
                onChange={e => setDraft({...draft, rebuildTranslation:e.target.checked})} /><span>{t('replay.write.rebuildTranslation', {language:languageLabel(current)})}</span></label>
            )}
            {draft.mode === 'edit' ? (!draft.section || draft.section === 'languages') && <PlaybackLanguages languages={draft.languages ?? []}
              onChange={languages => setDraft({ ...draft, languages })} /> : draft.mode === 'new' && (
              <label>{t('replay.write.language')}
                <input readOnly value={t('replay.write.language.auto')} />
              </label>
            )}
            </>}
            {draft.mode === 'new' && !proposing && draft.type === 'recap' && assistantField()}
          </fieldset>
          {!improving && requestFailed && !pilotFailed && <p className={s.writingDialogError} role="alert">
            {t(draft.custom && !draft.plans ? 'replay.write.planFailed' : draft.mode === 'apply' ? 'replay.write.applyRepairFailed' : draft.mode === 'delete' ? 'replay.write.deleteFailed' : draft.mode === 'edit' ? 'replay.write.saveFailed' :
              requestFailed instanceof WritingRequestError ? 'replay.write.' + requestFailed.reason : 'replay.write.startFailed')}
          </p>}
          {!approvalUrl && <div className={s.writingActions}>
            {feedback && <div className={s.improveFeedback} id={issueId} role="alert">
              <span>{t('replay.write.' + feedback, {
                area: visibleIssue?.area ? t('replay.write.improvement.' + visibleIssue.area) : '',
              })}</span>
              {(feedback === 'signInRequired' || feedback === 'readOnly') &&
                <button type="button" className={s.writingSwitch} onClick={onSignIn}>{t('nav.signIn')}</button>}
            </div>}
            {improving && pilotLabel && <div className={s.pilotWorking} role="status">
              <span className={s.writingProgressOrb} aria-hidden="true" />{pilotLabel}
              {assistant && desktopUrl(assistant) && <button type="button" className={s.writingSuggestAgain}
                onClick={() => showWriter(assistant)}>{t('replay.write.showPilot')}</button>}
            </div>}
            <button type="button" className={s.replayBtn} data-cancel disabled={submitting && !analyzing && !(improving && pilotPhase)}
              onClick={() => analyzing || pilotPhase ? timingRequest.current?.abort() : cancelDialog()}>{t('replay.write.cancel')}</button>
            {draft.plans && <button type="button" className={s.replayBtn} disabled={submitting}
              onClick={() => { setRequestFailed(false); setDraft({ ...draft, plans: undefined }); }}>{t('replay.write.editRequest')}</button>}
            {!(improving && pilotLabel) && <button type="submit" className={draft.mode === 'delete' ? s.writingDeleteButton : s.primaryBtn}
              aria-describedby={feedback ? issueId : undefined}
              disabled={submitting || (!improving && !validDraft)}>
              {pilotLabel || t(draft.custom && !draft.plans ? saving ? 'replay.write.analyzing' : 'replay.write.analyzeTopics' : saving ? 'replay.write.saving' : draft.mode === 'apply' ? 'replay.write.applyRepair' : draft.mode === 'delete' ? 'replay.write.delete' : draft.mode === 'regenerate' ? 'replay.write.regenerate' : draft.mode === 'restore' ? 'replay.write.restoreAction' : draft.mode === 'edit' ? 'replay.write.save' : draft.mode === 'improve' ? live ? 'replay.write.continueReview' : 'replay.write.fixInPlace' : 'replay.write.generate')}
            </button>}
          </div>}
        </form>}
      </dialog>}

      {showingTranscript ? transcript : current?.presentation ? (
        <div className={s.scroll + ' ' + s.writingContent}>
          {/* AI Play leads the write, right under its language and Share row, so it is seen before the text. */}
          {presenting ? <>
            <div className={s.writingPlayRow}>
              {/* SmartPlay mounts its AI Play / Pause button here, beside how long it plays. */}
              <div ref={playbackHostRef} className={s.writingPlayHost} />
              {canReviewProduct && !chooser && <button type="button" className={s.replayBtn + ' ' + s.writingIconLabel}
                onClick={() => reviewCurrent()}><Scan aria-hidden="true" /><span>{t('replay.write.reviewProduct')}</span></button>}
              <span className={s.muted} title={t('replay.write.voiceSelected', { voice: t(`replay.write.voice.${current.voice}`) })}>{playLength(current.presentation, t)}</span>
            </div>
          </> : (
            <div className={s.writingPlayRow}>
              <button type="button" className={s.primaryBtn + ' ' + s.writingIconLabel} onClick={() => {
                if (current.presentation) onSmartPlay(current.id, current.presentation);
              }}><Play aria-hidden="true" /><span>{t('replay.write.aiPlay')}</span></button>
              {canReviewProduct && !chooser && <button type="button" className={s.replayBtn + ' ' + s.writingIconLabel}
                onClick={() => reviewCurrent()}><Scan aria-hidden="true" /><span>{t('replay.write.reviewProduct')}</span></button>}
              <span className={s.muted} title={t('replay.write.voiceSelected', { voice: t(`replay.write.voice.${current.voice}`) })}>{playLength(current.presentation, t)}</span>
            </div>
          )}
          {/* Board 34: a summary written by older rules says so, with the way to rewrite it right here. */}
          {canEditWriting && isSummaryLevel(current.type) && !current.editionOf && !current.sourceId &&
            (current.presentation.summaryRules ?? 0) < SUMMARY_RULES && !outdatedHidden.includes(current.id) && hasTranscript &&
            <div className={s.writingOutdated} role="status">
              <Sparkles aria-hidden="true" />
              <span>{t('replay.write.outdated')}</span>
              <button type="button" className={s.primaryBtn}
                onClick={() => openDraft({ ...current, description: current.prompt || current.description }, current, 'regenerate')}>
                {t('replay.write.regenerate')}</button>
              <button type="button" className={s.iconBtn} aria-label={t('replay.write.close')} title={t('replay.write.close')}
                onClick={() => hideOutdated(current.id)}><X aria-hidden="true" /></button>
            </div>}
          {/* The type is in the write picker above; only the product and its spec filing stay here */}
          {current.type && current.product && <dl className={s.writingProps}>
            {current.product && <><dt>{t('replay.write.prop.product')}</dt><dd>{current.product.name}</dd></>}
            {(current.type === 'coding' || current.type === 'testing') && current.product && <>
              <dt>{t('replay.write.p1Spec.label')}</dt>
              <dd role="status">{current.p1Spec?.status === 'filed' ? <>
                <strong className={s.writingP1Item}>#{current.p1Spec.itemId}</strong>
                {' '}{t('replay.write.p1Spec.item', { folder: current.p1Spec.folderName })}
                {current.p1Spec.month && ` (${current.p1Spec.month.slice(0, 4)}-${current.p1Spec.month.slice(4)})`}
                {current.p1Spec.pdfMissing && <small>{t('replay.write.p1Spec.pdfMissing')}</small>}
                {current.p1Spec.reason && <small>{t('replay.write.p1Spec.nextMonth', { reason: current.p1Spec.reason })}</small>}
              </> : !current.p1Spec ? t('replay.write.p1Spec.none')
                : current.p1Spec.status === 'failed' && current.p1Spec.reason
                  ? `${t('replay.write.p1Spec.failed')} ${current.p1Spec.reason}`
                  : t(`replay.write.p1Spec.${current.p1Spec.status}`)}
                {p1WriteId && <button type="button" className={s.writingSwitch} onClick={fileSelectedSpec}>{t('replay.write.fileP1')}</button>}</dd>
            </>}
          </dl>}
          {current.presentation?.writingAssistant && assistantIds.includes(current.presentation.writingAssistant) &&
            <span className={s.muted}><Sparkles size={14} aria-hidden="true" /> {assistantNames[current.presentation.writingAssistant]}</span>}
          {current.description && <p className={s.muted}>{sentenceCase(current.description, current.presentation.language)}</p>}
          {current.pdf && <div className={s.writingPdfAttachment}>
            <button type="button" className={s.replayBtn + ' ' + s.writingIconLabel} onClick={() => {
              if (current.pdf) openPdf(current.pdf);
            }}>
              <Paperclip aria-hidden="true" /><span>{current.pdf.name}</span>
            </button>
          </div>}
          {canEditWriting && current.canApplyRepair && <button type="button" className={s.replayBtn + ' ' + s.writingIconLabel}
            disabled={!current.repairOriginal && !writings.some(item => item.id === current.sourceId && item.presentation)}
            onClick={() => openDraft(current, current, 'apply')}>
            <Check aria-hidden="true" /><span>{t('replay.write.applyRepair')}</span>
          </button>}
          {presenting ? (
            <div ref={scriptHostRef} className={s.smartScript} aria-label={t('replay.write.script')} />
          ) : currentDocument && <WritingDocumentView recordingKey={recordingKey} doc={currentDocument} images="thumbnail" onSeek={onSeek} />}
          <p className={s.muted}>{t('replay.aiNote')}</p>
        </div>
      ) : current?.status === 'GENERATING' ? (
        <div className={s.writingContent + (previousDocument ? ' ' + s.scroll : '')}>
          <WritingProgress
            title={current.name ? t('replay.write.generating', { name: current.name }) : t('replay.write.writing')}
            detail={t(previousDocument ? 'replay.write.generatingKeepsPrevious' : 'replay.write.generatingDetail')}
            pace={90000}
          />
          {/* Board 34 (G3): the version being replaced stays readable until the new one is ready. */}
          {previousDocument && <div className={s.previousVersion}>
            <p className={s.muted}>{t('replay.write.previousVersion')}</p>
            <WritingDocumentView recordingKey={recordingKey} doc={previousDocument} images="thumbnail" onSeek={onSeek} />
          </div>}
        </div>
      ) : (
        <div className={s.scroll + ' ' + s.writingContent}>
          {/* Board 24: a manager with no transcript yet gets the one step that unlocks AI Write, right here. */}
          {!loading && !loadFailed && !hasSavedWrite && !current && transcribeFirst ? (
            <div className={s.writingEmpty}>
              <span className={s.writingEmptyIcon}><AlignLeft aria-hidden="true" /></span>
              <h3>{t('replay.write.transcriptFirst')}</h3>
              <p>{t('replay.write.transcriptFirstHint')}</p>
              <button type="button" className={s.writingSuggestGo} disabled={transcriptRunning} onClick={onGenerateTranscript}>
                {t(transcriptRunning ? 'replay.transcribeRunning' : 'replay.transcribeOpen')}
              </button>
            </div>
          ) : !loading && !loadFailed && !hasSavedWrite && !canCreate && !current && (
            <div className={s.writingEmpty}>
              <span className={s.writingEmptyIcon}><Sparkles aria-hidden="true" /></span>
              <h3>{t('replay.write.emptyTitle')}</h3>
              <p>{t(hasTranscript ? 'replay.write.emptyViewer' : canEditWriting ? 'replay.write.noTranscript' : 'replay.write.emptyNoTranscript')}</p>
            </div>
          )}
          {!loading && !hasSavedWrite && transcriptEnabled && !(transcribeFirst && !loadFailed && !current) && (
            <button type="button" className={s.writingSuggestionCard + ' ' + s.transcriptSuggestion}
              disabled={!transcript && !onGenerateTranscript} onClick={transcript ? openTranscript : onGenerateTranscript}>
              <strong>{t('replay.tabTranscript')}</strong>
              {transcript ? <ArrowUpRight size={16} aria-hidden /> :
                <span>{t(transcriptRunning ? 'replay.transcribeRunning' : onGenerateTranscript ? 'replay.transcribeOpen' : 'replay.noTranscript')}</span>}
            </button>
          )}
          {loadFailed && <div className={s.writingEmpty} role="alert">
            <span className={s.writingEmptyIcon} data-tone="error"><X aria-hidden="true" /></span>
            <h3>{t('replay.write.loadFailed')}</h3>
            <p>{t('replay.write.loadFailedHint')}</p>
            <button type="button" className={s.writingSwitch} onClick={() => {
              setLoadFailed(false);
              setLoading(true);
              setReloads(n => n + 1);
            }}>{t('replay.write.retry')}</button>
          </div>}
          {current?.status === 'FAILED' && <div className={s.writingFailed} role="alert">
            <h3>{current.name ? t('replay.write.failedNamed', { name: writeName(current) }) : t('replay.write.failed')}</h3>
            <p>{current.failure ? t('replay.write.failure.' + current.failure) + ' ' : ''}{t('replay.write.failureSafe')}</p>
            {canCreate && <button type="button" className={s.writingSuggestGo}
              onClick={() => openDraft({ ...current, name: writeName(current) }, current, current.sourceId ? 'improve' : 'new')}>{t('replay.write.retry')}</button>}
            {canEditWriting && current.previous && <button type="button" className={s.replayBtn}
              onClick={() => openDraft(current, current, 'restore')}>{t('replay.write.restoreMenu')}</button>}
          </div>}
          {!loading && !loadFailed && hasSavedWrite && !current && tab !== 'transcript' && (
            <div className={s.writingEmpty}>
              <span className={s.writingEmptyIcon}><Sparkles aria-hidden="true" /></span>
              <h3>{t(tab === 'summary' ? 'replay.write.noSummaryYet' : 'replay.write.noMoreYet')}</h3>
              <p>{t(tab === 'summary' ? 'replay.write.noSummaryYetHint' : 'replay.write.noMoreYetHint')}</p>
              {tab === 'summary' && canCreate && <button type="button" className={s.writingSuggestGo} onClick={openChooser}>
                {t('replay.write.newButton')}</button>}
            </div>
          )}
          {canCreate && !hasSavedWrite && !loadFailed ? (
            !chooser && !draft && suggestionList()
          ) : null}
        </div>
      )}
    </div>
  );
}

/** How long AI Play runs, in seconds when under a minute; older writes have no stored seconds per slide. */
function playLength(presentation: MeetingPresentation, t: ReturnType<typeof useI18n>['t']): string {
  const seconds = presentation.slides.reduce((sum, slide) =>
    sum + (Number.isFinite(slide.seconds) ? slide.seconds : slideSeconds(slide)), 0);
  return seconds < 55 ? t('replay.write.estimateSeconds', { n: Math.max(1, Math.round(seconds)) })
    : t('replay.write.playLength', { n: Math.max(1, Math.round(seconds / 60)) });
}
