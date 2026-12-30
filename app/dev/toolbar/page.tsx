'use client';

/**
 * Development-only harness for the meeting toolbar's share tools (Annotate / Remote control),
 * without a meeting. Query: ?share=1 (someone is sharing) &mine=1 (this client is sharing)
 * &role=0 (not host/presenter) &desktop=0. Recording: &rec=idle | full | notes | paused (host who can record).
 *
 * Not served in production.
 */

import React from 'react';
import { notFound, useSearchParams } from 'next/navigation';
import { KloudMeetToolbar, type ViewMode } from '@/lib/KloudMeetToolbar';
import type { RecordingState } from '@/lib/recordingControls';

const noop = () => {};

function Harness() {
  const q = useSearchParams();
  const hasScreenShare = q.get('share') === '1';
  const sharing = q.get('mine') === '1';
  const canSwitchViews = q.get('role') !== '0';
  const isDesktop = q.get('desktop') !== '0';
  const rec = q.get('rec');
  const recordingState: RecordingState | undefined =
    rec && rec !== 'idle'
      ? {
          active: true,
          paused: rec === 'paused',
          mode: rec === 'notes' ? 'ai_notes' : 'full',
          hostOnly: true,
          syncTranscript: false,
          timerStartMs: Date.now() - (12 * 60 + 4) * 1000,
          pausedAtMs: rec === 'paused' ? Date.now() : undefined,
        }
      : undefined;
  const [view, setView] = React.useState<ViewMode>(sharing ? 'shareScreen' : 'liveDoc');
  const [drawing, setDrawing] = React.useState(false);
  const [control, setControl] = React.useState(false);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#17171b', color: '#e8eaed', font: '14px system-ui' }}>
      <div style={{ padding: 16 }} data-testid="state">
        share={String(hasScreenShare)} mine={String(sharing)} view={view} role={String(canSwitchViews)} desktop={String(isDesktop)} drawing=
        {String(drawing)} control={String(control)}
      </div>
      <KloudMeetToolbar
        activeView={view}
        onViewChange={setView}
        onExit={noop}
        micEnabled
        camEnabled={false}
        onToggleMic={noop}
        onToggleCam={noop}
        onShareScreen={noop}
        screenShareActive={sharing}
        canShareScreen={!hasScreenShare}
        isDrawingMode={drawing}
        onToggleDrawingMode={() => hasScreenShare && setDrawing((d) => !d)}
        isRemoteControlMode={control}
        onToggleRemoteControlMode={() => hasScreenShare && setControl((c) => !c)}
        hasScreenShare={hasScreenShare}
        isDesktop={isDesktop}
        canSwitchViews={canSwitchViews}
        chatOpen={false}
        onToggleChat={noop}
        attendeeOpen={false}
        onToggleAttendee={noop}
        canRecord={!!rec}
        isRecording={!!recordingState}
        recordingState={recordingState}
        onOpenRecordPopup={noop}
      />
    </div>
  );
}

export default function DevToolbarPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <React.Suspense>
      <Harness />
    </React.Suspense>
  );
}
