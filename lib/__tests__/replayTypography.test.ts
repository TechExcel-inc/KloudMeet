import { expect, it } from 'vitest';
import { displayPhrases, displayTopic, sentenceCase } from '../replayTypography';
import { activePoint, topicPage } from '../topicPage';
import { replayScript } from '../replayScript';

it('capitalizes English sentence starts and list fragments without title casing', () => {
  expect(sentenceCase('david configured logs. jiawei ran tests! “done?” yes.', 'en-US')).toBe(
    'David configured logs. Jiawei ran tests! “Done?” Yes.',
  );
  expect(sentenceCase('reviewed Pone web features', 'en')).toBe('Reviewed Pone web features');
  expect(sentenceCase('done. next.', 'en')).toBe('Done. Next.');
  expect(sentenceCase('iPhone and eBay. macOS works. api_key stays.', 'en')).toBe(
    'iPhone and eBay. macOS works. api_key stays.',
  );
  expect(sentenceCase('xiaoyu 汇报：今天更新了 CloudCN。', 'zh')).toBe(
    'xiaoyu 汇报：今天更新了 CloudCN。',
  );
});

it('keeps timed source phrases intact while displaying capitalized points', () => {
  const narration = 'jiawei reviewed system adjustments and helped make changes.';
  const page = topicPage({
    title: 'progress',
    narration,
    speaker: null,
    visualPhrases: ['reviewed system adjustments', 'helped make changes'],
  })!;
  expect(displayTopic(page, 'en').points).toEqual([
    'Reviewed system adjustments',
    'Helped make changes',
  ]);
  expect(activePoint(page, narration, narration.length)).toBe(1);
  expect(page.points[1]).toBe('helped make changes');
});

it('does not capitalize arbitrary mid-sentence caption breaks or change offsets', () => {
  const narration =
    'jiawei reviewed system adjustments with colleagues and helped make changes. jiawei also tested Pone web features with the team.';
  const { phrases } = replayScript({ narration });
  const labels = displayPhrases(narration, phrases, 'en');
  expect(labels.length).toBeGreaterThan(2);
  expect(labels.join('')).toBe(narration.replace(/jiawei/g, 'Jiawei'));
  expect(labels.map((l) => l.length)).toEqual(phrases.map((p) => p.text.length));
});
