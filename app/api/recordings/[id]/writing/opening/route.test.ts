import { expect, test, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const mocks = vi.hoisted(()=>({ get:vi.fn(), access:vi.fn(), account:vi.fn(), products:vi.fn() }));
vi.mock('@/lib/recordingShare',()=>({
  findRecordingByKey:async()=>({id:19}), authorizeRecordingView:mocks.access, isRecordingResponse:(v:unknown)=>v instanceof Response,
}));
vi.mock('@/lib/db',()=>({prisma:{recordingWriting:{findUnique:async()=>({})}}}));
vi.mock('@/lib/replayWriting.server',()=>({writingState:()=>({description:'Example',presentation:{
  title:'Example', slides:[{title:'View recordings',narration:'Manage recordings'}], openingFrame:{feature:'Recordings'},
}})}));
vi.mock('@/lib/eadPilotProducts.server',()=>({openEadPilotAccount:mocks.account,readProducts:mocks.products}));
const run=()=>GET(new NextRequest('https://meet.kloud.cn/api/recordings/demo/writing/opening?write=legacy-3'),{params:Promise.resolve({id:'demo'})});
beforeEach(()=>{
  vi.resetAllMocks();
  mocks.account.mockResolvedValue({get:mocks.get});
  mocks.products.mockResolvedValue([{id:44,name:'Example'},{id:11,name:'SiMeet'}]);
});
test('a recording access denial prevents all Pilot requests',async()=>{
  mocks.access.mockResolvedValue(new Response(null,{status:403}));
  expect((await run()).status).toBe(403);
  expect(mocks.account).not.toHaveBeenCalled();
});
test('selects a matching product node and never forwards credentials to arbitrary references',async()=>{
  mocks.get.mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({productId:44,rootNode:{nodeId:7,nodeName:'Recordings'}}))
    .mockResolvedValueOnce(Response.json({screenshots:[
      {url:'https://example.org/image.png'},{url:'/api/nodes/99/reference-screenshots/x.png'},
      {url:'/api/nodes/7/reference-screenshots/a.png'}]}))
    .mockResolvedValueOnce(new Response(new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13])));
  const result=await run();
  expect(mocks.get.mock.calls.map(call=>call[0])).toEqual(['/api/products','/api/pfm-maps/product/44/active',
    '/api/nodes/7/reference-screenshots','/api/nodes/7/reference-screenshots/a.png']);
  expect(result.headers.get('Content-Type')).toBe('image/png');
  expect(result.headers.get('Cache-Control')).toContain('no-store');
});
test('no product match leaves the illustration available',async()=>{
  mocks.products.mockResolvedValue([{id:11,name:'SiMeet'}]);
  expect((await run()).status).toBe(204);
  expect(mocks.get).toHaveBeenCalledTimes(1);
});
