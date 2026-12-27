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

test('skips an embedded blank player with avatars, subtitle, browser tabs and a menu', () => {
  const { rect, empty } = sample(249);
  rect(0, 26, 133, 73, 26);
  rect(0, 26, 42, 23, 68);
  rect(55, 26, 47, 10, 255);
  rect(67, 61, 2, 2, 250);
  rect(48, 87, 45, 4, 180);
  for (let i = 30; i < 90; i += 4) rect(153, i, 29, 2, 60);
  expect(empty()).toBe(true);
  rect(59, 23, 68, 64, 224);
  rect(64, 51, 42, 5, 63);
  expect(empty()).toBe(false);
});

test('a browser loading spinner is skipped but a short line of text stays', () => {
  const { rect, empty } = sample(246);
  rect(0, 12, 192, 15, 36);
  rect(93, 53, 5, 5, 203);
  expect(empty()).toBe(true);
  rect(85, 56, 21, 1, 51);
  expect(empty()).toBe(false);
});

test('preserves a light title page with content only in the upper third', () => {
  const { rect, empty } = sample(255);
  rect(28, 18, 98, 9, 56);
  expect(empty()).toBe(false);
});

test('rejects a recorded LiveDoc welcome screen even with a toolbar, title and sharing controls', () => {
  const { rect, empty } = sample(25);
  rect(0,0,192,15,240);
  rect(78,27,36,4,205);
  rect(65,35,62,2,214);
  rect(75,40,40,1,129);
  rect(29,45,43,6,248);
  rect(80,46,32,28,36);
  rect(84,49,20,1,83);
  rect(95,54,2,3,238);
  rect(45,85,36,9,111);
  expect(empty()).toBe(true);
  // A real dark editor with a toolbar, code and a dialog remains usable.
  for (let row = 20; row < 72; row += 5) rect(14,row,24 + row,2,187);
  expect(empty()).toBe(false);
});

test('recognizes an idle playback window in the middle of a shared desktop', () => {
  const {rect, empty} = sample(249);
  rect(33,27,102,55,24);
  rect(33,45,37,7,245);
  rect(81,54,2,2,250);
  rect(36,77,98,2,95);
  expect(empty()).toBe(true);
  rect(45,34,55,3,191);
  expect(empty()).toBe(false);
});

test('rejects an obstructed, washed-out desktop without discarding light documents', () => {
  const {rect, empty} = sample(250);
  for (let y = 20; y < 68; y += 6) rect(17,y,62,1,184);
  rect(116,48,30,10,30);
  expect(empty()).toBe(false);
  rect(0,101,192,7,23);
  expect(empty()).toBe(true);
  rect(20,28,74,18,24);
  expect(empty()).toBe(false);
});
