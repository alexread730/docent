import { $, call, cap, esc, oops } from '/lib.js';
import { close } from '/review.js';

const FRESH = 60_000;
let items = [], next = null, at = 0, loading = null;

const day = (t) => { const d = new Date(t); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }); };

/** Loads the newest reviews, unless the list is less than a minute old. */
export function warm() {
  if (Date.now() - at < FRESH) return Promise.resolve();
  return (loading ??= call('reviewed').then((r) => { items = r.items; next = r.next; at = Date.now(); }).finally(() => (loading = null)));
}

const line = (r, here) => `<button class="o" data-r="${esc(r.id)}" ${r.id === here ? 'aria-current="page"' : ''}><b>${esc(r.title)}</b><small><span>${esc(r.repo)} ${r.n} · ${esc(r.author)}</span><span class="tag ${r.state}">${cap(r.state)}</span></small><small><span>${esc(r.verdict)}${r.at ? `, ${day(r.at)}` : ''}</span>${r.report ? '<em>Docent report</em>' : ''}</small></button>`;

/** The list of PRs the user reviewed. "here" is the PR on screen, and "pick" opens one. */
export async function reviews(here, pick) {
  if ($('.pop.past')) return close();
  $('#over').innerHTML = '<div class="pop past" role="dialog" aria-label="Your past reviews"><p>Loading your reviews</p></div>';
  const box = $('.pop.past');
  const draw = () => {
    if (!box.isConnected) return;
    const top = box.scrollTop;
    box.innerHTML = items.length ? items.toSorted((a, b) => b.at - a.at).map((r) => line(r, here)).join('') + (next ? '<button class="o more">Show more</button>' : '') : '<p>You have not reviewed any PRs yet.</p>';
    box.scrollTop = top;
  };
  box.onclick = async (e) => {
    const r = e.target.closest('[data-r]'), more = e.target.closest('.more');
    if (r) { close(); return pick(items.find((x) => x.id === r.dataset.r)); }
    if (!more) return;
    more.disabled = true; more.textContent = 'Loading';
    const from = next;
    try {
      const page = await call('reviewed', { after: from });
      // A refresh may have started the list again while this page loaded.
      if (from === next) { const ids = new Set(items.map((x) => x.id)); items = [...items, ...page.items.filter((x) => !ids.has(x.id))]; next = page.next; }
    } catch (x) { oops(x); }
    draw();
  };
  if (!items.length) { const old = await call('reviewed', { saved: true }).catch(() => null); if (old && !items.length) { items = old.items; next = old.next; } }
  if (items.length) { draw(); $('.o', box)?.focus(); }
  try { await warm(); const on = document.activeElement?.dataset?.r; draw(); ($(`[data-r="${on}"]`, box) ?? $('.o', box))?.focus({ preventScroll: true }); } catch (e) { if (items.length) oops(e); else if (box.isConnected) $('p', box).textContent = e.message; }
}
