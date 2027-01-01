import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LipSyncLine } from '../LipSyncStatus';
import type { LipSyncStatus } from '../lipSync';

vi.mock('../i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

function render(overrides: Partial<LipSyncStatus> = {}) {
  return renderToStaticMarkup(<LipSyncLine status={{
    available: true, enabled: true, total: 3, done: 3, failed: [], running: false, ...overrides,
  }} onRetry={vi.fn()} onChangePhoto={vi.fn()} onForce={vi.fn()} />);
}

it('leaves playback clear when the presenter is ready, disabled or absent', () => {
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
