import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markOf } from '../server/review.ts';
import type { Run } from '../server/types.ts';

/** A saved run with only the fields that decide its dot. */
const run = (status: Run['status'], unseen?: boolean) => ({ pr: 'r#3', skill: 'verify-diff', status, unseen }) as Run;

test('a review at work has a running dot from the start', () => {
  assert.deepEqual(markOf(run('preparing')), { state: 'running', skill: 'verify-diff' });
  assert.equal(markOf(run('running'))?.state, 'running');
});

test('an approval needs the user', () => assert.equal(markOf(run('waiting'))?.state, 'waiting'));

test('a finished review keeps its dot until the report is opened', () => {
  assert.equal(markOf(run('done', true))?.state, 'done');
  assert.equal(markOf(run('failed', true))?.state, 'failed');
  assert.equal(markOf(run('done', false)), null);
});

test('reviews without the flag, and stopped ones, have no dot', () => {
  assert.equal(markOf(run('done')), null);
  assert.equal(markOf(run('stopped')), null);
});
