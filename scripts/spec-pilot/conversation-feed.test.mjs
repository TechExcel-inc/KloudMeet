import { test, expect } from 'vitest';
import { groupActivity, activityCaption, reviewCaption, diffTotals } from './conversation-feed.mjs';

const command = (id, turnId='t1') => ({ kind:'command', title:'npm test', turnId, id, exitCode:0 });

test('activity stays beside its message and failures stay visible', () => {
  const rows = groupActivity([command('a'), command('b'), {kind:'message', id:'m', role:'assistant'},
    command('c'), {...command('d'),exitCode:1}, command('e'), command('f','t2'),
    {kind:'approval',id:'ask'}, command('g','t2')]);
  expect(rows.map(x=>x.id)).toEqual(['activity:a','m','activity:c','d','activity:e','activity:f','ask','activity:g']);
  expect(activityCaption(rows[0])).toBe('Ran 2 commands');
  expect(activityCaption(rows[2])).toBe('Ran npm test');
  expect(rows[3].exitCode).toBe(1);
});

test('adjacent browser captures group without mutating history or losing errors', () => {
  const shot = id=>({kind:'browser',id,images:[{id}],turnId:'t1'});
  const first = shot('one');
  const rows = groupActivity([first,shot('two'),{...shot('bad'),status:'failed',detail:'Blocked'},
    shot('four'),{...shot('five'),turnId:'t2'}]);
  expect(rows.map(x=>x.id)).toEqual(['one','bad','four','five']);
  expect(rows[0].images.map(x=>x.id)).toEqual(['one','two']);
  expect(first.images).toHaveLength(1);
});

test('separate command results from missing exit codes and empty reviews', () => {
  const review={title:'Review this turn',tests:[],evidence:[],changes:[]};
  expect(reviewCaption(review)).toBe(review.title);
  review.tests=[{exitCode:0},{exitCode:7},{}];
  expect(reviewCaption(review)).toBe('3 test commands · 1 failed · 1 unverified');
  review.tests=[{exitCode:0}];
  expect(reviewCaption(review)).toBe('1 test command passed');
});

test('diff counts exclude headers and skip possibly clipped patches', () => {
  expect(diffTotals('--- a/foo\n+++ b/foo\n@@ -1 +1,2 @@\n-a\n+b\n+c')).toEqual({added:2,removed:1});
  expect(diffTotals('Binary files differ')).toBeNull();
  expect(diffTotals('@@ -1 +1 @@\n+'+'x'.repeat(12000))).toBeNull();
});

import { describeTool, progressLine } from './tool-activity.mjs';
test('retains tool names, results and duration without serializing inputs or raw payloads', () => {
  const call={type:'mcpToolCall',server:'browser',tool:'check',durationMs:28,arguments:{password:'private'},
    result:{content:[{text:'private'}]}};
  expect(describeTool(call,{kind:'browser',title:'Check page'})).toEqual({
    kind:'browser',title:'Check page',toolName:'browser/check',resultCount:1,durationMs:28,
  });
  expect(describeTool({...call, error:{message:'Login required'}},{}).status).toBe('failed');
  expect(progressLine('Authorization: Bearer private')).toBe('');
  expect(progressLine('Checked the first page')).toBe('Checked the first page');
});
