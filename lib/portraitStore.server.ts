import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { storeClient } from '@/lib/objectStore';
import { portraitCompany, portraitPrefix } from '@/lib/writingPortrait.server';
import { avatarVoices, validCatalog, type VoiceCatalog, type Frames, type AvatarSex, type SavedSample } from '@/lib/portraits';

/*
 * One avatar in storage, all under the company's prefix:
 *   <ref>_<name>.jpg   what AI Play shows; the name in the key is the one it was uploaded with
 *   <ref>.orig.jpg     the whole photo, once the avatar has frames
 *   <ref>.json         the details below
 * Avatars from before the details existed have only the first and keep working.
 */
export const avatarId = /^c[1-9]\d*-\d{13}-[a-f0-9-]{36}_[A-Za-z0-9_-]{1,200}\.jpg$/;

export type AvatarLine = { maxSeconds?: number; language?: 'en' | 'zh' | 'ja' | 'ko'; text: string; voice: string };
export type AvatarDetails = {
  sex?: AvatarSex;
  defaultVoice?: string;
  saved?: (Omit<SavedSample, 'url'> & { token: string })[];
  name?: string;
  person?: string;
  frames?: Frames;
  /** Changes when the photo does, so talking clips of the old photo are not reused. */
  photo?: string;
  sample?: AvatarLine;
  test?: AvatarLine;
};

const Bucket = process.env.S3_BUCKET;

export function avatarKeys(accountId: number, id: string) {
  const ref = id.slice(0, id.indexOf('_'));
  const base = portraitPrefix(accountId) + ref;
  return { ref, shown: portraitPrefix(accountId) + id, photo: base + '.orig.jpg', details: base + '.json' };
}

/** Everything made from an avatar, deleted together with it. */
export const clipPrefix = (accountId: number, ref: string) => `portraits/clips/${accountId}/${ref}/`;

export function nameInKey(id: string) {
  return Buffer.from(id.slice(id.indexOf('_') + 1, -4), 'base64url').toString();
}

function missing(e: unknown) {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err.name === 'NoSuchKey' || err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404;
}

export async function readDetails(Key: string): Promise<AvatarDetails> {
  try {
    const { Body } = await storeClient().send(new GetObjectCommand({ Bucket, Key }));
    const value = Body ? JSON.parse(await Body.transformToString()) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (e) {
    if (missing(e)) return {};
    throw e;
  }
}

export async function writeDetails(Key: string, details: AvatarDetails) {
  await storeClient().send(new PutObjectCommand({
    Bucket, Key, Body: JSON.stringify(details), ContentType: 'application/json', CacheControl: 'private, no-store',
  }));
}

export async function stored(Key: string) {
  try {
    return await storeClient().send(new HeadObjectCommand({ Bucket, Key }));
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** Where the whole photo is, and what identifies it for talking clips. */
export async function avatarPhoto(accountId: number, id: string, details: AvatarDetails) {
  const keys = avatarKeys(accountId, id);
  const [whole, shown] = await Promise.all([stored(keys.photo), stored(keys.shown)]);
  if (!shown) return null;
  return { Key: whole ? keys.photo : keys.shown, version: details.photo ?? 'first' + (shown.Metadata?.crop ?? '') };
}

export const catalogFile = 'avatar-voices.json';

export async function readVoiceCatalog(accountId: number): Promise<VoiceCatalog> {
  try {
    const { Body } = await storeClient().send(new GetObjectCommand({ Bucket, Key: portraitPrefix(accountId) + catalogFile }));
    const value = JSON.parse(await Body!.transformToString());
    if (!validCatalog(value)) throw new Error('Invalid avatar voice catalog');
    return value;
  } catch (e) {
    if (missing(e)) return avatarVoices;
    throw e;
  }
}

export async function saveVoiceCatalog(accountId: number, catalog: VoiceCatalog) {
  await storeClient().send(new PutObjectCommand({
    Bucket, Key: portraitPrefix(accountId) + catalogFile, Body: JSON.stringify(catalog),
    ContentType: 'application/json', CacheControl: 'private, no-store',
  }));
}

// The caller has already verified the reference belongs to this meeting.
// Personal portraits and avatars predating the sex setting have no voice restriction.
export async function allowsNarrationVoice(ref: string | null | undefined, voice: string) {
  const company = ref && portraitCompany(ref);
  if (!company) return true;
  const { sex } = await readDetails(portraitPrefix(company) + ref + '.json');
  return !sex || (await readVoiceCatalog(company))[sex].includes(voice);
}
