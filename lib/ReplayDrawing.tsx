'use client';

import { useEffect, useState, useRef, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  ArrowDownUp,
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
import { drawingTools, type DrawingTool, type ReplayMark } from './replayAnnotations';
import { drawSeconds, type ShotPlan, type PlannedMark, arrowHead, markPath } from './writingMarks';
import s from './ReplayDrawing.module.css';

type Layer = { version: string; marks: ReplayMark[]; base: string | null };
type State = {
  revision: string;
  editable: boolean;
  manage: boolean;
  draft: Layer | null;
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
  last,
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
  last: number;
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
  const [bottom, setBottom] = useState(false);
  const [visible, show] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [review, setReview] = useState(0);
  const editing = opened && paused && !!frame;
  const current = marks.filter((m) => m.section === section && m.frame === frame);
  const active = current.filter((m) => !m.hidden && m.line <= line && m.until >= line);
  const picked = active.find((m) => m.id === selected);
  const excluded = new Set(current.flatMap((m) => (m.ai ? [m.ai] : [])));
  const candidates = proposals.filter((m) => !excluded.has(m.id));
  const proposal = candidates[review % candidates.length];
  useEffect(() => {
    const c = new AbortController();
    authFetch(url, { signal: c.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: State = await r.json();
        if (c.signal.aborted) return;
        setUndo([]);
        setRedo([]);
        setDirty(false);
        setState(data);
        setMarks(data.draft?.marks ?? data.shared?.marks ?? []);
        if (data.draft && data.draft.base !== (data.shared?.version ?? null)) setNotice('conflict');
      })
      .catch(() => {
        if (!c.signal.aborted) setNotice('loadError');
      });
    return () => c.abort();
  }, [url]);
  useEffect(() => {
    if (!paused || !frame) open(false);
    select('');
    setReview(0);
  }, [paused, frame, section, line]);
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
    setNotice('');
  }
  function update(m: ReplayMark) {
    change(
      marks.some((a) => a.id === m.id) ? marks.map((a) => (a.id === m.id ? m : a)) : [...marks, m],
    );
    select(m.id);
  }
  function reviewAI(hidden: boolean) {
    if (!proposal || !frame) return;
    const shape = proposal.shape;
    update({
      id: crypto.randomUUID(),
      section,
      line,
      until: line,
      frame,
      ai: proposal.id,
      hidden,
      points: proposal.points,
      shape,
      color: proposal.color,
    });
    if (!hidden) setTool('move');
  }
  async function save(publish: boolean) {
    if (!state || saving) return;
    const latest = state.shared?.version ?? null;
    if (publish && state.draft && state.draft.base !== latest) {
      setNotice('conflict');
      return;
    }
    setSaving(true);
    try {
      const put = async (shared: boolean, base: string | null) => {
        const response = await authFetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            revision: state.revision,
            marks,
            publish: shared,
            base,
            version: (shared ? state.shared : state.draft)?.version,
          }),
        });
        if (!response.ok) throw Error(response.status === 409 ? 'conflict' : 'saveError');
        return (await response.json()) as Layer;
      };
      const shared = publish ? await put(true, latest) : state.shared;
      if (publish) setState({ ...state, shared });
      const draft = await put(
        false,
        publish ? shared!.version : state.draft ? state.draft.base : latest,
      );
      setState({ ...state, shared, draft });
      setNotice(publish ? 'published' : 'saved');
      setDirty(false);
      open(false);
    } catch (e) {
      setNotice(e instanceof Error && e.message === 'conflict' ? 'conflict' : 'saveError');
    } finally {
      setSaving(false);
    }
  }
  function btn(key: string, icon: ReactNode, fn: () => void, disabled = false, pressed?: boolean) {
    return (
      <button
        type="button"
        key={key}
        title={label(key)}
        aria-label={label(key)}
        aria-pressed={pressed}
        disabled={saving || disabled}
        onClick={fn}
      >
        {icon}
      </button>
    );
  }
  const toolbar = (
    <>
      {paused && frame && state?.editable && (
        <div
          className={s.bar}
          data-bottom={bottom || undefined}
          role="toolbar"
          aria-label={t('annotation.toolbar')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') open(false);
          }}
        >
          {!editing ? (
            <>
              {btn(
                frame.startsWith('doc:') ? 'annotatePage' : 'annotate',
                <>
                  <Pencil />
                  {label(frame.startsWith('doc:') ? 'annotatePage' : 'annotate')}
                  {dirty ? ' •' : ''}
                </>,
                () => {
                  show(true);
                  open(true);
                  setNotice('');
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
                disabled={saving}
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
              {btn(
                'delete',
                <Trash2 />,
                () => {
                  if (picked)
                    change(
                      picked.ai
                        ? marks.map((m) => (m === picked ? { ...m, hidden: true } : m))
                        : marks.filter((m) => m !== picked),
                    );
                },
                !picked,
              )}
              {picked && (
                <select
                  aria-label={label('until')}
                  disabled={saving}
                  value={picked.until}
                  onChange={(e) => update({ ...picked, until: Number(e.target.value) })}
                >
                  {Array.from({ length: last - line + 1 }, (_, i) => (
                    <option key={i} value={line + i}>
                      {label('until')} {line + i + 1}
                    </option>
                  ))}
                </select>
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
              {btn('save', label('save'), () => void save(false), !dirty)}
              {state.manage &&
                btn('publish', label('publish'), () => void save(true), !dirty && !state.draft)}
              {btn('dock', <ArrowDownUp />, () => setBottom((value) => !value))}
              {btn('done', label('done'), () => open(false))}
            </>
          )}
          {!editing &&
            btn('visibility', visible ? <Eye /> : <EyeOff />, () => show(!visible), false, visible)}
        </div>
      )}
      {notice && paused && (
        <button type="button" className={s.notice} onClick={() => setNotice('')} role="status">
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
        active={editing ? active : active.filter((mark) => !mark.ai)}
        editing={editing && !saving}
        select={select}
      />
    ) : null;
  return { toolbar, layer, editing, visible, excluded, active, proposal };
}

function DrawingLayer({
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
            <path d={path} />
            {m.shape === 'arrow' && <path d={arrowHead(m, w, h)} />}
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
  // Keep approved geometry independent of the model cache. Render it through the
  // same narration-driven pen on replay, and as editable paths while paused.
  const accepted = drawing.editing
    ? []
    : drawing.active.flatMap((mark) => {
        if (!mark.ai || mark.shape === 'pen') return [];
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
