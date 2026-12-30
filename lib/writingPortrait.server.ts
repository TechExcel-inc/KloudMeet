import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { storeClient } from './objectStore';

const refPattern = /^\d{13}-[a-f0-9-]{36}$/;

/** The stored key of a member's portrait, or null when they have no portrait with that reference. */
async function portraitKey(memberId: number, ref: unknown) {
  if (typeof ref !== 'string' || !refPattern.test(ref)) return null;
  const Prefix = `portraits/${memberId}/${ref}_`;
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
export async function ownsWritingPortrait(memberId: number, ref: unknown) {
  return !!(await portraitKey(memberId, ref));
}

/** A short-lived address for the portrait a write plays with, for people allowed to watch it.
 * Writes made before the owner was stored try the meeting's host, who usually chose it. */
export async function writingPortraitUrl(ref: unknown, owners: readonly (number | null | undefined)[]) {
  for (const owner of new Set(owners)) {
    if (!owner) continue;
    const Key = await portraitKey(owner, ref);
    if (Key) {
      return getSignedUrl(storeClient(), new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key }), { expiresIn: 3600 });
    }
  }
  return null;
}
