import { expect, it } from 'vitest';
import { sameScreen } from './evidence.mjs';
it('deduplicates unchanged captures and small clock noise but retains a changed panel', () => {
  const before = Buffer.alloc(64000, 80);
  const after = Buffer.alloc(64000, 85);
  expect(sameScreen(before, after)).toBe(true);
  after.fill(200, 20, 62);
  expect(sameScreen(before, after)).toBe(true);
  after.fill(160, 900, 1340);
  expect(sameScreen(before, after)).toBe(false);
});
