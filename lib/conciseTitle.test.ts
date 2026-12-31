import { describe, expect, it } from 'vitest';
import { conciseTitle } from './replayWriting';

describe('short titles', () => {
  it('never cuts an English word in half', () => {
    const wide = '\u4e00'.repeat(11);
    expect(conciseTitle(`${wide} OnlyOffice ${wide.slice(0, 3)}Markdown`)).toBe(`${wide} OnlyOffice ${wide.slice(0, 3)}Markdown`);
    expect(conciseTitle(`Fix ${'x'.repeat(60)}`)).toBe('Fix');
    expect(conciseTitle('Fix the export dialog now please')).toBe('Fix the export dialog');
    expect(conciseTitle('\u4e00'.repeat(40))).toHaveLength(16);
  });
});
