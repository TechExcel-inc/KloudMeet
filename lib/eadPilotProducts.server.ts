import type { NextRequest } from 'next/server';
import { getSessionTeamMember } from '@/lib/getSessionTeamMember';
import { ensureKloudMembership } from '@/lib/kloudSubsystem.server';
import { fetchKloudUserId } from '@/lib/kloudAuth';
import { EAD_PILOT_WEB_ORIGIN, EAD_PILOT_WEB_URL, type EadPilotSetupState } from '@/lib/eadPilotIntegration';
import type { WritingProduct } from '@/lib/replayWriting';

async function openEadPilotAccount(req: NextRequest) {
  const origin = process.env.EAD_PILOT_API_URL?.trim() || EAD_PILOT_WEB_ORIGIN;
  const base = new URL(origin);
  if (base.protocol !== 'https:') throw new Error('The EAD Pilot API must use HTTPS');

  const member = await getSessionTeamMember(req);
  if (!member) return null;
  const sso = req.cookies.get('kloud_sso_token')?.value;
  let kloudToken: string | undefined;
  if (sso && member.kloudUserId) {
    let cookieToken = sso;
    try { cookieToken = decodeURIComponent(sso); } catch { /* Use the raw cookie value. */ }
    if (await fetchKloudUserId(cookieToken) === member.kloudUserId) kloudToken = cookieToken;
  }

  if (!kloudToken) {
    // LiveDoc uses this same server-side exchange when the browser is on a different origin.
    const membership = await ensureKloudMembership(member);
    if (membership && member.kloudUserId === membership.kloudUserId) kloudToken = membership.token;
  }
  if (!kloudToken) return null;

  const signal = AbortSignal.timeout(12_000);
  const signIn = await fetch(new URL('/api/auth/kloud', base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-EAD-Client': 'eadpilot' },
    body: JSON.stringify({ kloudToken }), cache: 'no-store', redirect: 'error', signal,
  });
  if (signIn.status === 401 || signIn.status === 403) return null;
  if (!signIn.ok) throw new Error('EAD Pilot sign-in unavailable');
  const auth = await signIn.json();
  if (auth.success !== true || typeof auth.token !== 'string') return null;

  return {
    get(path: string) {
      return fetch(new URL(path, base), {
        headers: { Authorization: `Bearer ${auth.token}`, 'X-EAD-Client': 'eadpilot' },
        cache: 'no-store', redirect: 'error', signal,
      });
    },
  };
}

async function readProducts(catalog: Response): Promise<WritingProduct[]> {
  if (!catalog.ok) throw new Error('EAD Pilot product catalog unavailable');
  const products = await catalog.json();
  if (!Array.isArray(products)) throw new Error('Invalid EAD Pilot product catalog');
  return products.flatMap(product => {
    if (!Number.isSafeInteger(product?.productId) || product.productId <= 0 ||
        typeof product.name !== 'string' || !product.name.trim() || product.status === 0) return [];
    return [{
      id: product.productId,
      name: product.name.trim().slice(0, 140),
      coding: Number(product.sourceCodeSchemaId) > 0 || product.sharedAiCodingEnabled === true,
      testing: Boolean((typeof product.aiAutoTestWebUrl === 'string' && product.aiAutoTestWebUrl.trim()) ||
        (typeof product.appUrl === 'string' && product.appUrl.trim()) || product.localhostAppTestingEnabled === true),
    }];
  });
}

export async function loadEadPilotProducts(req: NextRequest): Promise<WritingProduct[] | null> {
  const account = await openEadPilotAccount(req);
  return account ? readProducts(await account.get('/api/products')) : null;
}

export async function loadEadPilotSetup(req: NextRequest): Promise<EadPilotSetupState> {
  const configuredWorkspace = process.env.EAD_PILOT_WORKSPACE_URL?.trim();
  let webUrl = EAD_PILOT_WEB_URL;
  if (configuredWorkspace) {
    try {
      const url = new URL(configuredWorkspace);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) webUrl = url.href;
    } catch {
      // Keep the default web workspace if the deployment override is malformed.
    }
  }
  try {
    const account = await openEadPilotAccount(req);
    if (!account) return { status: 'signIn', webUrl };
    const [assignment, catalog] = await Promise.all([
      account.get('/api/account-settings/llm-plans/assignment'),
      account.get('/api/products'),
    ]);
    if (!assignment.ok) throw new Error('EAD Plan unavailable');
    const { effectivePlan } = await assignment.json();
    const plan = Number.isSafeInteger(effectivePlan?.planId) && typeof effectivePlan?.name === 'string' && effectivePlan.name.trim()
      ? { id: effectivePlan.planId, name: effectivePlan.name.trim().slice(0, 120) } : null;
    const products = await readProducts(catalog);
    return { status: 'connected', webUrl, plan, productCount: products.filter(product => product.coding || product.testing).length };
  } catch {
    return { status: 'unavailable', webUrl };
  }
}
