import { test, expect } from 'vitest';
import { emptyReplayFrame } from '../replayFrame';

function sample(value: number) {
  const w = 192,
    h = 108;
  const data = new Uint8ClampedArray(w * h * 4).fill(value);
  const rect = (x: number, y: number, width: number, height: number, color: number) => {
    for (let r = y; r < y + height; r++) data.fill(color, (r * w + x) * 4, (r * w + x + width) * 4);
  };
  return { rect, empty: () => emptyReplayFrame(data, w, h) };
}
test('rejects a featureless frame regardless of its brightness', () => {
  for (const level of [0, 23, 160, 255]) expect(sample(level).empty()).toBe(true);
});
test('a toolbar, cursor and text in a sidebar do not rescue a blank player', () => {
  const { rect, empty } = sample(252);
  rect(2, 12, 131, 88, 26);
  rect(3, 12, 22, 7, 80);
  rect(62, 12, 38, 7, 248);
  rect(61, 52, 2, 2, 255);
  for (let i = 20; i < 88; i += 6) rect(145, i, 36, 2, 80);
  rect(33, 90, 56, 4, 60);
  expect(empty()).toBe(true);
  rect(18, 43, 84, 5, 196);
  rect(18, 54, 53, 2, 230);
  expect(empty()).toBe(false);
});
test('keeps dark documents, sparse slides and light UI with text', () => {
  for (const level of [20, 249]) {
    const { rect, empty } = sample(level);
    rect(9, 43, 38, 5, 130);
    rect(9, 54, 45, 3, 120);
    expect(empty()).toBe(false);
  }
});
test('keeps content on both sides of a dark recap', () => {
  const { rect, empty } = sample(23);
  rect(12, 31, 41, 5, 235);
  rect(12, 45, 74, 10, 52);
  rect(159, 36, 10, 15, 174);
  expect(empty()).toBe(false);
});
test('incomplete pixels are not evidence of an empty image', () => {
  expect(emptyReplayFrame(new Uint8ClampedArray(4), 192, 108)).toBe(false);
});
