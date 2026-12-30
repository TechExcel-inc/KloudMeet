import { corrections, type Correction } from './writingImprovements';
import {
  slideSeconds,
  type MeetingPresentation,
  type PresentationSlide,
} from './meetingPresentation';
import { sentences } from './writingDocument';
import { parseMarks, type WritingMark, type WritingMarks } from './writingMarks';
import type { ShareShot } from './shareShot';

export type EvidenceLine = { id: number; sec: number; text: string };
export type SpecScene = {
  title: string;
  sourceId: number;
  shot: number;
  observation: string;
  change: string;
  test: string;
  marks: WritingMark[];
};
export type SpecDraft = { termCorrections?: Correction[]; language: 'en' | 'zh' | 'ja' | 'ko'; scenes: SpecScene[] };
export type ReviewBrief = {
  topic: string;
  description: string;
  existingSpec?: string;
  existingWriteId?: string;
  depth?: 'brief' | 'detailed';
  context?: string;
  productId: number;
  source: string;
  minutes: number;
  lines: EvidenceLine[];
};

function field(value: unknown, limit = 600) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw Error('Review the scene text.');
  return value.trim().replace(/\s+/g, ' ');
}
export function validateDraft(raw: unknown, lines: EvidenceLine[], count: number, prior = ''): SpecDraft {
  const draft = raw as SpecDraft;
  if (
    !draft ||
    !['zh', 'en', 'ko', 'ja'].includes(draft.language) ||
    !Array.isArray(draft.scenes) ||
    !draft.scenes.length ||
    draft.scenes.length > 10
  )
    throw Error('Invalid scene list.');
  return {
    language: draft.language,
    ...(Array.isArray(draft.termCorrections) ? {termCorrections: corrections(draft.termCorrections,
      [prior,...lines.map(l=>l.text)].join('\n'),draft.scenes.map(s=>[s?.title,s?.observation,s?.change,s?.test].join(' ')).join('\n'))} : {}),
    scenes: draft.scenes.map((s) => {
      if (
        !s ||
        !lines.some((l) => l.id === s.sourceId) ||
        !Number.isInteger(s.shot) ||
        s.shot < 0 ||
        s.shot >= count
      )
        throw Error('Missing transcript or screenshot evidence. Retry the draft.');
      const marks = parseMarks(
        {
          marks: Array.isArray(s.marks)
            ? s.marks.filter(
                (m) =>
                  m &&
                  Number.isInteger(m.line) &&
                  m.line >= 0 &&
                  m.line <= 2 &&
                  Array.isArray(m.points) &&
                  m.points.every((p) => p >= 0 && p <= 1),
              )
            : [],
        },
        3,
      ).slice(0, 3);
      return {
        title: field(s.title, 160),
        observation: field(s.observation),
        change: field(s.change),
        test: field(s.test),
        shot: s.shot,
        sourceId: s.sourceId,
        marks,
      };
    }),
  };
}
export function specPresentation(
  draft: SpecDraft,
  lines: EvidenceLine[],
  ids: number[],
  title: string,
  meetingSeconds: number,
) {
  const aiMarks: WritingMarks = { version: 2, revision: '', source: 'ai', shots: {}, sections: {} };
  const slides = draft.scenes.map((s, i): PresentationSlide => {
    const sec = lines.find((l) => l.id === s.sourceId)!.sec;
    const parts = [s.observation, s.change, s.test];
    const key = String(ids[i]);
    const narration = parts.join('\n');
    const marks = s.marks.map((mark) => ({
      ...mark,
      line: parts.slice(0, mark.line).reduce((n, t) => n + sentences(t).length, 0),
    }));
    aiMarks.shots[key] = { section: i, marks, ink: [], summary: s.observation };
    aiMarks.sections[i] = sentences(narration).map(() => ({ shot: key }));
    const slide = {
      kind: 'topic' as const,
      title: s.title,
      narration,
      bullets: [],
      speaker: null,
      quote: null,
      startSec: sec,
      endSec: sec + 1,
      sourceLineIds: [s.sourceId],
      specShotId: ids[i],
      author: 'ead-pilot' as const,
      importance: 5,
    };
    return { ...slide, seconds: slideSeconds(slide) };
  });
  const presentation: MeetingPresentation = {
    version: 1,
    title,
    language: draft.language,
    speakers: [],
    meetingSeconds,
    ...(draft.termCorrections ? {termCorrections:draft.termCorrections} : {}),
    slides,
  };
  return { presentation, aiMarks };
}
export function reviewShots(
  p: MeetingPresentation,
  key: string,
  original: readonly ShareShot[] | undefined,
) {
  if (!p.slides.some((s) => s.specShotId)) {
    if (!p.excludedShotIds?.length || !original) return original;
    const excluded = new Set(p.excludedShotIds);
    return original.flatMap((shot, index) => {
      if (shot.id && excluded.has(shot.id)) return [];
      // Removing a capture must not extend its predecessor into the gap.
      const next = original[index+1];
      return [next && (shot.endMs === null || shot.endMs > next.startMs)
        ? { ...shot, endMs: next.startMs } : shot];
    });
  }
  return p.slides.flatMap((s) =>
    s.specShotId
      ? [
          {
            id: s.specShotId,
            startMs: (s.startSec ?? 0) * 1000,
            endMs: (s.endSec ?? 0) * 1000,
            url: '/api/recordings/' + encodeURIComponent(key) + '/shots/' + s.specShotId,
          },
        ]
      : [],
  );
}
