import type { Event } from './meetingEvidence';
import type { ShareShot } from './shareShot';

export type Scene = { atMs: number; kind: 'voice' | 'camera' | 'screen' | 'document' };
export type VisualCue = {
  sec: number;
  shot?: number;
  page?: number;
  phrase?: string;
  box?: [number, number, number, number];
};

export const summaryDirection = `Tell the story in a clear third-person editorial voice. Open with the concrete issue or outcome. As speakers change, introduce each verified contributor naturally by their roster token and what they asked, demonstrated, challenged or resolved. Connect replies to the question. Avoid a roll call, repeated names, first-person impersonation and meta introductions about meetings or AI. Use neutral wording unless pronouns are explicitly established. Close with the actual next step or unresolved question. Write short, varied sentences with one main idea per breath.
For each section optionally return "visualCues":[{"sec":12.5,"phrase":"exact words"}] in chronological order. Choose up to three relevant screen or document events within that passage. Copy their exact sec. Prefer a stable demonstration or a readable page over transitional screens. Use a short distinctive phrase present both in that sentence and the visible text for emphasis. Omit phrase when uncertain. Align the order of the sentences with the evidence.`;

// Only show emphasis supported by both the spoken copy and recorded material.
// Coordinates come exclusively from the recording's inspected screenshot.
export function visualCues(
  events: Event[],
  raw: unknown,
  narration: string,
  start: number | null,
  end: number | null,
): VisualCue[] {
  if (start == null) return [];
  const candidates = events.filter(
    (e) =>
      ((e.kind === 'document' && e.page) || (e.kind === 'screen' && e.shot && e.elements?.length !== 0)) &&
      e.sec <= (end ?? start) + 2 &&
      (e.until ?? e.sec + 2) > start,
  );
  const picks = Array.isArray(raw) ? raw.slice(0, 3) : [];
  const selected = picks.flatMap((pick) => {
    const event = candidates.find((e) => e.sec === pick?.sec);
    return event ? [{ event, phrase: pick.phrase }] : [];
  });
  if (!selected.length) {
    for (const event of candidates) {
      if (event.kind === 'document' || event.elements?.some((el) => narration.includes(el.text))) {
        selected.push({ event, phrase: undefined });
      }
    }
  }
  const cues: VisualCue[] = [];
  for (const { event, phrase } of selected.sort((a, b) => a.event.sec - b.event.sec)) {
    if (cues.length && event.sec <= cues[cues.length - 1].sec) continue;
    const supported = (s: unknown): s is string =>
      typeof s === 'string' && s.trim().length >= 3 && s.length <= 60 && narration.includes(s);
    const element =
      event.elements?.find((el) => supported(phrase) && el.text.includes(phrase)) ??
      event.elements?.find((el) => supported(el.text));
    const cue: VisualCue = { sec: event.sec };
    if (event.kind === 'document') {
      cue.page = event.page;
      if (supported(phrase) && event.text?.includes(phrase)) cue.phrase = phrase;
    } else {
      cue.shot = event.shot;
      if (element) {
        cue.box = element.box;
        cue.phrase = supported(phrase) && element.text.includes(phrase) ? phrase : element.text;
      }
    }
    cues.push(cue);
  }
  return cues.length <= 3
    ? cues
    : [cues[0], cues[Math.floor(cues.length / 2)], cues[cues.length - 1]];
}

export function cueAt(cues: VisualCue[] | undefined, narration: string, progress: number) {
  if (!cues?.length) return;
  let current = cues[0];
  for (let i = 1; i < cues.length; i++) {
    const phrase = cues[i].phrase;
    const at = phrase ? narration.indexOf(phrase) / narration.length : -1;
    if (progress < (at > 0 ? at : i / cues.length)) break;
    current = cues[i];
  }
  return current;
}

/** A phrase on the current page beats an estimated timestamp. A phrase
 * from a different sentence must never hold that page or its annotations. */
export function passageCue(cues: VisualCue[] | undefined, narration: string, progress: number, passage: string) {
  const clean = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const text = clean(passage);
  const current = cueAt(cues, narration, progress);
  const matches = (c: VisualCue) => c.phrase && text.includes(clean(c.phrase));
  if (current && matches(current)) return current;
  return cues?.find(matches) ?? (current?.phrase && text ? undefined : current);
}

// Favor the longest uninterrupted view in the sentence. An open capture
// implicitly ends at the next capture, even on older incomplete timelines.
export function representativeShot(shots: readonly ShareShot[], startMs: number, endMs: number,
  excluded?: ReadonlySet<string>) {
  let best: ShareShot | undefined;
  let score = 0;
  for (const [index, shot] of shots.entries()) {
    if (excluded?.has(shot.url)) continue;
    const until = Math.min(shot.endMs ?? Infinity, shots[index + 1]?.startMs ?? Infinity);
    const overlap = Math.min(until, Math.max(startMs + 1, endMs)) - Math.max(shot.startMs, startMs);
    if (overlap > score) {
      score = overlap;
      best = shot;
    }
  }
  return best;
}

export function sceneAt(scenes: readonly Scene[] | undefined, seconds: number | null) {
  if (!scenes || seconds == null) return;
  for (let i = scenes.length - 1; i >= 0; i--) {
    const scene = scenes[i];
    if (scene.atMs <= seconds * 1000) return scene;
  }
}

export function activeCamera<
  T extends { identity: string; isSpeaking: boolean; audioLevel: number },
>(cameras: T[], previous?: string) {
  const last = cameras.find((c) => c.identity === previous);
  if (last?.isSpeaking) return last;
  return (
    cameras.filter((c) => c.isSpeaking).sort((a, b) => b.audioLevel - a.audioLevel)[0] ??
    last ??
    cameras[0]
  );
}

export function isSceneKind(value: unknown): value is Scene['kind'] {
  return value === 'camera' || value === 'screen' || value === 'voice' || value === 'document';
}

// Notes-only captures can remain "open" until recording ends, even after
// someone stopped presenting. Don't infer a new topic's visual from that
// duration alone. A matching phrase or an actual screen event is evidence.
export function staleCapture(shot: ShareShot, topicStart: number | null, scene: Scene | undefined, cue?: VisualCue) {
  if (scene?.kind === 'screen' || topicStart == null) return false;
  if (cue?.shot != null && cue.shot === shot.id && cue.phrase) return false;
  return topicStart * 1000 - shot.startMs > 12000;
}
