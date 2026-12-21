import { expect, it } from 'vitest';
import { originalFor, readTopicPlan } from '../writingTopicPlan';
import type { ReplayWriting } from '../replayWriting';

const topic = { type: 'recap', name: 'Rollout', prompt: 'Explain the rollout decisions and owners.' } as const;
const spec = { type: 'coding', name: 'Login', prompt: 'Specify sign-in behavior and failure cases.', productId: 7 } as const;
const products = [{ id: 7, name: 'Meet', coding: true, testing: true }];

it('keeps separate actionable prompts for a mixed request', () => {
  expect(readTopicPlan({ plans: [topic, spec] }, 'auto', products)).toEqual([topic, spec]);
  expect(readTopicPlan({ plans: [] }, 'auto', products)).toEqual([]);
});
it('rejects unintended outputs, unrecognized products, duplicates and empty prompts', () => {
  for (const plans of [[spec, spec], [{ ...spec, productId: 8 }], [{ ...topic, type: 'brief' }], [{ ...topic, prompt: ' ' }]]) {
    expect(() => readTopicPlan({ plans }, 'auto', products)).toThrow();
  }
  expect(() => readTopicPlan({ plans: [spec] }, 'recap', products)).toThrow();
});
it('finds the original summary across durations and keeps topics separate from product specs', () => {
  const write = { name: 'rollout', type: 'recap', status: 'READY', presentation: {} } as ReplayWriting;
  const writes = [{ ...write, sourceId: 'copy' }, { ...write, editionOf: 'en' }, write];
  expect(originalFor(writes, topic)).toBe(write);
  expect(originalFor(writes, spec)).toBeUndefined();
  expect(originalFor([{ ...write, type: 'detail' }], { type: 'brief', name: 'New title' })).toBeDefined();
  expect(originalFor([{ ...write, type: 'coding', product: products[0] }], spec)).toBeDefined();
});
