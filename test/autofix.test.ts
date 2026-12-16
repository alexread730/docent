import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan, type Health, type Saved } from '../server/autofix.ts';

const ok: Health = { head: 'a1', merged: false, closed: false, conflict: false, pending: false, failed: [], comments: [] };
const none: Saved = { tries: 0, paused: null, done: [], stuck: false, failedSince: null, last: 0 };
const lint = { name: 'lint', url: 'u' }, unit = { name: 'unit', url: 'u' };
const said = (id: string, o = {}) => ({ id, author: 'pat', trusted: true, path: 'a.ts', line: 1, url: 'u', body: 'b', ...o });

test('a healthy PR needs nothing', () => assert.equal(plan(ok, none, 'me', 0).todo, null));

test('a failed check is fixed once for each commit', () => {
  const one = plan({ ...ok, failed: [lint] }, none, 'me', 0);
  assert.deepEqual(one.todo?.failed, [lint]);
  const again = plan({ ...ok, failed: [lint] }, one.next, 'me', 1);
  assert.equal(again.todo, null); assert.equal(again.next.stuck, true);
  assert.ok(plan({ ...ok, head: 'b2', failed: [lint] }, one.next, 'me', 2).todo);
});

test('it waits for running checks, but not forever', () => {
  const h = { ...ok, pending: true, failed: [lint] }, first = plan(h, none, 'me', 1000);
  assert.equal(first.todo, null);
  assert.equal(plan(h, first.next, 'me', 60_000).todo, null);
  assert.ok(plan(h, first.next, 'me', 1000 + 5 * 60_000).todo);
});

test('comments: each once, never mine, never from outsiders', () => {
  const h = { ...ok, comments: [said('1'), said('2', { author: 'me' }), said('3', { trusted: false })] }, one = plan(h, none, 'me', 0);
  assert.deepEqual(one.todo?.comments.map((c) => c.id), ['1']);
  assert.equal(plan({ ...h, head: 'b2' }, one.next, 'me', 0).todo, null);
  assert.ok(plan({ ...h, comments: [said('4')] }, one.next, 'me', 0).todo);
});

test('a comment does not pull in checks that are still running', () => {
  const r = plan({ ...ok, pending: true, failed: [lint], comments: [said('1')] }, none, 'me', 0);
  assert.deepEqual(r.todo?.failed, []);
  assert.ok(!r.next.done.includes('a1:lint'));
});

test('it stops after three fixes in a row, and a green PR starts the count again', () => {
  let s = none;
  for (const head of ['a', 'b', 'c']) { const r = plan({ ...ok, head, failed: [unit] }, s, 'me', 0); assert.ok(r.todo); s = r.next; }
  const stop = plan({ ...ok, head: 'd', failed: [unit] }, s, 'me', 0);
  assert.equal(stop.todo, null); assert.match(stop.next.paused!, /3 fixes/);
  assert.ok(plan({ ...ok, head: 'd', failed: [unit] }, s, 'me', 7 * 3600_000).todo, 'old fixes do not count');
  assert.equal(plan({ ...ok, head: 'e', pending: true }, s, 'me', 0).next.tries, 3);
  assert.equal(plan({ ...ok, head: 'e' }, s, 'me', 0).next.tries, 0);
});

test('a conflict is tried once for each commit', () => {
  const r = plan({ ...ok, conflict: true }, none, 'me', 0);
  assert.equal(r.todo?.conflict, true);
  assert.equal(plan({ ...ok, conflict: true }, r.next, 'me', 0).todo, null);
});
