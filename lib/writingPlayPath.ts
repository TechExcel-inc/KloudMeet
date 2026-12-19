import { writingSharePath } from './recordingReplayPath';

/** Keep the plain PDF link as a download page. Playback links open the corresponding document player. */
export function writingPlayPath(recordingKey: string, writing: { id: string; code?: string }, format: 'md' | 'pdf') {
  const path = writingSharePath(recordingKey, writing, format);
  return path + (path.includes('?') ? '&' : '?') + 'play=1';
}
