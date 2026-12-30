import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Item, Pr } from '../server/types.ts';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'docent-space-')));
const repos = path.join(root, 'repos');
after(() => rmSync(root, { recursive: true, force: true }));
process.env.DOCENT_DATA_DIR = root;
process.env.DOCENT_REPOS_ROOT = repos;
const { COLOR, find, folderFor, folderOf, headsLast, ownPr, parseTrees, pickFolder, spaceName, target, worktreeDir } = await import('../server/workspace.ts');

const item = (x: Partial<Item>): Item => ({ key: 'ADC-7', type: 'task', title: 'app: add it', status: 'Open', column: 'todo', closed: false, parent: null, feature: null, assignee: null, mine: true, repo: 'app', url: '', ...x });
const pr = (x: Partial<Pr>): Pr => ({ id: 'app#3', repo: 'app', n: 3, ticket: 'ADC-7', mine: true, state: 'open', branch: 'feat/it', ...x }) as Pr;

test('each kind of item has its color', () => {
  assert.deepEqual(COLOR, { story: 'Green', task: 'Blue', bug: 'Red', feature: 'Purple' });
});

test('a workspace is named after the key and the repository, or the start of the title', () => {
  assert.equal(spaceName(item({})), 'ADC-7 app');
  assert.equal(spaceName(item({ repo: null, title: 'Short goal' })), 'ADC-7 Short goal');
  assert.equal(spaceName(item({ repo: null, title: 'Reports user can see DOOH impressions by venue type on a report' })), 'ADC-7 Reports user can see DOOH impressions…');
});

test('an item with a repository gets a folder beside the clone, and the others share the Home Repo', () => {
  assert.equal(worktreeDir(item({})), path.join(repos, 'app-ADC-7'));
  assert.equal(worktreeDir(item({ repo: null })), null);
});

test('git’s list of worktrees is read with and without a branch', () => {
  const text = 'worktree /repos/app\nHEAD 1\nbranch refs/heads/main\n\nworktree /repos/app-ADC-7\nHEAD 2\ndetached\n\nworktree /x/y z\nHEAD 3\nbranch refs/heads/feat/it\n';
  assert.deepEqual(parseTrees(text), [{ dir: '/repos/app', branch: 'main' }, { dir: '/repos/app-ADC-7', branch: null }, { dir: '/x/y z', branch: 'feat/it' }]);
  assert.deepEqual(parseTrees(''), []);
});

test('the folder that has the PR’s branch wins, then the item’s own folder', () => {
  const trees = [{ dir: '/repos/app', branch: 'main' }, { dir: '/repos/app-ADC-7', branch: null }, { dir: '/x', branch: 'feat/it' }];
  assert.equal(pickFolder(trees, '/repos/app-ADC-7', 'feat/it'), '/x');
  assert.equal(pickFolder(trees, '/repos/app-ADC-7', 'feat/other'), '/repos/app-ADC-7');
  assert.equal(pickFolder(trees, '/repos/app-ADC-7', null), '/repos/app-ADC-7');
  assert.equal(pickFolder(trees.slice(0, 1), '/repos/app-ADC-7', 'feat/it'), null);
});

test('a review runs on the item’s own open PR of yours', () => {
  const all = [pr({ id: 'a', ticket: 'ADC-8' }), pr({ id: 'b', mine: false }), pr({ id: 'c', state: 'merged' }), pr({ id: 'd', repo: 'other' }), pr({ id: 'e', state: 'draft' })];
  assert.equal(ownPr(item({}), all)?.id, 'e');
  assert.equal(ownPr(item({ repo: 'other' }), all)?.id, 'd');
  // An item with no repository works in the Home Repo, which holds no PR's code.
  assert.equal(ownPr(item({ repo: null }), all), null);
  assert.equal(ownPr(item({ key: 'ADC-9' }), all), null);
});

const space = (id: string, title: string, dir = repos) => ({ id, title, custom_title: null, current_directory: dir });

test('a workspace is found by the key at the start of its name, or by the item’s own folder', () => {
  const all = [space('a', 'other'), space('x', 'ADC-77 Short goal'), space('b', 'ADC-7 - My name'), space('c', 'renamed', path.join(repos, 'app-ADC-7'))];
  assert.equal(find(all, item({ repo: null }))?.id, 'b');
  assert.equal(find(all.slice(0, 2), item({ repo: null })), null);
  assert.equal(find([all[0]!, all[3]!], item({}))?.id, 'c');
});

test('a Dev Task’s terminal goes into the Story’s workspace that you opened, not the group head that cmux made', () => {
  const task = item({ parent: 'ADC-5' }), story = item({ key: 'ADC-5', type: 'story', repo: null, title: 'Ranges' });
  const head = space('head', 'ADC-5 Ranges'), own = space('own', 'ADC-7 app'), mine = space('mine', 'ADC-5 - Date Ranges');
  const groups = [{ id: 'g', name: 'ADC-5 Ranges', window: 'w', anchor_workspace_id: 'head', anchor_workspace_is_generated: true }];
  const all = headsLast([head, own, mine], groups);
  assert.equal(target(all, task, story, 'shell')?.id, 'mine');
  assert.equal(target(all, task, story, 'open')?.id, 'own');
  assert.equal(target([own], task, story, 'shell')?.id, 'own');
  assert.equal(target([], task, story, 'shell'), null);
});

test('Docent adds a worktree beside the clone, and finds it again', async () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }).trim();
  const origin = path.join(root, 'origin.git'), clone = path.join(repos, 'app');
  git(root, 'init', '--quiet', '--bare', origin);
  git(root, 'clone', '--quiet', origin, clone);
  writeFileSync(path.join(clone, 'a.txt'), 'one\n'); git(clone, 'add', '.'); git(clone, 'commit', '--quiet', '-m', 'one'); git(clone, 'push', '--quiet', 'origin', 'main');
  git(clone, 'remote', 'set-head', 'origin', 'main');
  // A coworker pushes the PR's branch, so the clone has no local branch of that name.
  git(clone, 'checkout', '--quiet', '-b', 'feat/it'); writeFileSync(path.join(clone, 'a.txt'), 'two\n'); git(clone, 'commit', '--quiet', '-am', 'two'); git(clone, 'push', '--quiet', 'origin', 'feat/it');
  git(clone, 'checkout', '--quiet', 'main'); git(clone, 'branch', '--quiet', '-D', 'feat/it');

  // No PR yet: the folder starts at the newest main with no branch, and your clone stays on its own.
  assert.deepEqual(await folderOf(item({ key: 'ADC-8' }), null), { dir: path.join(repos, 'app-ADC-8'), made: false });
  assert.equal(existsSync(path.join(repos, 'app-ADC-8')), false);
  const plain = await folderFor(item({ key: 'ADC-8' }), null);
  assert.deepEqual(await folderOf(item({ key: 'ADC-8' }), null), { dir: plain, made: true });
  assert.equal(plain, path.join(repos, 'app-ADC-8'));
  assert.equal(git(plain, 'rev-parse', 'HEAD'), git(clone, 'rev-parse', 'origin/main'));
  assert.equal(git(plain, 'branch', '--show-current'), '');
  assert.equal(git(clone, 'branch', '--show-current'), 'main');
  assert.equal(await folderFor(item({ key: 'ADC-8' }), null), plain);

  // With a PR: the folder has the PR's branch, and it follows the branch on GitHub.
  const own = await folderFor(item({}), pr({}));
  assert.equal(own, path.join(repos, 'app-ADC-7'));
  assert.equal(git(own, 'branch', '--show-current'), 'feat/it');
  assert.equal(git(own, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/it');
  // Another item whose PR uses that branch gets the folder that already has it.
  assert.equal(await folderFor(item({ key: 'ADC-9' }), pr({})), own);
  assert.deepEqual(await folderOf(item({ key: 'ADC-9' }), pr({})), { dir: own, made: true });
  assert.equal(existsSync(path.join(repos, 'app-ADC-9')), false);
  // An item with no repository works in the Home Repo.
  assert.equal(await folderFor(item({ repo: null }), null), repos);
  assert.deepEqual(await folderOf(item({ repo: null }), null), { dir: repos, made: true });
});
