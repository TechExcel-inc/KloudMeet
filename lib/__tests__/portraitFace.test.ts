import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cropRegion, judgeFaces, type FoundFace } from '@/lib/portraitFace';
import { lipSyncBlocked, readPortraitFace } from '@/lib/lipSync';

const row: { content: Record<string, unknown> | null } = { content: null };
vi.mock('@/lib/db', () => ({
  prisma: {
    recordingWriting: {
      findUnique: async () => (row.content ? { content: row.content } : null),
      updateMany: async ({ data }: { data: { content: Record<string, unknown> } }) => {
        row.content = data.content;
        return { count: 1 };
      },
    },
  },
}));
vi.mock('@/lib/objectStore', () => ({ storeClient: () => ({ send: vi.fn() }) }));
vi.mock('@/lib/replaySpokenNames.server', () => ({ loadReplaySpokenNames: vi.fn() }));
vi.mock('@/lib/writingPortrait.server', () => ({ writingPortraitUrl: vi.fn() }));

/** A face centred at (x, y), `height` tall, looking `turn` eye distances away from the camera. */
function face(x: number, y: number, height: number, turn = 0): FoundFace {
  const eyes = height * 0.4;
  return {
    box: { left: x - height / 2, top: y - height / 2, width: height, height },
    keypoints: [{ x: x - eyes / 2, y }, { x: x + eyes / 2, y }, { x: x + turn * eyes, y: y + height * 0.1 }],
  };
}

describe('whether a portrait can lip sync', () => {
  it('takes one person facing the camera with a face big enough', () => {
    expect(judgeFaces([face(0.5, 0.4, 0.35)])).toBe('ok');
  });

  it('names what is wrong with the photo', () => {
    expect(judgeFaces([])).toBe('noFace');
    expect(judgeFaces([face(0.3, 0.4, 0.3), face(0.7, 0.4, 0.25)])).toBe('many');
    expect(judgeFaces([face(0.5, 0.4, 0.12)])).toBe('small');
    expect(judgeFaces([face(0.5, 0.4, 0.35, 0.5)])).toBe('side');
  });

  it('lets a small face in the background pass beside the speaker', () => {
    expect(judgeFaces([face(0.5, 0.4, 0.35), face(0.9, 0.2, 0.08)])).toBe('ok');
  });

  it('judges only the part a crop keeps', () => {
    const photo = [face(0.3, 0.4, 0.14), face(0.8, 0.8, 0.04)];
    expect(judgeFaces(photo)).toBe('small');
    const closer = cropRegion({ left: 100, top: 150, width: 400, height: 400 }, 1000, 1000);
    expect(closer).toEqual({ left: 0.1, top: 0.15, width: 0.4, height: 0.4 });
    expect(judgeFaces(photo, closer)).toBe('ok');
    expect(judgeFaces(photo, { left: 0.6, top: 0, width: 0.4, height: 0.4 })).toBe('noFace');
    expect(cropRegion(undefined, 1000, 1000)).toBeUndefined();
  });
});

describe('the face check stored on a write', () => {
  it('counts only for the write\'s current portrait, and never blocks when unknown', () => {
    expect(readPortraitFace({ portraitRef: 'p1', portraitFace: { ref: 'p1', verdict: 'side' } })).toEqual({ verdict: 'side', forced: false });
    expect(readPortraitFace({ portraitRef: 'p2', portraitFace: { ref: 'p1', verdict: 'side' } })).toBeNull();
    expect(readPortraitFace({ portraitRef: 'p1', portraitFace: { ref: 'p1', verdict: 'blurry' } })).toBeNull();
    expect(lipSyncBlocked({ portraitRef: 'p1' })).toBe(false);
    expect(lipSyncBlocked({ portraitRef: 'p1', portraitFace: { ref: 'p1', verdict: 'ok' } })).toBe(false);
    expect(lipSyncBlocked({ portraitRef: 'p1', portraitFace: { ref: 'p1', verdict: 'many' } })).toBe(true);
    expect(lipSyncBlocked({ portraitRef: 'p1', portraitFace: { ref: 'p1', verdict: 'many', forced: true } })).toBe(false);
  });

  beforeEach(() => { row.content = { portraitRef: 'p1', title: 'Standup' }; });

  it('saves the check, and keeps a manager\'s choice to make it anyway', async () => {
    const { savePortraitFace } = await import('@/lib/lipSync.server');
    expect(await savePortraitFace(1, 'w', 'side')).toBe(true);
    expect(row.content).toMatchObject({ title: 'Standup', portraitFace: { ref: 'p1', verdict: 'side' } });
    expect(lipSyncBlocked(row.content)).toBe(true);
    await savePortraitFace(1, 'w', 'side', true);
    expect(row.content?.portraitFace).toEqual({ ref: 'p1', verdict: 'side', forced: true });
    await savePortraitFace(1, 'w', 'small');
    expect(lipSyncBlocked(row.content)).toBe(false);
    row.content = { ...row.content, portraitRef: 'p2' };
    await savePortraitFace(1, 'w', 'many');
    expect(row.content?.portraitFace).toEqual({ ref: 'p2', verdict: 'many' });
    row.content = { title: 'No portrait' };
    expect(await savePortraitFace(1, 'w', 'ok')).toBe(false);
  });
});
