import { $, $$, base, busy, call, el, esc, level, oops, S, stream } from '/lib.js';

/* ---------- syntax ---------- */
const KW = /^(abstract|and|as|assert|async|await|boolean|break|case|catch|class|const|continue|def|default|del|do|double|elif|else|enum|except|export|extends|false|False|final|finally|float|for|from|function|get|if|implements|import|in|input|instanceof|int|interface|is|lambda|let|long|new|None|not|null|of|or|override|package|pass|private|protected|public|raise|readonly|record|return|select|static|super|switch|this|throw|throws|true|True|try|type|typeof|undefined|union|var|void|while|with|yield)$/;
const HASH = /\.(py|ya?ml|sh|toml|properties|graphqls?|gql|rb|tf)$|Dockerfile/;
const TOKEN = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\/\/.*|\/\*.*?(?:\*\/|$)|#.*)|(@\w[\w.]*)|([A-Za-z_]\w*)|([&<>])/g;
/** Colors one line. "doc" carries an open block comment or docstring from line to line. */
function paint(t, path, doc) {
  const tr = t.trim(), hash = HASH.test(path), wrap = (c) => `<span class="c">${c}</span>`;
  if (hash && /^("""|''')/.test(tr)) { if (!(tr.length > 5 && /("""|''')$/.test(tr))) doc.on = !doc.on; return wrap(esc(t)); }
  if (doc.on) { if (hash ? /("""|''')$/.test(tr) : tr.includes('*/')) doc.on = false; return wrap(esc(t)); }
  if (!hash && tr.startsWith('/*')) { if (!tr.includes('*/')) doc.on = true; return wrap(esc(t)); }
  if (!hash && /^\*( |\/|$)/.test(tr)) return wrap(esc(t));
  if (/\.(md|txt|csv|snap)$/.test(path)) return esc(t);
  return t.replace(TOKEN, (m, s, c, a, w) => s ? `<span class="s">${esc(s)}</span>` : c ? (c[0] === '#' && !hash ? esc(c) : wrap(esc(c))) : a ? `<span class="an">${a}</span>` : w ? (KW.test(w) ? `<span class="k">${w}</span>` : w) : esc(m));
}

/* ---------- rows and blocks ---------- */
export const keyOf = (r) => (r[2] ? `n${r[2]}` : `o${r[1]}`);
const indexOf = (f, k) => f.rows.findIndex((r) => r[0] !== '@' && keyOf(r) === k);
/** Finds blocks by indentation: the widest one of 3 to 45 lines around each row. */
function blocks(f) {
  if (f.blocks?.n === f.rows.length) return f.blocks.of;
  const of = [], ind = f.rows.map((r) => (r[0] === '@' ? -2 : r[3].trim() ? r[3].search(/\S/) : -1));
  for (let i = 0; i < ind.length; i++) {
    if (ind[i] < 0 || of[i]) continue;
    let j = i + 1, end = i;
    for (; j < ind.length && ind[j] !== -2 && j - i <= 46; j++) { if (ind[j] === -1) continue; if (ind[j] <= ind[i]) break; end = j; }
    if (end > i && j < ind.length && ind[j] === ind[i] && /^\s*([)}\]]|end\b|<\/)/.test(f.rows[j][3])) end = j;
    if (end - i >= 2 && end - i < 45) for (let k = i; k <= end; k++) of[k] = [i, end];
  }
  f.blocks = { n: f.rows.length, of };
  return of;
}

/* ---------- sections: a tour stop, or a whole file ---------- */
let secs = [], notes = [], data = null;
const openable = (f) => f.rows.length > 0;

function rowHtml(f, i, bl, doc) {
  const r = f.rows[i];
  if (r[0] === '@') { doc.on = false; return `<button class="gap" data-gap="${i}">Show ${r[3]} unchanged lines</button>`; }
  const b = bl[i];
  return `<div class="l ${r[0] === '+' ? 'add' : r[0] === '-' ? 'del' : ''} ${b ? 'ch' : ''} ${b?.[0] === i ? 'chs' : ''} ${b?.[1] === i ? 'che' : ''}" data-k="${keyOf(r)}"><span class="br"${b ? ' title="Explain this block"' : ''}></span><button class="n" tabindex="-1" aria-label="Explain line ${r[2] || r[1]}">${r[2] || r[1]}</button><pre>${paint(r[3], f.path, doc) || ' '}</pre></div>`;
}
const CHUNK = 600;
function drawRows(sec) {
  const { f } = sec, [a, b] = sec.show, bl = blocks(f), doc = { on: false };
  // A docstring may have opened above the visible part.
  if (/\.(graphqls?|gql)$/.test(f.path)) { let q = 0; for (let i = a; i <= b; i++) if (f.rows[i][3].trim().startsWith('"""')) { q = i; break; } doc.on = q > a && f.rows[q + 1]?.[3].trim() !== '' && /^[\w]/.test(f.rows[q + 1]?.[3].trim() ?? '') && !f.rows.slice(a, q).some((r) => /[:{}]/.test(r[3])); }
  let h = a > 0 ? `<button class="fold" data-fold="up">Show ${a} lines above</button>` : '';
  for (let i = a; i <= b; i++) h += rowHtml(f, i, bl, doc);
  const after = f.rows.length - 1 - b;
  if (after > 0) h += `<button class="fold" data-fold="down">Show ${after} more line${after > 1 ? 's' : ''}</button>`;
  $('.tbl', sec.e).innerHTML = h;
  sec.drawn = true;
  sec.e.style.containIntrinsicSize = '';
}
const stat = (f) => `<span class="stat">${f.add ? `<span class="a">+${f.add}</span>` : ''}${f.del ? `<span class="d">−${f.del}</span>` : ''}</span>`;
function section(f, stop) {
  const e = el(`<section class="${stop == null ? 'file' : 'stop'}"><div class="fh"><h3>${esc(base(f.path))}</h3>${f.status === 'changed' ? stat(f) : `<em>${f.status === 'new' ? 'New file' : f.status === 'renamed' ? `Renamed from ${esc(base(f.from ?? ''))}` : f.status === 'deleted' ? 'Deleted' : 'Binary file'}</em>`}<span title="${esc(f.path)}">${esc(f.path.slice(0, f.path.lastIndexOf('/')))}</span></div><div class="body ${f.status === 'new' ? '' : 'mod'}"><div class="code"><div class="tbl"></div></div><div class="notes"></div></div></section>`);
  const sec = { e, f, stop, show: [0, Math.min(f.rows.length, CHUNK) - 1], drawn: false };
  e.sec = sec;
  if (stop != null) {
    const s = data.tour.stops[stop], i = f.rows.findIndex((r) => r[2] >= s.start && r[0] !== '@' && r[2]), j = f.rows.findLastIndex((r) => r[2] && r[2] <= s.end && r[0] !== '@');
    sec.hl = [i, Math.max(i, j)];
    sec.show = [Math.max(0, i - 7), Math.min(f.rows.length - 1, Math.max(i, j) + 7)];
    if (sec.show[0] < 4) sec.show[0] = 0;
    if (f.rows.length - 1 - sec.show[1] < 4) sec.show[1] = f.rows.length - 1;
  }
  return sec;
}
const watch = new IntersectionObserver((es) => { for (const x of es) if (x.isIntersecting && !x.target.sec.drawn) { drawRows(x.target.sec); place(x.target.sec); } }, { rootMargin: '900px' });
function add(parent, sec, before = null) {
  parent.insertBefore(sec.e, before); secs.push(sec);
  // Files far below wait until they come near, so a huge PR opens as fast as a small one.
  if (sec.stop != null) drawRows(sec); else { $('.tbl', sec.e).style.height = ''; sec.e.style.minHeight = `${Math.min(sec.show[1] + 1, CHUNK) * 21 + 60}px`; watch.observe(sec.e); }
}

const ROLE = { contract: 'Types and contracts', entry: 'Entry points', logic: 'Logic', data: 'Data access', other: 'Other', config: 'Config and docs', test: 'Tests', generated: 'Generated' };
/** Draws the PR: the tour when there is one, else every file in reading order. */
export function drawTour(view, d) {
  data = d; secs = []; notes = []; watch.disconnect(); drag = null;
  view.innerHTML = '';
  const { tour, files } = d, n = files.length;
  if (tour) {
    view.append(el(`<section class="intro"><h2>${esc(tour.summary)}</h2><p>${tour.stops.length} stop${tour.stops.length > 1 ? 's' : ''}, in the order the code runs. <mark>Click a line</mark>, drag across several, or click the bar beside a block, and the guide explains it.</p></section>`));
    tour.stops.forEach((s, i) => { const f = files.find((x) => x.path === s.path); if (f) { const sec = section(f, i); add(view, sec); addNote(sec, { tour: true, a: keyOf(f.rows[sec.hl[0]]), b: keyOf(f.rows[sec.hl[1]]), title: s.title, qa: [{ q: null, a: s.note }] }); } });
    const on = new Set(tour.stops.map((s) => s.path)), rest = files.filter((f) => !on.has(f.path));
    const more = el(`<section class="more"><h3>${rest.length ? `${rest.length} more file${rest.length > 1 ? 's' : ''}` : 'That is every file'}</h3></section>`);
    for (const role of Object.keys(ROLE)) {
      const fs = rest.filter((f) => f.role === role);
      if (!fs.length) continue;
      more.append(el(`<h4>${ROLE[role]}</h4>`));
      for (const f of fs) more.append(el(`<button class="tog" data-file="${esc(f.path)}" aria-expanded="false" ${openable(f) ? '' : 'disabled'}><b title="${esc(f.path)}">${esc(base(f.path))}</b><span class="pins"></span>${stat(f)}</button>`));
    }
    view.append(more);
  } else {
    view.append(el(`<section class="intro"><h2>${esc(d.pr.title)}</h2><p>${n} file${n === 1 ? '' : 's'}, in reading order. <mark>Click a line</mark>, drag across several, or click the bar beside a block, and the guide explains it.</p></section>`));
    for (const f of files) if (f.role !== 'generated' && openable(f)) add(view, section(f, null));
    const left = files.filter((f) => f.role === 'generated' || !openable(f));
    if (left.length) { const more = el(`<section class="more"><h3>${left.length} generated, binary or moved</h3></section>`); for (const f of left) more.append(el(`<button class="tog" data-file="${esc(f.path)}" aria-expanded="false" ${openable(f) ? '' : 'disabled'}><b>${esc(base(f.path))}</b><span class="pins"></span>${stat(f)}</button>`)); view.append(more); }
  }
  for (const s of d.notes) restore(s);
  drawFindings();
  wire(view); layout();
}
/** Opens a file from the list below the tour. */
function openFile(path) {
  let sec = secs.find((s) => s.stop == null && s.f.path === path);
  if (sec) return sec;
  const t = $$('.tog').find((x) => x.dataset.file === path), f = data.files.find((x) => x.path === path);
  if (!t || !f || !openable(f)) return null;
  sec = section(f, null); sec.toggle = t; t.setAttribute('aria-expanded', 'true');
  add(t.parentNode, sec, t.nextSibling); drawRows(sec); sec.e.style.minHeight = '';
  return sec;
}
function closeFile(path) {
  const sec = secs.find((s) => s.toggle && s.f.path === path);
  sec.toggle.setAttribute('aria-expanded', 'false'); sec.e.remove();
  secs = secs.filter((s) => s !== sec); notes = notes.filter((n) => n.sec !== sec || n.saved);
}
/** The section that shows a row, or can show it. */
function home(path, k) {
  const near = secs.find((s) => { if (s.f.path !== path) return false; const i = indexOf(s.f, k); return i >= s.show[0] && i <= s.show[1]; });
  return near ?? secs.find((s) => s.f.path === path);
}
function reveal(sec, ...ks) {
  const is = ks.map((k) => indexOf(sec.f, k)), a = Math.min(...is), b = Math.max(...is);
  if (a < 0) return false;
  if (a < sec.show[0] || b > sec.show[1]) { sec.show = [Math.max(0, Math.min(sec.show[0], a - 6)), Math.min(sec.f.rows.length - 1, Math.max(sec.show[1], b + 6))]; sec.drawn = false; }
  if (!sec.drawn) { drawRows(sec); sec.e.style.minHeight = ''; }
  return true;
}

/* ---------- notes ---------- */
const lineEl = (sec, k) => $(`.l[data-k="${k}"]`, sec.e);
function addNote(sec, n) {
  const num = (k) => k.slice(1);
  n.sec = sec;
  n.e = el(`<article class="note"><div class="h">${n.level ? level(n.level) : ''}<span>${n.title ? esc(n.title) : n.a === n.b ? `Line ${num(n.a)}` : `Lines ${num(n.a)}–${num(n.b)}`}</span>${n.saved ? '<button aria-label="Remove this note">×</button>' : ''}</div></article>`);
  notes.push(n);
  for (const x of n.qa) talk(n, x);
  n.e.onclick = () => activate(n);
  if (n.saved) $('.h button', n.e).onclick = (e) => { e.stopPropagation(); n.dead = true; n.e.remove(); notes = notes.filter((x) => x !== n); data.notes = data.notes.filter((x) => x.id !== n.saved.id); keep(); activate(null); layout(); };
  return n;
}
function talk(n, x) {
  if (x.q) { const y = el('<div class="you"></div>'); y.textContent = x.q; n.e.append(y); }
  const p = el('<p></p>'); p.textContent = x.a; n.e.append(p);
  return p;
}
function followUp(n) {
  const f = el('<form><input aria-label="Ask a follow-up" placeholder="Ask a follow-up" autocomplete="off"></form>');
  f.onsubmit = (e) => { e.preventDefault(); const q = $('input', f).value.trim(); if (q) { f.remove(); answer(n, q); } };
  n.e.append(f);
}
const keep = () => void call('notes', { id: data.pr.id, notes: data.notes }).catch(oops);
async function answer(n, q) {
  const d = data, x = { q, a: '' }, p = talk(n, x), past = n.saved.qa.slice();
  p.innerHTML = '<span class="status"><span class="dot"></span>Reading</span>'; layout();
  try {
    x.a = await stream('explain', { id: d.pr.id, path: n.sec.f.path, a: n.a, b: n.b, qa: past, q }, (t) => { if (!n.dead) { p.textContent = t; if (d === data) layout(); } });
    if (n.dead) return;
    n.saved.qa.push(x);
    if (!d.notes.includes(n.saved)) d.notes.push(n.saved);
    void call('notes', { id: d.pr.id, notes: d.notes }).catch(oops);
  } catch (e) { p.className = 'err'; p.textContent = e.message; }
  followUp(n); if (d === data) layout();
}
/** Explains the selected rows. */
function askAbout(sec, a, b) {
  const old = notes.find((n) => n.saved && n.sec.f === sec.f && n.a === a && n.b === b);
  if (old) return activate(old);
  const i = indexOf(sec.f, a), j = indexOf(sec.f, b);
  const n = addNote(sec, { a, b, qa: [], saved: { id: crypto.randomUUID(), path: sec.f.path, a, b, text: sec.f.rows.slice(i, j + 1).map((r) => r[3]).join('\n'), qa: [] } });
  void answer(n, null); activate(n);
}
/** Puts a saved note back, following its code if a new push moved it. */
function restore(s) {
  const f = data.files.find((x) => x.path === s.path), want = s.text.split('\n');
  if (!f) return;
  const fits = (i) => i >= 0 && want.every((t, k) => f.rows[i + k]?.[3] === t && f.rows[i + k][0] !== '@');
  let i = indexOf(f, s.a);
  if (!fits(i)) i = f.rows.findIndex((_, k) => fits(k));
  if (i < 0) return;
  s.a = keyOf(f.rows[i]); s.b = keyOf(f.rows[i + want.length - 1]);
  const sec = home(s.path, s.a) ?? openFile(s.path);
  if (!sec || !reveal(sec, s.a, s.b)) return;
  followUp(addNote(sec, { a: s.a, b: s.b, qa: s.qa, saved: s }));
}
/** Adds the suggested edits to a finding. A click asks Claude to make the change, and the finding goes away when it is done. */
function edits(n, x) {
  const { pr, run } = data, on = busy(run), mine = run.fixing === x.id;
  if (!x.edits?.length || !run.session || !pr.mine || (pr.state !== 'open' && pr.state !== 'draft')) return;
  if (mine && on) return void n.e.append(el(`<div class="status" role="status"><span class="dot"></span>${run.status === 'waiting' ? 'Waiting for your approval. Open Review.' : 'Making this change'}</div>`));
  const box = el(`<div class="edits" role="group" aria-label="Suggested edits">${mine ? '<p class="err">This change is not confirmed. Open Review to see why.</p>' : ''}<h4>Suggested edits</h4>
    ${x.edits.map((e, i) => `<button data-e="${i}" ${on ? 'disabled' : ''}><b>${esc(e.label)}</b>${e.detail ? `<small>${esc(e.detail)}</small>` : ''}</button>`).join('')}<small>${on ? 'You can pick one when Claude is done.' : 'A click makes the change and pushes it to this PR.'}</small></div>`);
  const all = $$('button', box);
  for (const b of all) b.onclick = () => {
    all.forEach((y) => (y.disabled = true));
    call('review/edit', { id: pr.id, finding: x.id, edit: +b.dataset.e }).catch((e) => { all.forEach((y) => (y.disabled = false)); oops(e); });
  };
  n.e.append(box);
}
/** Pins review findings beside their lines. Files that stay closed show a count. */
export function drawFindings() {
  const was = notes.find((n) => n.level && n.e.classList.contains('on'));
  for (const n of notes.filter((x) => x.level)) n.e.remove();
  notes = notes.filter((n) => !n.level);
  $$('.tog .pins').forEach((p) => (p.textContent = ''));
  const counts = {};
  let now = null;
  for (const x of data?.run?.findings ?? []) {
    const f = data.files.find((y) => y.path === x.path); if (!f) continue;
    const k = keyOf(f.rows.filter((r) => r[2] && r[0] !== '@').sort((a, b) => Math.abs(a[2] - x.line) - Math.abs(b[2] - x.line))[0] ?? [0, 0, 0]);
    const sec = home(x.path, k);
    if (!sec) { counts[x.path] = (counts[x.path] ?? 0) + 1; continue; }
    if (!reveal(sec, k)) continue;
    const n = addNote(sec, { a: k, b: k, level: x.level, title: x.title, qa: x.detail ? [{ q: null, a: x.detail }] : [] });
    edits(n, x);
    if (was?.title === x.title && was.sec.f.path === x.path) now = n;
  }
  for (const t of $$('.tog')) if (counts[t.dataset.file]) $('.pins', t).textContent = `${counts[t.dataset.file]} finding${counts[t.dataset.file] > 1 ? 's' : ''}`;
  if (was) activate(now);
  layout();
}
/** Scrolls to a finding. */
export function showFinding(x) {
  if (!home(x.path, `n${x.line}`) && openFile(x.path)) drawFindings();
  const n = notes.find((y) => y.level && y.title === x.title && y.sec.f.path === x.path);
  if (!n) return false;
  layoutNow(); // notes above can move the line, so they are placed before the jump
  lineEl(n.sec, n.a)?.scrollIntoView({ block: 'center', behavior: 'instant' }); activate(n);
  return true;
}
function activate(n) {
  for (const x of notes) x.e.classList.toggle('on', x === n);
  $$('.l.hl').forEach((x) => x.classList.remove('hl'));
  if (!n) return;
  const { f } = n.sec;
  for (let i = indexOf(f, n.a), j = indexOf(f, n.b); i >= 0 && i <= j; i++) lineEl(n.sec, keyOf(f.rows[i]))?.classList.add('hl');
}

/* ---------- layout ---------- */
/** Notes sit beside the code when there is room, else under their lines. */
const wideQ = { get matches() { return $('#view').clientWidth >= 860; } };
function place(sec) {
  const wide = wideQ.matches, body = $('.body', sec.e), col = $('.notes', sec.e), code = $('.code', sec.e);
  const mine = notes.filter((n) => n.sec === sec);
  body.classList.toggle('wide', wide);
  if (!mine.length || !sec.drawn) { col.style.minHeight = ''; return; }
  if (!wide) code.style.setProperty('--cw', `${code.clientWidth}px`);
  let y = 0; const top = wide ? col.getBoundingClientRect().top : 0;
  mine.map((n) => ({ n, i: indexOf(sec.f, n.a) })).sort((p, q) => p.i - q.i).forEach(({ n }) => {
    if (wide) {
      if (n.e.parentNode !== col) col.append(n.e);
      const l = lineEl(sec, n.a);
      y = Math.max(y, l ? l.getBoundingClientRect().top - top : 0); n.e.style.top = `${y}px`; y += n.e.offsetHeight + 22;
    } else { const l = lineEl(sec, n.b); if (l && l.nextElementSibling !== n.e && !(n.e.isConnected && n.e.dataset.at === n.b && n.e.parentNode === l.parentNode)) { l.after(n.e); n.e.dataset.at = n.b; } n.e.style.top = ''; }
  });
  col.style.minHeight = wide ? `${y}px` : '';
}
let queued = 0;
export function layout() { queued ||= requestAnimationFrame(layoutNow); }
function layoutNow() { queued = 0; const wide = wideQ.matches, has = new Set(notes.map((n) => n.sec)); for (const s of secs) if (s.drawn) has.has(s) ? place(s) : $('.body', s.e).classList.toggle('wide', wide); }
new ResizeObserver(() => layout()).observe($('#view'));

/* ---------- pointing at code ---------- */
let drag = null;
function mark() {
  $$('.l.sel').forEach((x) => x.classList.remove('sel'));
  if (!drag) return;
  const i = indexOf(drag.sec.f, drag.a), j = indexOf(drag.sec.f, drag.b);
  for (let k = Math.min(i, j); k <= Math.max(i, j); k++) lineEl(drag.sec, keyOf(drag.sec.f.rows[k]))?.classList.add('sel');
}
async function fillGap(sec, i) {
  const { f } = sec, [, old, now, n] = f.rows[i];
  try {
    const lines = (f.full ??= await call('lines', { id: data.pr.id, path: f.path }));
    const add = Array.from({ length: +n }, (_, k) => [' ', old + k, now + k, lines[now + k - 1] ?? '']);
    f.rows.splice(i, 1, ...add);
    for (const s of secs) if (s.f === f) { if (s.show[0] > i) s.show[0] += add.length - 1; if (s.show[1] >= i) s.show[1] += add.length - 1; drawRows(s); }
    activate(notes.find((x) => x.e.classList.contains('on')) ?? null); layout();
  } catch (e) { oops(e); }
}
let wired = null;
function wire(v) {
  if (wired) return; wired = v;
  v.addEventListener('mousedown', (e) => {
    const l = e.target.closest('.l'); if (!l || e.button) return;
    const { sec } = l.closest('section').sec ? l.closest('section') : {}; if (!sec) return;
    if (e.target.closest('.br')) { const b = blocks(sec.f)[indexOf(sec.f, l.dataset.k)]; if (b) return askAbout(sec, keyOf(sec.f.rows[b[0]]), keyOf(sec.f.rows[b[1]])); }
    if (e.shiftKey && sec.last) { drag = { sec, a: sec.last, b: l.dataset.k }; return mark(); }
    sec.last = l.dataset.k; drag = { sec, a: l.dataset.k, b: l.dataset.k }; mark();
  });
  v.addEventListener('mouseover', (e) => { if (!drag) return; const l = e.target.closest('.l'); if (l && l.closest('section').sec === drag.sec) { drag.b = l.dataset.k; mark(); } });
  addEventListener('mouseup', () => {
    if (!drag) return; const { sec, a, b } = drag; drag = null; mark();
    const i = indexOf(sec.f, a), j = indexOf(sec.f, b); i <= j ? askAbout(sec, a, b) : askAbout(sec, b, a);
  });
  v.addEventListener('click', (e) => {
    const g = e.target.closest('[data-gap]'), fo = e.target.closest('[data-fold]'), t = e.target.closest('.tog');
    if (g) return void fillGap(g.closest('section').sec, +g.dataset.gap);
    if (t) { t.getAttribute('aria-expanded') === 'true' ? closeFile(t.dataset.file) : (openFile(t.dataset.file), drawFindings()); return layout(); }
    if (!fo) return;
    const { sec } = fo.closest('section'), n = sec.f.rows.length - 1, first = lineEl(sec, keyOf(sec.f.rows.find((r, i) => i >= sec.show[0] && r[0] !== '@'))), was = first.getBoundingClientRect().top, k = first.dataset.k;
    if (fo.dataset.fold === 'up') sec.show[0] = Math.max(0, sec.show[0] - CHUNK); else sec.show[1] = Math.min(n, sec.show[1] + CHUNK);
    drawRows(sec); v.scrollBy({ top: lineEl(sec, k).getBoundingClientRect().top - was, behavior: 'instant' });
    activate(notes.find((x) => x.e.classList.contains('on')) ?? null); layout();
  });
}

/* ---------- stops ---------- */
export const stops = () => secs.filter((s) => s.stop != null);
export function showStop(i, jump) {
  const sec = secs.find((s) => s.stop === i); if (!sec) return;
  if (!jump) {
    // Scrolling must not take the highlight from a note the user is reading.
    const r = notes.find((n) => !n.tour && n.e.classList.contains('on'))?.e.getBoundingClientRect();
    if (r && r.bottom > 0 && r.top < innerHeight) return;
  }
  activate(notes.find((n) => n.sec === sec && n.tour));
  if (!jump) return;
  const v = wired, top = v.scrollTop - v.getBoundingClientRect().top, l = lineEl(sec, keyOf(sec.f.rows[sec.hl[0]]));
  const line = l.getBoundingClientRect().top + top - v.clientHeight * 0.3, start = sec.e.getBoundingClientRect().top + top + 20;
  v.scrollTo({ top: i ? Math.max(start, line) : start - 60, behavior: jump });
}
/** Jumps to any line of the PR. */
export function showLine(path, line) {
  const k = `n${line}`, sec = home(path, k) ?? openFile(path);
  if (!sec || !reveal(sec, k)) return;
  layoutNow(); lineEl(sec, k).scrollIntoView({ block: 'center', behavior: 'instant' });
  activate(null); lineEl(sec, k).classList.add('hl'); layout();
}
