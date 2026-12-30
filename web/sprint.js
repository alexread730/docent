import { $, $$, ask, call, cap, esc, oops, S, status } from '/lib.js';
import { close, dot } from '/review.js';

const TYPE = { story: ['S', 'Story'], task: ['T', 'Dev Task'], bug: ['B', 'Bug'], feature: ['F', 'Feature'] };
const COLS = [['todo', 'To Do'], ['doing', 'In Progress'], ['accept', 'Ready for Acceptance'], ['done', 'Done']];
const TOKENS = 'https://id.atlassian.com/manage-profile/security/api-tokens';
/** What the page needs from app.js: the Auto-fix checkbox, and how to open a PR or an item. */
let ui = { fixBox: () => '', pick: () => {}, item: () => {} };
export const init = (x) => { ui = x; };

export const itemByKey = (k) => S.items.find((i) => i.key === k);
/** The letter in the item's color. The type's name always stands beside it or in its tooltip, so color is never the only sign. */
export const badge = (i) => `<span class="ty ${i.type}" title="${TYPE[i.type][1]}" aria-hidden="true">${TYPE[i.type][0]}</span>`;
export const typeName = (i) => TYPE[i.type][1];
export const statusTag = (i) => `<span class="tag ${i.closed ? 'draft' : { todo: 'draft', doing: 'doing', accept: 'open', done: 'merged' }[i.column]}">${esc(i.status)}</span>`;
/** The items under an item: the Dev Tasks of a Story, or the Stories and Bugs of a Feature. */
const kids = (i) => S.items.filter((x) => x.parent === i.key || (i.type === 'feature' && x.feature?.key === i.key && x.type !== 'task'));
/** The PRs of an item and of the items under it. The lists come first, because they are the newest. */
export function prsOf(i) {
  const keys = [i.key, ...kids(i).map((k) => k.key)], out = S.prs.filter((p) => keys.includes(p.ticket)), ids = new Set(out.map((p) => p.id));
  for (const p of S.itemData.get(i.key)?.prs ?? []) if (!ids.has(p.id)) out.push(p);
  return out;
}
const isOpen = (p) => p.state === 'open' || p.state === 'draft';
/** One sign for all of an item's PRs: the open PR that is furthest from a merge decides. */
function rollup(prs) {
  const open = prs.filter(isOpen), worst = ['changes', 'waiting', 'approved'].find((r) => open.some((p) => p.review === r));
  if (worst) return status({ review: worst });
  return !open.length && prs.some((p) => p.state === 'merged') ? '<span class="tag merged">Merged</span>' : '';
}
/** The dot of the first PR that has one. It carries the PR's id, so it updates with the other dots. */
const mark = (prs) => { const p = prs.find((x) => S.marks[x.id]); return p ? dot(p.id) : ''; };
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------- cmux ---------- */
let asked = 0;
/** Asks which items have a workspace in cmux, at most every 15 seconds, and updates the signs in place. */
export function spaces(now) {
  if (!now && Date.now() - asked < 15_000) return;
  asked = Date.now();
  call('items/cmux').then((s) => { S.spaces = s; for (const e of $$('[data-space]')) e.innerHTML = chip(e.dataset.space); for (const e of $$('[data-box]')) e.innerHTML = box(itemByKey(e.dataset.box)); }).catch(() => {});
}
const SESSION = { busy: 'Claude is working', idle: 'Claude is ready for you' };
const chip = (key) => { const s = S.spaces.open[key]; return s ? `<span class="chip"><i></i>cmux${s.session ? `: ${SESSION[s.session]}` : ''}</span>` : ''; };
/** What an item's workspace can do. The reviews need an open PR of yours on the item itself. */
function actions(i) {
  const own = S.prs.some((p) => p.ticket === i.key && p.mine && isOpen(p) && p.repo === i.repo), open = !!S.spaces.open[i.key];
  return [['open', open ? 'Go to workspace' : 'Open workspace', open ? 'Switch to it in cmux.' : i.repo ? 'A worktree of your clone, in its own folder.' : 'Opens in the Home Repo.'],
    ['claude', 'Start Claude', 'A new tab. Claude reads the ticket and waits for you.'],
    ...(own ? [['verify-diff', 'verify-diff', 'Check seven gates, then fix what fails.'], ['review-branch', 'review-branch', 'Check every line against house rules.']] : [])];
}
/** The item's folder as a link that opens a terminal tab there. Before the server names the folder, it says where the folder goes. */
function dirLink(i) {
  const f = S.itemData.get(i.key)?.folder;
  return f ? `<button class="link" data-act="shell" title="${f.made ? 'Open a terminal in this folder in cmux, in the workspace of the item or of its Story' : 'Docent makes this worktree, then opens a terminal in it in cmux'}">${esc(f.dir)}</button>` : where(i);
}
const where = (i) => (i.repo ? `${esc(i.repo)}-${esc(i.key)} beside your clone, or the folder that already has the PR’s branch` : 'The Home Repo');
function act(key, action) {
  void ask('Opening cmux. The first time can take a minute.');
  call('item/open', { key, action }).then((r) => { void ask(r.note); spaces(true); }).catch(oops);
}
/** The cmux box of an item page. */
function box(i) {
  const s = S.spaces.open[i.key];
  return `<h3>cmux</h3><p class="st">${!S.spaces.ready && S.spaces.note ? esc(S.spaces.note) : s ? `<i></i>Workspace open. ${s.session ? `${SESSION[s.session]}.` : ''}` : 'No workspace yet.'}</p><p class="dir">${dirLink(i)}</p>
    <div class="acts">${actions(i).map(([a, name, text], k) => `<button class="btn ${k ? 'q' : ''}" data-act="${a}" title="${esc(text)}">${name}</button>`).join('')}</div>
    <p class="hint">Each review and each Claude session opens a new tab. Sessions here follow your own Claude settings, without Docent’s review gate.</p>`;
}
/** The cmux menu of a PR whose item is on the board: the PR is worked on in its item's workspace. */
export function itemMenu(i) {
  if ($('.pop')) return close();
  $('#over').innerHTML = `<div class="pop" role="menu" aria-label="cmux">${actions(i).map(([a, name, text]) => `<button class="o" role="menuitem" data-act="${a}"><b>${name}</b><small>${text}</small></button>`).join('')}
    <div class="f">${esc(i.key)} has its own workspace in cmux. ${where(i)}.</div></div>`;
  $$('.pop [data-act]').forEach((b) => (b.onclick = () => { close(); act(i.key, b.dataset.act); }));
  $('.pop .o').focus(); spaces();
}

/* ---------- board ---------- */
function card(i) {
  const prs = prsOf(i), tasks = i.type === 'story' ? kids(i) : [], open = tasks.filter((t) => !t.closed);
  const meta = [open.length ? `${open.filter((t) => t.column === 'done').length}/${open.length} tasks` : '', prs.length ? count(prs.length, 'PR') : ''].filter(Boolean).join(' · ');
  return `<article class="card it ${i.closed ? 'shut' : ''}" data-item="${esc(i.key)}"><button class="name">${esc(i.title)}</button>${i.feature && i.type !== 'task' ? `<span class="ft">${esc(i.feature.title)}</span>` : ''}
    <div><span class="who">${badge(i)}${typeName(i)} · ${esc(i.key)}${!i.mine && i.assignee ? ` · ${esc(i.assignee)}` : ''}</span><span class="end">${meta ? `<span>${meta}</span>` : ''}${mark(prs)}${rollup(prs)}</span></div><div class="live" data-space="${esc(i.key)}">${chip(i.key)}</div></article>`;
}
/** What shows when Jira does not answer. With no token, it says how to add one. */
function trouble() {
  const j = S.jira;
  if (!j || j.ready || !j.note) return '';
  return j.setup ? `<div class="setup"><h2>Connect Jira</h2><p>Docent reads your sprint with an Atlassian API token. It only reads, and the token stays in the macOS Keychain.</p>
    <ol><li>Make a token at <a href="${TOKENS}" target="_blank" rel="noreferrer">id.atlassian.com</a>, and copy it.</li><li>With the token on the clipboard, run this in a terminal, with your Atlassian email:<pre>security add-generic-password -U -s docent-jira -a you@example.com -w "$(pbpaste)"</pre>Do not type the token at a prompt of <code>security</code>: the prompt keeps only its first 128 characters.</li><li>Docent finds it within a minute.</li></ol><button class="btn" id="jsync">Check now</button></div>`
    : `<p class="jnote">${esc(j.note)} The board shows what Docent last read.</p>`;
}
export function sprintBoard(v) {
  const on = S.items.filter((i) => i.type !== 'feature');
  const col = ([c, name]) => {
    const here = on.filter((i) => i.column === c), alone = here.filter((i) => i.type !== 'task' || !itemByKey(i.parent)), parents = [...new Set(here.filter((i) => !alone.includes(i)).map((i) => i.parent))];
    return `<section><h2>${name}<span>${here.length}</span></h2>${alone.map(card).join('')}${parents.map((k) => `<button class="par" data-item="${esc(k)}"><b>${esc(k)}</b><span>${esc(itemByKey(k).title)}</span></button>${here.filter((i) => i.parent === k && !alone.includes(i)).map(card).join('')}`).join('')}${here.length ? '' : '<p class="none">Nothing here.</p>'}</section>`;
  };
  v.innerHTML = `${trouble()}${on.length || !S.jira?.setup ? `<div id="board" class="four">${COLS.map(col).join('')}</div>` : ''}`;
  wire(v); spaces();
}
/** Makes cards, rows and buttons work. A click on a PR or on a checkbox does not also open the item. */
function wire(v) {
  if ($('#jsync', v)) $('#jsync', v).onclick = (e) => { e.currentTarget.disabled = true; call('sync').catch(oops); };
  v.onclick = (e) => {
    if (e.target.closest('.fix,a')) return;
    const a = e.target.closest('[data-act]'), p = e.target.closest('[data-pr]'), i = e.target.closest('[data-item]');
    if (a) act(a.closest('[data-key]').dataset.key, a.dataset.act); else if (p) ui.pick(p.dataset.pr); else if (i) ui.item(i.dataset.item);
  };
}

/* ---------- item page ---------- */
const loading = new Set();
/** Loads an item's Jira text and its PRs, at most once a minute. */
function load(key) {
  const hit = S.itemData.get(key);
  if ((hit && Date.now() - hit.at < 60_000) || loading.has(key)) return;
  loading.add(key);
  call('item', { key }).then((d) => { S.itemData.set(key, { ...d, at: Date.now() }); if (S.view === 'item' && S.item === key) itemPage($('#view'), key, true); }).catch(() => {}).finally(() => loading.delete(key));
}
const text = (bs) => bs.map((b) => (b.kind === 'h' ? `<h4>${esc(b.text)}</h4>` : b.kind === 'li' ? `<p class="li" style="margin-left:${Math.min(b.depth, 4) * 18}px">${esc(b.text)}</p>` : `<p>${esc(b.text)}</p>`)).join('');
const prCell = (p) => `<button class="link" data-pr="${esc(p.id)}">${esc(p.repo)} ${p.n}</button> <span class="tag ${p.state}">${cap(p.state)}</span>`;

export function itemHead(i) {
  const parent = i.parent && itemByKey(i.parent);
  return `<div class="t"><h1>${esc(i.title)}</h1><div class="m"><span class="who">${badge(i)}${typeName(i)}</span><a href="${esc(i.url)}" target="_blank" rel="noreferrer" style="color:inherit">${esc(i.key)}</a>${statusTag(i)}${parent ? `<span>Parent: <a href="/item/${esc(parent.key)}" data-go="${esc(parent.key)}" style="color:inherit">${esc(parent.key)} ${esc(parent.title)}</a></span>` : ''}${i.feature ? `<a href="/item/${esc(i.feature.key)}" data-go="${esc(i.feature.key)}" style="color:inherit">${esc(i.feature.title)}</a>` : ''}<span>${i.mine ? 'Yours' : esc(i.assignee ?? 'Unassigned')}</span></div></div><a class="btn q" href="${esc(i.url)}" target="_blank" rel="noreferrer">Jira</a>`;
}
export function itemPage(v, key, keep) {
  const i = itemByKey(key), top = v.scrollTop;
  if (!i) { v.innerHTML = `<div class="empty"><h2>${esc(key)} is not on your sprint board</h2><p>Docent shows your items in the open sprint, and the Dev Tasks under your Stories.</p></div>`; return; }
  const d = S.itemData.get(key), prs = prsOf(i), under = kids(i), det = d?.detail;
  const task = (t) => { const own = prs.filter((p) => p.ticket === t.key); return `<tr data-item="${esc(t.key)}" class="${t.closed ? 'shut' : ''}"><th scope="row">${badge(t)}${esc(t.title)}<small>${esc(t.key)}${t.type === 'task' ? '' : ` · ${typeName(t)}`}</small></th><td>${statusTag(t)}</td><td>${t.mine ? 'You' : esc(t.assignee ?? '')}</td><td>${own.map(prCell).join('<br>') || '<span class="no">No PR</span>'}</td><td data-space="${esc(t.key)}">${chip(t.key)}</td></tr>`; };
  const pr = (p) => { const m = S.marks[p.id]; return `<tr data-pr="${esc(p.id)}"><th scope="row">${esc(p.title)}<small>${esc(p.repo)} ${p.n}${p.ticket && p.ticket !== key ? ` · ${esc(p.ticket)}` : ''}${p.mine ? '' : ` · ${esc(p.author)}`}</small></th><td><span class="tag ${p.state}">${cap(p.state)}</span></td><td>${status(p, true)}</td><td>${dot(p.id)}${m ? esc(m.skill) : ''}</td><td>${ui.fixBox(p)}</td></tr>`; };
  v.innerHTML = `<div id="item"><div class="cols"><section><h3>Acceptance criteria</h3><div class="md">${!d ? '<p class="no">Loading from Jira.</p>' : det.error ? `<p class="no">${esc(det.error)}</p>` : text(det.criteria) || '<p class="no">None in Jira.</p>'}</div>
    ${det?.description?.length ? `<details><summary>Description</summary><div class="md">${text(det.description)}</div></details>` : ''}</section><section class="box" data-key="${esc(key)}" data-box="${esc(key)}">${box(i)}</section></div>
    ${under.length ? `<h3>${i.type === 'feature' ? 'Stories and Bugs in this sprint' : 'Dev Tasks'}<span>${under.filter((t) => t.column === 'done' && !t.closed).length} of ${under.filter((t) => !t.closed).length} done</span></h3><div class="tw"><table><thead><tr><th scope="col">${i.type === 'feature' ? 'Item' : 'Dev Task'}</th><th scope="col">Status</th><th scope="col">Assignee</th><th scope="col">Pull request</th><th scope="col">cmux</th></tr></thead><tbody>${under.map(task).join('')}</tbody></table></div>` : ''}
    <h3>Pull requests<span>${prs.length}</span></h3>${prs.length ? `<div class="tw"><table><thead><tr><th scope="col">Pull request</th><th scope="col">State</th><th scope="col">Review</th><th scope="col">Docent</th><th scope="col">Auto-fix</th></tr></thead><tbody>${prs.map(pr).join('')}</tbody></table></div>` : `<p class="no">${d ? 'No PR names this item yet. Docent links a PR by the Jira key in its title.' : 'Looking on GitHub.'}</p>`}</div>`;
  v.scrollTop = keep ? top : 0;
  wire(v); load(key); spaces();
}
