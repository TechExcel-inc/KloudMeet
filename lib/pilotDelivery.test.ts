import { expect, it, vi } from 'vitest';
import { deliveryTicket, readTicket } from './pilotDelivery.server';
import { pilotSlides } from './pilotDelivery';
import { readPresentation } from './meetingPresentation';

it('binds the result to one recording, manager and output without forwarding evidence', () => {
  vi.stubEnv('AI_WRITER_LINK_SECRET', 'test-only');
  try {
    const ticket = deliveryTicket(
      {
        recording: 'test',
        host: 'codex',
        topic: 'Recordings',
        productId: 42,
        language: 'auto',
        minutes: 2,
        evidence: 'secret',
        description: 'description',
      },
      7,
      12,
    );
    const scope = readTicket(ticket);
    expect(scope).toMatchObject({ recording: 'test', memberId: 7, recordingId: 12, productId: 42 });
    expect(scope).not.toHaveProperty('evidence');
    expect(readTicket(ticket)?.id).toBe(scope?.id);
    expect(readTicket('x' + ticket)).toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(scope!.expires);
    expect(readTicket(ticket)).toBeNull();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
it('preserves test expectations in a playable document and rejects empty results', () => {
  const slides = pilotSlides(
    '# Goal\n' +
      'Access recordings while a meeting is active. '.repeat(3) +
      '\n## Test\n| Play | Meeting stays open |',
    'Spec',
  );
  expect(readPresentation({ version: 1, slides })?.slides[1].narration).toContain(
    'Meeting stays open',
  );
  expect(() => pilotSlides('Working', 'Spec')).toThrow();
});
