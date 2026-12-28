import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerDecisions, markOf, takeBlocks } from '../server/review.ts';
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

const block = (kind: string, value: unknown) => `\`\`\`docent-${kind}\n${JSON.stringify(value)}\n\`\`\``;
const ask = { question: 'Fix it now?', detail: 'It is small.', options: [{ label: 'Fix it', detail: 'One commit', recommended: true }, { label: 'Leave it', recommended: true }] };

test('decisions leave the text, and only one option is recommended', () => {
  const t = takeBlocks(`Report\n${block('findings', [])}\n${block('decisions', [ask])}`);
  assert.equal(t.text, 'Report'); assert.deepEqual(t.findings, []);
  assert.deepEqual(t.decisions?.[0]?.options, [{ label: 'Fix it', detail: 'One commit', recommended: true }, { label: 'Leave it', detail: '', recommended: false }]);
});

test('no block, a broken block, and a question without a choice give no buttons', () => {
  assert.equal(takeBlocks('Report').decisions, null);
  assert.equal(takeBlocks('```docent-decisions\n[{\n```').decisions, null);
  assert.deepEqual(takeBlocks(block('decisions', [null, { question: 'Why?' }, { ...ask, options: [ask.options[0]] }])).decisions, []);
});

test('picked answers become a reply, and the other questions stay open', () => {
  const [a, b] = takeBlocks(block('decisions', [ask, { ...ask, question: 'Post it?' }])).decisions!;
  const r = answerDecisions([a!, b!], [{ id: a!.id, option: 0 }]);
  assert.equal(r.text, 'Fix it now?\n→ Fix it: One commit'); assert.deepEqual(r.left, [b]);
  assert.throws(() => answerDecisions(r.left, [{ id: a!.id, option: 0 }]), /no longer open/);
  assert.throws(() => answerDecisions([b!], [{ id: b!.id, option: 9 }]), /no longer open/);
});
