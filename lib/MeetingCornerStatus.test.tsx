import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  createPortal: (node: React.ReactNode) => node,
}));

const { MeetingCornerStatus } = await import('./MeetingCornerStatus');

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
      timerStartMs={START}
      {...props}
    />,
  );
}

describe('MeetingCornerStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START + (12 * 60 + 4) * 1000);
    (globalThis as { document?: unknown }).document = {};
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { document?: unknown }).document;
  });

  it('shows only a dot, with the state and length in its tooltip', () => {
    const html = render();
    expect(html).toContain('title="toolbar.recording · 12:04"');
    expect(html).not.toMatch(/>toolbar.recording</);
  });

  it('holds the length while paused', () => {
    const html = render({ paused: true, pausedAtMs: START + 65_000 });
    expect(html).toContain('· 01:05"');
  });

  it('names AI Taking Notes for everyone else', () => {
    const html = render({ mode: 'ai_notes', canControlRecording: false });
    expect(html).toMatch(/role="status" aria-label="toolbar.takingNotes · 12:04"/);
  });

  it('shows nothing when not recording and the connection is fine', () => {
    expect(render({ isRecording: false })).toBe('');
  });
});
