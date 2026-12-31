import { expect, test } from 'vitest';
import { previewMatches, nextPageState, replayPageMessage, type PageState } from '../livedoc/replayPage';

const page = { type: 'Kloud-ReplayPage', itemId: 34, page: 2, ready: true };
const empty = { ...page, itemId: 0, page: 0 };
const ready = { type: 'Kloud-ReplayReady', recordingId: 7, count: 22 };
const viewport = {
  type: 'Kloud-ReplayViewport', ready: true, recordingId: 7, documentId: 34, page: 2,
  revision: 'v1', ms: 100, left: 0, top: 0, width: 1, height: 1,
};
function send(state: PageState, message: unknown) {
  return nextPageState(state, replayPageMessage(message, 7));
}

test('loading a LiveDoc action log without a document keeps the voice visual', () => {
  expect(send(send('empty', empty), ready)).toBe('empty');
  expect(send('empty', { ...page, itemId: 0 })).toBe('empty');
  expect(send('empty', { ...page, page: 0 })).toBe('empty');
  expect(send('empty', { ...page, ready: false })).toBe('empty');
});

test('legacy viewers can report an initial page before ready and clear it on seek', () => {
  expect(send(send('empty', page), ready)).toBe('page');
  expect(send('page', empty)).toBe('empty');
  expect(send('empty', page)).toBe('page');
});

test('once geometry is supported, missing, invalid or unrelated pages cannot take the stage', () => {
  expect(send('empty', { ...page, recordingId: 9 })).toBe('empty');
  expect(send('empty', { ...viewport, recordingId: 9 })).toBe('empty');
  expect(send('page', viewport)).toBe('viewport');
  expect(send('viewport', { ...viewport, ready: false })).toBe('noViewport');
  expect(send('viewport', { ...viewport, width: 0 })).toBe('noViewport');
  expect(send('viewport', empty)).toBe('noViewport');
  expect(send('noViewport', page)).toBe('noViewport');
  expect(send('noViewport', viewport)).toBe('viewport');
});

test('a placeholder viewport cannot replace the passage even when it has dimensions', () => {
  expect(send('page', { ...viewport, page: 0 })).toBe('noViewport');
  expect(send('page', { ...viewport, documentId: '0' })).toBe('noViewport');
  expect(replayPageMessage(page,7)).toMatchObject({ visible: true, number: 2 });
});

test('legacy thumbnails require the same recording, document item and page', () => {
  const check = (event: unknown) => previewMatches(event, 7, 'legacy:7:34:2', 100);
  expect(check(page)).toBe(true);
  expect(check({ ...page, recordingId: 9 })).toBe(false);
  expect(check({ ...page, itemId: 42 })).toBe(false);
  expect(check({ ...page, page: 3 })).toBe(false);
  expect(check(empty)).toBe(false);
  expect(previewMatches(page, 7, 'doc:7:34:v1:2', 100)).toBe(false);
});
