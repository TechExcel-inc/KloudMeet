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
import { managedCompanies } from '@/lib/companyBackgrounds.server';
import { portraitCompanies, portraitFaceImage, portraitPrefix } from '@/lib/writingPortrait.server';
import { isRecordingResponse, loadWritingEditor } from '@/lib/recordingShare';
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
const idPattern = /^c[1-9]\d*-\d{13}-[a-f0-9-]{36}_[A-Za-z0-9_-]{1,200}\.jpg$/;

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

// In proxy mode the remote API owns sessions and company membership. Never accept
// company IDs from the browser without checking the same source as Camera backgrounds.
async function allowedCompanies(request: NextRequest) {
  const recording = request.nextUrl.searchParams.get('recording');
  const remote = process.env.NEXT_PUBLIC_REMOTE_API?.trim().replace(/\/$/, '');
  if (remote) {
    const authorization = request.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return error('unauthorized', 401);
    const read = (path: string) => fetch(remote + path, {
      headers: { authorization }, cache: 'no-store', redirect: 'error',
    });
    if (recording !== null) {
      if (!/^[a-zA-Z0-9_-]+$/.test(recording)) return error('invalid');
      const replay = await read('/api/recordings/' + encodeURIComponent(recording) + '/summary');
      if (!replay.ok) return error('access', replay.status);
      const { recording: permissions, meeting } = await replay.json();
      if ((permissions?.canEditWriting ?? permissions?.canManage) !== true) return error('forbidden', 403);
      if (!Number.isSafeInteger(meeting?.id)) return [];
      let accountId = meeting.accountId;
      // Older summary servers omit accountId. A reused room can point to another session.
      if (accountId === undefined) {
        if (!meeting.roomName || /^\.{1,2}$/.test(meeting.roomName)) return [];
        const detail = await read('/api/meetings/' + encodeURIComponent(meeting.roomName));
        if (!detail.ok) return error('access', detail.status);
        const session = await detail.json();
        if (session.id !== meeting.id) return [];
        accountId = session.accountId;
      }
      if (!Number.isSafeInteger(accountId) || accountId <= 0) return [];
      const membership = await read('/api/account/teams?team=' + accountId);
      if (!membership.ok) return error('access', membership.status);
      const { teams } = await membership.json();
      const team = teams?.find((row: { id: number }) => row.id === accountId);
      return team ? [{ id: accountId as number, name: String(team.name) }] : [];
    }
    const backgrounds = await read('/api/account/company/backgrounds');
    const member = backgrounds.status === 403;
    const response = member ? await read('/api/account/teams') : backgrounds;
    if (!response.ok) return error('access', response.status);
    const data = await response.json();
    const rows: { id: number; name: string }[] = member ? data.teams : data.companies;
    if (!Array.isArray(rows)) return error('invalidResponse', 502);
    return rows.map(({ id, name }) => ({ id, name }));
  }

  const user = await requireSession(request);
  if (isAuthError(user)) return user;
  if (recording !== null) {
    const editor = await loadWritingEditor(request, recording);
    if (isRecordingResponse(editor)) return editor;
    return portraitCompanies(user.id, editor.recording.meetingId);
  }
  const managed = await managedCompanies(user.id);
  return managed.length ? managed : portraitCompanies(user.id);
}

async function handle(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const accountId = Number(params.get('accountId'));
  const Prefix = portraitPrefix(accountId);
  async function item(id: string, prefix = Prefix) {
    const name = Buffer.from(id.slice(id.indexOf('_') + 1, -4), 'base64url').toString();
    const url = await getSignedUrl(store, new GetObjectCommand({ Bucket, Key: prefix + id }), {
      expiresIn: 3600,
    });
    return { id, name, url };
  }

  async function list(companyId: number) {
    const prefix = portraitPrefix(companyId);
    const result = await store.send(new ListObjectsV2Command({ Bucket, Prefix: prefix }));
    return (result.Contents ?? [])
      .map(row => row.Key?.startsWith(prefix) ? row.Key.slice(prefix.length) : '')
      .filter(id => id.startsWith('c' + companyId + '-') && idPattern.test(id));
  }

  try {
    const companies = await allowedCompanies(request);
    if (!Array.isArray(companies)) return companies;
    if (request.method === 'GET') {
      const face = params.get('face');
      if (face) {
        if (!companies.some(company => company.id === accountId)) return error('forbidden', 403);
        if (!face.startsWith('c' + accountId + '-') || !idPattern.test(face)) return error('invalid');
        return faceImageResponse(await portraitFaceImage(Prefix + face));
      }
      const selected = !params.has('recording') && params.has('accountId')
        ? companies.filter(company => company.id === accountId) : companies;
      const groups = await Promise.all(selected.map(async company => {
        const ids = await list(company.id);
        const items = await Promise.all(ids.sort().reverse().map(id => item(id, portraitPrefix(company.id))));
        return { ...company, items };
      }));
      return NextResponse.json(params.has('library') ? groups : groups.flatMap(group => group.items), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (!companies.some(company => company.id === accountId)) return error('forbidden', 403);
    if (request.method === 'DELETE') {
      const id = request.nextUrl.searchParams.get('id') ?? '';
      if (!id.startsWith('c' + accountId + '-') || !idPattern.test(id)) return error('invalid');
      await store.send(new DeleteObjectCommand({ Bucket, Key: Prefix + id }));
      return NextResponse.json({ ok: true });
    }

    const ids = await list(accountId);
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
          Metadata: { ...source.Metadata, crop: randomUUID() },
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

    const id = `c${accountId}-${Date.now()}-${randomUUID()}_${Buffer.from(name.trim()).toString('base64url')}.jpg`;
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
