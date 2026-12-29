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

export function resolveBuildLabConfig(opts = {}, env = process.env) {
  let googleClientId = String(opts.googleClientId ?? env.LAB_GOOGLE_CLIENT_ID ?? '').trim();
  if (!googleClientId) {
    const reversed = String(opts.reversedClientId ?? env.LAB_GOOGLE_REVERSED_CLIENT_ID ?? '').trim();
    const prefix = 'com.googleusercontent.apps.';
    if (reversed.toLowerCase().endsWith('.apps.googleusercontent.com')) {
      googleClientId = reversed;
    } else if (reversed.toLowerCase().startsWith(prefix)) {
      const body = reversed.slice(prefix.length).replace(/:\/.*$/, '').trim();
      if (body) googleClientId = `${body}.apps.googleusercontent.com`;
    }
  }
  const googleClientSecret = String(opts.googleClientSecret ?? env.LAB_GOOGLE_CLIENT_SECRET ?? '').trim();
  const cfg = {};
  if (googleClientId) cfg.googleClientId = googleClientId;
  if (googleClientSecret) cfg.googleClientSecret = googleClientSecret;
  return Object.keys(cfg).length > 0 ? cfg : null;
}

export async function prepareWebDist(targetOutDir = outDir, options = {}) {
  const [cssRaw, { runtimeJs, modulesMap }, iconSvg, manifestRaw, privacyHtml] = await Promise.all([
    fs.readFile(cssFile, 'utf8'),
    bundleEsmEntry({ rootDir, entryFile, vmFilename: 'app.bundle.js' }),
    fs.readFile(path.join(webPkgDir, 'icon.svg'), 'utf8'),
    fs.readFile(path.join(webPkgDir, 'manifest.webmanifest'), 'utf8'),
    fs.readFile(path.join(webPkgDir, 'privacy.html'), 'utf8')
  ]);

  const labConfig = resolveBuildLabConfig(options, process.env);
  const configScript = labConfig
    ? `  <script>window.__LAB_CONFIG__=${JSON.stringify(labConfig).replace(/</g, '\\u003c')};</script>\n`
    : '';

  const distSw = `const CACHE_NAME = 'lab-assistant-dist-v12';
const PRECACHE_ASSETS = [
  './index.html',
  './privacy.html',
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
  <meta name="theme-color" content="#1E5A94" />
  <meta name="description" content="Lab Assistant (湿实验科学助手) — Local-first wet-lab workbench for animal cohorts, cryoboxes, qPCR, gel analysis, and optional Google Drive sync." />
  <title>个人湿实验科学助手 · Lab Assistant</title>
  <link rel="manifest" href="./manifest.webmanifest" />
  <link rel="icon" href="./icon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body style="margin: 0; padding: 0;">
  <div id="app"></div>
  <noscript>
    <main style="max-width: 720px; margin: 24px auto; padding: 16px; font-family: sans-serif; line-height: 1.6;">
      <h1>Lab Assistant (湿实验科学助手)</h1>
      <p>Local-first wet-lab workbench for animal cohorts, cryobox storage, qPCR, WB/agarose gel analysis, CRISPR amplicon QC, and optional Google Drive (<code>drive.file</code>) sync.</p>
      <p><a href="./privacy.html">Privacy Policy / 隐私政策</a> · <a href="https://github.com/RuiHW/lab-assistant">GitHub</a></p>
    </main>
  </noscript>
${configScript}  <script src="./app.bundle.js"></script>
</body>
</html>
`;

  await fs.mkdir(targetOutDir, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(targetOutDir, 'index.html'), distHtml, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'privacy.html'), privacyHtml, 'utf8'),
    fs.writeFile(path.join(targetOutDir, '.nojekyll'), '', 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'styles.css'), cssRaw, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'app.bundle.js'), runtimeJs, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'icon.svg'), iconSvg, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'manifest.webmanifest'), manifestRaw, 'utf8'),
    fs.writeFile(path.join(targetOutDir, 'sw.js'), distSw, 'utf8')
  ]);

  return {
    outDir: targetOutDir,
    moduleCount: modulesMap.size,
    bundleKb: Number((Buffer.byteLength(runtimeJs) / 1024).toFixed(1)),
    hasBuiltInGoogleConfig: Boolean(labConfig)
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  prepareWebDist()
    .then((res) => {
      console.log(`Prepared dist/web (${res.moduleCount} modules, bundle ${res.bundleKb} KB, googleConfig=${res.hasBuiltInGoogleConfig ? 'injected' : 'none'}) -> ${res.outDir}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
