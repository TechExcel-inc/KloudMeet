import { expect, it } from 'vitest';
import { avatarAppearances } from '../avatarAppearances';

function script(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    narration: 'Passage ' + i, startSec: i * 10, endSec: i * 10 + 10, importance: 2,
  }));
}

it('spaces optional appearances across the opening, key decision and closing', () => {
  const slides = script(20);
  slides[9].importance = 5;
  expect(avatarAppearances(slides, {})).toEqual([0, 9, 19]);
  expect(avatarAppearances(script(13), {})).toEqual([0, 6, 12]);
  expect(avatarAppearances(script(2), {})).toEqual([0]);
  expect(avatarAppearances([{ narration: ' ' }], {})).toEqual([]);
});

it('covers each screen or camera session and respects exact start and stop boundaries', () => {
  const slides = script(8);
  expect(avatarAppearances(slides, { scenes: [
    { kind: 'voice', atMs: 0 }, { kind: 'screen', atMs: 10000 },
    { kind: 'camera', atMs: 20000 }, { kind: 'voice', atMs: 30000 },
    { kind: 'screen', atMs: 50200 }, { kind: 'document', atMs: 51900 },
  ] })).toEqual([1, 2, 5]);
});

it('does not generate a full presentation for one continuous screen share', () => {
  const slides = script(16);
  slides[6].importance = 5;
  expect(avatarAppearances(slides, { scenes: [
    { kind: 'screen', atMs: 0 }, { kind: 'screen', atMs: 30000 },
  ] })).toEqual([0, 6, 15]);
});

it('maps LiveDoc timing to the media clock and ignores unnarrated sections', () => {
  const slides = script(8);
  slides[2].narration = '';
  expect(avatarAppearances(slides, { livedoc: {
    offsetMs: 10000, screens: [{ startMs: 30000, endMs: 46000 }],
    cameras: [{ startMs: 60000, endMs: 68000 }],
  } })).toEqual([3, 5]);
});

it('recognizes a series of notes-only screenshots as one share', () => {
  const slides = script(8);
  slides[3].importance = 4;
  expect(avatarAppearances(slides, { shots: [
    { startMs: 20000, endMs: 30000 }, { startMs: 30000, endMs: 40000 },
    { startMs: 60000, endMs: null },
  ] })).toEqual([3, 6]);
});
