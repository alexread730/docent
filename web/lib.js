export const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstElementChild; };
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const tok = (n) => (n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`);
export const base = (p) => p.slice(p.lastIndexOf('/') + 1);

const LEVEL = { fix: 'Fix', check: 'Check', note: 'Finding' };
/** The label of a finding. The list and the notes beside the code show the same one. */
export const level = (l) => `<span class="lv ${l === 'note' ? 'soft' : ''}">${LEVEL[l]}</span>`;
export const busy = (r) => !!r && ['preparing', 'running', 'waiting'].includes(r.status);

const STATUS = {
  approved: ['Approved', '<circle cx="8" cy="8" r="6.25"/><path d="m5.3 8.2 1.9 1.9 3.6-4"/>'],
  changes: ['Changes requested', '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.6v4M6 6.6h4M6 10.9h4"/>'],
  waiting: ['Awaiting approval', '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.7V8l2.2 1.4"/>'],
};
/** The review status of a PR: an icon, or an icon with its text. */
export function status(p, full) {
  const s = STATUS[p.review]; if (!s) return '';
  const icon = (label) => `<svg viewBox="0 0 16 16" ${label}>${s[1]}</svg>`;
  return full ? `<span class="rv ${p.review}">${icon('aria-hidden="true"')}${s[0]}</span>` : `<span class="rv ${p.review}" title="${s[0]}">${icon(`role="img" aria-label="${s[0]}"`)}</span>`;
}

/** Everything the page knows. */
export const S = { items: [], jira: null, spaces: { ready: true, note: '', open: {} }, item: null, itemData: new Map(), prs: [], usage: null, auto: {}, marks: {}, problem: null, pr: null, view: 'sprint', stop: 0, step: 0, open: {}, data: new Map(), making: new Set(), tourError: new Map() };
export const prById = (id) => S.prs.find((p) => p.id === id);

const post = (path, body, signal) => fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
async function fail(res) { const e = new Error((await res.json().catch(() => ({}))).error ?? 'Docent did not answer.'); e.limit = res.status === 429; return e; }

/** Calls the server. At the daily limit it asks once, then goes on if the user agrees. */
export async function call(path, body = {}) {
  const res = await post(path, body);
  if (res.ok) return res.json();
  const e = await fail(res);
  if (e.limit && !body.force && (await ask('You reached your daily limit.', 'Go on anyway'))) return call(path, { ...body, force: true });
  throw e;
}
/** Calls the server and hands over text as it arrives. */
export async function stream(path, body, on) {
  const res = await post(path, body);
  if (!res.ok) {
    const e = await fail(res);
    if (e.limit && !body.force && (await ask('You reached your daily limit.', 'Go on anyway'))) return stream(path, { ...body, force: true }, on);
    throw e;
  }
  const r = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let s = '';
  for (;;) { const { done, value } = await r.read(); if (done) return s; s += value; on(s); }
}

/** Shows a short message. With an action it resolves true when the user picks it. */
export function ask(text, action) {
  $('.toast')?.remove();
  return new Promise((ok) => {
    const t = el(`<div class="toast" role="status"><span></span>${action ? '<button></button>' : ''}</div>`);
    $('span', t).textContent = text;
    const end = (v) => { t.remove(); ok(v); };
    if (action) { const b = $('button', t); b.textContent = action; b.onclick = () => end(true); }
    document.body.append(t); setTimeout(() => end(false), action ? 12000 : 5000);
  });
}
export const oops = (e) => void ask(e.message ?? String(e));

const ITEM = /^(\s*)([-*]|\d+\.) +(.*)/;
/** Reads one list from line i. Deeper items become a list inside their parent, and a new kind of marker starts a new list. */
function list(lines, i, inline) {
  const kind = (m) => (/\d/.test(m[2]) ? 'ol' : 'ul'), first = ITEM.exec(lines[i]), at = first[1].length, tag = kind(first), items = [];
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (m && m[1].length > at + 1) { const r = list(lines, i, inline); items.at(-1).sub += r.html; i = r.i; continue; }
    if (m ? m[1].length < at || kind(m) !== tag : !/^\s{2,}\S/.test(lines[i])) break;
    const now = items.at(-1);
    if (m) items.push({ text: m[3], sub: '' }); else if (now.sub) now.sub += `<p>${inline(lines[i].trim())}</p>`; else now.text += ` ${lines[i].trim()}`;
    i++;
  }
  const from = parseInt(first[2], 10);
  return { i, html: `<${tag}${from > 1 ? ` start="${from}"` : ''}>${items.map((x) => `<li>${inline(x.text)}${x.sub}</li>`).join('')}</${tag}>` };
}

/** Small, safe Markdown: text is escaped first, so a report cannot add its own HTML. */
export function md(src) {
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  const out = [], lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) { const c = []; while (++i < lines.length && !/^\s*```/.test(lines[i])) c.push(lines[i]); out.push(`<pre><code>${esc(c.join('\n'))}</code></pre>`); }
    else if (/^#{1,6} /.test(l)) out.push(`<h4>${inline(l.replace(/^#+ /, ''))}</h4>`);
    else if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows = []; for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) if (!/^[\s|:-]+$/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/)); i--;
      out.push(`<table>${rows.map((r, k) => `<tr>${r.map((c) => `<t${k ? 'd' : 'h'}>${inline(c.trim())}</t${k ? 'd' : 'h'}>`).join('')}</tr>`).join('')}</table>`);
    } else if (ITEM.test(l)) { const r = list(lines, i, inline); out.push(r.html); i = r.i - 1;
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(l) || !l.trim()) continue;
    else { const p = [l]; while (i + 1 < lines.length && lines[i + 1].trim() && !/^\s*(```|#|\||[-*] |\d+\. )/.test(lines[i + 1])) p.push(lines[++i]); out.push(`<p>${inline(p.join(' '))}</p>`); }
  }
  return out.join('');
}
