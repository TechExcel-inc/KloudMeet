/**
 * Which P1 requirement folder an AI Write Coding or Test Spec is filed in.
 *
 * P1 marks roadmap month folders with TypeID 30 and the months they cover as YYYYMM. A spec goes into
 * this month's roadmap folder, or next month's when the AI judges this month already full (see
 * p1Spec.server.ts); with only one of them, that one; with neither, the "To be committed" folder of
 * this roadmap year. P1 has no folder type for that one, so it is found by name.
 */

/** A folder as P1's ReqFolderTree and ReqFolderChild return it. */
export type P1FolderNode = {
  FolderID: number;
  ParentFolderID?: number;
  FolderName?: string;
  FolderStatusID?: number;
  FolderStatus?: string;
  ChildNumber?: number;
  TypeID?: number;
  RoadMapMonthStart?: string;
  RoadMapMonthEnd?: string;
  FolderNodes?: P1FolderNode[];
};

export const ROADMAP_MONTH_FOLDER = 30;

export type SpecFolder = {
  id: number;
  name: string;
  /** YYYYMM for a roadmap month folder; the spec's roadmap month. */
  month?: string;
  kind: 'currentMonth' | 'nextMonth' | 'toBeCommitted';
};

/** YYYYMM of a date's month, moved by some months. */
export function roadmapMonth(date: Date, add = 0): string {
  const month = new Date(date.getFullYear(), date.getMonth() + add, 1);
  return `${month.getFullYear()}${String(month.getMonth() + 1).padStart(2, '0')}`;
}

const closed = (node: P1FolderNode) => node.FolderStatusID === 2 || node.FolderStatus === 'Close';
const months = (value: string | undefined) => /^\d{6}$/.test(value ?? '') ? value as string : undefined;
const TO_BE_COMMITTED = /to\s*be\s*commit+ed|待提交|待承诺/i;

/** Every open folder in the tree, each with the open folders above it. */
export function openFolders(nodes: readonly P1FolderNode[], above: P1FolderNode[] = []): Array<{ node: P1FolderNode; above: P1FolderNode[] }> {
  return nodes.flatMap(node => closed(node) ? [] : [
    { node, above },
    ...openFolders(node.FolderNodes ?? [], [...above, node]),
  ]);
}

function coversMonth(node: P1FolderNode, month: string) {
  const start = months(node.RoadMapMonthStart);
  const end = months(node.RoadMapMonthEnd) ?? start;
  return node.TypeID === ROADMAP_MONTH_FOLDER && Boolean(start && end) && start! <= month && month <= end!;
}

/** How many months a roadmap folder covers beyond its first. */
function span(node: P1FolderNode) {
  const index = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(4));
  const start = months(node.RoadMapMonthStart)!;
  return index(months(node.RoadMapMonthEnd) ?? start) - index(start);
}

/** Whether a folder or a folder above it belongs to a year: named for it, or a roadmap range inside it. */
function inYear(entry: { node: P1FolderNode; above: P1FolderNode[] }, year: string) {
  return [...entry.above, entry.node].some(node => {
    const start = months(node.RoadMapMonthStart);
    const end = months(node.RoadMapMonthEnd) ?? start;
    return new RegExp(`(^|\\D)${year}(\\D|$)`).test(node.FolderName ?? '') ||
      Boolean(start && end && start.slice(0, 4) <= year && year <= end.slice(0, 4));
  });
}

export type SpecFolderCandidates = { current?: SpecFolder; next?: SpecFolder; toBeCommitted?: SpecFolder };

/** The folders a spec could go in: this and next month's roadmap folders, and this year's To be committed. */
export function specFolderCandidates(nodes: readonly P1FolderNode[], now: Date): SpecFolderCandidates {
  const folders = openFolders(nodes);
  const name = (node: P1FolderNode) => node.FolderName?.trim() || String(node.FolderID);
  const found: SpecFolderCandidates = {};
  for (const [key, kind, add] of [['current', 'currentMonth', 0], ['next', 'nextMonth', 1]] as const) {
    const month = roadmapMonth(now, add);
    // The folder made for just that month, before a wider range that also covers it.
    const match = folders.filter(entry => coversMonth(entry.node, month))
      .sort((a, b) => span(a.node) - span(b.node))[0];
    if (match) found[key] = { id: match.node.FolderID, name: name(match.node), month, kind };
  }
  const year = String(now.getFullYear());
  const committed = folders.filter(entry => TO_BE_COMMITTED.test(entry.node.FolderName ?? ''));
  const pick = committed.find(entry => inYear(entry, year)) ?? (committed.length === 1 ? committed[0] : undefined);
  if (pick) found.toBeCommitted = { id: pick.node.FolderID, name: name(pick.node), kind: 'toBeCommitted' };
  return found;
}

/** This month's folder unless next month is wanted (or this month has none), else To be committed. */
export function chooseSpecFolder(candidates: SpecFolderCandidates, preferNext = false): SpecFolder | null {
  const months = preferNext ? [candidates.next, candidates.current] : [candidates.current, candidates.next];
  return months.find(Boolean) ?? candidates.toBeCommitted ?? null;
}

/** A roadmap folder's workload, from P1's requirement list of it. */
export type FolderLoad = { specs: number; open: number; points: number };

export function readFolderLoad(data: unknown): FolderLoad {
  const body = record(data) && record(data.Data) ? data.Data : data;
  const load = { specs: 0, open: 0, points: 0 };
  const walk = (rows: unknown) => {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!record(row)) continue;
      if (Number(row['1112'] ?? row.ID ?? row.ItemID) > 0) {
        load.specs++;
        if (!row.IsClosed) load.open++;
        const points = Number(row['1131'] ?? row.Points);
        if (Number.isFinite(points) && points > 0) load.points += points;
      }
      walk(row.children);
    }
  };
  walk(record(body) ? body.ListItems : undefined);
  return { ...load, points: Math.round(load.points * 10) / 10 };
}

/** The AI's month choice: next month only when it plainly says so, with a short reason. */
export function readMonthChoice(raw: unknown): { next: boolean; reason?: string } {
  if (!record(raw)) return { next: false };
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 240) : '';
  return { next: raw.month === 'next', ...(reason ? { reason } : {}) };
}

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Folders whose children P1 left out of the tree (it only sends the ones the user has opened). */
export function unloadedFolders(nodes: readonly P1FolderNode[]): P1FolderNode[] {
  return openFolders(nodes).map(entry => entry.node)
    .filter(node => (node.ChildNumber ?? 0) > 0 && !node.FolderNodes?.length);
}
