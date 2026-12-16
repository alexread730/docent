import { $, $$, ask, base, call, el, esc, md, oops, S, tok } from '/lib.js';

const ABOUT = { 'verify-diff': ['Check seven gates, then fix what fails.', 'Check seven gates. Report only.'], 'review-branch': ['Check every line against house rules.'], 'mp-code-review': ['Standards and ticket, side by side.'], 'pr-review': ['Draft comments for you to approve.'] };
const busy = (r) => r && ['preparing', 'running', 'waiting'].includes(r.status);
export const close = () => { $('#over').innerHTML = ''; };

/** The Review menu. The best fit for this PR comes first. */
export function menu(pr, run, onStart) {
  if ($('.pop')) return close();
  const order = pr.mine ? ['verify-diff', 'review-branch', 'mp-code-review', 'pr-review'] : ['pr-review', 'review-branch', 'mp-code-review', 'verify-diff'], t = S.usage?.typical ?? {};
  $('#over').innerHTML = `<div class="pop" role="menu">${run ? `<button class="o" role="menuitem" data-last><b>${busy(run) ? 'See the review in progress' : 'See the last review'}</b><small>${esc(run.skill)}${run.head !== pr.head ? ', before the latest commits' : ''}</small></button>` : ''}
    ${order.map((s) => `<button class="o" role="menuitem" data-a="${s}" ${busy(run) ? 'disabled style="opacity:.45"' : ''}><b>${s}</b><small>${ABOUT[s][pr.mine ? 0 : 1] ?? ABOUT[s][0]}${t[s] ? ` Usually <b>${tok(t[s])}</b> tokens.` : ''}</small></button>`).join('')}
    <label class="deep"><input type="checkbox" id="deep">Deeper pr-review. Finds more, uses more.</label>
    <div class="f">${pr.mine ? 'This is your PR. Commits, pushes and comments wait for your approval.' : `This is ${esc(pr.author)}’s PR. Docent can’t change the code, and comments wait for your approval.`}</div></div>`;
  $('[data-last]')?.addEventListener('click', () => panel(pr, run));
  $$('.pop [data-a]').forEach((b) => (b.onclick = () => { const deep = $('#deep').checked; call('review', { id: pr.id, skill: b.dataset.a, deep }).then((r) => { onStart(r); panel(pr, r); }).catch(oops); }));
  $('.pop .o').focus();
}

let shown = null;
export const isOpen = (id) => !!$('#run') && shown?.pr.id === id;
/** Draws the review panel, and keeps the reply box and scroll position on updates. */
export function panel(pr, run, see) {
  panel.see = see ?? panel.see;
  const fresh = !$('#run') || shown?.run.id !== run.id; shown = { pr, run };
  if (fresh) {
    $('#over').innerHTML = `<aside id="run" aria-label="${esc(run.skill)}"><div class="top"><h2><span>${esc(run.skill)}</span><button class="x" aria-label="Close">×</button></h2><div class="status"></div></div><div class="log"></div><form class="reply"><textarea aria-label="Reply" placeholder="Reply"></textarea><button class="btn">Send</button></form></aside>`;
    $('#run .x').onclick = close;
    const f = $('#run .reply'), box = $('textarea', f);
    f.onsubmit = (e) => { e.preventDefault(); const text = box.value.trim(); if (text) call('review/reply', { id: pr.id, text }).then(() => (box.value = '')).catch(oops); };
    box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } };
    panel.n = -1; panel.sig = '';
  }
  const st = $('#run .status'), on = busy(run), mins = Math.max(1, Math.round((run.ended - run.started) / 60000));
  st.innerHTML = `${on && run.status !== 'waiting' ? '<span class="dot"></span>' : ''}${on ? '<button class="link" id="halt">Stop</button>' : ''}<span></span>`;
  st.lastElementChild.textContent = run.status === 'waiting' ? 'Waiting for you' : on ? run.activity : `${{ done: 'Finished', stopped: 'Stopped', failed: 'Did not finish' }[run.status]}${run.ended ? ` in ${mins} min` : ''}${run.tokens ? `, ${tok(run.tokens)} tokens` : ''}`;
  if ($('#halt')) $('#halt').onclick = () => call('review/stop', { id: pr.id }).catch(oops);
  $('#run .reply').hidden = on || !run.session;
  const log = $('#run .log'), sig = JSON.stringify([run.items.length, run.findings, run.approvals.map((a) => a.id)]);
  if (sig === panel.sig) return;
  panel.sig = sig;
  const end = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.innerHTML = run.items.map((m) => `<div class="msg ${m.who}">${m.who === 'claude' ? `<div class="md">${md(m.text)}</div>` : esc(m.text)}</div>`).join('') +
    (run.findings.length ? `<div class="find-list">${run.findings.map((f, i) => `<button data-f="${i}"><span class="lv">${esc(f.title)}</span><small>${esc(base(f.path))}:${f.line}</small></button>`).join('')}</div>` : '') +
    run.approvals.map((a) => `<div class="ask" data-id="${esc(a.id)}"><b>${esc(a.title)}</b><p style="margin-bottom:0">${esc(a.why)}</p><pre>${esc(a.detail)}</pre><div class="act"><button class="btn" data-y>Approve</button>${a.remember ? '<button class="btn q" data-r>Approve for this run</button>' : ''}<button class="btn q" data-n>Decline</button></div></div>`).join('') ||
    '<div class="msg docent">The report appears here as it is written.</div>';
  $$('[data-f]', log).forEach((b) => (b.onclick = () => panel.see?.(run.findings[+b.dataset.f])));
  $$('.ask', log).forEach((c) => { const say = (yes, remember) => { $$('button', c).forEach((b) => (b.disabled = true)); call('review/answer', { id: pr.id, approval: c.dataset.id, yes, remember }).catch(oops); };
    $('[data-y]', c).onclick = () => say(true, false); $('[data-n]', c).onclick = () => say(false, false); if ($('[data-r]', c)) $('[data-r]', c).onclick = () => say(true, true); });
  if (fresh || end || run.approvals.length) log.scrollTop = log.scrollHeight;
}
