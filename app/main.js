// Docent as a Mac app: a window of its own around the same local server and page.
// Links to other sites open in a peek panel over the window, with one saved sign-in for all of them.
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, WebContentsView } from 'electron';
import { isDocent, isWeb, label, pageRect, panel, parseEnv, plainAgent, target } from './lib.js';

const DIR = import.meta.dirname, ROOT = path.join(DIR, '..');
const HOME = `http://localhost:${Number(process.env.DOCENT_PORT ?? 4400)}`;
const SAFE = { sandbox: true, contextIsolation: true, nodeIntegration: false };
/** How long the panel takes to grow in and to fade out. peek.html uses the same times. */
const IN_MS = 220, OUT_MS = 150;

// One name and one data folder, however the app is started. The peek sign-in is saved there.
app.setName('Docent');
app.setPath('userData', path.join(app.getPath('appData'), 'Docent'));
if (!app.requestSingleInstanceLock()) app.exit(0);

/* ---------- the server ---------- */
let server = null, quitting = false;
/** True when Docent's own page answers on the port. */
async function alive() {
  try { return isDocent(await (await fetch(HOME, { signal: AbortSignal.timeout(1500) })).text()); } catch { return false; }
}
/** An app opened from the Dock gets a bare PATH. The login shell knows where node, gh and git are. */
function shellEnv() {
  if (process.env.SHLVL) return Promise.resolve({}); // started from a terminal, which already has it
  return new Promise((ok) => execFile(process.env.SHELL || '/bin/zsh', ['-ilc', 'echo __DOCENT__; command env; echo __DOCENT__'], { timeout: 8000 }, (_e, out) => ok(parseEnv(String(out).split('__DOCENT__\n')[1] ?? ''))));
}
/** Uses the Docent that already runs, such as one in a cmux tab. Starts its own when there is none. */
async function ensureServer() {
  if (await alive()) return;
  const env = { ...process.env, ...(await shellEnv()) };
  let err = '';
  server = spawn('node', ['server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'pipe'] });
  server.stderr.on('data', (d) => { err = (err + d).slice(-2000); process.stderr.write(d); });
  const ended = new Promise((_ok, no) => {
    server.on('error', (e) => no(new Error(`Docent could not start node: ${e.message}`)));
    server.on('exit', (code) => {
      server = null;
      if (quitting) return;
      no(new Error(err.trim() || `The Docent server stopped (code ${code}).`));
      if (win) { dialog.showErrorBox('The Docent server stopped', err.trim() || `It ended with code ${code}.`); app.quit(); }
    });
  });
  ended.catch(() => {}); // after the start, the exit handler above reports it
  const up = (async () => { for (let i = 0; i < 130; i++) { if (await alive()) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error(`Docent did not answer at ${HOME}.`); })();
  await Promise.race([up, ended]);
}

/* ---------- the peek ---------- */
let win = null, overlay = null, peek = null, peeks = null;

/** Every peek uses this one saved session, so a sign-in to a site holds for all later peeks and after a restart. */
function peekSession() {
  if (peeks) return peeks;
  peeks = session.fromPartition('persist:peek');
  peeks.setUserAgent(plainAgent(peeks.getUserAgent()));
  peeks.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write' || permission === 'fullscreen'));
  return peeks;
}
/** A site may open a small window to sign in. Anything else it opens loads in the peek itself. */
function guard(wc) {
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (!isWeb(url)) return { action: 'deny' };
    if (disposition === 'new-window') return { action: 'allow', overrideBrowserWindowOptions: { parent: win, width: 560, height: 760, backgroundColor: '#0d0f12', webPreferences: SAFE } };
    void peek?.page.webContents.loadURL(url).catch(() => {});
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => { if (!isWeb(url)) e.preventDefault(); });
  wc.on('did-create-window', (child) => guard(child.webContents));
}
/** Sends the panel's place and the site's state to the bar. */
function tell() {
  if (!peek) return void overlay.webContents.send('peek', { open: false });
  const wc = peek.page.webContents, url = wc.getURL() || peek.url, [w, h] = win.getContentSize();
  overlay.webContents.send('peek', { open: true, rect: panel(w, h), ...label(url, wc.getTitle()), loading: wc.isLoading(), error: peek.error, back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward() });
}
/** Fits the dimmed surround to the window, and the site to the panel. */
function layout() {
  const [w, h] = win.getContentSize();
  overlay.setBounds({ x: 0, y: 0, width: w, height: h });
  if (peek) { peek.page.setBounds(pageRect(panel(w, h))); tell(); }
}
/** Shows a site in the panel. With a panel already open, the site loads there. */
function openPeek(url) {
  if (peek) return void peek.page.webContents.loadURL(url).catch(() => {});
  const page = new WebContentsView({ webPreferences: { ...SAFE, session: peekSession() } }), wc = page.webContents;
  peek = { page, url, error: '' };
  page.setBackgroundColor('#0d0f12'); page.setBorderRadius(12);
  guard(wc);
  for (const e of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) wc.on(e, () => { if (peek?.page !== page) return; if (e === 'did-start-loading') peek.error = ''; tell(); });
  wc.on('did-fail-load', (_e, code, text, _url, main) => { if (main && code !== -3 && peek?.page === page) { peek.error = text; tell(); } }); // -3 is a load that another one replaced
  overlay.setVisible(true);
  layout();
  void wc.loadURL(url).catch(() => {});
  // A view cannot fade or grow. The empty panel plays the motion, and the site joins it at the end, already loading.
  setTimeout(() => { if (peek?.page !== page) return; win.contentView.addChildView(page); layout(); wc.focus(); }, IN_MS);
}
/** Removes the panel and ends its page. The sign-in stays. */
function closePeek() {
  if (!peek) return;
  const { page } = peek; peek = null;
  win.contentView.removeChildView(page); page.webContents.close();
  tell();
  setTimeout(() => { if (!peek) overlay.setVisible(false); }, OUT_MS); // after the panel has faded out
  void peeks.cookies.flushStore(); // a sign-in made in this peek is on disk before anything else happens
  win.webContents.focus();
}
/** What the bar's buttons and the menu may ask of an open peek. */
const ACTS = {
  back: () => peek.page.webContents.navigationHistory.goBack(),
  forward: () => peek.page.webContents.navigationHistory.goForward(),
  reload: () => peek.page.webContents.reload(),
  stop: () => peek.page.webContents.stop(),
  browser: () => { const url = peek.page.webContents.getURL() || peek.url; if (isWeb(url)) void shell.openExternal(url); closePeek(); },
  close: closePeek,
};
ipcMain.on('peek', (e, action) => { if (peek && e.sender === overlay?.webContents && Object.hasOwn(ACTS, action)) ACTS[action](); });

/** Docent's own page stays in the window. Any other web address opens as a peek, or in the browser on a Cmd-click. */
function route(url, disposition) {
  const to = target(url, HOME, disposition);
  if (to === 'peek') openPeek(url); else if (to === 'browser') void shell.openExternal(url);
  return to;
}

/* ---------- the window ---------- */
/** Opens Docent's page, with the peek's surround ready and hidden above it. */
function openWindow() {
  win = new BrowserWindow({ width: 1440, height: 940, minWidth: 760, minHeight: 480, title: 'Docent', backgroundColor: '#131519', show: false, webPreferences: { ...SAFE, spellcheck: false } });
  const wc = win.webContents;
  wc.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'));
  wc.setWindowOpenHandler(({ url, disposition }) => { route(url, disposition); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => { if (route(url) !== 'stay') e.preventDefault(); });

  overlay = new WebContentsView({ webPreferences: { ...SAFE, transparent: true, preload: path.join(DIR, 'peek-preload.cjs') } });
  overlay.setBackgroundColor('#00000000'); overlay.setVisible(false);
  void overlay.webContents.loadFile(path.join(DIR, 'peek.html'));
  overlay.webContents.on('will-navigate', (e) => e.preventDefault());
  win.contentView.addChildView(overlay);

  win.on('resize', layout);
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } }); // the red button hides it, and Auto-fix goes on
  win.once('ready-to-show', () => win.show());
  layout();
  void wc.loadURL(HOME);
}
/** The page the user is looking at: the peek when one is open. */
const shown = () => (peek ? peek.page : win).webContents;
/** The menu bar. Its shortcuts act on the peek while one is open. */
function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'Cmd+R', click: () => shown().reload() },
      { label: 'Back', accelerator: 'Cmd+[', click: () => shown().navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'Cmd+]', click: () => shown().navigationHistory.goForward() },
      { type: 'separator' },
      { label: 'Open Peek in Browser', accelerator: 'Shift+Cmd+O', click: () => { if (peek) ACTS.browser(); } },
      { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' },
      { type: 'separator' },
      { label: 'Developer Tools', accelerator: 'Alt+Cmd+I', click: () => shown().toggleDevTools() },
    ] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { label: 'Close', accelerator: 'Cmd+W', click: () => (peek ? closePeek() : win.hide()) }] },
  ]));
}

app.on('second-instance', () => { win?.show(); win?.focus(); });
app.on('activate', () => win?.show());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => server?.kill('SIGTERM')); // only a server this app started. One it joined keeps running
app.on('window-all-closed', () => {});

// Electron waits for this file to finish before it is ready, so the start must not be awaited here.
void app.whenReady().then(async () => {
  if (!process.execPath.includes('/Docent.app/')) app.dock?.setIcon(path.join(DIR, 'icon.png')); // the built app carries its own icon
  try { await ensureServer(); menu(); openWindow(); }
  catch (e) { dialog.showErrorBox('Docent did not start', e instanceof Error ? e.message : String(e)); app.quit(); }
});
