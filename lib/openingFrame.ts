import type { MeetingPresentation } from './meetingPresentation';
import { representativeShot } from './replayScenes';
import type { ShareShot } from './shareShot';
import type { EvidenceLine } from './meetingEvidence';

export const subjects = ['recording','calendar','writing','code','testing','analytics','people','storage','security','message','launch','design','payment','mobile','settings','search'] as const;
export type Subject = typeof subjects[number];
export type OpeningFrame = { shotId?: number; feature?: string; product?: string; illustration: Subject[] };

export const openingDirection = `The replay cover pairs the top-level "title" with the first section's "title". Write both in the output language. Give this recording a specific headline naming the central issue, change or outcome in about 6–12 words or 12–26 Chinese characters. Keep exact product names. Avoid generic summary labels, lists of agenda items and unsupported promises. Make the first section title a distinct short question that the opening addresses or a concrete takeaway it supports. Omit speaker prefixes.
Also return an "openingFrame" object for the first narrated topic. Choose "shotId" from an actual screen event's shot number, including later demonstrations of that topic. Prefer one clear, recognizable product view, even at thumbnail size. Skip blank screens, captions and unrelated browser or meeting chrome. Never invent IDs. Use null if none match. Give "product" and "feature" using exact names from the supplied feature maps only if relevant. Compose a wordless fallback illustration as "illustration": three distinct subjects, main subject first, then two related objects, chosen from ${subjects.join(', ')}.`;

/** Use the narration clock, including pending seeks. Never cover most of a short opening. */
export function showReplayCover(index: number, slide: MeetingPresentation['slides'][number], seconds: number, progress: number) {
  return index === 0 && !slide.avatarSegment && !slide.specShotId && !slide.part && seconds < 2 && progress < 0.5;
}

export function readOpening(value: unknown, lines: readonly EvidenceLine[]): OpeningFrame | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as Record<string, unknown>;
  const shotId = typeof data.shotId === 'number' && Number.isSafeInteger(data.shotId) &&
    lines.some(line => line.evidence?.some(e => e.kind === 'screen' && e.shot === data.shotId && e.elements?.length !== 0)) ? data.shotId : undefined;
  const clean = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 140) || undefined : undefined;
  const illustration = Array.isArray(data.illustration)
    ? [...new Set(data.illustration.filter((v): v is Subject => subjects.includes(v)))].slice(0,3) : [];
  return { shotId, feature: clean(data.feature), product: clean(data.product), illustration };
}

const keywords: [Subject, RegExp][] = [
  ['recording', /recordings?|playback|replay|录制|录屏|录像|回放|録画|녹화/i],
  ['calendar', /upcoming|calendar|schedule|日程|预约|会议列表/i],
  ['writing', /summary|writ|document|总结|写作|文档|摘要/i],
  ['code', /cod(e|ing)|开发|代码/i], ['testing', /test|验证|测试/i],
  ['storage', /cloud|storage|server|迁移|服务器|存储/i], ['security', /login|security|登录|安全/i],
  ['payment', /price|pay|invoice|费用|支付/i], ['analytics', /reports?|analytics|指标|数据/i],
  ['mobile', /phone|mobile|手机/i], ['design', /design|界面|设计/i], ['message', /chat|聊天|消息/i],
];
export function inferSubjects(text: string): Subject[] {
  return keywords.filter(([,pattern])=>pattern.test(text)).map(([name])=>name);
}

export function openingCapture(p: MeetingPresentation, shots: readonly ShareShot[], excluded: ReadonlySet<string>) {
  const first = p.slides[0];
  const usable = shots.filter(shot => shot.url && !excluded.has(shot.url));
  const explicit = first.specShotId ?? p.openingFrame?.shotId;
  if (explicit) {
    const match = usable.find(shot=>shot.id === explicit);
    if (match || first.specShotId) return match;
  }
  // Respect an explicit decision that none of the meeting images represents the opening.
  if (p.openingFrame && !explicit) return;
  const topics = inferSubjects(first.title+' '+first.narration);
  for (const slide of p.slides) {
    if (slide !== first && !inferSubjects(slide.title+' '+slide.narration).some(t=>topics.includes(t))) continue;
    if (slide.startSec == null) continue;
    const start = slide.startSec*1000;
    const end = Math.max(start+1,(slide.endSec ?? slide.startSec)*1000);
    // Prefer a phrase grounded in an inspected screen, even when an
    // unrelated desktop was on screen for more of the introduction.
    for (const cue of slide.visualCues ?? []) {
      if (!cue.shot || !cue.phrase || !slide.narration.includes(cue.phrase)) continue;
      const illustrated = usable.find(item => item.id === cue.shot);
      if (illustrated) return illustrated;
    }
    const match = representativeShot(shots, start, end, excluded);
    if (match) return match;
  }
  // Older summaries sometimes omit source times, or describe a demo just before sharing starts.
  const start = (first.startSec ?? 0)*1000;
  const limit = (first.endSec ?? first.startSec ?? 0)*1000 + 15000;
  return usable.find(s=>s.startMs >= start && s.startMs <= limit);
}
