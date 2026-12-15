import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'packages/web/src/app.js');
const cssFile = path.join(rootDir, 'packages/web/src/styles/main.css');
const webPkgDir = path.join(rootDir, 'packages/web');
const outDir = path.join(rootDir, 'dist/web');

function toModuleId(absPath) {
  return path.relative(rootDir, absPath).replace(/\\/g, '/');
}

function transformEsmToCjs(source, filePath) {
  const dir = path.dirname(filePath);
  const deps = [];

  const resolveSpec = (spec) => {
    const abs = path.resolve(dir, spec);
    deps.push(abs);
    return toModuleId(abs);
  };

  let code = source;

  // 1. Re-export blocks
  code = code.replace(
    /export\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"];?/g,
    (_m, namesRaw, spec) => {
      const modId = resolveSpec(spec);
      const varName = `__reexp_${deps.length}`;
      const assignments = namesRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => {
          const parts = item.split(/\s+as\s+/);
          const orig = parts[0].trim();
          const alias = (parts[1] || parts[0]).trim();
          return `exports.${alias} = ${varName}.${orig};`;
        })
        .join(' ');
      return `const ${varName} = require('${modId}'); ${assignments}`;
    }
  );

  // 2. Import statements
  code = code.replace(
    /import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"];?/g,
    (_m, namesRaw, spec) => {
      const modId = resolveSpec(spec);
      const destructured = namesRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => {
          const parts = item.split(/\s+as\s+/);
          if (parts.length === 2) {
            return `${parts[0].trim()}: ${parts[1].trim()}`;
          }
          return parts[0].trim();
        })
        .join(', ');
      return `const { ${destructured} } = require('${modId}');`;
    }
  );

  // 3. Export declarations
  const exportedNames = [];
  code = code.replace(/export\s+async\s+function\s+([A-Za-z0-9_$]+)/g, (_m, name) => {
    exportedNames.push(name);
    return `async function ${name}`;
  });
  code = code.replace(/export\s+function\s+([A-Za-z0-9_$]+)/g, (_m, name) => {
    exportedNames.push(name);
    return `function ${name}`;
  });
  code = code.replace(/export\s+class\s+([A-Za-z0-9_$]+)/g, (_m, name) => {
    exportedNames.push(name);
    return `class ${name}`;
  });
  code = code.replace(/export\s+(const|let|var)\s+([A-Za-z0-9_$]+)/g, (_m, kind, name) => {
    exportedNames.push(name);
    return `${kind} ${name}`;
  });

  if (exportedNames.length > 0) {
    code += `\n${exportedNames.map((n) => `exports.${n} = ${n};`).join('\n')}\n`;
  }

  return { code, deps };
}

async function collectModules(absEntry) {
  const visited = new Map();
  const queue = [absEntry];

  while (queue.length > 0) {
    const current = queue.shift();
    const modId = toModuleId(current);
    if (visited.has(modId)) continue;

    const raw = await fs.readFile(current, 'utf8');
    const transformed = transformEsmToCjs(raw, current);
    visited.set(modId, transformed.code);

    for (const dep of transformed.deps) {
      if (!visited.has(toModuleId(dep))) {
        queue.push(dep);
      }
    }
  }
  return visited;
}

export async function prepareWebDist(targetOutDir = outDir) {
  const [cssRaw, modulesMap, iconSvg, manifestRaw] = await Promise.all([
    fs.readFile(cssFile, 'utf8'),
    collectModules(entryFile),
    fs.readFile(path.join(webPkgDir, 'icon.svg'), 'utf8'),
    fs.readFile(path.join(webPkgDir, 'manifest.webmanifest'), 'utf8')
  ]);

  const moduleEntries = Array.from(modulesMap.entries())
    .map(([id, code]) => `  ${JSON.stringify(id)}: function(require, module, exports) {\n${code}\n  }`)
    .join(',\n');

  const runtimeJs = `(function() {
  var __modules = {
${moduleEntries}
  };
  var __cache = {};
  function __require(id) {
    if (__cache[id]) return __cache[id].exports;
    var factory = __modules[id];
    if (!factory) {
      throw new Error('Module not found in bundle: ' + id);
    }
    var module = { exports: {} };
    __cache[id] = module;
    factory(__require, module, module.exports);
    return module.exports;
  }
  __require(${JSON.stringify(toModuleId(entryFile))});
})();\n`;

  new vm.Script(runtimeJs, { filename: 'app.bundle.js' });

  const distSw = `const CACHE_NAME = 'lab-assistant-dist-v4';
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
