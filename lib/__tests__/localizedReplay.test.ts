import { expect, it, vi } from 'vitest';
import { localizeReplay, needsTranslation } from '../localizedReplay';
import { buildReplayWriting } from '../replayWriting';
import { topicPage } from '../topicPage';
import { passageCue } from '../replayScenes';

const original = buildReplayWriting(
  { sections: [{ title: '证书配置', text: '证书已经更换。请检查设置。' }] },
  [],
  '证书',
  true,
  'zh',
)!;
Object.assign(original.slides[0], {
  seconds: 22,
  startSec: 4,
  endSec: 28,
  sourceLineIds: [10],
  visualCues: [
    { sec: 5, shot: 4, box: [0, 0.1, 0.8, 0.9], phrase: '证书已经更换' },
    { sec: 22, page: 6, phrase: '检查设置' },
  ],
});
const section = {
  index: 0,
  title: 'Certificate renewal',
  text: 'The certificate was renewed. Check the settings.',
  visualPhrases: ['certificate was renewed', 'Check the settings'],
  cues: ['certificate was renewed', 'Check the settings'],
};
const result = {
  raw: { title: 'System updates', description: 'A certificate was renewed.', sections: [section] },
};

it('rebuilds the illustrated page, voice duration and cue words while preserving evidence', async () => {
  const { presentation: p } = await localizeReplay(original, '', 'en', [], async () => result);
  const slide = p.slides[0];
  expect(slide.seconds).not.toBe(22);
  expect(slide).toMatchObject({ startSec: 4, endSec: 28, sourceLineIds: [10] });
  expect(topicPage(slide)?.points).toEqual(section.visualPhrases);
  expect(
    passageCue(slide.visualCues, slide.narration, 0.1, 'The certificate was renewed.'),
  ).toMatchObject({ shot: 4, box: [0, 0.1, 0.8, 0.9], sec: 5 });
  expect(passageCue(slide.visualCues, slide.narration, 0.7, 'Check the settings.')).toMatchObject({
    page: 6,
    sec: 22,
    phrase: 'Check the settings',
  });
  expect(JSON.stringify(p)).not.toContain('设置');
  expect(original.slides[0].visualCues?.[1].phrase).toBe('检查设置');
});

it('detects mislabeled English and retries a copied script before publication', async () => {
  expect(needsTranslation({ ...original, language: 'en' })).toBe(true);
  const generate = vi
    .fn()
    .mockResolvedValueOnce({
      raw: { ...result.raw, sections: [{ ...section, text: original.slides[0].narration }] },
    })
    .mockResolvedValueOnce(result);
  const localized = await localizeReplay(original, '', 'en', [], generate);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(localized.presentation.title).toBe('System updates');
});
it('rejects missing sections even when the headline is translated', async () => {
  await expect(
    localizeReplay(original, '', 'en', [], async () => ({ raw: { ...result.raw, sections: [] } })),
  ).rejects.toThrow();
});

it('keeps ambiguous handoffs for review without inventing tasks in the new voice or highlights', async () => {
  const source = {
    ...original,
    slides: [{ ...original.slides[0], todos: ['下一个交尾', '检查设置'] }],
  };
  const translated = { ...section, todos: [null, 'Check the settings'] };
  const { presentation } = await localizeReplay(source, '', 'en', [], async () => ({
    raw: { ...result.raw, sections: [translated] },
  }));
  expect(presentation.reviewTerms).toContain('下一个交尾');
  expect(presentation.slides[0].todos).toEqual(['Check the settings']);
  expect(source.slides[0].todos).toHaveLength(2);
});

it('keeps omitted actions for review and keeps attendee identifiers out of translation requests', async () => {
  const source = {
    ...original,
    slides: [
      {
        ...original.slides[0],
        todos: ['下一位'],
        narration: 'Alex 提到测试',
        nameMentions: [{ key: 'member:987', start: 0, end: 4 }],
      },
    ],
  };
  const { presentation } = await localizeReplay(source, '', 'en', [], async (_, input) => {
    expect(input).not.toContain('member:987');
    expect(input).toContain('[[speaker:person1]]');
    return result;
  });
  expect(presentation.reviewTerms).toContain('下一位');
});
