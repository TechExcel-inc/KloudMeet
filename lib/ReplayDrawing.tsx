'use client';

import { useEffect, useState, useRef, type PointerEvent, type ReactNode } from 'react';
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
import { drawSeconds, type ShotPlan, type PlannedMark, arrowHead, markPath } from './writingMarks';
import s from './ReplayDrawing.module.css';

type Layer = { version: string; marks: ReplayMark[] };
type State = {
  revision: string;
  editable: boolean;
  url: string;
  shared: Layer | null;
};
type Tool = DrawingTool | 'move';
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
  const [color, setColor] = useState('#ff5449');
  const [selected, select] = useState('');
  // An explicit dismissal lasts until the next seek or playback pause.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [separateAt, setSeparateAt] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [popup, setPopup] = useState<'list' | 'timing' | 'text' | 'last' | 'deleteFrame' | null>(
    null,
  );
  const [pending, setPending] = useState<ReplayMark | null>(null);
  const [textMark, editText] = useState<ReplayMark | null>(null);
  function startText(mark: ReplayMark) {
    editText(mark);
    setPopup('text');
  }
  const bar = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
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
    setReviewing(false);
  }
  useEffect(() => {
    if (!popup) return;
    const dismiss = (e: globalThis.PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setPopup(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [popup]);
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
    const row = tools.current;
    if (row && reviewing && proposal?.id) row.scrollLeft = row.scrollWidth;
  }, [reviewing, proposal?.id]);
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
    setReviewing(false);
    setPenDown(false);
    select('');
    setPopup(null);
    setPending(null);
    setReview(0);
  }, [paused, position, frame, url]);
  useEffect(() => {
    if (!picked) setPopup((p) => (p === 'timing' || p === 'last' ? null : p));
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
  function visit(p: AnnotationFrame) {
    setEnabled(null);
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
            title={stamp(p.time)}
            aria-label={label('frames') + ' ' + stamp(p.time)}
            aria-pressed={p === activeFrame}
            style={{ left: Math.min(100, p.time / (total * 10)) + '%' }}
            onClick={() => visit(p)}
          />
        ))}
      </div>
    );
  }
  const code =
    origin && origin.meetingId != null && origin.meetingId > 0 ? `Meeting${origin.meetingId}` : '';
  const length = origin && origin.length > 0 ? clock(origin.length) : '';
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
        {editable && (
          <label className={s.toggle} title={label(paused ? 'enable' : 'pause')}>
            <input
              type="checkbox"
              aria-label={label('enable')}
              checked={toolbarOpen}
              disabled={!paused}
              onChange={(event) => {
                if (!event.currentTarget.checked) close();
                else {
                  setEnabled(true);
                  setTool(target ? 'move' : 'arrow');
                }
              }}
            />
            <span>{label('enable')}</span>
          </label>
        )}
      </div>
      {(toolbarOpen || (paused && !editable && frames.length > 0)) && (
        <div className={s.secondary} data-ink-row="">
          <div
            ref={bar}
            className={s.bar}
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
            {toolbarOpen && !frame && <span role="status">{label('noSurface')}</span>}
            {editing && (
              <>
                <div ref={tools} className={s.tools}>
                  {buttons.map((k) => {
                    const Icon = icons[k];
                    return btn(
                      k,
                      <Icon />,
                      () => {
                        penSession.current.clear();
                        setTool(k);
                        if (k !== 'move' || tool !== 'pen') select('');
                      },
                      false,
                      tool === k,
                    );
                  })}
                  <input
                    type="color"
                    aria-label={label('color')}
                    value={picked?.color ?? color}
                    onChange={(e) => {
                      setColor(e.target.value);
                      if (picked) update({ ...picked, color: e.target.value });
                    }}
                  />
                  {btn(
                    'undo',
                    <Undo2 />,
                    () => {
                      setRedo([marks, ...redo]);
                      setMarks(undo[undo.length - 1]);
                      setUndo(undo.slice(0, -1));
                      setDirty(true);
                    },
                    !undo.length,
                  )}
                  {btn(
                    'redo',
                    <Redo2 />,
                    () => {
                      setUndo([...undo, marks]);
                      setMarks(redo[0]);
                      setRedo(redo.slice(1));
                      setDirty(true);
                    },
                    !redo.length,
                  )}
                  {picked?.breaks &&
                    btn('ungroup', <Ungroup />, () => {
                      change(marks.flatMap((m) => (m === picked ? ungroupPen(m) : [m])));
                    })}
                  {picked?.shape === 'text' &&
                    btn('editText', label('editText'), () => startText(picked))}
                  {btn('delete', <Trash2 />, deleteSelected, !picked)}
                  {btn(
                    'timing',
                    <Timer />,
                    () => setPopup(popup === 'timing' ? null : 'timing'),
                    !picked?.timing,
                    popup === 'timing',
                  )}
                  {proposal && reviewing && (
                    <>
                      <span>
                        AI {(review % candidates.length) + 1}/{candidates.length}{' '}
                        {proposal.label ?? label(proposal.shape)}
                      </span>
                      {btn('accept', <Check />, () => reviewAI(false))}
                      {btn('reject', <X />, () => reviewAI(true))}
                      {candidates.length > 1 && btn('next', '›', () => setReview(review + 1))}
                    </>
                  )}
                </div>
                {btn('done', label('done'), close)}
              </>
            )}
            <button
              type="button"
              title={label('frames')}
              aria-label={label('frames')}
              aria-expanded={popup === 'list'}
              onClick={() => setPopup(popup === 'list' ? null : 'list')}
            >
              <List />
            </button>
            {saving && (
              <span className={s.saving} role="status">
                {label('saving')}
              </span>
            )}
            {((popup === 'last' && picked) || (popup === 'deleteFrame' && target)) && (
              <div role="alertdialog" aria-label={label('deleteFrame')} className={s.popup}>
                <strong>{label(popup === 'last' ? 'confirmLast' : 'confirmDelete')}</strong>
                <button type="button" autoFocus onClick={() => setPopup(null)}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className={s.danger}
                  onClick={() => {
                    remove(popup === 'last' ? (m) => m === picked : inFrame);
                    setPopup(null);
                  }}
                >
                  {label('deleteFrame')}
                </button>
              </div>
            )}
            {popup === 'list' && (
              <div
                className={`${s.popup} ${s.themeMenu}`}
                role="group"
                aria-label={label('frames')}
              >
                <strong>{label(target ? 'current' : 'empty')}</strong>
                {target && (
                  <button type="button" aria-pressed onClick={() => visit(target)}>
                    {summary(target)}
                  </button>
                )}
                {editing && (
                  <>
                    <button
                      type="button"
                      title={
                        !requestAI && !proposal ? t('replay.write.marksUnavailable') : undefined
                      }
                      disabled={busy || (!requestAI && !proposal)}
                      onClick={() => {
                        setPopup(null);
                        setReviewing(true);
                        if (!proposal) requestAI?.();
                      }}
                    >
                      {busy ? t('replay.write.marksPreparing') : label('suggest')}
                    </button>
                    {target && target.time < clockMs && (
                      <button
                        type="button"
                        onClick={() => {
                          setSeparateAt(position);
                          select('');
                          setTool('arrow');
                          setPopup(null);
                        }}
                      >
                        {label('separate')}
                      </button>
                    )}
                    <button
                      type="button"
                      className={s.danger}
                      disabled={!target}
                      onClick={() => setPopup('deleteFrame')}
                    >
                      {label('deleteFrame')}
                    </button>
                  </>
                )}
                {!!otherFrames.length && <strong>{label('frames')}</strong>}
                {otherFrames.map((p) => (
                  <button
                    type="button"
                    key={p.section + ':' + p.ms}
                    aria-pressed={p === activeFrame}
                    onClick={() => visit(p)}
                  >
                    {summary(p)}
                  </button>
                ))}
              </div>
            )}
            {popup === 'text' && textMark && editing && (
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
            {popup === 'timing' && editing && picked?.timing && (
              <div className={s.popup} key={picked.id} role="group" aria-label={label('timing')}>
                <strong>{label('timing')}</strong>
                <span>
                  {label('start')} {stamp(offset(picked) + picked.timing.pointMs)}
                </span>
                {timingField('delayMs')}
                {timingField('drawMs')}
                {timingField('durationMs')}
                <span>
                  {label('end')}{' '}
                  {stamp(
                    offset(picked) +
                      picked.timing.pointMs +
                      picked.timing.delayMs +
                      picked.timing.durationMs,
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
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
      {notice && (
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
  const layer = frame ? (
    <DrawingLayer
      key={frame + ':' + section + ':' + line}
      {...{ tool, color, frame, section, line, update, startText, setPenDown }}
      selected={tool === 'pen' ? '' : selected}
      audio={audio}
      starts={starts}
      seconds={seconds}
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
  return { toolbar, timeline, layer, editing, excluded, active, proposal };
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

function DrawingLayer({
  startText,
  audio,
  starts,
  seconds,
  active,
  tool,
  color,
  frame,
  section,
  line,
  update,
  editing,
  selected,
  setPenDown,
  select,
}: {
  startText: (m: ReplayMark) => void;
  active: ReplayMark[];
  audio: React.RefObject<HTMLAudioElement | null>;
  starts: number[];
  seconds: number;
  tool: Tool;
  color: string;
  frame: string;
  section: number;
  line: number;
  update: (m: ReplayMark) => void;
  editing: boolean;
  selected: string;
  setPenDown: (down: boolean) => void;
  select: (id: string) => void;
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
            points: [x, y, x, y],
            ...(tool === 'pen' ? { path: [x, y] } : {}),
          };
    if (tool === 'pen') setPenDown(true);
    else select(initial?.id ?? '');
    if (!initial) return;
    if (handle === null && tool === 'text') {
      const left = Math.min(x, 0.74),
        top = Math.min(y, 0.91);
      startText({ ...initial, points: [left, top, left + 0.26, top + 0.09] });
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
    const [x, y] = point(e);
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
      {[...active.filter((m) => m.id !== draft?.id), ...(draft ? [draft] : [])].map((m) => {
        const elapsed =
          (audio.current?.paused ? seconds : time) + starts[section] - starts[m.section];
        const drawn =
          editing || !m.timing ? 1 : strokeProgress(m.timing, Math.round(elapsed * 1000));
        // At the exact start, Done should leave a visible preview until playback resumes.
        const progress = drawn === 0 && audio.current?.paused ? 1 : drawn;
        if (progress === null || progress === 0) return null;
        const paths =
          m.shape === 'text'
            ? []
            : m.shape === 'pen'
              ? penStrokes(m).map((path) =>
                  path.map((v, i) => (i % 2 ? v * h : (i ? ' L' : 'M') + v * w + ' ')).join(''),
                )
              : [markPath({ shape: m.shape, points: m.points }, w, h)];
        return (
          <g
            key={m.id}
            data-mark={m.id}
            stroke={m.color}
            fill="none"
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {m.shape === 'text' ? (
              <svg
                x={m.points[0] * w}
                y={m.points[1] * h}
                width={(m.points[2] - m.points[0]) * w}
                height={(m.points[3] - m.points[1]) * h}
                opacity={progress}
                onDoubleClick={() => {
                  if (editing) startText(m);
                }}
              >
                <rect width="100%" height="100%" fill="transparent" stroke="none" />
                <text
                  x="2%"
                  y="75%"
                  fill={m.color}
                  stroke="#111827"
                  strokeWidth={1.5}
                  paintOrder="stroke"
                  fontWeight={600}
                  fontSize={Math.max(1, (m.points[3] - m.points[1]) * h * 0.77)}
                  textLength={Math.max(1, (m.points[2] - m.points[0]) * w * 0.96)}
                  lengthAdjust="spacingAndGlyphs"
                >
                  {m.text}
                </text>
              </svg>
            ) : (
              <>
                {paths.map((path, i) => {
                  const fraction = penProgress(progress, i, paths.length);
                  return (
                    fraction > 0 && (
                      <g key={i}>
                        {editing && <path d={path} stroke="transparent" strokeWidth={16} />}
                        <path
                          d={path}
                          pathLength={1}
                          strokeDasharray="1 1"
                          strokeDashoffset={1 - fraction}
                        />
                      </g>
                    )
                  );
                })}
                {m.shape === 'arrow' && progress === 1 && <path d={arrowHead(m, w, h)} />}
              </>
            )}
            {editing &&
              selected === m.id &&
              resizeHandles(m).map(([x, y], i) => (
                <circle
                  key={i}
                  data-handle={i}
                  cx={x * w}
                  cy={y * h}
                  r={6}
                  fill="white"
                  strokeWidth={2}
                  style={{
                    cursor:
                      m.shape === 'line' || m.shape === 'arrow'
                        ? 'crosshair'
                        : i % 2
                          ? 'nesw-resize'
                          : 'nwse-resize',
                  }}
                />
              ))}
          </g>
        );
      })}
    </svg>
  );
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
