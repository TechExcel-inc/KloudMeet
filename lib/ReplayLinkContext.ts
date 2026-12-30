import { createContext } from 'react';
import type { WritingReplayView } from '@/lib/recordingReplayPath';

/** What the replay page shows when it was opened from an AI Write's short address. */
export interface ReplayLink {
  code: string;
  recordingKey: string;
  writingId: string;
  view: WritingReplayView;
}

export const ReplayLinkContext = createContext<ReplayLink | null>(null);
