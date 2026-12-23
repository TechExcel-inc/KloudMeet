'use client';

import { useEffect, useState, useRef, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { CuteConfirmPopup } from './CuteConfirmPopup';
import {
  ArrowUpRight,
  Type,
  List,
  Timer,
  Minus,
  Circle,
  Square,
  Pencil,
  Ungroup,
  Undo2,
  Redo2,
  Trash2,
  Check,
  X,
  MousePointer2,
  PenLine,
  MoreHorizontal,
  Plus,
  ChevronDown,
} from 'lucide-react';
import { authFetch } from './kloudSession';
import { clock } from './writingDocument';
import { useI18n } from './i18n';
import {
  joinPen,
  ungroupPen,
  penStrokes,
  penProgress,
  resizeElement,
  resizeHandles,
  selectionHandles,
  defaultTiming,
  annotationFrames,
  activeAnnotationFrame,
  onReplaySurface,
  type AnnotationFrame,
  narrationTiming,
  strokeProgress,
  drawingTools,
  type DrawingTool,
  type ReplayMark,
} from './replayAnnotations';
import { drawSeconds, type ShotPlan, type PlannedMark, markPath } from './writingMarks';
import {
  ANNOTATION_COLORS,
  ANNOTATION_WEIGHTS,
  DEFAULT_COLOR,
  DEFAULT_WIDTH,
  arrowHeadLength,
  arrowTriangle,
  badgeInk,
  ellipsePath,
  linePath,
  penOutline,
  pushRecent,
  rectPath,
  snapEnd,
  strokePx,
} from './annotationStyle';
import s from './ReplayDrawing.module.css';

type Layer = { version: string; marks: ReplayMark[] };
type State = {
  revision: string;
  editable: boolean;
  url: string;
  shared: Layer | null;
};
type Tool = DrawingTool | 'move';
// Single-key shortcuts shown on the tool buttons.
const keys: Record<Tool, string> = { move: 'V', arrow: 'A', line: 'L', rect: 'R', ellipse: 'O', pen: 'P', text: 'T' };
const RECENT_KEY = 'kloudmeet.annotate.recentColors';
type Weight = 3 | 5 | 8;
const icons = {
  text: Type,
  arrow: ArrowUpRight,
  line: Minus,
  rect: Square,
  ellipse: Circle,
  pen: Pencil,
  move: MousePointer2,
};
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const buttons = ['move', ...drawingTools] as const;
const maxMarks = 200;

export function useReplayDrawing({
  recordingKey,
  writingId,
  frame,
  section,
  line,
  seconds,
  starts,
  audio,
  jump,
  lineStart,
  lineEnd,
  inkSeconds,
  paused,
  proposals,
  requestAI,
  busy,
  origin,
  panelHost,
  timelineHost,
  totalSeconds,
}: {
  recordingKey: string;
  writingId: string;
  frame: string | null;
  section: number;
  line: number;
  seconds: number;
  starts: number[];
  audio: React.RefObject<HTMLAudioElement | null>;
  jump: (section: number, seconds: number) => void;
  lineStart: number;
  lineEnd: number;
  inkSeconds: number;
  paused: boolean;
  proposals: PlannedMark[];
  requestAI?: () => void;
  busy: boolean;
  /** Meeting this write came from. Shown just left of the annotation checkbox; the arrow and the id return there. */
  origin?: { href: string; meetingId: number | null; length: number };
  /** Where the topics and AI suggestions go while annotating (the reading panel). Without it they open from a button. */
  panelHost?: HTMLElement | null;
  /** Where the annotation timeline goes while annotating (under the player). */
  timelineHost?: HTMLElement | null;
  /** Length of the whole play, for the annotation timeline. */
  totalSeconds?: number;
}) {
  const { t } = useI18n();
  const label = (key: string) => t('replay.ink.' + key);
  const url =
    '/api/recordings/' +
    encodeURIComponent(recordingKey) +
    '/writing/annotations?write=' +
    encodeURIComponent(writingId);
  const [state, setState] = useState<State | null>(null);
  const [marks, setMarks] = useState<ReplayMark[]>([]);
  const [undo, setUndo] = useState<ReplayMark[][]>([]);
  const [redo, setRedo] = useState<ReplayMark[][]>([]);
  const [tool, setTool] = useState<Tool>('move');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [weight, setWeight] = useState<Weight>(DEFAULT_WIDTH);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      if (Array.isArray(saved)) setRecent(saved.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 6));
    } catch {
      /* Recent colors are a convenience only. */
    }
  }, []);
  function rememberCustom(value: string) {
    const next = pushRecent(recent, value);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* Private mode: keep them for this visit. */
    }
  }
  const [selected, select] = useState('');
  // An explicit dismissal lasts until the next seek or playback pause.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [separateAt, setSeparateAt] = useState('');
  const [popup, setPopup] = useState<
    'list' | 'timing' | 'text' | 'last' | 'deleteFrame' | 'color' | 'elementColor' | 'topics' | null
  >(null);
  // The topic whose ⋯ menu is open, and the one being deleted from it.
  const [topicMenu, setTopicMenu] = useState('');
  const [deleting, setDeleting] = useState<AnnotationFrame | null>(null);
  const [pending, setPending] = useState<ReplayMark | null>(null);
  const [textMark, editText] = useState<ReplayMark | null>(null);
  function startText(mark: ReplayMark) {
    editText(mark);
    setPopup('text');
  }
  const bar = useRef<HTMLDivElement>(null);
  const [reload, refresh] = useState(0);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [review, setReview] = useState(0);
  const editable = state?.url === url && state.editable;

  const pointMs = Math.round(seconds * 1000);
  const clockMs = Math.round((starts[section] ?? 0) * 1000) + pointMs;
  const offset = (m: ReplayMark) => Math.round(starts[m.section] * 1000);
  const position = section + ':' + pointMs;
  const frames = annotationFrames(marks, starts);
  const activeFrame = activeAnnotationFrame(frames, clockMs, frame);
  const target = separateAt === position && activeFrame?.time !== clockMs ? undefined : activeFrame;
  const otherFrames = frames.filter((f) => f !== target);
  const toolbarOpen = !!(editable && paused && (enabled ?? !!activeFrame));
  const editing = toolbarOpen && !!frame;
  const inFrame = (m: ReplayMark) => !!target?.elements.includes(m);
  function close() {
    setPopup(null);
    select('');
    setPending(null);
    setEnabled(false);
    setSeparateAt('');
    setTopicMenu('');
  }
  useEffect(() => {
    if (!popup && !topicMenu) return;
    // Any click outside the toolbars and panels closes what they opened; the picture included.
    const dismiss = (e: globalThis.PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('[data-ink-pop]')) return;
      setPopup(null);
      setTopicMenu('');
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [popup, topicMenu]);
  const current = marks.filter((m) => m.section === section && m.frame === frame);
  const active = marks.filter(
    (m) =>
      !m.hidden &&
      onReplaySurface(m, frame) &&
      (m.timing
        ? (editing && inFrame(m)) || strokeProgress(m.timing, clockMs - offset(m)) !== null
        : m.section === section && m.line <= line && m.until >= line),
  );
  const penSession = useRef(new Set<string>());
  useEffect(() => {
    penSession.current.clear();
  }, [tool, editing, position, frame, url]);
  // Keep the last stroke through an empty click or canceled drag, but hide handles until Pointer.
  const [penDown, setPenDown] = useState(false);
  const selectedMark = active.find((m) => m.id === selected);
  const picked = tool === 'pen' ? undefined : selectedMark;
  const lastStroke = editing && tool === 'pen' && !penDown ? selected : '';
  useEffect(() => {
    if (!lastStroke) return;
    const timer = window.setTimeout(() => setTool('move'), 5000);
    return () => window.clearTimeout(timer);
  }, [lastStroke]);
  const excluded = new Set(current.flatMap((m) => (m.ai ? [m.ai] : [])));
  const candidates = proposals.filter((m) => !excluded.has(m.id));
  const proposal = candidates[review % candidates.length];
  useEffect(() => {
    setState(null);
    setMarks([]);
    setNotice('');
    setEnabled(null);
    setDirty(false);
    setSaving(false);
    const c = new AbortController();
    authFetch(url, { signal: c.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: State = await r.json();
        if (c.signal.aborted) return;
        setUndo([]);
        setRedo([]);
        setDirty(false);
        setState({ ...data, url });
        setMarks(data.shared?.marks ?? []);
      })
      .catch(() => {
        if (!c.signal.aborted) setNotice('loadError');
      });
    return () => c.abort();
  }, [url, reload]);
  useEffect(() => {
    setEnabled((previous) => (paused && previous ? true : null));
    if (!paused) setTool('move');
    setSeparateAt('');
    setTopicMenu('');
    setPenDown(false);
    select('');
    setPopup(null);
    setPending(null);
    setReview(0);
  }, [paused, position, frame, url]);
  useEffect(() => {
    if (!picked) setPopup((p) => (p === 'timing' || p === 'last' || p === 'elementColor' ? null : p));
  }, [picked]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function change(next: ReplayMark[]) {
    if (next.length > maxMarks) {
      setNotice('limit');
      return;
    }
    setUndo((u) => [...u.slice(-29), marks]);
    setRedo([]);
    setMarks(next);
    setDirty(true);
  }
  function commitNew(mark: ReplayMark) {
    if (mark.shape === 'pen' && !mark.ai) {
      for (const id of Array.from(penSession.current).reverse()) {
        const previous = marks.find((m) => m.id === id);
        const joined = previous && joinPen(previous, mark);
        if (!joined) continue;
        change(marks.map((m) => (m === previous ? joined : m)));
        select(id);
        return;
      }
      penSession.current.add(mark.id);
    }
    change([...marks, mark]);
    if (mark.hidden) return;
    select(mark.id);
    if (mark.shape !== 'pen' || mark.ai) setTool('move');
    if (mark.ai && mark.timing && mark.timing.pointMs !== pointMs) {
      jump(mark.section, mark.timing.pointMs / 1000);
    }
  }
  function update(m: ReplayMark) {
    if (marks.some((old) => old.id === m.id)) {
      change(marks.map((old) => (old.id === m.id ? m : old)));
      select(m.id);
      return;
    }
    const mark = m.timing
      ? m
      : {
          ...m,
          section: target?.section ?? section,
          timing: {
            ...defaultTiming(target?.ms ?? pointMs),
            delayMs: target ? clockMs - target.time : 0,
          },
        };
    if (
      !mark.hidden &&
      !frames.some((f) => f.section === mark.section && f.ms === mark.timing?.pointMs)
    ) {
      setPopup(null);
      setPending(mark);
      return;
    }
    commitNew(mark);
  }
  function reviewAI(hidden: boolean) {
    if (!proposal || !frame) return;
    const shape = proposal.shape;
    const sequence = Math.max(inkSeconds, ...proposals.map((m) => m.delay + m.draw + 0.35));
    const timing = narrationTiming(lineStart, lineEnd, sequence, proposal);
    update({
      id: crypto.randomUUID(),
      section,
      line,
      until: line,
      frame,
      ai: proposal.id,
      timing,
      hidden,
      points: proposal.points,
      shape,
      color: proposal.color,
    });
  }
  // Announce versions only. Each tab must independently authorize its read.

  useEffect(() => {
    if (!state || state.url !== url || dirty || saving) return;
    const c = new AbortController();
    let checkId = 0;
    const check = async () => {
      const id = ++checkId;
      try {
        const r = await authFetch(url, { signal: c.signal, cache: 'no-store' });
        if (!r.ok) return;
        const data: State = await r.json();
        if (c.signal.aborted || id !== checkId) return;
        if (data.revision !== state.revision) {
          setNotice('conflict');
          return;
        }
        if (data.shared?.version === state.shared?.version && data.editable === state.editable)
          return;
        setState({ ...data, url });
        setMarks(data.shared?.marks ?? []);
        setUndo([]);
        setRedo([]);
        select('');
        setPending(null);
        setEnabled(null);
        setPopup(null);
      } catch {
        /* Keep the current replay usable while offline. */
      }
    };
    const bc =
      typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('replay-ink:' + url);

    if (bc) bc.onmessage = check;
    window.addEventListener('focus', check);
    return () => {
      c.abort();
      bc?.close();
      window.removeEventListener('focus', check);
    };
  }, [url, state, dirty, saving]);
  // Only one versioned write at a time. Later edits are sent with the returned version.
  const latest = useRef(marks);
  const session = useRef(0);
  useEffect(() => {
    session.current++;
  }, [url, reload]);
  useEffect(() => {
    latest.current = marks;
    if (!editable || !state || !dirty || saving || notice === 'conflict' || notice === 'saveError')
      return;
    const token = session.current;
    setSaving(true);
    void authFetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: 'meeting',
        revision: state.revision,
        version: state.shared?.version,
        marks,
      }),
    })
      .then(async (response) => {
        if (!response.ok) throw Error(response.status === 409 ? 'conflict' : 'saveError');
        const shared: Layer = await response.json();
        if (session.current !== token) return;
        setState({ ...state, shared });
        if (latest.current === marks) setDirty(false);
        if (typeof BroadcastChannel !== 'undefined') {
          const sender = new BroadcastChannel('replay-ink:' + url);
          sender.postMessage(shared.version);
          sender.close();
        }
      })
      .catch((e) => {
        if (session.current === token)
          setNotice(e.message === 'conflict' ? 'conflict' : 'saveError');
      })
      .finally(() => {
        if (session.current === token) setSaving(false);
      });
  }, [dirty, editable, marks, notice, saving, state, url]);

  function remove(match: (m: ReplayMark) => boolean) {
    change(marks.flatMap((m) => (!match(m) ? [m] : m.ai ? [{ ...m, hidden: true }] : [])));
    select('');
  }
  function deleteSelected() {
    if (!picked) return;
    if (frames.some((f) => f.elements.length === 1 && f.elements[0] === picked)) setPopup('last');
    else remove((m) => m === picked);
  }
  useEffect(() => {
    if (!editing || !picked || popup || pending) return;
    const onDelete = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      const el = e.target;
      if (
        !(el instanceof Element) ||
        el.closest(
          'input, textarea, select, [contenteditable], [role="textbox"], dialog, [role="dialog"], [role="alertdialog"]',
        )
      )
        return;
      if (
        el !== document.body &&
        !bar.current?.contains(el) &&
        !el.closest('svg[data-active="yes"]')
      )
        return;
      e.preventDefault();
      deleteSelected();
    };
    window.addEventListener('keydown', onDelete);
    return () => window.removeEventListener('keydown', onDelete);
  });
  function timingField(key: 'delayMs' | 'durationMs' | 'drawMs') {
    if (!picked?.timing) return null;
    const timing = picked.timing;
    return (
      <label>
        {label(key)}{' '}
        <input
          type="number"
          min={key === 'durationMs' ? 0.001 : 0}
          max={key === 'drawMs' ? timing.durationMs / 1000 : 86400}
          step="any"
          key={picked.id + key + timing[key]}
          defaultValue={timing[key] / 1000}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const input = e.currentTarget;
            const value = Math.round(input.valueAsNumber * 1000);
            input.value = String(timing[key] / 1000);
            if (
              !Number.isFinite(value) ||
              value < 0 ||
              value > 86400000 ||
              value === timing[key] ||
              (key === 'durationMs' && !value) ||
              (key === 'drawMs' && value > timing.durationMs)
            )
              return;
            const next = { ...timing, [key]: value };
            next.drawMs = Math.min(next.durationMs, next.drawMs);
            update({ ...picked, timing: next });
          }}
        />
      </label>
    );
  }
  function btn(key: string, icon: ReactNode, fn: () => void, disabled = false, pressed?: boolean) {
    return (
      <button
        type="button"
        key={key}
        title={label(key)}
        aria-label={label(key)}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={fn}
      >
        {icon}
      </button>
    );
  }
  function summary(p: AnnotationFrame) {
    const count = p.elements.length;
    return [
      stamp(p.time),
      p.duration / 1000 + ' s',
      t(count === 1 ? 'replay.ink.element' : 'replay.ink.elements', { n: count }),
    ].join(' · ');
  }
  const topicName = (p: AnnotationFrame) =>
    t('replay.ink.topic', { n: frames.indexOf(p) + 1, at: stamp(p.time) });
  const count = (p: AnnotationFrame) =>
    t(p.elements.length === 1 ? 'replay.ink.element' : 'replay.ink.elements', { n: p.elements.length });
  function visit(p: AnnotationFrame) {
    // Jumping to a topic while annotating keeps the editor open there.
    setEnabled(toolbarOpen ? true : null);
    setPopup(null);
    setSeparateAt('');
    setTool('move');
    select('');
    jump(p.section, p.ms / 1000);
  }
  function timeline(total: number) {
    if (!frames.length || !(total > 0)) return null;
    return (
      <div className={s.timeline} role="group" aria-label={label('frames')}>
        {frames.map((p) => (
          <button
            type="button"
            key={p.section + ':' + p.ms}
            title={topicName(p) + ' · ' + count(p)}
            aria-label={topicName(p) + ' · ' + stamp(p.time) + ' · ' + count(p)}
            aria-pressed={p === activeFrame}
            style={{ left: Math.min(100, p.time / (total * 10)) + '%' }}
            onClick={() => visit(p)}
          />
        ))}
      </div>
    );
  }
  // V A L R O P T pick a tool while annotating, the way the buttons show.
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target;
      if (
        el instanceof Element &&
        el.closest('input, textarea, select, [contenteditable], [role="textbox"], dialog')
      )
        return;
      const next = buttons.find((k) => keys[k] === e.key.toUpperCase());
      if (!next) return;
      e.preventDefault();
      penSession.current.clear();
      setTool(next);
      if (next !== 'move') select('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  function enter() {
    if (toolbarOpen) {
      close();
      return;
    }
    const media = audio.current;
    if (media && !media.paused) media.pause();
    setEnabled(true);
    setTool(target ? 'move' : 'arrow');
  }
  function undoLast() {
    setRedo([marks, ...redo]);
    setMarks(undo[undo.length - 1]);
    setUndo(undo.slice(0, -1));
    setDirty(true);
  }
  function redoLast() {
    setUndo([...undo, marks]);
    setMarks(redo[0]);
    setRedo(redo.slice(1));
    setDirty(true);
  }
  function newHere() {
    if (target && target.time < clockMs) {
      setSeparateAt(position);
      select('');
    }
    setTool('arrow');
    setPopup(null);
  }
  const appearAt = (m: ReplayMark) => offset(m) + m.timing!.pointMs + m.timing!.delayMs;
  const endAt = (m: ReplayMark) => appearAt(m) + m.timing!.durationMs;
  const seconds1 = (ms: number) => String(Math.round(ms / 100) / 10);

  // Status lives in the header pill: saved, saving, failed, changed elsewhere, nothing to annotate.
  const status = notice
    ? notice
    : saving
      ? 'saving'
      : toolbarOpen && !frame
        ? 'noSurface'
        : 'saved';

  const colorPanel = (
    value: string,
    width: Weight,
    onColor: (c: string) => void,
    onWidth: (w: Weight) => void,
  ) => (
    <div className={s.colorPanel} data-ink-pop="" role="group" aria-label={label('colorWeight')}>
      <strong>{label('color')}</strong>
      <div className={s.swatches}>
        {ANNOTATION_COLORS.map((c) => (
          <button
            type="button"
            key={c.hex}
            className={s.swatch}
            style={{ background: c.hex }}
            title={label('colors.' + c.key)}
            aria-label={label('colors.' + c.key)}
            aria-pressed={value.toLowerCase() === c.hex}
            onClick={() => onColor(c.hex)}
          >
            {value.toLowerCase() === c.hex && <Check aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className={s.recentRow}>
        <span>{label('recent')}</span>
        {recent.map((c) => (
          <button
            type="button"
            key={c}
            className={s.swatch}
            style={{ background: c }}
            aria-label={c}
            title={c}
            aria-pressed={value.toLowerCase() === c}
            onClick={() => onColor(c)}
          >
            {value.toLowerCase() === c && <Check aria-hidden="true" />}
          </button>
        ))}
        <label className={s.custom}>
          <span className={s.rainbow} aria-hidden="true" />
          {label('custom')}
          <input
            type="color"
            value={value}
            onChange={(e) => {
              onColor(e.target.value);
              rememberCustom(e.target.value);
            }}
          />
        </label>
      </div>
      <hr />
      <strong>{label('weight')}</strong>
      {ANNOTATION_WEIGHTS.map((w) => (
        <button
          type="button"
          key={w.key}
          className={s.weightRow}
          aria-pressed={width === w.width}
          onClick={() => onWidth(w.width)}
        >
          <span>{label('weights.' + w.key)}</span>
          <svg viewBox="0 0 160 24" aria-hidden="true">
            <path d="M4 18 C 50 4, 110 4, 156 18" stroke={value} strokeWidth={w.width * 0.9} fill="none" strokeLinecap="round" />
          </svg>
        </button>
      ))}
    </div>
  );
  const swatchButton = (value: string, width: number, open: boolean, onClick: () => void, key: string) => (
    <button
      type="button"
      className={s.colorButton}
      title={label('colorWeight')}
      aria-label={label('colorWeight')}
      aria-expanded={open}
      onClick={onClick}
      key={key}
    >
      <span className={s.dot} style={{ background: value }} />
      <span className={s.weightBar} style={{ height: Math.max(2, width * 0.6) }} />
      <ChevronDown aria-hidden="true" />
    </button>
  );

  // The bar over the selected element: its color and weight, when it shows, and delete.
  function elementBar(m: ReplayMark) {
    const width = (m.width ?? DEFAULT_WIDTH) as Weight;
    return (
      <div className={s.elementBar} data-ink-pop="" role="toolbar" aria-label={label('element')}>
        {m.shape !== 'text' &&
          swatchButton(m.color, width, popup === 'elementColor', () =>
            setPopup(popup === 'elementColor' ? null : 'elementColor'),
          'color')}
        {m.shape === 'text' && (
          <button
            type="button"
            className={s.colorButton}
            title={label('color')}
            aria-label={label('color')}
            aria-expanded={popup === 'elementColor'}
            onClick={() => setPopup(popup === 'elementColor' ? null : 'elementColor')}
          >
            <span className={s.dot} style={{ background: m.color }} />
            <ChevronDown aria-hidden="true" />
          </button>
        )}
        {m.timing && (
          <button
            type="button"
            className={s.timingButton}
            aria-expanded={popup === 'timing'}
            title={label('timing')}
            onClick={() => setPopup(popup === 'timing' ? null : 'timing')}
          >
            <Timer aria-hidden="true" />
            {label('whenShown').replace('{at}', stamp(appearAt(m))).replace('{s}', seconds1(m.timing.durationMs))}
          </button>
        )}
        {m.breaks && btn('ungroup', <Ungroup />, () => change(marks.flatMap((x) => (x === m ? ungroupPen(x) : [x]))))}
        {m.shape === 'text' && btn('editText', <Pencil />, () => startText(m))}
        <span className={s.sep} />
        <span className={s.danger}>{btn('delete', <Trash2 />, deleteSelected)}</span>
        {popup === 'elementColor' &&
          colorPanel(
            m.color,
            width,
            (c) => update({ ...m, color: c }),
            (w) => update({ ...m, width: w }),
          )}
        {popup === 'timing' && m.timing && timingEditor(m)}
      </div>
    );
  }

  // Board 7: one bar shows how long it waits, draws and stays; drag its end, or type exact seconds.
  function timingEditor(m: ReplayMark) {
    const timing = m.timing!;
    const topicStart = offset(m) + timing.pointMs;
    const span = Math.max(1000, (timing.delayMs + timing.durationMs) * 1.15);
    const pct = (ms: number) => Math.min(100, (ms / span) * 100) + '%';
    return (
      <div className={s.timingPop} data-ink-pop="" role="group" aria-label={label('timing')}>
        <div
          className={s.timeTrack}
          onPointerDown={(e) => {
            const handle = (e.target as Element).closest('[data-end]');
            if (!handle) return;
            e.preventDefault();
            const track = e.currentTarget.getBoundingClientRect();
            const el = e.currentTarget;
            el.setPointerCapture(e.pointerId);
            const move = (ev: globalThis.PointerEvent) => {
              const ms = Math.round(((ev.clientX - track.left) / track.width) * span / 100) * 100 - timing.delayMs;
              const durationMs = Math.max(500, Math.min(86400000, ms));
              const node = el.querySelector<HTMLElement>('[data-show]');
              if (node) node.style.width = `calc(${pct(timing.delayMs + durationMs)} - ${pct(timing.delayMs + Math.min(timing.drawMs, durationMs))})`;
              el.dataset.ms = String(durationMs);
            };
            const up = () => {
              el.removeEventListener('pointermove', move);
              el.removeEventListener('pointerup', up);
              const durationMs = Number(el.dataset.ms);
              delete el.dataset.ms;
              if (durationMs && durationMs !== timing.durationMs)
                update({ ...m, timing: { ...timing, durationMs, drawMs: Math.min(timing.drawMs, durationMs) } });
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
          }}
        >
          <span className={s.waitSeg} style={{ left: 0, width: pct(timing.delayMs) }} />
          <span
            className={s.drawSeg}
            style={{ left: pct(timing.delayMs), width: `calc(${pct(timing.delayMs + timing.drawMs)} - ${pct(timing.delayMs)})`, background: m.color }}
          />
          <span
            data-show=""
            className={s.showSeg}
            style={{
              left: pct(timing.delayMs + timing.drawMs),
              width: `calc(${pct(timing.delayMs + timing.durationMs)} - ${pct(timing.delayMs + timing.drawMs)})`,
              background: m.color,
            }}
          />
          <span
            data-end=""
            className={s.endHandle}
            style={{ left: pct(timing.delayMs + timing.durationMs) }}
            title={label('dragEnd')}
          />
        </div>
        <div className={s.timeLabels}>
          <span>{label('topicStart').replace('{at}', stamp(topicStart))}</span>
          <span>{label('appears').replace('{at}', stamp(topicStart + timing.delayMs))}</span>
          <span>{label('disappears').replace('{at}', stamp(topicStart + timing.delayMs + timing.durationMs))}</span>
        </div>
        <div className={s.timeFields}>
          {timingField('delayMs')}
          {timingField('drawMs')}
          {timingField('durationMs')}
        </div>
      </div>
    );
  }

  function topicThumb(p: AnnotationFrame) {
    return (
      <svg className={s.thumb} viewBox="0 0 72 40" aria-hidden="true">
        {p.elements.map((m) => {
          const stroke = { stroke: m.color, strokeWidth: 2, fill: 'none', strokeLinecap: 'round' as const };
          if (m.shape === 'text') {
            const [x, y, , v] = m.points;
            return <rect key={m.id} x={x * 72} y={y * 40} width={18} height={Math.max(4, (v - y) * 40)} rx={2} fill={m.color} />;
          }
          if (m.shape === 'pen')
            return <path key={m.id} d={penStrokes(m).map((path) => path.map((v, i) => (i % 2 ? v * 40 : (i ? ' L' : 'M') + v * 72 + ' ')).join('')).join(' ')} {...stroke} />;
          if (m.shape === 'rect') return <path key={m.id} d={rectPath(m.points, 72, 40)} {...stroke} />;
          if (m.shape === 'ellipse') return <path key={m.id} d={ellipsePath(m.points, 72, 40)} {...stroke} />;
          if (m.shape === 'line' || m.shape === 'arrow') return <path key={m.id} d={linePath(m.points, 72, 40)} {...stroke} />;
          return <path key={m.id} d={markPath({ shape: m.shape, points: m.points }, 72, 40)} {...stroke} />;
        })}
      </svg>
    );
  }

  const left = proposal ? candidates.length : 0;
  const proposalAt = (() => {
    if (!proposal) return null;
    const sequence = Math.max(inkSeconds, ...proposals.map((m) => m.delay + m.draw + 0.35));
    const timing = narrationTiming(lineStart, lineEnd, sequence, proposal);
    return Math.round((starts[section] ?? 0) * 1000) + timing.pointMs + timing.delayMs;
  })();

  // Board 6, right: the topics, then AI suggestions.
  const panel = editing || toolbarOpen ? (
    <div className={s.panel} data-ink-pop="" role="region" aria-label={label('frames')}>
      <div className={s.panelHead}>
        <h3>{label('frames')}</h3>
        {editing && (
          <button
            type="button"
            className={s.outline}
            disabled={!!target && target.time === clockMs}
            title={target && target.time === clockMs ? label('current') : undefined}
            onClick={newHere}
          >
            <Plus aria-hidden="true" />
            {label('separate')}
          </button>
        )}
      </div>
      {!frames.length && <p className={s.muted}>{label('noTopics')}</p>}
      <div className={s.topics}>
        {frames.map((p) => {
          const key = p.section + ':' + p.ms;
          return (
            <div key={key} className={s.topic} data-current={p === target ? 'yes' : undefined}>
              <button type="button" className={s.topicMain} aria-pressed={p === target} onClick={() => visit(p)}>
                {topicThumb(p)}
                <span>
                  <strong>{topicName(p)}</strong>
                  <small>
                    {count(p)} · {label('showsUntil').replace('{at}', stamp(p.time + p.duration))}
                  </small>
                </span>
              </button>
              {editing && (
                <button
                  type="button"
                  className={s.topicMore}
                  aria-label={label('topicActions')}
                  title={label('topicActions')}
                  aria-expanded={topicMenu === key}
                  onClick={() => setTopicMenu(topicMenu === key ? '' : key)}
                >
                  <MoreHorizontal aria-hidden="true" />
                </button>
              )}
              {topicMenu === key && (
                <div className={s.topicMenu} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={s.dangerText}
                    onClick={() => {
                      setTopicMenu('');
                      setDeleting(p);
                      setPopup('deleteFrame');
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    {label('deleteTopic')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {editing && (
        <>
          <div className={s.panelHead}>
            <h3>{label('aiSuggestions')}</h3>
            {proposals.length > 0 && (
              <span className={s.muted}>
                {label('left').replace('{n}', String(left)).replace('{total}', String(proposals.length))}
              </span>
            )}
          </div>
          {proposal && (
            <div className={s.suggestion}>
              <div>
                <strong>{proposal.label ?? label(proposal.shape)}</strong>
                {proposalAt !== null && <span className={s.muted}>{stamp(proposalAt)}</span>}
              </div>
              <div className={s.suggestionActions}>
                <button type="button" className={s.primary} onClick={() => reviewAI(false)}>
                  {label('acceptShort')}
                </button>
                <button type="button" className={s.outline} onClick={() => reviewAI(true)}>
                  {label('rejectShort')}
                </button>
                {candidates.length > 1 && (
                  <button type="button" className={s.link} onClick={() => setReview(review + 1)}>
                    {label('nextShort')} ›
                  </button>
                )}
              </div>
            </div>
          )}
          <button
            type="button"
            className={s.outlineWide}
            title={!requestAI && !proposal ? t('replay.write.marksUnavailable') : undefined}
            disabled={busy || !requestAI}
            onClick={() => requestAI?.()}
          >
            {busy ? t('replay.write.marksPreparing') : label(proposals.length ? 'again' : 'suggest')}
          </button>
        </>
      )}
    </div>
  ) : null;

  // Board 6, bottom: every element as a bar from when it appears to when it goes.
  const [dragBar, setDragBar] = useState<{ id: string; delayMs: number; durationMs: number } | null>(null);
  function timelineCard(total: number) {
    if (!(total > 0)) return null;
    const totalMs = total * 1000;
    const steps = [5, 10, 15, 30, 60, 120, 300, 600, 1200];
    const step = (steps.find((v) => total / v <= 6) ?? 1800) * 1000;
    const ticks: number[] = [];
    for (let v = 0; v < totalMs - step * 0.35; v += step) ticks.push(v);
    const lanes: number[] = [];
    const bars = frames.flatMap((p) =>
      p.elements.map((m) => {
        const live = dragBar?.id === m.id ? { ...m.timing!, ...dragBar } : m.timing!;
        const from = p.time + live.delayMs;
        const to = from + live.durationMs;
        let lane = lanes.findIndex((end) => end <= from);
        if (lane < 0) lane = lanes.push(to) - 1;
        else lanes[lane] = to;
        return { m, p, from, to, lane, live };
      }),
    );
    const ghost = proposal && proposalAt !== null ? { from: proposalAt, to: proposalAt + 10000 } : null;
    const pc = (ms: number) => Math.max(0, Math.min(100, (ms / totalMs) * 100)) + '%';
    const laneCount = Math.max(2, lanes.length + (ghost ? 1 : 0));
    function dragEnd(e: React.PointerEvent<HTMLSpanElement>, m: ReplayMark, which: 'start' | 'end') {
      e.preventDefault();
      e.stopPropagation();
      const track = (e.currentTarget.closest('[data-track]') as HTMLElement).getBoundingClientRect();
      const timing = m.timing!;
      const x0 = e.clientX;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      let next = { delayMs: timing.delayMs, durationMs: timing.durationMs };
      const move = (ev: globalThis.PointerEvent) => {
        const delta = Math.round((((ev.clientX - x0) / track.width) * totalMs) / 100) * 100;
        if (which === 'end') next = { delayMs: timing.delayMs, durationMs: Math.max(500, timing.durationMs + delta) };
        else {
          const delayMs = Math.max(0, Math.min(timing.delayMs + timing.durationMs - 500, timing.delayMs + delta));
          next = { delayMs, durationMs: timing.delayMs + timing.durationMs - delayMs };
        }
        setDragBar({ id: m.id, ...next });
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        setDragBar(null);
        if (next.delayMs !== timing.delayMs || next.durationMs !== timing.durationMs)
          update({ ...m, timing: { ...timing, ...next, drawMs: Math.min(timing.drawMs, next.durationMs) } });
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    }
    return (
      <div className={s.timelineCard} data-ink-pop="" role="group" aria-label={label('timelineTitle')}>
        <div className={s.timelineHead}>
          <strong>{label('timelineTitle')}</strong>
          <span>{label('timelineHint')}</span>
        </div>
        <div className={s.axis}>
          {ticks.map((v) => (
            <span key={v} style={{ left: pc(v) }}>
              {clock(v / 1000)}
            </span>
          ))}
          <span style={{ left: '100%' }}>{clock(total)}</span>
        </div>
        <div
          className={s.track}
          data-track=""
          style={{ height: laneCount * 22 + 6 }}
          onPointerDown={(e) => {
            if ((e.target as Element).closest('[data-bar]')) return;
            const r = e.currentTarget.getBoundingClientRect();
            const ms = ((e.clientX - r.left) / r.width) * totalMs;
            let index = 0;
            starts.forEach((v, i) => {
              if (Number.isFinite(v) && v * 1000 <= ms) index = i;
            });
            setEnabled(true);
            jump(index, Math.max(0, ms / 1000 - (starts[index] ?? 0)));
          }}
        >
          {bars.map(({ m, p, from, to, lane }) => (
            <button
              type="button"
              key={m.id}
              data-bar=""
              className={s.timeBar}
              data-selected={m.id === selected ? 'yes' : undefined}
              title={`${topicName(p)} · ${label(m.shape)} · ${stamp(from)}–${stamp(to)}`}
              style={{ left: pc(from), width: `calc(${pc(to)} - ${pc(from)})`, top: lane * 22 + 4, background: m.color }}
              onClick={() => visit(p)}
            >
              <span className={s.barEnd} data-side="start" onPointerDown={(e) => dragEnd(e, m, 'start')} />
              <span className={s.barEnd} data-side="end" onPointerDown={(e) => dragEnd(e, m, 'end')} />
            </button>
          ))}
          {ghost && (
            <span
              className={s.ghostBar}
              title={proposal?.label ?? label('aiSuggestions')}
              style={{ left: pc(ghost.from), width: `calc(${pc(ghost.to)} - ${pc(ghost.from)})`, top: lanes.length * 22 + 4 }}
            />
          )}
          <span className={s.playhead} style={{ left: pc(clockMs) }} />
        </div>
      </div>
    );
  }

  const code =
    origin && origin.meetingId != null && origin.meetingId > 0 ? `Meeting${origin.meetingId}` : '';
  const length = origin && origin.length > 0 ? clock(origin.length) : '';
  const deleteTarget = popup === 'deleteFrame' ? (deleting ?? target) : undefined;
  const toolbar = (
    <>
      <div className={s.lead}>
        {origin && (code || length) && (
          <span className={s.origin}>
            <Link
              className={s.originBack}
              data-meet-back=""
              href={origin.href}
              aria-label={t('replay.returnToMeeting')}
              title={t('replay.returnToMeeting')}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </Link>
            {code && (
              <Link className={s.originId} href={origin.href}>
                {code}
              </Link>
            )}
            {length && <span className={s.originTime}>{length}</span>}
          </span>
        )}
        {toolbarOpen && (
          <>
            <button
              type="button"
              className={s.status}
              data-state={status}
              role="status"
              onClick={() => {
                if (notice === 'conflict' || notice === 'loadError') refresh((n) => n + 1);
                else if (notice) setNotice('');
              }}
            >
              <span className={s.statusDot} aria-hidden="true" />
              {status === 'saved' || status === 'saving'
                ? label('annotating') + ' · ' + label(status)
                : label('status.' + status)}
            </button>
            <button type="button" className={s.doneButton} onClick={close}>
              {label('done')}
            </button>
          </>
        )}
        {!editable && paused && frames.length > 0 && (
          <div className={s.bar} ref={bar} data-ink-pop="">
            <button
              type="button"
              title={label('frames')}
              aria-label={label('frames')}
              aria-expanded={popup === 'list'}
              onClick={() => setPopup(popup === 'list' ? null : 'list')}
            >
              <List />
            </button>
            {popup === 'list' && (
              <div className={`${s.popup} ${s.themeMenu}`} role="group" aria-label={label('frames')}>
                <strong>{label(activeFrame ? 'current' : 'empty')}</strong>
                {frames.map((p) => (
                  <button type="button" key={p.section + ':' + p.ms} aria-pressed={p === activeFrame} onClick={() => visit(p)}>
                    {summary(p)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {editing && (
        <div className={s.secondary} data-ink-row="">
          <div
            ref={bar}
            className={s.bar}
            data-ink-pop=""
            role="toolbar"
            aria-label={t('annotation.toolbar')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                if (popup) setPopup(null);
                else close();
              }
            }}
          >
            <div className={s.tools}>
              {buttons.map((k) => {
                const Icon = icons[k];
                return (
                  <button
                    type="button"
                    key={k}
                    className={s.toolButton}
                    title={label(k) + ' (' + keys[k] + ')'}
                    aria-label={label(k)}
                    aria-keyshortcuts={keys[k]}
                    aria-pressed={tool === k}
                    onClick={() => {
                      penSession.current.clear();
                      setTool(k);
                      if (k !== 'move' || tool !== 'pen') select('');
                    }}
                  >
                    <Icon />
                    <kbd>{keys[k]}</kbd>
                  </button>
                );
              })}
              <span className={s.sep} />
              {swatchButton(picked?.color ?? color, picked?.width ?? weight, popup === 'color', () =>
                setPopup(popup === 'color' ? null : 'color'),
              'color')}
              <span className={s.sep} />
              {btn('undo', <Undo2 />, undoLast, !undo.length)}
              {btn('redo', <Redo2 />, redoLast, !redo.length)}
              {!panelHost &&
                btn('frames', <List />, () => setPopup(popup === 'topics' ? null : 'topics'), false, popup === 'topics')}
            </div>
            {popup === 'color' &&
              colorPanel(
                picked?.color ?? color,
                (picked?.width ?? weight) as Weight,
                (c) => {
                  setColor(c);
                  if (picked) update({ ...picked, color: c });
                },
                (w) => {
                  setWeight(w);
                  if (picked && picked.shape !== 'text') update({ ...picked, width: w });
                },
              )}
            {popup === 'text' && textMark && (
              <form
                className={s.popup}
                key={textMark.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = String(new FormData(e.currentTarget).get('text') ?? '').trim();
                  if (!text) return;
                  update({ ...textMark, text });
                  setPopup(null);
                }}
              >
                <label>
                  {label('text')}
                  <input
                    name="text"
                    type="text"
                    required
                    maxLength={240}
                    autoFocus
                    defaultValue={textMark.text}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') e.stopPropagation();
                    }}
                  />
                </label>
                <button type="submit">{label('apply')}</button>
              </form>
            )}
          </div>
          {popup === 'topics' && !panelHost && <div className={s.topicsPopup}>{panel}</div>}
        </div>
      )}
      {((popup === 'last' && picked) || deleteTarget) && (
        <CuteConfirmPopup
          badge={deleteTarget ? stamp(deleteTarget.time) : stamp(picked ? appearAt(picked) : clockMs)}
          title={label('deleteFrame')}
          message={label(popup === 'last' ? 'confirmLast' : 'confirmDelete')}
          confirmLabel={label('deleteTopic')}
          onCancel={() => {
            setPopup(null);
            setDeleting(null);
          }}
          onConfirm={() => {
            if (popup === 'last') remove((m) => m === picked);
            else if (deleteTarget) remove((m) => deleteTarget.elements.includes(m));
            setPopup(null);
            setDeleting(null);
          }}
        />
      )}
      {toolbarOpen && panelHost && panel && createPortal(panel, panelHost)}
      {editing && timelineHost && createPortal(timelineCard(totalSeconds ?? 0), timelineHost)}
      {editing && pending?.timing && (
        <CuteConfirmPopup
          badge={stamp(offset(pending) + pending.timing.pointMs)}
          title={label('createTitle')}
          message={label('confirmCreate')}
          confirmLabel={label('create')}
          onCancel={() => {
            setPending(null);
            select('');
            setSeparateAt('');
            if (pending.shape === 'text') {
              editText(pending);
              setPopup('text');
            }
          }}
          onConfirm={() => {
            setPending(null);
            commitNew(pending);
          }}
        />
      )}
      {notice && !toolbarOpen && (
        <button
          type="button"
          className={s.notice}
          onClick={() => {
            if (notice === 'conflict' || notice === 'loadError') refresh((n) => n + 1);
            else setNotice('');
          }}
          role="status"
        >
          {label(notice)}
        </button>
      )}
    </>
  );

  // Board 7: the way in is on the player. It pauses first; people who can't annotate see why.
  const enterButton =
    state && state.url === url ? (
      <button
        type="button"
        className={s.enter}
        disabled={!editable}
        aria-pressed={toolbarOpen}
        title={editable ? label('enter') : label('hostOnly')}
        aria-label={editable ? label('enter') : label('hostOnly')}
        onClick={enter}
      >
        <PenLine aria-hidden="true" />
        <span>{label('enter')}</span>
      </button>
    ) : null;

  const layer = frame ? (
    <DrawingLayer
      key={frame + ':' + section + ':' + line}
      {...{ tool, frame, section, line, update, startText, setPenDown }}
      color={color}
      width={weight}
      selected={tool === 'pen' ? '' : selected}
      audio={audio}
      starts={starts}
      seconds={seconds}
      bar={picked && !pending ? elementBar(picked) : null}
      active={
        editing
          ? pending
            ? [...active, pending]
            : active
          : marks.filter(
              (m) =>
                onReplaySurface(m, frame) &&
                !m.hidden &&
                (m.timing || (!m.ai && active.includes(m))),
            )
      }
      editing={editing}
      select={select}
    />
  ) : null;
  return { toolbar, timeline, layer, editing, excluded, active, proposal, enter: enterButton };
}

function stamp(ms: number) {
  return (
    Math.floor(ms / 60000) +
    ':' +
    ((ms % 60000) / 1000)
      .toFixed(3)
      .padStart(6, '0')
      .replace(/\.?0+$/, '')
  );
}

// Text keeps its natural width on a colored badge: font size follows the box height.
function textMetrics(m: ReplayMark, w: number, h: number) {
  const height = Math.max(8, (m.points[3] - m.points[1]) * h);
  const font = height * 0.6;
  const chars = [...(m.text ?? '')];
  const ems = chars.reduce((sum, ch) => sum + (/[⺀-￯]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.54), 0);
  const pad = height * 0.32;
  const width = Math.min(w - m.points[0] * w, ems * font + pad * 2);
  return { height, font, pad, width };
}

// The box a mark shows in, 0–1, for selection: text uses its badge, not the stored box.
function shownBox(m: ReplayMark, w: number, h: number): ReplayMark {
  if (m.shape !== 'text') return m;
  const { width } = textMetrics(m, w, h);
  return { ...m, points: [m.points[0], m.points[1], m.points[0] + width / Math.max(1, w), m.points[3]] };
}

function DrawingLayer({
  startText,
  audio,
  starts,
  seconds,
  active,
  tool,
  color,
  width,
  frame,
  section,
  line,
  update,
  editing,
  selected,
  setPenDown,
  select,
  bar,
}: {
  startText: (m: ReplayMark) => void;
  active: ReplayMark[];
  audio: React.RefObject<HTMLAudioElement | null>;
  starts: number[];
  seconds: number;
  tool: Tool;
  color: string;
  width: 3 | 5 | 8;
  frame: string;
  section: number;
  line: number;
  update: (m: ReplayMark) => void;
  editing: boolean;
  selected: string;
  setPenDown: (down: boolean) => void;
  select: (id: string) => void;
  bar: ReactNode;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, resize] = useState([1, 1]);
  const [draft, preview] = useState<ReplayMark | null>(null);
  const drag = useRef<{
    start: number[];
    initial: ReplayMark;
    pointer: number;
    handle?: number;
  } | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) =>
      resize([e.contentRect.width, e.contentRect.height]),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!editing) {
      setPenDown(false);
      drag.current = null;
      preview(null);
      return;
    }
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPenDown(false);
        drag.current = null;
        preview(null);
      }
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [editing, setPenDown]);
  const [time, tick] = useState(seconds);
  const timed = active.some((m) => m.timing);
  useEffect(() => {
    const media = audio.current;
    if (!media || editing || !timed) return;
    let id = 0;
    function step() {
      cancelAnimationFrame(id);
      tick(media!.currentTime);
      if (!media!.paused) id = requestAnimationFrame(step);
    }
    step();
    media.addEventListener('play', step);
    return () => {
      cancelAnimationFrame(id);
      media.removeEventListener('play', step);
    };
  }, [audio, editing, timed, section]);
  const [w, h] = size;
  function point(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  }
  function start(e: PointerEvent<SVGSVGElement>) {
    if (!editing || e.button !== 0 || !e.isPrimary) return;
    // The selected element's bar handles its own clicks.
    if ((e.target as Element).closest('[data-ink-pop]')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.focus({ preventScroll: true });
    const [x, y] = point(e);
    const hit = (e.target as Element).closest('[data-mark]')?.getAttribute('data-mark');
    const handle = (e.target as Element).getAttribute('data-handle');
    const initial: ReplayMark | undefined =
      tool === 'move' || handle !== null
        ? active.find((m) => m.id === hit)
        : {
            id: crypto.randomUUID(),
            section,
            frame,
            line,
            until: line,
            shape: tool,
            color,
            ...(tool !== 'text' ? { width } : {}),
            points: [x, y, x, y],
            ...(tool === 'pen' ? { path: [x, y] } : {}),
          };
    if (tool === 'pen') setPenDown(true);
    else select(initial?.id ?? '');
    if (!initial) return;
    if (handle === null && tool === 'text') {
      const left = Math.min(x, 0.74),
        top = Math.min(y, 0.93);
      startText({ ...initial, points: [left, top, left + 0.26, top + 0.06] });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      start: [x, y],
      initial,
      pointer: e.pointerId,
      handle: handle === null ? undefined : Number(handle),
    };
    preview(initial);
  }
  function draw(e: PointerEvent<SVGSVGElement>, end = false) {
    const d = drag.current;
    if (!editing || !d || e.pointerId !== d.pointer) return;
    let [x, y] = point(e);
    const m = d.initial;
    let next: ReplayMark;
    if (d.handle !== undefined) {
      next = resizeElement(m, d.handle, x, y);
    } else if (tool === 'move') {
      const points = m.path ?? m.points;
      const delta = [x - d.start[0], y - d.start[1]].map((v, i) => {
        const values = points.filter((_, j) => j % 2 === i);
        return Math.max(-Math.min(...values), Math.min(1 - Math.max(...values), v));
      });
      const shift = (v: number, i: number) => clamp(v + delta[i % 2]);
      next = {
        ...m,
        points: m.points.map(shift) as ReplayMark['points'],
        ...(m.path ? { path: m.path.map(shift) } : {}),
      };
    } else {
      const [a, b] = d.start;
      const box = m.shape === 'rect' || m.shape === 'ellipse';
      // Shift keeps a line or arrow at 0°, 45° or 90°.
      if (e.shiftKey && (m.shape === 'line' || m.shape === 'arrow')) [x, y] = snapEnd(a, b, x, y, w, h);
      if (m.path && m.path.length < 1024) m.path.push(x, y);
      next = {
        ...m,
        points: box
          ? [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)]
          : [a, b, x, y],
      };
    }
    if (!end) {
      preview(next);
      return;
    }
    drag.current = null;
    setPenDown(false);
    preview(null);
    if (
      Math.hypot((x - d.start[0]) * w, (y - d.start[1]) * h) > 2 ||
      (tool === 'pen' && (next.path?.length ?? 0) > 6)
    ) {
      update(next);
    }
  }
  const shown = [...active.filter((m) => m.id !== draft?.id), ...(draft ? [draft] : [])];
  const chosen = editing ? shown.find((m) => m.id === selected) : undefined;
  const chosenBox = chosen ? resizeHandles(shownBox(chosen, w, h)) : null;
  return (
    <svg
      ref={ref}
      className={s.canvas}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (drag.current && (e.key === 'Delete' || e.key === 'Backspace')) e.preventDefault();
      }}
      data-active={editing ? 'yes' : 'no'}
      data-tool={tool}
      aria-label="Replay drawing"
      onPointerDown={start}
      onPointerMove={(e) => draw(e)}
      onPointerUp={(e) => draw(e, true)}
      onPointerCancel={() => {
        setPenDown(false);
        drag.current = null;
        preview(null);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {shown.map((m) => {
        const elapsed =
          (audio.current?.paused ? seconds : time) + starts[section] - starts[m.section];
        const drawn =
          editing || !m.timing ? 1 : strokeProgress(m.timing, Math.round(elapsed * 1000));
        // At the exact start, Done should leave a visible preview until playback resumes.
        const progress = drawn === 0 && audio.current?.paused ? 1 : drawn;
        if (progress === null || progress === 0) return null;
        return (
          <g key={m.id} data-mark={m.id} data-shape={m.shape}>
            <MarkShape m={m} w={w} h={h} progress={progress} editing={editing} startText={startText} />
          </g>
        );
      })}
      {chosen && chosenBox && (
        <g className={s.selection} data-mark={chosen.id}>
          {chosenBox.length === 4 && (
            <rect
              x={chosenBox[0][0] * w - 5}
              y={chosenBox[0][1] * h - 5}
              width={(chosenBox[2][0] - chosenBox[0][0]) * w + 10}
              height={(chosenBox[2][1] - chosenBox[0][1]) * h + 10}
            />
          )}
          {(chosen.shape === 'text' ? resizeHandles(shownBox(chosen, w, h)) : selectionHandles(chosen)).map(([x, y], i) => (
            <rect
              key={i}
              data-handle={i}
              className={s.handle}
              x={x * w - 4.5 + (chosenBox.length === 4 ? (i === 0 || i === 3 || i === 7 ? -5 : i === 1 || i === 2 || i === 5 ? 5 : 0) : 0)}
              y={y * h - 4.5 + (chosenBox.length === 4 ? (i === 0 || i === 1 || i === 4 ? -5 : i === 2 || i === 3 || i === 6 ? 5 : 0) : 0)}
              width={9}
              height={9}
              style={{
                cursor:
                  chosen.shape === 'line' || chosen.shape === 'arrow'
                    ? 'crosshair'
                    : i === 4 || i === 6
                      ? 'ns-resize'
                      : i === 5 || i === 7
                        ? 'ew-resize'
                        : i % 2
                          ? 'nesw-resize'
                          : 'nwse-resize',
              }}
            />
          ))}
        </g>
      )}
      {editing && chosen && chosenBox && bar && !drag.current && (
        <foreignObject x={0} y={0} width={w} height={h} className={s.barHost}>
          <div
            className={s.barAnchor}
            style={{
              left: Math.max(4, Math.min(w - 320, chosenBox[0][0] * w - 5)),
              ...(chosenBox[0][1] * h > 56
                ? { top: chosenBox[0][1] * h - 52 }
                : { top: Math.min(h - 44, Math.max(...chosenBox.map((p) => p[1])) * h + 12) }),
            }}
          >
            {bar}
          </div>
        </foreignObject>
      )}
    </svg>
  );
}

// One element in the new style (board 8): straight lines with a solid head, 6px corners, a closed
// ellipse, a nib pen, a badge for text, and the AI highlighter, underline, cross and tick.
function MarkShape({
  m,
  w,
  h,
  progress,
  editing,
  startText,
}: {
  m: ReplayMark;
  w: number;
  h: number;
  progress: number;
  editing: boolean;
  startText: (m: ReplayMark) => void;
}) {
  const sw = strokePx(m.width, w);
  const dash = { pathLength: 1, strokeDasharray: '1 1', strokeDashoffset: 1 - progress };
  const line = { stroke: m.color, fill: 'none', strokeWidth: sw, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const hit = (d: string) => editing && <path d={d} stroke="transparent" strokeWidth={Math.max(16, sw + 10)} fill="none" />;
  switch (m.shape) {
    case 'text': {
      const { height, font, pad, width } = textMetrics(m, w, h);
      return (
        <g
          opacity={progress}
          onDoubleClick={() => {
            if (editing) startText(m);
          }}
        >
          <rect x={m.points[0] * w} y={m.points[1] * h} width={width} height={height} rx={Math.min(8, height / 4)} fill={m.color} />
          <text
            x={m.points[0] * w + pad}
            y={m.points[1] * h + height / 2}
            dominantBaseline="central"
            fill={badgeInk(m.color)}
            fontWeight={700}
            fontSize={font}
          >
            {m.text}
          </text>
        </g>
      );
    }
    case 'pen':
      return (
        <>
          {penStrokes(m).map((path, i, all) => {
            const fraction = penProgress(progress, i, all.length);
            if (fraction <= 0) return null;
            const d = penOutline(path, w, h, sw * 1.15, fraction);
            return (
              <g key={i}>
                {editing && <path d={d} stroke="transparent" strokeWidth={14} fill="none" />}
                <path d={d} fill={m.color} stroke="none" />
              </g>
            );
          })}
        </>
      );
    case 'arrow': {
      const head = arrowHeadLength(m.points, w, h, sw);
      const d = linePath(m.points, w, h, head);
      return (
        <>
          {hit(d)}
          <path d={d} {...line} {...dash} />
          {progress === 1 && (
            <path
              className={editing ? undefined : s.headPop}
              style={{ transformOrigin: `${m.points[2] * w}px ${m.points[3] * h}px` }}
              d={arrowTriangle(m.points, w, h, sw)}
              fill={m.color}
              stroke={m.color}
              strokeWidth={1}
              strokeLinejoin="round"
            />
          )}
        </>
      );
    }
    case 'line': {
      const d = linePath(m.points, w, h);
      return (
        <>
          {hit(d)}
          <path d={d} {...line} {...dash} />
        </>
      );
    }
    case 'rect':
    case 'ellipse': {
      const d = m.shape === 'rect' ? rectPath(m.points, w, h) : ellipsePath(m.points, w, h);
      return (
        <>
          {hit(d)}
          <path d={d} {...line} {...dash} />
        </>
      );
    }
    case 'brush': {
      // A real highlighter: broad, see-through, under the text.
      const d = linePath(m.points, w, h);
      return (
        <>
          {hit(d)}
          <path d={d} {...line} strokeWidth={(13 * w) / 1000} strokeLinecap="butt" opacity={0.42} style={{ mixBlendMode: 'multiply' }} {...dash} />
        </>
      );
    }
    case 'underline': {
      const d = linePath(m.points, w, h);
      return (
        <>
          {hit(d)}
          <path d={d} {...line} strokeWidth={(4 * w) / 1000} {...dash} />
        </>
      );
    }
    default: {
      // Cross is always red and tick always green, so they read the same everywhere.
      const d = markPath({ shape: m.shape, points: m.points }, w, h);
      const tone = m.shape === 'cross' ? '#ef4444' : m.shape === 'tick' ? '#22c55e' : m.color;
      return (
        <>
          {hit(d)}
          <path d={d} {...line} stroke={tone} {...dash} />
        </>
      );
    }
  }
}

export function replayPlan(
  rawPlan: ShotPlan | null,
  drawing: ReturnType<typeof useReplayDrawing>,
): ShotPlan | null {
  // Preserve the old sentence-driven pen for previously approved AI marks.
  // Newly approved marks use the same timed layer as manual strokes.
  const accepted = drawing.editing
    ? []
    : drawing.active.flatMap((mark) => {
        if (mark.timing || !mark.ai || mark.shape === 'pen' || mark.shape === 'text') return [];
        const original = rawPlan?.marks.find((item) => item.id === mark.ai);
        return [
          {
            id: mark.id,
            shape: mark.shape,
            line: mark.line,
            color: mark.color,
            points: mark.points,
            delay: original?.delay ?? 0.25,
            draw: drawSeconds(mark.shape),
          },
        ];
      });
  return rawPlan || accepted.length
    ? {
        ink: rawPlan?.ink ?? [],
        inkSeconds: rawPlan?.inkSeconds ?? 0,
        marks: [
          ...(rawPlan?.marks ?? []).filter((mark) => !drawing.excluded.has(mark.id)),
          ...accepted,
        ],
      }
    : null;
}
