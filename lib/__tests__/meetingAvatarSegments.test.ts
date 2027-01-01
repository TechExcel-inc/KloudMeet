import { expect, it } from 'vitest';
import { readMoments } from '../avatarMoments';
import { addAvatarSegments, leadPresenter } from '../meetingAvatarSegments';
import { showReplayCover } from '../openingFrame';
import { improvementIssue, improvementOptions } from '../writingImprovements';
import type { MeetingPresentation } from '../meetingPresentation';

const guest = { name: 'Jo', key: 'guest', ref: 'one' };
const host = { name: 'Alex', key: 'host', ref: 'two' };
const meeting: MeetingPresentation = {
  language: 'en', title: 'Launch readiness', version: 1, speakers: ['Jo', 'Alex'], meetingSeconds: 30,
  slides: [{ title: 'Testing', kind: 'topic', speaker: 'Alex', attribution: host,
    narration: 'The release passed testing.', seconds: 5, quote: null, startSec: 3, endSec: 12,
    bullets: [], importance: 4, decisions: ['Testing is complete'], todos: ['Review the launch date'] }],
};

it('offers both options just before Other, and requires a video avatar only if requested', () => {
  expect(improvementOptions.slice(-3)).toEqual(['avatarIntro', 'avatarClosing', 'other']);
  const context = { signedIn: true, canManage: true, hasTranscript: true, canReviewProduct: false,
    hasPresenter: false, writerReady: true, checking: false, limit: 500 };
  expect(improvementIssue({ checks: ['avatarIntro'] }, context)?.reason).toBe('choosePresenter');
  expect(improvementIssue({ checks: ['other'], prompts: { other: 'Check facts' } }, context)).toBeUndefined();
});

it('uses an assigned lead speaker, leaves the source untouched, and plays both halves on short writes', () => {
  expect(leadPresenter(meeting.slides, [guest, host])).toEqual(host);
  const { slides, avatarPlan } = addAvatarSegments(meeting, { intro: true, closing: true }, host, {});
  expect(meeting.slides).toHaveLength(1);
  expect(slides[1]).toBe(meeting.slides[0]);
  expect(slides[0].narration).toContain(meeting.title);
  expect(slides[2].narration).toContain('Testing is complete');
  expect(slides[2].narration).toContain('Review the launch date');
  expect(showReplayCover(0, slides[0], 0, 0)).toBe(false);
  expect(readMoments(avatarPlan, slides, [guest, host])).toEqual(avatarPlan);
  expect(readMoments(avatarPlan, slides, [guest])).toBeNull();
  for (const index of [0, 2]) {
    expect(slides[index]).toMatchObject({ attribution: null, startSec: null, endSec: null, quote: null });
    expect(slides[index].sourceLineIds).toBeUndefined();
  }
});

it('replaces, disables and localizes each segment independently without inventing an action', () => {
  const initial = addAvatarSegments(meeting, { intro: true, closing: false }, host, { intro: 'Welcome to launch planning.' });
  expect(initial.avatarPlan.map(m => m.index)).toEqual([0]);
  const revised = addAvatarSegments({ ...meeting, language: 'zh', slides: [initial.slides[0], {
    ...meeting.slides[0], todos: [], decisions: ['已完成测试'],
  }] }, { intro: false, closing: true }, host, { closing: '无依据的内容'.repeat(50) });
  expect(revised.avatarPlan.map(m => m.index)).toEqual([1]);
  expect(revised.slides[1].narration).toBe('已完成测试。');
  const disabled = addAvatarSegments({ ...meeting, slides: revised.slides }, { intro: false, closing: false }, host, {});
  expect(disabled.slides).toHaveLength(1);
  expect(disabled.avatarPlan).toEqual([]);
});

it('preserves an opening and two distinct lead speaker turns on a short recap', async () => {
  const { closingCredits } = await import('../ClosingPoster');
  const { slides, avatarPlan } = addAvatarSegments(meeting, { intro: true, closing: true, duet: true }, host,
    { closing: 'Testing is complete.', next: 'We will review the launch date.' }, guest);
  expect(slides.slice(-2).map(slide => slide.speaker)).toEqual(['Alex', 'Jo']);
  expect(avatarPlan.map(moment => moment.index)).toEqual([0, 2, 3]);
  expect(readMoments(avatarPlan, slides, [guest, host])).toEqual(avatarPlan);
  const moments = avatarPlan.map(moment => ({ ...moment, ref: moment.key }));
  const picture = { url: 'portrait' } as import('../avatarMoments').PlayAvatar;
  expect(closingCredits(slides, moments, { host: picture, guest: {...picture, url: 'guest'} })).toEqual([
    { url: 'portrait', names: ['Alex'] }, { url: 'guest', names: ['Jo'] },
  ]);
  expect(closingCredits(slides, moments.map(m => ({...m, ref:'shared'})), { shared: picture }))
    .toEqual([{ url: 'portrait', names: ['Alex', 'Jo'] }]);
  expect(closingCredits(slides, moments, {})).toEqual([]);
});

it('never repeats a closing line or adds an unassigned speaker', () => {
  for (const [partner, next] of [[guest, 'Testing is complete!'], [undefined, 'Next step.'], [guest, '']] as const) {
    const { slides } = addAvatarSegments(meeting, { intro: false, closing: true }, host,
      { closing: 'Testing is complete.', next }, partner);
    expect(slides.filter(s => s.avatarSegment)).toHaveLength(1);
  }
});

it('spaces topic clips independently of both closing presenters, with slides kept visible', async () => {
  const { topicPresenters } = await import('../meetingAvatarSegments');
  const topics = Array.from({ length: 8 }, (_, i) => ({
    ...meeting.slides[0], seconds: 16, attribution: i === 4 ? guest : host,
    presenterUse: ({ 1: 'full', 4: 'half', 6: 'full' } as const)[i as 1|4|6],
    workflow: i === 1 ? ['Review','Approve'] : undefined,
  }));
  const { slides, avatarPlan } = addAvatarSegments({ ...meeting, slides: topics },
    { intro: true, closing: true }, host, { closing: 'Ready.', next: 'Review the plan.' }, guest);
  const body = topicPresenters(slides, [host, guest]);
  expect(body.map(m => [m.index,m.use,m.key])).toEqual([[2,'window','host'],[5,'half','guest'],[7,'full','host']]);
  expect(body.every(m => m.resolution === '720p')).toBe(true);
  const all = [...body, ...avatarPlan].sort((a, b) => a.index - b.index);
  expect(readMoments(all, slides, [host, guest])).toEqual(all);
  expect(topicPresenters(topics.map(slide => ({ ...slide, preferRecording: true })), [host])).toEqual([]);
  expect(topicPresenters(topics, [])).toEqual([]);
  expect(topicPresenters(topics.map(slide => ({ ...slide, attribution: null })), [host])).toEqual([]);
});
