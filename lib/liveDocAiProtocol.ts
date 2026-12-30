export const LIVE_DOC_AI_CHANNEL = 'kloud-livedoc-ai' as const;
export const LIVE_DOC_AI_VERSION = 1 as const;

export type LiveDocAiTab = 'file' | 'summary' | 'transcript';
export type LiveDocAiPickerKind = 'space' | 'favorite';
export type LiveDocAiSummaryPhase = 'idle' | 'loading' | 'ready' | 'error';

export interface LiveDocAiDocument {
  pageNumber?: number;
  pageText?: string;
  itemId: number;
  attachmentId: number;
  title: string;
  fileName: string;
  fileImg: string;
  fileType: number;
  isCurrent: boolean;
}

export interface LiveDocAiTranscriptItem {
  id: string | number;
  captionTime: number | string;
  captionContent: string;
  userName: string;
  pageNumber?: number;
  attachmentId?: number;
  /** HH:mm:ss，与 /meetingDetail 的 text[].time 对齐 */
  time?: string;
}

/**
 * SkyMeet → LiveDoc：`summary.generate` 的 payload。
 * `captions` 与 `meeting_caption/list_with_voice` 的 `data.captions` 同形。
 * 有内容时插件应直接用，不再请求 list_with_voice；不传或空则走原接口。
 */
export interface LiveDocAiSummaryGeneratePayload {
  detailLevel: 0 | 2;
  language: 'en' | 'cn';
  captions?: LiveDocAiTranscriptItem[];
}

export interface LiveDocAiPickerItem {
  id: number;
  title: string;
  fileName: string;
  date: string;
  fileType: string;
  selected: boolean;
}

export interface LiveDocAiPickerOption {
  id: number;
  name: string;
}

export interface LiveDocAiState {
  ready: boolean;
  activeTab: LiveDocAiTab;
  documents: {
    items: LiveDocAiDocument[];
    currentItemId: number;
    /** False or missing: this identity can't browse company spaces, so the panel doesn't offer them */
    companySpaceAllowed?: boolean;
    upload: {
      active: boolean;
      percent: number;
      fileName: string;
      /** document.uploadLocal with an uploadId gets a Kloud-LiveDocAiUploadResult (LiveDoc from 10-28 on) */
      reportsResults?: boolean;
    };
    annotation: {
      enabled: boolean;
      canToggle: boolean;
    };
  };
  summary: {
    phase: LiveDocAiSummaryPhase;
    templateTitle: string;
    title: string;
    roadmap: Array<{
      title: string;
      time: string;
      summary: string;
      isActive: boolean;
    }>;
    progress: number;
    error: string;
  };
  transcript: {
    items: LiveDocAiTranscriptItem[];
    selfUserName: string;
    loading: boolean;
    error: string;
  };
  picker: {
    kind: LiveDocAiPickerKind | null;
    open: boolean;
    loading: boolean;
    search: string;
    page: number;
    total: number;
    items: LiveDocAiPickerItem[];
    teams: LiveDocAiPickerOption[];
    spaces: LiveDocAiPickerOption[];
    selectedTeamId: number;
    selectedSpaceId: number;
  };
}

interface LiveDocAiEnvelope {
  channel: typeof LIVE_DOC_AI_CHANNEL;
  version: typeof LIVE_DOC_AI_VERSION;
  sessionId: string;
}

export interface LiveDocAiSubscribeMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiSubscribe';
}

export interface LiveDocAiUnsubscribeMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiUnsubscribe';
}

export interface LiveDocAiActionMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiAction';
  requestId: string;
  action: string;
  payload: Record<string, unknown>;
}

export interface LiveDocAiSnapshotMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiSnapshot';
  revision: number;
  state: LiveDocAiState;
}

export interface LiveDocAiActionResultMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiActionResult';
  requestId: string;
  ok: boolean;
  error?: string;
}

/** Why LiveDoc did not add a file; busy = another upload held the pipeline, so try again later */
export type LiveDocAiUploadFailReason =
  | 'busy'
  | 'tooLarge'
  | 'unsupported'
  | 'convert'
  | 'network'
  | 'cancelled'
  | 'notSaved'
  | 'unknown';

/** How one `document.uploadLocal` with an uploadId ended */
export interface LiveDocAiUploadResultMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiUploadResult';
  uploadId: string;
  fileName: string;
  /** duplicate: the same file is already in the meeting */
  status: 'added' | 'duplicate' | 'failed';
  itemId: number;
  attachmentId?: number;
  reason: LiveDocAiUploadFailReason | '';
}

/** Optional, from LiveDoc versions that report it: how far a standalone upload has got (board 27a) */
export interface LiveDocAiUploadProgressMessage extends LiveDocAiEnvelope {
  type: 'Kloud-LiveDocAiUploadProgress';
  uploadId: string;
  loaded: number;
  total: number;
}

export type LiveDocAiInboundMessage =
  | LiveDocAiSnapshotMessage
  | LiveDocAiActionResultMessage
  | LiveDocAiUploadResultMessage
  | LiveDocAiUploadProgressMessage;

export type LiveDocAiOutboundMessage =
  | LiveDocAiSubscribeMessage
  | LiveDocAiUnsubscribeMessage
  | LiveDocAiActionMessage;

export function isLiveDocAiInboundMessage(value: unknown): value is LiveDocAiInboundMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<LiveDocAiInboundMessage>;
  return (
    message.channel === LIVE_DOC_AI_CHANNEL &&
    message.version === LIVE_DOC_AI_VERSION &&
    typeof message.sessionId === 'string' &&
    (message.type === 'Kloud-LiveDocAiSnapshot' ||
      message.type === 'Kloud-LiveDocAiActionResult' ||
      message.type === 'Kloud-LiveDocAiUploadResult' ||
      message.type === 'Kloud-LiveDocAiUploadProgress')
  );
}
