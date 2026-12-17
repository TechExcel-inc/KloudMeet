import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({ ai: vi.fn(), file: vi.fn(), link: vi.fn() }));
vi.mock('@/lib/meetingSummaryServer', () => ({ callSummaryAI: mocks.ai }));
vi.mock('@/lib/p1Spec.server', () => ({ fileP1Spec: mocks.file }));
vi.mock('@/lib/recordingShare', () => ({
  loadManagedRecording: async () => ({ recording: { id: 4, status: 'READY' }, memberId: 7 }),
  isRecordingResponse: () => false,
}));
vi.mock('@/lib/billing/limits', () => ({ checkAiSummaryQuota: async () => null }));
vi.mock('@/lib/eadPilotProducts.server', () => ({
  loadEadPilotProducts: async () => [{ id: 11, name: 'SiMeet', coding: true }],
  loadEadPilotProductP1Link: mocks.link,
}));
vi.mock('@/lib/replayWriting.server', () => ({
  loadWritingTranscript: async () => [
    { id: 1, content: 'Remember the interval' },
    { id: 2, content: 'Different product' },
  ],
  suggestionCacheKey: () => 'key',
  writingRevision: () => 'revision',
  loadWritings: async () => [
    {
      id: 'legacy-3',
      name: 'SiMeet',
      type: 'coding',
      minutes: 3,
      language: 'en',
      product: { id: 11 },
      presentation: {
        slides: [{ title: 'Refresh', narration: 'Previous spec', sourceLineIds: [1] }],
      },
    },
  ],
}));
async function review() {
  const response = await POST(
    new NextRequest('https://example.org/api/recordings/test/writing/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'review', id: 'legacy-3', minutes: 3, revise: true }),
    }),
    { params: Promise.resolve({ id: 'test' }) },
  );
  expect(response.status).toBe(200);
  return response.json();
}
it('prepares a prompt from the current spec and linked evidence without filing', async () => {
  mocks.ai.mockResolvedValueOnce({ raw: { prompt: 'Check the saved interval.' } });
  mocks.link.mockResolvedValueOnce(null);
  expect(await review()).toMatchObject({
    prompt: 'Check the saved interval.',
    language: 'en',
    linked: false,
  });
  const input = mocks.ai.mock.calls[0][1];
  expect(input).toContain('Previous spec');
  expect(input).toContain('Remember the interval');
  expect(input).not.toContain('Different product');
  expect(mocks.file).not.toHaveBeenCalled();
});
it('keeps manual instructions available during model failure', async () => {
  mocks.ai.mockRejectedValueOnce(Error('offline'));
  mocks.link.mockResolvedValueOnce({ projectId: 5 });
  expect(await review()).toMatchObject({ prompt: '', linked: true });
  expect(mocks.file).not.toHaveBeenCalled();
});
