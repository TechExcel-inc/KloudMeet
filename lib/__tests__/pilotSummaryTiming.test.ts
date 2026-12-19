import { afterEach, expect, it, vi } from 'vitest';
import { authFetch } from '../kloudSession';
import { refineSummaryTiming } from '../pilotSummaryTiming';

vi.mock('../kloudSession', () => ({ authFetch: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const input = { pilotAccount: 'mock', transcript: 'Synthetic transcript', seconds: 420, budget: { usable: 315 } };
const timing = { briefSeconds: 20, detailSeconds: 75, briefOnly: false, engineeringPrimary: false, suggestions: [] };

it('checks the account grant before sharing excerpts and sends only recommendations back to the recording', async () => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'simeet.pilot.mock' ? 'grant' : null });
  const local = vi.fn().mockResolvedValueOnce(Response.json({ connected: true })).mockResolvedValueOnce(Response.json(timing));
  vi.stubGlobal('fetch', local);
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json(input)).mockResolvedValueOnce(Response.json({ suggestions: [], suggestedAt: 'new' }));
  const result = await refineSummaryTiming('/writing', 'old', new AbortController().signal, vi.fn());
  expect(result.suggestedAt).toBe('new');
  expect(JSON.parse(local.mock.calls[0][1].body)).toEqual({ action: 'status' });
  expect(JSON.parse(local.mock.calls[1][1].body)).toMatchObject({ action: 'summaryTiming', transcript: input.transcript });
  expect(JSON.parse(String(vi.mocked(authFetch).mock.calls[1][1]?.body))).toEqual({
    recommend: true, pilotTiming: 'apply', suggestedAt: 'old', timing,
  });
});

it('keeps the transcript private and the old suggestions intact if connection fails', async () => {
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json(input));
  vi.stubGlobal('localStorage', { getItem: () => null });
  const local = vi.fn().mockRejectedValue(Error('offline'));
  vi.stubGlobal('fetch', local);
  await expect(refineSummaryTiming('/writing', 'old', new AbortController().signal, vi.fn())).rejects.toThrow('offline');
  expect(JSON.parse(local.mock.calls[0][1].body)).toEqual({ action: 'connect' });
  expect(authFetch).toHaveBeenCalledTimes(1);
});
