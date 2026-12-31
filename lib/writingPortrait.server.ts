import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
import { storeClient } from './objectStore';
import { teamsFor } from './meetingTeam.server';
import { prisma } from './db';
import { readWritingAvatars, type WritingAvatar } from './avatarMoments';

export async function portraitCompanies(memberId: number, meetingId?: number) {
  const rows = await prisma.kloudMeetAccount.findMany({
    where: {
      ...teamsFor(memberId),
      ...(meetingId === undefined ? {} : { meetings: { some: { id: meetingId } } }),
    },
    select: { id: true, accountName: true },
    orderBy: { id: 'asc' },
  });
  return rows.map(row => ({ id: row.id, name: row.accountName }));
}

export function portraitPrefix(accountId: number) {
  return 'portraits/company/' + accountId + '/';
}

const companyRef = /^c([1-9]\d*)-\d{13}-[a-f0-9-]{36}$/;
const refPattern = /^\d{13}-[a-f0-9-]{36}$/;

/** The company an avatar belongs to, read from its reference. */
export function portraitCompany(ref: string) {
  const match = companyRef.exec(ref);
  return match ? Number(match[1]) : null;
}

export async function portraitKey(prefix: string, ref: string) {
  const Prefix = prefix + ref + '_';
  const result = await storeClient().send(
    new ListObjectsV2Command({
      Bucket: process.env.S3_BUCKET,
      Prefix,
      MaxKeys: 1,
    }),
  );
  return result.Contents?.find((row) => row.Key?.startsWith(Prefix) && row.Key.endsWith('.jpg'))?.Key ?? null;
}

// Only the random reference belongs in the shared write. Names and signed URLs stay private.
export async function canUseWritingPortrait(memberId: number, meetingId: number, ref: unknown) {
  if (typeof ref !== 'string') return false;
  const match = companyRef.exec(ref);
  if (!match) return false;
  const accountId = Number(match[1]);
  const companies = await portraitCompanies(memberId, meetingId);
  if (!companies.some(company => company.id === accountId)) return false;
  return !!(await portraitKey(portraitPrefix(accountId), ref));
}

/**
 * The people a request wants avatars for. Undefined when it does not say, so what is saved stays;
 * null when one of them may not be used.
 */
export async function requestedAvatars(memberId: number, meetingId: number, value: unknown): Promise<WritingAvatar[] | undefined | null> {
  if (value === undefined) return undefined;
  const avatars = readWritingAvatars(value);
  if (!avatars) return null;
  const allowed = await Promise.all([...new Set(avatars.map(item => item.ref))].map(ref => canUseWritingPortrait(memberId, meetingId, ref)));
  return allowed.every(Boolean) ? avatars : null;
}

/** A short-lived address for the portrait a write plays with, for people allowed to watch it.
 * Writes made before the owner was stored try the meeting's host, who usually chose it. */
async function writingPortraitKey(ref: unknown, owners: readonly (number | null | undefined)[]) {
  if (typeof ref !== 'string') return null;
  const company = companyRef.exec(ref);
  if (!company && !refPattern.test(ref)) return null;
  // Only existing writes may still play a legacy personal portrait.
  const prefixes = company ? [portraitPrefix(Number(company[1]))]
    : owners.filter(Boolean).map(id => 'portraits/' + id + '/');
  for (const prefix of new Set(prefixes)) {
    const Key = await portraitKey(prefix, ref);
    if (Key) return Key;
  }
  return null;
}

// Preserve existing video keys for unedited photos. Crops overwrite the same S3 key.
export async function portraitVideoRef(ref: string) {
  if (!companyRef.test(ref)) return ref;
  const Key = await writingPortraitKey(ref, []);
  if (!Key) throw Error('Portrait unavailable');
  const { Metadata } = await storeClient().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key }));
  return Metadata?.crop ? ref + ':' + Metadata.crop : ref;
}

export async function writingPortraitUrl(ref: unknown, owners: readonly (number | null | undefined)[]) {
  const Key = await writingPortraitKey(ref, owners);
  return Key ? getSignedUrl(storeClient(), new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key }), { expiresIn: 3600 }) : null;
}

/** The side the face check (board 28C) looks at: enough for the detector, a fraction of the photo. */
const FACE_SIDE = 512;

/** A small copy of a stored portrait for the browser's face check, with the photo's own size. */
export async function portraitFaceImage(Key: string) {
  const object = await storeClient().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key }));
  const bytes = Buffer.from(await object.Body!.transformToByteArray());
  const image = sharp(bytes);
  const { width = 0, height = 0 } = await image.metadata();
  const body = await image.resize(FACE_SIDE, FACE_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { body, width, height };
}

/** The face check copy of the portrait a write plays with, or null. */
export async function writingPortraitFaceImage(ref: unknown, owners: readonly (number | null | undefined)[]) {
  const Key = await writingPortraitKey(ref, owners);
  return Key ? portraitFaceImage(Key) : null;
}
