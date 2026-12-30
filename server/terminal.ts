import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { create, folder, hold, nameOf, quote, select, tab, terminal } from './cmux.ts';
import { config } from './config.ts';
import { checkout } from './copy.ts';
import { SETTINGS } from './gate.ts';
import { checkLimit } from './guide.ts';
import { commandFor, isBusy, stop } from './review.ts';
import type { Pr } from './types.ts';

/** The reviews that can run in cmux. */
const IN_CMUX = ['verify-diff', 'review-branch'];
/** Asks for a plain shell on the PR's branch in place of a review. */
export const SHELL = 'terminal';

/**
 * The shell command that starts Claude with a message. It keeps the plain name, because cmux puts its own `claude`
 * first in PATH to follow the session. Claude's folder goes last, for shells that do not have it.
 */
export const launch = (claude: string, message: string): string => `PATH="$PATH":${quote(path.dirname(claude))} claude --permission-mode auto ${quote(message)}`;

/** Adds Docent's hook to the settings of a folder. The rules that the user saved there stay. */
export function withHook(old: string | null, dir: string, pr: string): string {
  let kept: Record<string, unknown> = {};
  try { const o = JSON.parse(old ?? ''); if (o && typeof o === 'object' && !Array.isArray(o)) kept = o; } catch { /* a broken file is replaced */ }
  // Exit code 2 is the only failure that blocks a tool call, so every failure becomes 2.
  const command = `${[process.execPath, path.join(import.meta.dirname, 'gate.ts'), dir, pr].map(quote).join(' ')} || exit 2`;
  const hooks = [{ hooks: [{ type: 'command', command, timeout: 60 }] }];
  return `${JSON.stringify({ ...kept, disableAllHooks: false, hooks: { PreToolUse: hooks, SessionStart: hooks } }, null, 2)}\n`;
}

/** Puts the safety check into a PR's folder, out of sight of git. It holds after cmux restarts, also when Docent is closed. */
export async function guard(pr: Pr, dir: string): Promise<void> {
  const tracked = (await promisify(execFile)('git', ['ls-files', '--', SETTINGS], { cwd: dir })).stdout.trim();
  if (tracked) throw new Error(`This repository has its own ${SETTINGS}, so Docent cannot add its safety check. Use the Review menu.`);
  const info = path.join(config.dataDir, 'repos', pr.repo, 'info'), exclude = path.join(info, 'exclude'), line = `/${SETTINGS}`;
  const now = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  mkdirSync(info, { recursive: true });
  if (!now.split('\n').includes(line)) writeFileSync(exclude, `${now}${now && !now.endsWith('\n') ? '\n' : ''}${line}\n`);
  const file = path.join(dir, SETTINGS);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, withHook(existsSync(file) ? readFileSync(file, 'utf8') : null, dir, nameOf(pr)));
}

/** Shows a PR's session in cmux, and starts a review or a plain shell there when one is named. Returns a message for the user. */
export async function openInCmux(pr: Pr, skill: string | null, force: boolean): Promise<{ note: string }> {
  if (!pr.mine || (pr.state !== 'open' && pr.state !== 'draft')) throw new Error('Reviews in cmux work only on your own open PRs.');
  if (skill !== null && skill !== SHELL && !IN_CMUX.includes(skill)) throw new Error('That review does not run in cmux.');
  return hold(pr.id, async () => {
    const t = await terminal(pr);
    if (!t.ready) throw new Error(t.note);
    if (!skill) { if (!t.id) throw new Error('This PR has no session in cmux.'); await select(t.id, t.window); return { note: 'Switched to the session in cmux.' }; }
    if (isBusy(pr.id)) throw new Error('A review is still running in Docent. Wait for it, or stop it first.');
    const shell = skill === SHELL;
    if (!shell && t.session === 'busy') throw new Error('Claude is still working on this PR. Wait for it in the terminal.');
    if (!t.id && t.session) throw new Error('Claude is open on this PR outside cmux. Close that session first.');
    if (!shell) checkLimit(force);
    const start = shell ? null : launch(config.claude, commandFor(pr, skill));
    // Each review gets its own Claude session, so the report of an earlier one stays in its tab.
    if (t.id) { await guard(pr, folder(pr)); await tab(t.id, folder(pr), start); await select(t.id, t.window); }
    else {
      stop(pr.id); // a finished review in the panel may still hold a session in this folder
      const dir = await checkout(pr, () => {});
      await guard(pr, dir);
      await create(pr, start);
    }
    return { note: shell ? `Opened a terminal on ${pr.branch} in cmux.` : `Started ${skill} in cmux.` };
  });
}
