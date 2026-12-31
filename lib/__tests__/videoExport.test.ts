import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VIDEO_OPTIONS, captionsSrt, frameTimeline, highlightSections, keptStarts, narrationAt, readRenderQuery, readStoredVideo, readVideoOptions,
  liveDocSaveFailure, readVideoLiveDoc, renderQuery, videoFileName, videoViewport, wavBytes,
} from '@/lib/videoExport';

describe('readVideoOptions', () => {
  it('fills defaults and keeps valid choices', () => {
    expect(readVideoOptions({})).toEqual(DEFAULT_VIDEO_OPTIONS);
    expect(readVideoOptions({ aspect: '9:16', quality: 720, look: 'neon', captions: 'srt', sound: true }))
      .toEqual({ ...DEFAULT_VIDEO_OPTIONS, aspect: '9:16', quality: 720, look: 'neon', captions: 'srt', sound: true });
  });
  it('rejects anything invalid', () => {
    expect(readVideoOptions(null)).toBeNull();
    expect(readVideoOptions([])).toBeNull();
    expect(readVideoOptions({ aspect: '4:3' })).toBeNull();
    expect(readVideoOptions({ quality: 480 })).toBeNull();
    expect(readVideoOptions({ length: 'medium' })).toBeNull();
    expect(readVideoOptions({ look: 'retro' })).toBeNull();
    expect(readVideoOptions({ captions: 'yes' })).toBeNull();
    expect(readVideoOptions({ cover: 'no' })).toBeNull();
  });
});

describe('videoViewport', () => {
  it('maps shape and resolution to page size and pixels', () => {
    expect(videoViewport('16:9', 1080)).toMatchObject({ width: 1280, height: 720, scale: 1.5, pixels: { width: 1920, height: 1080 } });
    expect(videoViewport('9:16', 720).pixels).toEqual({ width: 720, height: 1280 });
    expect(videoViewport('1:1', 1080).pixels).toEqual({ width: 1080, height: 1080 });
  });
});

describe('render query', () => {
  it('round-trips the page options', () => {
    const options = { ...DEFAULT_VIDEO_OPTIONS, aspect: '1:1' as const, captions: 'off' as const, recap: false, marks: false };
    expect(readRenderQuery('?' + renderQuery(options))).toEqual({ aspect: '1:1', length: 'short', captions: 'off', cover: true, recap: false, marks: false, avatar: 'auto' });
    expect(readRenderQuery('?' + renderQuery({ ...options, length: 'full' }))?.length).toBe('full');
  });
  it('is null outside recording', () => {
    expect(readRenderQuery('?write=x')).toBeNull();
    expect(readRenderQuery('?render=4:3')).toBeNull();
  });
});

describe('narrationAt', () => {
  const samples = [
    { w: 1000, at: 0, run: true },
    { w: 2000, at: 1, run: false },
    { w: 3000, at: 1, run: true },
    { w: 3500, at: 1.5, run: true },
  ];
  it('moves with the wall clock only while running', () => {
    expect(narrationAt(samples, 500)).toBe(0);
    expect(narrationAt(samples, 1500)).toBeCloseTo(0.5);
    expect(narrationAt(samples, 2600)).toBe(1);
    expect(narrationAt(samples, 3250)).toBeCloseTo(1.25);
    expect(narrationAt(samples, 4000)).toBeCloseTo(2);
  });
  it('never runs past the next reading', () => {
    expect(narrationAt([{ w: 0, at: 0, run: true }, { w: 1000, at: 0.2, run: true }], 900)).toBeCloseTo(0.2);
  });
});

describe('frameTimeline', () => {
  it('shows the latest picture for each output frame', () => {
    expect(frameTimeline([0, 0.1, 0.25, 0.4], 10, 0.5)).toEqual([0, 1, 1, 2, 3]);
  });
  it('keeps the first picture of a moment the clock stood still', () => {
    // Frames 1 to 3 were captured while loading the next narration.
    expect(frameTimeline([0, 1, 1, 1, 1.1], 10, 1.2)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4]);
  });
  it('ignores a picture whose time went backwards', () => {
    expect(frameTimeline([0, 0.2, 0.1, 0.3], 10, 0.4)).toEqual([0, 0, 1, 3]);
  });
});

describe('captionsSrt', () => {
  it('joins a caption that grows word by word and drops gaps', () => {
    const srt = captionsSrt([
      { at: 0, text: 'ying: Hello' },
      { at: 0.5, text: 'ying: Hello there' },
      { at: 2, text: '' },
      { at: 2.5, text: 'guifu: Next' },
    ], 4);
    expect(srt).toBe('1\n00:00:00,000 --> 00:00:02,000\nying: Hello there\n\n2\n00:00:02,500 --> 00:00:04,000\nguifu: Next\n');
  });
});

describe('wavBytes', () => {
  it('writes a mono 16-bit header and clamps samples', () => {
    const bytes = wavBytes(new Float32Array([0, 1, -2]), 8000);
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getInt16(46, true)).toBe(32767);
    expect(view.getInt16(48, true)).toBe(-32768);
  });
});

describe('stored video', () => {
  it('reads a stored video and ignores bad data', () => {
    expect(readStoredVideo({ video: { storageKey: 'k.mp4', bytes: 10, seconds: 5, revision: 'r', createdAt: 'd' } }))
      .toMatchObject({ storageKey: 'k.mp4', bytes: 10, seconds: 5, options: DEFAULT_VIDEO_OPTIONS });
    expect(readStoredVideo({ video: { storageKey: 'k' } })).toBeNull();
    expect(readStoredVideo(null)).toBeNull();
  });
  it('makes a safe file name', () => {
    expect(videoFileName('Plan: Q3/Q4?', 'mp4')).toBe('Plan Q3Q4.mp4');
    expect(videoFileName('  ', 'srt')).toBe('AI Play.srt');
  });
});

describe('highlights', () => {
  it('keeps the opening and the weightiest half of the rest, in order', () => {
    const plain = { importance: 3 };
    expect(highlightSections([plain, plain, { decisions: ['a'] }, plain, { todos: ['b'] }, plain])).toEqual([0, 1, 2, 4]);
    expect(highlightSections([plain, { importance: 1 }, { importance: 5 }, plain])).toEqual([0, 2, 3]);
    expect(highlightSections([plain, { visualFigure: {} }, plain, plain, plain])).toEqual([0, 1, 2]);
    expect(highlightSections([plain, plain])).toEqual([0, 1]);
    expect(highlightSections([])).toEqual([]);
  });
  it('runs the clock over the kept sections only', () => {
    expect(keptStarts([0, 10, 25, 30, 42], [0, 2, 3])).toEqual([0, 10, 15, 27]);
  });
});

describe('digital avatar in exports', () => {
  it('leaves the place to AI by default, travels to the render page and rejects unknown places', () => {
    expect(readVideoOptions({})?.avatar).toBe('auto');
    expect(readRenderQuery('?' + renderQuery({ ...DEFAULT_VIDEO_OPTIONS, avatar: 'corner' }))?.avatar).toBe('corner');
    expect(readVideoOptions({ avatar: 'side' })?.avatar).toBe('side');
    expect(readVideoOptions({ avatar: 'top' })).toBeNull();
    expect(renderQuery({ ...DEFAULT_VIDEO_OPTIONS }).get('avatar')).toBeNull();
    const off = renderQuery({ ...DEFAULT_VIDEO_OPTIONS, avatar: 'off' });
    expect(readRenderQuery('?' + off.toString())?.avatar).toBe('off');
    expect(readRenderQuery('?render=16:9')?.avatar).toBe('auto');
  });
});

describe('saving the video to LiveDoc (board 27)', () => {
  it('reads the saved copy and ignores bad ones', () => {
    expect(readVideoLiveDoc({ videoLiveDoc: { attachmentId: 42, name: 'AI Play · Weekly.mp4', videoCreatedAt: '2026-12-30T01:00:00Z' } }))
      .toEqual({ attachmentId: 42, name: 'AI Play · Weekly.mp4', videoCreatedAt: '2026-12-30T01:00:00Z' });
    expect(readVideoLiveDoc({ videoLiveDoc: { attachmentId: 0 } })).toBeNull();
    expect(readVideoLiveDoc({ videoLiveDoc: { attachmentId: '42' } })).toBeNull();
    expect(readVideoLiveDoc({})).toBeNull();
    expect(readVideoLiveDoc(null)).toBeNull();
  });

  it('names why a save failed', () => {
    expect(liveDocSaveFailure(new Error('LiveDoc sign-in required'))).toBe('signIn');
    expect(liveDocSaveFailure(new Error('Could not open LiveDoc'))).toBe('signIn');
    expect(liveDocSaveFailure(new Error('LiveDoc did not save the document: tooLarge'))).toBe('tooLarge');
    expect(liveDocSaveFailure(new Error('LiveDoc did not save the document: unsupported'))).toBe('unsupported');
    expect(liveDocSaveFailure(new Error('LiveDoc did not save the document: network'))).toBe('network');
    expect(liveDocSaveFailure(new Error('LiveDoc upload timed out'))).toBe('timeout');
    expect(liveDocSaveFailure(new TypeError('Failed to fetch'))).toBe('network');
    expect(liveDocSaveFailure(new Error('LiveDoc did not save the document: notSaved'))).toBe('unknown');
  });
});
