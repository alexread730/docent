import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { drop, load, save, scan } from './db.ts';
import { inReadingOrder, parseDiff, parseRows, roleOf } from './diff.ts';
import type { DiffFile, Group, Pr, Review, State } from './types.ts';

const run = promisify(execFile);
let token: string | null = null;

/** Calls GitHub with the gh login. The token stays in memory. */
async function gh(url: string, init: { method?: string; body?: string; accept?: string } = {}, retry = true): Promise<Response> {
  token ??= (await run('gh', ['auth', 'token'])).stdout.trim();
  const res = await fetch(`https://api.github.com${url}`, {
    method: init.method, body: init.body,
    headers: { authorization: `Bearer ${token}`, accept: init.accept ?? 'application/vnd.github+json', 'user-agent': 'docent' },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 && retry) { token = null; return gh(url, init, false); }
  return res;
}

export async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await gh('/graphql', { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (!res.headers.get('content-type')?.includes('json')) throw new Error(`GitHub is not answering (${res.status}).`);
  const json = (await res.json()) as { data?: T; errors?: { message: string }[]; message?: string };
  if (!json.data) throw new Error(`GitHub: ${json.errors?.[0]?.message ?? json.message ?? res.status}`);
  return json.data;
}

/** The reviews on a PR, as GitHub counts them. */
interface Decision { reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null; latestOpinionatedReviews: { nodes: { state: string }[] } }
export interface Node extends Partial<Decision> {
  id: string; number: number; title: string; url: string; isDraft: boolean; state: 'OPEN' | 'MERGED' | 'CLOSED'; headRefOid: string; headRefName: string; baseRefName: string;
  additions: number; deletions: number; changedFiles: number; updatedAt: string; mergedAt: string | null; author: { login: string; __typename: string } | null; repository: { name: string };
}
export const FIELDS = `fragment F on PullRequest { id number title url isDraft state headRefOid headRefName baseRefName additions deletions changedFiles updatedAt mergedAt author { login __typename } repository { name } }`;

const DECISION = 'reviewDecision latestOpinionatedReviews(first: 20) { nodes { state } }';

/** Where a PR stands with its reviewers. */
export function reviewOf(d: Decision, state: State): Review {
  // GitHub gives no decision when the base branch needs no review, for example on a stacked PR. The reviews still count.
  const said = new Set(d.latestOpinionatedReviews.nodes.map((r) => r.state));
  const decision = d.reviewDecision ?? (said.has('CHANGES_REQUESTED') ? 'CHANGES_REQUESTED' : said.has('APPROVED') ? 'APPROVED' : 'REVIEW_REQUIRED');
  if (decision === 'APPROVED') return 'approved';
  if (isOver(state)) return 'none';
  return decision === 'CHANGES_REQUESTED' ? 'changes' : 'waiting';
}
const isOver = (s: State): boolean => s === 'merged' || s === 'closed';

/** Turns a conventional-commit title into a plain sentence and a ticket key. */
export function cleanTitle(raw: string): { title: string; ticket: string | null } {
  const ticket = /\b[A-Z]{2,}-\d+\b/.exec(raw)?.[0] ?? null;
  const t = raw.replace(/^\w+(\([^)]*\))?!?:\s*/, '').replace(/\s*\[[A-Z]+-\d+\]\s*/g, ' ').trim() || raw;
  return { title: t[0]!.toUpperCase() + t.slice(1), ticket };
}

/** Turns GitHub's data into Docent's. */
export const toPr = (n: Node, group: Group, me: string): Pr => {
  const state: State = n.state === 'MERGED' ? 'merged' : n.state === 'CLOSED' ? 'closed' : n.isDraft ? 'draft' : 'open';
  const author = n.author?.login ?? 'ghost';
  return {
    id: `${n.repository.name}#${n.number}`, repo: n.repository.name, n: n.number, ...cleanTitle(n.title), state, author, node: n.id, review: n.latestOpinionatedReviews ? reviewOf(n as Decision, state) : null, mine: author === me,
    bot: n.author?.__typename === 'Bot', group, head: n.headRefOid, branch: n.headRefName, base: n.baseRefName, add: n.additions, del: n.deletions,
    files: n.changedFiles, updated: n.updatedAt, merged: n.mergedAt, url: n.url,
  };
};

/** Sorts search results into sidebar groups. A PR lands in the first group that fits. */
export function group(r: Record<'review' | 'assigned' | 'mine' | 'reviewed' | 'merged', Node[]>, me: string): Pr[] {
  const key = (n: Node) => `${n.repository.name}#${n.number}`;
  const done = new Set(r.reviewed.map(key));
  const out = new Map<string, Pr>();
  const put = (nodes: Node[], g: Group) => {
    for (const n of nodes) if (n?.number && !out.has(key(n))) {
      // GitHub's search lags a few minutes, so a PR that just closed can still show up as open.
      if (n.state === 'CLOSED') continue;
      const p = toPr(n, n.state === 'MERGED' ? 'archive' : g, me); out.set(p.id, p.bot && g === 'review' ? { ...p, group: 'bots' } : p); }
  };
  put(r.review.filter((n) => n.author?.login !== me), 'review');
  put(r.assigned.filter((n) => n.author?.login !== me && !done.has(key(n))), 'review');
  put(r.mine, 'mine');
  put(r.reviewed.filter((n) => n.state === 'OPEN' && n.author?.__typename !== 'Bot'), 'reviewed');
  put([...r.merged, ...r.reviewed.filter((n) => n.state === 'MERGED' && n.author?.__typename !== 'Bot')], 'archive');
  return [...out.values()].sort((a, b) => Number(a.state === 'draft') - Number(b.state === 'draft') || (b.merged ?? b.updated).localeCompare(a.merged ?? a.updated));
}

/** Loads every PR that belongs in the sidebar. Review statuses are slow to load, so syncReviews adds them later. */
export async function syncPrs(): Promise<boolean> {
  const o = `org:${config.owner} is:pr`, week = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const find = async (q: string, n: number) => (await graphql<{ search: { nodes: Node[] } }>(
    `query ($q: String!) { search(type: ISSUE, first: ${n}, query: $q) { nodes { ...F } } } ${FIELDS}`, { q: `${o} ${q} sort:updated-desc` })).search.nodes;
  const [who, review, assigned, mine, merged, reviewedOpen, reviewedMerged] = await Promise.all([
    graphql<{ viewer: { login: string } }>('{ viewer { login } }', {}),
    find('is:open review-requested:@me', 100), find('is:open assignee:@me', 50), find('is:open author:@me', 100),
    find('is:merged author:@me', 50), find('is:open reviewed-by:@me -author:@me', 50), find(`is:merged reviewed-by:@me -author:@me updated:>=${week}`, 50)]);
  const me = who.viewer.login, before = new Map(allPrs().map((p) => [p.id, p]));
  const prs = group({ review, assigned, mine, merged, reviewed: [...reviewedOpen, ...reviewedMerged] }, me).map((p) => { const old = before.get(p.id); return old?.state === p.state ? { ...p, review: old.review ?? null } : p; });
  save('me', me);
  const changed = JSON.stringify(load('prs')) !== JSON.stringify(prs);
  if (changed) save('prs', prs);
  return changed;
}

/** Updates the review status of every PR in the lists. Returns true when one changed. */
export async function syncReviews(): Promise<boolean> {
  const before = new Set(allPrs().map((p) => p.id + p.review));
  // PRs that were opened by link before Docent kept GitHub's id are loaded again once.
  for (const p of load<Pr[]>('opened') ?? []) if (!p.node) await openPr(p.repo, p.n).catch(() => {});
  // The status of a finished PR no longer changes, so it is loaded once.
  const due = allPrs().filter((p) => p.node && !(isOver(p.state) && p.review)), got = new Map<string, Decision>();
  // GitHub answers many small requests much faster than one large one.
  const parts = Array.from({ length: Math.ceil(due.length / 10) }, (_, i) => due.slice(i * 10, i * 10 + 10).map((p) => p.node));
  await Promise.all(parts.map(async (ids) => {
    const d = await graphql<{ nodes: ((Decision & { id: string }) | null)[] }>(`query ($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { id ${DECISION} } } }`, { ids });
    for (const n of d.nodes) if (n?.id) got.set(n.id, n);
  }));
  for (const key of ['prs', 'opened']) {
    const list = load<Pr[]>(key) ?? [];
    save(key, list.map((p) => { const d = got.get(p.node); return d ? { ...p, review: reviewOf(d, p.state) } : p; }));
  }
  return allPrs().some((p) => !before.has(p.id + p.review));
}

/** Sidebar PRs plus the ones opened by link. */
export function allPrs(): Pr[] {
  const prs = load<Pr[]>('prs') ?? [], ids = new Set(prs.map((p) => p.id));
  return [...prs, ...(load<Pr[]>('opened') ?? []).filter((p) => !ids.has(p.id))];
}
export const findPr = (id: string): Pr | undefined => allPrs().find((p) => p.id === id);

/** Opens any PR in the organization by repository and number. */
export async function openPr(repo: string, n: number): Promise<Pr> {
  const known = findPr(`${repo}#${n}`);
  if (known && known.group !== 'opened') return known;
  const d = await graphql<{ repository: { pullRequest: Node | null } | null }>(
    `query ($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { pullRequest(number: $n) { ...F ${DECISION} } } } ${FIELDS}`, { o: config.owner, r: repo, n });
  const node = d.repository?.pullRequest;
  if (!node) throw new Error(`${repo} ${n} was not found in ${config.owner}.`);
  const pr = toPr(node, 'opened', load<string>('me') ?? '');
  save('opened', [pr, ...(load<Pr[]>('opened') ?? []).filter((p) => p.id !== pr.id)].slice(0, 12));
  return pr;
}

/** Searches PR titles across the organization. */
export async function searchPrs(text: string): Promise<Pr[]> {
  const q = `org:${config.owner} is:pr in:title ${text.replace(/[^\w\s.-]/g, ' ')} sort:updated-desc`;
  const d = await graphql<{ search: { nodes: Node[] } }>(`query ($q: String!) { search(type: ISSUE, first: 15, query: $q) { nodes { ...F ... on PullRequest { ${DECISION} } } } } ${FIELDS}`, { q });
  return d.search.nodes.map((n) => toPr(n, 'opened', load<string>('me') ?? ''));
}

const byTicket = new Map<string, { at: number; prs: Pr[] }>();
/** The PRs whose title names one of the Jira keys. The lists already hold most; GitHub is asked for the keys they miss, at most once a minute. */
export async function prsByTicket(keys: string[]): Promise<Pr[]> {
  const known = allPrs().filter((p) => p.ticket && keys.includes(p.ticket)), have = new Set(known.map((p) => p.ticket));
  const due = keys.filter((k) => /^[A-Z][A-Z0-9]+-\d+$/.test(k) && !have.has(k) && Date.now() - (byTicket.get(k)?.at ?? 0) > 60_000);
  if (due.length) {
    const d = await graphql<Record<string, { nodes: Node[] }>>(
      `query { ${due.map((k, i) => `k${i}: search(type: ISSUE, first: 10, query: "org:${config.owner} is:pr in:title ${k}") { nodes { ...F ... on PullRequest { ${DECISION} } } }`).join(' ')} } ${FIELDS}`, {});
    const me = load<string>('me') ?? '';
    due.forEach((k, i) => byTicket.set(k, { at: Date.now(), prs: (d[`k${i}`]?.nodes ?? []).filter((n) => n?.number).map((n) => toPr(n, 'opened', me)).filter((p) => p.ticket === k) }));
  }
  const ids = new Set(known.map((p) => p.id));
  return [...known, ...keys.flatMap((k) => (have.has(k) ? [] : byTicket.get(k)?.prs ?? [])).filter((p) => !ids.has(p.id) && ids.add(p.id))];
}

const busy = new Map<string, Promise<DiffFile[]>>();
/** The PR's files, from the local cache when its head commit has not changed. */
export function files(pr: Pr): Promise<DiffFile[]> {
  const key = `diff:${pr.id}:${pr.head}`;
  const hit = load<DiffFile[]>(key);
  if (hit) return Promise.resolve(hit);
  let p = busy.get(key);
  if (!p) {
    p = fetchFiles(pr).then((f) => {
      for (const old of scan(`diff:${pr.id}:`)) drop(old.key);
      save(key, f);
      return f;
    }).finally(() => busy.delete(key));
    busy.set(key, p);
  }
  return p;
}

async function fetchFiles(pr: Pr): Promise<DiffFile[]> {
  const base = `/repos/${config.owner}/${pr.repo}/pulls/${pr.n}`;
  const res = await gh(base, { accept: 'application/vnd.github.v3.diff' });
  if (res.ok) return parseDiff(await res.text());
  if (res.status !== 406) throw new Error(`GitHub could not send this diff (${res.status}).`);
  // Very large PRs have no single diff, so read them file by file.
  const out: DiffFile[] = [];
  for (let page = 1; page <= 30; page++) {
    const list = (await (await gh(`${base}/files?per_page=100&page=${page}`)).json()) as { filename: string; previous_filename?: string; status: string; patch?: string; additions: number; deletions: number }[];
    for (const f of list) {
      const status = f.status === 'added' ? 'new' : f.status === 'removed' ? 'deleted' : f.status === 'renamed' ? 'renamed' : 'changed';
      out.push({ path: f.filename, from: f.previous_filename ?? null, status, role: roleOf(f.filename), rows: f.patch ? parseRows(f.patch.split('\n')).rows : [], add: f.additions, del: f.deletions });
    }
    if (list.length < 100) break;
  }
  return inReadingOrder(out);
}

/** One whole file at the PR's head commit, for showing unchanged lines. */
export async function fileLines(pr: Pr, path: string): Promise<string[]> {
  const res = await gh(`/repos/${config.owner}/${pr.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${pr.head}`, { accept: 'application/vnd.github.raw+json' });
  if (!res.ok) throw new Error(`GitHub could not send ${path} (${res.status}).`);
  return (await res.text()).split('\n');
}
