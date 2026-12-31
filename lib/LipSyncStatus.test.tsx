import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { WritingLipSync } from './LipSyncStatus';

vi.mock('./i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('./portraitFace.client', () => ({}));
vi.mock('./kloudSession', () => ({}));

const saved = { recordingKey: 'room', writingId: 'legacy-3', portraitRef: 'photo',
  preparing: false, enabled: true, onChangePhoto: vi.fn() };

it('shows Lip sync on the first render without waiting for effects, face detection or API results', () => {
  const html = renderToStaticMarkup(<WritingLipSync {...saved} />);
  expect(html).toContain('replay.lipSync.switch');
  expect(html).toContain('replay.lipSync.checking');
  expect(html).not.toContain('replay.lipSync.ready');
  expect(html).not.toContain('replay.write.retry');
});

it('keeps the row visible while the writing is being generated', () => {
  const html = renderToStaticMarkup(<WritingLipSync {...saved} preparing />);
  expect(html).toContain('replay.lipSync.waiting');
});

it('does not suggest a job is running when the saved switch is off', () => {
  const html = renderToStaticMarkup(<WritingLipSync {...saved} enabled={false} />);
  expect(html).toContain('replay.lipSync.switch');
  expect(html).not.toContain('replay.lipSync.checking');
  expect(html).not.toContain('checked=""');
});
