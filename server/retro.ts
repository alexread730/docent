import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import type { Pr } from './types.ts';

const LOGS = path.join(os.homedir(), '.claude/projects');
const STEP = 1 << 22;
export interface Past { file: string; hits: number; branch: boolean }

/** Counts how often a log names the PR, and whether the session worked on its branch. */
async function scan(file: string, pr: Pick<Pr, 'repo' | 'n' | 'branch'>, buf: Buffer): Promise<Past> {
  const link = Buffer.from(`${pr.repo}/pull/${pr.n}`), onBranch = Buffer.from(`"gitBranch":${JSON.stringify(pr.branch)}`);
  const keep = Math.max(link.length, onBranch.length) + 1, past: Past = { file, hits: 0, branch: false };
  const f = await open(file);
  try {
    let held = 0;
    for (;;) {
      const { bytesRead } = await f.read(buf, held, STEP - held, null), end = held + bytesRead, last = bytesRead === 0;
      const part = buf.subarray(0, end), limit = last ? end : end - keep;
      // A hit near the end is left for the next part, so it is seen whole and counted once.
      for (let i = part.indexOf(link); i >= 0 && i < limit; i = part.indexOf(link, i + 1)) { const c = part[i + link.length]; if (!(c !== undefined && c >= 48 && c <= 57)) past.hits++; }
      past.branch ||= part.includes(onBranch);
      if (last) return past;
      held = Math.min(keep, end); buf.copyWithin(0, end - held, end);
    }
  } finally { await f.close(); }
}

/** Finds the Claude sessions on this Mac that worked on a PR, best match first. No tokens are used. */
export async function sessionsFor(pr: Pick<Pr, 'repo' | 'n' | 'branch'>, logs = LOGS): Promise<Past[]> {
  const files: string[] = [];
  for (const d of await readdir(logs, { withFileTypes: true }).catch(() => [])) {
    // Docent's own reviews are not the work on the PR.
    if (!d.isDirectory() || d.name.includes('--docent-prs-')) continue;
    for (const f of await readdir(path.join(logs, d.name))) if (f.endsWith('.jsonl')) files.push(path.join(logs, d.name, f));
  }
  const found: Past[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    const buf = Buffer.allocUnsafe(STEP);
    for (let f = files.pop(); f; f = files.pop()) { const p = await scan(f, pr, buf).catch(() => null); if (p && (p.hits || p.branch)) found.push(p); }
  }));
  return found.sort((a, b) => Number(b.branch) - Number(a.branch) || b.hits - a.hits).slice(0, 5);
}

/** The first message of the retro session. It starts with /retro, because only a typed command can start that skill. */
export function retroMessage(pr: Pick<Pr, 'repo' | 'n' | 'url'>, past: Past[]): string {
  return `/retro Look back at the coding sessions behind the merged PR ${pr.url}

${past.length ? `Docent found these session logs, best match first. A log may only mention the PR in passing, so check before you use it:\n${past.map((p) => `- ${p.file}${p.branch ? ' (worked on the PR branch)' : ''}`).join('\n')}` : 'Docent found no session on this Mac that names this PR. Tell me so, and ask which session to use.'}

Before you start, put this session in my "Retros" sidebar section: call mcp__ccd_sidebar__create_section with the name "Retros" (it returns the section I already have), then mcp__ccd_sidebar__move_sessions with "self". Then title this session "Retro: ${pr.repo} ${pr.n}".`;
}

/** Opens a new session in the Claude desktop app with the message filled in. The user sends it. */
export async function openRetro(pr: Pr): Promise<{ sessions: number }> {
  if (pr.state !== 'merged') throw new Error('A retro is for merged PRs.');
  const past = await sessionsFor(pr), own = path.join(config.reposRoot, pr.repo);
  const q = new URLSearchParams({ folder: existsSync(own) ? own : config.reposRoot, q: retroMessage(pr, past) });
  // The app reads %20 as a space, but not "+".
  await promisify(execFile)('/usr/bin/open', [`claude://code/new?${q.toString().replaceAll('+', '%20')}`]);
  return { sessions: past.length };
}
