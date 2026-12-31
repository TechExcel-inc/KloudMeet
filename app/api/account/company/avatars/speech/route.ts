import { avatarOpening } from '@/lib/avatarAppearances';
import { after, NextResponse, type NextRequest } from 'next/server';
import { isWritingId, type ReplayWriting } from '@/lib/replayWriting';
import { lipObject, lipSyncConfigured, renderTalkingWrite, stopLipSync, talkingStatus, type TalkingWrite } from '@/lib/lipSync.server';
import { portraitVideoRef, writingPortraitUrl } from '@/lib/writingPortrait.server';

export const runtime = 'nodejs';
const reply = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

// In remote-API mode the recording service authorizes reads and owns the TTS audio.
// Accept identifiers only. Neither the portrait nor the narration URL comes from the browser.
async function handle(request: NextRequest) {
  const remote = process.env.NEXT_PUBLIC_REMOTE_API?.trim().replace(/\/$/, '');
  const key = request.nextUrl.searchParams.get('recording');
  const id = request.nextUrl.searchParams.get('write');
  if (!remote || !key || !/^[A-Za-z0-9_-]+$/.test(key) || !isWritingId(id)) return reply({}, 400);
  const auth = request.headers.get('authorization');
  const generate = request.method === 'POST';
  const cancel = request.method === 'DELETE';
  if ((generate || cancel) && !auth) return reply({}, 401);
  const base = remote + '/api/recordings/' + key;
  const read = (path: string, body?: object) => fetch(base + path, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { ...(auth ? { Authorization: auth } : {}), 'Content-Type': 'application/json' },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  try {
    const response = await read('/writing');
    if (!response.ok) return reply({}, response.status);
    const data: { writings: ReplayWriting[] } = await response.json();
    const item = data.writings.find(row => row.id === id);
    if (!cancel && item?.status === 'GENERATING') return reply({ preparing: true }, 202);
    if (!cancel && !item?.portraitRef) return reply({}, 404);
    const summary = await read('/summary');
    if (!summary.ok) return reply({}, summary.status);
    const { recording, meeting } = await summary.json();
    if ((generate || cancel) && (recording?.canEditWriting ?? recording?.canManage) !== true) return reply({}, 403);
    if (!Number.isSafeInteger(recording?.id)) return reply({}, 404);
    if (cancel) {
      stopLipSync(recording.id, id);
      return reply({ running: false });
    }
    if (!item?.presentation || !item.portraitRef) return reply({}, 404);
    const { portraitRef, presentation } = item;
    const imageUrl = () => writingPortraitUrl(portraitRef, [item.portraitOwner, meeting?.createdBy?.id]);
    const url = await imageUrl();
    if (!url) return reply({}, 404);
    const appearances = avatarOpening(presentation.slides);
    if (!lipSyncConfigured()) return reply({ url, appearances, available: false });
    const runId = recording.id + '/' + id;
    const videoRef = await portraitVideoRef(portraitRef);
    const write: TalkingWrite = {
      enabled: !item.lipSyncOff,
      imageUrl,
      sections: appearances.map(index => {
        const slide = presentation.slides[index];
        const identity = JSON.stringify(['remote', item.voice, presentation.language, slide.narration, slide.nameMentions, slide.attribution]);
        return {
          index, lip: lipObject(recording.id, identity, videoRef),
          audioUrl: async () => {
            for (let poll = 0; poll < 60; poll++) {
              const audio = await read('/writing/narration', { writingId: id, section: index, poll: poll > 0 });
              if (audio.status === 202 || audio.status === 503) {
                await new Promise(resolve => setTimeout(resolve, 1500));
                continue;
              }
              if (!audio.ok) break;
              const clip = await audio.json();
              if (typeof clip.url === 'string' && clip.url.startsWith('https://')) return clip.url;
              break;
            }
            throw Error('Narration unavailable');
          },
        };
      }),
    };
    const status = await talkingStatus(runId, write, true);
    if (generate && write.enabled && status.done < status.total) {
      const retry = request.nextUrl.searchParams.has('retry');
      after(() => renderTalkingWrite(runId, write, retry));
      status.running = true;
    } else if (status.interrupted) {
      // Picks up the job a restart cut short; never pays for a new one.
      after(() => renderTalkingWrite(runId, write, false, true));
      status.running = true;
    }
    return reply({ ...status, appearances, url });
  } catch {
    return reply({ error: 'Avatar service unavailable' }, 503);
  }
}

export { handle as GET, handle as POST, handle as DELETE };
