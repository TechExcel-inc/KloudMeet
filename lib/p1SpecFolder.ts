/**
 * Which P1 requirement folder an AI Write Coding or Test Spec is filed in.
 *
 * P1 marks roadmap month folders with TypeID 30 and the months they cover as YYYYMM. A spec goes
 * into next month's roadmap folder when there is one, else this month's, else the "To be committed"
 * folder of this roadmap year. P1 has no folder type for that one, so it is found by name.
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
  kind: 'nextMonth' | 'currentMonth' | 'toBeCommitted';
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

export function chooseSpecFolder(nodes: readonly P1FolderNode[], now: Date): SpecFolder | null {
  const folders = openFolders(nodes);
  const name = (node: P1FolderNode) => node.FolderName?.trim() || String(node.FolderID);
  for (const [kind, add] of [['nextMonth', 1], ['currentMonth', 0]] as const) {
    const month = roadmapMonth(now, add);
    // The folder made for just that month, before a wider range that also covers it.
    const match = folders.filter(entry => coversMonth(entry.node, month))
      .sort((a, b) => span(a.node) - span(b.node))[0];
    if (match) return { id: match.node.FolderID, name: name(match.node), month, kind };
  }
  const year = String(now.getFullYear());
  const committed = folders.filter(entry => TO_BE_COMMITTED.test(entry.node.FolderName ?? ''));
  const pick = committed.find(entry => inYear(entry, year)) ?? (committed.length === 1 ? committed[0] : undefined);
  return pick ? { id: pick.node.FolderID, name: name(pick.node), kind: 'toBeCommitted' } : null;
}

/** Folders whose children P1 left out of the tree (it only sends the ones the user has opened). */
export function unloadedFolders(nodes: readonly P1FolderNode[]): P1FolderNode[] {
  return openFolders(nodes).map(entry => entry.node)
    .filter(node => (node.ChildNumber ?? 0) > 0 && !node.FolderNodes?.length);
}
