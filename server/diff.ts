import type { DiffFile, Role, Row } from './types.ts';

const GENERATED = /(\.generated\.|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|schema\.graphql|schema\.json|ERD\.md)$|\.snap$|\.min\.(js|css)$|(^|\/)(dist|generated-sources)\/)/;
const TEST = /((^|\/)(test|tests|__tests__|e2e|graphql-test|testHelper)\/|\.(test|spec|e2e|stories)\.[jt]sx?$|(Test|IT)\.java$|(^|\/)test_[^/]+\.py$)/;
const CONFIG = /(\.(ya?ml|toml|ini|env|xml|md|json|properties|lock)$|(^|\/)(Dockerfile|Makefile|\.[^/]+)$)/;
const CONTRACT = /(\.(graphqls|gql|graphql|proto|avsc|prisma|sql)$|(^|\/)(model|models|types|dto|input|output)\/|\.(model|args|dto|types)\.ts$|\.d\.ts$)/;
const ENTRY = /(Controller|Resolver|Route|Router|Page|Handler|Listener|Consumer|App)\w*\.\w+$|\.(controller|resolver|handler)\.ts$|(^|\/)(dags|routes|pages)\//;
const DATA = /(Repository|Dao|QueryPlan|Client|Dataloader)\w*\.\w+$|(^|\/)(repository|repositories|prisma|queryplan|sdk)\//;
const LOGIC = /(Service|Transformer|Mapper|Processor|Delegate)\w*\.\w+$|\.service\.ts$|(^|\/)(services?|hooks|lib|utils|components)\//;
const ORDER: Role[] = ['contract', 'entry', 'logic', 'data', 'other', 'config', 'test', 'generated'];

/** Guesses what part a file plays, from its path. */
export function roleOf(p: string): Role {
  if (GENERATED.test(p)) return 'generated';
  if (TEST.test(p)) return 'test';
  if (ENTRY.test(p)) return 'entry';
  if (DATA.test(p)) return 'data';
  if (CONTRACT.test(p)) return 'contract';
  if (LOGIC.test(p)) return 'logic';
  if (CONFIG.test(p)) return 'config';
  return 'other';
}

/** Turns hunks of unified diff text into rows, with a gap row where lines are skipped. */
export function parseRows(lines: string[]): { rows: Row[]; add: number; del: number } {
  const rows: Row[] = [];
  let old = 0, now = 0, add = 0, del = 0, last = 1, oldLeft = 0, nowLeft = 0;
  for (const l of lines) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && oldLeft <= 0 && nowLeft <= 0) {
      old = +h[1]!; now = +h[3]!; oldLeft = +(h[2] ?? 1); nowLeft = +(h[4] ?? 1);
      if (now > last) rows.push(['@', old - (now - last), last, String(now - last)]);
      continue;
    }
    if (oldLeft <= 0 && nowLeft <= 0) continue;
    const text = l.slice(1);
    if (l[0] === '+') { rows.push(['+', 0, now++, text]); add++; nowLeft--; }
    else if (l[0] === '-') { rows.push(['-', old++, 0, text]); del++; oldLeft--; }
    else if (l[0] === '\\') continue;
    else { rows.push([' ', old++, now++, text]); oldLeft--; nowLeft--; }
    last = now;
  }
  return { rows, add, del };
}

/** Parses a whole PR diff. */
export function parseDiff(diff: string): DiffFile[] {
  const files = diff.split(/^diff --git /m).slice(1).map((part): DiffFile => {
    const lines = part.split('\n');
    const at = lines.findIndex((l) => l.startsWith('@@ '));
    const head = lines.slice(0, at < 0 ? undefined : at);
    const field = (p: string) => head.find((l) => l.startsWith(p))?.slice(p.length).replace(/^"|"$/g, '').replace(/\t$/, '');
    const plus = field('+++ '), minus = field('--- ');
    const from = field('rename from ') ?? null;
    const path = field('rename to ') ?? (plus && plus !== '/dev/null' ? plus.slice(2) : minus && minus !== '/dev/null' ? minus.slice(2) : (/ b\/(.+)$/.exec(head[0]!)?.[1] ?? head[0]!));
    const has = (p: string) => head.some((l) => l.startsWith(p));
    const status = has('Binary files') || has('GIT binary') ? 'binary' : has('new file') ? 'new' : has('deleted file') ? 'deleted' : from ? 'renamed' : 'changed';
    return { path, from, status, role: roleOf(path), ...parseRows(at < 0 ? [] : lines.slice(at)) };
  });
  return inReadingOrder(files);
}

/** Sorts files so contracts come first, then entry points, logic, data access, config and tests. */
export const inReadingOrder = (files: DiffFile[]): DiffFile[] =>
  files.map((f, i) => ({ f, i })).sort((a, b) => ORDER.indexOf(a.f.role) - ORDER.indexOf(b.f.role) || a.i - b.i).map((x) => x.f);

const line = (r: Row): string => (r[0] === '@' ? `… ${r[3]} unchanged lines` : `${r[2] || ''}\t${r[0]}${r[3]}`);

/**
 * Writes the diff for Claude. Generated files are left out, tests are listed
 * by name only, and long files are cut, to keep the token count low.
 */
export function forClaude(files: DiffFile[], budget = 140_000): string {
  const out: string[] = [], names: string[] = [];
  for (const f of files) {
    // Small test data files stay in: they hold the sample values the flow map shows.
    const sample = f.role === 'test' && /\.csv$/.test(f.path) && f.rows.length < 60;
    const skip = f.role === 'generated' || (f.role === 'test' && !sample) || f.status === 'binary';
    if (skip || budget <= 0) { names.push(`${f.path} (${budget <= 0 && !skip ? 'not shown, over budget' : f.role}, +${f.add} -${f.del})`); continue; }
    let text = f.rows.filter((r) => !/^(import|package) /.test(r[3])).map(line).join('\n');
    const cap = Math.min(budget, 24_000);
    if (text.length > cap) text = text.slice(0, cap) + '\n… cut here';
    budget -= text.length;
    out.push(`=== ${f.path} (${f.status})\n${text}`);
  }
  return out.join('\n\n') + (names.length ? `\n\n=== Files listed by name only\n${names.join('\n')}` : '');
}

/** The key that identifies a row even after more context is loaded. */
export const rowKey = (r: Row): string => (r[2] ? `n${r[2]}` : `o${r[1]}`);

/** Writes the selected rows and the code around them, marking the selection with ">". */
export function around(f: DiffFile, a: string, b: string, pad = 24): { context: string; selected: string } | null {
  const i = f.rows.findIndex((r) => r[0] !== '@' && rowKey(r) === a), j = f.rows.findIndex((r) => r[0] !== '@' && rowKey(r) === b);
  if (i < 0 || j < i) return null;
  const rows = f.rows.slice(Math.max(0, i - pad), j + pad + 1);
  const from = Math.max(0, i - pad);
  return {
    context: rows.map((r, k) => (from + k >= i && from + k <= j ? '> ' : '  ') + line(r)).join('\n'),
    selected: f.rows.slice(i, j + 1).map((r) => r[0] + r[3]).join('\n'),
  };
}
