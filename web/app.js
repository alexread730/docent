import { $, $$, ask, call, cap, el, esc, oops, prById, S, status, tok } from '/lib.js';
import { drawFindings, drawTour, layout, showFinding, showLine, showStop, stops } from '/code.js';
import { drawFlow, step } from '/flow.js';
import { close, cmuxMenu, dot, dots, isOpen, menu, panel } from '/review.js';
import { reviews, warm } from '/reviewed.js';
import { badge, init, itemByKey, itemHead, itemMenu, itemPage, sprintBoard } from '/sprint.js';

Object.assign(S, JSON.parse($('#boot').textContent));
const WEEK = 7 * 864e5;
/** True while a PR is on screen, as its tour or its data flow. */
const onPr = () => S.view === 'tour' || S.view === 'flow';

/* ---------- sidebar ---------- */
const LINK = /^(?:https?:\/\/)?github\.com\/adcellerant\/([\w.-]+)\/pull\/(\d+)/i;
const row = (p) => { const on = onPr() && p.id === S.pr; return `<button class="row ${on ? 'on' : ''}" data-pr="${p.id}" ${on ? 'aria-current="page"' : ''}><b>${esc(p.title)}</b><span class="tag ${p.state}">${cap(p.state)}</span><small>${esc(p.repo)} ${p.n}${p.mine || p.bot ? '' : ` · ${esc(p.author)}`}</small><span class="end">${dot(p.id)}${status(p)}</span></button>`; };
let found = null;
function lists() {
  const q = $('#q').value.trim().toLowerCase(), hit = (p) => !q || `${p.title} ${p.id} ${p.repo} ${p.n} ${p.ticket ?? ''} ${p.author}`.toLowerCase().includes(q);
  const grp = (name, g, shut) => {
    const items = S.prs.filter((p) => p.group === g && hit(p)); if (!items.length) return '';
    const open = !shut || S.open[g] || q;
    return (shut ? `<button class="gh" data-g="${g}" aria-expanded="${!!open}"><span>${open ? '▾' : '▸'} ${name}</span><span>${items.length}</span></button>` : `<div class="gh"><span>${name}</span><span>${items.length}</span></div>`) + (open ? items.map(row).join('') : '');
  };
  // Your open items come first: they are what the PRs below belong to.
  const mine = S.items.filter((i) => i.mine && i.type !== 'feature' && i.column !== 'done' && (!q || `${i.title} ${i.key}`.toLowerCase().includes(q)));
  const sprint = mine.length ? `<div class="gh"><span>Sprint</span><span>${mine.length}</span></div>${mine.map((i) => { const on = S.view === 'item' && i.key === S.item; return `<button class="row ${on ? 'on' : ''}" data-item="${esc(i.key)}" ${on ? 'aria-current="page"' : ''}><b>${esc(i.title)}</b><small>${badge(i)}${esc(i.key)} · ${esc(i.status)}</small></button>`; }).join('')}` : '';
  const top = $('#lists').scrollTop;
  $('#lists').innerHTML = (S.problem ? `<div class="row" style="color:var(--str)">${esc(S.problem)}</div>` : '') + sprint + grp('Needs your review', 'review') + grp('Renovate', 'bots', true) + grp('Yours', 'mine') + grp('Reviewed', 'reviewed', true) + grp('Opened by link', 'opened', true) + grp('Archive', 'archive', true) +
    (q.length > 2 && !LINK.test(q) ? found?.q === q ? `<div class="gh"><span>Across AdCellerant</span><span>${found.prs.length}</span></div>${found.prs.map(row).join('')}` : '<button class="nav" id="wide">Search all of AdCellerant</button>' : '');
  $('#lists').scrollTop = top;
  $('#toBoard').classList.toggle('on', S.view === 'board'); $('#toSprint').classList.toggle('on', S.view === 'sprint');
}
async function wide() { const q = $('#q').value.trim().toLowerCase(); try { found = { q, prs: await call('search', { text: q }) }; lists(); } catch (e) { oops(e); } }
async function byLink(repo, n) { try { const p = await call('open', { repo, n: +n }); if (!prById(p.id)) S.prs.push(p); S.open.opened = true; $('#q').value = ''; open(p.id); } catch (e) { oops(e); } }
$('#q').oninput = () => { const m = LINK.exec($('#q').value.trim()); if (m) return void byLink(m[1], m[2]); lists(); };
$('#q').onkeydown = (e) => { if (e.key !== 'Enter') return; const first = $('#lists .row[data-pr]'); if (first) pick(first.dataset.pr); else if ($('#wide')) void wide(); };
const pick = (id) => { if (prById(id)) return open(id); const [repo, n] = id.split('#'); void byLink(repo, n); };
$('#lists').onclick = (e) => { const g = e.target.closest('[data-g]'), p = e.target.closest('[data-pr]'), i = e.target.closest('[data-item]'); if (i) openItem(i.dataset.item); else if (g) { S.open[g.dataset.g] = !S.open[g.dataset.g]; lists(); } else if (p) pick(p.dataset.pr); else if (e.target.closest('#wide')) void wide(); };
// The pointer rests on a PR before the click lands, which is enough time to load it.
document.addEventListener('mouseover', (e) => { const p = e.target.closest?.('[data-pr]'); if (p && prById(p.dataset.pr) && !S.data.has(p.dataset.pr)) void get(p.dataset.pr).catch(() => {}); });
$('#toBoard').onclick = () => { S.view = 'board'; side(false); history.pushState(null, '', '/prs'); render(); };
$('#toSprint').onclick = () => { S.view = 'sprint'; side(false); history.pushState(null, '', '/'); render(); };
/** Opens the page of a Jira item. */
function openItem(key, push = true) { S.view = 'item'; S.item = key; side(false); if (push) history.pushState(null, '', `/item/${key}`); render(); }
function side(on) { $('#side').classList.toggle('show', on); $('#scrim')?.remove(); if (on) { const s = el('<div id="scrim"></div>'); s.onclick = () => side(false); document.body.append(s); } }

/* ---------- usage ---------- */
function use() {
  const u = S.usage, b = $('#use'); if (!u) return;
  b.innerHTML = `<span>Claude today</span><span>${tok(u.today)}${u.limit ? ` of ${tok(u.limit)}` : ''} tokens</span>`; b.classList.toggle('hot', !!u.limit && u.today >= u.limit);
}
$('#use').onclick = () => {
  if ($('.pop.up')) return close();
  const u = S.usage;
  $('#over').innerHTML = `<div class="pop up"><div><span>Tours</span><b>${tok(u.kinds.tour)}</b></div><div><span>Explanations</span><b>${tok(u.kinds.explain)}</b></div><div><span>Reviews</span><b>${tok(u.kinds.review)}</b></div>
    <p>These count toward your Claude plan. Text that Claude re-read from its cache is not included: ${tok(u.cached)} today.</p><label for="lim">Ask me before going past</label><form><input id="lim" inputmode="numeric" placeholder="No limit" value="${u.limit ?? ''}"><button class="btn">Save</button></form></div>`;
  $('.pop.up form').onsubmit = (e) => { e.preventDefault(); const t = $('#lim').value.trim().toLowerCase().replace(/[, ]/g, ''), n = parseFloat(t) * (t.endsWith('k') ? 1e3 : t.endsWith('m') ? 1e6 : 1); call('limit', { limit: n || 0 }).then((x) => { S.usage = x; use(); close(); }).catch(oops); };
};

/* ---------- opening a PR ---------- */
const loading = new Map();
function get(id) {
  const hit = S.data.get(id); if (hit && hit.pr.head === prById(id)?.head) return Promise.resolve(hit);
  if (!loading.has(id)) loading.set(id, call('pr', { id }).then((d) => { S.data.set(id, d); return d; }).finally(() => loading.delete(id)));
  return loading.get(id);
}
function open(id, push = true) {
  S.pr = id; S.view = 'tour'; S.stop = 0; S.step = 0; side(false);
  if (push) history.pushState(null, '', `/${id.replace('#', '/')}`);
  const hit = S.data.get(id);
  if (hit && hit.pr.head === prById(id)?.head) return render();
  frame(); $('#view').innerHTML = ''; path();
  get(id).then((d) => { if (S.pr === id && onPr()) render(); }).catch((e) => { if (S.pr === id) $('#view').innerHTML = `<div class="empty"><h2>This PR did not load</h2><p>${esc(e.message)}</p></div>`; });
}
/** Makes the tour when the user asks for it. It costs tokens, so opening a PR never starts one. */
async function makeTour(d) {
  const id = d.pr.id; if (S.making.has(id)) return;
  S.making.add(id); S.tourError.delete(id + d.pr.head); if (S.pr === id) path();
  try { d.tour = await call('tour', { id }); } catch (e) { S.tourError.set(id + d.pr.head, e.message); }
  S.making.delete(id);
  if (S.pr !== id || S.data.get(id) !== d || !onPr()) return;
  // Someone already reading or asking keeps their place. They switch when ready.
  if (d.tour && $('#view').scrollTop < 80 && !d.notes.length && !$('.note')) render(true); else { frame(); path(); }
}

/* ---------- auto-fix ---------- */
const canFix = (p) => p.mine && !p.bot && (p.state === 'open' || p.state === 'draft');
const FIXES = 'Fixes failed checks, conflicts and review comments, then pushes to this PR.';
/** The checkbox. The same one shows on the PR and on its card. */
function fixBox(p) {
  if (!canFix(p)) return '';
  const a = S.auto[p.id];
  return `<label class="fix ${a?.state === 'you' ? 'needs' : (a?.state ?? '')}" title="${esc(a ? `${a.note}. ${FIXES}` : FIXES)}"><input type="checkbox" data-fix="${p.id}" ${a ? 'checked' : ''}><span>${a?.state === 'fixing' ? 'Fixing' : a?.state === 'you' ? 'Needs you' : 'Auto-fix'}</span></label>`;
}
/** Updates every checkbox in place, so nothing else on the page moves. */
function fixes(auto) {
  S.auto = auto;
  for (const i of $$('[data-fix]')) {
    const p = prById(i.dataset.fix), had = document.activeElement === i; if (!p) continue;
    const n = el(fixBox(p) || '<i hidden></i>'); i.closest('.fix').replaceWith(n);
    if (had) $('input', n)?.focus();
  }
}
document.addEventListener('change', (e) => {
  const i = e.target.closest?.('[data-fix]'); if (!i) return;
  call('autofix', { id: i.dataset.fix, on: i.checked }).then(fixes).catch((x) => { i.checked = !i.checked; oops(x); });
});

/* ---------- past reviews ---------- */
const PAST = '<button class="btn q" id="past" aria-haspopup="dialog">Reviewed</button>';
/** Opens a PR from the list, with Docent's report beside it when there is one. */
function openPast(r) { S.report = r.report ? r.id : null; pick(r.id); }

/* ---------- frame ---------- */
function frame() {
  const it = S.view === 'item' ? itemByKey(S.item) : null, p = onPr() ? prById(S.pr) : null, b = S.view === 'board', d = S.data.get(S.pr), burger = '<button id="burger" aria-label="Show pull requests">☰</button>';
  document.title = it ? `${it.key} · Docent` : p ? `${p.title} · Docent` : 'Docent';
  const linked = p?.ticket ? itemByKey(p.ticket) : null;
  $('#head').innerHTML = it ? burger + itemHead(it) : S.view === 'sprint' || S.view === 'item' ? `${burger}<div class="t"><h1>Sprint</h1><div class="m">Your items in the open sprint, and every Dev Task under your Stories. Jira moves the cards.</div></div>` :
    b || !p ? `${burger}<div class="t"><h1>PRs</h1><div class="m">Yours and the ones waiting for you. GitHub moves the cards.</div></div>${PAST}` :
    `${burger}<div class="t"><h1>${esc(p.title)}</h1><div class="m"><span class="tag ${p.state}" style="margin:0">${cap(p.state)}</span><span id="rvs">${status(p, true)}</span><a href="${esc(p.url)}" target="_blank" rel="noreferrer" style="color:inherit">${esc(p.repo)} ${p.n}</a>${linked ? `<a href="/item/${esc(linked.key)}" data-go="${esc(linked.key)}" title="${esc(linked.title)}" style="color:inherit">${badge(linked)}${esc(linked.key)}</a>` : p.ticket ? `<a href="https://adcellerant.atlassian.net/browse/${esc(p.ticket)}" target="_blank" rel="noreferrer" style="color:inherit">${esc(p.ticket)}</a>` : ''}${p.mine && (p.state === 'open' || p.state === 'draft') ? `<a href="#" id="branch" title="Open a terminal on this branch in cmux" style="color:inherit">${esc(p.branch)}</a>` : `<span>${esc(p.branch)}</span>`}<span>${p.mine ? 'Yours' : esc(p.author)}</span><span class="a">+${p.add.toLocaleString()}</span><span class="d">−${p.del.toLocaleString()}</span></div></div>
     ${p.mine ? '' : PAST}${fixBox(p)}${d?.tour?.flow ? `<div class="seg"><button data-v="tour" aria-pressed="${S.view === 'tour'}">Tour</button><button data-v="flow" aria-pressed="${S.view === 'flow'}">Data flow</button></div>` : ''}<button class="btn ${p.state === 'merged' ? 'q' : ''}" id="rev" aria-haspopup="true">Review</button>${p.mine && (p.state === 'open' || p.state === 'draft') ? '<button class="btn q" id="cmux" aria-haspopup="true">cmux</button>' : ''}${p.state === 'merged' ? '<button class="btn" id="retro" title="Opens a new session in the Claude app">Retro</button>' : ''}`;
  $('#burger').onclick = () => side(true);
  $$('#head [data-go]').forEach((a) => (a.onclick = (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); openItem(a.dataset.go); }));
  // The list starts loading when the pointer arrives, so it is ready at the click.
  if ($('#past')) { $('#past').onclick = () => void reviews(b ? null : S.pr, openPast); $('#past').onpointerenter = () => void warm().catch(() => {}); }
  $$('.seg button').forEach((x) => (x.onclick = () => { S.view = x.dataset.v; render(); }));
  if ($('#retro')) $('#retro').onclick = async (e) => {
    const t = e.currentTarget; t.disabled = true; t.textContent = 'Opening';
    try { const { sessions: n } = await call('retro', { id: p.id }); void ask(`${n ? `Found ${n} session${n > 1 ? 's' : ''} for this PR.` : 'No session on this Mac names this PR.'} Press Enter in Claude to start the retro.`); } catch (x) { oops(x); }
    t.disabled = false; t.textContent = 'Retro';
  };
  if ($('#rev')) $('#rev').onclick = () => { if (!d) return; menu(p, d.run, (r) => (d.run = r)); panel.see = see; };
  if ($('#branch')) $('#branch').onclick = (e) => { e.preventDefault(); void ask('Opening cmux. The first time can take a minute.'); call('cmux/open', { id: p.id, skill: 'terminal' }).then((r) => ask(r.note)).catch(oops); };
  // A PR in its item's repository is worked on in that item's workspace. Another PR that names the ticket keeps its own.
  if ($('#cmux')) $('#cmux').onclick = () => { if (linked && linked.repo === p.repo) itemMenu(linked); else if (d) void cmuxMenu(p).catch(oops); };
  lists();
}
let drawn = null;
function path() {
  const d = S.data.get(S.pr), bar = $('#path'); bar.hidden = S.view !== 'tour'; if (bar.hidden) return;
  if (d?.tour && drawn === d.tour) {
    bar.innerHTML = d.tour.stops.map((s, i) => `${i ? '<s></s>' : ''}<button data-s="${i}" aria-label="Stop ${i + 1}: ${esc(s.name)}"><i>${i + 1}</i><span>${esc(s.name)}</span></button>`).join('') + '<div class="keys"><kbd>←</kbd><kbd>→</kbd></div>';
    $$('[data-s]', bar).forEach((b) => (b.onclick = () => go(+b.dataset.s))); return here();
  }
  const err = d && S.tourError.get(S.pr + d.pr.head), p = prById(S.pr), moved = d && p && d.pr.head !== p.head;
  bar.innerHTML = `<div class="status">${!d ? '<span class="dot"></span>Loading' : moved ? 'New commits were pushed.<button id="do">Reload</button>' : S.making.has(S.pr) ? '<span class="dot"></span>The guide is choosing the stops. You can start reading.' : d.tour ? 'The tour is ready.<button id="do">Show it</button>' : `${d.files.length ? `<button id="do" class="start">${err ? 'Try again' : 'Make a tour'}</button>` : ''}${err ? esc(err) : 'Files in reading order.'}`}</div>`;
  if ($('#do')) $('#do').onclick = () => (moved ? (S.data.delete(S.pr), open(S.pr, false)) : d.tour ? render() : makeTour(d));
}
function here() { $$('#path [data-s]').forEach((b, k) => { b.classList.toggle('on', k === S.stop); b.classList.toggle('seen', k < S.stop); k === S.stop ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); }); }
function see(x) { if (S.view !== 'tour') { S.view = 'tour'; render(true); } lock(); if (!showFinding(x)) void ask(`${x.path} is not part of this PR’s diff.`); }

function render(keepPanel) {
  if (!keepPanel) close();
  if (onPr() && !S.data.has(S.pr)) return open(S.pr, false);
  const v = $('#view'), d = S.data.get(S.pr);
  frame();
  if (S.view === 'sprint') { drawn = null; path(); v.scrollTop = 0; return sprintBoard(v); }
  if (S.view === 'item') { drawn = null; path(); return itemPage(v, S.item); }
  if (S.view === 'board') { drawn = null; path(); return board(v); }
  if (S.view === 'flow' && d.tour?.flow) { drawn = null; path(); v.scrollTop = 0; return drawFlow(v, d, (s) => { S.view = 'tour'; const i = d.tour.stops.findIndex((x) => x.path === s.path && s.line >= x.start - 7 && s.line <= x.end + 7); S.stop = Math.max(0, i); render(); requestAnimationFrame(() => { lock(); showLine(s.path, s.line); }); }); }
  S.view = 'tour'; drawn = d.tour; drawTour(v, d); path();
  if (d.tour && S.stop) { lock(); showStop(S.stop, 'instant'); } else { v.scrollTop = 0; if (d.tour) showStop(0); }
  if (S.report === S.pr && d.run) panel(d.pr, d.run, see);
  S.report = null;
}

/* ---------- moving through the tour ---------- */
let held = 0;
const lock = () => { clearTimeout(held); held = setTimeout(() => (held = 0), 650); };
function go(i) { if (i < 0 || i >= stops().length) return; S.stop = i; here(); lock(); showStop(i, 'smooth'); }
$('#view').addEventListener('scroll', () => {
  if (S.view !== 'tour' || held || !drawn) return;
  const v = $('#view'), t = v.getBoundingClientRect().top + v.clientHeight * 0.4; let k = 0;
  stops().forEach((s, i) => { if (s.e.getBoundingClientRect().top < t) k = i; });
  if (k !== S.stop) { S.stop = k; here(); showStop(k); }
}, { passive: true });

/* ---------- board ---------- */
function board(v) {
  const now = Date.now(), live = S.prs.filter((p) => ['review', 'mine', 'reviewed'].includes(p.group) && !p.bot);
  const card = (p) => `<article class="card" data-pr="${p.id}"><button class="name">${esc(p.title)}</button><div><span>${esc(p.repo)} ${p.n}</span><span class="end">${p.group === 'review' ? `<span class="you">Review for ${esc(p.author)}</span>` : p.group === 'reviewed' ? '<span class="tag draft">You reviewed</span>' : `<span class="tag ${p.state}">${cap(p.state)}</span>`}${dot(p.id)}${status(p)}</span></div>${fixBox(p)}</article>`;
  const col = (name, ps, none) => `<section><h2>${name}<span>${ps.length}</span></h2>${ps.map(card).join('') || `<p style="color:var(--mute);padding:8px 4px">${none}</p>`}</section>`;
  const done = S.prs.filter((p) => p.state === 'merged' && p.group === 'archive' && now - Date.parse(p.merged) < WEEK).sort((a, b) => b.merged.localeCompare(a.merged));
  const first = (a, b) => Number(b.group === 'review') - Number(a.group === 'review');
  v.innerHTML = `<div id="board">${col('Draft', live.filter((p) => p.state === 'draft').sort(first), 'No drafts.')}${col('In progress', live.filter((p) => p.state === 'open').sort(first), 'Nothing is waiting.')}${col('Done this week', done, 'Merged PRs show here for a week.')}</div>`;
  v.scrollTop = 0;
  $$('.card', v).forEach((c) => (c.onclick = (e) => { if (!e.target.closest('.fix')) open(c.dataset.pr); }));
}

/* ---------- live updates ---------- */
const es = new EventSource('/api/events'), on = (t, f) => es.addEventListener(t, (e) => f(JSON.parse(e.data)));
/** Draws the Sprint board or the item page again, and keeps the place on the page. */
function again() { const v = $('#view'), t = v.scrollTop; if (S.view === 'sprint') { sprintBoard(v); v.scrollTop = t; } else if (S.view === 'item') itemPage(v, S.item, true); }
on('items', ({ items, jira }) => { S.items = items; S.jira = jira; if (S.view === 'item') frame(); else lists(); again(); });
on('prs', (prs) => { S.prs = prs; S.problem = null; lists(); if (S.view === 'board') { const t = $('#view').scrollTop; board($('#view')); $('#view').scrollTop = t; } else if (!onPr()) again(); else { const p = prById(S.pr), d = S.data.get(S.pr); if (p && $('#rvs')) $('#rvs').innerHTML = status(p, true); if (p && d && d.pr.head !== p.head && S.view === 'tour') { drawn = null; path(); } } });
on('auto', fixes);
on('marks', (m) => { S.marks = m; dots(); });
on('mark', ({ pr, mark }) => { if (mark) S.marks[pr] = mark; else delete S.marks[pr]; dots(pr); });
on('notice', (t) => void ask(t));
on('problem', (m) => { S.problem = m; lists(); });
on('usage', (u) => { S.usage = u; use(); });
on('run', (r) => {
  const d = S.data.get(r.pr); if (!d) return;
  const sig = (x) => JSON.stringify([x?.findings ?? [], x?.fixing, x?.status]), before = sig(d.run); d.run = r;
  if (S.pr !== r.pr || !onPr()) return;
  if (isOpen(r.pr)) panel(d.pr, r, see);
  if (S.view === 'tour' && sig(r) !== before) drawFindings();
});

/* ---------- keys and history ---------- */
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { close(); side(false); document.activeElement?.blur(); return; }
  if ((/INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'checkbox') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); if (innerWidth <= 900) side(true); $('#q').focus(); return; }
  const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!n || !onPr()) return;
  if (S.view === 'flow') { e.preventDefault(); step(S.step + n); } else if (drawn) { e.preventDefault(); go(S.stop + n); }
});
document.addEventListener('mousedown', (e) => { if ($('.pop') && !e.target.closest('.pop,#rev,#cmux,#use,#past')) close(); });
function route() {
  const m = /^\/([\w.-]+)\/(\d+)$/.exec(location.pathname);
  const item = /^\/item\/([A-Z][A-Z0-9]+-\d+)$/.exec(location.pathname);
  if (item) return openItem(item[1], false);
  if (!m) { S.view = location.pathname === '/prs' ? 'board' : 'sprint'; return render(); }
  const id = `${m[1]}#${m[2]}`; prById(id) ? open(id, false) : void byLink(m[1], m[2]);
}
addEventListener('popstate', route);
init({ fixBox, pick, item: openItem });
use(); route();
window.docent = S;
