import { NextRequest, NextResponse } from 'next/server';
import { requireSession, isAuthError } from '@/lib/apiAuth';
import { managedCompanies } from '@/lib/companyBackgrounds.server';
import { portraitCompanies } from '@/lib/writingPortrait.server';
import { isRecordingResponse, loadWritingEditor } from '@/lib/recordingShare';

export function error(code: string, status = 400) {
  return NextResponse.json({ error: code }, { status });
}

// In proxy mode the remote API owns sessions and company membership. Never accept
// company IDs from the browser without checking the same source as Camera backgrounds.
export async function allowedCompanies(request: NextRequest) {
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
