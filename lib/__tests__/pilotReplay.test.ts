import { expect, it, vi, afterEach } from 'vitest';
import { readReplayReceipt, replayReceipt, replayPhase } from '../pilotReplay.server';

const scope = { recordingId: 1, writingId: 'legacy-5', run: 'current', start: Date.now(), presenters: true };
const row = { status: 'READY', startedAt: new Date(scope.start), content: { pilotReplayId: 'current', avatarPlan: [1,2] } };
const complete = { available: true, enabled: true, running: false, failed: [], done: 2, total: 2 };

afterEach(() => vi.unstubAllEnvs());
it('binds the replay receipt to a single revision and expires it', () => {
  vi.stubEnv('AI_WRITER_LINK_SECRET', 'fixture');
  const value = replayReceipt(scope)!;
  expect(readReplayReceipt(value)).toEqual(scope);
  expect(readReplayReceipt(value + 'x')).toBeNull();
  expect(readReplayReceipt(replayReceipt({ ...scope, start: Date.now() - 3600001 }))).toBeNull();
  vi.stubEnv('AI_WRITER_LINK_SECRET', 'other');
  expect(readReplayReceipt(value)).toBeNull();
});

it('never marks an older write, a rollback, a missing clip or a failed presenter ready', () => {
  expect(replayPhase(scope, { ...row, status: 'GENERATING' })).toBe('preparing');
  expect(replayPhase(scope, { ...row, content: {} }, complete)).toBe('failed');
  expect(replayPhase(scope, { ...row, startedAt: new Date(0) }, complete)).toBe('failed');
  expect(replayPhase(scope, row, { ...complete, total: 1, done: 1 })).toBe('idle');
  expect(replayPhase(scope, row, { ...complete, done: 1, running: true })).toBe('rendering');
  expect(replayPhase(scope, row, { ...complete, failed: [1] })).toBe('incomplete');
  expect(replayPhase(scope, row, complete)).toBe('ready');
  expect(replayPhase({ ...scope, presenters:false }, row)).toBe('ready');
});
