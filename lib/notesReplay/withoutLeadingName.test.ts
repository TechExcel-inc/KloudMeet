import { describe, expect, it } from 'vitest';
import { withoutLeadingName } from './captions';

describe('withoutLeadingName', () => {
  it('drops a speaker name the line already starts with', () => {
    expect(withoutLeadingName('tierenz asks about the list', ['tierenz'])).toBe('asks about the list');
    expect(withoutLeadingName('Tierenz: asks first', ['tierenz'])).toBe('asks first');
    // Full-width comma and colon, as in Chinese narration
    expect(withoutLeadingName('xiaoyu\uFF0Cexplains', ['tierenz', 'xiaoyu'])).toBe('explains');
    expect(withoutLeadingName('xiaoyu\uFF1Aexplains', ['xiaoyu'])).toBe('explains');
  });

  it('keeps text that only starts with the same letters', () => {
    expect(withoutLeadingName('tierenzo said', ['tierenz'])).toBe('tierenzo said');
    expect(withoutLeadingName('asks tierenz', ['tierenz'])).toBe('asks tierenz');
  });
});
