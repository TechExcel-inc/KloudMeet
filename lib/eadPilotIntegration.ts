import type { WritingProduct } from '@/lib/replayWriting';

export const EAD_PILOT_WEB_ORIGIN = 'https://eadfm.com';
export const EAD_PILOT_WEB_URL = EAD_PILOT_WEB_ORIGIN;

export type EadPilotSetupState =
  | { status: 'serverUpdate' | 'signIn' | 'unavailable'; webUrl: string }
  | { status: 'connected'; webUrl: string; plan: { id: number; name: string } | null; productCount: number; products?: WritingProduct[] };

export function eadPilotWorkspacePath(recordingKey?: string, writingId?: string): string {
  if (!recordingKey) return '/ead-pilot';
  const query = new URLSearchParams({ recording: recordingKey });
  if (writingId) query.set('write', writingId);
  return `/ead-pilot?${query}`;
}

export type EadPilotMapNode = {
  id: number;
  name: string;
  description: string;
  children: EadPilotMapNode[];
};
