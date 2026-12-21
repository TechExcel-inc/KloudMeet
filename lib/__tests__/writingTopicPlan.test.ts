import { expect, it } from 'vitest';
import { originalFor, readTopicPlan } from '../writingTopicPlan';
import type { ReplayWriting } from '../replayWriting';

const topic = { type: 'recap', name: 'Rollout', prompt: 'Explain the rollout decisions and owners.' } as const;
const spec = { type: 'coding', name: 'Login', prompt: 'Specify sign-in behavior and failure cases.', productId: 7 } as const;
const products = [{ id: 7, name: 'Meet', coding: true, testing: true }];

it.each([topic, spec])('allows one or multiple $type items and rejects mixed plans', item => {
  const second = { ...item, name: 'Another feature' };
  expect(readTopicPlan({ plans: [item] }, item.type, products)).toEqual([item]);
  expect(readTopicPlan({ plans: [item, second] }, item.type, products)).toEqual([item, second]);
  expect(() => readTopicPlan({ plans: [topic, spec] }, item.type, products)).toThrow();
});
it('rejects unintended outputs, unrecognized products, duplicates and empty prompts', () => {
  for (const plans of [[spec, spec], [{ ...spec, productId: 8 }], [{ ...topic, type: 'brief' }], [{ ...spec, prompt: ' ' }]]) {
    expect(() => readTopicPlan({ plans }, 'coding', products)).toThrow();
  }
  expect(() => readTopicPlan({ plans: [spec] }, 'recap', products)).toThrow();
});
it('finds the original summary across durations and keeps topics separate from product specs', () => {
  const write = { name: 'rollout', type: 'recap', status: 'READY', presentation: {} } as ReplayWriting;
  const writes = [{ ...write, sourceId: 'copy' }, { ...write, editionOf: 'en' }, write];
  expect(originalFor(writes, topic)).toBe(write);
  expect(originalFor(writes, spec)).toBeUndefined();
  expect(originalFor([{ ...write, type: 'detail' }], { type: 'brief', name: 'New title' })).toBeDefined();
  expect(originalFor([{ ...write, name: spec.name, type: 'coding', product: products[0] }], spec)).toBeDefined();
});

it('keeps the proposal summary separate from the editable generation prompt', () => {
  const summary = 'Cover launch decisions and next steps.';
  const [plan] = readTopicPlan({plans:[{...topic,summary}]}, 'recap', []);
  expect(plan.summary).toBe(summary);
  expect(plan.prompt).toBe(topic.prompt);
});
