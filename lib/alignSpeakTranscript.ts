export interface TimedSentence {
  /** 相对录像文件起点的毫秒 */
  startMs: number;
  endMs: number;
  text: string;
}

export interface TimedWord {
  /** 相对录像文件起点的毫秒 */
  startMs: number;
  endMs: number;
  text: string;
}

export interface SpeakWindow {
  identity: string;
  name: string;
  /** 相对录像文件起点的毫秒（已扣除说话检测延迟） */
  startMs: number;
  endMs: number;
  avgLevel: number;
}

export interface AlignedSentence extends TimedSentence {
  speakerName: string;
}

/** LiveKit 说话检测相对录像声音的大致滞后，换算区间时整体前移 */
export const SPEAK_LAG_MS = 500;

export const UNKNOWN_SPEAKER = 'Unknown';

/** 句子窗口两侧放宽，容忍区间边界误差 */
const PAD_MS = 300;
/** 句子没有任何重叠区间时，取这个距离内最近的说话人 */
const NEAREST_MS = 1500;
/** 音量过小时的下限权重，避免低音量区间完全不计分 */
const MIN_LEVEL = 0.05;
/** 同一人停顿短于此时，仍算同一轮发言 */
const TURN_GAP_MS = 2000;
/** 一句里要单独切开，这一轮检测到的说话时长至少这么多 */
const TURN_MS = 2000;
/** 相邻词间隔不超过此时，视为同一个词，切点不能落进去 */
const WORD_GAP_MS = 80;

function nearestSpeaker(sentence: TimedSentence, windows: SpeakWindow[]): string {
  let best = UNKNOWN_SPEAKER;
  let gap = NEAREST_MS;
  for (const win of windows) {
    const distance = Math.max(win.startMs - sentence.endMs, sentence.startMs - win.endMs);
    if (distance <= gap) {
      gap = distance;
      best = win.name;
    }
  }
  return best;
}

interface SpeakTurn {
  identity: string;
  name: string;
  startMs: number;
  endMs: number;
  speakMs: number;
}

function scoreSentence(sentence: TimedSentence, windows: SpeakWindow[]): AlignedSentence {
  const from = sentence.startMs - PAD_MS;
  const to = sentence.endMs + PAD_MS;
  const scores = new Map<string, { name: string; score: number }>();
  for (const win of windows) {
    const overlap = Math.min(to, win.endMs) - Math.max(from, win.startMs);
    if (overlap <= 0) continue;
    const entry = scores.get(win.identity) ?? { name: win.name, score: 0 };
    entry.score += overlap * Math.max(win.avgLevel, MIN_LEVEL);
    scores.set(win.identity, entry);
  }
  const top = Array.from(scores.values()).sort((a, b) => b.score - a.score)[0];
  return {
    ...sentence,
    speakerName: top ? top.name : nearestSpeaker(sentence, windows),
  };
}

function spanOverlap(start: number, end: number, from: number, to: number): number {
  return Math.min(end, to) - Math.max(start, from);
}

/** 中文直接相连；英文词之间加空格，标点贴在前一个词上 */
function joinTokens(parts: string[]): string {
  let text = '';
  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;
    const left = text[text.length - 1] ?? '';
    const right = token[0] ?? '';
    const cjk = /[\u3400-\u9fff\uf900-\ufaff]/;
    const glue = !text || cjk.test(left) || cjk.test(right) || /^[,.;:!?，。！？、；：)\]」』】》]/.test(right);
    text += glue ? token : ` ${token}`;
  }
  return text;
}

/** 一句内部各自说够一轮、且不是同时开口的人 */
function sustainedTurns(sentence: TimedSentence, windows: SpeakWindow[]): SpeakTurn[] {
  const clips = windows.flatMap((win) => {
    const startMs = Math.max(win.startMs, sentence.startMs);
    const endMs = Math.min(win.endMs, sentence.endMs);
    return endMs > startMs ? [{ ...win, startMs, endMs }] : [];
  }).sort((a, b) => a.startMs - b.startMs);
  const turns: SpeakTurn[] = [];
  const grouped = new Map<string, typeof clips>();
  for (const clip of clips) {
    const list = grouped.get(clip.identity) ?? [];
    list.push(clip);
    grouped.set(clip.identity, list);
  }
  for (const list of grouped.values()) {
    let current: SpeakTurn | null = null;
    for (const clip of list) {
      const speak = clip.endMs - clip.startMs;
      if (current && clip.startMs - current.endMs <= TURN_GAP_MS) {
        current.endMs = Math.max(current.endMs, clip.endMs);
        current.speakMs += speak;
        continue;
      }
      if (current && current.speakMs >= TURN_MS) turns.push(current);
      current = {
        identity: clip.identity,
        name: clip.name,
        startMs: clip.startMs,
        endMs: clip.endMs,
        speakMs: speak,
      };
    }
    if (current && current.speakMs >= TURN_MS) turns.push(current);
  }
  turns.sort((a, b) => a.startMs - b.startMs);
  return turns.filter((turn) => !turns.some((other) => {
    if (other === turn) return false;
    if (other.speakMs < turn.speakMs) return false;
    if (other.speakMs === turn.speakMs && other.startMs >= turn.startMs) return false;
    const span = turn.endMs - turn.startMs;
    const overlap = spanOverlap(turn.startMs, turn.endMs, other.startMs, other.endMs);
    return overlap > span * 0.5;
  }));
}

/** 没有停顿的一串词保持在同一个人名下，避免把名字从中间切开 */
function spokenPhrases(words: TimedWord[]): TimedWord[][] {
  const phrases: TimedWord[][] = [];
  for (const word of words) {
    const phrase = phrases[phrases.length - 1];
    const prev = phrase?.[phrase.length - 1];
    if (prev && word.startMs - prev.endMs <= WORD_GAP_MS) {
      phrase.push(word);
      continue;
    }
    phrases.push([word]);
  }
  return phrases;
}

function splitByTurns(turns: SpeakTurn[], words: TimedWord[]): AlignedSentence[] {
  const cuts = turns.slice(1).map((turn, index) => (turns[index].endMs + turn.startMs) / 2);
  const groups: AlignedSentence[] = [];
  for (const phrase of spokenPhrases(words)) {
    const startMs = phrase[0].startMs;
    const endMs = phrase[phrase.length - 1].endMs;
    const at = cuts.findIndex((cut) => (startMs + endMs) / 2 < cut);
    const turn = turns[at === -1 ? turns.length - 1 : at];
    const text = joinTokens(phrase.map((word) => word.text));
    const last = groups[groups.length - 1];
    if (last && last.speakerName === turn.name) {
      last.endMs = Math.max(last.endMs, endMs);
      last.text = joinTokens([last.text, text]);
      continue;
    }
    groups.push({ startMs, endMs, text, speakerName: turn.name });
  }
  return groups.filter((group) => group.text.trim());
}

/**
 * alignSpeakTranscript — 用说话区间为每句识别结果确定说话人
 *
 * 每个候选人得分 = Σ(与句子窗口的重叠毫秒 × 区间平均音量)，取最高分；
 * 无重叠时退回最近的说话人，仍找不到则标记为 UNKNOWN_SPEAKER。
 * 提供词时间、且一句里有两轮各自说够 2 秒、前后分开的发言时，按轮次切开。
 * 短触发不会把别人的词抢走。没有停顿的一串词整段归给同一人。
 *
 * @param sentences  批量识别得到的句子（相对录像起点）
 * @param windows    说话区间（相对录像起点）
 * @param words      词时间；没有则保持整句一个人
 * @returns 带 speakerName 的句子，顺序与输入一致
 */
export function alignSpeakTranscript(
  sentences: TimedSentence[],
  windows: SpeakWindow[],
  words: TimedWord[] = [],
): AlignedSentence[] {
  const sorted = words
    .flatMap((word) => (word.text.trim() && word.endMs >= word.startMs ? [word] : []))
    .sort((a, b) => a.startMs - b.startMs);
  const owned: TimedWord[][] = sentences.map(() => []);
  for (const word of sorted) {
    let best = -1;
    let hit = 0;
    sentences.forEach((sentence, index) => {
      const span = spanOverlap(word.startMs, word.endMs, sentence.startMs, sentence.endMs);
      if (span <= hit) return;
      hit = span;
      best = index;
    });
    if (best >= 0) owned[best].push(word);
  }
  return sentences.flatMap((sentence, index) => {
    const turns = sustainedTurns(sentence, windows);
    const parts = turns.length >= 2 && owned[index].length > 0 ? splitByTurns(turns, owned[index]) : [];
    return parts.length >= 2 ? parts : [scoreSentence(sentence, windows)];
  });
}
