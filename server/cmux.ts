import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { claudeEnv, config } from './config.ts';
import type { Pr, Terminal } from './types.ts';

const run = promisify(execFile);
const AWAY = 'Start Docent from a cmux tab to use this.';

export const folder = (pr: Pick<Pr, 'repo' | 'n'>): string => path.join(config.dataDir, 'prs', `${pr.repo}-${pr.n}`);
export const nameOf = (pr: Pick<Pr, 'repo' | 'n'>): string => `${pr.repo} ${pr.n}`;
/** Quotes one word for the shell. */
export const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

/** Runs one cmux command. cmux accepts it only from a program that was started in one of its tabs. */
async function cmux(...args: string[]): Promise<string> {
  try { return (await run('cmux', args, { env: { ...process.env, CMUX_QUIET: '1' }, timeout: 10_000 })).stdout.trim(); }
  catch (e) {
    const { code, stderr } = e as { code?: string; stderr?: string };
    throw new Error(code === 'ENOENT' || /access denied|connect|socket/i.test(stderr ?? '') ? AWAY : `cmux: ${stderr?.trim() || 'no answer'}`);
  }
}

export interface Workspace { id: string; title: string; custom_title: string | null; current_directory: string | null; /** The cmux window that holds it. */ window?: string }
/** Finds a workspace by its name. A renamed one is found by its folder, when that folder belongs to it alone. */
export function pickWorkspace(all: Workspace[], name: string, dir: string | null): Workspace | null {
  return all.find((w) => (w.custom_title ?? w.title) === name) ?? (dir ? all.find((w) => w.current_directory === dir) : undefined) ?? null;
}
/** Lists the workspaces of every cmux window. cmux by itself lists only the window that Docent runs in. */
export async function allWorkspaces(): Promise<Workspace[]> {
  const windows: { id: string }[] = JSON.parse(await cmux('--json', 'list-windows'));
  const lists = await Promise.all(windows.map(async (w) => (JSON.parse(await cmux('--json', '--id-format', 'both', 'list-workspaces', '--window', w.id)).workspaces as Workspace[]).map((s) => ({ ...s, window: w.id }))));
  return lists.flat();
}

/** The cmux sidebar group that holds every PR workspace. */
export const GROUP = 'PRs';
export interface Group { id: string; name: string; window: string; anchor_workspace_id?: string; /** cmux made the head itself: nobody opened it to work in. */ anchor_workspace_is_generated?: boolean }
export const pickGroup = (all: Group[]): Group | null => all.find((g) => g.name === GROUP) ?? null;
/** Lists the workspace groups of every cmux window. A group belongs to one window. */
export async function allGroups(): Promise<Group[]> {
  const windows: { id: string }[] = JSON.parse(await cmux('--json', 'list-windows'));
  const lists = await Promise.all(windows.map(async (w) => (JSON.parse(await cmux('--json', '--id-format', 'both', 'workspace-group', 'list', '--window', w.id)).groups as Omit<Group, 'window'>[]).map((g) => ({ ...g, window: w.id }))));
  return lists.flat();
}
/** Finds the PRs group in any window. Makes it in Docent's window when there is none. */
async function prGroup(): Promise<Group> {
  const found = pickGroup(await allGroups());
  if (found) return found;
  await cmux('workspace-group', 'create', '--name', GROUP, '--idempotency-key', 'docent-prs');
  const made = pickGroup(await allGroups());
  if (!made) throw new Error(`cmux did not make the “${GROUP}” group.`);
  return made;
}
const workspaceOf = async (name: string, dir: string | null): Promise<Workspace | null> => pickWorkspace(await allWorkspaces(), name, dir);

export interface Session { cwd: string; status: string }
/** The state of the Claude sessions in a PR's folder: busy when any of them is not idle. */
export function sessionState(all: Session[], dir: string): Terminal['session'] {
  const here = all.filter((s) => s.cwd === dir || s.cwd.startsWith(dir + path.sep));
  return !here.length ? null : here.some((s) => s.status !== 'idle') ? 'busy' : 'idle';
}
/** Every Claude session on this Mac. */
export const allSessions = async (): Promise<Session[]> => JSON.parse((await run(config.claude, ['agents', '--json'], { env: claudeEnv(), timeout: 10_000 })).stdout);
async function sessionOf(pr: Pr): Promise<Terminal['session']> {
  let dir = folder(pr);
  try { dir = realpathSync(dir); } catch { return null; /* no folder, so no session in it */ }
  return sessionState(await allSessions(), dir);
}

/** What cmux and Claude have open for a PR. */
export async function terminal(pr: Pr): Promise<Terminal & { id: string | null; window: string | null }> {
  const [w, session] = await Promise.all([workspaceOf(nameOf(pr), folder(pr)).catch((e: Error) => e), sessionOf(pr)]);
  return w instanceof Error ? { ready: false, note: w.message, open: false, session, id: null, window: null } : { ready: true, note: '', open: !!w, session, id: w?.id ?? null, window: w?.window ?? null };
}

const opening = new Set<string>();
/** Holds a PR's folder while cmux opens it, so that a review in the panel cannot start in between. */
export async function hold<T>(pr: string, job: () => Promise<T>): Promise<T> {
  if (opening.has(pr)) throw new Error('This PR is already opening in cmux.');
  opening.add(pr);
  try { return await job(); } finally { opening.delete(pr); }
}
/**
 * True while a terminal uses the PR's folder. A checkout could replace that folder and its safety check.
 * An open workspace counts by itself, because Claude does not list a session that still waits at its trust question.
 */
export async function inTerminal(pr: Pr): Promise<boolean> {
  if (opening.has(pr.id)) return true;
  const t = await terminal(pr);
  return t.open || t.session !== null;
}
/** Refuses work in the panel on a PR that is open in cmux. Docent opens only the user's own PRs there. */
export async function needFree(pr: Pr): Promise<void> {
  if (pr.mine && (await inTerminal(pr))) throw new Error('This PR is open in cmux. Close its workspace there first, because both use the same folder.');
}

/** Switches to a workspace, and brings its window and cmux itself to the front. */
export async function select(id: string, window: string | null): Promise<void> {
  await cmux('select-workspace', '--workspace', id);
  if (window) await cmux('focus-window', '--window', window);
  // cmux raises its window, but macOS keeps the app that the user clicked in at the front.
  await run('open', ['-a', 'cmux'], { timeout: 10_000 }).catch(() => {});
}
/** The part of a cmux command that names what to run. Without a command, cmux opens a plain shell. */
const running = (command: string | null): string[] => (command === null ? [] : ['--command', command]);
/** Opens a new tab in the workspace, runs a command in it, and shows it. The tabs that are already there stay as they are. */
export const tab = (id: string, dir: string, command: string | null): Promise<string> => cmux('new-surface', '--workspace', id, '--working-directory', dir, ...running(command), '--focus', 'true');
/** Sets the color of a workspace in the cmux sidebar. */
export const paint = (id: string, color: string): Promise<string> => cmux('workspace-action', '--action', 'set-color', '--workspace', id, '--color', color);
/**
 * Makes a sidebar group with this name, once. With `from`, that open workspace becomes the head of the group.
 * With none, cmux makes the head: a new workspace in the folder that carries the group's name.
 */
export async function group(name: string, dir: string, key: string, from: string | null = null): Promise<Group> {
  const found = (await allGroups()).find((g) => g.name === name);
  if (found) return found;
  await cmux('workspace-group', 'create', '--name', name, ...(from ? ['--from', from] : ['--cwd', dir]), '--idempotency-key', key);
  const made = (await allGroups()).find((g) => g.name === name);
  if (!made) throw new Error(`cmux did not make the “${name}” group.`);
  return made;
}
/** Creates a workspace, runs a command in it, and shows it. With a group, it goes to the end of that group. */
export async function open(name: string, dir: string, command: string | null, into: Group | null, color: string | null = null): Promise<void> {
  await cmux('new-workspace', '--name', name, '--cwd', dir, ...running(command), ...(into ? ['--window', into.window, '--group', into.id, '--group-placement', 'end'] : []));
  // cmux lists a new workspace a moment after it is made.
  for (let i = 0; i < 20; i++) {
    const w = await workspaceOf(name, null);
    if (w) { if (color) await paint(w.id, color).catch(() => {}); return void (await select(w.id, w.window ?? null)); }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`cmux opened “${name}”, but Docent could not switch to it.`);
}
/** Creates the PR's workspace at the end of the PRs group, runs a command in it, and shows it. */
export const create = async (pr: Pr, command: string | null): Promise<void> => open(nameOf(pr), folder(pr), command, await prGroup());
