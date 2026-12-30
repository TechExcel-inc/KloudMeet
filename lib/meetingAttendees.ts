/** Attendee names on the home page's meeting rows: up to two, then "+N". */

/** How many attendees a row names before "+N". */
export const ROW_ATTENDEE_NAMES = 2;

export interface AttendeeRow {
  teamMemberId: number | null;
  displayName: string;
  teamMember?: { username: string | null } | null;
}

/** Login name for members (an email login shows only the part before @), the typed name for guests. */
export function attendeeName(p: AttendeeRow): string {
  const login = p.teamMember?.username?.trim();
  const at = login ? login.indexOf('@') : -1;
  return (login && at > 0 ? login.slice(0, at) : login) || p.displayName;
}

/**
 * Names shown on a row. The host has a tag of their own, so other people come first;
 * the host is named only when that leaves room. Needs the first ROW_ATTENDEE_NAMES + 1 rows.
 */
export function attendeePreview(rows: AttendeeRow[], hostMemberId: number): string[] {
  const isHost = (p: AttendeeRow) => p.teamMemberId === hostMemberId;
  return [...rows.filter((p) => !isHost(p)), ...rows.filter(isHost)]
    .slice(0, ROW_ATTENDEE_NAMES)
    .map(attendeeName);
}
