import { describe, expect, it } from 'vitest';
import { cleanNote, parseMarks } from '@/lib/writingMarks';

describe('cleanNote (board 30)', () => {
  it('keeps a short line', () => {
    expect(cleanNote('Click here after the meeting', 'Recording entry')).toBe('Click here after the meeting');
  });

  it('caps CJK at 16 characters and others at 40', () => {
    expect(cleanNote('会议结束后点这里就能直接回看整场会议的录制内容', '录制入口')).toBe('会议结束后点这里就能直接回看整…');
    expect(Array.from(cleanNote('a'.repeat(60), 'x'))).toHaveLength(40);
  });

  it('drops a note that only repeats the label, and non-text', () => {
    expect(cleanNote(' recording  ENTRY ', 'Recording entry')).toBe('');
    expect(cleanNote(42, 'x')).toBe('');
    expect(cleanNote('two\nlines', 'x')).toBe('two lines');
  });
});

describe('parseMarks keeps the note', () => {
  it('only on labelled marks', () => {
    const marks = parseMarks({ marks: [
      { shape: 'ellipse', points: [0.1, 0.1, 0.3, 0.3], label: '录制入口', note: '会议结束后点这里回看', line: 0 },
      { shape: 'rect', points: [0.4, 0.4, 0.6, 0.6], note: 'no label', line: 1 },
    ] }, 2);
    expect(marks[0].note).toBe('会议结束后点这里回看');
    expect(marks[1].note).toBeUndefined();
  });
});
