import { describe, expect, it } from 'vitest';
import { safeReplayNext, writingSharePath } from '../recordingReplayPath';
import { writingPlayPath } from '../writingPlayPath';

describe('AI Write playback links', () => {
  const id = 'acc57e33-d6c5-4056-aabd-36134df26f18';
  const code = 'Ab3_-'.repeat(4) + 'xy';
  for (const write of [{ id, code }, { id }]) {
    it('separates PDF playback from download and preserves both through sign-in for ' + ('code' in write ? 'short' : 'legacy') + ' links', () => {
      const file = writingSharePath('meeting', write, 'pdf');
      const player = writingPlayPath('meeting', write, 'pdf');
      expect(player).toBe(file + '&play=1');
      expect(safeReplayNext(player)).toBe(player);
      expect(safeReplayNext(file)).toBe(file);
      expect(safeReplayNext(player + '&next=//evil.example')).toBeNull();
      expect(safeReplayNext(player + '&play=1')).toBeNull();
      const doc = writingPlayPath('meeting', write, 'md');
      expect(safeReplayNext(doc)).toBe(doc);
      expect(new URL(doc, 'https://example.org').searchParams.get('play')).toBe('1');
    });
  }
});
