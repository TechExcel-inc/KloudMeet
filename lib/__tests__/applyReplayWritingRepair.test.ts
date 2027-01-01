import type { RecordingWriting } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as replayStatus } from '@/app/api/account/ead-pilot/replay/route';
import { lipSyncStatus } from '@/lib/lipSync.server';
import { avatarMoments } from '../avatarMoments';
import { PATCH, POST } from '@/app/api/recordings/[id]/writing/route';
import { generateReplayWriting, writingRevision, writingState } from '@/lib/replayWriting.server';
import { buildReplayWriting } from '@/lib/replayWriting';
import { openEadPilotAccount } from '@/lib/eadPilotProducts.server';

const { rows, prepare, write } = vi.hoisted(() => ({
  rows: new Map<string, RecordingWriting>(),
  prepare: vi.fn(),
  write: vi.fn(),
}));

vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(),
  after: (task: () => void) => task(),
}));
vi.mock('@/lib/meetingEvidence.server', () => ({
  withMeetingEvidence: (_r: unknown, _m: number, lines: unknown) => lines,
  readMeetingScreens: vi.fn(),
  reuseMeetingScreens: vi.fn(),
}));
vi.mock('@/lib/eadPilotProducts.server', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/eadPilotProducts.server')>(),
  openEadPilotAccount: vi.fn(),
}));
vi.mock('@/lib/portraitStore.server', () => ({ allowsNarrationVoice: async () => true }));
vi.mock('@/lib/writingPortrait.server', () => ({ requestedAvatars: async (_m: number, _id: number, a: unknown) => a }));
vi.mock('@/lib/lipSync.server', () => ({ lipSyncConfigured: () => true, queueLipSync: vi.fn(), lipSyncStatus: vi.fn() }));
vi.mock('@/lib/replaySpokenNames.server', () => ({ loadReplaySpokenNames: async () => (text: string) => text }));
vi.mock('@/lib/smartPlayNarration.server', () => ({ prepareSmartPlayVoice: prepare }));
vi.mock('@/lib/meetingSummaryServer', () => ({ callSummaryAI: write }));
vi.mock('@/lib/billing/limits', () => ({ checkAiSummaryQuota: async () => null }));
vi.mock('@/lib/billing/usage', () => ({ meterSafely: async () => undefined, meterAiSummary: async () => undefined }));
// Run edits through the real writing gate as a same-account admin who is neither host nor recorder.
vi.mock('@/lib/getSessionTeamMember', () => ({ getSessionTeamMember: async () => ({ id: 7 }) }));
vi.mock('@/lib/meetingAccess.server', () => ({ evaluateRecordingView: async () => ({ kind: 'watch' }) }));
vi.mock('@/lib/db', () => {
  const recordingWriting = {
    findUnique: async ({ where }: { where: { recordingId_id: { id: string } } }) => rows.get(where.recordingId_id.id) ?? null,
    findMany: async () => [...rows.values()],
    create: async ({ data }: { data: RecordingWriting }) => rows.set(data.id, data),
    update: async ({ where, data }: { where: { recordingId_id: { id: string } }; data: Partial<RecordingWriting> }) => {
      const id = where.recordingId_id.id;
      rows.set(id, { ...rows.get(id)!, ...data });
    },
    updateMany: async ({ where, data }: { where: { id: string | { in: string[] }; status?: string; startedAt?: Date }; data: Partial<RecordingWriting> }) => {
      if (typeof where.id !== 'string') {
        for (const id of where.id.in) rows.set(id, { ...rows.get(id)!, ...data });
        return { count: where.id.in.length };
      }
      const row = rows.get(where.id);
      if (!row || (where.status && row.status !== where.status) || (where.startedAt && row.startedAt !== where.startedAt)) return { count: 0 };
      rows.set(row.id, { ...row, ...data });
      return { count: 1 };
    },
  };
  return { prisma: { recordingWriting,
    recording: { findFirst: async () => ({ id: 1 }), findUnique: async () => ({ id: 1, meetingId: 5, teamMemberId: 2, status: 'READY', shareKey: 'recording' }) },
    accountOwnerAndAdmin: { findFirst: async ({ where }: { where: { teamMemberId: number; accountId: number } }) =>
      where.teamMemberId === 7 && where.accountId === 9 ? { id: 1 } : null },
    meeting: { findUnique: async () => ({ _count: { recordings: 1 }, createdByMemberId: 3, accountId: 9 }), findUniqueOrThrow: async () => ({ title: 'Standup', roomName: 'room' }) },
    meetingTranscript: { findMany: async () => [{ id: 1, sourceId: 'assemblyai-1-0', speakerName: 'Sam', speakerMemberId: null, content: '需要关机。', offsetSeconds: 400 }] },
    meetingParticipant: { findMany: async () => [] },
    $transaction: (run: (tx: { recordingWriting: typeof recordingWriting; $queryRaw: () => void }) => unknown) =>
    run({ recordingWriting, $queryRaw: vi.fn() }) } };
});

const originalId = 'legacy-5';
const repairId = '11111111-1111-4111-8111-111111111111';
const lines = [
  { id: 1, speakerName: 'tierenz', speakerKey: 'member:1', verifiedAttendee: true, offsetSeconds: 10, content: '可能需要关机。' },
  { id: 2, speakerName: 'guifu', speakerKey: 'member:2', verifiedAttendee: true, offsetSeconds: 12, content: '关机没问题。' },
];

function apply() {
  const request = new Request('https://example.test/recording', {
    method: 'PATCH', body: JSON.stringify({ id: repairId, applyRepair: true }),
  });
  return PATCH(request as Parameters<typeof PATCH>[0], { params: Promise.resolve({ id: 'recording' }) });
}

describe('Apply speaker repair to the original AI Write', () => {
  beforeEach(() => {
    rows.clear();
    vi.mocked(openEadPilotAccount).mockReset().mockResolvedValue(null);
    prepare.mockClear().mockResolvedValue(true);
    const original = buildReplayWriting({ sections: [{ title: '会后与贵妇确认关机事项', text: 'tierenz 让贵妇稍等。' }] }, lines, 'Standup')!;
    const repaired = buildReplayWriting({ sections: [
      { title: '关机安排', text: '[[speaker:member:1]] 说明可能需要关机。', speakerKey: 'member:1', sourceLineIds: [1] },
      { title: '确认回复', text: '[[speaker:member:2]] 表示关机没问题。', speakerKey: 'member:2', sourceLineIds: [2] },
    ] }, lines, 'Repaired')!;
    const row: RecordingWriting = {
      id: originalId, recordingId: 1, name: 'Standup', description: null, minutes: 5, voice: 'marin',
      status: 'READY', startedAt: new Date(), content: JSON.parse(JSON.stringify(original)),
    };
    rows.set(originalId, row);
    rows.set(repairId, {
      ...row, id: repairId, name: 'Repaired', voice: 'cedar',
      content: JSON.parse(JSON.stringify({ ...repaired, sourceId: originalId, sourceRevision: writingRevision(writingState(row)!) })),
    });
  });

  function prepareImprovement(areas: string[], writingType = 'brief') {
    const row = rows.get(originalId)!;
    if (writingType) row.content = { ...(row.content as object), writingType };
    return POST(new Request('https://example.test/recording', {
      method: 'POST', body: JSON.stringify({
        id: '22222222-1111-4111-8111-111111111111', sourceId: originalId, improveCurrent: true,
        name: 'Standup', voice: 'marin', minutes: 'auto', prompt: 'Summarize the meeting.',
        pilotPrepare: true, exploreProducts: true, areas,
      }),
    }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
  }

  it('prepares avatar narration without a hosted Pilot account or a product lookup', async () => {
    const areas = ['avatarIntro', 'avatarClosing'];
    const response = await prepareImprovement(areas);
    expect(response.status).toBe(200);
    expect(openEadPilotAccount).not.toHaveBeenCalled();
    const data = await response.json();
    expect(data.brief).toMatchObject({ areas, type: 'brief' });
    expect(data.brief.direction).toContain('Organize by topic');
    expect(data.brief.direction).not.toContain('one section per verified speaker turn');
    expect(data.brief.direction).toContain('"avatarIntro"');
    expect(data.brief.direction).toContain('"avatarClosing"');
    expect(data.sourceRevision).toBe(writingRevision(writingState(rows.get(originalId)!)!));
    expect(rows.get(originalId)?.status).toBe('READY');
    expect(rows.size).toBe(2);
  });

  it.each(['sign-in required', 'catalog offline'])('keeps Pilot writing with visuals and avatars when %s', async reason => {
    if (reason === 'catalog offline') vi.mocked(openEadPilotAccount).mockRejectedValueOnce(Error('Offline'));
    const response = await prepareImprovement(['visuals', 'avatarIntro', 'avatarClosing']);
    expect(openEadPilotAccount).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.brief.context).toBeUndefined();
    expect(data.brief.direction).toContain('"avatarClosing"');
    expect(data.transcript).toContain('需要关机。');
  });

  it('keeps an explicit product review dependent on authorized product access', async () => {
    const response = await prepareImprovement(['product', 'avatarIntro']);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'PRODUCT_CONTEXT_REQUIRED' });
  });

  it('retains available product context for illustrated meeting summaries', async () => {
    const get = vi.fn().mockResolvedValueOnce(Response.json([{ productId: 2, name: 'Standup' }]))
      .mockResolvedValueOnce(Response.json({ productId: 2, rootNode: { nodeName: 'Agenda' } }));
    vi.mocked(openEadPilotAccount).mockResolvedValueOnce({ get });
    const response = await prepareImprovement(['visuals', 'avatarIntro']);
    expect((await response.json()).brief.context.maps[0].features).toEqual(['Agenda']);
  });

  it('sends only the requested avatar line for a legacy recording without a writing type', async () => {
    const response = await prepareImprovement(['avatarClosing'], '');
    const { brief } = await response.json();
    expect(brief.direction).toContain('"avatarClosing"');
    expect(brief.direction).not.toContain('"avatarIntro"');
  });

  it('rejects an improvement drafted before another edit without touching the current write', async () => {
    const before = rows.get(originalId);
    const response = await POST(new Request('https://example.test/recording', {
      method: 'POST', body: JSON.stringify({ id: '22222222-1111-4111-8111-111111111111', sourceId: originalId,
        improveCurrent: true, name: 'Standup', minutes: 5, voice: 'marin', prompt: 'Fix names.',
        pilotDraft: { sourceRevision: 'stale', sections: [{ title: 'Old', text: 'Outdated.' }] } }),
    }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(response.status).toBe(409);
    expect(rows.get(originalId)).toEqual(before);
    expect(rows.size).toBe(2);
  });

  it('keeps the original available when an in-place rewrite fails', async () => {
    const row = rows.get(originalId)!;
    const before = writingState(row)!;
    row.status = 'GENERATING';
    await generateReplayWriting({ id: 1, meetingId: 5 }, before, row.startedAt, 7, lines, {
      auto: false, fromPrompt: true, keepOnFailure: true, pilotDraft: { sections: [] },
      source: { id: originalId, revision: writingRevision(before), presentation: before.presentation! },
    });
    expect(writingState(rows.get(originalId)!)).toEqual(before);
  });

  it.each([
    [[], 'PILOT_DRAFT_INVALID'],
    [[{ title: 'Missing narration' }], 'PILOT_DRAFT_INVALID'],
    [Array(121).fill({ title: 'News', text: 'Update' }), 'PILOT_DRAFT_TOO_LONG'],
    [[{ title: 'News', text: 'A'.repeat(300001) }], 'PILOT_DRAFT_TOO_LONG'],
  ] as const)('rejects unusable Pilot drafts before reserving the write (%#)', async (sections, code) => {
    rows.delete(repairId);
    const before = { ...rows.get(originalId)! };
    const response = await POST(new Request('https://example.test/recording', {
      method: 'POST', body: JSON.stringify({ id: repairId, sourceId: originalId, improveCurrent: true,
        name: 'Standup', minutes: 5, voice: 'marin', prompt: 'Summarize the meeting.', pilotDraft: { sections } }),
    }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code });
    expect(rows.get(originalId)).toEqual(before);
    expect(rows.size).toBe(1);
  });

  it('tracks a new Pilot recap until narration is actually ready', async () => {
    rows.delete(repairId);
    vi.stubEnv('AI_WRITER_LINK_SECRET', 'test-secret');
    try {
      const response = await POST(new Request('https://example.test/recording', {
        method: 'POST', body: JSON.stringify({ id: repairId, type:'recap', name:'Standup', minutes:5,
          voice:'marin', prompt:'Summarize the meeting.', pilotRoute:'claude', followReplay:true,
          pilotDraft:{ sections:[{title:'关机',text:'需要关机。',sourceLineIds:[1]}] } }),
      }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
      const {receipt} = await response.json();
      expect(receipt).toBeTruthy();
      await vi.waitFor(() => expect(rows.get(repairId)?.status).toBe('READY'));
      expect(prepare).toHaveBeenCalledTimes(1);
      const status = await replayStatus(new Request('https://example.test/status', {
        method:'POST', headers:{Authorization:'Bearer ' + receipt},
      }));
      expect(await status.json()).toEqual({phase:'ready'});
    } finally { vi.unstubAllEnvs(); }
  });

  it('tracks the in-place revision through narration and clip readiness without sharing the write', async () => {
    rows.delete(repairId);
    vi.stubEnv('AI_WRITER_LINK_SECRET', 'test-secret');
    try {
      const response = await POST(new Request('https://example.test/recording', {
        method: 'POST', body: JSON.stringify({ id: repairId, sourceId: originalId, improveCurrent: true,
          areas: ['avatarClosing'], avatars: [{key:'member:1',name:'Sam',ref:'a'}],
          name: 'Standup', minutes: 5, voice: 'marin', prompt: 'Summarize the meeting.',
          pilotRoute: 'pilot', followReplay: true,
          pilotDraft: { avatarClosing: '关机安排已确认。', sections: [{ title: '关机', text: '需要关机。', sourceLineIds: [1] }] },
        }),
      }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
      const {receipt, selectedId} = await response.json();
      expect(selectedId).toBe(originalId);
      expect(receipt).toBeTruthy();
      await vi.waitFor(() => expect(rows.get(originalId)?.status).toBe('READY'));
      expect(prepare).toHaveBeenCalledTimes(1);
      const check = (value: string) => replayStatus(new Request('https://example.test/status', {
        method: 'POST', headers: {Authorization:'Bearer ' + value},
      }));
      expect((await check(receipt + 'x')).status).toBe(403);
      const status = { available:true, enabled:true, total:1, done:0, running:true, failed:[] };
      vi.mocked(lipSyncStatus).mockResolvedValueOnce(status).mockResolvedValueOnce({...status, done:1, running:false});
      expect(await (await check(receipt)).json()).toEqual({phase:'rendering', progress:{done:0,total:1}});
      expect(await (await check(receipt)).json()).toEqual({phase:'ready', progress:{done:1,total:1}});
      expect(lipSyncStatus).toHaveBeenCalledWith(1, originalId);
    } finally { vi.unstubAllEnvs(); }
  });

  it('saves separate, playable closing turns for the two assigned speakers', async () => {
    rows.delete(repairId);
    const response = await POST(new Request('https://example.test/recording', {
      method: 'POST', body: JSON.stringify({ id: repairId, sourceId: originalId, improveCurrent: true,
        areas: ['avatarIntro', 'avatarClosing'], avatars: [{key:'member:1',name:'Sam',ref:'a'}, {key:'member:2',name:'Lee',ref:'b'}],
        name: 'Standup', minutes: 5, voice: 'marin', prompt: 'Summarize the meeting.',
        pilotDraft: { avatarIntro: '今天讨论关机安排。', avatarClosing: '关机安排已确认。', avatarNext:'具体时间还需讨论。',
          sections: [{ title: '关机', text: '需要关机。', sourceLineIds: [1] }] },
      }),
    }) as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(rows.get(originalId)?.status).toBe('READY'));
    const saved = rows.get(originalId)!;
    const slides = writingState(saved)!.presentation!.slides;
    expect(slides.slice(-2).map(s => s.speaker)).toEqual(['Sam','Lee']);
    expect(avatarMoments(saved.content, slides).map(m => m.index)).toEqual([0,2,3]);
  });

  it.each([1, 41])('improves the same write with %i sections, a restore point and two playable avatar moments', async count => {
    rows.delete(repairId);
    const before = rows.get(originalId)!.content;
    const request = new Request('https://example.test/recording', {
      method: 'POST', body: JSON.stringify({ id: repairId, sourceId: originalId, improveCurrent: true,
        areas: ['avatarIntro', 'avatarClosing'], avatars: [{ key: 'sam', name: 'Sam', ref: 'avatar' }],
        name: 'Standup', minutes: 5, voice: 'marin', prompt: 'Summarize the meeting.',
        pilotDraft: { avatarIntro: '今天讨论关机安排。', avatarClosing: '关机安排已确认。',
          sections: Array.from({ length: count }, (_, i) => ({ title: '关机' + i, text: '需要关机。', sourceLineIds: [1] })) },
      }),
    });
    const response = await POST(request as Parameters<typeof POST>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(await response.json()).toMatchObject({ selectedId: originalId });
    await vi.waitFor(() => expect(rows.get(originalId)?.status).toBe('READY'));
    const saved = rows.get(originalId)!;
    const current = writingState(saved)!;
    expect(current.sourceId).toBeUndefined();
    expect(rows.has(repairId)).toBe(false);
    expect([...rows.values()].find(r => r.status === 'SUPERSEDED')?.content).toMatchObject({ snapshot: { content: before } });
    expect(avatarMoments(saved.content, current.presentation!.slides)).toMatchObject([
      { index: 0, use: 'half', beside: true, resolution: '720p', line: '今天讨论关机安排。' },
      { index: count + 1, use: 'half', key: 'sam', line: '关机安排已确认。' },
    ]);
  });

  it('keeps the source revision and validated corrections on an actual generated copy', async () => {
    const original = writingState(rows.get(originalId)!)!;
    const row = rows.get(repairId)!;
    row.status = 'GENERATING';
    await generateReplayWriting({ id: 1, meetingId: 5 },
      { id: repairId, name: 'Copy', description: 'Fix terms', minutes: 5, voice: 'marin' },
      row.startedAt, 7, lines, { auto:false, fromPrompt:true, correctTerms:true,
        source:{ id: originalId, revision: writingRevision(original), presentation: original.presentation! },
        pilotDraft:{ sections:[{title:'确认', text:'guifu 确认关机。',sourceLineIds:[2]}],
          termCorrections:[{before:'贵妇',after:'guifu'}] } });
    const copy = writingState(rows.get(repairId)!)!;
    expect(copy.canApplyRepair).toBe(true);
    expect(copy.presentation?.termCorrections).toEqual([{before:'贵妇',after:'guifu'}]);
    expect(writingState(rows.get(originalId)!)).toEqual(original);
  });

  it('keeps a new segment title when improving a meeting-wide summary', async () => {
    const source = writingState(rows.get(originalId)!)!;
    const row = rows.get(repairId)!;
    row.status = 'GENERATING';
    await generateReplayWriting({ id: 1, meetingId: 5 },
      { id: repairId, name: source.name, description: 'Summarize this recording', minutes: 5, voice: 'marin' },
      row.startedAt, 7, lines, { auto:false, fromPrompt:true, type:'brief',
        source:{ id: originalId, revision: writingRevision(source), presentation: source.presentation! },
        pilotDraft:{ title:'关机确认', description:'确认关机计划。', sections:[{title:'确认', text:'guifu 确认关机。',sourceLineIds:[2]}] } });
    expect(writingState(rows.get(repairId)!)).toMatchObject({
      name:'关机确认', description:'确认关机计划。', presentation:{ title:'关机确认' },
    });
    expect(writingState(rows.get(originalId)!)).toEqual(source);
  });

  it('keeps the revision when caches are saved on the write', () => {
    const row = rows.get(originalId)!;
    const before = writingRevision(writingState(row)!);
    const content = row.content as Record<string, unknown>;
    const cached = { ...row, content: { ...content, aiMarks: { status: 'generating', revision: before, at: 1 }, markdownDoc: { name: 'a.md', attachmentId: 3 } } };
    expect(writingRevision(writingState(cached as RecordingWriting)!)).toBe(before);
    const edited = { ...row, content: { ...content, title: 'Other title' } };
    expect(writingRevision(writingState(edited as RecordingWriting)!)).not.toBe(before);
  });

  it('updates the existing ID and keeps the original as its restorable version', async () => {
    const response = await apply();
    expect(response.status).toBe(200);
    expect((await response.json()).selectedId).toBe(originalId);
    const applied = writingState(rows.get(originalId)!)!;
    expect(applied.presentation?.slides.map(slide => slide.title)).toEqual(['tierenz：关机安排', 'guifu：确认回复']);
    expect(applied.voice).toBe('marin');
    const backup = [...rows.values()].find(row => row.id !== originalId && row.id !== repairId)!;
    expect(backup.status).toBe('SUPERSEDED');
    const kept = backup.content as { versionOf: string; versionReason: string; snapshot: { voice: string; content: { slides: { title: string }[] } } };
    expect(kept).toMatchObject({ versionOf: originalId, versionReason: 'improve', snapshot: { voice: 'marin' } });
    expect(kept.snapshot.content.slides[0].title).toContain('\u8d35\u5987');
    expect(writingState(backup)).toBeNull();
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith(1, expect.objectContaining({ title: 'Standup' }), 'marin', expect.any(Function)));
    expect((await apply()).status).toBe(409);
    expect(rows.size).toBe(3);
  });

  it('keeps lip sync off when the write is written again or repaired', async () => {
    const row = rows.get(originalId)!;
    row.content = { ...(row.content as object), lipSyncOff: true };
    const source = writingState(row)!;
    expect(source.lipSyncOff).toBe(true);
    expect(writingRevision(source)).toBe(writingRevision(writingState({ ...row, content: { ...(row.content as object), lipSyncOff: false } })!));
    const copy = rows.get(repairId)!;
    copy.status = 'GENERATING';
    await generateReplayWriting({ id: 1, meetingId: 5 },
      { id: repairId, name: 'Copy', description: 'Write again', minutes: 5, voice: 'marin' },
      copy.startedAt, 7, lines, { auto:false, fromPrompt:true, lipSyncOff: source.lipSyncOff,
        pilotDraft:{ sections:[{title:'Confirm', text:'guifu confirms the shutdown.',sourceLineIds:[2]}] } });
    expect(writingState(rows.get(repairId)!)?.lipSyncOff).toBe(true);
    expect(writingState(rows.get(originalId)!)?.lipSyncOff).toBe(true);
  });

  it('carries lip sync off onto a repaired original', async () => {
    const row = rows.get(originalId)!;
    row.content = { ...(row.content as object), lipSyncOff: true };
    const repair = rows.get(repairId)!;
    repair.content = { ...(repair.content as object), sourceRevision: writingRevision(writingState(row)!) };
    expect((await apply()).status).toBe(200);
    expect(writingState(rows.get(originalId)!)?.lipSyncOff).toBe(true);
  });

  it('leaves a newer original alone', async () => {
    rows.get(originalId)!.name = 'Updated original';
    expect((await apply()).status).toBe(409);
    expect(rows.size).toBe(2);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('changes the spoken language on the same saved write and persists the edit', async () => {
    write.mockResolvedValueOnce({ raw: { title:'Standup', description:'Shutdown plan', sections: [{ index:0, title: 'Shutting down', text: 'The system needs to be shut down.', startSec: 10, endSec: 10 }] } });
    const request = new Request('https://example.test/recording', {
      method: 'PATCH', body: JSON.stringify({ id: originalId, name: 'Standup', description: 'Shutdown plan', voice: 'cedar', language: 'en' }),
    });
    const response = await PATCH(request as Parameters<typeof PATCH>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(writingState(rows.get(originalId)!)).toMatchObject({
      id: originalId, status: 'READY', language: 'en', voice: 'cedar', description: 'Shutdown plan',
      presentation: { language: 'en', slides: [{ narration: 'The system needs to be shut down.' }] },
    }));
    expect(prepare).toHaveBeenCalledWith(1, expect.objectContaining({language:'en'}), 'cedar', expect.any(Function));
    expect(write).toHaveBeenCalledWith(expect.stringContaining('native English editor'), expect.any(String), expect.any(Number));
  });

  it.each([true, false])('activates an English translation only after successful generation (%s)', async success => {
    if (success) write.mockResolvedValueOnce({ raw: { title:'Standup', description:'Shutdown plan', sections: [{ index:0, title: 'Shutdown', text: 'Shut down the system.', startSec: 10, endSec: 10 }] } });
    else write.mockRejectedValueOnce(new Error('translation unavailable'));
    const request = new Request('https://example.test/recording', {
      method: 'PATCH', body: JSON.stringify({ id: originalId, name: 'Standup', description: '', voice: 'marin', languages: ['en'] }),
    });
    const response = await PATCH(request as Parameters<typeof PATCH>[0], { params: Promise.resolve({ id: 'recording' }) });
    expect(response.status).toBe(202);
    await vi.waitFor(() => {
      const translation = [...rows.values()].find(row => row.id !== originalId && row.id !== repairId);
      expect(translation?.status).toBe(success ? 'READY' : 'FAILED');
      expect(writingState(translation!)?.editionOf).toBe(originalId);
      expect(rows.get(originalId)?.status).toBe(success ? 'LANGUAGE_OFF' : 'READY');
      expect(rows.get(repairId)?.status).toBe('READY');
    });
  });
});
