import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetingCornerStatus } from './MeetingCornerStatus';

vi.mock('react-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  createPortal: (node: React.ReactNode) => node,
}));

const START = Date.UTC(2026, 0, 1, 9, 0, 0);

function render(props: Partial<React.ComponentProps<typeof MeetingCornerStatus>> = {}) {
  return renderToStaticMarkup(
    <MeetingCornerStatus
      room={undefined}
      isRecording
      paused={false}
      canControlRecording
      controlsOpen={false}
      onOpenRecordingControls={() => {}}
      recordingButtonRef={() => {}}
      {...props}
    />,
  );
}

describe('MeetingCornerStatus', () => {
  beforeEach(() => {
    (globalThis as { document?: unknown }).document = {};
  });
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it('shows the Recording pill with its label', () => {
    expect(render()).toMatch(/>toolbar.recording</);
  });

  it('says paused while the recording is paused', () => {
    expect(render({ paused: true })).toMatch(/>toolbar.recordingPaused</);
  });

  it('names AI Taking Notes for everyone else', () => {
    expect(render({ mode: 'ai_notes', canControlRecording: false })).toMatch(/role="status"[^>]*>.*toolbar.takingNotes</);
  });

  it('shows nothing when not recording and the connection is fine', () => {
    expect(render({ isRecording: false })).toBe('');
  });
});
