import type { NextRequest } from 'next/server';
import { getSessionTeamMember } from '@/lib/getSessionTeamMember';
import { ensureKloudMembership } from '@/lib/kloudSubsystem.server';
import { fetchKloudUserId } from '@/lib/kloudAuth';
import { EAD_PILOT_WEB_ORIGIN, EAD_PILOT_WEB_URL, type EadPilotMapNode, type EadPilotSetupState } from '@/lib/eadPilotIntegration';
import type { WritingProduct } from '@/lib/replayWriting';

/** The signed-in person's Kloud user token: their SSO cookie when it is theirs, else one from SiMeet's Kloud subsystem. */
export async function sessionKloudToken(req: NextRequest): Promise<string | null> {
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
  return kloudToken ?? null;
}

export async function openEadPilotAccount(req: NextRequest) {
  const origin = process.env.EAD_PILOT_API_URL?.trim() || EAD_PILOT_WEB_ORIGIN;
  const base = new URL(origin);
  if (base.protocol !== 'https:') throw new Error('The Kloud Pilot API must use HTTPS');

  const kloudToken = await sessionKloudToken(req);
  if (!kloudToken) return null;

  const signal = AbortSignal.timeout(12_000);
  const signIn = await fetch(new URL('/api/auth/kloud', base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-EAD-Client': 'eadpilot' },
    body: JSON.stringify({ kloudToken }), cache: 'no-store', redirect: 'error', signal,
  });
  if (signIn.status === 401 || signIn.status === 403) return null;
  if (!signIn.ok) throw new Error('Kloud Pilot sign-in unavailable');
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

export async function readProducts(catalog: Response): Promise<WritingProduct[]> {
  if (!catalog.ok) throw new Error('Kloud Pilot product catalog unavailable');
  const products = await catalog.json();
  if (!Array.isArray(products)) throw new Error('Invalid Kloud Pilot product catalog');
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

/** Where EAD Pilot says this product's specs are filed in P1, or null when the product has no P1 project. */
export type EadPilotP1Link = { server?: string; projectId: number; spaceId?: number };

export function readP1Link(product: unknown): EadPilotP1Link | null {
  if (!product || typeof product !== 'object') return null;
  const { p1ServerUrl, p1ProjectId, p1SpaceId } = product as Record<string, unknown>;
  if (!Number.isSafeInteger(p1ProjectId) || (p1ProjectId as number) <= 0) return null;
  let server: string | undefined;
  if (typeof p1ServerUrl === 'string' && p1ServerUrl.trim()) {
    try {
      const url = new URL(p1ServerUrl.trim());
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      server = url.origin;
    } catch {
      return null;
    }
  }
  return {
    server, projectId: p1ProjectId as number,
    spaceId: Number.isSafeInteger(p1SpaceId) && (p1SpaceId as number) > 0 ? p1SpaceId as number : undefined,
  };
}

export async function loadEadPilotProductP1Link(req: NextRequest, productId: number): Promise<EadPilotP1Link | null> {
  const account = await openEadPilotAccount(req);
  if (!account) return null;
  const response = await account.get(`/api/products/${encodeURIComponent(productId)}`);
  if (!response.ok) throw new Error('Kloud Pilot product unavailable');
  return readP1Link(await response.json());
}

export async function loadEadPilotSetup(req: NextRequest, includeProducts = false): Promise<EadPilotSetupState> {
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
    const eligible = products.filter(product => product.coding || product.testing);
    return { status: 'connected', webUrl, plan, productCount: eligible.length, ...(includeProducts ? { products: eligible } : {}) };
  } catch {
    return { status: 'unavailable', webUrl };
  }
}

export async function loadEadPilotProductMap(req: NextRequest, productId: number) {
  const account = await openEadPilotAccount(req);
  if (!account) return { status: 403 as const };
  const products = await readProducts(await account.get('/api/products'));
  if (!products.some(product => product.id === productId && (product.coding || product.testing))) {
    return { status: 403 as const };
  }
  const response = await account.get(`/api/pfm-maps/product/${productId}/active`);
  if (response.status === 404) return { status: 200 as const, root: null };
  if (!response.ok) throw new Error('Kloud Pilot product map unavailable');
  const { rootNode } = await response.json();
  let remaining = 1500;
  function readNode(value: unknown, depth = 0): EadPilotMapNode | null {
    if (!value || typeof value !== 'object' || depth > 40 || remaining <= 0) return null;
    const node = value as Record<string, unknown>;
    if (typeof node.nodeId !== 'number' || !Number.isSafeInteger(node.nodeId) ||
      typeof node.nodeName !== 'string' || node.isActive === false) return null;
    remaining--;
    return {
      id: node.nodeId, name: node.nodeName.slice(0, 200),
      description: typeof node.description === 'string' ? node.description.slice(0, 4000) : '',
      children: Array.isArray(node.children) ? node.children.flatMap(child => {
        const parsed = readNode(child, depth + 1);
        return parsed ? [parsed] : [];
      }) : [],
    };
  }
  return { status: 200 as const, root: readNode(rootNode) };
}
