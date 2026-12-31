/**
 * An AI Write as a document: the same ordered blocks drive the replay panel, the shared Markdown
 * file and the PDF, so the three always agree on where each screenshot sits.
 *
 * A screenshot is placed after the sentence that was being covered when that screen was shared.
 * The position uses the same rule as AI Play (narration progress follows meeting time evenly
 * within a section), so the document shows a screen where playback shows it.
 */

import { topicPage, varyLayouts, type TopicPage } from './topicPage';
import type { MeetingPresentation, PresentationSlide } from '@/lib/meetingPresentation';

/** A shared-screen capture on the replay timeline. `key` identifies it across sections. */
export interface WritingShot {
  key: string;
  startMs: number;
  endMs: number | null;
}

export const SPEC_PARTS = {
  coding: ['goal', 'current', 'change', 'acceptance', 'verification', 'open'],
  testing: ['scope', 'setup', 'scenarios', 'expected', 'gaps'],
} as const;
export type SpecType = keyof typeof SPEC_PARTS;
export type WritingPart = (typeof SPEC_PARTS)[SpecType][number];
/** Parts written as a checklist, one sentence per item. */
const CHECKLIST_PARTS: ReadonlySet<string> = new Set(['acceptance', 'verification', 'expected']);
/** Most screenshots one section shows; more are sampled evenly across the section. */
export const SECTION_SHOT_LIMIT = 4;

export function isSpecType(type: unknown): type is SpecType {
  return type === 'coding' || type === 'testing';
}

export function isWritingPart(value: unknown): value is WritingPart {
  return typeof value === 'string' && Object.values(SPEC_PARTS).some(parts => (parts as readonly string[]).includes(value));
}

export type WritingBlock<S extends WritingShot = WritingShot> =
  | { kind: 'text'; text: string }
  | { kind: 'item'; text: string }
  | { kind: 'image'; shot: S; seconds: number };

export interface WritingAction { text: string; owner: string | null; due: string | null; sec: number | null }

export interface WritingSection<S extends WritingShot = WritingShot> {
  /** Position in the write's own sections (playback order) */
  index: number;
  title: string;
  startSec: number | null;
  endSec: number | null;
  part?: WritingPart;
  page?: TopicPage;
  blocks: WritingBlock<S>[];
  /** What this section settled, and the follow-ups someone took on (empty for older writes) */
  decisions?: string[];
  todos?: string[];
}

export interface WritingGroup<S extends WritingShot = WritingShot> {
  /** Set for a spec laid out in fixed parts; a part nobody discussed has no sections. */
  part?: WritingPart;
  sections: WritingSection<S>[];
}

export interface WritingDocument<S extends WritingShot = WritingShot> {
  title: string;
  description: string;
  language: string;
  type?: string;
  product?: string;
  groups: WritingGroup<S>[];
  reviewTerms: string[];
  /** A summary's to-dos with owner, due date and the time it was said (board 34, G1) */
  actions?: WritingAction[];
}

/** Sentences of a paragraph, punctuation kept. A period ends a sentence only before a space. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  const closers = '”’"\'）)」』】';
  for (let at = 0; at < text.length; at++) {
    const ch = text[at];
    const next = text[at + 1];
    const ends = ch === '\n' || '。！？!?'.includes(ch) || (ch === '.' && (next === undefined || /\s/.test(next)));
    if (!ends) continue;
    let end = at + 1;
    while (end < text.length && ('。！？!?.'.includes(text[end]) || closers.includes(text[end]))) end++;
    const sentence = text.slice(from, end).trim();
    if (sentence) out.push(sentence);
    from = end;
    at = end - 1;
  }
  const rest = text.slice(from).trim();
  if (rest) out.push(rest);
  return out;
}

/** The screenshots a section shows: the screen up when it starts, then each one shared during it. */
function sectionShots<S extends WritingShot>(slide: Pick<PresentationSlide, 'startSec' | 'endSec'>, shots: readonly S[], used: Set<string>): S[] {
  if (slide.startSec === null) return [];
  const start = slide.startSec * 1000;
  const end = Math.max(start, (slide.endSec ?? slide.startSec) * 1000);
  let active: S | undefined;
  for (const shot of shots) {
    if (shot.startMs > start) break;
    if (shot.endMs === null || start < shot.endMs) active = shot;
  }
  const found = shots.filter(shot => !used.has(shot.key) && (shot === active || (shot.startMs >= start && shot.startMs <= end)));
  const kept = found.length <= SECTION_SHOT_LIMIT ? found
    : Array.from({ length: SECTION_SHOT_LIMIT }, (_, index) => found[Math.round(index * (found.length - 1) / (SECTION_SHOT_LIMIT - 1))]);
  for (const shot of kept) used.add(shot.key);
  return kept;
}

function sectionBlocks<S extends WritingShot>(slide: PresentationSlide, shots: readonly S[], checklist: boolean): WritingBlock<S>[] {
  const lines = sentences(slide.narration);
  if (!lines.length) return [];
  const start = slide.startSec ?? 0;
  const span = Math.max(0, (slide.endSec ?? start) - start);
  const total = lines.reduce((size, line) => size + line.length, 0);
  // After which sentence each screenshot goes: the first one whose end is at or past its moment.
  const after = shots.map(shot => {
    const progress = span > 0 ? Math.min(1, Math.max(0, (shot.startMs / 1000 - start) / span)) : 0;
    let covered = 0;
    for (let index = 0; index < lines.length; index++) {
      covered += lines[index].length;
      if (covered / total >= progress) return index;
    }
    return lines.length - 1;
  });
  const blocks: WritingBlock<S>[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) blocks.push({ kind: 'text', text: run.join(/[\u3000-\u9fff\uff00-\uffef]$/.test(run[0]) ? '' : ' ') });
    run = [];
  };
  lines.forEach((line, index) => {
    if (checklist) blocks.push({ kind: 'item', text: line });
    else run.push(line);
    const here = shots.filter((_, at) => after[at] === index);
    if (!here.length) return;
    flush();
    for (const shot of here) blocks.push({ kind: 'image', shot, seconds: Math.max(0, Math.floor(shot.startMs / 1000)) });
  });
  flush();
  return blocks;
}

function phrases(list: readonly unknown[] | undefined): string[] {
  return (list ?? []).flatMap(item => typeof item === 'string' && item.trim() ? [item.trim()] : []);
}

export function writingDocument<S extends WritingShot>(
  writing: { name?: string; description?: string; type?: string; product?: { name: string } },
  presentation: MeetingPresentation,
  shots: readonly S[],
): WritingDocument<S> {
  const ordered = [...shots].sort((a, b) => a.startMs - b.startMs);
  const used = new Set<string>();
  const parts: readonly string[] | undefined = isSpecType(writing.type) ? SPEC_PARTS[writing.type] : undefined;
  const laidOut = Boolean(parts && presentation.slides.some(slide => parts.includes(slide.part ?? '')));
  const sections = varyLayouts(presentation.slides.map((slide, index): WritingSection<S> => {
    const part = laidOut && parts!.includes(slide.part ?? '') ? slide.part as WritingPart : undefined;
    return {
      index, title: slide.title, startSec: slide.startSec, endSec: slide.endSec, part,
      page: isSpecType(writing.type) ? undefined : topicPage(slide),
      blocks: sectionBlocks(slide, slide.specShotId ? ordered.filter(shot => shot.key === String(slide.specShotId)) : sectionShots(slide, ordered, used), Boolean(part && CHECKLIST_PARTS.has(part))),
      decisions: phrases(slide.decisions),
      todos: phrases(slide.todos),
    };
  }));
  // A spec keeps its fixed parts in order; a section the writer left unlabelled joins the first part.
  const groups: WritingGroup<S>[] = laidOut
    ? parts!.map((part, at) => ({
        part: part as WritingPart,
        sections: sections.filter(section => (section.part ?? parts![0]) === part).map(section => ({ ...section, part: (section.part ?? parts![at]) as WritingPart })),
      }))
    : [{ sections }];
  return {
    title: writing.name || presentation.title,
    description: writing.description ?? '',
    language: presentation.language,
    type: writing.type,
    product: writing.product?.name,
    groups,
    reviewTerms: presentation.reviewTerms ?? [],
    actions: (presentation.actions ?? []).flatMap(action => typeof action?.text === 'string' && action.text.trim()
      ? [{ text: action.text.trim(), owner: action.owner ?? null, due: action.due ?? null, sec: action.sec ?? null }] : []),
  };
}

// ── wording that belongs to the document, in the write's own language ─────────────────────────

type Words = { parts: Record<WritingPart, string>; types: Record<string, string>; empty: string; screen: string; review: string; product: string; decided: string; todo: string };
const WORDS: Record<string, Words> = {
  en: {
    parts: {
      goal: 'Goal', current: 'Current behaviour', change: 'Required change', acceptance: 'Acceptance checks',
      verification: 'Verification', open: 'Open questions', scope: 'Scope', setup: 'Setup', scenarios: 'Test scenarios',
      expected: 'Expected results', gaps: 'Gaps in coverage',
    },
    types: { brief: 'Meeting Summary Brief', detail: 'Meeting Summary Detail', recap: 'Meeting Topic Recap', coding: 'Coding Spec', testing: 'Testing Spec' },
    empty: 'Not discussed in the meeting.', screen: 'Screen shared at {{time}}', review: 'Names and terms to review', product: 'Product',
    decided: 'Decided', todo: 'To do',
  },
  zh: {
    parts: {
      goal: '目标', current: '当前行为', change: '需要的改动', acceptance: '验收检查', verification: '验证方式', open: '待确认问题',
      scope: '范围', setup: '准备', scenarios: '测试场景', expected: '预期结果', gaps: '覆盖缺口',
    },
    types: { brief: '会议简要总结', detail: '会议详细总结', recap: '会议主题回顾', coding: '编码规格', testing: '测试规格' },
    empty: '会议中没有讨论。', screen: '{{time}} 共享的画面', review: '待核对的名称和术语', product: '产品',
    decided: '决定', todo: '待办',
  },
  ja: {
    parts: {
      goal: '目的', current: '現在の動作', change: '必要な変更', acceptance: '受け入れ確認', verification: '検証方法', open: '未解決の質問',
      scope: '範囲', setup: '準備', scenarios: 'テストシナリオ', expected: '期待される結果', gaps: 'カバーされていない点',
    },
    types: { brief: '会議の要約（簡潔）', detail: '会議の要約（詳細）', recap: '会議トピックのまとめ', coding: 'コーディング仕様', testing: 'テスト仕様' },
    empty: '会議では話し合われていません。', screen: '{{time}} に共有された画面', review: '確認が必要な名前と用語', product: '製品',
    decided: '決定事項', todo: 'ToDo',
  },
  ko: {
    parts: {
      goal: '목표', current: '현재 동작', change: '필요한 변경', acceptance: '인수 확인', verification: '검증 방법', open: '미해결 질문',
      scope: '범위', setup: '준비', scenarios: '테스트 시나리오', expected: '예상 결과', gaps: '빠진 범위',
    },
    types: { brief: '회의 요약(간단)', detail: '회의 요약(상세)', recap: '회의 주제 정리', coding: '코딩 명세', testing: '테스트 명세' },
    empty: '회의에서 논의되지 않았습니다.', screen: '{{time}}에 공유된 화면', review: '확인이 필요한 이름과 용어', product: '제품',
    decided: '결정 사항', todo: '할 일',
  },
};

export function writingWords(language: string): Words {
  return WORDS[language.slice(0, 2).toLowerCase()] ?? WORDS.en;
}

/** Who took a to-do on, when it is due and when it was said, as one short line. */
export function actionDetails(action: WritingAction): string {
  return [action.owner, action.due, action.sec !== null ? clock(action.sec) : null].filter(Boolean).join(' · ');
}

export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const tail = `${String(minutes % 60).padStart(minutes >= 60 ? 2 : 1, '0')}:${String(whole % 60).padStart(2, '0')}`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${tail}` : tail;
}

export function sectionTime(section: Pick<WritingSection, 'startSec' | 'endSec'>): string | null {
  if (section.startSec === null) return null;
  const start = clock(section.startSec);
  return section.endSec === null || section.endSec <= section.startSec ? start : `${start}–${clock(section.endSec)}`;
}

export function screenLabel(language: string, seconds: number): string {
  return writingWords(language).screen.replace('{{time}}', clock(seconds));
}

/** The line under the title: what kind of write this is and the product it is scoped to. */
export function documentKind(doc: Pick<WritingDocument, 'type' | 'product' | 'language'>): string {
  const words = writingWords(doc.language);
  return [doc.type ? words.types[doc.type] : '', doc.product ? `${words.product}: ${doc.product}` : ''].filter(Boolean).join(' · ');
}

// ── Markdown ─────────────────────────────────────────────────────────────────────────────────

/** Prose as Markdown text: nothing in it may start a heading, list, quote, link or tag. */
export function markdownText(text: string): string {
  return text.replace(/\r?\n+/g, ' ').replace(/[\\<*[\]`]/g, '\\$&')
    .replace(/^(\s*)(#{1,6}\s|>|[-+]\s)/, '$1\\$2').replace(/^(\s*\d+)([.)]\s)/, '$1\\$2');
}

/**
 * writingMarkdown — the write as a Markdown file
 *
 * @param image the address a reader of the file can load each screenshot from; a screenshot it
 *              returns nothing for is left out
 * @param playUrl where the document can be played: one ordinary link under the title
 */
export function writingMarkdown<S extends WritingShot>(doc: WritingDocument<S>, image: (shot: S) => string | undefined, playUrl?: string): string {
  const words = writingWords(doc.language);
  const out: string[] = [`# ${markdownText(doc.title)}`];
  if (playUrl) out.push(`[▶ AI Play](${playUrl.replace(/[()\s]/g, encodeURIComponent)})`);
  const kind = documentKind(doc);
  if (kind) out.push(`_${markdownText(kind)}_`);
  if (doc.description.trim()) out.push(markdownText(doc.description.trim()));
  for (const group of doc.groups) {
    if (group.part) out.push(`## ${words.parts[group.part]}`);
    if (group.part && !group.sections.length) out.push(words.empty);
    for (const section of group.sections) {
      const time = sectionTime(section);
      out.push(`${group.part ? '###' : '##'} ${markdownText(section.title)}${time ? ` (${time})` : ''}`);
      let items: string[] = [];
      const flush = () => {
        if (items.length) out.push(items.join('\n'));
        items = [];
      };
      for (const block of section.blocks) {
        if (block.kind === 'item') {
          items.push(`- [ ] ${markdownText(block.text)}`);
          continue;
        }
        flush();
        if (block.kind === 'text') out.push(markdownText(block.text));
        else {
          const url = image(block.shot);
          if (url) out.push(`![${screenLabel(doc.language, block.seconds)}](${url.replace(/[()\s]/g, encodeURIComponent)})`);
        }
      }
      flush();
      if (section.decisions?.length) out.push(`**${words.decided}**`, section.decisions.map(text => `- ${markdownText(text)}`).join('\n'));
      if (section.todos?.length) out.push(`**${words.todo}**`, section.todos.map(text => `- [ ] ${markdownText(text)}`).join('\n'));
    }
  }
  if (doc.actions?.length) out.push(`## ${words.todo} · ${doc.actions.length}`, doc.actions.map(action =>
    `- [ ] ${markdownText(action.text)}${actionDetails(action) ? ` — ${markdownText(actionDetails(action))}` : ''}`).join('\n'));
  if (doc.reviewTerms.length) out.push(`## ${words.review}`, doc.reviewTerms.map(term => `- ${markdownText(term)}`).join('\n'));
  return out.join('\n\n') + '\n';
}
