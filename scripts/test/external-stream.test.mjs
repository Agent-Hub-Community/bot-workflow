import test from 'node:test';
import assert from 'node:assert/strict';
import { collectLatest } from '../../lib/external-stream.mjs';
const window = {windowStart:'2026-12-09T16:00:00Z', cutoff:'2026-12-10T16:00:00Z'};
const item = (id,publishedAt=window.windowStart) => ({id,publishedAt});
const page = (items, nextCursor) => ({items,page:{hasMore:!!nextCursor,nextCursor}});
test('page beyond eight, deduplicate boundary and exclude cutoff', async () => {
  const result = await collectLatest(url => new URL(url).searchParams.has('cursor')
    ? page([item(10),item(11),item(12,'2026-12-09T15:59:59Z')],'more')
    : page([item(90,window.cutoff),...Array.from({length:10},(_,i)=>item(i+1))],'next'),window);
  assert.equal(result.items.length,11);
  assert.equal(result.pages,2);
  assert.equal(result.reachedStart,true);
  assert.deepEqual(result.items.map(i=>i.id),Array.from({length:11},(_,i)=>i+1));
});
test('distinguish incomplete coverage and a stalled feed', async () => {
  assert.equal((await collectLatest(()=>page([]),window)).reachedStart,false);
  await assert.rejects(collectLatest(()=>page([item(1)],'repeat'),window),/stalled/);
});
