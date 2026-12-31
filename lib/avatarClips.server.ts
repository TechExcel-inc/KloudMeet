import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { lipSyncConfigured, lipSyncModel, renderTalkingWrite, talkingStatus, type TalkingWrite } from '@/lib/lipSync.server';
import { storeClient } from '@/lib/objectStore';
import type { AvatarClip, AvatarClipKind, AvatarClips } from '@/lib/portraits';
import { avatarKeys, avatarPhoto, readDetails, stored, writeDetails, type AvatarDetails, type AvatarLine } from '@/lib/portraitStore.server';
import { isWritingVoice } from '@/lib/replayWriting';
import { synthesize } from '@/lib/smartPlayNarration.server';

/*
 * Short talking clips of one avatar (board 36a): a sample line, and any line someone types. They use
 * the same paid service, queue and job receipts as AI Play's talking opening, and the same ten-second
 * cap. A clip shows the whole photo, so one clip plays in all three framings and is billed once.
 */
const Bucket = process.env.S3_BUCKET;

/** New paid clips a company can make in a day (UTC). */
export const dailyClips = Math.max(0, Math.floor(Number(process.env.AVATAR_CLIPS_PER_DAY ?? 20)) || 0);

const clipPrefix = (accountId: number, ref: string) => `portraits/clips/${accountId}/${ref}/`;
const dayPrefix = (accountId: number) => `portraits/clips/${accountId}/made/${new Date().toISOString().slice(0, 10)}/`;

type Photo = NonNullable<Awaited<ReturnType<typeof avatarPhoto>>>;

function talking(accountId: number, ref: string, photo: Photo, line: AvatarLine): { id: string; write: TalkingWrite; Key: string } {
  if (!Bucket) throw new Error('Storage is not configured');
  const hash = createHash('sha256').update(JSON.stringify([lipSyncModel(), photo.version, line.voice, line.text])).digest('hex');
  const lip = { Bucket, Key: clipPrefix(accountId, ref) + hash + '.mp4' };
  const sign = (Key: string) => getSignedUrl(storeClient(), new GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 });
  return {
    id: 'avatar/' + lip.Key,
    Key: lip.Key,
    write: {
      enabled: true,
      imageUrl: () => sign(photo.Key),
      sections: [{ index: 0, lip, audioUrl: async () => {
        if (!isWritingVoice(line.voice)) throw new Error('Unknown voice');
        const voice = lip.Key.replace(/\.mp4$/, '-voice.wav');
        const Body = await synthesize(line.text, 'the language the text is written in', line.voice);
        await storeClient().send(new PutObjectCommand({ Bucket, Key: voice, Body, ContentType: 'audio/wav' }));
        return sign(voice);
      } }],
    },
  };
}

async function clipOf(accountId: number, ref: string, photo: Photo, line: AvatarLine | undefined): Promise<AvatarClip> {
  if (!line) return { state: 'none' };
  const { id, write } = talking(accountId, ref, photo, line);
  const status = await talkingStatus(id, write, true);
  // A restart cut a paid job short: collect it. This never submits a new one.
  if (status.interrupted) void renderTalkingWrite(id, write, false, true);
  const url = status.faces[0];
  const state = url ? 'ready' : status.running || status.interrupted ? 'running' : 'failed';
  return { ...line, state, ...(url ? { url } : {}) };
}

export async function avatarClips(accountId: number, id: string, known?: AvatarDetails): Promise<AvatarClips | null> {
  const keys = avatarKeys(accountId, id);
  const details = known ?? await readDetails(keys.details);
  const available = lipSyncConfigured();
  if (!available) return { available, sample: { state: 'none' }, test: { state: 'none' } };
  const photo = await avatarPhoto(accountId, id, details);
  if (!photo) return null;
  const [sample, test] = await Promise.all([details.sample, details.test].map(line => clipOf(accountId, keys.ref, photo, line)));
  return { available, sample, test };
}

/** Starts a clip someone asked for. Only a clip that does not exist yet counts towards the day. */
export async function makeAvatarClip(accountId: number, id: string, kind: AvatarClipKind, line: AvatarLine): Promise<AvatarClips | 'missing' | 'limit' | 'unavailable'> {
  if (!lipSyncConfigured()) return 'unavailable';
  const keys = avatarKeys(accountId, id);
  const details = await readDetails(keys.details);
  const photo = await avatarPhoto(accountId, id, details);
  if (!photo) return 'missing';
  const clip = talking(accountId, keys.ref, photo, line);
  const running = (await talkingStatus(clip.id, clip.write)).running;
  if (!running && !await stored(clip.Key)) {
    const today = await storeClient().send(new ListObjectsV2Command({ Bucket, Prefix: dayPrefix(accountId) }));
    if ((today.Contents?.length ?? 0) >= dailyClips) return 'limit';
    await storeClient().send(new PutObjectCommand({ Bucket, Key: dayPrefix(accountId) + randomUUID(), Body: '' }));
    void renderTalkingWrite(clip.id, clip.write, true);
  }
  const next = { ...details, [kind]: line };
  await writeDetails(keys.details, next);
  return avatarClips(accountId, id, next).then(clips => clips ?? 'missing');
}

/** Deleting an avatar takes its clips along. */
export async function deleteAvatarClips(accountId: number, ref: string) {
  const { Contents } = await storeClient().send(new ListObjectsV2Command({ Bucket, Prefix: clipPrefix(accountId, ref) }));
  for (const { Key } of Contents ?? [])
    if (Key?.startsWith(clipPrefix(accountId, ref))) await storeClient().send(new DeleteObjectCommand({ Bucket, Key }));
}
