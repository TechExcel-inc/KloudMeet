'use client';

/**
 * Development-only harness for the replay annotation editor, without a recording. Annotations
 * load from and save to memory. Query: ?theme=dark, ?editable=0 (a viewer who can't annotate) &panel=0 (no
 * reading panel, so the themes open from the tool row), ?play=0|1|2 (AI Play drawings up to that
 * sentence, as board 10 shows them), ?motion=intro|chapter|title|recap|menu (AI Play motion, boards 11 and 13).
 *
 * Not served in production.
 */

import React, { Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notFound, useSearchParams } from 'next/navigation';
import { useReplayDrawing } from '@/lib/ReplayDrawing';
import type { ReplayMark } from '@/lib/replayAnnotations';
import { marksFocus, type PlannedMark } from '@/lib/writingMarks';
import { SmartShotStage } from '@/lib/SmartShotStage';
import { Aurora, BlurWords, ChapterCard, SpeakerPlate, TitleIntro, TopicRecap } from '@/lib/PlayMotion';
import { PlayMotionMenu } from '@/lib/PlayMotionMenu';
import replay from '@/styles/Replay.module.css';

const timing = (pointMs: number, delayMs = 0, durationMs = 10000) => ({ pointMs, delayMs, durationMs, drawMs: 500 });
const sample: ReplayMark[] = [
  { id: 'a1', section: 0, frame: 'shot:demo', line: 0, until: 0, timing: timing(15000), shape: 'rect', points: [0.12, 0.42, 0.34, 0.54], color: '#ff5449' },
  { id: 'a2', section: 0, frame: 'shot:demo', line: 0, until: 0, timing: timing(15000, 1000, 11000), shape: 'arrow', points: [0.74, 0.3, 0.56, 0.42], color: '#ff9f1a', width: 5 },
  { id: 'a3', section: 0, frame: 'shot:demo', line: 0, until: 0, timing: timing(15000, 500, 9000), shape: 'text', points: [0.6, 0.18, 0.86, 0.26], text: 'Recording should be right here', color: '#facc15' },
  { id: 'a4', section: 1, frame: 'shot:demo', line: 0, until: 0, timing: timing(6000, 0, 8000), shape: 'ellipse', points: [0.2, 0.6, 0.5, 0.8], color: '#22c55e' },
  { id: 'a5', section: 1, frame: 'shot:demo', line: 0, until: 0, timing: timing(6000, 200, 8000), shape: 'pen', points: [0.55, 0.7, 0.85, 0.72], color: '#3b82f6', width: 8,
    path: Array.from({ length: 30 }, (_, i) => [0.55 + i * 0.01, 0.7 + Math.sin(i / 4) * 0.05]).flat() },
];
const proposals: PlannedMark[] = [
  { id: 'm1', shape: 'brush', points: [0.12, 0.3, 0.45, 0.3], color: '#f59e0b', label: 'Highlight the Recording entry', line: 0, delay: 0.2, draw: 0.6 },
  { id: 'm2', shape: 'tick', points: [0.8, 0.6, 0.86, 0.68], color: '#22c55e', label: 'Done', line: 0, delay: 0.8, draw: 0.4 },
];

let store = { revision: 'r1', version: 1, marks: sample };
let editableFlag = true;
if (typeof window !== 'undefined') {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input);
    if (!url.includes('/writing/annotations')) return real(input, init);
    await new Promise((r) => setTimeout(r, 300));
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      store = { ...store, version: store.version + 1, marks: body.marks };
      return new Response(JSON.stringify({ version: 'v' + store.version, marks: store.marks }));
    }
    return new Response(
      JSON.stringify({ revision: store.revision, editable: editableFlag, url, shared: { version: 'v' + store.version, marks: store.marks } }),
    );
  };
}

const picture =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#f3f4f8"/><rect width="1280" height="80" fill="#1b1f3b"/><rect x="1080" y="22" width="120" height="38" rx="10" fill="#5552d9"/><text x="1120" y="48" font-family="system-ui" font-size="18" font-weight="700" fill="#fff">REC</text>${[0, 1, 2, 3, 4, 5]
      .map((i) => `<rect x="300" y="${150 + i * 90}" width="${860 - i * 60}" height="56" rx="8" fill="#fff" stroke="#dde0ea"/><rect x="330" y="${168 + i * 90}" width="${300 - i * 20}" height="18" rx="4" fill="#c3c7d6"/>`)
      .join('')}<rect x="40" y="130" width="200" height="560" rx="10" fill="#e8eaf2"/></svg>`,
  );
const aiPlan = {
  ink: [],
  inkSeconds: 0,
  marks: [
    { id: 'p1', shape: 'ellipse', points: [0.83, 0.02, 0.95, 0.1], color: '#ef4444', label: 'Recording entry', line: 0, delay: 0.2, draw: 0.8 },
    { id: 'p2', shape: 'brush', points: [0.26, 0.247, 0.5, 0.247], color: '#f59e0b', label: 'Latest meeting', line: 1, delay: 0.2, draw: 0.6 },
    { id: 'p3', shape: 'arrow', points: [0.8, 0.62, 0.62, 0.5], color: '#3b82f6', label: 'Replay is here', line: 2, delay: 0.1, draw: 0.6 },
    { id: 'p4', shape: 'tick', points: [0.76, 0.33, 0.8, 0.4], color: '#22c55e', line: 2, delay: 0.6, draw: 0.4 },
  ] as PlannedMark[],
};

function PlayPreview({ line }: { line: number }) {
  const marks = aiPlan.marks.filter((m) => m.line === line);
  return (
    <div style={{ padding: 24, display: 'grid', gap: 12 }}>
      <div style={{ position: 'relative', width: 1000, aspectRatio: '16 / 9', borderRadius: 14, overflow: 'hidden', background: '#0b0d12' }}>
        <SmartShotStage src={picture} alt="" plan={aiPlan} line={line} focus={marksFocus(marks)} paused />
      </div>
    </div>
  );
}

function MotionPreview({ kind }: { kind: string }) {
  if (kind === 'menu') return (
    <div style={{ padding: 24 }}>
      <div className={replay.writingMenu + ' ' + replay.writingActionMenu} style={{ position: 'static' }}><PlayMotionMenu /></div>
    </div>
  );
  return (
    <div style={{ padding: 24 }}>
      <div className={replay.smartVisual} style={{ width: 1000, borderRadius: 14 }}>
        {kind === 'title' ? (
          <div className={replay.smartTextVisual}>
            <Aurora />
            <h3><BlurWords text="Where the recording entry lives" /></h3>
          </div>
        ) : (
          <SmartShotStage src={picture} alt="" plan={null} line={0} focus={null} paused={false} />
        )}
        {kind === 'intro' && <TitleIntro title="Recording entry and AI summary" meeting="SiMeet weekly sync" />}
        {kind === 'chapter' && <ChapterCard number={2} topic="Where the recording entry lives" speaker="tierenz" />}
        {kind === 'recap' && <TopicRecap heading="What this part settled" decisionLabel="decisions" todoLabel="to-dos"
          decisions={['Recordings are made when the meeting ends', 'The entry sits at the top right of the list', 'AI notes and the full recording are labelled apart']}
          todos={['Update the help page', 'Check the mobile layout']} />}
        <SpeakerPlate name="tierenz" />
        <div className={replay.smartCue}>
          <span className={replay.cueWho}>tierenz</span>
          <span>After the meeting, open the <b className={replay.smartCueWord} style={{ color: '#ff5449' }}>recording entry</b><span className={replay.smartCueAhead}> to watch it again</span></span>
        </div>
      </div>
    </div>
  );
}

function Harness() {
  const q = useSearchParams();
  editableFlag = q.get('editable') !== '0';
  const theme = q.get('theme');
  React.useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
  const audio = useRef<HTMLAudioElement>(null);
  const [header, setHeader] = useState<HTMLDivElement | null>(null);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ section: 0, seconds: 15 });
  const starts = [0, 60, 120, 144];
  const drawing = useReplayDrawing({
    recordingKey: 'demo',
    writingId: 'demo',
    frame: 'shot:demo',
    section: pos.section,
    line: 0,
    seconds: pos.seconds,
    starts,
    audio,
    jump: (section, seconds) => setPos({ section, seconds }),
    lineStart: 0,
    lineEnd: 4,
    inkSeconds: 0,
    paused: true,
    proposals,
    requestAI: () => undefined,
    busy: false,
    panelHost: q.get('panel') === '0' ? null : panel,
    timelineHost: timeline,
    totalSeconds: 144,
  });
  const clockSec = starts[pos.section] + pos.seconds;
  if (q.get('play') !== null) return <PlayPreview line={Number(q.get('play'))} />;
  if (q.get('motion')) return <MotionPreview kind={q.get('motion') ?? ''} />;
  return (
    <div style={{ minHeight: '100vh', background: 'var(--km-bg-subtle)', color: 'var(--km-text)', font: '14px system-ui' }}>
      <header style={{ position: 'relative', height: 56, display: 'flex', alignItems: 'center', gap: 12, padding: '0 24px', borderBottom: '1px solid var(--km-border)', background: 'var(--km-surface)' }}>
        <span style={{ color: 'var(--km-text-muted)' }}>Annotation harness</span>
        <span style={{ flex: 1 }} />
        <div ref={setHeader} style={{ display: 'flex', alignItems: 'center', gap: 10 }} />
      </header>
      {header && <HeaderPortal host={header}>{drawing.toolbar}</HeaderPortal>}
      <main style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 20, padding: '70px 24px 24px' }}>
        <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ position: 'relative', aspectRatio: '16 / 9', borderRadius: 14, overflow: 'hidden', background: '#f3f4f8' }}>
            <div style={{ position: 'absolute', inset: 0 }}>
              <div style={{ height: '20%', background: '#1b1f3b' }} />
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} style={{ margin: '3% 6%', height: 14, width: `${70 - i * 9}%`, borderRadius: 4, background: '#dde0ea' }} />
              ))}
            </div>
            {drawing.layer}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 10, background: '#0b0d12', color: '#fff' }}>
            <span data-testid="clock">{Math.floor(clockSec / 60)}:{String(Math.floor(clockSec % 60)).padStart(2, '0')} / 2:24</span>
            <div style={{ flex: 1 }}>{drawing.timeline(144)}</div>
            {drawing.enter}
          </div>
          <div ref={setTimeline} />
          <audio ref={audio} />
        </section>
        <aside style={{ border: '1px solid var(--km-border)', borderRadius: 14, background: 'var(--km-surface)', minHeight: 520, display: 'flex', flexDirection: 'column' }}>
          <div ref={setPanel} />
          {!drawing.editing && <p style={{ padding: 16, color: 'var(--km-text-muted)' }}>AI Write panel</p>}
        </aside>
      </main>
    </div>
  );
}

function HeaderPortal({ host, children }: { host: HTMLElement; children: React.ReactNode }) {
  return createPortal(children, host);
}

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <Suspense>
      <Harness />
    </Suspense>
  );
}
