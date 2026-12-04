import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MeetingPresentation, PresentationSlide } from '@/lib/meetingPresentation';
import { writingDocument, writingMarkdown } from '@/lib/writingDocument';
import {
  isPlayToken,
  playToken,
  sectionHeading,
  withPlayLink,
  writingPlayScript,
  PLAY_LINK_LABEL,
} from '@/lib/writingPlay';

const slide = (over: Partial<PresentationSlide>): PresentationSlide => ({
  kind: 'topic',
  title: 'Topic',
  narration: 'One. Two.',
  bullets: [],
  speaker: null,
  quote: null,
  startSec: 0,
  endSec: 40,
  importance: 3,
  seconds: 10,
  ...over,
});
const write = (slides: PresentationSlide[]): MeetingPresentation =>
  ({
    version: 1,
    title: 'Standup',
    language: 'en',
    speakers: [],
    meetingSeconds: 600,
    slides,
  }) as MeetingPresentation;

describe('writingPlayScript', () => {
  it('lists every section with its rendered heading, narration and audio address', () => {
    const presentation = write([
      slide({ title: 'Launch plan', narration: 'We ship Friday.', startSec: 65, endSec: 130 }),
      slide({ title: 'Quiet', narration: '  ', startSec: null, endSec: null }),
    ]);
    const doc = writingDocument({ name: 'Weekly' }, presentation, []);
    const script = writingPlayScript(
      doc,
      presentation.slides.map((s) => s.narration),
      'cedar',
      (index) => `https://meet/audio/${index}`,
    );
    expect(script).toMatchObject({
      format: 'kloud-ai-write-play',
      version: 1,
      title: 'Weekly',
      language: 'en',
      voice: { source: 'openai', name: 'cedar' },
    });
    expect(script.sections).toEqual([
      {
        index: 0,
        heading: 'Launch plan (1:05–2:10)',
        text: 'We ship Friday.',
        audio: 'https://meet/audio/0',
        startSec: 65,
        endSec: 130,
      },
      { index: 1, heading: 'Quiet', text: '', audio: null, startSec: null, endSec: null },
    ]);
  });

  it('matches the heading text of the Markdown file once its escapes are read', () => {
    const presentation = write([
      slide({ title: 'Fix *the* [login] <bug>', startSec: 5, endSec: 5 }),
    ]);
    const doc = writingDocument({}, presentation, []);
    const line = writingMarkdown(doc, () => undefined)
      .split('\n')
      .find((row) => row.startsWith('## '))!;
    expect(line.slice(3).replace(/\\(.)/g, '$1')).toBe(sectionHeading(doc.groups[0].sections[0]));
  });
});

describe('withPlayLink', () => {
  it('ends the file with a link reference definition, which Markdown renders as nothing', () => {
    const markdown = withPlayLink(
      '# Title\n\nBody.\n',
      'https://meet.kloud.cn/api/recordings/k/writing/play?write=w&token=t',
    );
    expect(markdown).toBe(
      `# Title\n\nBody.\n\n[${PLAY_LINK_LABEL}]: <https://meet.kloud.cn/api/recordings/k/writing/play?write=w&token=t>\n`,
    );
  });
});

describe('playToken', () => {
  const saved = process.env.SPEECH_SETTINGS_SECRET;
  beforeEach(() => {
    process.env.SPEECH_SETTINGS_SECRET = 'test-secret';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.SPEECH_SETTINGS_SECRET;
    else process.env.SPEECH_SETTINGS_SECRET = saved;
  });

  it('opens one write of one recording only', () => {
    const token = playToken(7, 'w1');
    expect(isPlayToken(7, 'w1', token)).toBe(true);
    expect(isPlayToken(7, 'w2', token)).toBe(false);
    expect(isPlayToken(8, 'w1', token)).toBe(false);
    expect(isPlayToken(7, 'w1', token.slice(1))).toBe(false);
    expect(isPlayToken(7, 'w1', null)).toBe(false);
  });
});
