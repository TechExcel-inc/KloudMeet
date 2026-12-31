import { describe, expect, it } from 'vitest';
import { tintCaption } from '../captionTint';

describe('tintCaption', () => {
  it('leaves text plain when no label matches', () => {
    expect(tintCaption('Open the menu', [{ label: 'Share', color: '#f00' }])).toEqual([
      { text: 'Open the menu' },
    ]);
  });

  it('tints the words that match a label, ignoring case', () => {
    expect(
      tintCaption('Click the recording entry to start', [{ label: 'Recording entry', color: '#f00' }]),
    ).toEqual([
      { text: 'Click the ' },
      { text: 'recording entry', color: '#f00' },
      { text: ' to start' },
    ]);
  });

  it('prefers the longer label and never overlaps', () => {
    const parts = tintCaption('Recording entry here', [
      { label: 'Recording', color: '#00f' },
      { label: 'Recording entry', color: '#f00' },
    ]);
    expect(parts).toEqual([{ text: 'Recording entry', color: '#f00' }, { text: ' here' }]);
  });

  it('ignores drawings without a label', () => {
    expect(tintCaption('Done', [{ color: '#0f0' }])).toEqual([{ text: 'Done' }]);
  });
});
