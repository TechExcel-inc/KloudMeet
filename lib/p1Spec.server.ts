/**
 * Files an AI Write Coding or Test Spec in ProjectOne (P1) as a Spec, with the write's PDF attached.
 *
 * Runs once, when such a write is first ready, as the person who asked for it: SiMeet trades their
 * Kloud token for a P1 token (P1's token4Peertime), so the Spec is theirs and P1 checks their access.
 * The P1 project comes from the write's EAD Pilot product. The outcome is kept on the write, so it is
 * filed once and the AI Write panel can say where it went.
 */
import { Prisma, type Recording } from '@prisma/client';
import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { loadEadPilotProductP1Link, sessionKloudToken } from '@/lib/eadPilotProducts.server';
import { chooseSpecFolder, unloadedFolders, type P1FolderNode, type SpecFolder } from '@/lib/p1SpecFolder';
import { recordingReplayPath } from '@/lib/recordingReplayPath';
import { ensureShareKey } from '@/lib/recordingShare';
import type { ReplayWriting, P1SpecState } from '@/lib/replayWriting';
import { renderReplayWritingPdf } from '@/lib/renderReplayWritingPdf.server';
import { writingState } from '@/lib/replayWriting.server';
import { loadWritingDocument } from '@/lib/writingDocument.server';

/** Kloud Corporation's P1, used when the product names no P1 server. */
const DEFAULT_P1_SERVER = 'https://jiaxing.devsuite.cn';
/** Folder levels opened while looking for the roadmap folder, and P1 calls spent opening them. */
const FOLDER_DEPTH = 4;
const FOLDER_LOADS = 40;

class P1Error extends Error {}

function p1Server(configured?: string) {
  const url = new URL(configured || process.env.P1_API_URL?.trim() || DEFAULT_P1_SERVER);
  if (url.protocol !== 'https:' || url.username || url.password) throw new P1Error('The P1 server must use HTTPS');
  return url.origin;
}

function p1Client(base: string, token: string) {
  async function send(path: string, init: RequestInit & { json?: unknown } = {}) {
    const url = new URL(path, base);
    url.searchParams.set('languageid', '1');
    const { json, ...rest } = init;
    const response = await fetch(url, {
      ...rest,
      method: rest.method ?? (json === undefined && !rest.body ? 'GET' : 'POST'),
      headers: {
        Accept: 'application/json',
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        Authorization: `Bearer ${token}`, UserToken: token,
      },
      body: json === undefined ? rest.body : JSON.stringify(json),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    const text = (await response.text()).replace(/^﻿/, '');
    let data: unknown = text;
    try { data = text ? JSON.parse(text) : undefined; } catch { /* P1 answers some calls with plain text. */ }
    // P1 refuses with 203 and the reason as the body.
    if (!response.ok || response.status === 203) {
      throw new P1Error(typeof data === 'string' && data ? data.slice(0, 300) : `P1 request failed (HTTP ${response.status})`);
    }
    return data;
  }
  return { send };
}

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const unwrap = (data: unknown) => record(data) && record(data.Data) ? data.Data : data;
const positive = (value: unknown) => {
  const number = Number(typeof value === 'string' ? value.replace(/"/g, '') : value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
};

async function signIn(base: string, kloudToken: string) {
  const url = new URL('/DevTrackApi/token4Peertime', base);
  url.searchParams.set('peertimeUserToken', kloudToken);
  url.searchParams.set('languageid', '1');
  const response = await fetch(url, {
    headers: { Accept: 'application/json', TimeZoneOffset: String(new Date().getTimezoneOffset()) },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  const data = response.ok ? await response.json().catch(() => null) : null;
  if (response.status === 203 || !record(data) || typeof data.access_token !== 'string' || !data.access_token) {
    throw new P1Error('P1 did not accept this Kloud account');
  }
  const name = [data.firstName, data.lastName].filter(part => typeof part === 'string' && part.trim()).join(' ');
  return { token: data.access_token, userId: positive(data.userId), name };
}

/** The requirement project and its root folder for a P1 project, as P1's web app asks when you open it. */
async function requirementSpace(p1: ReturnType<typeof p1Client>, projectId: number, spaceId: number) {
  const data = unwrap(await p1.send('/DevTrackApi/api/projectone/initProject', { json: {
    ProjectId: projectId, SpaceId: spaceId, SystemSettingIds: [], ProjectSettingIds: [], UserSettingIds: [], KWFieldIds: [],
  } }));
  const requirement = record(data) && record(data.P1ProjectDataValue) ? data.P1ProjectDataValue.Requirement : undefined;
  const primary = record(requirement) && requirement.Enabled !== false ? requirement.PrimarySpace : undefined;
  const project = record(primary) ? positive(primary.projectId) : 0;
  if (!project) throw new P1Error('This P1 project has no requirement space');
  return { project, root: positive((primary as Record<string, unknown>).spaceId) || 1 };
}

const folderNodes = (data: unknown): P1FolderNode[] => {
  const nodes = record(data) ? data.FolderNodes : undefined;
  return Array.isArray(nodes) ? nodes.filter((node): node is P1FolderNode => record(node) && positive(node.FolderID) > 0) : [];
};

function findFolder(nodes: readonly P1FolderNode[], id: number): P1FolderNode | undefined {
  for (const node of nodes) {
    if (node.FolderID === id) return node;
    const found = findFolder(node.FolderNodes ?? [], id);
    if (found) return found;
  }
}

/** The project's open folders, loading the levels P1 leaves out of its tree, a few levels deep. */
async function folderTree(p1: ReturnType<typeof p1Client>, project: number, root: number) {
  const tree = new URL('/DevSpecAPI/ReqFolderTree', 'https://p1.invalid');
  tree.searchParams.set('ProjectID', String(project));
  tree.searchParams.set('ShowCloseFolder', '0');
  tree.searchParams.set('SettingID', '50013');
  tree.searchParams.set('SpaceIds', String(root));
  const all = folderNodes(await p1.send(tree.pathname + tree.search));
  const top = findFolder(all, root);
  const nodes = top ? [top] : all;
  let loads = 0;
  for (let depth = 0; depth < FOLDER_DEPTH; depth++) {
    const pending = unloadedFolders(nodes).slice(0, FOLDER_LOADS - loads);
    if (!pending.length) break;
    loads += pending.length;
    await Promise.all(pending.map(async node => {
      node.FolderNodes = folderNodes(await p1.send('/DevSpecAPI/ReqFolderChild', {
        json: { ProjectID: project, FolderID: node.FolderID, ShowAll: 0, KeyWord: '' },
      }));
    }));
  }
  return nodes;
}

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

async function createSpec(
  p1: ReturnType<typeof p1Client>, project: number, folder: SpecFolder,
  user: { userId: number; name: string }, title: string, description: string, link: string,
) {
  const text = [description, `AI Write: ${link}`].filter(Boolean).join('\n\n');
  const html = [description && `<p>${escapeHtml(description)}</p>`,
    `<p>AI Write: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`].filter(Boolean).join('');
  const data = await p1.send('/DevSpecAPI/ReqItem', { json: {
    ProjectID: project, FolderID: folder.id,
    IsTemplate: 0, TemplateName: '', TemplateID: 0,
    SpecType: -1, ParentFeatureID: 0, ParentSpecID: 0, RefIDs: [],
    ...(folder.month ? { RoadmapMonth: folder.month } : {}),
    ...(user.userId ? {
      'Created by': user.name, 'Created byID': user.userId, 'Assigned by': user.name, 'Assigned byID': user.userId,
      'Spec OwnerID': user.userId,
    } : {}),
    Title: title, 1101: title, StatusID: 0,
    Description: base64(text), DescriptionHTML: base64(html), Points: 0,
  } });
  const id = positive(data);
  if (!id) throw new P1Error('P1 did not return the new Spec');
  return id;
}

async function attachPdf(p1: ReturnType<typeof p1Client>, project: number, itemId: number, name: string, bytes: Uint8Array) {
  const path = new URL('/DevSpecAPI/ReqAttachment', 'https://p1.invalid');
  for (const [key, value] of Object.entries({
    ProjectID: project, NoteID: 1, FileName: '', ItemID: itemId, ViewType: 402, documentType: 14,
  })) path.searchParams.set(key, String(value));
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(bytes)], { type: 'application/pdf' }), name);
  await p1.send(path.pathname + path.search, { method: 'POST', body: form });
}

/** Keeps the outcome on the write, unless the write changed meanwhile. */
async function remember(recordingId: number, id: string, p1Spec: P1SpecState) {
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id } } });
  if (!row || !record(row.content)) return;
  await prisma.recordingWriting.updateMany({
    where: { recordingId, id, status: 'READY', content: { equals: row.content as Prisma.InputJsonObject } },
    data: { content: { ...row.content, p1Spec } as Prisma.InputJsonObject },
  });
}

export function pdfName(write: Pick<ReplayWriting, 'name' | 'presentation'>) {
  const title = write.name || write.presentation?.title || 'AI Write';
  return (title.replace(/[\x00-\x1f\\/]/g, '').slice(0, 176).trim() || 'AI Write') + '.pdf';
}

/**
 * Files a ready Coding or Test Spec write in P1. Does nothing for other writes, or one already filed.
 * Never throws: what went wrong is kept on the write.
 */
export async function fileP1Spec(req: NextRequest, recording: Recording, writingId: string, appOrigin: string) {
  const row = await prisma.recordingWriting.findUnique({ where: { recordingId_id: { recordingId: recording.id, id: writingId } } });
  const write = row ? writingState(row) : null;
  if (!write?.presentation || !write.product || (write.type !== 'coding' && write.type !== 'testing') || write.p1Spec) return;
  try {
    const link = await loadEadPilotProductP1Link(req, write.product.id);
    if (!link) {
      await remember(recording.id, writingId, { status: 'notLinked' });
      return;
    }
    const kloudToken = await sessionKloudToken(req);
    if (!kloudToken) throw new P1Error('Sign in to Kloud to file the P1 Spec');
    const base = p1Server(link.server);
    const user = await signIn(base, kloudToken);
    const p1 = p1Client(base, user.token);
    const space = await requirementSpace(p1, link.projectId, link.spaceId ?? link.projectId);
    const folder = chooseSpecFolder(await folderTree(p1, space.project, space.root), new Date());
    if (!folder) {
      await remember(recording.id, writingId, { status: 'noFolder' });
      return;
    }
    const replay = new URL(recordingReplayPath(await ensureShareKey(recording), writingId, 'md'), appOrigin).href;
    const presentation = write.presentation;
    const title = (write.name || presentation.title).slice(0, 250);
    const itemId = await createSpec(p1, space.project, folder, user, title, write.description, replay);
    const filed: P1SpecState = { status: 'filed', itemId, projectId: space.project, folderId: folder.id, folderName: folder.name };
    try {
      const bytes = new Uint8Array(await renderReplayWritingPdf(await loadWritingDocument(recording, { ...write, presentation })));
      await attachPdf(p1, space.project, itemId, pdfName(write), bytes);
      await remember(recording.id, writingId, filed);
    } catch (error) {
      // The Spec is there; only the PDF is missing.
      console.error('[p1-spec] PDF attachment failed', recording.id, writingId, error);
      await remember(recording.id, writingId, { ...filed, pdfMissing: true });
    }
  } catch (error) {
    console.error('[p1-spec] filing failed', recording.id, writingId, error);
    await remember(recording.id, writingId, { status: 'failed', reason: error instanceof P1Error ? error.message : undefined });
  }
}
