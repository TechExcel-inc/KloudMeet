'use client';

import { useEffect, useState, useRef, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  MapPin,
  Minus,
  Circle,
  Square,
  Pencil,
  Undo2,
  Redo2,
  Trash2,
  Eye,
  EyeOff,
  Check,
  X,
  MousePointer2,
  Sparkles,
} from 'lucide-react';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import {
  defaultTiming,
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
  pause,
  lineStart,
  lineEnd,
  inkSeconds,
  paused,
  proposals,
  requestAI,
  busy,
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
  pause: () => void;
  lineStart: number;
  lineEnd: number;
  inkSeconds: number;
  paused: boolean;
  proposals: PlannedMark[];
  requestAI?: () => void;
  busy: boolean;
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
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState('#ff5449');
  const [selected, select] = useState('');
  const [opened, open] = useState(false);
  const [reload, refresh] = useState(0);
  const [visible, show] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [review, setReview] = useState(0);
  const editable = state?.url === url && state.editable;
  const editing = editable && opened && paused && !!frame;
  const pointMs = Math.round(seconds * 1000);
  const clockMs = Math.round((starts[section] ?? 0) * 1000) + pointMs;
  const offset = (m: ReplayMark) => Math.round(starts[m.section] * 1000);
  const atPoint = (m: ReplayMark) => m.section === section && m.timing?.pointMs === pointMs;
  const points = Array.from(
    new Map(
      marks.flatMap((m) =>
        m.timing && !m.hidden && Number.isFinite(offset(m))
          ? [
              [
                m.section + ':' + m.timing.pointMs,
                { section: m.section, ms: m.timing.pointMs, time: offset(m) + m.timing.pointMs },
              ] as const,
            ]
          : [],
      ),
    ).values(),
  ).sort((a, b) => a.time - b.time);
  const current = marks.filter((m) => m.section === section && m.frame === frame);
  const active = marks.filter(
    (m) =>
      !m.hidden &&
      m.frame === frame &&
      (m.timing
        ? (editing && atPoint(m)) || strokeProgress(m.timing, clockMs - offset(m)) !== null
        : m.section === section && m.line <= line && m.until >= line),
  );
  const picked = active.find((m) => m.id === selected);
  const excluded = new Set(current.flatMap((m) => (m.ai ? [m.ai] : [])));
  const candidates = proposals.filter((m) => !excluded.has(m.id));
  const proposal = candidates[review % candidates.length];
  useEffect(() => {
    setState(null);
    setMarks([]);
    setNotice('');
    open(false);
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
    if (audio.current && !audio.current.paused) {
      open(false);
      select('');
    }
    setReview(0);
  }, [paused, frame, section, line, audio, pointMs]);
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
  function update(m: ReplayMark) {
    change(
      marks.some((a) => a.id === m.id)
        ? marks.map((a) => (a.id === m.id ? m : a))
        : [...marks, { ...m, timing: m.timing ?? defaultTiming(pointMs) }],
    );
    select(m.id);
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
    if (!hidden) {
      setTool('move');
      if (timing.pointMs !== pointMs) jump(section, timing.pointMs / 1000);
    }
  }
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
  function visit(p: { section: number; ms: number }) {
    show(true);
    setTool('move');
    open(!!editable);
    select('');
    jump(p.section, p.ms / 1000);
  }
  function timeline(total: number) {
    if (!points.length || !(total > 0)) return null;
    return (
      <div className={s.timeline} role="group" aria-label={label('points')}>
        {points.map((p) => (
          <button
            type="button"
            key={p.section + ':' + p.ms}
            title={stamp(p.time)}
            aria-label={label('points') + ' ' + stamp(p.time)}
            aria-pressed={section === p.section && pointMs === p.ms}
            style={{ left: Math.min(100, p.time / (total * 10)) + '%' }}
            onClick={() => visit(p)}
          />
        ))}
      </div>
    );
  }
  const toolbar = (
    <>
      {(editable || points.length > 0) && (
        <div
          className={s.bar}
          role="toolbar"
          aria-label={t('annotation.toolbar')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') open(false);
          }}
        >
          {points.length > 0 && (
            <div className={s.points} aria-label={label('points')}>
              <MapPin />
              {points.map((p) => (
                <button
                  type="button"
                  key={p.section + ':' + p.ms}
                  aria-pressed={section === p.section && pointMs === p.ms}
                  onClick={() => visit(p)}
                >
                  {stamp(p.time)}
                </button>
              ))}
            </div>
          )}
          {editable &&
            frame &&
            (!editing ? (
              <>
                {btn(
                  'annotate',
                  <>
                    <Pencil />
                    {label('annotate')}
                    {dirty ? ' •' : ''}
                  </>,
                  () => {
                    pause();
                    show(true);
                    open(true);
                  },
                )}
                {requestAI &&
                  btn(
                    'suggest',
                    <>
                      <Sparkles />
                      {label('suggest')}
                    </>,
                    requestAI,
                    busy,
                  )}
              </>
            ) : (
              <>
                {buttons.map((k) => {
                  const Icon = icons[k];
                  return btn(
                    k,
                    <Icon />,
                    () => {
                      setTool(k);
                      select('');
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
                {btn('delete', <Trash2 />, () => remove((m) => m === picked), !picked)}
                {btn(
                  'deletePoint',
                  label('deletePoint'),
                  () => remove(atPoint),
                  !marks.some((m) => atPoint(m) && !m.hidden),
                )}
                <span>{stamp(clockMs)}</span>
                {picked?.timing && (
                  <div className={s.timing} key={picked.id}>
                    {timingField('delayMs')}
                    {timingField('drawMs')}
                    {timingField('durationMs')}
                  </div>
                )}
                {proposal && (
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
                {btn('done', label('done'), () => open(false))}
              </>
            ))}
          {saving && <span role="status">{label('saving')}</span>}
          {!editing &&
            btn('visibility', visible ? <Eye /> : <EyeOff />, () => show(!visible), false, visible)}
        </div>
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
  const layer =
    visible && frame ? (
      <DrawingLayer
        key={frame + ':' + section + ':' + line}
        {...{ tool, color, frame, section, line, update, selected }}
        audio={audio}
        starts={starts}
        seconds={seconds}
        active={
          editing
            ? active
            : marks.filter(
                (m) =>
                  m.frame === frame && !m.hidden && (m.timing || (!m.ai && active.includes(m))),
              )
        }
        editing={editing}
        select={select}
      />
    ) : null;
  return { toolbar, timeline, layer, editing, visible, excluded, active, proposal };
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
  select,
}: {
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
  select: (id: string) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, resize] = useState([1, 1]);
  const [draft, preview] = useState<ReplayMark | null>(null);
  const drag = useRef<{ start: number[]; initial: ReplayMark; pointer: number } | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) =>
      resize([e.contentRect.width, e.contentRect.height]),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!editing) {
      drag.current = null;
      preview(null);
      return;
    }
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        drag.current = null;
        preview(null);
      }
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [editing]);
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
    const [x, y] = point(e);
    const hit = (e.target as Element).closest('[data-mark]')?.getAttribute('data-mark');
    const initial: ReplayMark | undefined =
      tool === 'move'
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
    select(initial?.id ?? '');
    if (!initial) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start: [x, y], initial, pointer: e.pointerId };
    preview(initial);
  }
  function draw(e: PointerEvent<SVGSVGElement>, end = false) {
    const d = drag.current;
    if (!editing || !d || e.pointerId !== d.pointer) return;
    const [x, y] = point(e);
    const m = d.initial;
    let next: ReplayMark;
    if (tool === 'move') {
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
    preview(null);
    if (Math.hypot((x - d.start[0]) * w, (y - d.start[1]) * h) > 2 || (next.path?.length ?? 0) > 6)
      update(next);
  }
  return (
    <svg
      ref={ref}
      className={s.canvas}
      data-active={editing ? 'yes' : 'no'}
      aria-label="Replay drawing"
      onPointerDown={start}
      onPointerMove={(e) => draw(e)}
      onPointerUp={(e) => draw(e, true)}
      onPointerCancel={() => {
        drag.current = null;
        preview(null);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {[...active.filter((m) => m.id !== draft?.id), ...(draft ? [draft] : [])].map((m) => {
        const elapsed =
          (audio.current?.paused ? seconds : time) + starts[section] - starts[m.section];
        const progress =
          editing || !m.timing ? 1 : strokeProgress(m.timing, Math.round(elapsed * 1000));
        if (progress === null || progress === 0) return null;
        const path =
          m.shape === 'pen'
            ? m.path!.map((v, i) => (i % 2 ? v * h : (i ? ' L' : 'M') + v * w + ' ')).join('')
            : markPath({ shape: m.shape, points: m.points }, w, h);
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
            <path d={path} stroke="transparent" strokeWidth={16} />
            <path d={path} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - progress} />
            {m.shape === 'arrow' && progress === 1 && <path d={arrowHead(m, w, h)} />}
            {editing && selected === m.id && (
              <circle
                cx={m.points[0] * w}
                cy={m.points[1] * h}
                r={5}
                fill="white"
                strokeWidth={2}
              />
            )}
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
        if (mark.timing || !mark.ai || mark.shape === 'pen') return [];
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
  return drawing.visible && (rawPlan || accepted.length)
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
