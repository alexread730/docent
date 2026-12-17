import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanTitle, group, reviewOf } from '../server/github.ts';

const node = (number: number, o: object = {}) => ({ number, title: 'x', state: 'OPEN', isDraft: false, url: '', headRefOid: 'a', headRefName: 'b', baseRefName: 'main', additions: 1, deletions: 0, changedFiles: 1, updatedAt: '2026-01-01', mergedAt: null, repository: { name: 'r' }, author: { login: 'pat', __typename: 'User' }, ...o }) as never;
const none = { review: [], assigned: [], mine: [], reviewed: [], merged: [] };
const groups = (r: object) => Object.fromEntries(group({ ...none, ...r }, 'me').map((p) => [p.n, p.group]));

test('PRs land in the right group', () => {
  const bot = { author: { login: 'renovate', __typename: 'Bot' } }, me = { author: { login: 'me', __typename: 'User' } };
  assert.deepEqual(groups({ review: [node(1), node(2, bot)], assigned: [node(3), node(4)], mine: [node(5, me)], reviewed: [node(4)], merged: [node(6, { ...me, state: 'MERGED', mergedAt: '2026-01-02' })] }),
    { 1: 'review', 2: 'bots', 3: 'review', 4: 'reviewed', 5: 'mine', 6: 'archive' });
});
test('a new review request moves a reviewed PR back', () => assert.deepEqual(groups({ review: [node(1)], reviewed: [node(1)] }), { 1: 'review' }));
test('a PR that just closed or merged leaves the open lists', () =>
  assert.deepEqual(groups({ mine: [node(1, { state: 'CLOSED' }), node(2, { state: 'MERGED', mergedAt: '2026-01-02' })] }), { 2: 'archive' }));
test('titles lose the prefix and keep the ticket', () => {
  const t = cleanTitle('feat(x): add a thing [ADC-12]');
  assert.deepEqual([t.title, t.ticket], ['Add a thing', 'ADC-12']);
});
test('the review status follows GitHub, then the reviews, then the state', () => {
  const said = (reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null, ...states: string[]) => ({ reviewDecision, latestOpinionatedReviews: { nodes: states.map((state) => ({ state })) } });
  assert.equal(reviewOf(said('APPROVED', 'APPROVED'), 'open'), 'approved');
  assert.equal(reviewOf(said('CHANGES_REQUESTED'), 'draft'), 'changes');
  assert.equal(reviewOf(said('REVIEW_REQUIRED', 'APPROVED'), 'open'), 'waiting', 'one approval of two is not enough');
  assert.equal(reviewOf(said(null, 'APPROVED', 'APPROVED'), 'open'), 'approved');
  assert.equal(reviewOf(said(null, 'APPROVED', 'CHANGES_REQUESTED'), 'open'), 'changes');
  assert.equal(reviewOf(said(null, 'DISMISSED'), 'open'), 'waiting');
  assert.equal(reviewOf(said('APPROVED'), 'merged'), 'approved');
  assert.equal(reviewOf(said('REVIEW_REQUIRED'), 'merged'), 'none');
});
