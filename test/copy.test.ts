import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Pr } from '../server/types.ts';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'docent-copy-')));
after(() => rmSync(root, { recursive: true, force: true }));
// Claude's terminal sets this, and a server started there inherits it.
process.env.GIT_CONFIG_PARAMETERS = "'safe.bareRepository=explicit'";
process.env.DOCENT_REPOS_ROOT = path.join(root, 'own');
process.env.DOCENT_DATA_DIR = path.join(root, 'data');
const { checkout } = await import('../server/copy.ts');

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

test('a PR is checked out and updated when git needs bare repositories to be named', async () => {
  const origin = path.join(root, 'origin'), own = path.join(root, 'own', 'app');
  const push = (text: string) => { writeFileSync(path.join(origin, 'a.txt'), text); git(origin, 'add', '.'); git(origin, 'commit', '-qm', text); git(origin, 'update-ref', 'refs/pull/1/head', 'HEAD'); };
  git(root, 'init', '-q', '-b', 'main', origin); push('one');
  git(root, 'clone', '-q', origin, own);
  mkdirSync(path.join(root, 'data'));
  const pr = { repo: 'app', n: 1, base: 'main', branch: 'feat/x', mine: false } as Pr;

  const dir = await checkout(pr, () => {});
  assert.equal(readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one');
  assert.equal(git(dir, 'branch', '--show-current'), 'feat/x');
  push('two');
  assert.equal(await checkout(pr, () => {}), dir);
  assert.equal(readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'two');
});
