import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyAdmin, isAdminError } from '@/lib/companyBackgrounds.server';
import { readVoiceCatalog, saveVoiceCatalog } from '@/lib/portraitStore.server';
import { validCatalog } from '@/lib/portraits';

async function handle(request: NextRequest) {
  const id = Number(request.nextUrl.searchParams.get('accountId'));
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'account' }, { status: 400 });
  const admin = await requireCompanyAdmin(request, id);
  if (isAdminError(admin)) return admin;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (request.method === 'GET') return NextResponse.json(await readVoiceCatalog(id), { headers });
  const value = await request.json().catch(() => null);
  if (!validCatalog(value)) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const catalog = { female: value.female, male: value.male };
  await saveVoiceCatalog(id, catalog);
  return NextResponse.json(catalog, { headers });
}
export { handle as GET, handle as PUT };
