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
  /** Position of the sentence in its section's `lines` */
  line: number;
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
  const found = section.lines.findIndex(item => fraction < item.end);
  return lineCue(section, blocks, found < 0 ? section.lines.length - 1 : found);
}

/** The cue of one sentence of a section, by its position in `lines`. */
export function lineCue<S extends WritingShot>(
  section: PlaybackSection, blocks: readonly WritingBlock<S>[], at: number,
): PlaybackCue {
  const line = section.lines[at];
  const lastOfBlock = !section.lines.some(item => item.block === line.block && item.sentence > line.sentence);
  let image: number | null = null;
  if (lastOfBlock && blocks[line.block + 1]?.kind === 'image') image = line.block + 1;
  else for (let block = line.block - 1; block >= 0 && image === null; block--) if (blocks[block].kind === 'image') image = block;
  return { section: section.index, block: line.block, sentence: line.sentence, line: at, image };
}

/** The sentences (positions in `lines`) read while the screenshot in block `image` is the one shown. */
export function imageLines<S extends WritingShot>(
  section: PlaybackSection, blocks: readonly WritingBlock<S>[], image: number,
): number[] {
  return section.lines.flatMap((_, at) => lineCue(section, blocks, at).image === image ? [at] : []);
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

/** Room the floating play bar takes at the top of the view, in pixels. */
const TOP_CLEAR = 76;

const settle = (view: { top: number }, want: number) => {
  const top = Math.max(0, Math.round(want));
  return Math.abs(top - view.top) < 24 ? null : top;
};

/**
 * Where to scroll so the reader sees what is being read: the sentence in the upper third, the
 * heading when a section starts, and the screenshot that goes with the sentence. When the sentence
 * and its screenshot fit in the view together, both are shown whole. When only the screenshot below
 * fits, it is shown whole with as much of the sentence as fits above; one taller than the view is
 * shown from its top. A screenshot far above that would push the sentence out is left alone. Null when the view is fine as it is, so the page does
 * not twitch with every sentence.
 */
export function followScrollTop(view: { top: number; height: number }, target: FollowTarget): number | null {
  const { height } = view;
  const room = height - TOP_CLEAR - height * 0.03;
  if (target.shotTop !== undefined && target.shotBottom !== undefined) {
    const shotBelow = target.shotTop >= target.markTop;
    const spanTop = Math.min(target.shotTop, target.markTop);
    const spanBottom = Math.max(target.shotBottom, target.markBottom);
    if (spanBottom - spanTop <= room) {
      // Take the heading along when it still fits.
      const top = target.headingTop !== undefined && spanBottom - target.headingTop <= room
        ? Math.min(spanTop, target.headingTop) : spanTop;
      const visible = top >= view.top + TOP_CLEAR * 0.75 && spanBottom <= view.top + height - height * 0.02;
      if (visible) return null;
      const gap = Math.max(TOP_CLEAR, Math.min(height * 0.16, (height - (spanBottom - top)) / 2));
      return settle(view, top - gap);
    }
    if (shotBelow) {
      const bottom = view.top + height - height * 0.02;
      if (target.shotBottom - target.shotTop <= room) {
        // The screenshot fits but not with the whole sentence: show it whole, as much sentence above as fits.
        if (target.shotTop >= view.top + TOP_CLEAR * 0.75 && target.shotBottom <= bottom) return null;
        return settle(view, target.shotBottom - (height - height * 0.02));
      }
      // Taller than the view: its top under the play bar, with the sentence above it when that is close.
      if (target.shotTop - target.markTop <= height * 0.25) {
        return settle(view, target.markTop - Math.max(TOP_CLEAR, Math.min(height * 0.3, 48)));
      }
      return settle(view, target.shotTop - TOP_CLEAR);
    }
  }
  const markHeight = target.markBottom - target.markTop;
  let want = target.markTop - height * 0.3;
  if (target.headingTop !== undefined && target.markTop - target.headingTop < height * 0.45) {
    want = target.headingTop - height * 0.14;
  }
  const markInView = target.markTop >= view.top + height * 0.12 && target.markTop + markHeight <= view.top + height * 0.7;
  const headingInView = target.headingTop === undefined || target.headingTop >= view.top;
  if (markInView && headingInView) return null;
  return settle(view, want);
}

/**
 * How long each section of AI Play takes, in seconds. A section whose voice is known takes its real
 * length; the others take their estimate, scaled by how the voices known so far compare with their
 * own estimates. So the total is close from the first voice on and does not creep up section by
 * section as each voice arrives.
 */
export function playbackLengths(
  estimates: readonly number[],
  known: Readonly<Record<number, number | undefined>>,
): number[] {
  let real = 0;
  let guessed = 0;
  estimates.forEach((estimate, at) => {
    const length = known[at];
    if (typeof length === 'number' && Number.isFinite(length) && length > 0 && estimate > 0) {
      real += length;
      guessed += estimate;
    }
  });
  // Keep the correction within reason: a very short first voice says little about the rest.
  const scale = guessed > 0 ? Math.min(2, Math.max(0.5, real / guessed)) : 1;
  return estimates.map((estimate, at) => {
    const length = known[at];
    return typeof length === 'number' && Number.isFinite(length) && length > 0 ? length : estimate * scale;
  });
}
