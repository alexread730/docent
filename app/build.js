// Builds dist/Docent.app: Electron's own app with Docent's name and icon.
// The app holds no Docent code. It loads app/main.js from this folder, so `git pull` updates it with no new build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = import.meta.dirname, ROOT = path.join(DIR, '..');
const OUT = path.join(ROOT, 'dist/Docent.app'), RES = path.join(OUT, 'Contents/Resources'), STAMP = path.join(RES, 'docent.stamp');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });

// Asking for the package downloads Electron on first use, and gives the path to its program.
const require = createRequire(import.meta.url);
const SRC = path.resolve(require('electron'), '../../..');
const version = require('electron/package.json').version;
const stamp = createHash('sha256').update([version, ROOT, readFileSync(import.meta.filename), readFileSync(path.join(DIR, 'icon.png'))].join('\0')).digest('hex');
if (existsSync(STAMP) && readFileSync(STAMP, 'utf8') === stamp) process.exit(0);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.dirname(OUT), { recursive: true });
run('/usr/bin/ditto', SRC, OUT);

const plist = path.join(OUT, 'Contents/Info.plist');
for (const [key, value] of [['CFBundleName', 'Docent'], ['CFBundleDisplayName', 'Docent'], ['CFBundleIdentifier', 'local.docent'], ['CFBundleIconFile', 'docent.icns']]) {
  try { run('/usr/libexec/PlistBuddy', '-c', `Set :${key} ${value}`, plist); } catch { run('/usr/libexec/PlistBuddy', '-c', `Add :${key} string ${value}`, plist); }
}

// The icon, in the sizes macOS asks for.
const set = path.join(mkdtempSync(path.join(os.tmpdir(), 'docent-')), 'docent.iconset');
mkdirSync(set);
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) run('/usr/bin/sips', '-z', String(size * scale), String(size * scale), path.join(DIR, 'icon.png'), '--out', path.join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`));
run('/usr/bin/iconutil', '-c', 'icns', set, '-o', path.join(RES, 'docent.icns'));
rmSync(path.dirname(set), { recursive: true, force: true });

rmSync(path.join(RES, 'default_app.asar'), { force: true });
mkdirSync(path.join(RES, 'app'));
writeFileSync(path.join(RES, 'app/package.json'), JSON.stringify({ name: 'docent', productName: 'Docent', version: '0.1.0', type: 'module', main: 'main.js' }));
writeFileSync(path.join(RES, 'app/main.js'), `await import(${JSON.stringify(pathToFileURL(path.join(DIR, 'main.js')).href)});\n`);
writeFileSync(STAMP, stamp);

// The changes above break Electron's signature. A local signature is enough for an app that never leaves this Mac.
run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', OUT);
console.log(`Built ${path.relative(ROOT, OUT)}`);
