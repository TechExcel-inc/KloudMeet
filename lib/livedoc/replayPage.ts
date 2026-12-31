import { replayViewport } from '../replayAnnotations';

// ReplayReady only means the action log loaded. Older viewers announce page
// changes, newer ones also report whether that page actually rendered.
export type PageState = 'empty' | 'page' | 'viewport' | 'noViewport';

export function replayPageMessage(message: unknown, recordingId: number) {
  if (!message || typeof message !== 'object') return;
  const data = message as Record<string, unknown>;
  if (data.type === 'Kloud-ReplayViewport' && data.recordingId === recordingId) {
    // The empty welcome surface can have a full-size rectangle too.
    const missing = [data.page, data.documentId].some(k =>
      (typeof k === 'number' || typeof k === 'string') && Number(k) <= 0);
    const view = missing ? null : replayViewport(data, recordingId);
    return { kind: 'viewport' as const, view };
  }
  if (data.type !== 'Kloud-ReplayPage') return;
  if (data.recordingId != null && String(data.recordingId) !== String(recordingId)) return;
  const positive = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  const visible = data.ready === true && positive(data.itemId) && positive(data.page);
  return { kind: 'page' as const, visible, number: visible ? Number(data.page) : undefined };
}

export function nextPageState(state: PageState, event: ReturnType<typeof replayPageMessage>): PageState {
  if (!event) return state;
  if (event.kind === 'viewport') return event.view ? 'viewport' : 'noViewport';
  // A saved page number is not proof that its file loaded. Once a viewer
  // reports geometry, wait for a valid rectangle before revealing it.
  if (state === 'viewport' || state === 'noViewport') return event.visible ? state : 'noViewport';
  return event.visible ? 'page' : 'empty';
}

/** The inline viewer must confirm the exact recording, document revision,
 * page and paused instant shown on stage. Ready alone can mean a blank page. */
export function previewMatches(message: unknown, recordingId: number, frame: string, ms: number) {
  const event = replayPageMessage(message, recordingId);
  return event?.kind === 'viewport' && event.view?.frame === frame && Math.abs(event.view.ms - ms) <= 1;
}
