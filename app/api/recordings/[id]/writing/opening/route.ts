import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { authorizeRecordingView, findRecordingByKey, isRecordingResponse } from '@/lib/recordingShare';
import { openEadPilotAccount, readProducts } from '@/lib/eadPilotProducts.server';
import { matchWritingProducts } from '@/lib/exploreWritingProducts.server';
import { isWritingId } from '@/lib/replayWriting';
import { writingState } from '@/lib/replayWriting.server';
import { inferSubjects } from '@/lib/openingFrame';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
async function referenceImage(account: {get(path:string):Promise<Response>}, nodeId: number, value: unknown) {
  if (typeof value !== 'string') return;
  const path = '/api/nodes/'+nodeId+'/reference-screenshots/';
  if (value.startsWith(path) && /^[a-zA-Z0-9_-]+\.png$/.test(value.slice(path.length))) return account.get(value);
  if (!value.startsWith('https://')) return;
  const url = new URL(value);
  if (url.username || url.password || url.port || url.search || url.hash) return;
  const trusted = /^[a-z0-9.-]+\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname) ||
    url.origin === process.env.EAD_PILOT_SCREENSHOT_ORIGIN;
  const prefix = '/pfm-node-refs/'+nodeId+'/';
  if (!trusted || !url.pathname.startsWith(prefix) || !/^[a-f0-9]{32}\.(png|jpg|jpeg|webp)$/.test(url.pathname.slice(prefix.length))) return;
  return fetch(url,{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3500)});
}

const none = () => new Response(null, { status: 204, headers });
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');

// Fetch a reference through the viewer's own EAD account. Never copy private product
// screenshots into a shared recording or forward a bearer token to a supplied URL.
export async function GET(req: NextRequest, { params }: { params: Promise<{id: string}> }) {
  const id = req.nextUrl.searchParams.get('write');
  if (!isWritingId(id)) return none();
  const recording = await findRecordingByKey((await params).id);
  if (!recording) return none();
  const access = await authorizeRecordingView(req, recording);
  if (isRecordingResponse(access)) return access;
  const row = await prisma.recordingWriting.findUnique({where:{recordingId_id:{recordingId:recording.id,id}}});
  const saved = row && writingState(row);
  const p = saved?.presentation;
  if (!p) return none();
  try {
    const account = await openEadPilotAccount(req);
    if (!account) return none();
    const products = await readProducts(await account.get('/api/products'));
    const opening = p.slides[0].title + ' ' + p.slides[0].narration;
    const matched = matchWritingProducts(products, opening, p.title+' '+saved.description, saved.product?.id);
    const product = matched.length === 1 ? matched[0] :
      matched.find(item => normalize(item.name) === normalize(p.openingFrame?.product || ''));
    if (!product) return none();
    const response = await account.get('/api/pfm-maps/product/'+product.id+'/active');
    if (!response.ok) return none();
    const map = await response.json();
    if (map.productId != null && map.productId !== product.id) return none();
    const feature = normalize(p.openingFrame?.feature || '');
    const subjects = inferSubjects(opening);
    const candidates: { id: number; score: number }[] = [];
    const queue = [...(map.rootNodes ?? map.nodes ?? [map.rootNode])];
    for (let i=0; i<queue.length && i<1500; i++) {
      const node = queue[i];
      if (!node || node.isActive === false) continue;
      if (Array.isArray(node.children)) queue.push(...node.children);
      const name = normalize(node.nodeName ?? node.title ?? '');
      if (!Number.isSafeInteger(node.nodeId) || name.length < 2) continue;
      const score = name === feature ? 1000 : normalize(opening).includes(name) ? 100+name.length :
        inferSubjects(name).filter(subject=>subjects.includes(subject)).length;
      if (score) candidates.push({ id:node.nodeId,score });
    }
    for (const node of candidates.sort((a,b)=>b.score-a.score).slice(0,3)) {
      const path = '/api/nodes/'+node.id+'/reference-screenshots';
      const list = await account.get(path);
      if (!list.ok) continue;
      const { screenshots } = await list.json();
      if (!Array.isArray(screenshots)) continue;
      for (const shot of screenshots.slice(0,3)) {
        const image = await referenceImage(account,node.id,shot.url).catch(()=>null);
        if (!image?.ok || Number(image.headers.get('content-length')) > 8_000_000) continue;
        const bytes = await image.arrayBuffer();
        if (bytes.byteLength < 12 || bytes.byteLength > 8_000_000) continue;
        const view = new DataView(bytes);
        const type = view.getUint32(0) === 0x89504e47 ? 'image/png' :
          view.getUint16(0) === 0xffd8 ? 'image/jpeg' :
          view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250 ? 'image/webp' : null;
        if (type) return new Response(bytes,{headers:{...headers,'Content-Type':type}});
      }
    }
  } catch { /* A viewer without Pilot access can still play the summary. */ }
  return none();
}
