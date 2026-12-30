import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Issue } from '../server/jira.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'docent-jira-'));
after(() => rmSync(root, { recursive: true, force: true }));
process.env.DOCENT_DATA_DIR = root;
const { blocks, columnOf, repoIn, toItems, typeOf } = await import('../server/jira.ts');

const status = (name: string, key: string) => ({ name, statusCategory: { key } });
const STORY = { name: 'Story' }, TASK = { name: 'Dev Task', subtask: true }, BUG = { name: 'Bug' }, FEATURE = { name: 'Feature', hierarchyLevel: 1 };
const feature = { key: 'ADC-1', fields: { summary: 'Venue types', status: status('In Progress', 'indeterminate'), issuetype: FEATURE } };
const story: Issue = { key: 'ADC-2', fields: { summary: 'User sees venue types', status: status('Ready for Acceptance', 'indeterminate'), issuetype: STORY, assignee: { accountId: 'me', displayName: 'Me' }, parent: feature } };
const task = (key: string, summary: string, who: string, st = status('Done', 'done')): Issue =>
  ({ key, fields: { summary, status: st, issuetype: TASK, assignee: { accountId: who, displayName: who }, parent: { key: 'ADC-2', fields: story.fields } } });

test('a status goes to the column of its Jira category, and acceptance has its own', () => {
  assert.equal(columnOf(status('Open', 'new')), 'todo');
  assert.equal(columnOf(status('In Progress', 'indeterminate')), 'doing');
  assert.equal(columnOf(status('Ready for Acceptance', 'indeterminate')), 'accept');
  assert.equal(columnOf(status('Closed', 'done')), 'done');
  assert.equal(columnOf({ name: 'Odd' }), 'todo');
});

test('the type comes from Jira’s hierarchy, not from the name alone', () => {
  assert.deepEqual([STORY, TASK, BUG, FEATURE, { name: 'Epic', hierarchyLevel: 1 }].map(typeOf), ['story', 'task', 'bug', 'feature', 'feature']);
});

test('the repository is the prefix of the title', () => {
  assert.equal(repoIn('reports-frontend: add a chart'), 'reports-frontend');
  assert.equal(repoIn('More date ranges on the Reporting tab'), null);
  assert.equal(repoIn('Fix: the sort'), 'Fix');
});

test('items carry their Story, their Feature and their owner', () => {
  const items = toItems([story, task('ADC-3', 'app: add it', 'me'), task('ADC-4', 'gone: add it', 'kim', status('Closed', 'done')), story], 'me', (r) => r === 'app');
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.deepEqual(items.map((i) => i.key), ['ADC-2', 'ADC-3', 'ADC-4', 'ADC-1']);
  assert.deepEqual([by['ADC-2']!.type, by['ADC-2']!.column, by['ADC-2']!.feature?.key, by['ADC-2']!.parent], ['story', 'accept', 'ADC-1', null]);
  // A Dev Task belongs to the Feature of its Story, and only a cloned repository counts.
  assert.deepEqual([by['ADC-3']!.parent, by['ADC-3']!.feature?.key, by['ADC-3']!.repo, by['ADC-3']!.mine], ['ADC-2', 'ADC-1', 'app', true]);
  assert.deepEqual([by['ADC-4']!.repo, by['ADC-4']!.mine, by['ADC-4']!.assignee, by['ADC-4']!.closed, by['ADC-4']!.column], [null, false, 'kim', true, 'done']);
  assert.deepEqual([by['ADC-1']!.type, by['ADC-1']!.mine], ['feature', false]);
});

test('a bug with no parent stands alone', () => {
  const [bug] = toItems([{ key: 'ENG-9', fields: { summary: 'app: it fails', status: status('In Progress', 'indeterminate'), issuetype: BUG, assignee: null } }], 'me', () => true);
  assert.deepEqual([bug!.type, bug!.parent, bug!.feature, bug!.assignee, bug!.url], ['bug', null, null, null, 'https://adcellerant.atlassian.net/browse/ENG-9']);
});

test('Jira’s rich text becomes plain blocks', () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const doc = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Goal' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Show ' }, { type: 'text', text: '<b>venues</b>' }, { type: 'hardBreak' }, { type: 'inlineCard' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p('One'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('Inner')] }] }] }, { type: 'listItem', content: [p('Two')] }] },
    { type: 'paragraph', content: [] },
  ] };
  assert.deepEqual(blocks(doc), [
    { kind: 'h', depth: 0, text: 'Goal' }, { kind: 'p', depth: 0, text: 'Show <b>venues</b>' },
    { kind: 'li', depth: 0, text: 'One' }, { kind: 'li', depth: 1, text: 'Inner' }, { kind: 'li', depth: 0, text: 'Two' },
  ]);
  assert.deepEqual(blocks(null), []);
});
