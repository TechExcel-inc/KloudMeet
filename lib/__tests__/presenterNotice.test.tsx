import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LipSyncLine } from '../LipSyncStatus';
import { avatarPollDelay, presenterStatus, type LipSyncStatus } from '../lipSync';
import { WritingDocumentView } from '../WritingDocumentView';

// The document's image viewer has no layout to measure in a server render.
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useLayoutEffect: react.useEffect };
});
vi.mock('../i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

function render(overrides: Partial<LipSyncStatus> = {}) {
  return renderToStaticMarkup(<LipSyncLine status={{
    available: true, enabled: true, total: 3, done: 3, failed: [], running: false, ...overrides,
  }} onRetry={vi.fn()} onChangePhoto={vi.fn()} onForce={vi.fn()} />);
}

it('leaves Improve clear when the presenter is ready, disabled or absent', () => {
  expect(render()).toBe('');
  expect(render({ enabled: false, done: 0 })).toBe('');
  expect(render({ available: false, done: 0 })).toBe('');
  expect(render({ total: 0, done: 0 })).toBe('');
});

it('shows a simple preparation message without clip counts or switches', () => {
  const html = render({ done: 1, running: true });
  expect(html).toContain('preparingPresenter');
  expect(html).not.toMatch(/checkbox|progressbar|1\s*\/\s*3|lipSync/i);
});

it('offers recovery without allowing a duplicate request when payment is uncertain', () => {
  expect(render({ done: 1, failed: [1, 2] })).toContain('replay.write.retry');
  expect(render({ done: 1, phase: 'uncertain' })).not.toContain('<button');
  expect(render({ done: 0, blocked: true })).toContain('changePhoto');
});

it('waits briefly for an accepted retry to replace an old failure without masking a new failure', () => {
  const failed = { available: true, enabled: true, total: 2, done: 1, failed: [0], running: false };
  expect(presenterStatus(failed, 0, false).running).toBe(false);
  expect(avatarPollDelay(presenterStatus(failed, 0, true), 0)).toBeGreaterThan(0);
  expect(presenterStatus(failed, 3, true).running).toBe(false);
  expect(presenterStatus({ ...failed, phase: 'uncertain' }, 0, true).running).toBe(false);
  expect(presenterStatus({ ...failed, blocked: true }, 0, true).running).toBe(false);
  expect(presenterStatus({ ...failed, done: 2, failed: [] }, 0, true).running).toBe(false);
});

it.each(['thumbnail', 'full'] as const)('keeps editor review terms out of the %s document', images => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(<WritingDocumentView images={images} doc={{
      title: 'Meeting', language: 'en', description: '', groups: [], reviewTerms: ['Unconfirmed name'],
      actions: [{ text: 'Publish the minutes', sec: null, owner: null, due: null }],
    }} />);
    expect(html).toContain('Publish the minutes');
    expect(html).not.toMatch(/Unconfirmed name|Names and terms to review/);
  } finally {
    vi.unstubAllGlobals();
  }
});
