import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

if (fs.existsSync(DIST)) {
  fs.rmSync(DIST, { recursive: true });
}
fs.mkdirSync(DIST, { recursive: true });

const commonOptions = {
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  format: 'esm',
  sourcemap: false,
  minify: false,
  treeShaking: true,
};

// 1. Background service worker
await esbuild.build({
  ...commonOptions,
  entryPoints: [path.join(ROOT, 'src/background.ts')],
  outfile: path.join(DIST, 'background.js'),
  format: 'esm',
});
console.log('[Build] ✓ background.js (ESM service worker)');

// 2. Side panel script
const sidepanelSrcDir = path.join(ROOT, 'src/sidepanel');
if (fs.existsSync(path.join(sidepanelSrcDir, 'sidepanel.ts'))) {
  await esbuild.build({
    ...commonOptions,
    entryPoints: [path.join(sidepanelSrcDir, 'sidepanel.ts')],
    outfile: path.join(DIST, 'sidepanel/sidepanel.js'),
    format: 'esm',
  });
  console.log('[Build] ✓ sidepanel/sidepanel.js');
}

// 3. Popup script
const popupSrcDir = path.join(ROOT, 'src/popup');
if (fs.existsSync(path.join(popupSrcDir, 'popup.ts'))) {
  await esbuild.build({
    ...commonOptions,
    entryPoints: [path.join(popupSrcDir, 'popup.ts')],
    outfile: path.join(DIST, 'popup/popup.js'),
    format: 'esm',
  });
  console.log('[Build] ✓ popup/popup.js');
}

// 4. Static assets
const staticFiles = [
  { src: 'src/manifest.json', dst: 'manifest.json' },
];

// Copy popup HTML & CSS
const popupStaticFiles = ['popup.html', 'popup.css'];
fs.mkdirSync(path.join(DIST, 'popup'), { recursive: true });
for (const f of popupStaticFiles) {
  const src = path.join(popupSrcDir, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST, 'popup', f));
    staticFiles.push({ src: `src/popup/${f}`, dst: `popup/${f}` });
  }
}

// Copy sidepanel HTML & CSS
const sidepanelStaticFiles = ['sidepanel.html', 'sidepanel.css'];
fs.mkdirSync(path.join(DIST, 'sidepanel'), { recursive: true });
for (const f of sidepanelStaticFiles) {
  const src = path.join(sidepanelSrcDir, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST, 'sidepanel', f));
    staticFiles.push({ src: `src/sidepanel/${f}`, dst: `sidepanel/${f}` });
  }
}

for (const { src, dst } of staticFiles) {
  const srcPath = path.join(ROOT, src);
  const dstPath = path.join(DIST, dst);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, dstPath);
  }
}

const iconsSrcDir = path.join(ROOT, 'src/icons');
if (fs.existsSync(iconsSrcDir)) {
  fs.cpSync(iconsSrcDir, path.join(DIST, 'icons'), { recursive: true });
}

console.log('[Build] ✓ Static assets copied');
console.log('[Build] Pluga Extension build complete → dist/\n');
