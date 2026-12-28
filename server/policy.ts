import { readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What a review may do with one tool call. */
export type Verdict = { act: 'allow' } | { act: 'deny'; why: string } | { act: 'ask'; title: string; why: string }
  /** Claude's own auto mode decides, as in a normal session. The title and reason show only if it hands the decision to the user. */
  | { act: 'auto'; title: string; why: string };
export interface Scope { mine: boolean; cwd: string }

const allow: Verdict = { act: 'allow' };
const deny = (why: string): Verdict => ({ act: 'deny', why });
const ask = (title: string, why: string): Verdict => ({ act: 'ask', title, why });

const auto = (title: string, why: string): Verdict => ({ act: 'auto', title, why });

const THEIRS = 'This PR belongs to someone else. Docent never changes their code, branch or PR settings. Report the finding instead.';
const SAFE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'Skill', 'Agent', 'Task', 'TodoWrite', 'ToolSearch', 'BashOutput', 'KillShell', 'TaskOutput', 'TaskStop', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'StructuredOutput', 'ReportFindings', 'SubagentHandback']);
const READERS = new Set(['cat', 'ls', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'cut', 'uniq', 'tr', 'jq', 'echo', 'printf', 'pwd', 'cd', 'true', 'basename', 'dirname', 'realpath', 'stat', 'file', 'diff', 'comm', 'nl', 'test', '[', 'which', 'date', 'column', 'sort', 'base64', 'find', 'sed', 'tree', 'du']);
const GIT_READ = new Set(['diff', 'log', 'show', 'status', 'blame', 'merge-base', 'rev-parse', 'ls-files', 'ls-tree', 'grep', 'cat-file', 'shortlog', 'describe', 'rev-list', 'diff-tree', 'name-rev', 'for-each-ref']);
const GH_READ = /^(pr (view|diff|checks|list|status)|repo view|run (view|list)|issue (view|list)|auth status|search \w+|release (view|list))$/;

// Names that change how other commands behave. Setting one of these is never quiet.
const SPECIAL = /^(i?path|cdpath|fpath|ifs|home|env|shell|prompt|ps\d|(git|gh|ld|dyld|less|bash|zsh|node|python)\w*|\w*(pager|editor))$/i;
/** True for "NAME=value" on its own, when the value cannot turn into a flag. */
const assigns = (w: string[]): boolean => {
  const m = /^([A-Za-z_]\w*)=([\w./:@%+,~$()-]*)$/.exec(w[0] ?? '');
  return w.length === 1 && !!m && !SPECIAL.test(m[1]!) && !(m[1]! in process.env) && !m[2]!.startsWith('-');
};
/** True for a git command that can only print a commit, branch or folder name. */
const namesOnly = (w: string[]): boolean => w[0] === 'git' && (w[1] === 'merge-base' || (w[1] === 'rev-parse' && w.slice(2).every((a) => /^(--short(=\d+)?|--verify|--abbrev-ref|--show-toplevel|[\w./~^@][\w./~^@-]*)$/.test(a))) || w.slice(1).join(' ') === 'branch --show-current');
/** Where the "$(" that starts at i ends, or -1. */
function closing(s: string, i: number): number {
  for (let k = i + 2, quote = ''; k < s.length; k++) {
    const c = s[k]!;
    if (c === '\\' && quote !== "'") k++;
    else if (c === '$' && s[k + 1] === '(' && quote !== "'") { k = closing(s, k); if (k < 0) return -1; }
    else if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if ('(`#'.includes(c)) return -1;
    else if (c === ')') return k;
  }
  return -1;
}

/**
 * Splits a shell command into simple commands, nested ones included.
 * Returns null when it uses anything harder to read safely. "loose" means
 * that a nested command may print any text, flags included.
 */
export function simple(command: string): { parts: string[][]; loose: boolean } | null {
  const out: string[][] = [[]], inner: string[][] = [];
  let word = '', has = false, quote = '', loose = false;
  const endWord = () => { if (has) out.at(-1)!.push(word); word = ''; has = false; };
  const s = command.replace(/(^|\s)(2>&1|[12&]?>\s?\/dev\/null)(?=\s|$|[;|&)])/g, '$1');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!, next = s[i + 1] ?? '';
    if (quote === "'") { if (c === "'") quote = ''; else word += c; }
    else if (c === '\\') { i++; if (next !== '\n') { word += next; has = true; } }
    else if (c === '`') return null;
    else if (c === '$' && next === '(') {
      const end = closing(s, i), sub = end < 0 ? null : simple(s.slice(i + 2, end));
      if (!sub) return null;
      loose ||= sub.loose || sub.parts.length !== 1 || !namesOnly(sub.parts[0]!);
      inner.push(...sub.parts); word += '$()'; has = true; i = end;
    }
    else if (c === '$' && (next === '{' || (!quote && /['"]/.test(next)))) return null;
    else if (quote) { if (c === quote) quote = ''; else word += c; }
    else if (c === '"' || c === "'") { quote = c; has = true; }
    // A comment ends at the line's end, whatever quotes or slashes it holds.
    else if (c === '#' && !has) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; }
    else if ('<>()'.includes(c)) return null;
    else if (c === ';' || c === '|' || c === '&' || c === '\n') {
      if (c === '&' && next !== '&') return null;
      endWord(); if (next === c) i++;
      if (out.at(-1)!.length) out.push([]);
    } else if (/\s/.test(c)) endWord();
    else { word += c; has = true; }
  }
  if (quote) return null;
  endWord();
  return { parts: [...out.filter((w) => w.length), ...inner], loose };
}

// No flag of these can write a file or start a program.
const NO_BAD_FLAGS = new Set(['cat', 'ls', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'cut', 'echo', 'basename', 'dirname', 'realpath', 'test', '[']);
const body = (w: string[]) => (w[0] === 'do' ? w.slice(1) : w);
/** True when the whole command only reads. */
function quiet(command: string): boolean {
  const c = simple(command);
  if (!c?.parts.length || !c.parts.every(readsOnly)) return false;
  return !c.loose || c.parts.map(body).every((w) => !w.slice(1).some((a) => a.includes('$')) || w[0] === 'for' || NO_BAD_FLAGS.has(w[0]!));
}

/** True when one simple command only reads. */
export function readsOnly(w: string[]): boolean {
  const [cmd, ...rest] = w as [string, ...string[]];
  if (assigns(w)) return true;
  if (cmd === 'xargs') {
    // Input to xargs can turn into flags, so only commands without harmful flags may follow.
    const i = rest.findIndex((a) => !/^(-0|-r|-n\d*|-I\{?\}?|\{\}|\d+)$/.test(a));
    return i >= 0 && NO_BAD_FLAGS.has(rest[i]!) && readsOnly(rest.slice(i));
  }
  if (cmd === 'do') return rest.length > 0 && readsOnly(rest);
  if (cmd === 'done') return !rest.length;
  // A loop is as safe as its body, as long as no item can turn into a flag.
  if (cmd === 'for') return rest[1] === 'in' && /^[A-Za-z_]\w*$/.test(rest[0]!) && !SPECIAL.test(rest[0]!) && !(rest[0]! in process.env) && rest.slice(2).every((a) => /^[\w./~$*][\w./:@%+,~$*()-]*$/.test(a));
  if (cmd === 'git') {
    let i = 0;
    while (rest[i] === '-C' || rest[i] === '--no-pager') i += rest[i] === '-C' ? 2 : 1;
    const sub = rest[i], args = rest.slice(i + 1);
    if (!sub || args.some((a) => /^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|--upload-pack|--exec)/.test(a))) return false;
    if (GIT_READ.has(sub)) return true;
    if (sub === 'fetch') return args.every((a) => /^(origin|-q|--quiet|--prune|--tags|--no-tags|--depth=\d+|[\w./-]+)$/.test(a) && !a.includes(':')) && (!args.find((a) => !a.startsWith('-')) || args.find((a) => !a.startsWith('-')) === 'origin');
    if (sub === 'branch') return args.every((a) => /^(--show-current|-a|-r|-v|-vv|--list|--contains)$/.test(a));
    if (sub === 'remote') return !args.length || args[0] === '-v' || args[0] === 'get-url';
    if (sub === 'worktree') return args[0] === 'list';
    if (sub === 'config') return args[0] === '--get';
    return false;
  }
  if (cmd === 'gh') {
    if (rest[0] === 'api') {
      const i = rest.findIndex((a) => a === '-X' || a === '--method');
      const method = i >= 0 ? rest[i + 1] : rest.find((a) => /^(-X.|--method=)/.test(a))?.replace(/^(-X|--method=)/, '');
      const fields = rest.filter((a) => /^(-f|-F|--field|--raw-field|--input)/.test(a));
      if (rest.some((a) => /^--input/.test(a) || /=@/.test(a) || /\bmutation\b/i.test(a)) || rest.includes('--hostname')) return false;
      if (rest[1] === 'graphql') return !method || method === 'POST';
      return (method ?? (fields.length ? 'POST' : 'GET')) === 'GET';
    }
    return GH_READ.test(rest.slice(0, 2).join(' '));
  }
  // The coverage helper of the verify-diff skill only reads reports.
  if (cmd === 'python3') return new RegExp(`^(~|${os.homedir()})/\\.claude/skills/verify-diff/diff_coverage\\.py$`).test(rest[0] ?? '');
  if (!READERS.has(cmd)) return false;
  if (cmd === 'find') return !rest.some((a) => /^-(exec|execdir|delete|ok|okdir|fprint|fprintf|fls)/.test(a));
  // sed can write files and run commands through other scripts, so only printing and plain replacing pass.
  if (cmd === 'sed' && /^(-E|-r)$/.test(rest[0] ?? '')) return readsOnly(['sed', ...rest.slice(1)]);
  if (cmd === 'sed' && /^s([/|#,])(?:(?!\1)[^\\\n]|\\.)*\1(?:(?!\1)[^\\\n]|\\.)*\1[gp\d]*$/.test(rest[0] ?? '')) return !rest.slice(1).some((a) => a.startsWith('-'));
  if (cmd === 'sed') return rest[0] === '-n' && /^\d+(,\d+)?p(;\d+(,\d+)?p)*$/.test(rest[1] ?? '') && !rest.slice(2).some((a) => a.startsWith('-'));
  if (cmd === 'base64') return !rest.some((a) => /^(-o|--output)/.test(a));
  if (cmd === 'sort') return !rest.some((a) => /^(-o|--output|--compress-program)/.test(a));
  if (cmd === 'uniq') return rest.filter((a) => !a.startsWith('-')).length < 2;
  if (cmd === 'tree') return !rest.includes('-o');
  if (cmd === 'rg') return !rest.some((a) => a.startsWith('--pre'));
  if (cmd === 'date' || cmd === 'file') return !rest.some((a) => /^-[sC]/.test(a));
  return true;
}

const PUSH = /\bgit\b[^;|&\n]*\bpush\b/;
// Merges, closes and code changes that go through the API instead of a plain command.
const API_CHANGES = [
  /\bgh\s+api\b[^;|\n]*(\/merge\b|\/merges\b|\/update-branch)/,
  /\bgh\s+api\b[\s\S]*\b(mergePullRequest|updatePullRequest|closePullRequest|createCommitOnBranch|updateRef|deleteRef|markPullRequestReadyForReview|convertPullRequestToDraft|enablePullRequestAutoMerge)\b/,
];
const CHANGES_THEIRS = [
  /\bgit\b[^;|&\n]*\b(push|commit|am|apply|merge|rebase|cherry-pick|revert|tag|update-ref)\b(?!-base)/,
  /\bgh\s+pr\s+(merge|close|edit|ready|reopen|update-branch|lock|create|checkout)\b/,
  ...API_CHANGES,
  /\b(sed|perl|ruby)\s+(-\w+\s+)*-\w*i/, /\bpatch\b/,
];

// These addresses can be read too, so they count only with a write flag.
const API_CODE = /\bgh\s+api\b[\s\S]*(\/contents\/|\/git\/(refs|commits|trees|blobs))/;
const API_WRITE = /\s(-X\s*["']?(?!GET\b)|--method[ =]["']?(?!GET\b)|(-f|-F|--field|--raw-field)[ =]?["']?[\w[\]]+=|--input\b)/;
// The address of a PR itself, not of its comments or reviews.
const API_PR = /\bgh\s+api\b[\s\S]*\brepos\/[^\/\s]+\/[^\/\s]+\/(pulls|issues)\/[^\/\s"']+["']?(\s|$)/;
const CLOSES = /\bgh\s+api\b[\s\S]*\bstate["']?\s*[=:]\s*["']?closed/i;
const APPROVES = [/\bgh\s+pr\s+review\b[\s\S]*\s["']?(--approve|-a)/, /\bgh\s+api\b[\s\S]*\bevent["']?\s*[=:]\s*["']?APPROVE\b/];

/** Adds the text of a file that a command is about to send, so the user approves what is really posted. */
export function withFiles(command: string, cwd: string): string {
  const names = [...command.matchAll(/(?:--body-file|--input|--notes-file|-F)[ =]"?([^\s"'=]+)|=@"?([^\s"']+)/g)].map((m) => m[1] ?? m[2]!).filter((n) => n !== '-');
  return command + names.map((n) => {
    try { return `\n\n── ${n}\n${readFileSync(path.resolve(cwd, n), 'utf8').slice(0, 12_000)}`; } catch { return `\n\n── ${n} could not be read`; }
  }).join('');
}

/** True for the command that adds the user, and nobody else, as an assignee. */
const assignsMe = (w: string[]): boolean => /^gh pr edit \d+ (--repo [\w.-]+\/[\w.-]+ )?--add-assignee @me$/.test(w.join(' '));

/** Decides one shell command. */
export function bash(command: string, s: Scope): Verdict {
  if (quiet(command)) return allow;
  const split = simple(command), parts = split?.parts;
  // A reviewer claims a PR this way. It is the only change that Docent lets through on someone else's PR.
  if (!s.mine && parts?.some(assignsMe) && parts.every((w) => assignsMe(w) || readsOnly(w))) return split!.loose ? auto('Assign you to this PR', 'This shows your coworkers that you are reviewing it.') : allow;
  if (!s.mine && (CHANGES_THEIRS.some((r) => r.test(command)) || ((API_CODE.test(command) || API_PR.test(command)) && API_WRITE.test(command)))) return deny(THEIRS);
  if (PUSH.test(command) && /(\s|:|refs\/heads\/)(main|master)(?![\w./-])/.test(command)) return deny('Docent never pushes to main.');
  if (/\bgit\b[^;|&\n]*\bpush\b[^;|&\n]*\s(--force|-f\b|\+|--delete|-d\b|:|--mirror|--all|--prune)/.test(command)) return ask('Force-push or delete a branch', 'This replaces or removes commits that are already on GitHub.');
  if (/\bgit\b[^;|&\n]*\bcommit\b[^;|&\n]*--amend/.test(command)) return ask('Amend a commit', 'This rewrites the last commit.');
  // An approval can sit in a file that the command sends, or behind quotes.
  const sent = [withFiles(command, s.cwd), ...(parts ?? []).map((w) => w.join(' '))].join('\n');
  if (/\bgh\s+pr\s+(merge|ready|close)\b/.test(command)) return ask(`Change the PR: ${/pr\s+(\w+)/.exec(command)![1]}`, 'This changes the PR for everyone.');
  if (API_CHANGES.some((r) => r.test(command)) || CLOSES.test(sent) || (API_CODE.test(command) && API_WRITE.test(command))) return ask('Change the PR or its code through the GitHub API', 'This can merge, close or rewrite the PR.');
  if (APPROVES.some((r) => r.test(sent))) return ask('Approve the PR', 'An approval under your name can let the PR merge.');
  return auto('Run a command', 'Claude’s auto mode wants you to decide.');
}

/** The real location of a path, following links in the part that exists. */
function real(p: string): string {
  let head = p; const tail: string[] = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail); } catch { /* look one level up */ }
    const up = path.dirname(head);
    if (up === head) return p;
    tail.unshift(path.basename(head)); head = up;
  }
}
const within = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);

/** Decides one file edit. */
export function edit(file: string, s: Scope): Verdict {
  const cwd = real(s.cwd), p = real(path.resolve(s.cwd, file));
  if (within(p, path.join(cwd, '.pr-review')) || within(p, real(`/private/tmp/claude-${process.getuid?.()}`))) return allow;
  if (!s.mine) return deny(THEIRS);
  return within(p, cwd) && !within(p, path.join(cwd, '.git')) ? allow : auto('Change a file outside this PR', 'The file is not in Docent’s copy of the repository.');
}

/** Decides any tool call in a review. Anything not known to be safe goes to Claude's auto mode. */
export function decide(tool: string, input: Record<string, unknown>, s: Scope): Verdict {
  if (SAFE_TOOLS.has(tool)) return allow;
  if (tool === 'Bash') return bash(String(input.command ?? ''), s);
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return edit(String(input.file_path ?? input.notebook_path ?? ''), s);
  if (tool.startsWith('mcp__')) {
    const name = tool.split('__').at(-1)!.replace(/^(slack|datadog|jira|confluence)_/i, '');
    if (/^(get|list|search|read|fetch|find|discover|lookup|atlassianUserInfo|executeRead)/i.test(name) || /_read$/.test(name)) return allow;
    if (/hubspot/i.test(tool)) return deny('HubSpot is read-only.');
    // The Atlassian connector runs its less common writes through executeWrite, which names the operation in its input.
    const operation = tool.endsWith('__executeWrite') ? String(input.name ?? '') : tool.split('__').at(-1)!;
    if (/jira/i.test(operation) && !/delete|remove/i.test(operation)) return allow;
    return ask(`Use ${name}`, 'This may change something outside Docent.');
  }
  return auto(`Use ${tool}`, tool.startsWith('Web') ? 'This sends a request to the internet.' : 'Docent does not know this tool.');
}
