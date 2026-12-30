import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { load, save } from './db.ts';
import type { Block, Column, Item, ItemType, JiraState } from './types.ts';

const run = promisify(execFile);
/** The name of the Keychain entry that holds the Atlassian API token. Its account is the Atlassian email. */
export const KEYCHAIN = 'docent-jira';
export const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const AC = 'customfield_10049';

let login: { basic: string } | null = null, me: string | null = null;
let state: JiraState = { ready: false, setup: false, note: '' };
export const jiraState = (): JiraState => state;

/** Reads the email and the token from the Keychain. They stay in memory. */
async function auth(): Promise<string> {
  if (login) return login.basic;
  try {
    const [about, token] = await Promise.all([run('security', ['find-generic-password', '-s', KEYCHAIN]), run('security', ['find-generic-password', '-s', KEYCHAIN, '-w'])]);
    const email = /"acct"<blob>="([^"]+)"/.exec(about.stdout)?.[1];
    if (!email || !token.stdout.trim()) throw new Error('empty');
    login = { basic: Buffer.from(`${email}:${token.stdout.trim()}`).toString('base64') };
    return login.basic;
  } catch { throw new Setup(); }
}
/** Docent has no Jira token yet. */
class Setup extends Error { constructor() { super('Docent has no Jira token yet.'); } }

/** Calls Jira. Docent only reads: this sends searches and GET requests, and nothing else. */
async function jira<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://${config.jira}${url}`, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { authorization: `Basic ${await auth()}`, accept: 'application/json', 'content-type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 || res.status === 403) { login = null; me = null; throw new Error(`Jira refused the token (${res.status}). Make a new one and save it again.`); }
  if (!res.ok) throw new Error(`Jira is not answering (${res.status}).`);
  return (await res.json()) as T;
}

interface Status { name: string; statusCategory?: { key: string } }
interface Type { name: string; subtask?: boolean; hierarchyLevel?: number }
export interface Issue {
  key: string;
  fields: { summary: string; status: Status; issuetype: Type; assignee?: { accountId: string; displayName: string } | null;
    parent?: { key: string; fields: { summary: string; status: Status; issuetype: Type } } | null };
}

/** The board column of a status. Jira's category decides, except for the acceptance column, which Jira counts as in progress. */
export function columnOf(s: Status): Column {
  if (/accept/i.test(s.name)) return 'accept';
  const c = s.statusCategory?.key;
  return c === 'done' ? 'done' : c === 'indeterminate' ? 'doing' : 'todo';
}
export const typeOf = (t: Type): ItemType => (t.subtask ? 'task' : (t.hierarchyLevel ?? 0) > 0 ? 'feature' : /bug/i.test(t.name) ? 'bug' : 'story');
/** The repository in a title such as "reports-frontend: add a chart". */
export const repoIn = (title: string): string | null => /^([\w.-]+):\s/.exec(title)?.[1] ?? null;
const hasClone = (repo: string): boolean => existsSync(path.join(config.reposRoot, repo, '.git'));

/** Turns Jira's issues into Docent's items. The Features that the issues name come along, so that each has a page. */
export function toItems(issues: Issue[], account: string, cloned: (repo: string) => boolean = hasClone): Item[] {
  const out = new Map<string, Item>(), features = new Map<string, Item>();
  const make = (key: string, f: { summary: string; status: Status; issuetype: Type }): Item => {
    const repo = repoIn(f.summary);
    return { key, type: typeOf(f.issuetype), title: f.summary, status: f.status.name, column: columnOf(f.status), closed: /^closed$/i.test(f.status.name),
      parent: null, feature: null, assignee: null, mine: false, repo: repo && cloned(repo) ? repo : null, url: `https://${config.jira}/browse/${key}` };
  };
  for (const i of issues) {
    if (out.has(i.key)) continue;
    const item = make(i.key, i.fields), p = i.fields.parent, a = i.fields.assignee;
    item.assignee = a?.displayName ?? null; item.mine = a?.accountId === account;
    if (p && typeOf(p.fields.issuetype) === 'feature') { item.feature = { key: p.key, title: p.fields.summary }; if (!features.has(p.key)) features.set(p.key, make(p.key, p.fields)); }
    else if (p) item.parent = p.key;
    out.set(i.key, item);
  }
  // A Dev Task belongs to the Feature of its Story.
  for (const i of out.values()) if (i.parent) i.feature = out.get(i.parent)?.feature ?? null;
  return [...out.values(), ...[...features.values()].filter((f) => !out.has(f.key))];
}

async function search(jql: string): Promise<Issue[]> {
  const out: Issue[] = [];
  let next: string | undefined;
  do {
    const page: { issues: Issue[]; nextPageToken?: string } = await jira('/rest/api/3/search/jql', { jql, fields: ['summary', 'status', 'issuetype', 'parent', 'assignee'], maxResults: 100, nextPageToken: next });
    out.push(...page.issues); next = page.nextPageToken;
  } while (next && out.length < 500);
  return out;
}

export const allItems = (): Item[] => load<Item[]>('items') ?? [];
export const findItem = (key: string): Item | undefined => allItems().find((i) => i.key === key);

/** Loads your items in the open sprint, and every Dev Task under your Stories. Returns true when the board changed. */
export async function syncItems(): Promise<boolean> {
  const before = JSON.stringify(state);
  try {
    me ??= (await jira<{ accountId: string }>('/rest/api/3/myself')).accountId;
    const mine = await search('sprint in openSprints() AND assignee = currentUser() ORDER BY rank');
    const stories = mine.filter((i) => typeOf(i.fields.issuetype) === 'story').map((i) => i.key).filter((k) => KEY.test(k));
    const tasks = stories.length ? await search(`parent in (${stories.join(',')}) ORDER BY rank`) : [];
    const items = toItems([...mine, ...tasks], me);
    state = { ready: true, setup: false, note: '' };
    const changed = JSON.stringify(allItems()) !== JSON.stringify(items);
    if (changed) save('items', items);
    return changed || before !== JSON.stringify(state);
  } catch (e) {
    // The last board stays on screen, with the reason above it.
    state = { ready: false, setup: e instanceof Setup, note: e instanceof Error ? e.message : String(e) };
    return before !== JSON.stringify(state);
  }
}

interface Adf { type?: string; text?: string; attrs?: { level?: number }; content?: Adf[] }
/** Turns Jira's rich text into plain blocks. Marks such as bold and links are dropped; their text stays. */
export function blocks(doc: Adf | null | undefined): Block[] {
  const out: Block[] = [];
  const text = (n: Adf): string => n.type === 'hardBreak' ? '\n' : n.text ?? (n.content ?? []).map(text).join('');
  const walk = (n: Adf, depth: number): void => {
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') { const t = text(n).trim(); if (t) out.push({ kind: n.type === 'heading' ? 'h' : 'p', depth, text: t }); }
    else if (n.type === 'listItem' || n.type === 'taskItem') {
      const own = (n.content ?? []).filter((c) => !/List$/.test(c.type ?? '')), t = (n.type === 'taskItem' ? text(n) : own.map(text).join(' ')).trim();
      if (t) out.push({ kind: 'li', depth, text: t });
      for (const c of n.content ?? []) if (/List$/.test(c.type ?? '')) walk(c, depth + 1);
    } else for (const c of n.content ?? []) walk(c, depth);
  };
  if (doc) walk(doc, 0);
  return out;
}

const details = new Map<string, { at: number; value: { description: Block[]; criteria: Block[] } }>();
/** The description and the acceptance criteria of one item, read from Jira at most once a minute. */
export async function itemDetail(key: string): Promise<{ description: Block[]; criteria: Block[] }> {
  if (!KEY.test(key)) throw new Error('That is not a Jira key.');
  const hit = details.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const d = await jira<{ fields: Record<string, Adf | null> }>(`/rest/api/3/issue/${key}?fields=description,${AC}`);
  const value = { description: blocks(d.fields.description), criteria: blocks(d.fields[AC]) };
  details.set(key, { at: Date.now(), value });
  return value;
}
