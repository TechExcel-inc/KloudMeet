import type { PresentationSlide } from './meetingPresentation';
import type { replayScript } from './replayScript';

type Script = ReturnType<typeof replayScript>;

// A closing topic may cite both an earlier question and the later reply.
// Keep the citations, but jump to the reply when playing this part in order.
export function forwardTopics(
  slides: PresentationSlide[],
  transcript: readonly { id?: number; offsetSeconds: number | null }[],
) {
  const times = new Map(transcript.map((line) => [line.id, line.offsetSeconds]));
  return slides.map((slide, index) => {
    const after = slides[index - 1]?.endSec;
    if (
      after == null ||
      slide.startSec == null ||
      slide.startSec >= after ||
      slide.endSec == null ||
      slide.endSec <= after ||
      slide.part ||
      slide.specShotId
    )
      return slide;
    const later = (slide.sourceLineIds ?? []).flatMap((id) => {
      const time = times.get(id);
      return time != null && time > after && time <= slide.endSec! ? [time] : [];
    });
    if (!later.length) return slide;
    const startSec = Math.min(...later);
    return {
      ...slide,
      startSec,
      visualCues: slide.visualCues?.filter((cue) => cue.sec >= startSec),
    };
  });
}

// A workflow is an illustration of particular spoken actions. Locate each
// label in the script so seeking, speed changes and pauses use the same cue.
function anchors(text: string) {
  const parts =
    text
      .toLowerCase()
      .match(
        /[a-z][a-z0-9]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu,
      ) ?? [];
  const words = new Set<string>();
  for (const part of parts) {
    if (/^[a-z]/.test(part)) {
      if (!/^(a|an|and|for|the|with|to|of|from|in|at|is|on|it|by)$/.test(part)) words.add(part);
    } else {
      for (let i = 0; i < part.length - 1; i++) words.add(part.slice(i, i + 2));
    }
  }
  // Chinese narration often uses the English button label verbatim.
  // Match the action before a weaker mention of the object (e.g. 录制).
  if (words.has('播放') || words.has('回放') || words.has('play')) {
    words.add('play');
    words.add('播放');
  }
  return words;
}

export function workflowTrack(
  slide: Pick<PresentationSlide, 'workflow' | 'narration'>,
  script: Script,
) {
  const steps = slide.workflow;
  if (!steps?.length || !script.tokens.length) return;
  // A short answer, date or isolated fact needs no two-box diagram.
  if (steps.length < 3 && script.total < 10) return;
  const words = steps.map(anchors);
  const scoreFor = (step: Set<string>, terms: Set<string>) => {
    let value = 0;
    for (const term of step) {
      if (terms.has(term))
        value += (/[a-z]/.test(term) ? 2 : 1) / words.filter((w) => w.has(term)).length;
    }
    return value;
  };
  const bestStep = (from: number, to: number) => {
    const terms = anchors(script.tokens.slice(from, to).join(''));
    const scores = words.map(step => scoreFor(step, terms));
    const best = Math.max(...scores);
    return best > 0 ? scores.indexOf(best) : -1;
  };
  const clauses: { from: number; to: number; sentence: number; terms: Set<string> }[] = [];
  let first = 0,
    sentence = 0;
  for (const [i, token] of script.tokens.entries()) {
    const last = script.boundaries[i] === script.lineEnds[sentence];
    if (!last && !/[,，;；：:]\s*$/.test(token)) continue;
    // Keep compound labels together. Split at a conjunction only when
    // each side supports a different action in the order shown.
    for (let j = first + 1; j < i; j++) {
      if (!/^(?:和|及|并|and|then)$/i.test(script.tokens[j].trim())) continue;
      const left = bestStep(first, j);
      if (left < 0 || bestStep(j + 1, i + 1) <= left) continue;
      clauses.push({ from: first, to: j, sentence, terms: anchors(script.tokens.slice(first, j).join('')) });
      first = j + 1;
    }
    clauses.push({
      from: first,
      to: i,
      sentence,
      terms: anchors(script.tokens.slice(first, i + 1).join('')),
    });
    first = i + 1;
    if (last) sentence++;
  }
  let next = 0;
  const hits: { step: number; clause: number }[] = [];
  for (const [step, terms] of words.entries()) {
    let score = 0,
      best = -1;
    for (let i = next; i < clauses.length; i++) {
      const value = scoreFor(terms, clauses[i].terms);
      if (value > score) {
        score = value;
        best = i;
      }
    }
    if (best < 0) continue;
    hits.push({ step, clause: best });
    next = best + 1;
  }
  if (hits.length < 2) return;
  const from = clauses[hits[0].clause].from;
  const last = clauses[hits[hits.length - 1].clause];
  const end = clauses.find((c) => c.sentence > last.sentence)?.from ?? script.tokens.length;
  // Only light up actions supported by the current clause. Use the speaker
  // card for the rest, including unrelated sentences in a long section.
  const recent = hits.slice().reverse();
  return (token: number) => {
    if (token < from || token >= end) return;
    const hit = recent.find((item) => clauses[item.clause].from <= token);
    if (!hit) return;
    const match = clauses[hit.clause];
    if (
      token > match.to &&
      clauses.some((c) => c.from <= token && c.to >= token && c.sentence !== match.sentence)
    )
      return;
    return hit.step;
  };
}
