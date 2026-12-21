import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleEsmEntry } from './lib/bundle-esm.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'packages/web/src/app.js');
const cssFile = path.join(rootDir, 'packages/web/src/styles/main.css');
const webPkgDir = path.join(rootDir, 'packages/web');
const outDir = path.join(rootDir, 'dist/web');

export async function prepareWebDist(targetOutDir = outDir) {
  const [cssRaw, { runtimeJs, modulesMap }, iconSvg, manifestRaw] = await Promise.all([
    fs.readFile(cssFile, 'utf8'),
    bundleEsmEntry({ rootDir, entryFile, vmFilename: 'app.bundle.js' }),
    fs.readFile(path.join(webPkgDir, 'icon.svg'), 'utf8'),
    fs.readFile(path.join(webPkgDir, 'manifest.webmanifest'), 'utf8')
  ]);

  const distSw = `const CACHE_NAME = 'lab-assistant-dist-v7';
const PRECACHE_ASSETS = [
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './styles.css',
  './app.bundle.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        fetch(req)
          .then((res) => {
            if (res && res.ok) {
              caches.open(CACHE_NAME).then((c) => c.put(req, res.clone())).catch(() => {});
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) {
          caches.open(CACHE_NAME).then((c) => c.put(req, res.clone())).catch(() => {});
        }
        return res;
      });
    })
  );
});
`;

  const distHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#3F6F58" />
  <title>个人湿实验科学助手 · Lab Assistant</title>
  <link rel="manifest" href="./manifest.webmanifest" />
  <link rel="icon" href="./icon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body style="margin: 0; padding: 0;">
  <div id="app"></div>
  <script src="./app.bundle.js"></script>
</body>
</html>
`;

  await fs.mkdir(targetOutDir, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(targetOutDir, 'index.html'), distHtml, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'styles.css'), cssRaw, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'app.bundle.js'), runtimeJs, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'icon.svg'), iconSvg, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'manifest.webmanifest'), manifestRaw, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'sw.js'), distSw, 'utf8')
  ]);

  return {
    outDir: targetOutDir,
    moduleCount: modulesMap.size,
    bundleKb: Number((Buffer.byteLength(runtimeJs) / 1024).toFixed(1))
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  prepareWebDist()
    .then((res) => {
      console.log(`Prepared dist/web (${res.moduleCount} modules, bundle ${res.bundleKb} KB) -> ${res.outDir}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
