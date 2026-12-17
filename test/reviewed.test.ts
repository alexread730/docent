import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toReviewed, type ReviewedNode } from '../server/reviewed.ts';
import type { Run } from '../server/types.ts';

const node = (reviews: [string, string][], author = 'pat', kind = 'User') => ({
  number: 3, title: 'feat(x): add y', url: 'u', isDraft: false, state: 'MERGED', headRefOid: 'a', headRefName: 'b', baseRefName: 'main', additions: 1, deletions: 1, changedFiles: 1,
  updatedAt: '2026-12-01T00:00:00Z', mergedAt: null, author: { login: author, __typename: kind }, repository: { name: 'r' }, reviews: { nodes: reviews.map(([state, submittedAt]) => ({ state, submittedAt })) },
}) as ReviewedNode;
const run = { pr: 'r#3', started: Date.parse('2026-12-05T00:00:00Z') } as Run;

test('a reply after an approval does not hide the approval', () => {
  const r = toReviewed(node([['APPROVED', '2026-12-01T00:00:00Z'], ['COMMENTED', '2026-12-02T00:00:00Z']]), null, 'me');
  assert.equal(r?.verdict, 'Approved');
  assert.equal(r?.at, Date.parse('2026-12-02T00:00:00Z'));
});

test('the newest verdict wins', () => assert.equal(toReviewed(node([['CHANGES_REQUESTED', '2026-12-01T00:00:00Z'], ['APPROVED', '2026-12-02T00:00:00Z']]), null, 'me')?.verdict, 'Approved'));

test('a Docent review that was never posted is listed as such', () => {
  const r = toReviewed(node([]), run, 'me');
  assert.equal(r?.verdict, 'Not posted'); assert.equal(r?.report, true); assert.equal(r?.at, run.started);
});

test('my own PRs, bots and PRs without a review are left out', () => {
  assert.equal(toReviewed(node([], 'me'), run, 'me'), null);
  assert.equal(toReviewed(node([['APPROVED', '2026-12-01T00:00:00Z']], 'renovate', 'Bot'), null, 'me'), null);
  assert.equal(toReviewed(node([]), null, 'me'), null);
});
