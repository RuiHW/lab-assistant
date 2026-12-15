import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'packages/web/src/app.js');
const cssFile = path.join(rootDir, 'packages/web/src/styles/main.css');
const outFile = path.join(rootDir, 'dist/lab-assistant-preview.html');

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

  // 1. Re-export blocks: export { a, b } from './x.js';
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

  // 2. Import statements: import { a, b } from './x.js';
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

  // 3. Export declarations (const/let/var/function/async function/class)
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

async function build() {
  const [cssRaw, modulesMap] = await Promise.all([
    fs.readFile(cssFile, 'utf8'),
    collectModules(entryFile)
  ]);

  const moduleEntries = Array.from(modulesMap.entries())
    .map(([id, code]) => {
      return `  ${JSON.stringify(id)}: function(require, module, exports) {\n${code}\n  }`;
    })
    .join(',\n');

  const entryId = toModuleId(entryFile);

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
  __require(${JSON.stringify(entryId)});
})();`;

  // Syntax validation via Node vm.Script
  new vm.Script(runtimeJs, { filename: 'bundle.js' });

  // Prevent accidental </script> termination inside inline script
  const safeJs = runtimeJs.replace(/<\/script>/gi, '<\\/script>');
  const safeCss = cssRaw.replace(/<\/style>/gi, '<\\/style>');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>个人湿实验科学助手 · 精简原型验收预览</title>
  <style>
${safeCss}
  </style>
</head>
<body style="margin: 0; padding: 0;">
  <div id="app"></div>
  <script>
${safeJs}
  </script>
</body>
</html>
`;

  await fs.mkdir(path.dirname(outFile), { recursive: true });
  await fs.writeFile(outFile, html, 'utf8');
  console.log(`Built standalone HTML (${modulesMap.size} modules, ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB) -> ${outFile}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
