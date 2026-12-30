import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
import { requireSession, isAuthError } from '@/lib/apiAuth';
import { storeClient } from '@/lib/objectStore';
import {
  portraitLimits as limits,
  portraitMaxSide,
  portraitTypes,
  validCrop,
  portraitSizeError,
  validPortraitDimensions,
} from '@/lib/portraits';

const store = storeClient();
const Bucket = process.env.S3_BUCKET;
const idPattern = /^\d{13}-[a-f0-9-]{36}_[A-Za-z0-9_-]{1,200}\.jpg$/;

function error(code: string, status = 400) {
  return NextResponse.json({ error: code }, { status });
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
  const user = await requireSession(request);
  if (isAuthError(user)) return user;
  const Prefix = `portraits/${user.id}/`;
  async function item(id: string) {
    const name = Buffer.from(id.slice(id.indexOf('_') + 1, -4), 'base64url').toString();
    const url = await getSignedUrl(store, new GetObjectCommand({ Bucket, Key: Prefix + id }), {
      expiresIn: 3600,
    });
    return { id, name, url };
  }

  try {
    if (request.method === 'DELETE') {
      const id = request.nextUrl.searchParams.get('id') ?? '';
      if (!idPattern.test(id)) return error('invalid');
      await store.send(new DeleteObjectCommand({ Bucket, Key: Prefix + id }));
      return NextResponse.json({ ok: true });
    }

    const list = await store.send(new ListObjectsV2Command({ Bucket, Prefix }));
    const ids = (list.Contents ?? [])
      .map((row) => row.Key?.slice(Prefix.length) ?? '')
      .filter((id) => idPattern.test(id));
    if (request.method === 'GET') {
      return NextResponse.json(await Promise.all(ids.sort().reverse().map(item)), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (request.method === 'PATCH') {
      const data = await request.json().catch(() => null);
      if (!data || !idPattern.test(data.id) || !ids.includes(data.id)) return error('invalid');
      const Key = Prefix + data.id;
      const source = await store.send(new GetObjectCommand({ Bucket, Key }));
      if (!source.Body) return error('missing', 404);
      const image = sharp(await source.Body.transformToByteArray());
      const meta = await image.metadata();
      if (!data.crop || !validCrop(data.crop, meta.width ?? 0, meta.height ?? 0))
        return error('dimensions');
      const { left, top, width, height } = data.crop;
      const Body = await image
        .extract({ left, top, width, height })
        .jpeg({ quality: 92, mozjpeg: true })
        .toBuffer();
      if (portraitSizeError(Body.length)) return error('size', 413);
      await store.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body,
          ContentType: 'image/jpeg',
          CacheControl: 'private, no-store',
          IfMatch: source.ETag,
        }),
      );
      return NextResponse.json(await item(data.id));
    }
    if (ids.length >= limits.count) return error('full', 409);
    if (Number(request.headers.get('content-length')) > limits.mb * 1024 * 1024 + 65536)
      return error('size', 413);
    const data = await request.formData().catch(() => null);
    const file = data?.get('file');
    const name = data?.get('name');
    if (!file || typeof file === 'string' || !portraitTypes.includes(file.type))
      return error('format');
    if (typeof name !== 'string' || !name.trim() || name.length > limits.name) return error('name');
    if (portraitSizeError(file.size)) return error('size', 413);
    const Body = await normalize(Buffer.from(await file.arrayBuffer()));
    if (typeof Body === 'string') return error(Body);

    const id = `${Date.now()}-${randomUUID()}_${Buffer.from(name.trim()).toString('base64url')}.jpg`;
    const portrait = await item(id);
    await store.send(
      new PutObjectCommand({
        Bucket,
        Key: Prefix + id,
        Body,
        ContentType: 'image/jpeg',
        CacheControl: 'private, no-store',
      }),
    );
    return NextResponse.json(portrait, { status: 201 });
  } catch (e) {
    console.error('[portraits]', request.method, e instanceof Error ? e.name : 'unknown');
    return error('failed', 503);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
