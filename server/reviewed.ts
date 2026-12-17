import { config } from './config.ts';
import { load, save, scan } from './db.ts';
import { FIELDS, graphql, toPr, type Node } from './github.ts';
import type { Reviewed, Run } from './types.ts';

interface MyReview { state: string; submittedAt: string | null }
/** A PR from GitHub with the user's own reviews on it, oldest first. */
export type ReviewedNode = Node & { reviews: { nodes: MyReview[] } };

const MINE = 'reviews(last: 20, author: $me, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { nodes { state submittedAt } }';
const VERDICTS: Record<string, string> = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Asked for changes', COMMENTED: 'Commented', DISMISSED: 'Dismissed' };

/** Builds one line of the list. Returns null for the user's own PRs, for bots, and where no review exists. */
export function toReviewed(node: ReviewedNode, run: Run | null, me: string): Reviewed | null {
  const pr = toPr(node, 'opened', me), mine = node.reviews.nodes;
  if (pr.mine || pr.bot || (!mine.length && !run)) return null;
  // A reply in a thread counts as a "commented" review on GitHub, so it must not hide an earlier approval.
  const verdict = mine.findLast((r) => r.state !== 'COMMENTED') ?? mine.at(-1);
  const at = Math.max(Date.parse(mine.at(-1)?.submittedAt ?? '') || 0, run?.started ?? 0);
  return { id: pr.id, repo: pr.repo, n: pr.n, title: pr.title, author: pr.author, state: pr.state, verdict: verdict ? VERDICTS[verdict.state] ?? 'Reviewed' : 'Not posted', at, report: !!run };
}

interface Page { items: Reviewed[]; next: string | null }
/** The first page as it was last time. GitHub needs seconds for this search, so the list opens with it. */
export const savedReviewed = (): Page | null => load<Page>('reviewed');

/** One page of the PRs the user reviewed, on GitHub or only in Docent. No tokens are used. */
export async function reviewed(after: string | null): Promise<Page> {
  const me = load<string>('me');
  if (!me) throw new Error('Docent is still loading your PRs. Try again in a moment.');
  const runs = new Map(scan<Run>('run:').map(({ value }) => [value.pr, value]));
  const d = await graphql<{ search: { nodes: ReviewedNode[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }>(
    `query ($q: String!, $me: String!, $after: String) { search(type: ISSUE, first: 50, query: $q, after: $after) { pageInfo { hasNextPage endCursor } nodes { ...F ... on PullRequest { ${MINE} } } } } ${FIELDS}`,
    { q: `org:${config.owner} is:pr reviewed-by:${me} -author:${me} -author:app/renovate sort:updated-desc`, me, after });
  const nodes = d.search.nodes.filter((n) => n?.number);
  if (!after) {
    const found = new Set(nodes.map((n) => `${n.repository.name}#${n.number}`));
    nodes.push(...(await Promise.all([...runs.keys()].filter((id) => !found.has(id)).map((id) => one(id, me)))).filter((n) => n !== null));
  }
  const items = nodes.map((n) => toReviewed(n, runs.get(`${n.repository.name}#${n.number}`) ?? null, me)).filter((r) => r !== null);
  const page = { items, next: d.search.pageInfo.hasNextPage ? d.search.pageInfo.endCursor : null };
  if (!after) save('reviewed', page);
  return page;
}

/** Loads one PR that has a Docent report. A PR that cannot be loaded must not break the list. */
async function one(id: string, me: string): Promise<ReviewedNode | null> {
  const [r, n] = id.split('#');
  const d = await graphql<{ repository: { pullRequest: ReviewedNode | null } | null }>(
    `query ($o: String!, $r: String!, $n: Int!, $me: String!) { repository(owner: $o, name: $r) { pullRequest(number: $n) { ...F ${MINE} } } } ${FIELDS}`, { o: config.owner, r, n: Number(n), me }).catch(() => null);
  return d?.repository?.pullRequest ?? null;
}
