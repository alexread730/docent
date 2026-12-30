import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { allGroups, allSessions, allWorkspaces, group, open, paint, sessionState, select, tab, type Group, type Workspace } from './cmux.ts';
import { config } from './config.ts';
import { prsByTicket } from './github.ts';
import { checkLimit } from './guide.ts';
import { allItems, findItem } from './jira.ts';
import { commandFor } from './review.ts';
import { launch } from './terminal.ts';
import type { Item, ItemType, Pr, Terminal } from './types.ts';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await run('git', args, { cwd, maxBuffer: 16e6, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 300_000 })).stdout.trim();

/** The color of an item's workspace in the cmux sidebar. */
export const COLOR: Record<ItemType, string> = { story: 'Green', task: 'Blue', bug: 'Red', feature: 'Purple' };
/** The reviews that can run in an item's workspace. */
const REVIEWS = ['verify-diff', 'review-branch'];
/** "shell" opens a plain terminal tab in the item's folder. */
export const ACTIONS = ['open', 'shell', 'claude', ...REVIEWS];

const short = (t: string): string => (t.length > 38 ? `${t.slice(0, 37).trimEnd()}…` : t);
/** The name of an item's workspace: its key, then its repository or the start of its title. */
export const spaceName = (i: Pick<Item, 'key' | 'repo' | 'title'>): string => `${i.key} ${i.repo ?? short(i.title)}`;
/** The folder that Docent makes for an item with a repository: a worktree beside your clone. */
export const worktreeDir = (i: Pick<Item, 'key' | 'repo'>): string | null => (i.repo ? path.join(config.reposRoot, `${i.repo}-${i.key}`) : null);

export interface Tree { dir: string; branch: string | null }
/** Reads `git worktree list --porcelain`. */
export function parseTrees(text: string): Tree[] {
  return text.split('\n\n').map((b) => ({ dir: /^worktree (.+)$/m.exec(b)?.[1] ?? '', branch: /^branch refs\/heads\/(.+)$/m.exec(b)?.[1] ?? null })).filter((t) => t.dir);
}
/**
 * Picks the folder for an item's work. The folder that already has the PR's branch comes first,
 * because git allows a branch in one folder only. Then the item's own folder. Null means that one must be made.
 */
export function pickFolder(trees: Tree[], own: string, branch: string | null): string | null {
  return (branch && trees.find((t) => t.branch === branch)?.dir) || trees.find((t) => t.dir === own)?.dir || null;
}

/**
 * The open PR of yours that belongs to the item itself, in the item's repository. Reviews in its workspace run on this PR.
 * A PR in another repository only names the ticket: the item's folder does not hold its code.
 */
export const ownPr = (item: Item, prs: Pr[]): Pr | null =>
  prs.find((p) => p.ticket === item.key && p.mine && (p.state === 'open' || p.state === 'draft') && p.repo === item.repo) ?? null;

/** The folder that an item's work is in, or the folder that Docent will make for it. This makes nothing. An item with no repository works in the Home Repo. */
export async function folderOf(item: Item, pr: Pr | null): Promise<{ dir: string; made: boolean }> {
  const own = worktreeDir(item);
  if (!item.repo || !own) return { dir: config.reposRoot, made: true };
  const found = pickFolder(parseTrees(await git(path.join(config.reposRoot, item.repo), 'worktree', 'list', '--porcelain')), own, pr?.branch ?? null);
  return found && existsSync(found) ? { dir: found, made: true } : { dir: own, made: false };
}

/** Returns the folder for an item, and makes its worktree when there is none. */
export async function folderFor(item: Item, pr: Pr | null): Promise<string> {
  const { dir: own, made } = await folderOf(item, pr);
  if (made) return own;
  const clone = path.join(config.reposRoot, item.repo!);
  if (existsSync(own)) throw new Error(`${own} exists, but it is not a worktree of ${item.repo}. Move it away first.`);
  await git(clone, 'worktree', 'prune');
  if (pr) {
    await git(clone, 'fetch', '--quiet', 'origin', pr.branch);
    const local = await git(clone, 'rev-parse', '--verify', '--quiet', `refs/heads/${pr.branch}`).catch(() => '');
    await git(clone, 'worktree', 'add', '--quiet', ...(local ? [own, pr.branch] : ['--track', '-b', pr.branch, own, `origin/${pr.branch}`]));
  } else {
    // No branch yet: the session names it by the house rule, so Docent starts from the newest main with none.
    const main = (await git(clone, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => 'origin/main')).replace(/^origin\//, '');
    await git(clone, 'fetch', '--quiet', 'origin', main);
    await git(clone, 'worktree', 'add', '--quiet', '--detach', own, `origin/${main}`);
  }
  return own;
}

/**
 * Finds an item's workspace: one whose name starts with the item's key, so that you can rename the rest, or one in the item's own folder.
 * A workspace in the Home Repo is found by its name only, because many items share that folder.
 */
export function find(all: Workspace[], item: Pick<Item, 'key' | 'repo'>): Workspace | null {
  const dir = worktreeDir(item), named = new RegExp(`^${item.key}(?!\\w)`);
  return all.find((w) => named.test(w.custom_title ?? w.title)) ?? (dir ? all.find((w) => w.current_directory === dir) : undefined) ?? null;
}
/** Puts the group heads that cmux made at the end, so that a workspace you opened for the same item is found first. */
export function headsLast(all: Workspace[], groups: Group[]): Workspace[] {
  const heads = new Set(groups.filter((g) => g.anchor_workspace_is_generated).map((g) => g.anchor_workspace_id));
  return [...all.filter((w) => !heads.has(w.id)), ...all.filter((w) => heads.has(w.id))];
}
const listed = async (): Promise<Workspace[]> => { const [all, groups] = await Promise.all([allWorkspaces(), allGroups().catch(() => [])]); return headsLast(all, groups); };
/** Where an action goes. A terminal for a Dev Task goes into the open workspace of its Story first, and the rest into the item's own. */
export const target = (all: Workspace[], item: Item, story: Item | undefined, action: string): Workspace | null =>
  (action === 'shell' && story ? find(all, story) : null) ?? find(all, item);
const sessionIn = (w: Workspace | null, sessions: { cwd: string; status: string }[]): Terminal['session'] =>
  w?.current_directory && w.current_directory !== config.reposRoot ? sessionState(sessions, w.current_directory) : null;

/** What cmux has open for each item, by key. One round of questions to cmux and Claude answers for the whole board. */
export async function itemTerminals(): Promise<{ ready: boolean; note: string; open: Record<string, { session: Terminal['session'] }> }> {
  const [all, sessions] = await Promise.all([listed().catch((e: Error) => e), allSessions().catch(() => [])]);
  if (all instanceof Error) return { ready: false, note: all.message, open: {} };
  const open: Record<string, { session: Terminal['session'] }> = {};
  for (const i of allItems()) { const w = find(all, i); if (w) open[i.key] = { session: sessionIn(w, sessions) }; }
  return { ready: true, note: '', open };
}

const opening = new Set<string>();
/** The message that starts Claude on an item with nothing to review yet. */
const BRIEF = (i: Item) => `Read Jira ticket ${i.key}, its parent and its children. Then tell me in a few lines what this ${i.type === 'task' ? 'Dev Task' : i.type} asks for, and wait for my instructions.`;

/**
 * Shows an item's workspace in cmux, and makes it when there is none. "claude" and the reviews open a new tab with a new Claude session.
 * "shell" opens a new tab with a plain terminal in the item's folder. The tab goes into the open workspace of its Story, or into the item's own.
 * A Story opens as one workspace. A Dev Task goes into the group of its Story, which cmux makes at that time. Returns a message for the user.
 */
export async function openItem(key: string, action: string, force: boolean): Promise<{ note: string }> {
  const item = findItem(key);
  if (!item) throw new Error('Docent does not know this item yet.');
  if (!ACTIONS.includes(action)) throw new Error('That does not run in cmux.');
  if (opening.has(key)) throw new Error('This item is already opening in cmux.');
  opening.add(key);
  try {
    const review = REVIEWS.includes(action), pr = ownPr(item, await prsByTicket([key]).catch(() => []));
    if (review && !pr) throw new Error('This item has no open PR of yours to review.');
    const claude = review || action === 'claude';
    if (claude) checkLimit(force);
    const all = await listed(), story = item.parent ? findItem(item.parent) : undefined;
    const had = target(all, item, story, action);
    const dir = await folderFor(item, pr);
    const start = !claude ? null : launch(config.claude, review ? commandFor(pr!, action) : BRIEF(item));
    const said = review ? `Started ${action} in cmux.` : action === 'claude' ? 'Started Claude in cmux.' : had ? (action === 'shell' ? 'Opened a terminal in the workspace in cmux.' : 'Switched to the workspace in cmux.') : `Opened ${spaceName(item)} in cmux.`;
    if (had) { if (action !== 'open') await tab(had.id, dir, start); await select(had.id, had.window ?? null); return { note: said }; }
    const name = spaceName(item);
    // A Story opens as a plain workspace. It becomes the head of a group when the first of its Dev Tasks opens.
    let into = null;
    if (story) {
      into = await group(spaceName(story), config.reposRoot, `docent-${story.key}`, find(all, story)?.id ?? null);
      if (into.anchor_workspace_id) await paint(into.anchor_workspace_id, COLOR.story).catch(() => {});
    }
    await open(name, dir, start, into, COLOR[item.type]);
    return { note: said };
  } finally { opening.delete(key); }
}
