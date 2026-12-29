import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const WORKSPACE = path.resolve(__dirname, '../..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const TEST_GEL_PNG = path.join(FIXTURES_DIR, 'test-gel.png');
const CRISPR_DIR = path.join(FIXTURES_DIR, 'crispr');
const CRISPR_META = JSON.parse(fs.readFileSync(path.join(CRISPR_DIR, 'meta.json'), 'utf8'));

const FORBIDDEN_STRINGS = [
  'cohort-c57-hfd',
  'rec-pbs-10x',
  'gelnote-load-demo',
  'createDemoDataset',
  '重置演示数据',
  'seed_demo_workspace',
  'Dcst2',
  'AGCACTGAGGCAGTAAAAGC',
  'TSM20261202'
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function startStaticServer({ rootDir, singleFile = null, redirectRoot = null, headers = {}, port = 0 }) {
  const srv = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (redirectRoot && reqPath === '/') {
      res.writeHead(302, { Location: redirectRoot });
      res.end();
      return;
    }

    let filePath;
    if (singleFile) {
      filePath = singleFile;
    } else {
      const rel = reqPath === '/' ? '/index.html' : reqPath;
      filePath = path.resolve(rootDir, '.' + rel);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
    }

    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found: ' + reqPath);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...headers
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    srv.listen(port, '127.0.0.1', () => {
      resolve({
        server: srv,
        port: srv.address().port,
        close: () => new Promise((r) => srv.close(() => r()))
      });
    });
  });
}

async function launchChromePage() {
  const userDataDir = `/tmp/lab-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  fs.mkdirSync(userDataDir, { recursive: true });
  const chrome = spawn('google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--allow-file-access-from-files',
    '--window-size=1280,800',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ]);

  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 15000);
    chrome.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}: ${buf}`));
    });
  });

  const httpBase = wsBrowserUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '');
  const listRes = await fetch(`${httpBase}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let seq = 1;
  const pending = new Map();
  const errors = [];

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.data || ''})`));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const text =
        msg.params?.exceptionDetails?.exception?.description ||
        msg.params?.exceptionDetails?.text ||
        'Uncaught exception';
      errors.push(`RuntimeException: ${text}`);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      errors.push(`ConsoleError: ${args}`);
    }
  });

  function cdp(method, params = {}) {
    const id = seq++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
    });
  }

  await cdp('Page.enable');
  await cdp('DOM.enable');
  await cdp('Runtime.enable');

  async function evalJs(expression) {
    const wrapped = `(async () => { ${expression} })()`;
    const res = await cdp('Runtime.evaluate', {
      expression: wrapped,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime.evaluate exception'
      );
    }
    return res.result?.value;
  }

  async function goto(url) {
    await cdp('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 950));
    await evalJs(`
      window.__nativeDialogCalls = [];
      window.confirm = (m) => { window.__nativeDialogCalls.push({ type: 'confirm', m }); return true; };
      window.prompt = (m, d) => { window.__nativeDialogCalls.push({ type: 'prompt', m, d }); return d || ''; };
      window.__capturedDownloads = [];
      const origCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        if (blob instanceof Blob) {
          blob.arrayBuffer().then(async (buf) => {
            const bytes = new Uint8Array(buf);
            const isPng =
              bytes.length >= 24 &&
              bytes[0] === 0x89 &&
              bytes[1] === 0x50 &&
              bytes[2] === 0x4e &&
              bytes[3] === 0x47 &&
              bytes[4] === 0x0d &&
              bytes[5] === 0x0a &&
              bytes[6] === 0x1a &&
              bytes[7] === 0x0a;
            const dv = isPng ? new DataView(buf) : null;
            const text = isPng ? '' : await blob.text();
            window.__capturedDownloads.push({
              type: blob.type,
              size: blob.size,
              text,
              bomOk: bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
              isPng,
              pngWidth: dv ? dv.getUint32(16, false) : 0,
              pngHeight: dv ? dv.getUint32(20, false) : 0
            });
          }).catch(() => {});
        }
        return origCreateObjectURL(blob);
      };
    `);
  }

  async function addInitScript(source) {
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  }

  async function uploadFile(selector, filePaths) {
    const files = Array.isArray(filePaths) ? filePaths : [filePaths];
    const doc = await cdp('DOM.getDocument', { depth: -1 });
    const q = await cdp('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    assert.ok(q.nodeId > 0, `File input not found: ${selector}`);
    await cdp('DOM.setFileInputFiles', { nodeId: q.nodeId, files });
    await new Promise((r) => setTimeout(r, 700));
  }

  async function close() {
    try { ws.close(); } catch {}
    chrome.kill('SIGKILL');
    await new Promise((r) => chrome.once('exit', r));
    await new Promise((r) => setTimeout(r, 150));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }

  return { cdp, evalJs, goto, addInitScript, uploadFile, errors, close };
}

async function verifyZeroDemoAndResponsive(page, label) {
  const state = await page.evalJs(`
    const html = document.body.innerHTML;
    const forbiddenHits = ${JSON.stringify(FORBIDDEN_STRINGS)}.filter((s) => html.includes(s));

    const counts = {};
    const desktopSubtabs = {};
    let desktopHubCardCount = 0;
    for (const t of ['today', 'animals', 'molecular', 'biobank']) {
      document.querySelector(\`[data-action="switch-tab"][data-tab="\${t}"]\`)?.click();
      await new Promise((r) => setTimeout(r, 40));
      counts[t] = document.body.innerText;
      if (t !== 'today') {
        desktopHubCardCount += document.querySelectorAll('.lab-hub-card').length;
        const bar = document.querySelector('.lab-subtabs');
        desktopSubtabs[t] = bar
          ? [...bar.querySelectorAll('.lab-subtab')].map((b) => b.dataset.subtab)
          : [];
      }
    }
    const kbdHintCount = document.querySelectorAll('.lab-kbd-hint').length;
    const cmdKbdCount = document.querySelectorAll('.lab-cmd-trigger kbd').length;
    const standaloneThemeBtnCount = document.querySelectorAll('[data-action="open-theme-modal"]').length;

    // Clicking Drive pill should open Settings straight on 'sync'
    document.querySelector('.lab-sync-pill')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const syncPillOpenedSync = Boolean(
      document.querySelector('.lab-modal-settings') &&
      (document.querySelector('form[data-form="save-google-client-id"]') || document.querySelector('[data-action="drive-connect"]'))
    );
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 40));

    document.querySelector('[data-action="switch-tab"][data-tab="today"]')?.click();
    const st = window.__LAB_STORE__?.state || {};
    const zeroStateOk = [
      'cohorts', 'breedings', 'assays', 'biobank', 'reagents', 'dilutions', 'recipes', 'templates', 'schedules'
    ].every((k) => Array.isArray(st[k]) && st[k].length === 0);
    return {
      title: document.title,
      forbiddenHits,
      desktopSubtabs,
      desktopHubCardCount,
      kbdHintCount,
      cmdKbdCount,
      standaloneThemeBtnCount,
      syncPillOpenedSync,
      zeroStateOk,
      animalsSubtabsOk: JSON.stringify(desktopSubtabs.animals) === JSON.stringify(['cohorts', 'breeding', 'weights']),
      molecularSubtabsOk: JSON.stringify(desktopSubtabs.molecular) === JSON.stringify(['gel', 'crispr', 'qpcr', 'plate']),
      biobankSubtabsOk: JSON.stringify(desktopSubtabs.biobank) === JSON.stringify(['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit']),
      todayEmpty: counts.today.includes('新建日程 / 步骤') && !counts.today.includes('C57BL/6J')
    };
  `);

  assert.deepEqual(state.forbiddenHits, [], `${label}: found forbidden demo strings`);
  assert.ok(state.todayEmpty, `${label}: Today tab not clean empty`);
  assert.ok(state.zeroStateOk, `${label}: initial store arrays must all be empty`);
  assert.equal(state.desktopHubCardCount, 0, `${label}: desktop must use .lab-subtabs, not .lab-hub-card`);
  assert.ok(state.animalsSubtabsOk, `${label}: Animals desktop subtabs invalid: ${JSON.stringify(state.desktopSubtabs?.animals)}`);
  assert.ok(state.molecularSubtabsOk, `${label}: Molecular desktop subtabs invalid: ${JSON.stringify(state.desktopSubtabs?.molecular)}`);
  assert.ok(state.biobankSubtabsOk, `${label}: Biobank desktop subtabs invalid: ${JSON.stringify(state.desktopSubtabs?.biobank)}`);
  assert.equal(state.kbdHintCount, 0, `${label}: surface .lab-kbd-hint must be removed`);
  assert.equal(state.cmdKbdCount, 0, `${label}: .lab-cmd-trigger kbd hint must be removed`);
  assert.equal(state.standaloneThemeBtnCount, 0, `${label}: standalone open-theme-modal button must be removed`);
  assert.ok(state.syncPillOpenedSync, `${label}: Drive pill must open Settings straight on sync section`);

  // Mobile viewport 390x844 horizontal overflow check across all tabs
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true
  });
  await new Promise((r) => setTimeout(r, 120));

  const mobileCheck = await page.evalJs(`
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => setTimeout(r, 80));
    const overflows = {};
    const hubInfo = {};
    const navBtns = [...document.querySelectorAll('.lab-nav-mobile-btn')];
    const navCountOk = navBtns.length === 5 && navBtns.every((b) => b.getBoundingClientRect().right <= window.innerWidth + 1);
    overflows.nav_5_ok = navCountOk;
    for (const t of ['today', 'animals', 'molecular', 'biobank', 'notebook']) {
      document.querySelector(\`[data-action="switch-tab"][data-tab="\${t}"]\`)?.click();
      await new Promise((r) => setTimeout(r, 50));
      overflows[t] = {
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth
      };
      if (t !== 'today' && t !== 'notebook') {
        const cards = [...document.querySelectorAll('.lab-hub-card')];
        hubInfo[t] = cards.map((c) => ({
          subtab: c.dataset.subtab,
          neutralBadgeCount: c.querySelectorAll('.lab-badge--neutral').length
        }));
      }
      if (t === 'animals') {
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="breeding"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.breeding = { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="weights"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.weights = { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]')?.click();
        await new Promise((r) => setTimeout(r, 30));
      }
      if (t === 'molecular') {
        const subtabOrder = [...document.querySelectorAll('[data-action="set-molecular-subtab"]')].map((el) => el.dataset.subtab);
        if (JSON.stringify(subtabOrder) !== JSON.stringify(['gel', 'crispr', 'qpcr', 'plate'])) {
          throw new Error('Unexpected molecular hub order: ' + JSON.stringify(subtabOrder));
        }
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="gel"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.gel_agarose = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        document.querySelector('[data-action="set-gel-category"][data-category="wb"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.gel_wb = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        // Mobile Settings 6-row drill-down -> Appearance -> dark/light switch -> back to list
        const defaultOk =
          document.querySelector('.lab-app')?.getAttribute('data-theme') === 'tongji-light' &&
          document.querySelector('.lab-app')?.getAttribute('data-scheme') === 'light';
        document.querySelector('.lab-header .lab-icon-btn[data-action="open-settings-modal"]')?.click();
        await new Promise((r) => setTimeout(r, 80));
        const mobileRowCount = document.querySelectorAll('.lab-settings-mobile-list .lab-settings-mobile-row').length;
        document.querySelector('[data-action="settings-select-section"][data-section="appearance"]')?.click();
        await new Promise((r) => setTimeout(r, 80));
        const themeCardCount = document.querySelectorAll('[data-action="select-theme"]').length;
        document.querySelector('[data-action="select-theme"][data-theme-id="tongji-dark"]')?.click();
        await new Promise((r) => setTimeout(r, 80));
        const darkActiveClassOk = Boolean(
          document.querySelector('[data-action="select-theme"][data-theme-id="tongji-dark"].is-active')
        );
        const darkThemeAttr = document.documentElement.dataset.theme;
        const darkSchemeAttr = document.documentElement.dataset.scheme;
        const appThemeAttr = document.querySelector('.lab-app')?.getAttribute('data-theme');
        overflows.dark_debug = {
          defaultOk,
          mobileRowCount,
          themeCardCount,
          darkActiveClassOk,
          darkThemeAttr,
          darkSchemeAttr,
          appThemeAttr,
          isMobileViewport: window.__LAB_STORE__?.state?.isMobileViewport,
          modalState: window.__LAB_STORE__?.state?.modal
        };
        overflows.dark_theme_ok =
          defaultOk &&
          mobileRowCount === 6 &&
          themeCardCount === 7 &&
          darkActiveClassOk &&
          darkThemeAttr === 'tongji-dark' &&
          darkSchemeAttr === 'dark' &&
          appThemeAttr === 'tongji-dark';
        overflows.settings_appearance_dark = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        document.querySelector('[data-action="select-theme"][data-theme-id="tongji-light"]')?.click();
        await new Promise((r) => setTimeout(r, 60));
        document.querySelector('[data-action="settings-mobile-back"]')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const returnedToListOk = document.querySelectorAll('.lab-settings-mobile-list .lab-settings-mobile-row').length === 6;
        document.querySelector('[data-action="close-modal"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        overflows.light_restore_ok =
          returnedToListOk &&
          document.documentElement.dataset.theme === 'tongji-light' &&
          document.documentElement.dataset.scheme === 'light' &&
          document.querySelector('.lab-app')?.getAttribute('data-theme') === 'tongji-light';
        document.querySelector('[data-action="set-gel-category"][data-category="agarose"]')?.click();
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="crispr"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.crispr = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="qpcr"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.qpcr = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-molecular-subtab"][data-subtab="plate"]')?.click();
        await new Promise((r) => setTimeout(r, 30));
      }
      if (t === 'biobank') {
        document.querySelector('[data-action="set-biobank-subtab"][data-subtab="reagents"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.reagents = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
        document.querySelector('[data-action="set-biobank-subtab"][data-subtab="hub"]')?.click();
        await new Promise((r) => setTimeout(r, 40));
        document.querySelector('[data-action="set-biobank-subtab"][data-subtab="dilution"]')?.click();
        await new Promise((r) => setTimeout(r, 50));
        overflows.dilution = {
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth
        };
      }
    }
    const checkHub = (tab, expectedIds) =>
      JSON.stringify((hubInfo[tab] || []).map((c) => c.subtab)) === JSON.stringify(expectedIds) &&
      (hubInfo[tab] || []).every((c) => c.neutralBadgeCount === 0);
    overflows.mobile_hubs_ok =
      checkHub('animals', ['cohorts', 'breeding', 'weights']) &&
      checkHub('molecular', ['gel', 'crispr', 'qpcr', 'plate']) &&
      checkHub('biobank', ['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit']);
    document.querySelector('.lab-cmd-trigger--mobile')?.click();
    await new Promise((r) => setTimeout(r, 60));
    overflows.cmd_palette = {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    };
    document.querySelector('[data-action="close-command-palette"]')?.click();
    document.querySelector('[data-action="switch-tab"][data-tab="today"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    overflows.today_month = {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    };
    document.querySelector('[data-action="today-cal-mode"][data-mode="week"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    overflows.today_week = {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    };
    document.querySelector('[data-action="today-cal-mode"][data-mode="month"]')?.click();
    return overflows;
  `);

  assert.equal(mobileCheck.nav_5_ok, true, `${label} 5-tab mobile nav fit check failed`);
  assert.equal(mobileCheck.mobile_hubs_ok, true, `${label} mobile hub card validation failed`);
  assert.equal(
    mobileCheck.dark_theme_ok,
    true,
    `${label} mobile Settings dark theme toggle failed: ${JSON.stringify(mobileCheck.dark_debug)}`
  );
  assert.equal(mobileCheck.light_restore_ok, true, `${label} mobile Settings back & light theme restore failed`);
  delete mobileCheck.nav_5_ok;
  delete mobileCheck.mobile_hubs_ok;
  delete mobileCheck.dark_theme_ok;
  delete mobileCheck.dark_debug;
  delete mobileCheck.light_restore_ok;
  for (const [k, dim] of Object.entries(mobileCheck)) {
    assert.ok(dim.sw <= dim.cw, `${label} mobile ${k} overflow: scrollWidth=${dim.sw} > clientWidth=${dim.cw}`);
  }

  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false
  });
  await new Promise((r) => setTimeout(r, 100));
  await page.evalJs(`window.dispatchEvent(new Event('resize'));`);
  await new Promise((r) => setTimeout(r, 60));
}

async function runFullFeatureWorkflow(page, label) {
  // 1. Today: Month/Week calendar toggle, nav, date click prefill, create/start timer/edit/delete schedule
  const todayRes = await page.evalJs(`
    const dateBtns = [...document.querySelectorAll('[data-action="select-today-date"]')];
    const dateCount = dateBtns.length;
    const pickedBtn = dateBtns[10] || dateBtns[0];
    const pickedDate = pickedBtn?.dataset?.date || '';
    pickedBtn?.click();
    await new Promise((r) => setTimeout(r, 40));

    document.querySelector('[data-action="today-cal-mode"][data-mode="week"]').click();
    await new Promise((r) => setTimeout(r, 40));
    const weekCardCount = document.querySelectorAll('.lab-cal-week-card').length;
    document.querySelector('[data-action="today-cal-nav"][data-dir="next"]').click();
    await new Promise((r) => setTimeout(r, 40));
    document.querySelector('[data-action="today-cal-nav"][data-dir="today"]').click();
    await new Promise((r) => setTimeout(r, 40));
    document.querySelector('[data-action="today-cal-mode"][data-mode="month"]').click();
    await new Promise((r) => setTimeout(r, 40));

    const targetDayBtn = [...document.querySelectorAll('[data-action="select-today-date"]')].find((b) => b.dataset.date === pickedDate) || document.querySelector('[data-action="select-today-date"]');
    targetDayBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    const prefillBtn = [...document.querySelectorAll('[data-action="open-new-schedule-modal"]')].find((b) => b.dataset.date);
    prefillBtn.click();
    const f = document.querySelector('form[data-form="new-schedule"]');
    const prefilledDateOk = !pickedDate || f.querySelector('[name="scheduledDate"]').value === pickedDate;
    f.querySelector('[name="scheduleTitle"]').value = '实验流程 A';
    f.querySelector('[name="stepTitle"]').value = '配制工作液';
    f.querySelector('[name="durationMinutes"]').value = '15';
    f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    const createdOk = document.body.innerText.includes('实验流程 A') && document.body.innerText.includes('配制工作液');
    const samplingTitleOk = document.body.innerText.includes('取样清单') && !document.body.innerText.includes('-80℃ 取样清单');
    const collapsedByDefaultOk =
      document.querySelector('[data-action="toggle-today-schedules"]')?.getAttribute('aria-expanded') === 'false' &&
      !document.querySelector('.lab-schedule-card');
    document.querySelector('[data-action="toggle-today-schedules"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const expandedOk =
      document.querySelector('[data-action="toggle-today-schedules"]')?.getAttribute('aria-expanded') === 'true' &&
      Boolean(document.querySelector('.lab-schedule-card'));

    document.querySelector('[data-action="start-step"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    const timerOk = document.body.innerText.includes('正在计时') || document.body.innerText.includes('配制工作液');

    document.querySelector('[data-action="open-edit-step-modal"]')?.click();
    const ef = document.querySelector('form[data-form="edit-step"]');
    ef.querySelector('[name="title"]').value = '配制工作液-已改';
    ef.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    const editedOk = document.body.innerText.includes('配制工作液-已改');

    const delBtn = [...document.querySelectorAll('[data-action="confirm-delete"]')].find((b) => b.textContent.includes('删除排期'));
    delBtn.click();
    document.querySelector('[data-action="confirm-delete-submit"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const deletedOk = !document.body.innerText.includes('实验流程 A');
    return { dateCount, weekCardCount, prefilledDateOk, samplingTitleOk, collapsedByDefaultOk, expandedOk, createdOk, timerOk, editedOk, deletedOk };
  `);
  assert.ok(todayRes.dateCount >= 28, `${label} Today month calendar count`);
  assert.equal(todayRes.weekCardCount, 7, `${label} Today week calendar count`);
  assert.ok(todayRes.prefilledDateOk, `${label} Today new-schedule prefill date failed`);
  assert.ok(todayRes.samplingTitleOk, `${label} Today sampling checklist rename failed`);
  assert.ok(todayRes.collapsedByDefaultOk && todayRes.expandedOk, `${label} Today collapsible schedules failed: ${JSON.stringify(todayRes)}`);
  assert.ok(todayRes.createdOk && todayRes.timerOk && todayRes.editedOk && todayRes.deletedOk, `${label} Today CRUD failed: ${JSON.stringify(todayRes)}`);

  // 2. Animals: cohort/cage/animal CRUD + Bug #1 regression checks
  const animalRes = await page.evalJs(`
    document.querySelector('[data-action="switch-tab"][data-tab="animals"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]').click();
    document.querySelector('[data-action="open-new-cohort-modal"]').click();
    const fc = document.querySelector('form[data-form="new-cohort"]');
    fc.querySelector('[name="name"]').value = 'CRISPR sgRNA 测试组';
    fc.querySelector('[name="cageId"]').value = 'C-201';
    fc.querySelector('[name="animalCount"]').value = '3';
    fc.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-edit-cohort-modal"]').click();
    const fec = document.querySelector('form[data-form="edit-cohort"]');
    fec.querySelector('[name="name"]').value = 'CRISPR 组-已编辑';
    fec.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-edit-cage-modal"]').click();
    const feg = document.querySelector('form[data-form="edit-cage"]');
    feg.querySelector('[name="cageId"]').value = 'C-201-REN';
    feg.querySelector('[name="location"]').value = 'B2-R3';
    feg.querySelector('[name="checkPurpose"]').value = '改名后巡检';
    window.__LAB_STORE__?.emit?.('shell');
    window.__LAB_STORE__?.emit?.('all');
    window.dispatchEvent(new Event('focus'));
    await new Promise((r) => setTimeout(r, 80));
    const cageModalSurvived =
      document.querySelector('form[data-form="edit-cage"] [name="cageId"]')?.value === 'C-201-REN' &&
      document.querySelector('form[data-form="edit-cage"] [name="checkPurpose"]')?.value === '改名后巡检';
    feg.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    const cageRenamedOk =
      document.body.innerText.includes('C-201-REN') &&
      document.body.innerText.includes('改名后巡检');

    // Verify 1-day advance + immediate dismissal after checking today
    const dTmr = new Date();
    dTmr.setDate(dTmr.getDate() + 1);
    const tmrStr = dTmr.getFullYear() + '-' + String(dTmr.getMonth() + 1).padStart(2, '0') + '-' + String(dTmr.getDate()).padStart(2, '0');
    document.querySelector('[data-action="open-edit-cage-modal"]').click();
    await new Promise((r) => setTimeout(r, 50));
    const feg2 = document.querySelector('form[data-form="edit-cage"]');
    feg2.querySelector('[name="nextCheckAt"]').value = tmrStr;
    feg2.querySelector('[name="checkIntervalDays"]').value = '1';
    feg2.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="switch-tab"][data-tab="today"]').click();
    await new Promise((r) => setTimeout(r, 100));
    const tmrShownOk =
      Boolean(document.querySelector('[data-action="quick-check-cage"][data-cage-id="C-201-REN"]')) &&
      document.body.innerText.includes('明天需检查');
    document.querySelector('[data-action="quick-check-cage"][data-cage-id="C-201-REN"]')?.click();
    await new Promise((r) => setTimeout(r, 150));
    const dismissedTodayOk = !document.querySelector('[data-action="quick-check-cage"][data-cage-id="C-201-REN"]');
    document.querySelector('[data-action="switch-tab"][data-tab="animals"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]')?.click();
    await new Promise((r) => setTimeout(r, 100));

    const beforeAnimalBtns = document.querySelectorAll('[data-action="open-animal-detail"]').length;
    document.querySelector('[data-action="open-animal-detail"]').click();
    const fad = document.querySelector('form[data-form="edit-animal"]');
    fad.querySelector('[name="genotype"]').value = 'sgRNA+/+';
    const wf = document.querySelector('form[data-form="animal-add-weight"]');
    wf.querySelector('[name="grams"]').value = '22.5';
    wf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    const animalDraftPreserved =
      document.querySelector('form[data-form="edit-animal"] [name="genotype"]')?.value === 'sgRNA+/+' &&
      document.body.innerText.includes('22.5 g');
    document.querySelector('form[data-form="edit-animal"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelectorAll('[data-action="open-animal-detail"]')[1].click();
    document.querySelector('.lab-modal [data-action="confirm-delete"]').click();
    const inlineAnimalConfirmOk =
      Boolean(document.querySelector('.lab-modal form[data-form="edit-animal"]')) &&
      Boolean(document.querySelector('.lab-modal .lab-inline-confirm'));
    document.querySelector('[data-action="confirm-delete-submit"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const afterAnimalBtns = document.querySelectorAll('[data-action="open-animal-detail"]').length;

    return {
      cohortUpdated: document.body.innerText.includes('CRISPR 组-已编辑'),
      cageUpdated: document.body.innerText.includes('B2-R3'),
      cageModalSurvived,
      cageRenamedOk,
      tmrShownOk,
      dismissedTodayOk,
      animalDraftPreserved,
      inlineAnimalConfirmOk,
      genotypeUpdated: document.body.innerText.includes('sgRNA+/+'),
      beforeAnimalBtns,
      afterAnimalBtns
    };
  `);
  assert.ok(animalRes.cohortUpdated && animalRes.cageUpdated && animalRes.genotypeUpdated, `${label} Animals update failed: ${JSON.stringify(animalRes)}`);
  assert.ok(animalRes.cageModalSurvived && animalRes.cageRenamedOk, `${label} Cage modal protection/rename failed: ${JSON.stringify(animalRes)}`);
  assert.ok(animalRes.tmrShownOk && animalRes.dismissedTodayOk, `${label} Cage 1-day advance / auto-dismiss failed: ${JSON.stringify(animalRes)}`);
  assert.ok(animalRes.animalDraftPreserved, `${label} Animal detail draft preservation failed: ${JSON.stringify(animalRes)}`);
  assert.ok(animalRes.inlineAnimalConfirmOk, `${label} Animal detail delete confirmation must stay inline (no nested modal)`);
  assert.equal(animalRes.beforeAnimalBtns, 3);
  assert.equal(animalRes.afterAnimalBtns, 2);

  // 3. Biobank: Recipes (blank placeholders) + SOP CRUD + CryoBox + Dilution Calculator
  const bioRes = await page.evalJs(`
    document.querySelector('[data-action="switch-tab"][data-tab="biobank"]').click();
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="recipes"]').click();
    document.querySelector('[data-action="open-new-recipe-modal"]').click();
    const fr = document.querySelector('form[data-form="new-recipe"]');
    const recipeBlankOk = fr.querySelector('[name="name"]').value === '' &&
      fr.querySelector('[name="category"]').value === '' &&
      fr.querySelector('[name="ph"]').value === '' &&
      fr.querySelector('[name="storage"]').value === '' &&
      fr.querySelector('[name="componentsText"]').value === '' &&
      fr.querySelector('[name="benchTip"]').value === '';
    fr.querySelector('[name="name"]').value = 'TE Buffer';
    fr.querySelector('[name="category"]').value = '核酸缓冲液';
    fr.querySelector('[name="componentsText"]').value = 'Tris-HCl pH8.0 | 10 mM\\nEDTA | 1 mM';
    fr.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-edit-recipe-modal"]')?.click();
    const fer = document.querySelector('form[data-form="edit-recipe"]');
    const recipeEditOk = Boolean(fer && fer.querySelector('[name="name"]').value === 'TE Buffer');
    document.querySelector('[data-action="close-modal"]')?.click();

    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="sop_audit"]').click();
    document.querySelector('[data-action="open-new-template-modal"]').click();
    const fst = document.querySelector('form[data-form="new-template"]');
    fst.querySelector('[name="name"]').value = 'RNP 退火 SOP';
    fst.querySelector('[name="stepsText"]').value = '混匀 sgRNA 与 Cas9 | 5\\n室温孵育 | 10';
    fst.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    const sopCreated = document.body.innerText.includes('RNP 退火 SOP');

    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="cryobox"]').click();
    document.querySelector('[data-action="open-new-box-modal"]').click();
    const fb = document.querySelector('form[data-form="new-box"]');
    fb.querySelector('[name="name"]').value = 'Box-sgRNA-1';
    fb.querySelector('[name="storageZone"]').value = '-20℃';
    fb.querySelector('[name="freezerName"]').value = '2号 -20℃';
    fb.querySelector('[name="shelfRack"]').value = '中层';
    fb.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    const spatialOk =
      Boolean(document.querySelector('.lab-spatial-name-card')) &&
      document.body.innerText.includes('Box-sgRNA-1') &&
      document.body.innerText.includes('-20℃') &&
      !document.querySelector('.lab-heat-fill');
    if (!spatialOk) throw new Error('Minimalist Spatial Biobank name card check failed');
    document.querySelector('[data-action="open-spatial-box"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    const enteredGridOk =
      Boolean(document.querySelector('[data-action="select-box"]')) &&
      document.body.innerText.includes('返回空间总览');
    if (!enteredGridOk) throw new Error('Clicking spatial box card did not switch to dedicated grid page');
    document.querySelector('[data-action="set-biobank-view"][data-mode="spatial"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const backOk = Boolean(document.querySelector('.lab-spatial-name-card'));
    if (!backOk) throw new Error('Back to spatial overview failed');
    // Test offline photo-import modal creation path
    document.querySelector('[data-action="open-cryo-photo-modal"][data-mode="new"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="cryo-photo-enter-manual"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const boxNameInput = document.querySelector('[data-action="cryo-photo-meta"][data-field="boxName"]');
    if (boxNameInput) {
      boxNameInput.value = 'Photo-Box-E2E';
      boxNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const cellLabelInput = document.querySelector('[data-action="cryo-photo-cell-input"][data-field="label"]');
    if (cellLabelInput) {
      cellLabelInput.value = 'M-01 Liver';
      cellLabelInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('[data-action="cryo-photo-commit"]')?.click();
    await new Promise((r) => setTimeout(r, 150));
    if (!document.body.innerText.includes('Photo-Box-E2E')) {
      throw new Error('Cryo photo offline manual import commit failed');
    }

    // Verify Vision AI API key stays strictly in localStorage and never enters JSON backup export
    document.querySelector('[data-action="open-settings-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="settings-select-section"][data-section="vision"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const vForm = document.querySelector('form[data-form="save-vision-ai-config"]');
    if (!vForm) throw new Error('Vision AI config form missing in Settings modal');
    vForm.querySelector('[name="apiKey"]').value = 'test-local-only-vision-key-xyz';
    vForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));
    document.querySelector('[data-action="settings-select-section"][data-section="backup"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    window.__capturedDownloads = [];
    document.querySelector('[data-action="export-backup"]')?.click();
    await new Promise((r) => setTimeout(r, 200));
    const backupDl = window.__capturedDownloads.find((d) => d.type.includes('json') || d.text.includes('biobank'));
    if (!backupDl || backupDl.text.includes('test-local-only-vision-key-xyz')) {
      throw new Error('Vision AI key leaked into JSON backup or backup export missing');
    }
    document.querySelector('[data-action="settings-select-section"][data-section="vision"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="clear-vision-ai-config"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));

    // Reagent & Antibody Inventory: add p-ERK1/2 primary_ab, cycle stock ok -> low, verify search
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="reagents"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="open-new-reagent-modal"]').click();
    const frg = document.querySelector('form[data-form="new-reagent"]');
    frg.querySelector('[name="name"]').value = 'Anti-p-ERK1/2';
    frg.querySelector('[name="category"]').value = 'primary_ab';
    frg.querySelector('[name="targetProtein"]').value = 'p-ERK1/2';
    frg.querySelector('[name="expectedKda"]').value = '42';
    frg.querySelector('[name="brand"]').value = 'CST';
    frg.querySelector('[name="catalogNo"]').value = '#4370';
    frg.querySelector('[name="dilution"]').value = '1:1000';
    frg.querySelector('[name="storageZone"]').value = '-20℃';
    frg.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    document.querySelector('[data-action="reagent-cycle-stock"]')?.click();
    await new Promise((r) => setTimeout(r, 120));
    if (!document.body.innerText.includes('偏低')) {
      throw new Error('Reagent stock cycle ok -> low failed');
    }

    // Dilution Calculator: starts in simplified single + fixed_stock (V1) + P2 (0.2-2 uL) mode
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="dilution"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const singleDefaultOk =
      Boolean(document.querySelector('[data-dilution-single-output]')) &&
      !document.querySelector('.lab-dilution-table') &&
      document.querySelector('details.lab-dilution-advanced')?.hasAttribute('open') === false &&
      Boolean(document.querySelector('[data-action="dilution-set-calc-mode"][data-mode="fixed_stock"].is-active')) &&
      Boolean(document.querySelector('[data-action="dilution-set-min-pipette"][data-min-ul="0.2"].is-active')) &&
      !document.body.innerText.includes('输入初始浓度、目标浓度和体积') &&
      !document.body.innerText.includes('需要归档留存时可保存记录或导出 CSV');

    // Exact V1 test: 330 -> 100 with 3 uL stock = 6.9 uL water / 9.9 uL final (exact 100, P10)
    const tConcInit = document.querySelector('[data-action="dilution-param-input"][data-field="targetConc"]');
    tConcInit.value = '100';
    tConcInit.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="dilution-quick-vol"][data-mode="fixed_stock"][data-volume="3"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const sConc330 = document.querySelector('[data-action="dilution-single-input"][data-field="stockConc"]');
    sConc330.value = '330';
    sConc330.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    const exactV1Text = document.querySelector('[data-dilution-single-output]')?.innerText || '';
    const exactV1Ok =
      exactV1Text.includes('6.9') &&
      exactV1Text.includes('9.9') &&
      exactV1Text.includes('P10') &&
      exactV1Text.includes('精确 100');

    // Explicit 1-step / 2-step toggle button works even for moderate factor (3.3x)
    document.querySelector('[data-action="dilution-set-plan-view"][data-plan-view="two_step"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const explicitTwoStep330Ok =
      (document.querySelector('[data-dilution-single-output]')?.innerText || '').includes('①') &&
      (document.querySelector('[data-dilution-single-output]')?.innerText || '').includes('②');
    document.querySelector('[data-action="dilution-set-plan-view"][data-plan-view="one_step"]')?.click();
    await new Promise((r) => setTimeout(r, 80));

    // Switch to fixed_final (V2) + P10 (1-10 uL) and test 5000 -> 50 (10 uL final)
    document.querySelector('[data-action="dilution-set-calc-mode"][data-mode="fixed_final"]')?.click();
    document.querySelector('[data-action="dilution-set-min-pipette"][data-min-ul="1"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const tConc50 = document.querySelector('[data-action="dilution-param-input"][data-field="targetConc"]');
    tConc50.value = '50';
    tConc50.dispatchEvent(new Event('input', { bubbles: true }));
    const targetVolInput = document.querySelector('[data-action="dilution-param-input"][data-field="fixedFinalUl"]');
    targetVolInput.value = '10';
    targetVolInput.dispatchEvent(new Event('input', { bubbles: true }));
    const sConc = document.querySelector('[data-action="dilution-single-input"][data-field="stockConc"]');
    sConc.value = '5000';
    sConc.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    const oneStepToggleOk = document.body.innerText.includes('放大一步');

    document.querySelector('[data-action="dilution-set-plan-view"][data-plan-view="two_step"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    const singleText = document.body.innerText;
    const singleTwoStepOk = explicitTwoStep330Ok && singleText.includes('两步') && singleText.includes('①') && singleText.includes('②');

    // Test mM -> uM
    const tUnit = document.querySelector('[data-action="dilution-param-select"][data-field="targetUnit"]');
    tUnit.value = 'µM';
    tUnit.dispatchEvent(new Event('change', { bubbles: true }));
    const sUnit = document.querySelector('[data-action="dilution-single-unit"]');
    sUnit.value = 'mM';
    sUnit.dispatchEvent(new Event('change', { bubbles: true }));
    const sConcMm = document.querySelector('[data-action="dilution-single-input"][data-field="stockConc"]');
    sConcMm.value = '10';
    sConcMm.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    const mmToUmOk = document.body.innerText.includes('10000') || document.body.innerText.includes('200×');

    // Cross-unit 10 uM 100 nt ssRNA -> 50 ng/uL (should auto-open advanced MW section)
    const tUnit2 = document.querySelector('[data-action="dilution-param-select"][data-field="targetUnit"]');
    tUnit2.value = 'ng/µL';
    tUnit2.dispatchEvent(new Event('change', { bubbles: true }));
    const sUnit2 = document.querySelector('[data-action="dilution-single-unit"]');
    sUnit2.value = 'µM';
    sUnit2.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const mwAutoOpened = Boolean(document.querySelector('details.lab-dilution-advanced')?.hasAttribute('open'));
    const lenInput = document.querySelector('[data-action="dilution-param-input"][data-field="lengthNt"]');
    lenInput.value = '100';
    lenInput.dispatchEvent(new Event('input', { bubbles: true }));
    const sConcCross = document.querySelector('[data-action="dilution-single-input"][data-field="stockConc"]');
    sConcCross.value = '10';
    sConcCross.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    const crossUnitOk = mwAutoOpened && document.body.innerText.includes('ng/µL') && (document.body.innerText.includes('321') || document.body.innerText.includes('µM'));

    // Save record, export CSV, open history details & delete
    const sName = document.querySelector('[data-action="dilution-single-input"][data-field="name"]');
    if (sName) {
      sName.value = 'HighStock-sgRNA';
      sName.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('[data-action="dilution-save-record"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const savedCountOk = document.body.innerText.includes('稀释计算器 (1)');
    window.__capturedDownloads = [];
    document.querySelector('[data-action="dilution-export-csv"]').click();
    await new Promise((r) => setTimeout(r, 200));
    const csvDl = window.__capturedDownloads.find((d) => d.text.includes('HighStock-sgRNA') || d.type.includes('csv'));

    // Switch to batch mode and verify Excel paste + per-row V1 override (fixed_stock=1 uL, P2 0.2 uL)
    document.querySelector('[data-action="dilution-set-input-mode"][data-mode="batch"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="dilution-set-calc-mode"][data-mode="fixed_stock"]').click();
    document.querySelector('[data-action="dilution-quick-vol"][data-mode="fixed_stock"][data-volume="1"]')?.click();
    document.querySelector('[data-action="dilution-set-min-pipette"][data-min-ul="0.2"]')?.click();
    document.querySelector('[data-action="dilution-set-plan-view"][data-plan-view="one_step"]')?.click();
    document.querySelector('[data-action="dilution-toggle-paste"]').click();
    const ta = document.querySelector('[data-action="dilution-paste-input"]');
    ta.value = 'sgRNA-1\\t500\\nsgRNA-2\\t58\\nsgRNA-3\\t30';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="dilution-apply-paste"][data-mode="replace"]').click();
    await new Promise((r) => setTimeout(r, 120));

    const rowInputs = [...document.querySelectorAll('[data-action="dilution-row-input"][data-field="name"]')];
    const rowNames = rowInputs.map((el) => el.value);
    const row1Id = rowInputs[0]?.dataset.rowId;
    const row1DilBefore = document.querySelector('[data-dilution-cell="diluent"][data-row-id="' + row1Id + '"]')?.textContent?.trim();
    const row1FinalBefore = document.querySelector('[data-dilution-cell="final"][data-row-id="' + row1Id + '"]')?.textContent?.trim();

    // Override row 1 fixedStockUl -> 3 uL (live update without losing focus)
    const row1VolInput = document.querySelector('[data-action="dilution-row-input"][data-field="fixedStockUl"][data-row-id="' + row1Id + '"]');
    row1VolInput.value = '3';
    row1VolInput.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const row1DilAfter = document.querySelector('[data-dilution-cell="diluent"][data-row-id="' + row1Id + '"]')?.textContent?.trim();
    const row1FinalAfter = document.querySelector('[data-dilution-cell="final"][data-row-id="' + row1Id + '"]')?.textContent?.trim();

    const batchText = document.body.innerText;
    const batchHasSgrna1 =
      rowNames.includes('sgRNA-1') &&
      batchText.includes('10×') &&
      row1DilBefore === '9' &&
      row1FinalBefore === '10' &&
      row1DilAfter === '27' &&
      row1FinalAfter === '30';
    const batchHasMicroWarn = rowNames.includes('sgRNA-2') && batchText.includes('微量移液提醒') && batchText.includes('放大一步');
    const batchHasLowConc = rowNames.includes('sgRNA-3') && batchText.includes('原液浓度不足');

    document.querySelector('[data-action="dilution-toggle-history"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="confirm-delete"]').click();
    document.querySelector('[data-action="confirm-delete-submit"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const deletedDilOk = document.body.innerText.includes('稀释计算器 (0)');

    return {
      recipeBlankOk,
      recipeEditOk,
      sopCreated,
      singleDefaultOk: singleDefaultOk && exactV1Ok,
      batchHasSgrna1,
      batchHasMicroWarn,
      batchHasLowConc,
      singleTwoStepOk,
      oneStepToggleOk,
      mmToUmOk,
      crossUnitOk,
      savedCountOk,
      csvOk: Boolean(csvDl && csvDl.bomOk),
      deletedDilOk
    };
  `);
  assert.ok(bioRes.recipeBlankOk && bioRes.recipeEditOk, `${label} recipe blank/edit failed: ${JSON.stringify(bioRes)}`);
  assert.ok(bioRes.sopCreated, `${label} SOP creation failed`);
  assert.ok(bioRes.singleDefaultOk, `${label} simplified dilution default mode failed: ${JSON.stringify(bioRes)}`);
  assert.ok(bioRes.batchHasSgrna1 && bioRes.batchHasMicroWarn && bioRes.batchHasLowConc, `${label} batch dilution assertions failed: ${JSON.stringify(bioRes)}`);
  assert.ok(bioRes.singleTwoStepOk && bioRes.oneStepToggleOk && bioRes.mmToUmOk, `${label} single two-step/mM plan failed: ${JSON.stringify(bioRes)}`);
  assert.ok(bioRes.crossUnitOk, `${label} cross-unit molar conversion failed`);
  assert.ok(bioRes.savedCountOk && bioRes.csvOk && bioRes.deletedDilOk, `${label} dilution save/CSV/delete failed: ${JSON.stringify(bioRes)}`);

  // 4. Molecular: plate groups/mix/delete + gel CRUD + customizable genotype datalist + PNG upload + LUT + text annotation
  await page.evalJs(`
    document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="plate"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="open-new-plate-modal"]').click();
    document.querySelector('form[data-form="new-plate"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-edit-plate-groups-modal"]').click();
    document.querySelector('form[data-form="edit-plate-groups"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    document.querySelector('[data-action="open-edit-plate-mix-modal"]').click();
    document.querySelector('form[data-form="edit-plate-mix"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    document.querySelector('[data-action="confirm-delete"]').click();
    document.querySelector('[data-action="confirm-delete-submit"]').click();
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="gel"]').click();
    document.querySelector('[data-action="open-new-gel-modal"]').click();
    const ngf = document.querySelector('form[data-form="new-gel"]');
    const hasMarkerSelect = Boolean(ngf.querySelector('select[name="markerProfileId"]')) && !ngf.querySelector('input[name="ladderSpec"]');
    if (!hasMarkerSelect) throw new Error('new-gel modal must use markerProfileId select without ladderSpec text input');
    ngf.querySelector('[name="markerPlacement"]').value = 'first';
    ngf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    document.querySelector('[data-action="add-gel-lane"]')?.click();
    await new Promise((r) => setTimeout(r, 120));
  `);

  await page.uploadFile('input[data-action="gelnote-import-image"]', TEST_GEL_PNG);

  const gelRes = await page.evalJs(`
    // Toggle Lane 5 as a second Marker with a different model than Lane 1
    const toggleL5 = document.querySelector('[data-action="gel-lane-toggle-marker"][data-lane-number="5"]');
    toggleL5?.click();
    await new Promise((r) => setTimeout(r, 120));
    const selL5 = document.querySelector('[data-action="gel-lane-marker-profile"][data-lane-number="5"]');
    if (selL5) {
      selL5.value = 'profile-50bp-ladder';
      selL5.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    }
    const multiLaneMarkerOk =
      document.querySelectorAll('[data-action="gel-lane-marker-profile"]').length === 2 &&
      document.querySelector('[data-action="gel-lane-marker-profile"][data-lane-number="5"]')?.value === 'profile-50bp-ladder';

    // Create custom Marker profile and verify it appears in dropdowns
    document.querySelector('[data-action="open-custom-marker-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const cmf = document.querySelector('form[data-form="add-custom-marker"]');
    cmf.querySelector('[name="name"]').value = 'Lab-Custom-6';
    cmf.querySelector('[name="displayName"]').value = 'C-6';
    cmf.querySelector('[name="bandsText"]').value = '3000, 1500, 1000, 500, 250, 100';
    cmf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));
    const customProfileSaved = (window.__LAB_STORE__?.state?.customMarkerProfiles || []).some((p) => p.name === 'Lab-Custom-6');
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const customInDropdown = Boolean([...document.querySelectorAll('select[data-action="gelnote-default-profile"] option')].find((o) => o.textContent.includes('Lab-Custom-6')));

    // Check customizable genotype input with datalist
    const genoInput = document.querySelector('input[data-action="gel-lane-genotype"]');
    const listId = genoInput?.getAttribute('list') || '';
    const hasDatalist = Boolean(listId && document.getElementById(listId)?.querySelectorAll('option').length >= 3);
    if (genoInput) {
      genoInput.value = 'CustomKO+/-';
      genoInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    }

    const pxBefore = [...document.getElementById('gelnote-canvas').getContext('2d').getImageData(120, 120, 1, 1).data];

    // LUT brightness & invert
    const bSlider = document.querySelector('[data-action="gelnote-proc-slider"][data-key="brightness"]');
    bSlider.value = '1.35';
    bSlider.dispatchEvent(new Event('input', { bubbles: true }));
    const invBox = document.querySelector('[data-action="gelnote-proc-flag"][data-key="invert"]');
    invBox.checked = true;
    invBox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 180));
    const cAfter = document.getElementById('gelnote-canvas');
    const pxAfter = [...cAfter.getContext('2d').getImageData(120, 120, 1, 1).data];

    // Box two Marker lanes on canvas and confirm independent profile switching (M1 vs M2)
    document.querySelector('[data-action="gelnote-tool"][data-tool="marker"]').click();
    await new Promise((r) => setTimeout(r, 50));
    const dragMarkerBox = (x1, y1, x2, y2) => {
      const cv = document.getElementById('gelnote-canvas');
      cv.scrollIntoView({ block: 'center' });
      const rect = cv.getBoundingClientRect();
      const sx = rect.width / cv.width;
      const sy = rect.height / cv.height;
      cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: rect.left + x1 * sx, clientY: rect.top + y1 * sy }));
      cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: rect.left + x2 * sx, clientY: rect.top + y2 * sy }));
      cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: rect.left + x2 * sx, clientY: rect.top + y2 * sy }));
    };
    const defSel = document.querySelector('[data-action="gelnote-default-profile"]');
    defSel.value = 'profile-standard-dl2000';
    defSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    dragMarkerBox(60, 40, 140, 460);
    await new Promise((r) => setTimeout(r, 160));
    const defSel2 = document.querySelector('[data-action="gelnote-default-profile"]');
    defSel2.value = 'profile-tiangen-marker-i';
    defSel2.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    dragMarkerBox(520, 40, 600, 460);
    await new Promise((r) => setTimeout(r, 160));

    const markerChips = [...document.querySelectorAll('[data-action="gelnote-select-marker"]')];
    let multiMarkerSwitchOk = false;
    if (markerChips.length === 2) {
      markerChips[1].click();
      await new Promise((r) => setTimeout(r, 60));
      const mSel = document.querySelector('[data-action="gelnote-marker-profile"]');
      if (mSel) {
        mSel.value = 'profile-50bp-ladder';
        mSel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      const curGel = window.__LAB_STORE__.state.assays.find((a) => a.type === 'dna_gel');
      const mList = curGel?.gelNote?.markers || [];
      multiMarkerSwitchOk =
        mList.length === 2 &&
        mList[0].profileId === 'profile-standard-dl2000' &&
        mList[1].profileId === 'profile-50bp-ladder';
    }

    // Text annotation on fresh attached canvas
    document.querySelector('[data-action="gelnote-tool"][data-tool="text"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const cText = document.getElementById('gelnote-canvas');
    cText.scrollIntoView({ block: 'center' });
    const r = cText.getBoundingClientRect();
    cText.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: r.left + 150, clientY: r.top + 90 }));
    cText.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 150, clientY: r.top + 90 }));
    await new Promise((r) => setTimeout(r, 80));
    const tf = document.querySelector('form[data-form="gelnote-add-text"]');
    const assertTextModalOpen = Boolean(tf);
    tf.querySelector('[name="text"]').value = 'WT 450bp';
    tf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    // Delete custom marker profile cleanly
    document.querySelector('[data-action="open-custom-marker-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="delete-custom-marker"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="close-modal"]')?.click();

    const laneCount = document.querySelectorAll('[data-action="gel-lane-label"]').length;
    const delGelBtn = [...document.querySelectorAll('[data-action="confirm-delete"]')].find((b) => b.textContent.includes('删除胶图'));
    delGelBtn.click();
    document.querySelector('[data-action="confirm-delete-submit"]').click();
    await new Promise((r) => setTimeout(r, 150));

    return {
      canvasOk: cAfter.width === 800 && cAfter.height === 520,
      lutChanged: pxBefore.some((v, idx) => Math.abs(v - pxAfter[idx]) > 10),
      multiLaneMarkerOk,
      customProfileSaved,
      customInDropdown,
      multiMarkerSwitchOk,
      hasDatalist,
      assertTextModalOpen,
      laneCount,
      gelDeleted: document.body.innerText.includes('跑胶分析 (0)')
    };
  `);
  assert.ok(gelRes.canvasOk, `${label} gel canvas size mismatch`);
  assert.ok(gelRes.lutChanged, `${label} gel LUT brightness+invert did not change canvas pixels`);
  assert.ok(gelRes.multiLaneMarkerOk, `${label} multi-lane Marker toggle/profile failed: ${JSON.stringify(gelRes)}`);
  assert.ok(gelRes.customProfileSaved && gelRes.customInDropdown, `${label} custom marker profile save/dropdown failed: ${JSON.stringify(gelRes)}`);
  assert.ok(gelRes.multiMarkerSwitchOk, `${label} GelNote independent multi-marker switch failed: ${JSON.stringify(gelRes)}`);
  assert.ok(gelRes.hasDatalist, `${label} customizable genotype datalist missing`);
  assert.equal(gelRes.laneCount, 9, `${label} add lane expected 9 lanes`);
  assert.ok(gelRes.gelDeleted, `${label} gel delete failed`);

  // 4.2. Western Blot v0.8: empty state, create, antibody quick-fill, auto cutlines, dual-channel marker overlay, raw-pixel ROI densitometry + CSV export, delete
  const wbIds = await page.evalJs(`
    document.querySelector('[data-action="set-gel-category"][data-category="wb"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const emptyOk = document.body.innerText.includes('尚无 Western Blot');
    if (!emptyOk) throw new Error('Expected zero built-in WB demo data');
    document.querySelector('[data-action="open-new-wb-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const wbForm = document.querySelector('form[data-form="new-wb"]');
    wbForm.querySelector('[name="name"]').value = 'WB-E2E-Test';
    wbForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    // Antibody library quick-fill: pick Anti-p-ERK1/2
    const abSel = document.querySelector('select[data-action="wb-pick-reagent-ab"]');
    if (!abSel || abSel.options.length < 2) throw new Error('Antibody quick-fill dropdown missing p-ERK1/2 option');
    abSel.value = abSel.options[1].value;
    abSel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const tf1 = document.querySelector('form[data-form="wb-add-target"]');
    if (
      tf1.querySelector('[name="name"]').value !== 'p-ERK1/2' ||
      tf1.querySelector('[name="kda"]').value !== '42' ||
      !tf1.querySelector('[name="antibody"]').value.includes('CST') ||
      tf1.querySelector('[name="dilution"]').value !== '1:1000'
    ) {
      throw new Error('Antibody quick-fill did not populate target form fields accurately');
    }
    tf1.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    // Add high-MW target so auto cutline separates 86 kDa & 42 kDa
    const tf2 = document.querySelector('form[data-form="wb-add-target"]');
    tf2.querySelector('[name="name"]').value = 'TargetA';
    tf2.querySelector('[name="kda"]').value = '86';
    tf2.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    // Auto suggest cut lines
    document.querySelector('[data-action="wb-auto-cutlines"]').click();
    await new Promise((r) => setTimeout(r, 120));
    const svgHtml = document.querySelector('.lab-wb-planner-wrap svg')?.outerHTML || '';
    if (!svgHtml.includes('TargetA') || !svgHtml.includes('p-ERK1/2') || !svgHtml.includes('stroke-dasharray="6 4"')) {
      throw new Error('WB planner SVG missing targets or dashed cutline');
    }

    // Switch to montage and add 2 strips (target + loading control)
    document.querySelector('[data-action="wb-set-view"][data-mode="montage"]').click();
    await new Promise((r) => setTimeout(r, 100));
    document.querySelector('[data-action="wb-add-strip"]').click();
    await new Promise((r) => setTimeout(r, 120));
    document.querySelector('[data-action="wb-add-strip"]').click();
    await new Promise((r) => setTimeout(r, 120));
    const stripInputs = [...document.querySelectorAll('input[data-action="wb-import-strip-image"]')];
    if (stripInputs.length !== 2) throw new Error('Expected 2 WB strip cards');
    return { s1: stripInputs[0].dataset.stripId, s2: stripInputs[1].dataset.stripId };
  `);

  await page.uploadFile(`input[data-action="wb-import-strip-image"][data-strip-id="${wbIds.s1}"]`, TEST_GEL_PNG);
  await page.uploadFile(`input[data-action="wb-import-strip-marker"][data-strip-id="${wbIds.s1}"]`, TEST_GEL_PNG);
  await page.uploadFile(`input[data-action="wb-import-strip-image"][data-strip-id="${wbIds.s2}"]`, TEST_GEL_PNG);

  const wbRes = await page.evalJs(`
    const { s1, s2 } = ${JSON.stringify(wbIds)};
    await new Promise((r) => setTimeout(r, 180));

    // Toggle dual-channel overlay mode (marker -> merged) & opacity
    document.querySelector(\`[data-action="wb-strip-overlay-mode"][data-strip-id="\${s1}"][data-mode="marker"]\`)?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector(\`[data-action="wb-strip-overlay-mode"][data-strip-id="\${s1}"][data-mode="merged"]\`)?.click();
    await new Promise((r) => setTimeout(r, 80));
    const opSlider = document.querySelector(\`input[data-action="wb-strip-field"][data-strip-id="\${s1}"][data-field="overlayOpacity"]\`);
    if (!opSlider) throw new Error('Marker overlay opacity slider missing');
    opSlider.value = '0.5';
    opSlider.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));

    // Mark strip 2 as loading control
    const ctrlBox = document.querySelector(\`input[data-field="isLoadingControl"][data-strip-id="\${s2}"]\`);
    if (!ctrlBox) throw new Error('Loading control checkbox missing');
    ctrlBox.checked = true;
    ctrlBox.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));

    const c = document.getElementById('wb-montage-canvas');
    if (!c || c.width <= 0 || c.height <= 0) return { canvasOk: false, hasPixels: false };
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(Math.round(c.width * 0.25), Math.round(c.height * 0.25), 120, 80).data;
    let nonWhiteCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) nonWhiteCount += 1;
    }

    // Switch to raw-pixel ROI densitometry
    document.querySelector('[data-action="wb-set-view"][data-mode="densitometry"]').click();
    await new Promise((r) => setTimeout(r, 160));
    document.querySelector('[data-action="wb-init-rois"]').click();
    await new Promise((r) => setTimeout(r, 140));
    document.querySelector(\`[data-action="wb-select-quant-strip"][data-strip-id="\${s2}"]\`)?.click();
    await new Promise((r) => setTimeout(r, 140));
    document.querySelector('[data-action="wb-init-rois"]').click();
    await new Promise((r) => setTimeout(r, 160));

    // Select control group (= 1.0)
    const cgSel = document.querySelector('select[data-action="wb-quant-control-group"]');
    let ctrlGroupVal = '';
    if (cgSel && cgSel.options.length > 1) {
      ctrlGroupVal = cgSel.options[1].value;
      cgSel.value = ctrlGroupVal;
      cgSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    }

    const roiCanvas = document.getElementById('wb-roi-canvas');
    const roiCanvasOk = Boolean(roiCanvas && roiCanvas.width > 0 && roiCanvas.height > 0);
    const chartSvg = document.querySelector('.lab-wb-chart-wrap svg')?.outerHTML || '';
    const chartOk = chartSvg.includes('<circle') && chartSvg.includes('Ctrl = 1.0');

    window.__capturedDownloads = [];
    document.querySelector('[data-action="wb-export-quant-csv"]')?.click();
    await new Promise((r) => setTimeout(r, 200));
    const quantCsvDl = window.__capturedDownloads.find((d) => d.text.includes('[Lane Details]'));
    const csvOk = Boolean(quantCsvDl && quantCsvDl.bomOk && quantCsvDl.text.includes('[Group Summary]'));

    const delWbBtn = [...document.querySelectorAll('[data-action="confirm-delete"]')].find((b) => b.textContent.includes('删除实验'));
    delWbBtn?.click();
    document.querySelector('[data-action="confirm-delete-submit"]')?.click();
    await new Promise((r) => setTimeout(r, 150));
    const deletedOk = document.body.innerText.includes('Western Blot (蛋白) (0)');
    document.querySelector('[data-action="set-gel-category"][data-category="agarose"]')?.click();
    return { canvasOk: true, nonWhiteCount, hasPixels: nonWhiteCount > 20, roiCanvasOk, chartOk, csvOk, deletedOk };
  `);
  assert.ok(wbRes.canvasOk && wbRes.hasPixels, `${label} WB montage canvas empty/blank: ${JSON.stringify(wbRes)}`);
  assert.ok(wbRes.roiCanvasOk && wbRes.chartOk && wbRes.csvOk, `${label} WB densitometry/chart/CSV failed: ${JSON.stringify(wbRes)}`);
  assert.ok(wbRes.deletedOk, `${label} WB delete failed`);

  // 4.3. Global Command Palette (⌘K): open, search p-ERK, jump to reagent modal, close
  const cmdRes = await page.evalJs(`
    document.querySelector('.lab-cmd-trigger--desktop')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const input = document.querySelector('[data-action="cmd-search-input"]');
    if (!input) return { openOk: false };
    input.value = 'p-ERK';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const resultsText = document.getElementById('lab-cmd-results')?.innerText || '';
    const hasHit = resultsText.includes('Anti-p-ERK1/2');
    document.querySelector('[data-action="cmd-exec-item"]')?.click();
    await new Promise((r) => setTimeout(r, 120));
    const jumpedToReagentModal = Boolean(document.querySelector('form[data-form="edit-reagent"]'));
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    return { openOk: true, hasHit, jumpedToReagentModal };
  `);
  assert.ok(cmdRes.openOk && cmdRes.hasHit && cmdRes.jumpedToReagentModal, `${label} Command Palette search/jump failed: ${JSON.stringify(cmdRes)}`);

  // 4.4. v0.9.0: Breeding + auto P14/P21 schedule + Weaning + Body Weight Curve + qPCR ΔΔCt + ELN Notebook (HTML/MD) + ⌘K
  const v9Res = await page.evalJs(`
    // Breeding: zero demo data, create pair, add litter (auto P14/P21 schedule), wean into male/female cages
    document.querySelector('[data-action="switch-tab"][data-tab="animals"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-animals-subtab"][data-subtab="breeding"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const breedingEmptyOk = document.body.innerText.includes('尚无繁育配笼记录');

    document.querySelector('[data-action="open-new-breeding-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const bf = document.querySelector('form[data-form="new-breeding"]');
    bf.querySelector('[name="name"]').value = 'Pair-E2E-01';
    bf.querySelector('[name="strain"]').value = 'C57BL/6J';
    bf.querySelector('[name="fatherEarTag"]').value = 'M-E1';
    bf.querySelector('[name="fatherGenotype"]').value = 'Het';
    bf.querySelector('[name="motherEarTag"]').value = 'F-E1';
    bf.querySelector('[name="motherGenotype"]').value = 'Het';
    bf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-add-litter-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const lf = document.querySelector('form[data-form="add-litter"]');
    lf.querySelector('[name="dob"]').value = '2026-12-01';
    lf.querySelector('[name="bornCount"]').value = '4';
    lf.querySelector('[name="aliveCount"]').value = '4';
    lf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 180));

    // Verify auto-generated P14/P21 schedule exists in state
    const hasBreedingSched = (window.__LAB_STORE__?.state?.schedules || []).some((s) => s.title.includes('繁育里程碑') && s.title.includes('Pair-E2E-01'));

    // One-click wean into male/female cages
    document.querySelector('[data-action="open-wean-litter-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const wf = document.querySelector('form[data-form="wean-litter"]');
    if (!wf) throw new Error('Wean litter form missing (expected existing cohort)');
    wf.querySelector('[name="maleCount"]').value = '2';
    wf.querySelector('[name="femaleCount"]').value = '2';
    wf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 180));
    const weanedOk = document.body.innerText.includes('已离乳建档');

    // Batch record cage weights on 2 dates
    document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]').click();
    await new Promise((r) => setTimeout(r, 80));
    for (const [dt, val] of [['2026-12-10', '14.5'], ['2026-12-17', '17.8']]) {
      document.querySelector('[data-action="open-batch-weight-modal"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const bwf = document.querySelector('form[data-form="batch-weight"]');
      bwf.querySelector('[name="date"]').value = dt;
      for (const inp of bwf.querySelectorAll('[data-weight-animal-id]')) {
        inp.value = val;
      }
      bwf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
    }

    document.querySelector('[data-action="set-animals-subtab"][data-subtab="weights"]').click();
    await new Promise((r) => setTimeout(r, 120));
    const weightSvg = document.querySelector('.lab-wb-chart-wrap svg')?.outerHTML || '';
    const weightSvgOk = weightSvg.includes('<path ') && weightSvg.includes('<circle ');
    window.__capturedDownloads = [];
    document.querySelector('[data-action="weight-export-csv"]')?.click();
    await new Promise((r) => setTimeout(r, 150));
    const weightCsvOk = window.__capturedDownloads.some((d) => d.bomOk && d.text.includes('[Individual Weights]'));

    // v1.0.0: Non-destructive toast isolation (must NOT wipe open modal form input DOM node/value)
    document.querySelector('[data-action="switch-tab"][data-tab="biobank"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="reagents"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="open-new-reagent-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const rf = document.querySelector('form[data-form="new-reagent"]');
    const rNameInput = rf.querySelector('[name="name"]');
    rNameInput.value = 'Il6-MIQE-Primer';
    rf.querySelector('[name="category"]').value = 'primer_sgrna';
    rf.querySelector('[name="targetProtein"]').value = 'Il6';
    rf.querySelector('[name="primerEfficiency"]').value = '96.5';
    window.__LAB_STORE__.toast('非破坏性 Toast 测试', 'info');
    await new Promise((r) => setTimeout(r, 60));
    const toastRootText = document.getElementById('lab-toast-root')?.innerText || '';
    const sameInputRef = document.querySelector('form[data-form="new-reagent"] [name="name"]') === rNameInput;
    const toastNonDestructiveOk = toastRootText.includes('非破坏性 Toast 测试') && sameInputRef && rNameInput.value === 'Il6-MIQE-Primer';
    rf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    // qPCR one-stop 3-step flow inside Molecular -> qPCR (auto-layout -> bench -> MIQE 2.0 Ct analysis)
    document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="qpcr"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="open-new-plate-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const npf = document.querySelector('form[data-form="new-plate"]');
    npf.querySelector('[name="name"]').value = 'qPCR-E2E';
    npf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    // Step 1A: QuantStudio 3/5 (Q3) custom Targets/Samples + row multi-select + checkbox assignment
    document.querySelector('[data-action="q3-add-target"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const tNameInput = document.querySelector('input[data-action="q3-edit-target-name"]');
    if (!tNameInput) throw new Error('Q3 target row did not render');
    tNameInput.value = 'Actb';
    tNameInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="q3-toggle-target-ref"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const q3RefActive = document.querySelector('[data-action="q3-toggle-target-ref"]')?.classList.contains('is-ref');
    if (!q3RefActive) throw new Error('Q3 ref gene toggle did not activate');

    document.querySelector('[data-action="q3-add-sample"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const sNameInput = document.querySelector('input[data-action="q3-edit-sample-name"]');
    const sGrpInput = document.querySelector('input[data-action="q3-edit-sample-group"]');
    sNameInput.value = 'WT-1';
    sNameInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    sGrpInput.value = 'WT';
    sGrpInput.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));

    // Select entire row A (12 wells) and assign Actb + WT-1 via checkboxes
    document.querySelector('[data-action="q3-select-row"][data-row="0"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const selBadge = document.querySelector('[data-q3-selection-count]')?.textContent || '';
    if (!selBadge.includes('12')) throw new Error('Expected row A to select 12 wells, got: ' + selBadge);
    const tCb = document.querySelector('input[data-action="q3-assign-target"]');
    tCb.checked = true;
    tCb.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const sCb = document.querySelector('input[data-action="q3-assign-sample"]');
    sCb.checked = true;
    sCb.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    // Set A12 to Task N (Negative control)
    document.querySelector('[data-grid-id="qpcr-q3-grid"][data-coord="A12"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="q3-set-wells-task"][data-task="N"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const a1Text = document.querySelector('[data-grid-id="qpcr-q3-grid"][data-coord="A1"]')?.innerText || '';
    const a12IsN = document.querySelector('[data-grid-id="qpcr-q3-grid"][data-coord="A12"]')?.classList.contains('is-task-n');
    if (!a1Text.includes('Actb') || !a1Text.includes('WT-1') || !a12IsN) {
      throw new Error('Q3 cell assignment failed: A1=' + a1Text + ', A12_isN=' + a12IsN);
    }
    const q3MixCards = document.querySelectorAll('.lab-qpcr-mix-card').length;
    if (q3MixCards !== 1) throw new Error('Expected 1 per-gene Master Mix card after Q3 assignment, got ' + q3MixCards);

    // Step 1B: Quick Setup auto-layout wizard
    document.querySelector('[data-action="open-qpcr-auto-layout-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const alf = document.querySelector('form[data-form="qpcr-auto-layout"]');
    if (!alf) throw new Error('qPCR auto-layout modal did not open');
    alf.querySelector('[name="samplesText"]').value = 'Ctrl-1, Control\\nKO-1, KO';
    alf.querySelector('[name="refGenesText"]').value = 'Gapdh';
    alf.querySelector('[name="targetGenesText"]').value = 'Il6';
    alf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));
    const geneMixCards = document.querySelectorAll('.lab-qpcr-mix-card').length;
    if (geneMixCards !== 2) throw new Error('Expected 2 per-gene Master Mix cards, got ' + geneMixCards);

    // Step 2: bench check
    document.querySelector('[data-action="set-qpcr-step"][data-step="bench"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-grid-id="bench-grid"][data-coord="A1"]')?.click();
    await new Promise((r) => setTimeout(r, 100));

    // Step 3: MIQE 2.0 Ct import & analysis (overwrite auto-layout placeholder wells)
    document.querySelector('[data-action="set-qpcr-step"][data-step="analyze"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    const ta = document.querySelector('[data-action="qpcr-paste-input"]');
    ta.value = [
      'Well\\tSample\\tTarget\\tCt',
      'A1\\tCtrl-1\\tGapdh\\t18.0',
      'A2\\tCtrl-1\\tIl6\\t25.0',
      'A3\\tCtrl-2\\tGapdh\\t18.1',
      'A4\\tCtrl-2\\tIl6\\t25.25',
      'B1\\tKO-1\\tGapdh\\t18.0',
      'B2\\tKO-1\\tIl6\\t23.0',
      'B3\\tKO-1\\tIl6\\t26.0',
      'B4\\tKO-2\\tGapdh\\t18.1',
      'B5\\tKO-2\\tIl6\\t23.3',
      'B6\\tKO-2\\tIl6\\tUndetermined',
      'C1\\tDrugB-1\\tGapdh\\t18.0',
      'C2\\tDrugB-1\\tIl6\\t27.0',
      'C3\\tDrugB-2\\tGapdh\\t18.1',
      'C4\\tDrugB-2\\tIl6\\t27.3',
      'D1\\tNTC\\tIl6\\t31.2'
    ].join('\\n');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    const owCb = document.querySelector('[data-action="qpcr-overwrite-toggle"]');
    if (owCb) {
      owCb.checked = true;
      owCb.dispatchEvent(new Event('change', { bubbles: true }));
    }
    document.querySelector('[data-action="qpcr-commit-import"]').click();
    await new Promise((r) => setTimeout(r, 180));

    const refCb = document.querySelector('input[data-action="qpcr-toggle-ref-gene"][data-gene="Gapdh"]');
    if (!refCb) throw new Error('Gapdh ref checkbox missing after qPCR import');
    refCb.checked = true;
    refCb.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));

    const flaggedOk = document.body.innerText.includes('SD 偏高') && document.body.innerText.includes('未检出');
    const b3Ex = document.querySelector('input[data-action="qpcr-toggle-exclude"][data-coord="B3"]');
    if (b3Ex) {
      b3Ex.checked = true;
      b3Ex.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 140));
    }

    // Check NTC fail banner & NTC absent from group summary table
    const ntcBannerOk = document.querySelector('[data-qpcr-ntc-banner="fail"]') !== null;
    const grpRowsText = Array.from(document.querySelectorAll('.lab-qpcr-chart-wrap + .lab-table-wrap tbody tr')).map((tr) => tr.innerText).join(' | ');
    const ntcExcludedOk = !grpRowsText.includes('NTC') && grpRowsText.includes('DrugB');
    const holmUiOk = document.body.innerText.includes('Holm校正') && document.body.innerText.includes('raw');

    // Quick-fill primer with efficiency=96.5%
    const primerSel = document.querySelector('select[data-action="qpcr-pick-primer"]');
    const primerHasEffOpt = Boolean(primerSel && Array.from(primerSel.options).some((o) => o.dataset.efficiency === '96.5'));
    if (primerSel) {
      primerSel.value = 'Il6';
      primerSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 160));
    }
    const primerEffCarriedOk = primerHasEffOpt && document.body.innerText.includes('Pfaffl / qBase 效率校正');

    // Slope -> E% converter (-3.58 -> 90.2%)
    const slopeInput = document.querySelector('[data-qpcr-slope-input]');
    const slopeGene = document.querySelector('[data-qpcr-slope-gene]');
    if (slopeGene && slopeInput) {
      slopeGene.value = 'Il6';
      slopeInput.value = '-3.58';
      document.querySelector('[data-action="qpcr-apply-slope"]')?.click();
      await new Promise((r) => setTimeout(r, 160));
    }
    const effAfterSlope = document.querySelector('input[data-action="qpcr-gene-eff"][data-gene="Il6"]')?.value || '';
    const slopeConvertOk = Math.abs(Number(effAfterSlope) - 90.2) < 0.3;

    // Linear FC SVG
    const qpcrSvg = document.querySelector('.lab-qpcr-chart-wrap svg')?.outerHTML || '';
    const qpcrSvgOk = qpcrSvg.includes('<circle') && qpcrSvg.includes('Ctrl = 1.0') && qpcrSvg.includes('Pfaffl / qBase');

    // Toggle to log2(FC) SVG
    document.querySelector('[data-action="qpcr-chart-scale"][data-scale="log2"]')?.click();
    await new Promise((r) => setTimeout(r, 140));
    const qpcrLog2Svg = document.querySelector('.lab-qpcr-chart-wrap svg')?.outerHTML || '';
    const qpcrLog2Ok = qpcrLog2Svg.includes('log2(FC)') && qpcrLog2Svg.includes('Ctrl = 0.0');

    // Switch back to linear FC for consistency
    document.querySelector('[data-action="qpcr-chart-scale"][data-scale="fc"]')?.click();
    await new Promise((r) => setTimeout(r, 120));

    window.__capturedDownloads = [];
    document.querySelector('[data-action="qpcr-export-csv"]')?.click();
    await new Promise((r) => setTimeout(r, 150));
    const qpcrCsvOk = window.__capturedDownloads.some((d) =>
      d.bomOk &&
      d.text.includes('[MIQE 2.0 Summary]') &&
      d.text.includes('GeoMean_FC') &&
      d.text.includes('Log2_Mean') &&
      d.text.includes('Welch_p_Adj_Holm') &&
      d.text.includes('[Sample ΔΔCt]') &&
      d.text.includes('[Group Summary]')
    );

    // Notebook (5th top-level tab): empty state, create project, linked ELN entry, HTML/MD export
    document.querySelector('[data-action="switch-tab"][data-tab="notebook"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const elnEmptyOk = document.body.innerText.includes('创建首个课题');
    document.querySelector('[data-action="open-new-project-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const pf = document.querySelector('form[data-form="new-project"]');
    pf.querySelector('[name="name"]').value = 'Proj-E2E-Alpha';
    pf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="open-new-eln-entry-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const ef = document.querySelector('form[data-form="new-eln-entry"]');
    ef.querySelector('[name="title"]').value = 'E2E-Run-Summary';
    ef.querySelector('[name="purpose"]').value = 'Verify qPCR and breeding link';
    ef.querySelector('[name="results"]').value = 'Il6 upregulated ~4x';
    ef.querySelector('[name="tags"]').value = 'qPCR, breeding';
    for (const cb of ef.querySelectorAll('input[name="linkedCohortIds"], input[name="linkedBreedingIds"], input[name="linkedAssayIds"]')) {
      cb.checked = true;
    }
    ef.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 180));

    window.__capturedDownloads = [];
    document.querySelector('[data-action="eln-quick-export-html"]').click();
    await new Promise((r) => setTimeout(r, 200));
    document.querySelector('[data-action="eln-quick-export-md"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const htmlDl = window.__capturedDownloads.find((d) => d.type.includes('html') || d.text.includes('<!DOCTYPE html>'));
    const mdDl = window.__capturedDownloads.find((d) => d.type.includes('markdown') || d.text.startsWith('# '));
    const htmlReportOk = Boolean(htmlDl && htmlDl.text.includes('<svg') && !/<script/i.test(htmlDl.text));
    const mdReportOk = Boolean(mdDl && mdDl.text.includes('E2E-Run-Summary') && mdDl.text.includes('Il6'));

    // Verify ⌘K finds breeding and ELN entry
    document.querySelector('.lab-cmd-trigger--desktop')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const ci = document.querySelector('[data-action="cmd-search-input"]');
    ci.value = 'Pair-E2E';
    ci.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const cmdFoundBreeding = (document.getElementById('lab-cmd-results')?.innerText || '').includes('Pair-E2E-01');
    ci.value = 'E2E-Run-Summary';
    ci.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const cmdFoundEln = (document.getElementById('lab-cmd-results')?.innerText || '').includes('E2E-Run-Summary');
    document.querySelector('[data-action="close-command-palette"]')?.click();

    return {
      breedingEmptyOk,
      hasBreedingSched,
      weanedOk,
      weightSvgOk,
      weightCsvOk,
      toastNonDestructiveOk,
      flaggedOk,
      ntcBannerOk,
      ntcExcludedOk,
      holmUiOk,
      primerEffCarriedOk,
      slopeConvertOk,
      qpcrSvgOk,
      qpcrLog2Ok,
      qpcrCsvOk,
      elnEmptyOk,
      htmlReportOk,
      mdReportOk,
      cmdFoundBreeding,
      cmdFoundEln
    };
  `);
  for (const [k, v] of Object.entries(v9Res)) {
    assert.equal(v, true, `${label} v1.0.0 assertion failed: ${k}=${v} (${JSON.stringify(v9Res)})`);
  }

  // 4.5. CRISPR Nanopore QC: single sample, coding/intron switch, 2x PNG/SVG/CSV/FASTA exports, animal write-back, flat batch, mobile 390x844
  await page.evalJs(`
    document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="crispr"]').click();
    await new Promise((r) => setTimeout(r, 80));
  `);

  await page.uploadFile(
    'input[data-action="crispr-pick-single"][data-kind="bam"]',
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A02.ref.sort.bam')
  );
  await page.uploadFile(
    'input[data-action="crispr-pick-single"][data-kind="fastq"]',
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A02.fastq')
  );
  await page.uploadFile(
    'input[data-action="crispr-pick-single"][data-kind="seq"]',
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A01.1.seq')
  );

  const singleRes = await page.evalJs(`
    const sgInput = document.querySelector('[data-action="crispr-draft-input"][data-field="sgrna"]');
    const refInput = document.querySelector('[data-action="crispr-draft-input"][data-field="refSeq"]');
    const autoRefOk = Boolean(refInput && refInput.value.trim().length === ${CRISPR_META.refSeq.length});
    sgInput.value = ${JSON.stringify(CRISPR_META.sgrna)};
    sgInput.dispatchEvent(new Event('input', { bubbles: true }));

    document.querySelector('[data-action="crispr-run-single"]').click();
    for (let i = 0; i < 60; i += 1) {
      if (document.querySelector('[data-crispr-report-svg="true"] svg')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const svgBox = document.querySelector('[data-crispr-report-svg="true"] svg');
    const svgHtml = svgBox ? svgBox.outerHTML : '';
    const hasInsAllele = document.body.innerText.includes('+GGA');
    const hasEditPct = document.body.innerText.includes('50.00%') && document.body.innerText.includes('30.0% / 20.0%');

    // Coding exon -> Intron toggle
    document.querySelector('[data-action="crispr-toggle-coding-exon"]').click();
    await new Promise((r) => setTimeout(r, 180));
    const intronSvgHtml = document.querySelector('[data-crispr-report-svg="true"] svg')?.outerHTML || '';
    const intronToggledOk = intronSvgHtml.includes('Intron / Indel Only') && !intronSvgHtml.includes('Frameshift / In-frame');
    document.querySelector('[data-action="crispr-toggle-coding-exon"]').click();
    await new Promise((r) => setTimeout(r, 180));

    // Exports (2x PNG 2880x2000, SVG, QC CSV, Top Alleles CSV, >Reference FASTA)
    window.__capturedDownloads = [];
    document.querySelector('[data-action="crispr-export-png"]').click();
    for (let i = 0; i < 40; i += 1) {
      if (window.__capturedDownloads.some((d) => d.isPng)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    document.querySelector('[data-action="crispr-export-svg"]').click();
    document.querySelector('[data-action="crispr-export-qc-csv"]').click();
    document.querySelector('[data-action="crispr-export-alleles-csv"]').click();
    document.querySelector('[data-action="crispr-export-fasta"]').click();
    await new Promise((r) => setTimeout(r, 250));

    const pngDl = window.__capturedDownloads.find((d) => d.isPng);
    const svgDl = window.__capturedDownloads.find((d) => !d.isPng && d.text.includes('width="1440" height="1000"'));
    const qcCsvDl = window.__capturedDownloads.find((d) => d.bomOk && d.text.includes('Edited_Reads,5,50.00%'));
    const allelesCsvDl = window.__capturedDownloads.find((d) => d.bomOk && d.text.includes('Canonical_Allele_Seq') && d.text.includes('+GGA'));
    const fastaDl = window.__capturedDownloads.find((d) => d.text.startsWith('>Reference\\n'));

    // Animal genotype write-back
    const animalSel = document.querySelector('select[data-action="crispr-link-animal"]');
    let writeBackOk = false;
    if (animalSel && animalSel.options.length > 1) {
      animalSel.value = animalSel.options[1].value;
      animalSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-action="crispr-write-back-genotype"]').click();
      await new Promise((r) => setTimeout(r, 220));
      const badgeShown = document.body.innerText.includes('已回写动物档案');
      document.querySelector('[data-action="switch-tab"][data-tab="animals"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]')?.click();
      await new Promise((r) => setTimeout(r, 100));
      const animalUpdated = document.body.innerText.includes('Edited 50.0%');
      writeBackOk = badgeShown && animalUpdated;
      document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="set-molecular-subtab"][data-subtab="crispr"]').click();
      await new Promise((r) => setTimeout(r, 80));
    }

    return {
      autoRefOk,
      svgOk: svgHtml.includes('width="1440" height="1000"'),
      hasInsAllele,
      hasEditPct,
      intronToggledOk,
      pngOk: Boolean(pngDl && pngDl.pngWidth === 2880 && pngDl.pngHeight === 2000 && pngDl.size > 10000),
      pngMeta: pngDl ? { w: pngDl.pngWidth, h: pngDl.pngHeight, size: pngDl.size } : null,
      svgDlOk: Boolean(svgDl),
      qcCsvOk: Boolean(qcCsvDl),
      allelesCsvOk: Boolean(allelesCsvDl),
      fastaOk: Boolean(fastaDl),
      writeBackOk
    };
  `);
  assert.ok(singleRes.autoRefOk, `${label} single .seq auto-ref fill failed`);
  assert.ok(singleRes.svgOk && singleRes.hasEditPct && singleRes.hasInsAllele, `${label} CRISPR single UI failed: ${JSON.stringify(singleRes)}`);
  assert.ok(singleRes.intronToggledOk, `${label} intron toggle failed`);
  assert.ok(singleRes.pngOk, `${label} 2x PNG export failed: ${JSON.stringify(singleRes.pngMeta)}`);
  assert.ok(singleRes.svgDlOk && singleRes.qcCsvOk && singleRes.allelesCsvOk && singleRes.fastaOk, `${label} CRISPR exports failed: ${JSON.stringify(singleRes)}`);
  assert.ok(singleRes.writeBackOk, `${label} CRISPR animal write-back failed`);

  // Batch flat-directory workflow (2 samples + WT negative control subtraction)
  await page.evalJs(`
    document.querySelector('[data-action="crispr-set-mode"][data-mode="batch"]').click();
    await new Promise((r) => setTimeout(r, 100));
  `);
  await page.uploadFile('input[accept][data-action="crispr-pick-batch"]', [
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A01.ref.sort.bam'),
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A01.fastq'),
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A01.1.seq'),
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A02.ref.sort.bam'),
    path.join(CRISPR_DIR, 'GeneX_TSM20260101_001_A02.fastq')
  ]);

  const batchRes = await page.evalJs(`
    const matchedBadgeOk = document.body.innerText.includes('已匹配 2 组样本');
    const negRadio = [...document.querySelectorAll('input[data-action="crispr-pick-neg-stem"]')].find((r) => r.value.includes('A01'));
    if (negRadio) {
      negRadio.checked = true;
      negRadio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 100));
    document.querySelector('[data-action="crispr-run-batch"]').click();
    for (let i = 0; i < 80; i += 1) {
      if (document.querySelector('[data-crispr-batch-svg="true"] svg')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const txt = document.body.innerText;
    const batchCardOk = txt.includes('多样本批量编辑效率汇总（2 个样本）') && txt.includes('已指定阴性对照') && txt.includes('40.00%');
    if (!batchCardOk) {
      return { matchedBadgeOk, batchCardOk, snippet: txt.slice(0, 600), batchCsvOk: false, batchPngOk: false };
    }

    window.__capturedDownloads = [];
    document.querySelector('[data-action="crispr-export-batch-png"]').click();
    for (let i = 0; i < 40; i += 1) {
      if (window.__capturedDownloads.some((d) => d.isPng)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    document.querySelector('[data-action="crispr-export-batch-csv"]').click();
    await new Promise((r) => setTimeout(r, 200));
    const batchCsvDl = window.__capturedDownloads.find((d) => d.bomOk && d.text.includes('Net_Editing_Pct'));
    const batchPngDl = window.__capturedDownloads.find((d) => d.isPng && d.pngWidth > 0 && d.pngHeight > 0);
    const toasts = [...document.querySelectorAll('.lab-toast, .lab-toast-container, [role="status"]')].map((e) => e.innerText.trim());
    return {
      matchedBadgeOk,
      batchCardOk,
      batchCsvOk: Boolean(batchCsvDl),
      batchPngOk: Boolean(batchPngDl),
      batchPngMeta: batchPngDl ? { w: batchPngDl.pngWidth, h: batchPngDl.pngHeight, size: batchPngDl.size } : null,
      downloads: window.__capturedDownloads.map((d) => ({ type: d.type, size: d.size, isPng: d.isPng, w: d.pngWidth, h: d.pngHeight })),
      toasts
    };
  `);
  assert.ok(batchRes.matchedBadgeOk && batchRes.batchCardOk, `${label} CRISPR batch failed: ${JSON.stringify(batchRes)}`);
  assert.ok(batchRes.batchCsvOk && batchRes.batchPngOk, `${label} CRISPR batch exports failed: ${JSON.stringify(batchRes)}`);

  // Mobile 390x844 check WITH live 1440x1000 + batch SVGs rendered
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true
  });
  await new Promise((r) => setTimeout(r, 120));
  const crisprMobileDim = await page.evalJs(`
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => setTimeout(r, 60));
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    };
  `);
  assert.ok(
    crisprMobileDim.sw <= crisprMobileDim.cw,
    `${label} mobile CRISPR rendered overflow: scrollWidth=${crisprMobileDim.sw} > clientWidth=${crisprMobileDim.cw}`
  );

  // Mobile 390x844 check: CryoBox 9x9 grid + batch table, CryoPhotoImport modal, and 96-well / qPCR Q3 grids
  const mobileGridRes = await page.evalJs(`
    const checkOverflow = (tag) => {
      const sw = document.documentElement.scrollWidth;
      const cw = document.documentElement.clientWidth;
      if (sw > cw + 2) throw new Error(tag + ' page overflow: ' + sw + ' > ' + cw);
      return { sw, cw };
    };
    const checkGridScroll = (tag, sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(tag + ' missing grid scroll element: ' + sel);
      if (el.scrollWidth > el.clientWidth + 2) {
        throw new Error(tag + ' scroll overflow: ' + el.scrollWidth + ' > ' + el.clientWidth);
      }
      return { sw: el.scrollWidth, cw: el.clientWidth };
    };

    // 1. CryoBox 9x9 grid + batch table
    document.querySelector('[data-action="switch-tab"][data-tab="biobank"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="cryobox"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const targetBox = (window.__LAB_STORE__.state.biobank || []).find((b) => b.name === 'Box-sgRNA-1') || window.__LAB_STORE__.state.biobank[0];
    if (!targetBox) throw new Error('No biobank box found for mobile grid test');
    await window.__LAB_STORE__.updateCryoSlot(targetBox.boxId, 'A1', { label: 's91-Control-Liver-LongLabel-001', tissueType: '肝脏' });
    await window.__LAB_STORE__.updateCryoSlot(targetBox.boxId, 'A2', { label: 's91-Model-Serum-002', tissueType: '血清' });
    await window.__LAB_STORE__.updateCryoSlot(targetBox.boxId, 'B1', { label: 's91-Treat-Brain-003', tissueType: '海马' });
    const backSpatialBtn = document.querySelector('[data-action="set-biobank-view"][data-mode="spatial"]');
    if (backSpatialBtn) {
      backSpatialBtn.click();
      await new Promise((r) => setTimeout(r, 80));
    }
    const openBoxBtn = document.querySelector(\`[data-action="open-spatial-box"][data-box-id="\${targetBox.boxId}"]\`);
    if (!openBoxBtn) throw new Error('Missing open-spatial-box button for ' + targetBox.boxId);
    openBoxBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const cryoGridPage = checkOverflow('cryobox-grid');
    const cryoGridScroll = checkGridScroll('cryobox-grid', '.lab-grid-scroll');
    document.querySelector('[data-grid-id="biobank-grid"][data-coord="A2"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const selectedBarText = document.querySelector('.lab-cryo-selected-bar')?.innerText || '';
    const selectedBarOk = selectedBarText.includes('A2') && selectedBarText.includes('s91-Model-Serum-002');
    if (!selectedBarOk) throw new Error('Selected bar mismatch: ' + selectedBarText);

    // 2. Switch to inline batch table editing
    document.querySelector('[data-action="set-cryobox-display-mode"][data-mode="table"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const cryoTablePage = checkOverflow('cryobox-table');
    const b1Input = document.querySelector('[data-action="cryo-table-cell-input"][data-coord="B1"][data-field="label"]');
    if (!b1Input) throw new Error('Missing B1 inline label input');
    b1Input.value = 's91-Treat-Brain-Edited';
    b1Input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    const dirtyBadgeShown = (document.querySelector('[data-cryo-batch-dirty-badge]')?.innerText || '').includes('有未保存改动');
    if (!dirtyBadgeShown) throw new Error('Dirty badge did not update in-place');

    const findInp = document.querySelector('[data-action="cryo-table-tool-input"][data-field="findText"]');
    const replInp = document.querySelector('[data-action="cryo-table-tool-input"][data-field="replaceText"]');
    findInp.value = 's91';
    findInp.dispatchEvent(new Event('input', { bubbles: true }));
    replInp.value = 's1';
    replInp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-table-find-replace"]').click();
    await new Promise((r) => setTimeout(r, 60));

    const tisInp = document.querySelector('[data-action="cryo-table-tool-input"][data-field="batchTissueType"]');
    tisInp.value = '脑组织';
    tisInp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-table-batch-tissue"]').click();
    await new Promise((r) => setTimeout(r, 60));

    document.querySelector('[data-action="cryo-table-save-all"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const savedBox = window.__LAB_STORE__.state.biobank.find((b) => b.boxId === targetBox.boxId);
    const batchSavedOk =
      savedBox?.slots?.A1?.label === 's1-Control-Liver-LongLabel-001' &&
      savedBox?.slots?.A2?.label === 's1-Model-Serum-002' &&
      savedBox?.slots?.B1?.label === 's1-Treat-Brain-Edited' &&
      savedBox?.slots?.A1?.tissueType === '脑组织' &&
      savedBox?.slots?.B1?.tissueType === '脑组织';
    if (!batchSavedOk) throw new Error('CryoBox batch save mismatch: ' + JSON.stringify(savedBox?.slots));

    // 3. CryoPhotoImport modal on 390x844
    document.querySelector('[data-action="set-biobank-view"][data-mode="spatial"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="open-cryo-photo-modal"][data-mode="new"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="cryo-photo-enter-manual"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const photoBoxName = document.querySelector('[data-action="cryo-photo-meta"][data-field="boxName"]');
    photoBoxName.value = 'Photo-Batch-E2E';
    photoBoxName.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-photo-select-cell"][data-coord="A1"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const pa1 = document.querySelector('[data-action="cryo-photo-cell-input"][data-field="label"]');
    pa1.value = 's91-Alpha';
    pa1.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-photo-select-cell"][data-coord="A2"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const pa2 = document.querySelector('[data-action="cryo-photo-cell-input"][data-field="label"]');
    pa2.value = 's91-Beta';
    pa2.dispatchEvent(new Event('input', { bubbles: true }));
    const miniGridScroll = checkGridScroll('cryo-photo-mini-grid', '.lab-cryo-mini-scroll');

    document.querySelector('[data-action="cryo-photo-view-tab"][data-tab="table"]').click();
    await new Promise((r) => setTimeout(r, 80));
    const pf = document.querySelector('[data-action="cryo-photo-tool-input"][data-field="findText"]');
    const pr = document.querySelector('[data-action="cryo-photo-tool-input"][data-field="replaceText"]');
    pf.value = 's91';
    pf.dispatchEvent(new Event('input', { bubbles: true }));
    pr.value = 's1';
    pr.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-photo-find-replace"]').click();
    await new Promise((r) => setTimeout(r, 60));

    const pt = document.querySelector('[data-action="cryo-photo-tool-input"][data-field="batchTissueType"]');
    pt.value = '海马';
    pt.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="cryo-photo-batch-tissue"]').click();
    await new Promise((r) => setTimeout(r, 60));

    const pa2Row = document.querySelector('[data-action="cryo-photo-cell-input"][data-coord="A2"][data-field="label"]');
    if (!pa2Row) throw new Error('Missing CryoPhotoImport table A2 inline input');
    pa2Row.value = 's1-Beta-Edited';
    pa2Row.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    document.querySelector('[data-action="cryo-photo-commit"]').click();
    await new Promise((r) => setTimeout(r, 150));
    const photoSavedBox = window.__LAB_STORE__.state.biobank.find((b) => b.name === 'Photo-Batch-E2E');
    const photoBatchOk =
      photoSavedBox?.slots?.A1?.label === 's1-Alpha' &&
      photoSavedBox?.slots?.A2?.label === 's1-Beta-Edited' &&
      photoSavedBox?.slots?.A1?.tissueType === '海马' &&
      photoSavedBox?.slots?.A2?.tissueType === '海马';
    if (!photoBatchOk) throw new Error('CryoPhotoImport batch save mismatch: ' + JSON.stringify(photoSavedBox?.slots));

    // 4. 96-well plate & qPCR Q3 grid on 390x844
    document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="qpcr"]').click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="set-qpcr-step"][data-step="design"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    const qpcrPage = checkOverflow('qpcr-q3');
    const qpcrScroll = checkGridScroll('qpcr-q3', '.lab-grid-scroll');

    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="hub"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-molecular-subtab"][data-subtab="plate"]').click();
    await new Promise((r) => setTimeout(r, 80));
    if (!document.querySelector('.lab-grid-scroll')) {
      document.querySelector('[data-action="open-new-plate-modal"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.querySelector('form[data-form="new-plate"]')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
    }
    const platePage = checkOverflow('plate-96');
    const plateScroll = checkGridScroll('plate-96', '.lab-grid-scroll');

    return { cryoGridPage, cryoGridScroll, selectedBarOk, cryoTablePage, dirtyBadgeShown, batchSavedOk, miniGridScroll, photoBatchOk, qpcrPage, qpcrScroll, platePage, plateScroll };
  `);
  assert.ok(
    mobileGridRes.selectedBarOk && mobileGridRes.dirtyBadgeShown && mobileGridRes.batchSavedOk && mobileGridRes.photoBatchOk,
    `${label} mobile grid/batch verification failed: ${JSON.stringify(mobileGridRes)}`
  );

  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false
  });
  await new Promise((r) => setTimeout(r, 120));
  await page.evalJs(`window.dispatchEvent(new Event('resize'));`);
  await new Promise((r) => setTimeout(r, 80));

  // 4a. Desktop Settings Split-Pane & Customizable Shortcuts
  const shortcutsRes = await page.evalJs(`
    // Open Settings via Mod+,
    document.activeElement?.blur?.();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 80));
    const shellOk = Boolean(document.querySelector('.lab-settings-shell'));
    const navCount = document.querySelectorAll('.lab-settings-nav-item').length;
    document.querySelector('[data-action="settings-select-section"][data-section="shortcuts"]')?.click();
    await new Promise((r) => setTimeout(r, 60));

    // Record Shift+N for new_schedule
    document.querySelector('[data-action="shortcut-record"][data-shortcut-id="new_schedule"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', code: 'KeyN', shiftKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const recordedLabel = document.querySelector('[data-action="shortcut-record"][data-shortcut-id="new_schedule"]')?.textContent?.trim() || '';

    // Close modal with Escape
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const closedWithEsc = !document.querySelector('.lab-modal');

    // Alt+2 switches to Animals (default 'cohorts' on desktop)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '™', code: 'Digit2', altKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const alt2SwitchedAnimals =
      window.__LAB_STORE__.state.activeTab === 'animals' &&
      window.__LAB_STORE__.state.animalsSubTab === 'cohorts';

    // Shift+N opens new-schedule modal
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', code: 'KeyN', shiftKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const shiftNOpensSchedule = Boolean(document.querySelector('form[data-form="new-schedule"]'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));

    // Escape on CryoBox grid returns to spatial overview and stays on cryobox (not hub)
    document.querySelector('[data-action="switch-tab"][data-tab="biobank"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="set-biobank-subtab"][data-subtab="cryobox"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const backSpatialBtn = document.querySelector('[data-action="set-biobank-view"][data-mode="spatial"]');
    if (backSpatialBtn) {
      backSpatialBtn.click();
      await new Promise((r) => setTimeout(r, 60));
    }
    document.querySelector('[data-action="open-spatial-box"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const zeroKbdHints = document.querySelectorAll('.lab-kbd-hint').length === 0;
    document.activeElement?.blur?.();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 80));
    const backToSpatialOk = Boolean(document.querySelector('.lab-spatial-name-card'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const staysOnCryobox = window.__LAB_STORE__.state.biobankSubTab === 'cryobox' && document.querySelectorAll('.lab-hub-card').length === 0;

    // Reset all shortcuts back to default
    document.querySelector('[data-action="open-settings-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="settings-select-section"][data-section="shortcuts"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="shortcut-reset-all"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const resetLabel = document.querySelector('[data-action="shortcut-record"][data-shortcut-id="new_schedule"]')?.textContent?.trim() || '';
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));

    return {
      shellOk,
      navCount,
      recordedLabel,
      closedWithEsc,
      alt2SwitchedAnimals,
      shiftNOpensSchedule,
      zeroKbdHints,
      backToSpatialOk,
      staysOnCryobox,
      resetLabel
    };
  `);
  assert.ok(
    shortcutsRes.shellOk &&
      shortcutsRes.navCount === 6 &&
      shortcutsRes.recordedLabel.includes('N') &&
      shortcutsRes.closedWithEsc &&
      shortcutsRes.alt2SwitchedAnimals &&
      shortcutsRes.shiftNOpensSchedule &&
      shortcutsRes.zeroKbdHints &&
      shortcutsRes.backToSpatialOk &&
      shortcutsRes.staysOnCryobox &&
      shortcutsRes.resetLabel === 'N',
    `${label} Settings split-pane/shortcuts test failed: ${JSON.stringify(shortcutsRes)}`
  );

  // 4b. Calendar Cross-Day Spans, Pointer Drag-to-Select & Auto-Archive/Restore
  const calSpanRes = await page.evalJs(`
    document.querySelector('[data-action="switch-tab"][data-tab="today"]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    document.querySelector('[data-action="today-cal-nav"][data-dir="today"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="today-cal-mode"][data-mode="week"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const wkCells = [...document.querySelectorAll('.lab-cal-week-card[data-date]')];
    const startD = wkCells[1]?.dataset?.date || '';
    const endD = wkCells[3]?.dataset?.date || '';
    document.querySelector('[data-action="today-cal-mode"][data-mode="month"]')?.click();
    await new Promise((r) => setTimeout(r, 60));

    // Create pure-range cross-day schedule (empty stepTitle)
    document.querySelector('[data-action="open-new-schedule-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const nf = document.querySelector('form[data-form="new-schedule"]');
    nf.querySelector('[name="scheduleTitle"]').value = '持续给药周期';
    nf.querySelector('[name="startDate"]').value = startD;
    nf.querySelector('[name="endDate"]').value = endD;
    const sageRadio = nf.querySelector('input[name="color"][value="#3F6F58"]');
    if (sageRadio) sageRadio.checked = true;
    nf.querySelector('[name="stepTitle"]').value = '';
    nf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    const monthSpanBar = [...document.querySelectorAll('.lab-cal-span-bar')].find((b) => b.textContent.includes('持续给药周期'));
    const monthSpanOk = Boolean(monthSpanBar);

    document.querySelector('[data-action="today-cal-mode"][data-mode="week"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const weekSpanBar = [...document.querySelectorAll('.lab-cal-span-bar')].find((b) => b.textContent.includes('持续给药周期'));
    const weekSpanOk = Boolean(weekSpanBar);
    weekSpanBar?.click();
    await new Promise((r) => setTimeout(r, 60));
    const editModalOpened = Boolean(document.querySelector('form[data-form="edit-schedule"]'));
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));

    // Pointer drag-to-select date range across 2 visible week cards
    const dragCells = [...document.querySelectorAll('.lab-cal-week-card[data-date]')];
    const cellA = dragCells[2];
    const cellB = dragCells[4];
    let dragPrefillOk = false;
    if (cellA && cellB) {
      cellA.scrollIntoView({ block: 'center' });
      const rectA = cellA.getBoundingClientRect();
      const rectB = cellB.getBoundingClientRect();
      cellA.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: rectA.left + rectA.width / 2, clientY: rectA.top + rectA.height / 2, bubbles: true }));
      cellB.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, button: 0, clientX: rectB.left + rectB.width / 2, clientY: rectB.top + rectB.height / 2, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, button: 0, clientX: rectB.left + rectB.width / 2, clientY: rectB.top + rectB.height / 2, bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const df = document.querySelector('form[data-form="new-schedule"]');
      dragPrefillOk = Boolean(
        df &&
        df.querySelector('[name="startDate"]')?.value === cellA.dataset.date &&
        df.querySelector('[name="endDate"]')?.value === cellB.dataset.date
      );
      document.querySelector('[data-action="close-modal"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
    }

    // Create expired range schedule -> auto-archives into 已归档排期 -> restore
    document.querySelector('[data-action="open-new-schedule-modal"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const ef = document.querySelector('form[data-form="new-schedule"]');
    ef.querySelector('[name="scheduleTitle"]').value = '历史过期排期';
    ef.querySelector('[name="startDate"]').value = '2026-01-01';
    ef.querySelector('[name="endDate"]').value = '2026-01-03';
    ef.querySelector('[name="stepTitle"]').value = '';
    ef.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 150));

    document.querySelector('[data-action="today-cal-mode"][data-mode="month"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const expandAll = document.querySelector('[data-action="toggle-today-schedules"]');
    if (expandAll && expandAll.getAttribute('aria-expanded') !== 'true') {
      expandAll.click();
      await new Promise((r) => setTimeout(r, 60));
    }
    const archivedBtn = document.querySelector('[data-action="toggle-today-archived-schedules"]');
    const archivedCountOk = Boolean(archivedBtn && archivedBtn.textContent.includes('已归档排期 (1)'));
    archivedBtn?.click();
    await new Promise((r) => setTimeout(r, 60));
    const restoreBtn = document.querySelector('.lab-archived-schedules [data-action="toggle-schedule-archived"][data-archived="false"]');
    const restoreBtnOk = Boolean(restoreBtn);
    restoreBtn?.click();
    await new Promise((r) => setTimeout(r, 150));
    const restoredOutOfArchived =
      !document.querySelector('[data-action="toggle-today-archived-schedules"]') &&
      document.body.innerText.includes('历史过期排期');

    return {
      monthSpanOk,
      weekSpanOk,
      editModalOpened,
      dragPrefillOk,
      archivedCountOk,
      restoreBtnOk,
      restoredOutOfArchived
    };
  `);
  assert.ok(
    calSpanRes.monthSpanOk &&
      calSpanRes.weekSpanOk &&
      calSpanRes.editModalOpened &&
      calSpanRes.dragPrefillOk &&
      calSpanRes.archivedCountOk &&
      calSpanRes.restoreBtnOk &&
      calSpanRes.restoredOutOfArchived,
    `${label} calendar span/drag/auto-archive test failed: ${JSON.stringify(calSpanRes)}`
  );

  // 5. Settings: notifications 09:00 -> 08:30, sync Client ID, backup inline Clear All Data
  const settingsRes = await page.evalJs(`
    document.querySelector('[data-action="open-settings-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="settings-select-section"][data-section="notifications"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const nf = document.querySelector('form[data-form="save-notification-prefs"]');
    const defaultTime = nf.querySelector('[name="cageReminderTime"]').value;
    nf.querySelector('[name="cageReminderTime"]').value = '08:30';
    nf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    document.querySelector('[data-action="settings-select-section"][data-section="sync"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    const gf = document.querySelector('form[data-form="save-google-client-id"]');
    gf.querySelector('[name="clientId"]').value = 'test-client-id.apps.googleusercontent.com';
    gf.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 120));

    document.querySelector('[data-action="settings-select-section"][data-section="backup"]')?.click();
    await new Promise((r) => setTimeout(r, 60));
    document.querySelector('[data-action="open-clear-all-modal"]').click();
    await new Promise((r) => setTimeout(r, 60));
    const inlineClearConfirmOk =
      Boolean(document.querySelector('.lab-modal [data-action="export-backup"]')) &&
      Boolean(document.querySelector('.lab-modal .lab-inline-confirm'));
    document.querySelector('[data-action="confirm-clear-all-submit"]').click();
    await new Promise((r) => setTimeout(r, 250));

    return {
      defaultTime,
      inlineClearConfirmOk,
      nativeDialogs: window.__nativeDialogCalls,
      clearedOk: (() => {
        document.querySelector('[data-action="switch-tab"][data-tab="animals"]').click();
        document.querySelector('[data-action="set-animals-subtab"][data-subtab="cohorts"]')?.click();
        return document.body.innerText.includes('全部笼位 (0)');
      })()
    };
  `);
  assert.equal(settingsRes.defaultTime, '09:00', `${label} default reminder time should be 09:00`);
  assert.ok(settingsRes.inlineClearConfirmOk, `${label} Settings clear-all confirmation must stay inline (no nested modal)`);
  assert.deepEqual(settingsRes.nativeDialogs, [], `${label} must never call window.confirm or window.prompt`);
  assert.ok(settingsRes.clearedOk, `${label} clear all local data did not reset animals to 0`);
}

async function runTarget(label, url, setupServer = null) {
  console.log(`Testing ${label}...`);
  const srv = setupServer ? await setupServer() : null;
  const targetUrl = typeof url === 'function' ? url(srv.port) : url;
  const page = await launchChromePage();
  try {
    await page.goto(targetUrl);
    await verifyZeroDemoAndResponsive(page, label);
    await runFullFeatureWorkflow(page, label);
    assert.deepEqual(page.errors, [], `${label} console/runtime errors: ${page.errors.join('; ')}`);
    console.log(`  -> PASS ${label}`);
  } finally {
    await page.close();
    if (srv) await srv.close();
  }
}

async function verifyCapacitorReadOnly() {
  console.log('Testing [Bonus] Capacitor Android Read-Only Mode...');
  const srv = await startStaticServer({ rootDir: path.join(WORKSPACE, 'dist/web') });
  const page = await launchChromePage();
  try {
    await page.addInitScript(`
      window.__labAndroidCalls = { pinClicked: false, openSettingsClicked: false, widgetUpdated: 0 };
      window.__LAB_CONFIG__ = { googleClientId: 'test.apps.googleusercontent.com' };
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          LabAndroid: {
            async getBuildInfo() {
              return {
                packageName: 'com.labassistant.app',
                versionName: '0.5.0',
                versionCode: 500,
                oauthSchemes: 'com.labassistant.app,com.googleusercontent.apps.test',
                manufacturer: 'Xiaomi',
                isXiaomi: true
              };
            },
            async consumePendingOAuthUrl() { return { url: '' }; },
            async consumePendingLaunchTab() { return { tab: '' }; },
            async updateTodayWidget() {
              window.__labAndroidCalls.widgetUpdated += 1;
              return { updated: true };
            },
            async requestPinTodayWidget() {
              window.__labAndroidCalls.pinClicked = true;
              return { supported: true, requested: true };
            },
            async openAppSystemSettings() {
              window.__labAndroidCalls.openSettingsClicked = true;
              return { opened: true };
            },
            addListener() {
              return { remove() {} };
            }
          }
        }
      };
    `);
    await page.cdp('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    await page.goto(`http://127.0.0.1:${srv.port}/`);
    await new Promise((r) => setTimeout(r, 150));
    const res = await page.evalJs(`
      document.querySelector('[data-action="switch-tab"][data-tab="molecular"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="set-molecular-subtab"][data-subtab="crispr"]').click();
      await new Promise((r) => setTimeout(r, 100));
      const crisprState = {
        bannerVisible: document.body.innerText.includes('Android 手机只读浏览模式'),
        singleUploadHidden: !document.querySelector('[data-action="crispr-pick-single"]'),
        singleRunHidden: !document.querySelector('[data-action="crispr-run-single"]'),
        batchPickHidden: !document.querySelector('[data-action="crispr-pick-batch"]'),
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth
      };
      document.querySelector('[data-action="open-settings-modal"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="settings-select-section"][data-section="sync"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const driveConnectVisible = Boolean(document.querySelector('[data-action="drive-connect"]'));
      const credFormHiddenWhenBuiltIn = !document.querySelector('form[data-form="save-google-client-id"]');
      const manualFormHiddenByDefault = !document.querySelector('[data-form="android-oauth-manual-callback"]');
      const pinBtn = document.querySelector('[data-action="android-pin-widget"]');
      const openSettingsBtn = document.querySelector('[data-action="android-open-settings"]');
      if (pinBtn) pinBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      const modalSw = document.documentElement.scrollWidth;
      const modalCw = document.documentElement.clientWidth;

      // Verify on-demand Android manual callback fallback appears when a PKCE session is pending
      localStorage.setItem(
        'lab_google_pkce_pending',
        JSON.stringify({
          state: 'st',
          codeVerifier: 'cv',
          redirectUri: 'com.googleusercontent.apps.test:/oauth2redirect',
          clientId: 'test.apps.googleusercontent.com',
          createdAt: Date.now()
        })
      );
      document.querySelector('[data-action="close-modal"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="open-settings-modal"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-action="settings-select-section"][data-section="sync"]')?.click();
      await new Promise((r) => setTimeout(r, 120));
      const manualFormShownWhenPending = Boolean(document.querySelector('[data-form="android-oauth-manual-callback"]'));
      localStorage.removeItem('lab_google_pkce_pending');

      return {
        ...crisprState,
        driveConnectVisible,
        credFormHiddenWhenBuiltIn,
        manualFormHiddenByDefault,
        manualFormShownWhenPending,
        hasPinBtn: Boolean(pinBtn),
        hasOpenSettingsBtn: Boolean(openSettingsBtn),
        pinClicked: window.__labAndroidCalls.pinClicked,
        modalSw,
        modalCw
      };
    `);
    assert.ok(res.bannerVisible, 'Capacitor read-only banner missing');
    assert.ok(res.singleUploadHidden && res.singleRunHidden && res.batchPickHidden, 'Heavy upload controls leaked on Capacitor mobile');
    assert.ok(res.sw <= res.cw, `Capacitor mobile overflow: ${res.sw} > ${res.cw}`);
    assert.ok(res.driveConnectVisible, 'SettingsModal missing drive-connect button');
    assert.ok(res.credFormHiddenWhenBuiltIn, 'SettingsModal should hide credential form when built-in Client ID is active');
    assert.ok(res.manualFormHiddenByDefault, 'SettingsModal should hide manual callback form by default');
    assert.ok(res.manualFormShownWhenPending, 'SettingsModal should show manual callback form when PKCE session is pending');
    assert.ok(res.hasPinBtn && res.hasOpenSettingsBtn, 'SettingsModal missing Xiaomi widget controls');
    assert.ok(res.pinClicked, 'Clicking android-pin-widget did not invoke LabAndroid.requestPinTodayWidget');
    assert.ok(res.modalSw <= res.modalCw, `SettingsModal mobile overflow: ${res.modalSw} > ${res.modalCw}`);
    assert.deepEqual(page.errors, [], `Capacitor mode console errors: ${page.errors.join('; ')}`);
    console.log('  -> PASS [Bonus] Capacitor Android Read-Only + Xiaomi Widget/OAuth Mode');
  } finally {
    await page.close();
    await srv.close();
  }
}

async function verifyGoldenSvgRasterization() {
  const goldenSvgPath = path.join(WORKSPACE, 'tests/fixtures/crispr-golden-report.svg');
  if (!fs.existsSync(goldenSvgPath)) {
    console.log('Skipping golden SVG rasterization check (crispr-golden-report.svg not found)');
    return;
  }
  console.log('Testing [Bonus] Golden 1440x1000 SVG -> 2880x2000 PNG rasterization...');
  const svgStr = fs.readFileSync(goldenSvgPath, 'utf8');
  const page = await launchChromePage();
  try {
    await page.goto('about:blank');
    const b64 = await page.evalJs(`
      const svgStr = ${JSON.stringify(svgStr)};
      const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('SVG load failed'));
        el.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 2880;
      canvas.height = 2000;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, 2880, 2000);
      ctx.drawImage(img, 0, 0, 2880, 2000);
      URL.revokeObjectURL(url);
      return canvas.toDataURL('image/png').split(',')[1];
    `);
    const outPath = path.join(os.tmpdir(), 'crispr-golden-report.png');
    const buf = Buffer.from(b64, 'base64');
    fs.writeFileSync(outPath, buf);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(buf.readUInt32BE(16), 2880);
    assert.equal(buf.readUInt32BE(20), 2000);
    console.log(`  -> PASS Golden 2880x2000 PNG written (${buf.length} bytes)`);
  } finally {
    await page.close();
  }
}

async function main() {
  assert.ok(fs.existsSync(TEST_GEL_PNG), `Missing ${TEST_GEL_PNG}`);

  await runTarget(
    '[1/4] CSP-Sandbox',
    (port) => `http://127.0.0.1:${port}/`,
    () =>
      startStaticServer({
        singleFile: path.join(WORKSPACE, 'dist/lab-assistant-preview.html'),
        headers: {
          'Content-Security-Policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; connect-src 'none';"
        }
      })
  );

  await runTarget(
    '[2/4] Standalone-file',
    `file://${path.join(WORKSPACE, 'dist/lab-assistant-preview.html')}`
  );

  await runTarget(
    '[3/4] dist-web',
    (port) => `http://127.0.0.1:${port}/`,
    () => startStaticServer({ rootDir: path.join(WORKSPACE, 'dist/web') })
  );

  await runTarget(
    '[4/4] Modular-PWA',
    (port) => `http://127.0.0.1:${port}/packages/web/index.html`,
    () =>
      startStaticServer({
        rootDir: WORKSPACE,
        redirectRoot: '/packages/web/index.html',
        port: 4199
      })
  );

  await verifyCapacitorReadOnly();
  await verifyGoldenSvgRasterization();

  console.log('ALL 4 E2E TARGETS + CAPACITOR READ-ONLY + GOLDEN PNG PASSED 100%!');
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
