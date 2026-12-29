import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error The app is plain JavaScript, with no types.
import { BAR, EDGE, isDocent, label, pageRect, panel, parseEnv, plainAgent, target } from '../app/lib.js';

const HOME = 'http://localhost:4400';

test('a link to another site opens as a peek', () => {
  assert.equal(target('https://github.com/AdCellerant/ai/pull/365', HOME, 'foreground-tab'), 'peek');
  assert.equal(target('https://adcellerant.atlassian.net/browse/ADC-1', HOME), 'peek');
});

test("Docent's own pages stay in the window", () => {
  assert.equal(target(`${HOME}/ai/365`, HOME), 'stay');
});

test('another port on this Mac is another site', () => {
  assert.equal(target('http://localhost:3000/', HOME), 'peek');
});

test('a Cmd-click goes to the browser', () => {
  assert.equal(target('https://github.com/', HOME, 'background-tab'), 'browser');
});

test('an address that is not a web address is dropped', () => {
  for (const url of ['claude://code/new', 'file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@b.c']) assert.equal(target(url, HOME), 'drop');
});

test('the panel keeps Docent in view at both sides and the site sits under the bar', () => {
  const p = panel(1400, 900);
  assert.deepEqual(p, { x: 140, y: EDGE, width: 1120, height: 900 - EDGE * 2 });
  assert.deepEqual(pageRect(p), { x: 140, y: EDGE + BAR, width: 1120, height: 900 - EDGE * 2 - BAR });
});

test('the panel never grows past a narrow window', () => {
  const p = panel(760, 480);
  assert.equal(p.width, 760 - EDGE * 2);
  assert.equal(p.x, EDGE);
});

test('the bar shows the site, then the page title', () => {
  assert.deepEqual(label('https://www.github.com/a/b', 'a/b'), { host: 'github.com', title: 'a/b' });
  assert.deepEqual(label('https://github.com/a/b', 'https://github.com/a/b'), { host: 'github.com', title: '' });
});

test('the shell environment keeps a value that runs over several lines', () => {
  assert.deepEqual(parseEnv('PATH=/opt/homebrew/bin:/usr/bin\nNOTE=one\ntwo\nEMPTY=\n'), { PATH: '/opt/homebrew/bin:/usr/bin', NOTE: 'one\ntwo', EMPTY: '' });
});

test('only the Docent page counts as a running Docent', () => {
  assert.equal(isDocent('<title>Docent</title><script type="application/json" id="boot">{}</script>'), true);
  assert.equal(isDocent('<title>Some other app</title>'), false);
});

test('sites see a plain browser name', () => {
  assert.equal(plainAgent('Mozilla/5.0 (Macintosh) Chrome/156.0.0.0 docent/0.1.0 Electron/45.8.2 Safari/537.36'), 'Mozilla/5.0 (Macintosh) Chrome/156.0.0.0 Safari/537.36');
});
