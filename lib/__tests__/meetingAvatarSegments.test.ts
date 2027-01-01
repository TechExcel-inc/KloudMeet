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
