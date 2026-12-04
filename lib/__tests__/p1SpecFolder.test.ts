import { describe, expect, it } from 'vitest';
import { chooseSpecFolder, roadmapMonth, unloadedFolders, type P1FolderNode } from '@/lib/p1SpecFolder';
import { readP1Link } from '@/lib/eadPilotProducts.server';

const month = (id: number, name: string, start: string, end = start, extra: Partial<P1FolderNode> = {}): P1FolderNode =>
  ({ FolderID: id, FolderName: name, TypeID: 30, RoadMapMonthStart: start, RoadMapMonthEnd: end, ...extra });
const folder = (id: number, name: string, children: P1FolderNode[] = [], extra: Partial<P1FolderNode> = {}): P1FolderNode =>
  ({ FolderID: id, FolderName: name, TypeID: 0, FolderNodes: children, ...extra });

const now = new Date(2026, 11, 5); // December 2026

describe('roadmapMonth', () => {
  it('rolls over the year', () => {
    expect(roadmapMonth(now)).toBe('202612');
    expect(roadmapMonth(now, 1)).toBe('202701');
  });
});

describe('chooseSpecFolder', () => {
  const year = (n: number, children: P1FolderNode[]) => folder(n, `Roadmap ${n}`, children);

  it('prefers next month over this month', () => {
    const tree = [folder(1, 'Root', [year(2026, [month(10, 'Dec', '202612')]), year(2027, [month(11, 'Jan', '202701')])])];
    expect(chooseSpecFolder(tree, now)).toEqual({ id: 11, name: 'Jan', month: '202701', kind: 'nextMonth' });
  });

  it('uses this month when next month has no folder', () => {
    const tree = [folder(1, 'Root', [year(2026, [month(10, 'Dec', '202612'), folder(12, 'To be committed')])])];
    expect(chooseSpecFolder(tree, now)).toEqual({ id: 10, name: 'Dec', month: '202612', kind: 'currentMonth' });
  });

  it('picks the folder made for the month over a wider range', () => {
    const tree = [month(20, 'H2', '202607', '202612'), month(21, 'Dec only', '202612')];
    expect(chooseSpecFolder(tree, now)?.id).toBe(21);
  });

  it('skips closed folders and regular folders with months', () => {
    const tree = [
      month(30, 'Closed Jan', '202701', '202701', { FolderStatusID: 2 }),
      { ...month(31, 'Not roadmap', '202701'), TypeID: 0 },
    ];
    expect(chooseSpecFolder(tree, now)).toBeNull();
  });

  it('falls back to To be committed in this year', () => {
    const tree = [folder(1, 'Root', [
      year(2025, [folder(40, 'To be committed')]),
      year(2026, [month(41, 'Oct', '202610'), folder(42, 'To Be Committed')]),
    ])];
    expect(chooseSpecFolder(tree, now)).toEqual({ id: 42, name: 'To Be Committed', kind: 'toBeCommitted' });
  });

  it('knows the year from a roadmap range above the folder', () => {
    const tree = [month(50, 'FY', '202601', '202611', { FolderNodes: [folder(51, 'to be committed')] })];
    expect(chooseSpecFolder(tree, now)?.id).toBe(51);
  });

  it('uses a lone To be committed folder without a year', () => {
    expect(chooseSpecFolder([folder(60, 'Backlog', [folder(61, 'To be committed')])], now)?.id).toBe(61);
  });

  it('finds nothing in an unrelated tree', () => {
    expect(chooseSpecFolder([folder(1, 'Root', [folder(2, 'Design')])], now)).toBeNull();
  });
});

describe('unloadedFolders', () => {
  it('lists open folders whose children P1 did not send', () => {
    const tree = [folder(1, 'Root', [folder(2, 'A', [], { ChildNumber: 3 }), folder(3, 'B', [], { ChildNumber: 2, FolderStatusID: 2 })], { ChildNumber: 2 })];
    expect(unloadedFolders(tree).map(node => node.FolderID)).toEqual([2]);
  });
});

describe('readP1Link', () => {
  it('reads a linked product', () => {
    expect(readP1Link({ p1ServerUrl: 'https://p1.example.com/', p1ProjectId: 7, p1SpaceId: 9 }))
      .toEqual({ server: 'https://p1.example.com', projectId: 7, spaceId: 9 });
    expect(readP1Link({ p1ProjectId: 7, p1SpaceId: 0 })).toEqual({ server: undefined, projectId: 7, spaceId: undefined });
  });

  it('refuses unlinked products and non-HTTPS servers', () => {
    expect(readP1Link({ p1ProjectId: 0 })).toBeNull();
    expect(readP1Link({ name: 'x' })).toBeNull();
    expect(readP1Link({ p1ServerUrl: 'http://p1.example.com', p1ProjectId: 7 })).toBeNull();
  });
});
