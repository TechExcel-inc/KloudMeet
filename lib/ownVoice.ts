import { speakSeconds } from './meetingPresentation';

/**
 * An avatar that says something says what the person really said, in the recording's own sound (board 37).
 * It stays for exactly that long: a breath before the first word, and a moment after the last one.
 */
export const LEAD_IN = 0.5;
export const LEAD_OUT = 0.6;
/** Shorter than this only the words are worth showing; longer than this one shot gets dull. */
export const SAY_MIN = 2.5;
export const SAY_MAX = 20;
/** Clips are billed by the second, so all of a write's own-voice moments together stay under this. */
export const SAY_TOTAL = 40;
export const SAY_LIMIT = 8;

export const tones = ['calm', 'emphasis', 'friendly'] as const;
export type Tone = typeof tones[number];

export type OwnVoice = {
  /** The stored sound: the quote with its silence before and after */
  key: string;
  text: string;
  /** Where it was said, in seconds of the recording */
  start: number;
  end: number;
  /** When each of `sayTokens(text)` has been said, in seconds from the start of the stored sound */
  words: number[];
  tone: Tone;
};

export const sayLead = (say: Pick<OwnVoice, 'start' | 'end'>) => LEAD_IN + (say.end - say.start) + LEAD_OUT;

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/u;
/** The pieces that light up as they are said: words with their space, or single characters in Chinese and Japanese. */
export function sayTokens(text: string): string[] {
  return text.trim().match(/[\u3040-\u30ff\u3400-\u9fff][^\p{L}\p{N}]*|(?:(?![\u3040-\u30ff\u3400-\u9fff])\S)+\s*/gu) ?? [];
}
const plain = (token: string) => token.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function readOwnVoice(value: unknown): OwnVoice | undefined {
  const { key, text, start, end, words, tone } = (value ?? {}) as Record<string, unknown>;
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key) || typeof text !== 'string' || !text.trim() || text.length > 600
    || typeof start !== 'number' || typeof end !== 'number' || !(start >= 0) || !(end - start >= 1) || !(end - start <= SAY_MAX + 5)
    || !Array.isArray(words) || !words.every(item => Number.isFinite(item))) return undefined;
  return { key, text, start, end, words: words as number[], tone: tones.includes(tone as Tone) ? tone as Tone : 'calm' };
}

export type SaidLine = { key: string; text: string; sec: number };
/** One person talking without anyone in between: the text, and when each of its lines starts. */
export type SaidRun = { key: string; text: string; marks: { at: number; sec: number }[]; endSec: number };

export function saidRuns(lines: readonly SaidLine[]): SaidRun[] {
  const runs: SaidRun[] = [];
  lines.forEach((line, i) => {
    const text = line.text.trim();
    if (!text) return;
    const endSec = Math.max(line.sec + 1, lines[i + 1]?.sec ?? line.sec + speakSeconds(text) + 2);
    const last = runs[runs.length - 1];
    if (last?.key === line.key && i > 0 && lines[i - 1].key === line.key) {
      const gap = CJK.test(last.text.slice(-1)) ? '' : ' ';
      last.marks.push({ at: last.text.length + gap.length, sec: line.sec });
      last.text += gap + text;
      last.endSec = endSec;
    } else runs.push({ key: line.key, text, marks: [{ at: 0, sec: line.sec }], endSec });
  });
  return runs;
}

/** The stretch of the recording to listen to for a quote. Transcript times are whole seconds of long lines, so it is generous. */
export function listenWindow(run: SaidRun, quote: string): { from: number; seconds: number } | null {
  const at = run.text.indexOf(quote);
  if (at < 0) return null;
  const index = run.marks.filter(mark => mark.at <= at).length - 1;
  const mark = run.marks[index];
  const next = run.marks[index + 1] ?? { at: run.text.length, sec: run.endSec };
  const about = mark.sec + (at - mark.at) / Math.max(1, next.at - mark.at) * Math.max(0, next.sec - mark.sec);
  const from = Math.max(0, mark.sec - 2, about - 12);
  return { from, seconds: Math.min(75, about - from + speakSeconds(quote) * 1.8 + 14) };
}

export type HeardWord = { word: string; start: number; end: number };

/**
 * Finds a quote in what was really heard. Null when the sound does not carry these words, so a wrong
 * transcript never puts words in someone's mouth. `words` are the times each token of the quote ends.
 */
export function findSaid(quote: string, heard: readonly HeardWord[]): { start: number; end: number; words: number[] } | null {
  const want = sayTokens(quote).map(plain);
  const said = heard.flatMap(item => {
    const parts = sayTokens(item.word).map(plain).filter(Boolean);
    const step = (item.end - item.start) / Math.max(1, parts.length);
    return parts.map((word, i) => ({ word, start: item.start + i * step, end: item.start + (i + 1) * step }));
  });
  const real = want.flatMap((word, i) => word ? [i] : []);
  if (!real.length) return null;
  let best: { pairs: [number, number][]; span: number } | undefined;
  for (let from = 0; from < said.length; from++) {
    if (!real.slice(0, 2).some(i => want[i] === said[from].word)) continue;
    const pool = said.slice(from, from + Math.ceil(real.length * 1.4) + 4);
    const size = Array.from({ length: real.length + 1 }, () => new Array<number>(pool.length + 1).fill(0));
    for (let i = real.length - 1; i >= 0; i--) for (let j = pool.length - 1; j >= 0; j--) {
      size[i][j] = want[real[i]] === pool[j].word ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
    }
    const pairs: [number, number][] = [];
    for (let i = 0, j = 0; i < real.length && j < pool.length;) {
      if (want[real[i]] === pool[j].word) pairs.push([real[i++], from + j++]);
      else if (size[i + 1][j] >= size[i][j + 1]) i++;
      else j++;
    }
    if (!pairs.length) continue;
    const span = said[pairs[pairs.length - 1][1]].end - said[pairs[0][1]].start;
    if (!best || pairs.length > best.pairs.length || (pairs.length === best.pairs.length && span < best.span)) best = { pairs, span };
  }
  if (!best || best.pairs.length < real.length * 0.75) return null;
  const { pairs } = best;
  // Both ends must be heard: a cut that starts or stops at a guess clips a word.
  if (!real.slice(0, 2).includes(pairs[0][0]) || !real.slice(-2).includes(pairs[pairs.length - 1][0])) return null;
  const first = said[pairs[0][1] - (pairs[0][0] === real[0] ? 0 : Math.min(1, pairs[0][1]))];
  const last = said[Math.min(said.length - 1, pairs[pairs.length - 1][1] + (pairs[pairs.length - 1][0] === real[real.length - 1] ? 0 : 1))];
  const known = new Map(pairs.map(([i, j]) => [i, said[j].end]));
  known.set(want.length - 1, last.end);
  const words: number[] = [];
  let before = -1;
  let time = first.start;
  for (let i = 0; i < want.length; i++) {
    const end = known.get(i);
    if (end === undefined) continue;
    for (let k = before + 1; k <= i; k++) words.push(time + (Math.max(end, time) - time) * (k - before) / (i - before));
    before = i;
    time = Math.max(end, time);
  }
  return { start: first.start, end: last.end, words };
}

const fillers = new Set(['um', 'uh', 'er', 'erm', 'hmm', '\u55ef', '\u5443', '\u989d', '\u554a', '\u54e6']);

/** Close in spelling, far apart in meaning. */
const dates = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)$/;

/** Whether one spelling could be a mishearing of the other: more than half of the letters are in place, or just half after the same first one. */
function soundsLike(a: string, b: string) {
  if (dates.test(a) || dates.test(b)) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] < Math.max(a.length, b.length) / 2 + (a[0] === b[0] ? .5 : 0);
}

/** The words of a text in the form `cleanSaid` compares. */
export const sayWords = (text: string) => new Set(sayTokens(text).map(plain).filter(Boolean));

/**
 * What to show for a quote, which was written down by speech recognition: names spelled as the write spells them,
 * punctuation put right, and stutters left out. Anything else would change what someone said, so then the
 * quote stays as it is. `known` holds the words of the write; only those may replace a misheard one.
 */
export function cleanSaid(text: string, words: readonly number[], shown: unknown, known: ReadonlySet<string>): { text: string; words: number[] } {
  const same = { text: text.trim().replace(/(?<=[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef])\s+(?=[\u3040-\u30ff\u3400-\u9fff])/gu, ''), words: [...words] };
  if (typeof shown !== 'string' || !shown.trim() || shown.length > 600) return same;
  const tokens = sayTokens(shown);
  const said = sayTokens(text).map((token, i) => ({ word: plain(token), end: words[i] })).filter(item => item.word);
  const want = tokens.map(plain);
  const real = want.flatMap((word, i) => word ? [i] : []);
  if (!said.length || !real.length || said.some(item => item.end === undefined)) return same;
  const size = Array.from({ length: said.length + 1 }, () => new Array<number>(real.length + 1).fill(0));
  for (let i = said.length - 1; i >= 0; i--) for (let j = real.length - 1; j >= 0; j--) {
    size[i][j] = said[i].word === want[real[j]] ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
  }
  const ends = new Map<number, number>();
  let replaced = 0;
  // Settles the words between two matches: a stutter goes, a misheard name is replaced, nothing else may differ.
  const settle = (i: number, i2: number, j: number, j2: number) => {
    const gone = said.slice(i, i2).map(item => item.word);
    if (j === j2) {
      const next = said.slice(i2, i2 + gone.length).map(item => item.word);
      const before = said.slice(Math.max(0, i - gone.length), i).map(item => item.word);
      return gone.every(word => fillers.has(word)) || [next, before].some(near => near.join(' ') === gone.join(' '));
    }
    const put = real.slice(j, j2);
    // Only a name in Latin letters: a wrong Chinese character can't be told from another word.
    if (!gone.length || gone.length > 6 || put.length > 4 || gone.some(word => /\p{N}/u.test(word))
      || !put.every(at => known.has(want[at]) && /\p{Lu}/u.test(tokens[at]) && !/\p{N}/u.test(want[at]) && !CJK.test(want[at]))) return false;
    // A name the write also uses was heard right.
    if (gone.length === 1 && known.has(gone[0])) return false;
    const heard = gone.join('');
    if (!CJK.test(heard) && !soundsLike(heard, put.map(at => want[at]).join(''))) return false;
    replaced += gone.length;
    const from = i ? said[i - 1].end : LEAD_IN;
    put.forEach((at, k) => ends.set(at, from + (said[i2 - 1].end - from) * (k + 1) / put.length));
    return true;
  };
  let i = 0, j = 0, i0 = 0, j0 = 0;
  while (i < said.length && j < real.length) {
    if (said[i].word === want[real[j]]) {
      if (!settle(i0, i, j0, j)) return same;
      ends.set(real[j], said[i].end);
      i0 = ++i; j0 = ++j;
    } else if (size[i + 1][j] >= size[i][j + 1]) i++;
    else j++;
  }
  if (!settle(i0, said.length, j0, real.length) || replaced > Math.max(4, said.length * 0.25)) return same;
  let time = LEAD_IN;
  return { text: tokens.join('').trim(), words: tokens.map((_, at) => time = Math.max(time, ends.get(at) ?? time)) };
}

/** Whether a quote is in the language the write is told in. Someone else's language would need subtitles. */
export function sameScript(quote: string, language: string) {
  const letters = quote.match(/\p{L}/gu) ?? [];
  const asian = letters.filter(letter => CJK.test(letter) || /[\uac00-\ud7af]/.test(letter)).length;
  return /^(zh|ja|ko)/i.test(language) ? asian > 0 : asian <= letters.length * 0.2;
}

/** How many characters of `say.text` have been said at `seconds` of the sound. */
export function saidLength(say: { text: string; words: readonly number[] }, seconds: number) {
  return sayTokens(say.text).reduce((size, token, i) => (i ? say.words[i - 1] ?? 0 : LEAD_IN) <= seconds ? size + token.length : size, 0);
}
