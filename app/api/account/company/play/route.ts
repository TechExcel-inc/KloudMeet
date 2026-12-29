import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { isAdminError, requireCompanyAdmin } from '@/lib/companyBackgrounds.server';
import { companyPlayForAdmin } from '@/lib/companyPlayLook.server';
import { isLookChoice } from '@/lib/playLooks';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

function accountIdFrom(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function payload(accountId: number, companies: { id: number; name: string }[]) {
  return { companies, company: await companyPlayForAdmin(accountId) };
}

// GET /api/account/company/play?accountId= — Company settings → AI Play
export async function GET(request: NextRequest) {
  return runWithLocale(request, async () => {
    const ctx = await requireCompanyAdmin(request, accountIdFrom(request.nextUrl.searchParams.get('accountId')));
    if (isAdminError(ctx)) return ctx;
    return apiJson(await payload(ctx.accountId, ctx.companies), { headers: { 'Cache-Control': 'private, no-store' } });
  });
}

// PUT /api/account/company/play — { accountId, look: 'auto' | a look | null, membersChoose: boolean }
export async function PUT(request: NextRequest) {
  return runWithLocale(request, async () => {
    const body = (await request.json().catch(() => null)) as { accountId?: unknown; look?: unknown; membersChoose?: unknown } | null;
    if (!body) return apiJson({ error: 'Invalid body' }, { status: 400 });
    const ctx = await requireCompanyAdmin(request, accountIdFrom(body.accountId));
    if (isAdminError(ctx)) return ctx;

    const data: { playLook?: string | null; playLookMembersChoose?: boolean } = {};
    if (body.look === null) data.playLook = null;
    else if (body.look !== undefined) {
      if (!isLookChoice(body.look)) return apiJson({ error: 'Unknown look' }, { status: 400 });
      data.playLook = body.look;
    }
    if (typeof body.membersChoose === 'boolean') data.playLookMembersChoose = body.membersChoose;
    await prisma.kloudMeetAccount.update({
      where: { id: ctx.accountId },
      data: { ...data, modifiedAt: new Date(), modifiedBy: String(ctx.member.id) },
    });
    return apiJson(await payload(ctx.accountId, ctx.companies));
  });
}
