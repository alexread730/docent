import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, respond } from '../server/gate.ts';

const bash = (command: string) => check('Bash', { command }, '/tmp/pr').act;

test('the terminal follows the rules for your own PR', () => {
  assert.equal(bash('git status'), 'allow');
  assert.equal(bash('git commit -m x'), 'auto');
  assert.equal(bash('gh pr merge 3'), 'ask');
  assert.equal(bash('git push --force origin feat/x'), 'ask');
  assert.equal(bash('git push origin main'), 'deny');
});

test('Claude cannot remove its own safety check', () => {
  assert.equal(check('Write', { file_path: '/tmp/pr/.claude/settings.local.json' }, '/tmp/pr').act, 'deny');
  assert.equal(check('Edit', { file_path: '.claude/settings.local.json' }, '/tmp/pr').act, 'deny');
  for (const c of ['echo {} > .claude/settings.local.json', 'rm -rf .claude', 'rm -rf ./.claude/', 'git clean -fdx', 'git clean -d -X']) assert.equal(bash(c), 'deny', c);
  assert.notEqual(bash('rm -rf .claude-old'), 'deny');
  assert.notEqual(bash('git clean -n'), 'deny');
});

test('a hook call gets the answer that Claude Code expects', () => {
  const call = (command: string) => respond({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }, '/tmp/pr', 'app 3') as any;
  assert.equal(call('gh pr merge 3').hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(call('pnpm test'), null);
  assert.match((respond({ hook_event_name: 'SessionStart' }, '/tmp/pr', 'app 3') as any).hookSpecificOutput.additionalContext, /app 3/);
  assert.throws(() => respond({ hook_event_name: 'PreToolUse' }, '/tmp/pr', 'app 3'));
});
