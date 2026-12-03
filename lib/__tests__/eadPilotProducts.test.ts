import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEadPilotProducts, loadEadPilotSetup } from '@/lib/eadPilotProducts.server';
import { fetchKloudUserId } from '@/lib/kloudAuth';
import { getSessionTeamMember } from '@/lib/getSessionTeamMember';

vi.mock('@/lib/kloudAuth', () => ({ fetchKloudUserId: vi.fn() }));
vi.mock('@/lib/getSessionTeamMember', () => ({ getSessionTeamMember: vi.fn() }));

const request = new NextRequest('https://meet.example/recordings/room', {
  headers: { Cookie: 'kloud_sso_token=kloud-token' },
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('EAD Pilot product discovery', () => {
  it('does not exchange a Kloud token belonging to a different Meet user', async () => {
    vi.stubEnv('EAD_PILOT_API_URL', 'https://pilot.example');
    vi.mocked(fetchKloudUserId).mockResolvedValue('other-user');
    vi.mocked(getSessionTeamMember).mockResolvedValue({ kloudUserId: 'meet-user' } as Awaited<ReturnType<typeof getSessionTeamMember>>);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(loadEadPilotProducts(request)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the delegated Pilot token and returns active product capabilities', async () => {
    vi.stubEnv('EAD_PILOT_API_URL', 'https://pilot.example');
    vi.mocked(fetchKloudUserId).mockResolvedValue('meet-user');
    vi.mocked(getSessionTeamMember).mockResolvedValue({ kloudUserId: 'meet-user' } as Awaited<ReturnType<typeof getSessionTeamMember>>);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: true, token: 'pilot-token' }))
      .mockResolvedValueOnce(Response.json([
        { productId: 3, name: 'KloudMeet', sourceCodeSchemaId: 2, appUrl: 'https://meet.example' },
        { productId: 4, name: 'Inactive', status: 0 },
      ]));
    vi.stubGlobal('fetch', fetch);

    await expect(loadEadPilotProducts(request)).resolves.toEqual([
      { id: 3, name: 'KloudMeet', coding: true, testing: true },
    ]);
    expect(fetch).toHaveBeenNthCalledWith(2, new URL('https://pilot.example/api/products'), expect.objectContaining({
      headers: { Authorization: 'Bearer pilot-token', 'X-EAD-Client': 'eadpilot' },
    }));
  });

  it('uses the account’s effective plan and counts eligible products', async () => {
    vi.stubEnv('EAD_PILOT_API_URL', 'https://pilot.example');
    vi.mocked(fetchKloudUserId).mockResolvedValue('meet-user');
    vi.mocked(getSessionTeamMember).mockResolvedValue({ kloudUserId: 'meet-user' } as Awaited<ReturnType<typeof getSessionTeamMember>>);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: true, token: 'pilot-token' }))
      .mockResolvedValueOnce(Response.json({ effectivePlan: { planId: 9, name: 'EAD 3.1' } }))
      .mockResolvedValueOnce(Response.json([
        { productId: 3, name: 'KloudMeet', sourceCodeSchemaId: 2 },
        { productId: 4, name: 'No configured capabilities' },
      ]));
    vi.stubGlobal('fetch', fetch);

    await expect(loadEadPilotSetup(request)).resolves.toMatchObject({
      status: 'connected', plan: { id: 9, name: 'EAD 3.1' }, productCount: 1,
    });
    expect(fetch).toHaveBeenNthCalledWith(2, new URL('https://pilot.example/api/account-settings/llm-plans/assignment'), expect.anything());
  });
});
