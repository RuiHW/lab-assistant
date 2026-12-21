import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleEsmEntry } from './lib/bundle-esm.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'packages/web/src/app.js');
const cssFile = path.join(rootDir, 'packages/web/src/styles/main.css');
const outFile = path.join(rootDir, 'dist/lab-assistant-preview.html');

async function build() {
  const [cssRaw, { runtimeJs, modulesMap }] = await Promise.all([
    fs.readFile(cssFile, 'utf8'),
    bundleEsmEntry({ rootDir, entryFile, vmFilename: 'bundle.js' })
  ]);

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
