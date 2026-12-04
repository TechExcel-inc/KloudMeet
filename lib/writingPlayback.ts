/**
 * AI Play of an AI Write inside its own document: which sentence is read, and which screenshot
 * belongs to it, at a point of a section's narration. Pure rules only (unit-tested).
 *
 * The narration has no word timings, so a sentence's share of a section is estimated from how long
 * it takes to say; the highlight is close, not exact.
 */

import { speakSeconds } from '@/lib/meetingPresentation';
import { sentences, type WritingBlock, type WritingDocument, type WritingShot } from '@/lib/writingDocument';

/** The pieces of a text block the highlight moves over; the view renders exactly these. */
export function blockSentences(block: { kind: 'text' | 'item'; text: string }): string[] {
  return block.kind === 'item' ? [block.text] : sentences(block.text);
}

export interface PlaybackLine {
  block: number;
  sentence: number;
  /** Where the sentence ends, as a fraction of the section's narration */
  end: number;
}

export interface PlaybackSection {
  /** The write's own section number, which the narration service goes by */
  index: number;
  lines: PlaybackLine[];
}

export interface PlaybackCue {
  /** The write's own section number */
  section: number;
  block: number;
  sentence: number;
  /** Block of the screenshot that goes with the sentence */
  image: number | null;
}

/** The sections with something to read, in the order the document shows them. */
export function playbackSections<S extends WritingShot>(doc: WritingDocument<S>): PlaybackSection[] {
  return doc.groups.flatMap(group => group.sections).flatMap(section => {
    const lines = section.blocks.flatMap((block, at) => block.kind === 'image' ? []
      : blockSentences(block).map((text, sentence) => ({ block: at, sentence, weight: Math.max(0.1, speakSeconds(text)) })));
    if (!lines.length) return [];
    const total = lines.reduce((sum, line) => sum + line.weight, 0);
    let covered = 0;
    return [{
      index: section.index,
      lines: lines.map(({ block, sentence, weight }) => ({ block, sentence, end: (covered += weight) / total })),
    }];
  });
}

/**
 * What is being read at `fraction` of a section. The screenshot is the one right below the sentence
 * that leads to it, else the last one above the sentence.
 */
export function playbackCue<S extends WritingShot>(
  section: PlaybackSection, blocks: readonly WritingBlock<S>[], fraction: number,
): PlaybackCue {
  const line = section.lines.find(item => fraction < item.end) ?? section.lines[section.lines.length - 1];
  const lastOfBlock = !section.lines.some(item => item.block === line.block && item.sentence > line.sentence);
  let image: number | null = null;
  if (lastOfBlock && blocks[line.block + 1]?.kind === 'image') image = line.block + 1;
  else for (let at = line.block - 1; at >= 0 && image === null; at--) if (blocks[at].kind === 'image') image = at;
  return { section: section.index, block: line.block, sentence: line.sentence, image };
}

/** Where the sentence being read starts and ends, as fractions of its section's narration. */
export function cueSpan(section: PlaybackSection, fraction: number): { start: number; end: number } {
  const found = section.lines.findIndex(item => fraction < item.end);
  const at = found < 0 ? section.lines.length - 1 : found;
  return { start: at > 0 ? section.lines[at - 1].end : 0, end: section.lines[at].end };
}

/** Positions in the scrolling document, in pixels from its top. */
export interface FollowTarget {
  /** The sentence being read */
  markTop: number;
  markBottom: number;
  /** The screenshot that goes with it, when there is one */
  shotTop?: number;
  shotBottom?: number;
  /** The heading of the section being read, when it has just started */
  headingTop?: number;
}

/**
 * Where to scroll so the reader sees what is being read: the sentence in the upper third, the
 * heading when a section starts, and the screenshot it leads to (as much of it as fits). Null
 * when the view is fine as it is, so the page does not twitch with every sentence.
 */
export function followScrollTop(view: { top: number; height: number }, target: FollowTarget): number | null {
  const { height } = view;
  const markHeight = target.markBottom - target.markTop;
  let want = target.markTop - height * 0.3;
  if (target.headingTop !== undefined && target.markTop - target.headingTop < height * 0.45) {
    want = target.headingTop - height * 0.14;
  }
  const shotBelow = target.shotTop !== undefined && target.shotBottom !== undefined && target.shotTop >= target.markTop;
  if (shotBelow) {
    // Bring the screenshot up as far as possible while the sentence stays in sight.
    const fitShot = target.shotBottom! - height * 0.94;
    const keepMark = target.markTop - Math.max(height * 0.08, Math.min(height * 0.3, 48));
    want = Math.max(want, Math.min(fitShot, keepMark));
  }
  const markInView = target.markTop >= view.top + height * 0.12 && target.markTop + markHeight <= view.top + height * 0.7;
  const shotInView = !shotBelow || target.shotBottom! <= view.top + height || target.shotTop! <= view.top + height * 0.25;
  const headingInView = target.headingTop === undefined || target.headingTop >= view.top;
  if (markInView && shotInView && headingInView) return null;
  const top = Math.max(0, Math.round(want));
  return Math.abs(top - view.top) < 24 ? null : top;
}
