import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { config } from './config.ts';
import { drop, load, save, scan, usage } from './db.ts';
import { allPrs, fileLines, files, findPr, openPr, prsByTicket, searchPrs, syncPrs, syncReviews } from './github.ts';
import { allItems, findItem, itemDetail, jiraState, syncItems } from './jira.ts';
import { folderOf, itemTerminals, openItem, ownPr } from './workspace.ts';
import { explain, makeTour, OverLimit, savedTour } from './guide.ts';
import { anyAutoFix, autoFixes, setAutoFix, watch } from './autofix.ts';
import { openRetro } from './retro.ts';
import { needFree, terminal } from './cmux.ts';
import { openInCmux } from './terminal.ts';
import { reviewed, savedReviewed } from './reviewed.ts';
import { answer, applyEdit, markOf, marks, onRun, recover, reply, savedRun, seen, start, stop, stopAll } from './review.ts';
import type { Note, Pr } from './types.ts';

const WEB = path.join(import.meta.dirname, '../web');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const HOSTS = new Set([`localhost:${config.port}`, `127.0.0.1:${config.port}`]);

/* live updates */
const clients = new Set<ServerResponse>();
const push = (type: string, data: unknown) => { for (const c of clients) c.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
onRun((run) => { push('run', run); push('mark', { pr: run.pr, mark: markOf(run) }); if (run.skill === 'auto-fix') push('auto', autoFixes()); if (run.status !== 'running') push('usage', usage()); });

let notice = '', listed = 0;
let syncing: Promise<void> | null = null, problem: string | null = null, synced = 0;
/** Refreshes the lists, then loads new diffs ahead of time so they open at once. No tokens are used. */
function sync(): Promise<void> {
  return (syncing ??= (async () => {
    try {
      // Jira has its own trouble, such as a missing token. It must not hold up the PRs.
      const board = syncItems().then((c) => { if (c) push('items', sprint()); });
      const changed = await syncPrs();
      synced = Date.now();
      await board;
      if (changed || problem) { problem = null; push('prs', allPrs()); }
      // A missing status is not worth an error message: the next round asks again.
      if (await syncReviews().catch(() => false)) push('prs', allPrs());
      if (Date.now() - listed > 10 * 60_000) { listed = Date.now(); void reviewed(null).catch(() => {}); }
      let note = '';
      await watch(findPr, (t) => { note = t; });
      if (note && note !== notice) push('notice', note); // said once, not every minute
      notice = note; push('auto', autoFixes());
      for (const p of allPrs()) if (!p.bot && (p.group === 'review' || p.group === 'mine' || p.group === 'reviewed')) await files(p).catch(() => {});
    } catch (e) { problem = e instanceof Error ? e.message : String(e); push('problem', problem); }
  })().finally(() => (syncing = null)));
}
setInterval(() => { if (clients.size || anyAutoFix()) void sync(); }, config.syncMs).unref();

/** What the Sprint board shows: the items, and whether Jira answers. */
const sprint = () => ({ items: allItems(), jira: jiraState() });
/** An item with the items under it: the Dev Tasks of a Story, or the Stories and Bugs of a Feature. */
const family = (key: string): string[] => [key, ...allItems().filter((i) => i.parent === key || (i.feature?.key === key && i.type !== 'task')).map((i) => i.key)];

const notesKey = (pr: Pr) => `notes:${pr.id}`;
const need = (id: unknown): Pr => { const p = findPr(String(id)); if (!p) throw new Error('Docent does not know this PR yet.'); return p; };
const SLUG = /^[\w.-]+$/;

type Body = Record<string, any>;
const api: Record<string, (b: Body, req: IncomingMessage, res: ServerResponse) => unknown> = {
  'POST /api/open': (b) => { if (!SLUG.test(b.repo) || !Number.isInteger(b.n)) throw new Error('That is not a PR link.'); return openPr(b.repo, b.n); },
  'POST /api/search': (b) => searchPrs(String(b.text).slice(0, 80)),
  'POST /api/reviewed': (b) => b.saved ? savedReviewed() : reviewed(typeof b.after === 'string' ? b.after : null),
  'POST /api/pr': async (b) => { const p = need(b.id); return { pr: p, files: await files(p), tour: savedTour(p), notes: load<Note[]>(notesKey(p)) ?? [], run: savedRun(p.id) }; },
  'POST /api/lines': (b) => fileLines(need(b.id), String(b.path)),
  'POST /api/tour': async (b) => { const t = await makeTour(need(b.id), !!b.force); push('usage', usage()); return t; },
  'POST /api/explain': async (b, req, res) => {
    const pr = need(b.id), ac = new AbortController();
    res.on('close', () => ac.abort());
    const it = explain(pr, String(b.path), String(b.a), String(b.b), b.qa ?? [], b.q ? String(b.q).slice(0, 2000) : null, !!b.force, ac.signal);
    const first = await it.next(); // errors before the first word still get a proper status
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    if (!first.done) res.write(first.value);
    try { for await (const t of it) res.write(t); } catch (e) { if (!ac.signal.aborted) res.write(`\n\n${e instanceof Error ? e.message : e}`); }
    res.end();
    push('usage', usage());
    return undefined;
  },
  'POST /api/notes': (b) => { const p = need(b.id); if (Array.isArray(b.notes) && b.notes.length) save(notesKey(p), b.notes.slice(0, 200)); else drop(notesKey(p)); return true; },
  'POST /api/autofix': (b) => { setAutoFix(need(b.id), b.on === true); if (b.on) void sync(); return autoFixes(); },
  'POST /api/retro': (b) => openRetro(need(b.id)),
  'POST /api/cmux': (b) => terminal(need(b.id)),
  'POST /api/cmux/open': (b) => openInCmux(need(b.id), typeof b.skill === 'string' ? b.skill : null, !!b.force),
  'POST /api/item': async (b) => {
    const item = findItem(String(b.key)); if (!item) throw new Error('Docent does not know this item yet.');
    // The page still shows the item when Jira or GitHub does not answer.
    const [detail, prs] = await Promise.all([itemDetail(item.key).catch((e: Error) => ({ error: e.message })), prsByTicket(family(item.key)).catch(() => allPrs().filter((p) => family(item.key).includes(p.ticket ?? '')))]);
    // Null when git does not answer: the page then says where the folder goes, with no link.
    return { detail, prs, folder: await folderOf(item, ownPr(item, prs)).catch(() => null) };
  },
  'POST /api/items/cmux': () => itemTerminals(),
  'POST /api/item/open': (b) => openItem(String(b.key), String(b.action ?? 'open'), !!b.force),
  'POST /api/review': async (b) => { const p = need(b.id); await needFree(p); return start(p, String(b.skill), !!b.deep, !!b.force); },
  'POST /api/review/reply': async (b) => { const p = need(b.id); await needFree(p); reply(p, Array.isArray(b.picks) ? b.picks : String(b.text).slice(0, 8000), !!b.force); return true; },
  'POST /api/review/edit': async (b) => { const p = need(b.id); await needFree(p); applyEdit(p, { finding: String(b.finding), edit: Number(b.edit) }, !!b.force); return true; },
  'POST /api/review/answer': (b) => (answer(String(b.id), String(b.approval), b.yes === true, String(b.note ?? '')), true),
  'POST /api/review/seen': (b) => (seen(String(b.id), String(b.run)), true),
  'POST /api/review/stop': (b) => (stop(String(b.id)), true),
  'POST /api/limit': (b) => { const n = Number(b.limit); if (n > 0) save('limit', Math.round(n)); else drop('limit'); push('usage', usage()); return usage(); },
  'POST /api/sync': async () => { await sync(); return true; },
};

async function body(req: IncomingMessage): Promise<Body> {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 4e6) throw new Error('Too large.'); }
  return s ? JSON.parse(s) : {};
}

/** The page carries its first data, so the sidebar paints with the first frame. */
function page(): string {
  const boot = JSON.stringify({ ...sprint(), prs: allPrs(), usage: usage(), auto: autoFixes(), marks: marks(), problem, synced }).replace(/</g, '\\u003c');
  return readFileSync(path.join(WEB, 'index.html'), 'utf8').replace('/*BOOT*/', () => boot);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost'), origin = req.headers.origin;
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader('x-content-type-options', 'nosniff');
  // Only this page may talk to Docent: other sites and rebound host names are refused.
  if (!HOSTS.has(req.headers.host ?? '') || (req.method !== 'GET' && (!origin || !HOSTS.has(origin.replace('http://', '')) || !req.headers['content-type']?.startsWith('application/json')))) return void res.writeHead(403).end();
  try {
    const route = api[`${req.method} ${url.pathname}`];
    if (route) {
      const out = await route(await body(req), req, res);
      if (out !== undefined) res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out));
      return;
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).write(`retry: 1500\n\nevent: marks\ndata: ${JSON.stringify(marks())}\n\n`); // a page that reconnects has missed changes
      clients.add(res); req.on('close', () => clients.delete(res));
      if (Date.now() - synced > 20_000) void sync();
      return;
    }
    if (req.method !== 'GET') return void res.writeHead(404).end();
    const name = path.extname(url.pathname) ? url.pathname : '/index.html', file = path.join(WEB, path.normalize(name));
    if (!file.startsWith(WEB + path.sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache' });
    res.end(name === '/index.html' ? page() : readFileSync(file));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!res.headersSent) res.writeHead(e instanceof OverLimit ? 429 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: message }));
  }
});

recover();
// Old tours and diffs of PRs that left the lists would grow without end.
{ const keep = new Set(allPrs().map((p) => p.id)); for (const pre of ['diff:', 'tour:']) for (const { key } of scan(pre)) if (keep.size && !keep.has(key.slice(5).replace(/:[0-9a-f]+$/, ''))) drop(key); }
server.listen(config.port, '127.0.0.1', () => console.log(`Docent is open at http://localhost:${config.port}`));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stopAll(); process.exit(0); });
