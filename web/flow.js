import { $, $$, esc, S } from '/lib.js';

/** True when the steps go right lane by lane, turn once at most, and come back lane by lane. */
export function isLoop(flow) {
  let lane = -1, leg = 'out';
  for (const s of flow.steps) {
    const ok = s.leg === 'out' ? leg === 'out' && s.lane === lane + 1 : s.leg === 'turn' ? leg === 'out' && s.lane === lane + 1 && s.lane === flow.lanes.length - 1 : leg !== 'out' ? s.lane === lane - 1 : s.lane === lane - 1 || s.lane === lane;
    if (!ok) return false;
    lane = s.lane; leg = s.leg;
  }
  return true;
}
let flow, rows;
export function drawFlow(view, d, see) {
  flow = d.tour.flow;
  const n = flow.lanes.length, loop = isLoop(flow), back = flow.steps.some((s) => s.leg === 'back');
  // Every row keeps one element across all steps, so it can be seen moving, merging or leaving.
  rows = [...new Set(flow.steps.flatMap((s) => s.rows.map((r) => r.id)))];
  const last = flow.steps.length - 1;
  view.innerHTML = `<div id="flow" class="${loop ? '' : 'list'}"><h2>${esc(flow.title)}</h2><p>${esc(flow.intro)}</p>
    <div class="map ${back ? '' : 'one'}" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${flow.lanes.map((l, i) => `<div class="col" style="grid-column:${i + 1};grid-row:1">${esc(l)}</div>`).join('')}
    ${flow.steps.map((s, i) => `<button class="node ${s.leg === 'back' || (s.leg === 'turn') ? 'back' : 'go'} ${s.leg === 'turn' ? 'turn' : ''} ${i === last || (loop && flow.steps[i + 1].lane === s.lane) ? 'last' : ''}" data-i="${i}" style="${loop ? `grid-column:${s.lane + 1};${s.leg === 'turn' ? '' : `grid-row:${s.leg === 'back' ? 3 : 2}`}` : ''}"><b>${esc(s.label)}</b><small>${esc(s.detail)}</small></button>`).join('')}</div>
    <div class="now"><div id="say" aria-live="polite"></div><div><div class="cap" id="cap"></div><div id="fields" class="fields"></div><div class="stage" id="stage">${rows.map(() => '<div class="bar"><span></span><i></i><span></span></div>').join('')}</div></div></div></div>`;
  $$('.node', view).forEach((b) => (b.onclick = () => step(+b.dataset.i, see)));
  step(Math.min(S.step, last), see);
}
export function step(k, see) {
  const s = flow.steps[k]; if (!s) return;
  S.step = k; see ??= step.see; step.see = see;
  $$('.node').forEach((b, i) => { b.classList.toggle('on', i === k); b.classList.toggle('past', i < k); i === k ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'); });
  const end = k === flow.steps.length - 1;
  $('#say').innerHTML = `<h3>${esc(s.title)}</h3><p>${esc(s.text)}</p><div class="act"><button class="btn" id="nx">${end ? 'Start again' : 'Next'}</button><button class="btn q" id="sc">See the code</button></div>`;
  $('#nx').onclick = () => step(end ? 0 : k + 1); $('#sc').onclick = () => see(s);
  $('#cap').textContent = s.caption;
  const has = s.rows.length > 0, max = Math.max(1, ...flow.steps.flatMap((x) => x.rows.map((r) => r.value)));
  $('#fields').hidden = has; $('#stage').hidden = !has;
  if (!has) { $('#fields').innerHTML = s.fields.map((f) => `<div class="${f.changed ? 'new' : ''}">${esc(f.name)}<span>${esc(f.note)}</span></div>`).join(''); return; }
  $('#stage').style.height = `${Math.max(...flow.steps.map((x) => x.rows.length)) * 42}px`;
  $$('#stage .bar').forEach((b, i) => {
    const at = s.rows.findIndex((r) => r.id === rows[i]), r = s.rows[at];
    b.style.opacity = r ? 1 : 0; if (!r) return;
    const [a, bar, v] = b.children; a.textContent = r.label; v.textContent = r.value; bar.style.width = `${Math.max(0, r.value) / max * 100}%`;
    b.style.transform = `translateY(${at * 42}px)`;
  });
}
