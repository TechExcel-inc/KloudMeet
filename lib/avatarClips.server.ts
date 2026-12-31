import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { lipSyncConfigured, lipSyncModel, renderTalkingWrite, talkingStatus, type TalkingWrite } from '@/lib/lipSync.server';
import { storeClient } from '@/lib/objectStore';
import { trimWav } from '@/lib/lipSync';
import { avatarSampleSeconds, portraitUses, sameFrame, sampleLimit, sampleNameLimit, type AvatarClip, type AvatarClipKind, type AvatarClips, type PortraitUse } from '@/lib/portraits';
import { avatarKeys, avatarPhoto, clipPrefix, readDetails, readVoiceCatalog, stored, writeDetails, type AvatarDetails, type AvatarLine } from '@/lib/portraitStore.server';
import { isWritingVoice } from '@/lib/replayWriting';
import { meetingLanguage } from '@/lib/meetingPresentation';
import { synthesize } from '@/lib/smartPlayNarration.server';

/*
 * Short talking clips of one avatar (board 36a): a sample line, and any line someone types. They use
 * the same paid service, queue and job receipts as AI Play's talking opening, with a separate
 * duration limit. A clip shows the whole photo, so one clip plays in all three framings and is billed once.
 */
const Bucket = process.env.S3_BUCKET;

/** New paid clips a company can make in a day (UTC). */
export const dailyClips = Math.max(0, Math.floor(Number(process.env.AVATAR_CLIPS_PER_DAY ?? 20)) || 0);

const dayPrefix = (accountId: number) => `portraits/clips/${accountId}/made/${new Date().toISOString().slice(0, 10)}/`;

type Photo = NonNullable<Awaited<ReturnType<typeof avatarPhoto>>>;

function spokenLanguage(line: AvatarLine) {
  return line.language ?? meetingLanguage([{ content: line.text, speakerName: '', offsetSeconds: null }]);
}

function talking(accountId: number, ref: string, photo: Photo, line: AvatarLine): { id: string; write: TalkingWrite; Key: string } {
  if (!Bucket) throw new Error('Storage is not configured');
  const hash = createHash('sha256').update(JSON.stringify([lipSyncModel(), photo.version, line.voice, line.text, ...(line.language ? [line.language] : []), ...(line.maxSeconds ? [line.maxSeconds] : [])])).digest('hex');
  const lip = { Bucket, Key: clipPrefix(accountId, ref) + hash + '.mp4' };
  const sign = (Key: string) => getSignedUrl(storeClient(), new GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 });
  return {
    id: 'avatar/' + lip.Key,
    Key: lip.Key,
    write: {
      enabled: true,
      imageUrl: () => sign(photo.Key),
      sections: [{ index: 0, lip, whole: true, audioUrl: async () => {
        if (!isWritingVoice(line.voice)) throw new Error('Unknown voice');
        const voice = lip.Key.replace(/\.mp4$/, '-voice.wav');
        const audio = await synthesize(line.text, line.language ?? 'the language the text is written in', line.voice);
        const Body = trimWav(new Uint8Array(audio), line.maxSeconds ?? 10);
        if (!Body) throw new Error('Invalid sample audio');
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
  return { ...line, state, ...(state === 'running' ? { phase: status.phase, startedAt: status.startedAt } : {}), ...(url ? { url, token: write.sections[0].lip.Key.split('/').pop() } : {}) };
}

export async function avatarClips(accountId: number, id: string, known?: AvatarDetails): Promise<AvatarClips | null> {
  const keys = avatarKeys(accountId, id);
  const details = known ?? await readDetails(keys.details);
  const available = lipSyncConfigured();
  if (!available) return { available, sample: { state: 'none' }, test: { state: 'none' } };
  const photo = await avatarPhoto(accountId, id, details);
  if (!photo) return null;
  const [sample, test] = await Promise.all([details.sample, details.test].map(line => clipOf(accountId, keys.ref, photo, line)));
  for (const clip of [sample, test]) {
    const ids = details.saved?.filter(entry => entry.token === clip.token).map(entry => entry.id);
    if (ids?.length) clip.savedIds = ids;
  }
  // Old bookmarks have no language. Recover it only if we still have that exact script.
  const languages = new Map([details.test, details.sample].flatMap(line => line
    ? [[talking(accountId, keys.ref, photo, line).Key, spokenLanguage(line)] as const] : []));
  const saved = await Promise.all((details.saved ?? []).map(async ({ token, ...entry }) => ({
    ...entry,
    language: entry.language ?? languages.get(clipPrefix(accountId, keys.ref) + token),
    url: await getSignedUrl(storeClient(), new GetObjectCommand({
      Bucket, Key: clipPrefix(accountId, keys.ref) + token,
    }), { expiresIn: 3600 }),
  })));
  return { available, sample, test, ...(saved.length ? { saved } : {}) };
}

/** Starts a clip someone asked for. Only a clip that does not exist yet counts towards the day. */
export async function makeAvatarClip(accountId: number, id: string, kind: AvatarClipKind, line: AvatarLine): Promise<AvatarClips | 'missing' | 'limit' | 'unavailable' | 'voice'> {
  if (!lipSyncConfigured()) return 'unavailable';
  const keys = avatarKeys(accountId, id);
  const details = await readDetails(keys.details);
  const photo = await avatarPhoto(accountId, id, details);
  if (!photo) return 'missing';
  if (!details.sex || !(await readVoiceCatalog(accountId))[details.sex].includes(line.voice)) return 'voice';
  // Persist the limit so existing ten-second jobs keep their original object keys.
  line = { ...line, maxSeconds: avatarSampleSeconds };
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

// Only bookmark completed clips belonging to this avatar. Playback never resubmits a job.
export async function editSamples(accountId: number, id: string, data: {
  action: 'save' | 'remove'; layout: PortraitUse; name?: string; token?: string; sampleId?: string;
}) {
  if (!portraitUses.includes(data.layout)) return 'invalid';
  const keys = avatarKeys(accountId, id);
  const details = await readDetails(keys.details);
  const saved = details.saved ?? [];
  const group = saved.filter(item => item.layout === data.layout);
  if (data.action === 'remove') {
    if (!group.some(item => item.id === data.sampleId)) return 'invalid';
    details.saved = saved.filter(item => item.id !== data.sampleId);
  } else {
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const frame = details.frames?.[data.layout];
    if (!name || name.length > sampleNameLimit || !frame || !details.sex) return 'invalid';
    if (group.some(item => item.token === data.token && sameFrame(item.frame, frame))) return 'alreadySaved';
    if (group.length >= sampleLimit) return 'full';
    if (group.some(item => item.name.toLowerCase() === name.toLowerCase())) return 'duplicate';
    const photo = await avatarPhoto(accountId, id, details);
    if (!photo) return 'invalid';
    const line = [details.test, details.sample].find(candidate => candidate &&
      talking(accountId, keys.ref, photo, candidate).Key === clipPrefix(accountId, keys.ref) + data.token);
    if (!line || !(await readVoiceCatalog(accountId))[details.sex].includes(line.voice) || !data.token ||
      !await stored(clipPrefix(accountId, keys.ref) + data.token)) return 'invalid';
    details.saved = [...saved, { id: randomUUID(), layout: data.layout, frame, name, voice: line.voice, language: spokenLanguage(line), token: data.token }];
  }
  await writeDetails(keys.details, details);
  return avatarClips(accountId, id, details);
}

/** Deleting an avatar takes its clips along. */
export async function deleteAvatarClips(accountId: number, ref: string) {
  const { Contents } = await storeClient().send(new ListObjectsV2Command({ Bucket, Prefix: clipPrefix(accountId, ref) }));
  for (const { Key } of Contents ?? [])
    if (Key?.startsWith(clipPrefix(accountId, ref))) await storeClient().send(new DeleteObjectCommand({ Bucket, Key }));
}
