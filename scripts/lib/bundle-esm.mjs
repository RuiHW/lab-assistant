import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

export function toModuleId(rootDir, absPath) {
  return path.relative(rootDir, absPath).replace(/\\/g, '/');
}

export function transformEsmToCjs(source, filePath, rootDir) {
  const dir = path.dirname(filePath);
  const deps = [];

  const resolveSpec = (spec) => {
    const abs = path.resolve(dir, spec);
    deps.push(abs);
    return toModuleId(rootDir, abs);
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

export async function collectModules(absEntry, rootDir) {
  const visited = new Map();
  const queue = [absEntry];

  while (queue.length > 0) {
    const current = queue.shift();
    const modId = toModuleId(rootDir, current);
    if (visited.has(modId)) continue;

    const raw = await fs.readFile(current, 'utf8');
    const transformed = transformEsmToCjs(raw, current, rootDir);
    visited.set(modId, transformed.code);

    for (const dep of transformed.deps) {
      if (!visited.has(toModuleId(rootDir, dep))) {
        queue.push(dep);
      }
    }
  }
  return visited;
}

export async function bundleEsmEntry({ rootDir, entryFile, vmFilename = 'bundle.js' }) {
  const modulesMap = await collectModules(entryFile, rootDir);
  const moduleEntries = Array.from(modulesMap.entries())
    .map(([id, code]) => `  ${JSON.stringify(id)}: function(require, module, exports) {\n${code}\n  }`)
    .join(',\n');

  const entryId = toModuleId(rootDir, entryFile);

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
})();\n`;

  new vm.Script(runtimeJs, { filename: vmFilename });

  return { runtimeJs, modulesMap, entryId };
}
