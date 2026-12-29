// The bar and the dimmed surround of the peek panel. The site itself is a separate view that the app lays on top.
const $ = (id) => document.getElementById(id);
const RELOAD = 'M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.7h-2.7', STOP = 'm4 4 8 8M12 4l-8 8';

let loading = false;
window.peek.on((s) => {
  document.body.classList.toggle('on', s.open);
  if (!s.open) return;
  const p = $('panel').style;
  p.left = `${s.rect.x}px`; p.top = `${s.rect.y}px`; p.width = `${s.rect.width}px`; p.height = `${s.rect.height}px`;
  loading = s.loading;
  document.body.classList.toggle('loading', loading);
  $('host').textContent = s.host;
  $('title').textContent = s.error ? ` did not load: ${s.error}` : s.title ? `/ ${s.title}` : '';
  $('url').classList.toggle('bad', !!s.error);
  $('back').disabled = !s.back; $('forward').disabled = !s.forward;
  $('spin').setAttribute('d', loading ? STOP : RELOAD);
  $('reload').setAttribute('aria-label', loading ? 'Stop' : 'Reload');
});

for (const id of ['back', 'forward', 'browser', 'close']) $(id).onclick = () => window.peek.do(id);
$('reload').onclick = () => window.peek.do(loading ? 'stop' : 'reload');
$('scrim').onclick = () => window.peek.do('close');
// Escape closes only from the bar. Inside the site, Escape belongs to the site.
addEventListener('keydown', (e) => { if (e.key === 'Escape') window.peek.do('close'); });
