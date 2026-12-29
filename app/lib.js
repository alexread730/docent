/** Helpers with no Electron in them, so the tests can load them. */

/** True when the text is Docent's own page. Another program may hold the port. */
export const isDocent = (html) => html.includes('<title>Docent</title>') && html.includes('id="boot"');

/** Reads the output of `env`. A line that does not start a variable continues the one before it. */
export function parseEnv(text) {
  const out = {}; let key = null;
  for (const line of text.replace(/\n$/, '').split('\n')) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) { key = m[1]; out[key] = m[2]; } else if (key) out[key] += `\n${line}`;
  }
  return out;
}

export const isWeb = (url) => /^https?:\/\//i.test(url);

/**
 * Where a link from Docent's page goes: `stay` for Docent's own pages, `peek`
 * for another site, `browser` for a Cmd-click, and `drop` for anything that is
 * not a web address.
 */
export function target(url, home, disposition = 'default') {
  if (!isWeb(url)) return 'drop';
  if (new URL(url).origin === home) return 'stay';
  return disposition === 'background-tab' ? 'browser' : 'peek';
}

export const BAR = 44, EDGE = 12;
/** The peek panel inside a window of the given size: most of the width, and Docent still in view at both sides. */
export function panel(w, h) {
  const width = Math.max(0, Math.min(w - EDGE * 2, Math.max(Math.round(w * 0.8), 760)));
  return { x: Math.round((w - width) / 2), y: EDGE, width, height: Math.max(0, h - EDGE * 2) };
}
/** The part of the panel under its bar, where the site shows. */
export const pageRect = (p) => ({ x: p.x, y: p.y + BAR, width: p.width, height: Math.max(0, p.height - BAR) });

/** The address as the bar shows it: the site, then the page title. */
export function label(url, title) {
  let host = url;
  try { host = new URL(url).host.replace(/^www\./, ''); } catch { /* shown as it is */ }
  return { host, title: title && title !== url ? title : '' };
}

/** The browser name sites see. The Electron and app parts are removed, because some sign-in pages refuse them. */
export const plainAgent = (ua) => ua.replace(/ (?:Electron|docent)\/\S+/gi, '');
