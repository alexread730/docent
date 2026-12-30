import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Workspace } from '../server/cmux.ts';
import type { Pr } from '../server/types.ts';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "docent-cmux it's-")));
after(() => rmSync(root, { recursive: true, force: true }));
process.env.DOCENT_DATA_DIR = root;
const { folder, nameOf, pickGroup, pickWorkspace, quote, sessionState } = await import('../server/cmux.ts');
const { guard, launch, openInCmux, withHook } = await import('../server/terminal.ts');

const pr = { id: 'app#3', repo: 'app', n: 3, mine: true, state: 'open' } as Pr;
const space = (id: string, title: string, dir: string | null, custom: string | null = null): Workspace => ({ id, title, custom_title: custom, current_directory: dir });

test('a workspace is found by its name, then by its folder', () => {
  const renamed = space('b', 'x', folder(pr), 'My review');
  assert.equal(pickWorkspace([renamed, space('a', 'app 3', null)], nameOf(pr), folder(pr))?.id, 'a');
  assert.equal(pickWorkspace([space('c', 'app 33', null), renamed], nameOf(pr), folder(pr))?.id, 'b');
  assert.equal(pickWorkspace([space('c', 'app 33', `${folder(pr)}3`)], nameOf(pr), folder(pr)), null);
});

test('the PRs group is found by its exact name', () => {
  const g = (id: string, name: string) => ({ id, name, window: 'w' });
  assert.equal(pickGroup([g('a', 'PRs old'), g('b', 'PRs')])?.id, 'b');
  assert.equal(pickGroup([g('a', 'prs')]), null);
});

test('only sessions in the folder of the PR count, and one at work makes it busy', () => {
  const s = (cwd: string, status: string) => ({ cwd, status });
  assert.equal(sessionState([s('/prs/app-33', 'busy')], '/prs/app-3'), null);
  assert.equal(sessionState([s('/prs/app-3', 'idle')], '/prs/app-3'), 'idle');
  assert.equal(sessionState([s('/prs/app-3', 'idle'), s('/prs/app-3/web', 'busy')], '/prs/app-3'), 'busy');
  assert.equal(sessionState([s('/prs/app-3', 'some new state')], '/prs/app-3'), 'busy');
});

test('a quoted word reaches the shell unchanged', () => {
  const word = "it's $HOME `x` \"y\"";
  assert.equal(execFileSync('/bin/sh', ['-c', `printf %s ${quote(word)}`], { encoding: 'utf8' }), word);
});

test('Claude starts when the shell does not know its folder, and a claude that is already in PATH goes first', () => {
  const program = (name: string) => { const dir = path.join(root, name), file = path.join(dir, 'claude'); mkdirSync(dir); writeFileSync(file, `#!/bin/sh\nprintf '%s|' ${name} "$@"\n`); chmodSync(file, 0o755); return file; };
  const real = program('real'), first = path.dirname(program('first'));
  const start = (PATH: string) => execFileSync('/bin/sh', ['-c', launch(real, '/verify-diff x')], { env: { PATH }, encoding: 'utf8' });
  assert.equal(start('/usr/bin:/bin'), 'real|--permission-mode|auto|/verify-diff x|');
  assert.equal(start(`${first}:/usr/bin:/bin`), 'first|--permission-mode|auto|/verify-diff x|');
});

test('the hook keeps saved rules and cannot be switched off by them', () => {
  const out = JSON.parse(withHook('{"permissions":{"allow":["Bash(pnpm test)"]},"disableAllHooks":true,"hooks":{}}', '/d', 'app 3'));
  assert.deepEqual(out.permissions, { allow: ['Bash(pnpm test)'] });
  assert.equal(out.disableAllHooks, false);
  assert.ok(out.hooks.PreToolUse.length);
  assert.ok(JSON.parse(withHook('not json', '/d', 'app 3')).hooks.PreToolUse.length);
});

test('the installed hook runs, blocks when it fails, and stays out of git', async () => {
  const dir = path.join(root, 'work'), repo = path.join(root, 'repos', 'app');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', [`--git-dir=${repo}`, ...a], { cwd, encoding: 'utf8' });
  mkdirSync(repo, { recursive: true }); mkdirSync(dir);
  execFileSync('git', ['init', '-q', '--bare', repo]);
  const tree = git(repo, 'write-tree').trim(), commit = git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', '-m', 'x', tree).trim();
  git(repo, 'worktree', 'add', '-q', '--detach', '-f', dir, commit);
  await guard(pr, dir); await guard(pr, dir);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }), '');

  const { command } = JSON.parse(readFileSync(path.join(dir, '.claude/settings.local.json'), 'utf8')).hooks.PreToolUse[0].hooks[0];
  const call = (input: string) => spawnSync('/bin/sh', ['-c', command], { input, encoding: 'utf8' });
  const merge = call(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 3' } }));
  assert.equal(merge.status, 0);
  assert.equal(JSON.parse(merge.stdout).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(call('broken').status, 2);
  assert.equal(spawnSync('/bin/sh', ['-c', command.replace('gate.ts', 'gone.ts')], { input: '{}' }).status, 2);

  writeFileSync(path.join(dir, '.claude/settings.local.json'), '{}');
  execFileSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: dir });
  await assert.rejects(guard(pr, dir), /its own/);
});

test('cmux is only for your own open PRs and the two reviews', async () => {
  await assert.rejects(openInCmux({ ...pr, mine: false }, 'review-branch', false), /own open PRs/);
  await assert.rejects(openInCmux({ ...pr, state: 'merged' }, 'review-branch', false), /own open PRs/);
  await assert.rejects(openInCmux(pr, 'pr-review', false), /does not run/);
});
