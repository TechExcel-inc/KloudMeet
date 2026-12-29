import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { resolvePersonalRoomIdForSave } from '@/lib/personalRoom';
import { parseAccessLevel } from '@/lib/meetingAccess';
import { meetingTeamId } from '@/lib/meetingTeam.server';
import { normalizeEmail } from '@/lib/authPolicy';
import { signInMethodsOf } from '@/lib/accountLinking';
import { apiJson, runWithLocale } from '@/lib/apiMsg';

async function getAuthMember(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.split(' ')[1];
  const session = await prisma.session.findUnique({
    where: { token },
    include: { teamMember: true }
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session.teamMember;
}

/** A job title as kept: one line, at most 40 characters; empty means none. */
function cleanJobTitle(value: string): string | null {
  const title = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return title || null;
}

export async function GET(request: NextRequest) {
  return runWithLocale(request, async () => {
  try {
    const member = await getAuthMember(request);
    if (!member) return apiJson({ error: 'Unauthorized' }, { status: 401 });
    
    const { passwordHash, calendarFeedToken, googleId, kloudUserId, ...safeMember } = member;
    return apiJson({ ...safeMember, signInMethods: signInMethodsOf(member) });
  } catch (error) {
    console.error(error);
    return apiJson({ error: 'Internal Server Error' }, { status: 500 });
  }

  });
}

export async function PUT(request: NextRequest) {
  return runWithLocale(request, async () => {
  try {
    const member = await getAuthMember(request);
    if (!member) return apiJson({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const { firstName, middleName, lastName, biography, jobTitle, personalRoomId, phone, email, avatarUrl } = body;

    // Meeting settings → default access for new meetings; null clears it (= Public)
    let defaultMeetingAccessToSave: string | null | undefined = undefined;
    if (body.defaultMeetingAccess !== undefined) {
      if (body.defaultMeetingAccess === null || body.defaultMeetingAccess === '') {
        defaultMeetingAccessToSave = null;
      } else {
        const level = parseAccessLevel(body.defaultMeetingAccess);
        if (!level) {
          return apiJson({ error: 'Invalid access level', code: 'ACCESS_LEVEL_INVALID' }, { status: 400 });
        }
        if (level === 'PRIVATE' && !(await meetingTeamId(member.id))) {
          return apiJson(
            { error: 'Private meetings need a company account', code: 'NEEDS_COMPANY' },
            { status: 400 },
          );
        }
        defaultMeetingAccessToSave = level;
      }
    }

    // Meeting settings → design links (Figma) in the meetings this person hosts
    if (body.designLinksEnabled !== undefined && typeof body.designLinksEnabled !== 'boolean') {
      return apiJson({ error: 'Invalid design links setting', code: 'DESIGN_LINKS_INVALID' }, { status: 400 });
    }
    const designLinksEnabledToSave: boolean | undefined = body.designLinksEnabled;

    // Validate personalRoomId
    let personalRoomIdToSave: string | null | undefined = undefined;
    if (personalRoomId !== undefined) {
      if (personalRoomId === null || personalRoomId === '') {
        personalRoomIdToSave = null;
      } else {
        if (!/^(?=.*[a-zA-Z])[a-zA-Z0-9]{3,12}$/.test(personalRoomId)) {
          return apiJson(
            { error: 'Room ID must be 3-12 letters and digits with at least one letter', code: 'PERSONAL_ROOM_ID_INVALID' },
            { status: 400 },
          );
        }
        const resolved = await resolvePersonalRoomIdForSave(personalRoomId, member.id);
        if (!resolved.ok) {
          return apiJson(
            { error: 'This Room ID is already taken.', code: 'PERSONAL_ROOM_ID_TAKEN' },
            { status: 400 },
          );
        }
        personalRoomIdToSave = resolved.personalRoomId;
      }
    }

    // The email only changes through /api/account/email (a code sent to the new address); here an
    // unchanged value is accepted and anything else is refused.
    if (email !== undefined && email !== null && email !== '') {
      const normalized = normalizeEmail(email);
      if (!normalized) {
        return apiJson(
          { error: 'Invalid email format', code: 'EMAIL_INVALID' },
          { status: 400 },
        );
      }
      if (normalized !== (member.email ?? '').toLowerCase()) {
        return apiJson(
          { error: 'Confirm the new email with a code first.', code: 'EMAIL_NEEDS_CODE' },
          { status: 400 },
        );
      }
    }

    // Validate phone if provided
    if (phone !== undefined && phone !== '') {
      if (!/^[+]?[\d\s()-]{6,20}$/.test(phone)) {
        return apiJson(
          { error: 'Invalid phone format', code: 'PHONE_INVALID' },
          { status: 400 },
        );
      }
    }

    // Auto-generate fullName
    const pieces = [firstName, middleName, lastName].filter(Boolean);
    const fullName = pieces.length > 0 ? pieces.join(' ') : member.fullName;

    const updated = await prisma.teamMember.update({
      where: { id: member.id },
      data: {
        firstName: firstName !== undefined ? firstName : undefined,
        middleName: middleName !== undefined ? middleName : undefined,
        lastName: lastName !== undefined ? lastName : undefined,
        fullName,
        biography: biography !== undefined ? biography : undefined,
        jobTitle: typeof jobTitle === 'string' ? cleanJobTitle(jobTitle) : jobTitle === null ? null : undefined,
        personalRoomId: personalRoomIdToSave,
        phone: phone !== undefined ? (phone || null) : undefined,
        avatarUrl: avatarUrl !== undefined ? (avatarUrl || null) : undefined,
        defaultMeetingAccess: defaultMeetingAccessToSave,
        designLinksEnabled: designLinksEnabledToSave,
        modifiedAt: new Date()
      }
    });

    const { passwordHash, calendarFeedToken, googleId, kloudUserId, ...safeMember } = updated;
    return apiJson({ ...safeMember, signInMethods: signInMethodsOf(updated) });
  } catch (error) {
    console.error(error);
    return apiJson({ error: 'Internal Server Error' }, { status: 500 });
  }

  });
}
