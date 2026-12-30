import { randomUUID } from 'crypto';
import { Prisma, type RecordingWriting } from '@prisma/client';
import { prisma } from '@/lib/db';
import { readPresentation } from '@/lib/meetingPresentation';
import type { WritingVersion, WritingVersionReason } from '@/lib/replayWriting';

/*
 * Board 34 (G2, G3): when a write is regenerated, or fixed in place, the version it replaces is kept so
 * it can be restored. A kept version is a hidden row of the same table (status SUPERSEDED, like the older
 * "before repair" backups), holding the replaced row under `snapshot`. Nothing that reads writes sees its
 * fields, and each write keeps only its latest version.
 */

type Client = Prisma.TransactionClient | typeof prisma;

interface Snapshot {
  name: string | null;
  description: string | null;
  voice: string;
  minutes: number;
  content: Prisma.JsonValue;
}

interface VersionContent {
  versionOf: string;
  versionReason: WritingVersionReason;
  versionAt: string;
  snapshot: Snapshot;
}

const REASONS: readonly WritingVersionReason[] = ['regenerate', 'improve', 'restore'];

function versionContent(content: Prisma.JsonValue): VersionContent | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
  const { versionOf, versionReason, versionAt, snapshot } = content as Record<string, unknown>;
  if (typeof versionOf !== 'string' || typeof versionAt !== 'string' || !REASONS.includes(versionReason as WritingVersionReason)) return null;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  const s = snapshot as Record<string, unknown>;
  if (typeof s.voice !== 'string' || typeof s.minutes !== 'number') return null;
  return {
    versionOf, versionReason: versionReason as WritingVersionReason, versionAt,
    snapshot: { name: typeof s.name === 'string' ? s.name : null, description: typeof s.description === 'string' ? s.description : null,
      voice: s.voice, minutes: s.minutes, content: (s.content ?? null) as Prisma.JsonValue },
  };
}

/** Whether a row is a kept version rather than a write. */
export function isWritingVersionRow(row: Pick<RecordingWriting, 'status' | 'content'>) {
  return row.status === 'SUPERSEDED' && versionContent(row.content) !== null;
}

/** Keeps a copy of a write as it is now. Returns the new version's id. */
export async function keepWritingVersion(client: Client, row: RecordingWriting, reason: WritingVersionReason, at = new Date()) {
  const id = randomUUID();
  const content: VersionContent = {
    versionOf: row.id, versionReason: reason, versionAt: at.toISOString(),
    snapshot: { name: row.name, description: row.description, voice: row.voice, minutes: row.minutes, content: row.content },
  };
  await client.recordingWriting.create({
    data: { recordingId: row.recordingId, id, name: row.name, description: row.description, voice: row.voice,
      minutes: row.minutes, status: 'SUPERSEDED', startedAt: row.startedAt, content: content as unknown as Prisma.InputJsonValue },
  });
  return id;
}

async function versionRows(client: Client, recordingId: number, writeId: string) {
  const rows = await client.recordingWriting.findMany({ where: { recordingId, status: 'SUPERSEDED' } });
  return rows.flatMap(row => {
    const version = versionContent(row.content);
    return version?.versionOf === writeId ? [{ row, version }] : [];
  }).sort((a, b) => b.version.versionAt.localeCompare(a.version.versionAt));
}

/** Drops a write's kept versions other than `keep`, so each write keeps one. */
export async function pruneWritingVersions(client: Client, recordingId: number, writeId: string, keep?: string) {
  const old = (await versionRows(client, recordingId, writeId)).filter(({ row }) => row.id !== keep);
  if (old.length) await client.recordingWriting.deleteMany({ where: { recordingId, id: { in: old.map(({ row }) => row.id) } } });
}

/** Drops one kept version, e.g. the copy made for a rewrite that then failed. */
export async function dropWritingVersion(client: Client, recordingId: number, versionId: string) {
  await client.recordingWriting.deleteMany({ where: { recordingId, id: versionId, status: 'SUPERSEDED' } });
}

/** Drops every version kept for a write that is being deleted. */
export async function dropAllWritingVersions(client: Client, recordingId: number, writeId: string) {
  await pruneWritingVersions(client, recordingId, writeId);
}

/**
 * Puts a write's kept version back. The version it replaces is kept in its place, so restoring can
 * be undone the same way. Returns the restored row, or null when there is nothing to restore or the
 * write is being written.
 */
export async function restoreWritingVersion(recordingId: number, writeId: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM Recording WHERE id = ${recordingId} FOR UPDATE`;
    const row = await tx.recordingWriting.findUnique({ where: { recordingId_id: { recordingId, id: writeId } } });
    if (!row || (row.status !== 'READY' && row.status !== 'FAILED')) return null;
    const [latest] = await versionRows(tx, recordingId, writeId);
    if (!latest || !readPresentation(latest.version.snapshot.content)) return null;
    await tx.recordingWriting.delete({ where: { recordingId_id: { recordingId, id: latest.row.id } } });
    if (row.status === 'READY' && readPresentation(row.content)) await keepWritingVersion(tx, row, 'restore');
    const { snapshot } = latest.version;
    return tx.recordingWriting.update({
      where: { recordingId_id: { recordingId, id: writeId } },
      data: { name: snapshot.name, description: snapshot.description, voice: snapshot.voice, minutes: snapshot.minutes,
        status: 'READY', content: snapshot.content as Prisma.InputJsonValue },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/**
 * The latest kept version of each write among `rows`. Its document is included only for writes in
 * `withDocument` (being rewritten, or failed), where the page shows the previous version.
 */
export function latestWritingVersions(rows: RecordingWriting[], withDocument: ReadonlySet<string>) {
  const latest = new Map<string, WritingVersion>();
  for (const row of rows) {
    if (row.status !== 'SUPERSEDED') continue;
    const version = versionContent(row.content);
    if (!version) continue;
    const known = latest.get(version.versionOf);
    if (known && known.at >= version.versionAt) continue;
    const presentation = withDocument.has(version.versionOf) ? readPresentation(version.snapshot.content) : null;
    latest.set(version.versionOf, { id: row.id, at: version.versionAt, reason: version.versionReason,
      ...(presentation ? { presentation } : {}) });
  }
  return latest;
}
