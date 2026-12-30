import { describe, expect, it } from 'vitest';
import { chooseSpecFolder, readFolderLoad, readMonthChoice, roadmapMonth, specFolderCandidates, unloadedFolders, type P1FolderNode } from '@/lib/p1SpecFolder';
import { readP1Link } from '@/lib/eadPilotProducts.server';
import { readP1Spec } from '@/lib/replayWriting';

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
  const pick = (tree: P1FolderNode[], preferNext = false) => chooseSpecFolder(specFolderCandidates(tree, now), preferNext);
  const both = [folder(1, 'Root', [year(2026, [month(10, 'Dec', '202612')]), year(2027, [month(11, 'Jan', '202701')])])];

  it('uses this month first', () => {
    expect(pick(both)).toEqual({ id: 10, name: 'Dec', month: '202612', kind: 'currentMonth' });
  });

  it('uses next month when the AI prefers it', () => {
    expect(pick(both, true)).toEqual({ id: 11, name: 'Jan', month: '202701', kind: 'nextMonth' });
  });

  it('uses next month when this month has no folder', () => {
    expect(pick([year(2027, [month(11, 'Jan', '202701')])])?.id).toBe(11);
  });

  it('keeps this month when next month has no folder, even if next is preferred', () => {
    expect(pick([month(10, 'Dec', '202612')], true)?.id).toBe(10);
  });

  it('picks the folder made for the month over a wider range', () => {
    expect(pick([month(20, 'H2', '202607', '202612'), month(21, 'Dec only', '202612')])?.id).toBe(21);
  });

  it('skips closed folders and regular folders with months', () => {
    expect(pick([
      month(30, 'Closed Dec', '202612', '202612', { FolderStatusID: 2 }),
      { ...month(31, 'Not roadmap', '202612'), TypeID: 0 },
    ])).toBeNull();
  });

  it('falls back to To be committed in this year', () => {
    const tree = [folder(1, 'Root', [
      year(2025, [folder(40, 'To be committed')]),
      year(2026, [month(41, 'Oct', '202610'), folder(42, 'To Be Committed')]),
    ])];
    expect(pick(tree)).toEqual({ id: 42, name: 'To Be Committed', kind: 'toBeCommitted' });
  });

  it('knows the year from a roadmap range above the folder', () => {
    expect(pick([month(50, 'FY', '202601', '202611', { FolderNodes: [folder(51, 'to be committed')] })])?.id).toBe(51);
  });

  it('uses a lone To be committed folder without a year', () => {
    expect(pick([folder(60, 'Backlog', [folder(61, 'To be committed')])])?.id).toBe(61);
  });

  it('finds nothing in an unrelated tree', () => {
    expect(pick([folder(1, 'Root', [folder(2, 'Design')])])).toBeNull();
  });
});

describe('readFolderLoad', () => {
  it('counts specs, open specs and points, nested rows included', () => {
    expect(readFolderLoad({ Data: { ListItems: [
      { 1112: 1, 1131: '3' },
      { 1112: 2, 1131: 2.5, IsClosed: true, children: [{ 1112: 3, 1131: '' }] },
      { Title: 'no id' },
    ] } })).toEqual({ specs: 3, open: 2, points: 5.5 });
    expect(readFolderLoad(undefined)).toEqual({ specs: 0, open: 0, points: 0 });
  });
});

describe('readMonthChoice', () => {
  it('moves to next month only when the AI says so', () => {
    expect(readMonthChoice({ month: 'next', reason: ' December is full. ' })).toEqual({ next: true, reason: 'December is full.' });
    expect(readMonthChoice({ month: 'current' })).toEqual({ next: false });
    expect(readMonthChoice({ month: 'Next' })).toEqual({ next: false });
    expect(readMonthChoice('next')).toEqual({ next: false });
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

describe('readP1Spec', () => {
  it('keeps a filed Spec with its month and reason', () => {
    expect(readP1Spec({ status: 'filed', itemId: 12, projectId: 3, folderId: 4, folderName: 'Dec', month: '202612', reason: 'Full.' }))
      .toEqual({ status: 'filed', itemId: 12, projectId: 3, folderId: 4, folderName: 'Dec', month: '202612', reason: 'Full.' });
    expect(readP1Spec({ status: 'filed', itemId: 12, projectId: 3, folderId: 4, folderName: 'Dec', month: '2026-12' }))
      .toEqual({ status: 'filed', itemId: 12, projectId: 3, folderId: 4, folderName: 'Dec' });
  });

  it('reads filing and refuses a filed Spec without an id', () => {
    expect(readP1Spec({ status: 'filing', since: 5 })).toEqual({ status: 'filing', since: 5 });
    expect(readP1Spec({ status: 'filed', itemId: 0, projectId: 3, folderId: 4, folderName: 'Dec' })).toBeUndefined();
  });
});
