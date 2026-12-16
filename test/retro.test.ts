import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { retroMessage, sessionsFor } from '../server/retro.ts';

const pr = { repo: 'api', n: 71, branch: 'feat/x', url: 'https://github.com/AdCellerant/api/pull/71' };

test('finds the sessions behind a PR, branch sessions first', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'retro-'));
  try {
    for (const d of ['p', 'x--docent-prs-api-71']) mkdirSync(path.join(dir, d));
    const put = (f: string, s: string) => writeFileSync(path.join(dir, f), s);
    put('p/talks.jsonl', 'api/pull/71 '.repeat(5));
    put('p/works.jsonl', '{"gitBranch":"feat/x"} api/pull/71"');
    put('p/other.jsonl', 'api/pull/710 api/pull/7');
    put('x--docent-prs-api-71/review.jsonl', 'api/pull/71');
    // This link sits across the edge of two reads, and must count once.
    put('p/edge.jsonl', ' '.repeat((1 << 22) - 5) + 'api/pull/71 ' + ' '.repeat(50));
    const got = (await sessionsFor(pr, dir)).map((s) => [path.basename(s.file), s.hits, s.branch]);
    assert.deepEqual(got, [['works.jsonl', 1, true], ['talks.jsonl', 5, false], ['edge.jsonl', 1, false]]);
  } finally { rmSync(dir, { recursive: true }); }
});

test('the message starts the skill and names the section', () => {
  const m = retroMessage(pr, [{ file: '/a.jsonl', hits: 1, branch: true }]);
  assert.ok(m.startsWith('/retro ') && m.includes('/a.jsonl') && m.includes('"Retros"'));
  assert.match(retroMessage(pr, []), /no session on this Mac/);
});
