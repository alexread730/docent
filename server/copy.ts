import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import type { Pr } from './types.ts';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await run('git', args, { cwd, maxBuffer: 64e6, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 300_000 })).stdout.trim();
/** Runs git in a shared copy. Naming the copy keeps git working when safe.bareRepository is "explicit", as it is in Claude's terminal. */
const inCopy = (repo: string, ...args: string[]) => git(repo, `--git-dir=${repo}`, ...args);

const busy = new Map<string, Promise<unknown>>();
/** Runs one job at a time for each repository, because they share one copy. */
function inTurn<T>(repo: string, job: () => Promise<T>): Promise<T> {
  const p = (busy.get(repo) ?? Promise.resolve()).catch(() => {}).then(job);
  busy.set(repo, p);
  return p;
}

/** True when the folder has edits that were never committed or pushed. */
async function hasWork(dir: string, pr: Pr): Promise<boolean> {
  if (await git(dir, 'status', '--porcelain', '--untracked-files=no')) return true;
  return (await git(dir, 'rev-list', '--count', 'HEAD', `^refs/docent/${pr.n}`).catch(() => '0')) !== '0';
}

/**
 * Prepares a folder with the PR checked out, in Docent's own copy of the
 * repository. Your clones are only read. Someone else's PR gets a folder
 * whose push address does not exist. With "clean", leftover work is an error.
 */
export function checkout(pr: Pr, say: (text: string) => void, clean = false): Promise<string> {
  return inTurn(pr.repo, async () => {
    const repo = path.join(config.dataDir, 'repos', pr.repo), dir = path.join(config.dataDir, 'prs', `${pr.repo}-${pr.n}`);
    if (!existsSync(path.join(repo, 'HEAD'))) {
      say('Copying the repository. This happens once.');
      mkdirSync(path.dirname(repo), { recursive: true });
      const own = path.join(config.reposRoot, pr.repo), remote = `git@github.com:${config.owner}/${pr.repo}.git`;
      const url = existsSync(path.join(own, '.git')) ? await git(own, 'remote', 'get-url', 'origin').catch(() => remote) : remote;
      await git(config.dataDir, 'clone', '--bare', '--quiet', existsSync(path.join(own, '.git')) ? own : url, repo);
      await inCopy(repo, 'remote', 'set-url', 'origin', url);
      await inCopy(repo, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
      await inCopy(repo, 'config', 'extensions.worktreeConfig', 'true');
      // Per-folder settings are on, so "bare" must apply to the shared copy only.
      await inCopy(repo, 'config', '--worktree', 'core.bare', 'true');
      await inCopy(repo, 'config', '--local', '--unset', 'core.bare');
      await inCopy(repo, 'config', 'core.hooksPath', '/dev/null');
      // A bare copy brings the local branches along. Docent makes its own.
      for (const b of (await inCopy(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads')).split('\n').filter(Boolean)) await inCopy(repo, 'update-ref', '-d', b);
    }
    say('Getting the latest commits.');
    await inCopy(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${pr.base}:refs/remotes/origin/${pr.base}`, `+refs/pull/${pr.n}/head:refs/docent/${pr.n}`);
    const now = await inCopy(repo, 'rev-parse', `refs/docent/${pr.n}`);
    if (existsSync(dir)) {
      if (pr.mine && (await hasWork(dir, pr))) {
        // Auto-fix pushes by itself, so it must not carry along work the user has not seen.
        if (clean) throw new Error(`Docent’s copy has changes from an earlier review that are not on GitHub. Push or remove them first: ${dir}`);
        say('Keeping the changes from your last run.'); return dir; }
      if ((await git(dir, 'rev-parse', 'HEAD')) === now) { await git(dir, 'reset', '--hard', '--quiet', now); return dir; }
    }
    if (existsSync(dir)) await inCopy(repo, 'worktree', 'remove', '--force', dir);
    await inCopy(repo, 'worktree', 'prune');
    await inCopy(repo, 'worktree', 'add', '--quiet', '-B', pr.branch, dir, now);
    await inCopy(repo, 'update-ref', `refs/remotes/origin/${pr.branch}`, now);
    await git(dir, 'branch', '--quiet', `--set-upstream-to=origin/${pr.branch}`);
    if (!pr.mine) await git(dir, 'config', '--worktree', 'remote.origin.pushurl', 'disabled://docent-never-pushes-here');
    return dir;
  });
}
