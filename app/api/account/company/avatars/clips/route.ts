import { NextRequest, NextResponse } from 'next/server';
import { allowedCompanies, error } from '@/lib/portraitAccess.server';
import { avatarId } from '@/lib/portraitStore.server';
import { avatarClips, editSamples, makeAvatarClip } from '@/lib/avatarClips.server';
import { avatarLineLimit } from '@/lib/portraits';
import { isWritingLanguage, isWritingVoice } from '@/lib/replayWriting';

export const runtime = 'nodejs';

/** An avatar's talking clips (board 36a): GET says how far they are, POST makes one. */
async function handle(request: NextRequest) {
  const accountId = Number(request.nextUrl.searchParams.get('accountId'));
  const id = request.nextUrl.searchParams.get('id') ?? '';
  try {
    const companies = await allowedCompanies(request);
    if (!Array.isArray(companies)) return companies;
    if (!companies.some(company => company.id === accountId)) return error('forbidden', 403);
    if (!id.startsWith('c' + accountId + '-') || !avatarId.test(id)) return error('invalid');
    if (request.method === 'GET') {
      const clips = await avatarClips(accountId, id);
      return clips ? NextResponse.json(clips, { headers: { 'Cache-Control': 'private, no-store' } }) : error('missing', 404);
    }
    const data = await request.json().catch(() => null);
    if (data?.action === 'save' || data?.action === 'remove') {
      const result = await editSamples(accountId, id, data);
      if (typeof result === 'string') return error(result);
      return result ? NextResponse.json(result) : error('missing', 404);
    }
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!['sample', 'test'].includes(data?.kind) || !text || text.length > avatarLineLimit || !isWritingVoice(data.voice))
      return error('invalid');
    const language = data.language ?? 'auto';
    if (!isWritingLanguage(language)) return error('invalid');
    const made = await makeAvatarClip(accountId, id, data.kind, {
      text, voice: data.voice, ...(language === 'auto' ? {} : { language }),
    });
    if (typeof made !== 'string') return NextResponse.json(made);
    return error(made, { voice: 400, missing: 404, limit: 429, unavailable: 503 }[made]);
  } catch (e) {
    console.error('[avatar clips]', request.method, e instanceof Error ? e.name : 'unknown');
    return error('failed', 503);
  }
}

export { handle as GET, handle as POST };
