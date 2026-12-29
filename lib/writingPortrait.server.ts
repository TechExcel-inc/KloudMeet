import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { storeClient } from './objectStore';

// Only the random reference belongs in the shared write. Names and signed URLs stay private.
export async function ownsWritingPortrait(memberId: number, ref: unknown) {
  if (typeof ref !== 'string' || !/^\d{13}-[a-f0-9-]{36}$/.test(ref)) return false;
  const Prefix = `portraits/${memberId}/${ref}_`;
  const result = await storeClient().send(
    new ListObjectsV2Command({
      Bucket: process.env.S3_BUCKET,
      Prefix,
      MaxKeys: 1,
    }),
  );
  return !!result.Contents?.some((row) => row.Key?.startsWith(Prefix) && row.Key.endsWith('.jpg'));
}
