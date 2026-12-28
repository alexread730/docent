import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelUsage } from '@anthropic-ai/claude-agent-sdk';
import { answerDecisions, applyEdit, editMessage, markOf, newUsage, takeBlocks, unused } from '../server/review.ts';
import type { Pr, Run } from '../server/types.ts';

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

const found = { path: 'a.ts', line: 4, level: 'note', title: 'Name hides a function', detail: 'It returns one.', edits: [{ label: 'Rename the hook', detail: 'To useChartPicker' }, { detail: 'No label' }] };

test('findings keep their usable edits, and one without edits has none', () => {
  const [a, b] = takeBlocks(block('findings', [found, { ...found, edits: 'x' }])).findings!;
  assert.deepEqual(a!.edits, [{ label: 'Rename the hook', detail: 'To useChartPicker' }]); assert.deepEqual(b!.edits, []);
  assert.notEqual(a!.id, b!.id);
});

test('a picked edit names the finding, and Claude can report it as handled', () => {
  const list = takeBlocks(block('findings', [found])).findings!, id = list[0]!.id!;
  const m = editMessage(list, { finding: id, edit: 0 });
  assert.equal(m.said, 'Name hides a function\n→ Rename the hook: To useChartPicker');
  assert.match(m.text, /a\.ts, near line 4/);
  assert.deepEqual(takeBlocks(m.text).handled, [id]);
  assert.deepEqual(takeBlocks('I could not do it.').handled, []);
  assert.throws(() => editMessage(list, { finding: id, edit: 1 }), /no longer open/);
  assert.throws(() => editMessage(list, { finding: 'gone', edit: 0 }), /no longer open/);
});

test('edits never run on another person\'s PR or on a finished one', () => {
  for (const pr of [{ mine: false, state: 'open' }, { mine: true, state: 'merged' }]) assert.throws(() => applyEdit({ id: 'none#1', ...pr } as Pr, { finding: 'x', edit: 0 }, false), /your own open PRs/);
});

const total = (i: number, w: number, o: number, c: number) => ({ inputTokens: i, cacheCreationInputTokens: w, outputTokens: o, cacheReadInputTokens: c }) as ModelUsage;

test('a resumed session records only the tokens since its last total', () => {
  const first = newUsage({}, { opus: total(10, 900, 90, 5000) });
  assert.equal(first.usage.opus!.inputTokens, 1000);
  // The next total comes from a new process, which starts with the saved "seen".
  const next = newUsage(first.seen, { opus: total(12, 1100, 138, 7000), haiku: total(100, 0, 20, 0) });
  assert.deepEqual([next.usage.opus!.inputTokens, next.usage.opus!.cacheReadInputTokens, next.usage.haiku!.inputTokens], [250, 2000, 120]);
  assert.deepEqual(next.seen, { opus: { f: 1250, c: 7000 }, haiku: { f: 120, c: 0 } });
});

test('totals that start again are all new', () => {
  assert.equal(newUsage({ opus: { f: 1000, c: 5000 } }, { opus: total(1, 200, 99, 400) }).usage.opus!.inputTokens, 300);
});

test('only the claude.ai connectors that a review does not use are turned off', () => {
  assert.deepEqual(unused(['claude.ai Atlassian MCP', 'claude.ai Datadog', 'claude.ai monday.com', 'plugin:adc:github'], ['Atlassian MCP']), ['mcp__claude_ai_Datadog', 'mcp__claude_ai_monday_com']);
});
