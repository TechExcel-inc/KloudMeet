import { faceImageResponse } from '@/lib/portraitFaceImage.server';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { portraitFaceImage, portraitPrefix } from '@/lib/writingPortrait.server';
import { allowedCompanies, error } from '@/lib/portraitAccess.server';
import {
  avatarId as idPattern,
  avatarKeys,
  avatarPhoto,
  nameInKey,
  readDetails, readVoiceCatalog, catalogFile,
  writeDetails,
  type AvatarDetails,
} from '@/lib/portraitStore.server';
import { avatarUsage } from '@/lib/avatarUsage.server';
import { deleteAvatarClips } from '@/lib/avatarClips.server';
import sharp from 'sharp';
import { storeClient } from '@/lib/objectStore';
import {
  frameRect,
  isAvatarSex, avatarDefaultVoice, avatarVoices,
  portraitLimits as limits,
  readFrames,
  sameFrame,
  wideFrame,
  type Frame,
  portraitMaxSide,
  portraitTypes,
  portraitSizeError,
  validPortraitDimensions,
} from '@/lib/portraits';

const store = storeClient();
const Bucket = process.env.S3_BUCKET;

const jpeg = (Key: string, Body: Buffer, more: { Metadata?: Record<string, string>; IfMatch?: string } = {}) =>
  new PutObjectCommand({ Bucket, Key, Body, ContentType: 'image/jpeg', CacheControl: 'private, no-store', ...more });

async function read(Key: string) {
  const source = await store.send(new GetObjectCommand({ Bucket, Key }));
  return source.Body ? { bytes: Buffer.from(await source.Body.transformToByteArray()), source } : null;
}

/** The part of the photo AI Play shows. */
async function cut(photo: Buffer, frame: Frame, width: number, height: number) {
  return sharp(photo).extract(frameRect(frame, width, height)).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
}

function cleanText(value: unknown) {
  return typeof value === 'string' && value.trim().length <= limits.name ? value.trim() : undefined;
}

async function normalize(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: limits.maxSide ** 2 });
    const meta = await image.metadata();
    if (!portraitTypes.includes(`image/${meta.format}`) || (meta.pages ?? 1) > 1) return 'format';
    if (!validPortraitDimensions(meta.width ?? 0, meta.height ?? 0)) return 'dimensions';
    // Apply EXIF orientation, strip location metadata and preserve the full framing.
    const jpg = await image
      .rotate()
      .resize(portraitMaxSide, portraitMaxSide, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' })
      .jpeg({ quality: 92, mozjpeg: true }) // same quality, about a quarter smaller
      .toBuffer();
    return portraitSizeError(jpg.length) ? 'size' : jpg;
  } catch {
    return 'format';
  }
}

async function handle(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const accountId = Number(params.get('accountId'));
  const Prefix = portraitPrefix(accountId);
  async function item(id: string, companyId = accountId, details: AvatarDetails = {}, catalog = avatarVoices) {
    const keys = avatarKeys(companyId, id);
    const sign = (Key: string) =>
      getSignedUrl(store, new GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 });
    const { person, frames } = details;
    return {
      id,
      name: details.name || nameInKey(id),
      url: await sign(keys.shown),
      ...(person ? { person } : {}),
      ...(details.sex ? { sex: details.sex, defaultVoice: avatarDefaultVoice(details.sex, details.defaultVoice, catalog), allowedVoices: catalog[details.sex] } : {}),
      // Frames are only ever stored together with the whole photo.
      ...(frames ? { frames, photo: await sign(keys.photo) } : {}),
      ...(details.photo ? { version: details.photo } : {}),
      ...(details.sample || details.saved?.length ? { sampled: true } : {}),
      ...(details.saved?.length ? { samples: details.saved.map(({ id, name, layout, language, voice }) =>
        ({ id, name, layout, language, voice })) } : {}),
    };
  }

  async function list(companyId: number) {
    const prefix = portraitPrefix(companyId);
    const result = await store.send(new ListObjectsV2Command({ Bucket, Prefix: prefix }));
    const files = new Set(
      (result.Contents ?? []).map(row => row.Key?.startsWith(prefix) ? row.Key.slice(prefix.length) : ''),
    );
    return {
      catalog: files.has(catalogFile) ? await readVoiceCatalog(companyId) : avatarVoices,
      ids: [...files].filter(id => id.startsWith('c' + companyId + '-') && idPattern.test(id)),
      described: (id: string) => files.has(id.slice(0, id.indexOf('_')) + '.json'),
    };
  }

  try {
    const companies = await allowedCompanies(request);
    if (!Array.isArray(companies)) return companies;
    if (request.method === 'GET') {
      if (params.has('usage')) {
        if (params.has('recording') || !companies.some(company => company.id === accountId)) return error('forbidden', 403);
        return NextResponse.json(await avatarUsage(accountId), { headers: { 'Cache-Control': 'private, no-store' } });
      }
      const face = params.get('face');
      if (face) {
        if (!companies.some(company => company.id === accountId)) return error('forbidden', 403);
        if (!face.startsWith('c' + accountId + '-') || !idPattern.test(face)) return error('invalid');
        if (!params.has('whole')) return faceImageResponse(await portraitFaceImage(Prefix + face));
        const photo = await avatarPhoto(accountId, face, {});
        return photo ? faceImageResponse(await portraitFaceImage(photo.Key)) : error('missing', 404);
      }
      const selected = !params.has('recording') && params.has('accountId')
        ? companies.filter(company => company.id === accountId) : companies;
      const groups = await Promise.all(selected.map(async company => {
        const { ids, described, catalog } = await list(company.id);
        const items = await Promise.all(ids.sort().reverse().map(async id =>
          item(id, company.id, described(id) ? await readDetails(avatarKeys(company.id, id).details) : {}, catalog)));
        return { ...company, items, ...(catalog !== avatarVoices ? { catalog } : {}) };
      }));
      return NextResponse.json(params.has('library') ? groups : groups.flatMap(group => group.items), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (!companies.some(company => company.id === accountId)) return error('forbidden', 403);
    if (request.method === 'DELETE') {
      const id = request.nextUrl.searchParams.get('id') ?? '';
      if (!id.startsWith('c' + accountId + '-') || !idPattern.test(id)) return error('invalid');
      const keys = avatarKeys(accountId, id);
      await deleteAvatarClips(accountId, keys.ref);
      for (const Key of [keys.photo, keys.details, keys.shown])
        await store.send(new DeleteObjectCommand({ Bucket, Key }));
      return NextResponse.json({ ok: true });
    }

    const { ids, catalog } = await list(accountId);
    if (request.method === 'PATCH') {
      const data = await request.json().catch(() => null);
      if (!data || !idPattern.test(data.id) || !ids.includes(data.id)) return error('invalid');
      const name = data.name === undefined ? undefined : cleanText(data.name);
      const person = data.person === undefined ? undefined : cleanText(data.person);
      if ((data.name !== undefined && !name) || (data.person !== undefined && person === undefined))
        return error('name');
      const keys = avatarKeys(accountId, data.id);
      const details = await readDetails(keys.details);
      const next = { ...details, ...(name ? { name } : {}), ...(person !== undefined ? { person } : {}) };
      if (data.sex !== undefined) {
        if (!isAvatarSex(data.sex)) return error('invalid');
        next.sex = data.sex;
      }
      if (data.defaultVoice !== undefined || data.sex !== undefined) {
        const voice = avatarDefaultVoice(next.sex, data.defaultVoice ?? details.defaultVoice, catalog);
        if (data.defaultVoice !== undefined && data.defaultVoice !== voice) return error('invalid');
        next.defaultVoice = voice;
      }
      if (data.frames !== undefined) {
        const shown = await read(keys.shown);
        const whole = details.frames ? await read(keys.photo) : shown;
        if (!shown || !whole) return error('missing', 404);
        const { width = 0, height = 0 } = await sharp(whole.bytes).metadata();
        const frames = readFrames(data.frames, width, height);
        if (!frames) return error('dimensions');
        if (!details.frames) {
          // The first framing keeps the photo as it is now, so it can always be framed again.
          await store.send(jpeg(keys.photo, whole.bytes));
          next.photo ??= 'first' + (shown.source.Metadata?.crop ?? '');
        }
        // Rewriting the picture retires its talking opening, so leave it when it looks the same.
        if (!sameFrame(frames.window, details.frames?.window ?? wideFrame('window', width, height)))
          await store.send(
            jpeg(keys.shown, await cut(whole.bytes, frames.window, width, height), {
              Metadata: { ...shown.source.Metadata, crop: randomUUID() },
              IfMatch: shown.source.ETag,
            }),
          );
        next.frames = frames;
      }
      await writeDetails(keys.details, next);
      return NextResponse.json(await item(data.id, accountId, next, catalog));
    }

    const create = (name: string) =>
      `c${accountId}-${Date.now()}-${randomUUID()}_${Buffer.from(name).toString('base64url')}.jpg`;
    if (request.headers.get('content-type')?.startsWith('application/json')) {
      // Another avatar from the same photo.
      const data = await request.json().catch(() => null);
      const name = cleanText(data?.name);
      if (!data || !ids.includes(data.copyOf)) return error('invalid');
      if (!name) return error('name');
      if (ids.length >= limits.count) return error('full', 409);
      const from = avatarKeys(accountId, data.copyOf);
      const { person, frames, photo, sex, defaultVoice } = await readDetails(from.details);
      const shown = await read(from.shown);
      if (!shown) return error('missing', 404);
      const id = create(name);
      const to = avatarKeys(accountId, id);
      const details = { name, sex, defaultVoice, person: person || nameInKey(data.copyOf), frames, photo };
      if (frames) {
        const whole = await read(from.photo);
        if (!whole) return error('missing', 404);
        await store.send(jpeg(to.photo, whole.bytes));
      }
      await writeDetails(to.details, details);
      await store.send(jpeg(to.shown, shown.bytes));
      return NextResponse.json(await item(id, accountId, details, catalog), { status: 201 });
    }

    if (Number(request.headers.get('content-length')) > limits.mb * 1024 * 1024 + 65536)
      return error('size', 413);
    const data = await request.formData().catch(() => null);
    const replaced = data?.get('replace');
    if (replaced ? typeof replaced !== 'string' || !ids.includes(replaced) : ids.length >= limits.count)
      return replaced ? error('invalid') : error('full', 409);
    const file = data?.get('file');
    const name = data?.get('name');
    if (!file || typeof file === 'string' || !portraitTypes.includes(file.type))
      return error('format');
    if (!replaced && (typeof name !== 'string' || !name.trim() || name.length > limits.name)) return error('name');
    if (portraitSizeError(file.size)) return error('size', 413);
    const Body = await normalize(Buffer.from(await file.arrayBuffer()));
    if (typeof Body === 'string') return error(Body);

    let framed: Pick<AvatarDetails, 'frames'> = {};
    let shown = Body;
    const sent = data?.get('frames');
    if (sent || replaced) {
      const { width = 0, height = 0 } = await sharp(Body).metadata();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(String(sent));
      } catch {}
      const frames = readFrames(parsed, width, height);
      if (!frames) return error('dimensions');
      framed = { frames };
      shown = await cut(Body, frames.window, width, height);
    }
    if (typeof replaced === 'string') {
      const keys = avatarKeys(accountId, replaced);
      const { name: called, person } = await readDetails(keys.details);
      const details = { ...(called ? { name: called } : {}), ...(person ? { person } : {}), ...framed, photo: randomUUID() };
      await store.send(jpeg(keys.photo, Body));
      await store.send(jpeg(keys.shown, shown, { Metadata: { crop: randomUUID() } }));
      await writeDetails(keys.details, details);
      return NextResponse.json(await item(replaced, accountId, details, catalog));
    }

    const id = create(String(name).trim());
    const keys = avatarKeys(accountId, id);
    const person = cleanText(data?.get('person'));
    const sex = data?.get('sex');
    if (sex && !isAvatarSex(sex)) return error('invalid');
    const defaultVoice = data?.get('defaultVoice');
    if (defaultVoice != null && (typeof defaultVoice !== 'string' || !isAvatarSex(sex)
      || avatarDefaultVoice(sex, defaultVoice, catalog) !== defaultVoice)) return error('invalid');
    const details: AvatarDetails = framed.frames
      ? { ...framed, ...(isAvatarSex(sex) ? { sex, defaultVoice: defaultVoice ?? undefined } : {}), photo: randomUUID(), ...(person ? { person } : {}) }
      : {};
    if (framed.frames) {
      await store.send(jpeg(keys.photo, Body));
      await writeDetails(keys.details, details);
    }
    // Last: the avatar is listed once this exists.
    await store.send(jpeg(keys.shown, shown));
    const portrait = await item(id, accountId, details, catalog);
    return NextResponse.json(portrait, { status: 201 });
  } catch (e) {
    console.error('[portraits]', request.method, e instanceof Error ? e.name : 'unknown');
    return error('failed', 503);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
