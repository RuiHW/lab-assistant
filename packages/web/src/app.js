import {
  MOLECULE_PRESETS,
  formatDilutionCsv,
  getCageCheckStatus,
  parseDilutionPasteText,
  parseQpcrTableText,
  toLocalDateString,
  validateGridDimensions
} from '../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  buildGelNoteResultSidecar,
  defaultLabelPoint,
  distance,
  generateEqualLaneRois,
  measureStripDensitometry,
  projectOnLane,
  relabelBands,
  sideAnchorOnLane
} from '../../gelnote-core/src/index.js';
import {
  buildCrispresso2MacInstallScript,
  buildCrispresso2WslInstallScript,
  formatBatchSummaryCsv,
  formatQcSummaryCsv,
  formatReferenceFasta,
  formatTopAllelesCsv,
  renderBatchSummarySvg,
  renderCrisprReportSvg
} from '../../crispr-qc-core/src/index.js';
import { LabStore } from './state/store.js';
import { escapeHtml, formatTimeClock, uid } from './utils/dom.js';
import { iconHtml } from './components/Icons.js';
import { renderModalShell } from './components/Modal.js';
import {
  applyGelGeometryOp,
  clearGelRuntime,
  decodeImageFileToRecord,
  getGelRuntime,
  handleAddBandOnMarker,
  handleDetectMarkerBox,
  handleSplitBand,
  paintGelCanvas,
  setGelRuntimeImage,
  triggerAnnotatedPngExport,
  triggerAutoLayout
} from './components/GelAnnotator.js';
import {
  cancelCrispresso2Task,
  checkCrispresso2WslEnv,
  clearCrisprRuntime,
  extractSvgDimensions,
  getCrisprRuntime,
  inspectCrisprBatchFiles,
  rasterizeSvgToPngBlob,
  runCrispresso2ViaTauri,
  runCrisprBatchAnalysis,
  runCrisprSingleFromFiles,
  triggerBlobDownload
} from './components/CrisprQcWorkbench.js';
import {
  clearWbRuntime,
  getWbStripRawImageData,
  hitTestWbRoi,
  paintWbMontageCanvas,
  paintWbRoiCanvas,
  setWbStripImageEntry,
  triggerWbMontagePngExport,
  triggerWbPlannerPngExport,
  triggerWbPlannerSvgExport,
  triggerWbQuantChartPngExport,
  triggerWbQuantChartSvgExport,
  triggerWbQuantCsvExport
} from './components/WbWorkbench.js';
import {
  getQpcrImportDraft,
  setQpcrImportDraft,
  triggerQpcrChartPngExport,
  triggerQpcrChartSvgExport,
  triggerQpcrCsvExport
} from './components/QpcrWorkbench.js';
import {
  triggerWeightChartPngExport,
  triggerWeightChartSvgExport,
  triggerWeightCsvExport
} from './components/WeightTracker.js';
import {
  buildSearchItems,
  filterSearchItems,
  renderCommandPalette,
  renderCommandResultsHtml
} from './components/CommandPalette.js';
import { refreshDilutionResultsDom } from './components/DilutionCalculator.js';
import { renderSettingsModal } from './components/SettingsModal.js';
import { computeCountdownInfo, renderTodayModal, renderTodayTab } from './tabs/TodayTab.js';
import { renderAnimalsModal, renderAnimalsTab } from './tabs/AnimalsTab.js';
import { renderMolecularModal, renderMolecularTab } from './tabs/MolecularTab.js';
import { renderBiobankModal, renderBiobankTab } from './tabs/BiobankTab.js';
import {
  renderNotebookModal,
  renderNotebookTab,
  triggerElnHtmlExport,
  triggerElnMarkdownExport
} from './tabs/NotebookTab.js';

const TABS = [
  { id: 'today', label: '今天', icon: 'today' },
  { id: 'animals', label: '动物', icon: 'animals' },
  { id: 'molecular', label: '分子', icon: 'molecular' },
  { id: 'biobank', label: '样本库', icon: 'biobank' },
  { id: 'notebook', label: '记录', icon: 'book' }
];

function countDueCages(state) {
  const today = toLocalDateString(new Date());
  let n = 0;
  for (const cohort of state.cohorts) {
    for (const cage of cohort.cages || []) {
      const st = getCageCheckStatus(cage, today);
      if (st.state === 'overdue' || st.state === 'today') n += 1;
    }
  }
  return n;
}

function renderActiveModal(state) {
  if (!state.modal) return '';
  if (state.modal.type === 'settings') return renderSettingsModal(state);
  if (state.modal.type === 'confirm-clear-all') {
    return renderModalShell({
      title: '确认清空全部本地数据',
      subtitle: '此操作将永久删除当前设备上的全部实验数据与凝胶原图（不含已同步云端数据），建议先导出 JSON 备份。',
      size: 'sm',
      bodyHtml: `
        <div class="lab-tip-callout">
          <div class="lab-tip-icon">${iconHtml('alert', 'w-5 h-5')}</div>
          <div>
            <div class="lab-tip-title">高风险不可逆操作</div>
            <div class="lab-tip-body">确认清空动物批次、冻存盒、孔板、胶图、SOP、配方、稀释记录及审计日志吗？</div>
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="button" class="lab-btn lab-btn--danger-soft" data-action="confirm-clear-all-submit">确认全部清空</button>
      `
    });
  }
  if (state.modal.type === 'confirm-delete') {
    return renderModalShell({
      title: '确认删除',
      subtitle: '删除后本地记录无法撤销（若之前已使用 MCP 快照，审计日志仍会保留）',
      size: 'sm',
      bodyHtml: `
        <div class="lab-inset-box">
          <p class="lab-text-sm" style="margin: 0;">确定要删除 <strong>${escapeHtml(state.modal.label || '所选条目')}</strong> 吗？</p>
        </div>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="button" class="lab-btn lab-btn--danger-soft" data-action="confirm-delete-submit">确认删除</button>
      `
    });
  }
  if (state.modal.type === 'gelnote-add-text') {
    const pt = state.modal.point || { x: 0, y: 0 };
    return renderModalShell({
      title: '添加胶图文字标注',
      subtitle: `图片坐标 (${Math.round(pt.x)}, ${Math.round(pt.y)})`,
      size: 'sm',
      bodyHtml: `
        <form class="lab-stack-sm" data-form="gelnote-add-text" data-assay-id="${escapeHtml(state.modal.assayId)}">
          <label class="lab-field">
            <span class="lab-label-sm">标注内容（样本编号 / 产物大小等）</span>
            <input type="text" name="text" class="lab-input" required autofocus placeholder="例如：M-05 WT (420 bp)" />
          </label>
          <div class="lab-btn-row">
            <button type="submit" class="lab-btn lab-btn--primary">确认添加</button>
            <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
          </div>
        </form>
      `
    });
  }
  return (
    renderTodayModal(state) ||
    renderAnimalsModal(state) ||
    renderMolecularModal(state) ||
    renderBiobankModal(state) ||
    renderNotebookModal(state) ||
    ''
  );
}

function renderAppShell(state) {
  const theme = state.theme === 'dark' ? 'dark' : 'light';
  if (!state.ready) {
    return `
      <div class="lab-app" data-theme="${theme}">
        <div class="lab-main" style="text-align: center; padding-top: 80px;">
          <div class="lab-title-md">正在加载个人湿实验工作台…</div>
          <p class="lab-help-text">初始化本地离线存储…</p>
        </div>
      </div>
    `;
  }

  const dueCount = countDueCages(state);
  const ds = state.driveStatus || {};
  const driveDotClass = ds.authorized
    ? ds.syncing
      ? 'is-amber'
      : 'is-sage'
    : ds.configured
      ? 'is-amber'
      : '';
  const driveBadgeText = ds.authorized
    ? ds.syncing
      ? '同步中…'
      : ds.pendingCount > 0
        ? `待推 (${ds.pendingCount})`
        : '已同步'
    : ds.configured
      ? '待授权'
      : '未连接';

  const currentTabMeta = TABS.find((t) => t.id === state.activeTab) || TABS[0];
  const tabHtml =
    state.activeTab === 'today'
      ? renderTodayTab(state)
      : state.activeTab === 'animals'
        ? renderAnimalsTab(state)
        : state.activeTab === 'molecular'
          ? renderMolecularTab(state)
          : state.activeTab === 'notebook'
            ? renderNotebookTab(state)
            : renderBiobankTab(state);

  const storageShortLabel =
    state.backendInfo.backend === 'tauri-fs'
      ? '桌面本地'
      : state.backendInfo.backend === 'capacitor-fs'
        ? 'Android'
        : state.backendInfo.backend === 'indexeddb'
          ? '离线就绪'
          : '临时会话';

  return `
    <div class="lab-app" data-theme="${theme}">
      <div class="lab-shell">
        <aside class="lab-rail" aria-label="主导航">
          <div class="lab-rail-top">
            <span class="lab-brand-mark" title="湿实验科学助手">${iconHtml('flask', 'w-5 h-5')}</span>
          </div>

          <nav class="lab-rail-nav" aria-label="功能切换">
            ${TABS.map(
              (t) => `
                <button
                  type="button"
                  class="lab-rail-btn ${state.activeTab === t.id ? 'is-active' : ''}"
                  data-action="switch-tab"
                  data-tab="${t.id}"
                  title="${t.label}"
                >
                  ${iconHtml(t.icon, 'w-5 h-5')}
                  <span>${t.label}</span>
                  ${t.id === 'animals' && dueCount > 0 ? `<span class="lab-rail-dot">${dueCount}</span>` : ''}
                </button>
              `
            ).join('')}
          </nav>

          <div class="lab-rail-bottom">
            <button
              type="button"
              class="lab-icon-btn"
              data-action="toggle-theme"
              title="${theme === 'dark' ? '切换浅色静谧模式' : '切换深色护眼模式'}"
              aria-label="${theme === 'dark' ? '切换浅色模式' : '切换深色模式'}"
            >
              ${iconHtml(theme === 'dark' ? 'sun' : 'moon', 'w-4 h-4')}
            </button>
            <button
              type="button"
              class="lab-icon-btn"
              data-action="open-settings-modal"
              title="存储、JSON 备份与同步设置"
              aria-label="打开设置"
            >
              ${iconHtml('settings', 'w-4 h-4')}
            </button>
          </div>
        </aside>

        <div class="lab-workspace">
          <header class="lab-header">
            <div class="lab-header-inner">
              <div class="lab-brand">
                <span class="lab-brand-mark lab-brand-mark--mobile">${iconHtml('flask', 'w-5 h-5')}</span>
                <div>
                  <h1 class="lab-brand-title">${escapeHtml(currentTabMeta.label)}</h1>
                  <div class="lab-brand-sub">湿实验科学助手 · 动物 / 冻存 / 孔板 / 跑胶 / 测序</div>
                </div>
              </div>

              <div class="lab-header-actions">
                <button
                  type="button"
                  class="lab-cmd-trigger lab-cmd-trigger--desktop"
                  data-action="open-command-palette"
                  title="全局检索与快捷指令 (⌘K / Ctrl+K)"
                >
                  ${iconHtml('search', 'w-3 h-3')}
                  <span>搜索…</span>
                  <kbd>⌘K</kbd>
                </button>
                <button
                  type="button"
                  class="lab-icon-btn lab-cmd-trigger--mobile"
                  data-action="open-command-palette"
                  title="全局检索"
                  aria-label="全局检索"
                >
                  ${iconHtml('search', 'w-4 h-4')}
                </button>
                <button
                  type="button"
                  class="lab-sync-pill"
                  data-action="open-settings-modal"
                  title="配置 Google Drive Client ID 与多端同步"
                >
                  <span class="lab-sync-dot ${driveDotClass}"></span>
                  <span>Drive ${escapeHtml(driveBadgeText)}</span>
                </button>
                <span class="lab-badge ${state.backendInfo.persistent ? 'lab-badge--sage' : 'lab-badge--neutral'}">
                  ${escapeHtml(storageShortLabel)}
                </span>
                <button
                  type="button"
                  class="lab-icon-btn"
                  data-action="toggle-theme"
                  title="${theme === 'dark' ? '切换浅色静谧模式' : '切换深色护眼模式'}"
                  aria-label="切换主题"
                >
                  ${iconHtml(theme === 'dark' ? 'sun' : 'moon', 'w-4 h-4')}
                </button>
                <button
                  type="button"
                  class="lab-icon-btn"
                  data-action="open-settings-modal"
                  title="存储、JSON 备份与同步设置"
                  aria-label="打开设置"
                >
                  ${iconHtml('settings', 'w-4 h-4')}
                </button>
              </div>
            </div>
          </header>

          <main class="lab-main">
            ${tabHtml}
          </main>
        </div>
      </div>

      <nav class="lab-nav-mobile" aria-label="移动端主导航">
        ${TABS.map(
          (t) => `
            <button
              type="button"
              class="lab-nav-mobile-btn ${state.activeTab === t.id ? 'is-active' : ''}"
              data-action="switch-tab"
              data-tab="${t.id}"
            >
              ${iconHtml(t.icon, 'w-5 h-5')}
              <span>${t.label}${t.id === 'animals' && dueCount > 0 ? ` (${dueCount})` : ''}</span>
            </button>
          `
        ).join('')}
      </nav>

      ${renderCommandPalette(state)}
      ${renderActiveModal(state)}

      <div class="lab-toast-container" aria-live="polite">
        ${state.toasts
          .map(
            (toast) => `
              <div class="lab-toast lab-toast--${escapeHtml(toast.kind || 'success')}">
                <span>${escapeHtml(toast.message)}</span>
                <div class="lab-row-inline">
                  ${
                    toast.action
                      ? `<button type="button" class="lab-toast-action" data-action="toast-action" data-toast-id="${escapeHtml(toast.id)}">${escapeHtml(toast.action.label)}</button>`
                      : ''
                  }
                  <button type="button" class="lab-toast-action" data-action="dismiss-toast" data-toast-id="${escapeHtml(toast.id)}">✕</button>
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function mountLabApp(rootEl) {
  const store = new LabStore();
  let gelDragState = null;
  let gelRafId = null;
  let wbRafId = null;
  let wbRoiDragState = null;
  let wbRoiRafId = null;

  const updateGelSidecar = (gel, reviewedBy = undefined, reviewedAt = undefined) => {
    if (!gel?.gelNote) return;
    const gn = gel.gelNote;
    const markers = gn.markers || [];
    const marker =
      markers.find((m) => m.id === store.state.gelNoteSelectedMarkerId) || markers[0] || null;
    const profile = marker
      ? DEFAULT_MARKER_PROFILES.find((p) => p.id === marker.profileId) || null
      : DEFAULT_MARKER_PROFILES.find((p) => p.id === store.state.gelNoteProfileId) || null;
    const prevBy = reviewedBy !== undefined ? reviewedBy : gn.sidecar?.reviewedBy || null;
    const prevAt = reviewedAt !== undefined ? reviewedAt : gn.sidecar?.reviewedAt || null;
    gn.sidecar = buildGelNoteResultSidecar({
      imageName: gn.imageName || gel.name,
      imageSha256: gn.imageSha256 || '',
      marker,
      profile,
      manualEdits: (marker?.bands || []).filter((b) => b.manual).length,
      processing: gn.processing || DEFAULT_PROCESSING,
      reviewedBy: prevBy,
      reviewedAt: prevAt
    });
  };

  const getCanvasPoint = (canvas, event) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(canvas.width, ((event.clientX - rect.left) * canvas.width) / rect.width)),
      y: Math.max(0, Math.min(canvas.height, ((event.clientY - rect.top) * canvas.height) / rect.height))
    };
  };

  const render = () => {
    // Preserve focus for live-search or number inputs across re-render
    const activeEl = document.activeElement;
    const preserveKey =
      activeEl && activeEl.dataset && activeEl.dataset.action
        ? activeEl.dataset.action
        : null;
    const preserveLaneIdx = activeEl?.dataset?.laneIndex ?? null;
    const selStart = activeEl && 'selectionStart' in activeEl ? activeEl.selectionStart : null;
    const selEnd = activeEl && 'selectionEnd' in activeEl ? activeEl.selectionEnd : null;

    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = store.state.theme === 'dark' ? 'dark' : 'light';
    }

    rootEl.innerHTML = renderAppShell(store.state);

    if (
      store.state.activeTab === 'molecular' &&
      store.state.molecularSubTab === 'gel'
    ) {
      if (store.state.gelCategory === 'wb') {
        if (store.state.wbViewMode === 'montage') {
          paintWbMontageCanvas(rootEl, store.state, store.adapter, () => render());
        } else if (store.state.wbViewMode === 'densitometry') {
          paintWbRoiCanvas(rootEl, store.state, store.adapter, () => render(), wbRoiDragState);
        }
      } else if (store.state.gelViewMode !== 'virtual') {
        paintGelCanvas(rootEl, store.state, store.adapter, () => render(), gelDragState);
      }
    }

    const preserveSample = activeEl?.dataset?.sample ?? null;
    if (preserveKey && ['search-box-slots', 'change-recipe-volume', 'change-plate-overage', 'cmd-search-input', 'reagent-search', 'wb-quant-lane-group', 'qpcr-paste-input', 'qpcr-sample-group'].includes(preserveKey)) {
      const selector =
        preserveKey === 'wb-quant-lane-group' && preserveLaneIdx !== null
          ? `[data-action="${preserveKey}"][data-lane-index="${preserveLaneIdx}"]`
          : preserveKey === 'qpcr-sample-group' && preserveSample !== null
            ? `[data-action="${preserveKey}"][data-sample="${CSS.escape(preserveSample)}"]`
            : `[data-action="${preserveKey}"]`;
      const nextInput = rootEl.querySelector(selector);
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null && typeof nextInput.setSelectionRange === 'function') {
          try {
            nextInput.setSelectionRange(selStart, selEnd);
          } catch (_err) {
            // Ignore number inputs that do not support setSelectionRange
          }
        }
      }
    }
  };

  const scheduleGelPaint = (draftBox = null) => {
    if (gelRafId !== null) cancelAnimationFrame(gelRafId);
    gelRafId = requestAnimationFrame(() => {
      gelRafId = null;
      paintGelCanvas(rootEl, store.state, store.adapter, () => render(), draftBox);
    });
  };

  const scheduleWbPaint = () => {
    if (wbRafId !== null) cancelAnimationFrame(wbRafId);
    wbRafId = requestAnimationFrame(() => {
      wbRafId = null;
      paintWbMontageCanvas(rootEl, store.state, store.adapter, () => render());
    });
  };

  const scheduleWbRoiPaint = (activeDrag = null) => {
    if (wbRoiRafId !== null) cancelAnimationFrame(wbRoiRafId);
    wbRoiRafId = requestAnimationFrame(() => {
      wbRoiRafId = null;
      paintWbRoiCanvas(rootEl, store.state, store.adapter, () => render(), activeDrag);
    });
  };

  store.subscribe(render);

  // Live 1-second timer update without full DOM re-render
  setInterval(() => {
    const clockEl = rootEl.querySelector('[data-countdown-display="true"]');
    if (!clockEl) return;
    const startedAt = clockEl.dataset.startedAt;
    const durationMinutes = Number(clockEl.dataset.durationMinutes || 30);
    const info = computeCountdownInfo({ startedAt, durationMinutes }, Date.now());
    clockEl.textContent = formatTimeClock(info.remainingSec);
    const timerBox = clockEl.closest('.lab-timer-box');
    const barEl = rootEl.querySelector('[data-countdown-bar="true"]');
    if (timerBox) timerBox.classList.toggle('is-overdue', info.overdue);
    if (barEl) {
      barEl.style.width = `${info.progressPct}%`;
      barEl.classList.toggle('is-overdue', info.overdue);
    }
  }, 1000);

  // GelNote & WB ROI Canvas pointer drag
  rootEl.addEventListener('pointerdown', (event) => {
    const roiCanvas = event.target.closest('#wb-roi-canvas');
    if (roiCanvas) {
      if (event.button && event.button !== 0) return;
      const assayId = roiCanvas.dataset.assayId;
      const stripId = roiCanvas.dataset.stripId;
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === stripId);
      if (!wb || !strip) return;
      const pt = getCanvasPoint(roiCanvas, event);
      const hit = hitTestWbRoi(roiCanvas, strip, pt);
      if (!hit) return;
      roiCanvas.setPointerCapture?.(event.pointerId);
      wbRoiDragState = {
        assayId,
        stripId,
        roiId: hit.id,
        pointerId: event.pointerId,
        startPt: pt,
        origXPct: hit.xPct,
        origYPct: hit.yPct
      };
      scheduleWbRoiPaint(wbRoiDragState);
      return;
    }

    const canvas = event.target.closest('#gelnote-canvas');
    if (!canvas) return;
    if (event.button && event.button !== 0) return;
    const tool = canvas.dataset.tool || store.state.gelNoteTool || 'marker';
    if (tool !== 'marker') return;
    const pt = getCanvasPoint(canvas, event);
    canvas.setPointerCapture?.(event.pointerId);
    gelDragState = {
      assayId: canvas.dataset.assayId,
      pointerId: event.pointerId,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y
    };
    scheduleGelPaint(gelDragState);
  });

  rootEl.addEventListener('pointermove', (event) => {
    if (wbRoiDragState) {
      const roiCanvas = rootEl.querySelector('#wb-roi-canvas');
      if (!roiCanvas) {
        wbRoiDragState = null;
        return;
      }
      const pt = getCanvasPoint(roiCanvas, event);
      const wb = store.state.assays.find((a) => a.assayId === wbRoiDragState.assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === wbRoiDragState.stripId);
      const roi = strip?.rois?.find((r) => r.id === wbRoiDragState.roiId);
      if (roi && roiCanvas.width > 0 && roiCanvas.height > 0) {
        const dxPct = (pt.x - wbRoiDragState.startPt.x) / roiCanvas.width;
        const dyPct = (pt.y - wbRoiDragState.startPt.y) / roiCanvas.height;
        roi.xPct = Math.max(0, Math.min(1 - roi.wPct, Math.round((wbRoiDragState.origXPct + dxPct) * 10000) / 10000));
        roi.yPct = Math.max(0, Math.min(1 - roi.hPct, Math.round((wbRoiDragState.origYPct + dyPct) * 10000) / 10000));
      }
      scheduleWbRoiPaint(wbRoiDragState);
      return;
    }

    if (!gelDragState) return;
    const canvas = rootEl.querySelector('#gelnote-canvas');
    if (!canvas) {
      gelDragState = null;
      return;
    }
    const pt = getCanvasPoint(canvas, event);
    gelDragState.x2 = pt.x;
    gelDragState.y2 = pt.y;
    scheduleGelPaint(gelDragState);
  });

  const finishGelDrag = async (event) => {
    if (wbRoiDragState) {
      const drag = { ...wbRoiDragState };
      wbRoiDragState = null;
      try {
        rootEl.querySelector('#wb-roi-canvas')?.releasePointerCapture?.(event.pointerId);
      } catch (_err) {
        // Ignore
      }
      const wb = store.state.assays.find((a) => a.assayId === drag.assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === drag.stripId);
      if (wb && strip) {
        const rawImg = getWbStripRawImageData(strip.mediaId);
        const measurements = rawImg
          ? measureStripDensitometry(rawImg, strip.rois || [], { polarity: strip.polarity || 'dark_on_light' })
          : strip.measurements || [];
        await store.saveWbStripRoisAndMeasurements(drag.assayId, drag.stripId, {
          rois: strip.rois || [],
          measurements
        });
      }
      return;
    }

    if (!gelDragState) return;
    const box = { ...gelDragState };
    gelDragState = null;
    try {
      rootEl.querySelector('#gelnote-canvas')?.releasePointerCapture?.(event.pointerId);
    } catch (_err) {
      // Ignore releasePointerCapture errors
    }
    if (event.type === 'pointercancel') {
      scheduleGelPaint(null);
      return;
    }
    const w = Math.abs(box.x2 - box.x1);
    const h = Math.abs(box.y2 - box.y1);
    if (w < 8 || h < 24) {
      scheduleGelPaint(null);
      store.toast('框选区域过小，请按住左键拖拽覆盖完整 Marker 泳道', 'info');
      return;
    }
    const entry = getGelRuntime(box.assayId);
    if (!entry) return;
    let newMarkerId = null;
    let detectedRes = null;
    await store.saveGelAssay(box.assayId, (gel) => {
      detectedRes = handleDetectMarkerBox(gel, box, store.state.gelNoteProfileId, entry);
      newMarkerId = detectedRes?.id || null;
      updateGelSidecar(gel, null, null);
    });
    if (newMarkerId) {
      store.setState({
        gelNoteSelectedMarkerId: newMarkerId,
        gelNoteSelectedTarget: { kind: 'marker', id: newMarkerId }
      });
      if (detectedRes?.warning) {
        store.toast(`检测到 ${detectedRes.bands.length} 条带（与预设型号数量不一致，请补点或删点）`, 'info');
      } else {
        store.toast(`已检测并匹配 ${detectedRes.bands.length} 条 Marker 条带`, 'success');
      }
    }
  };

  rootEl.addEventListener('pointerup', finishGelDrag);
  rootEl.addEventListener('pointercancel', finishGelDrag);

  // Click delegation
  rootEl.addEventListener('click', async (event) => {
    // Handle grid cells first
    const cellBtn = event.target.closest('[data-grid-id][data-coord]');
    if (cellBtn) {
      const gridId = cellBtn.dataset.gridId;
      const coord = cellBtn.dataset.coord;
      if (gridId === 'bench-plate-grid') {
        await store.toggleWellChecked(store.state.selectedPlateId, coord);
        return;
      }
      if (gridId === 'plate-grid') {
        const plate = store.state.assays.find((a) => a.assayId === store.state.selectedPlateId);
        if (!plate) return;
        if (store.state.platePaintGroupId) {
          const grp = plate.groups.find((g) => g.groupId === store.state.platePaintGroupId);
          const existing = plate.wells[coord];
          await store.paintOrUpdateWell(plate.assayId, coord, {
            groupId: store.state.platePaintGroupId,
            label: existing?.label || `${grp?.name || 'Group'}-${coord}`
          });
          store.setState({ selectedWellCoord: coord });
        } else {
          store.setState({ selectedWellCoord: coord });
        }
        return;
      }
      if (gridId === 'biobank-grid') {
        if (store.state.boxMultiSelectMode) {
          const cur = store.state.boxSelectedCoords || [];
          const next = cur.includes(coord) ? cur.filter((c) => c !== coord) : [...cur, coord];
          store.setState({ boxSelectedCoords: next });
        } else {
          store.setState({ selectedSlotCoord: coord, highlightedSlotCoords: [] });
        }
        return;
      }
    }

    // Handle GelNote Canvas single-click tools (add-band / text / select)
    const gelCanvas = event.target.closest('#gelnote-canvas');
    if (gelCanvas) {
      const tool = gelCanvas.dataset.tool || store.state.gelNoteTool || 'marker';
      if (tool === 'marker') return;
      const assayId = gelCanvas.dataset.assayId;
      const pt = getCanvasPoint(gelCanvas, event);
      const gel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
      if (!gel || !gel.gelNote) return;

      if (tool === 'text') {
        store.setState({
          modal: { type: 'gelnote-add-text', assayId, point: pt }
        });
        return;
      }

      if (tool === 'add-band') {
        const entry = getGelRuntime(assayId);
        const markers = gel.gelNote.markers || [];
        const targetMarker =
          markers.find((m) => m.id === store.state.gelNoteSelectedMarkerId) || markers[0];
        if (!entry || !targetMarker) {
          store.toast('请先切换至「框选 Marker 泳道」拖拽创建一个 Marker 区域', 'info');
          return;
        }
        await store.saveGelAssay(assayId, (g) => {
          handleAddBandOnMarker(g, targetMarker.id, pt, entry);
          updateGelSidecar(g, null, null);
        });
        store.toast('已补充条带并重新校验 Marker 数量', 'info');
        return;
      }

      if (tool === 'select') {
        const markers = gel.gelNote.markers || [];
        for (const m of markers) {
          for (const b of m.bands || []) {
            if (distance(pt, b.point) <= 16 || (b.labelPoint && distance(pt, b.labelPoint) <= 24)) {
              store.setState({
                gelNoteSelectedMarkerId: m.id,
                gelNoteSelectedTarget: { kind: 'band', markerId: m.id, bandId: b.id }
              });
              return;
            }
          }
        }
        for (const ann of gel.gelNote.annotations || []) {
          if (ann.start && distance(pt, ann.start) <= 28) {
            store.setState({ gelNoteSelectedTarget: { kind: 'annotation', id: ann.id } });
            return;
          }
        }
        for (const m of markers) {
          if (Array.isArray(m.corners) && m.corners.length === 4) {
            const xs = m.corners.map((c) => c.x);
            const ys = m.corners.map((c) => c.y);
            if (
              pt.x >= Math.min(...xs) - 6 &&
              pt.x <= Math.max(...xs) + 6 &&
              pt.y >= Math.min(...ys) - 6 &&
              pt.y <= Math.max(...ys) + 6
            ) {
              store.setState({
                gelNoteSelectedMarkerId: m.id,
                gelNoteSelectedTarget: { kind: 'marker', id: m.id }
              });
              return;
            }
          }
        }
        return;
      }
    }

    // Backdrop close modal (only when clicking directly on backdrop)
    if (event.target.classList.contains('lab-modal-backdrop')) {
      store.setState({ modal: null });
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    switch (action) {
      case 'switch-tab':
        store.setActiveTab(actionEl.dataset.tab);
        break;
      case 'toggle-theme':
        store.toggleTheme();
        break;
      case 'open-command-palette':
        store.openCommandPalette();
        break;
      case 'close-command-palette':
        store.closeCommandPalette();
        break;
      case 'cmd-backdrop-close':
        if (event.target.classList.contains('lab-cmd-backdrop')) {
          store.closeCommandPalette();
        }
        break;
      case 'cmd-set-category':
        store.setState({ commandCategory: actionEl.dataset.category || 'all', commandActiveIndex: 0 });
        break;
      case 'cmd-exec-item': {
        const items = filterSearchItems(
          buildSearchItems(store.state),
          store.state.commandQuery || '',
          store.state.commandCategory || 'all'
        );
        const idx = Number(actionEl.dataset.cmdIndex || 0);
        const hit = items.find((i) => i.id === actionEl.dataset.cmdId) || items[idx];
        store.executeCommandItem(hit);
        break;
      }
      case 'set-biobank-view':
        store.setState({ biobankViewMode: actionEl.dataset.mode === 'grid' ? 'grid' : 'spatial' });
        break;
      case 'set-biobank-zone-filter':
        store.setState({ biobankZoneFilter: actionEl.dataset.zone || 'all' });
        break;
      case 'open-spatial-box':
        store.setState({
          biobankViewMode: 'grid',
          selectedBoxId: actionEl.dataset.boxId,
          selectedSlotCoord: 'A1',
          highlightedSlotCoords: []
        });
        break;
      case 'open-new-reagent-modal':
        store.setState({ modal: { type: 'new-reagent' } });
        break;
      case 'open-edit-reagent-modal':
        store.setState({ modal: { type: 'edit-reagent', reagentId: actionEl.dataset.reagentId } });
        break;
      case 'reagent-set-cat':
        store.setState({ reagentCategoryFilter: actionEl.dataset.category || 'all' });
        break;
      case 'reagent-set-stock':
        store.setState({ reagentStockFilter: actionEl.dataset.stock || 'all' });
        break;
      case 'reagent-cycle-stock':
        await store.cycleReagentStockStatus(actionEl.dataset.reagentId);
        break;
      case 'go-sop-tab':
        store.setState({ activeTab: 'biobank', biobankSubTab: 'sop_audit' });
        break;
      case 'close-modal':
        store.setState({ modal: null });
        break;
      case 'open-settings-modal':
        store.setState({ modal: { type: 'settings' } });
        break;
      case 'dismiss-toast':
        store.dismissToast(actionEl.dataset.toastId);
        break;
      case 'toast-action': {
        const toast = store.state.toasts.find((t) => t.id === actionEl.dataset.toastId);
        if (toast?.action?.onClick) {
          toast.action.onClick();
        }
        store.dismissToast(actionEl.dataset.toastId);
        break;
      }

      // Cross-module jumps
      case 'jump-cryo':
        store.setState({ modal: null });
        store.jumpToCryoSlot(actionEl.dataset.boxId, actionEl.dataset.coord);
        break;
      case 'jump-cage':
        store.jumpToCage(actionEl.dataset.cohortId, actionEl.dataset.cageId);
        break;
      case 'jump-assay':
        store.setState({ modal: null });
        store.jumpToAssay(actionEl.dataset.assayId, actionEl.dataset.subtab || 'plate');
        break;

      // Tab 1: Today
      case 'select-today-date':
        store.setState({ todaySelectedDate: actionEl.dataset.date || null });
        break;
      case 'open-new-schedule-modal':
        store.setState({
          modal: { type: 'new-schedule', scheduleId: actionEl.dataset.scheduleId || '' }
        });
        break;
      case 'open-edit-step-modal':
        store.setState({
          modal: {
            type: 'edit-step',
            scheduleId: actionEl.dataset.scheduleId,
            stepId: actionEl.dataset.stepId
          }
        });
        break;
      case 'restart-step-timer':
        await store.restartStepTimer(actionEl.dataset.scheduleId, actionEl.dataset.stepId);
        break;
      case 'start-step':
        await store.startScheduleStep(actionEl.dataset.scheduleId, actionEl.dataset.stepId);
        break;
      case 'complete-step':
        await store.completeScheduleStep(actionEl.dataset.scheduleId, actionEl.dataset.stepId);
        break;
      case 'toggle-step-done':
        await store.toggleScheduleStep(actionEl.dataset.scheduleId, actionEl.dataset.stepId);
        break;
      case 'quick-check-cage':
        await store.completeCageCheck(actionEl.dataset.cohortId, actionEl.dataset.cageId, '今日工作台快捷确认');
        break;

      // Tab 2: Animals
      case 'set-animal-filter':
        store.setState({ animalFilter: actionEl.dataset.filter });
        break;
      case 'open-complete-check-modal':
        store.setState({
          modal: { type: 'complete-check', cohortId: actionEl.dataset.cohortId, cageId: actionEl.dataset.cageId }
        });
        break;
      case 'open-edit-cage-check-modal':
        store.setState({
          modal: { type: 'edit-cage-check', cohortId: actionEl.dataset.cohortId, cageId: actionEl.dataset.cageId }
        });
        break;
      case 'open-cage-history-modal':
        store.setState({
          modal: { type: 'cage-history', cohortId: actionEl.dataset.cohortId, cageId: actionEl.dataset.cageId }
        });
        break;
      case 'open-new-cohort-modal':
        store.setState({ modal: { type: 'new-cohort' } });
        break;
      case 'open-edit-cohort-modal':
        store.setState({ modal: { type: 'edit-cohort', cohortId: actionEl.dataset.cohortId } });
        break;
      case 'open-add-cage-modal':
        store.setState({ modal: { type: 'add-cage', cohortId: actionEl.dataset.cohortId } });
        break;
      case 'open-edit-cage-modal':
        store.setState({
          modal: { type: 'edit-cage', cohortId: actionEl.dataset.cohortId, cageId: actionEl.dataset.cageId }
        });
        break;
      case 'open-add-animal-modal':
        store.setState({
          modal: { type: 'add-animal', cohortId: actionEl.dataset.cohortId, cageId: actionEl.dataset.cageId }
        });
        break;
      case 'open-animal-detail':
        store.setState({
          modal: { type: 'animal-detail', cohortId: actionEl.dataset.cohortId, animalId: actionEl.dataset.animalId }
        });
        break;
      case 'open-harvest-modal': {
        const firstCohort = store.state.cohorts[0];
        const firstBox = store.state.biobank[0];
        if (!firstCohort || !firstBox) {
          store.toast(
            !firstCohort ? '请先在动物页新建至少 1 个动物批次' : '请先在样本库新建至少 1 个冻存盒',
            'info'
          );
          break;
        }
        const defaultAlive = (firstCohort?.animals || [])
          .filter((a) => a.status === 'alive')
          .slice(0, 2)
          .map((a) => a.animalId);
        store.setState({
          modal: {
            type: 'endpoint-harvest',
            cohortId: firstCohort.cohortId,
            boxId: firstBox.boxId,
            animalIds: defaultAlive,
            tissues: ['血清', '肝脏'],
            markHarvested: true
          }
        });
        break;
      }
      case 'harvest-toggle-animal': {
        const m = store.state.modal;
        if (!m || m.type !== 'endpoint-harvest') break;
        const id = actionEl.dataset.animalId;
        const next = m.animalIds.includes(id) ? m.animalIds.filter((x) => x !== id) : [...m.animalIds, id];
        store.setState({ modal: { ...m, animalIds: next } });
        break;
      }
      case 'harvest-select-cage': {
        const m = store.state.modal;
        if (!m || m.type !== 'endpoint-harvest') break;
        const cohort = store.state.cohorts.find((c) => c.cohortId === m.cohortId);
        const cageIds = (cohort?.animals || [])
          .filter((a) => a.cageId === actionEl.dataset.cageId)
          .map((a) => a.animalId);
        const merged = Array.from(new Set([...m.animalIds, ...cageIds]));
        store.setState({ modal: { ...m, animalIds: merged } });
        break;
      }
      case 'harvest-toggle-tissue': {
        const m = store.state.modal;
        if (!m || m.type !== 'endpoint-harvest') break;
        const t = actionEl.dataset.tissue;
        const next = m.tissues.includes(t) ? m.tissues.filter((x) => x !== t) : [...m.tissues, t];
        store.setState({ modal: { ...m, tissues: next } });
        break;
      }
      case 'harvest-submit': {
        const m = store.state.modal;
        if (!m || m.type !== 'endpoint-harvest') break;
        const ok = await store.executeEndpointHarvest(m);
        if (ok) store.setState({ modal: null });
        break;
      }

      // Tab 3: Molecular
      case 'set-molecular-subtab':
        store.setState({ molecularSubTab: actionEl.dataset.subtab });
        break;
      case 'open-new-plate-modal':
        store.setState({ modal: { type: 'new-plate', rows: 8, cols: 12 } });
        break;
      case 'open-edit-plate-groups-modal':
        store.setState({ modal: { type: 'edit-plate-groups', assayId: actionEl.dataset.assayId } });
        break;
      case 'open-edit-plate-mix-modal':
        store.setState({ modal: { type: 'edit-plate-mix', assayId: actionEl.dataset.assayId } });
        break;
      case 'plate-preset-dims': {
        const rows = Number(actionEl.dataset.rows);
        const cols = Number(actionEl.dataset.cols);
        store.setState({ modal: { ...store.state.modal, rows, cols } });
        break;
      }
      case 'set-plate-paint-group':
        store.setState({ platePaintGroupId: actionEl.dataset.groupId || null });
        break;
      case 'toggle-well-checked':
        await store.toggleWellChecked(actionEl.dataset.assayId, actionEl.dataset.coord);
        break;
      case 'clear-plate-well':
        await store.clearWell(actionEl.dataset.assayId, actionEl.dataset.coord);
        break;
      case 'enter-bench-mode':
        store.setState({ plateBenchMode: true, benchGroupFilter: 'all' });
        break;
      case 'exit-bench-mode':
        store.setState({ plateBenchMode: false });
        break;
      case 'set-bench-filter':
        store.setState({ benchGroupFilter: actionEl.dataset.groupId });
        break;
      case 'open-new-gel-modal':
        store.setState({ modal: { type: 'new-gel' } });
        break;
      case 'add-gel-lane':
        await store.addGelLane(actionEl.dataset.assayId);
        break;
      case 'clear-gel-image':
        await store.updateGelImage(actionEl.dataset.assayId, '');
        break;
      case 'write-back-all-genotypes':
        await store.writeBackGelGenotypes(actionEl.dataset.assayId);
        break;
      case 'write-back-single-lane':
        await store.writeBackGelGenotypes(actionEl.dataset.assayId, [Number(actionEl.dataset.laneNumber)]);
        break;
      case 'set-gel-category':
        store.setGelCategory(actionEl.dataset.category);
        break;
      case 'wb-set-view':
        store.setWbViewMode(actionEl.dataset.mode);
        break;
      case 'open-new-wb-modal':
        store.setState({ modal: { type: 'new-wb' } });
        break;
      case 'wb-auto-cutlines':
        await store.autoSuggestWbCutLines(actionEl.dataset.assayId);
        break;
      case 'wb-export-planner-svg': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (wb) {
          triggerWbPlannerSvgExport(wb, store.state.theme === 'dark');
          store.toast('已导出 WB 规划矢量 SVG', 'success');
        }
        break;
      }
      case 'wb-export-planner-png': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (!wb) break;
        try {
          await triggerWbPlannerPngExport(wb, store.state.theme === 'dark');
          store.toast('已导出 WB 规划 2× 高清 PNG (2240×1360)', 'success');
        } catch (err) {
          store.toast(`WB 规划导出失败：${(err?.message || String(err))}`, 'error');
        }
        break;
      }
      case 'wb-delete-target':
        await store.deleteWbTarget(actionEl.dataset.assayId, actionEl.dataset.targetId);
        break;
      case 'wb-delete-cutline':
        await store.deleteWbCutLine(actionEl.dataset.assayId, Number(actionEl.dataset.kda));
        break;
      case 'wb-add-strip':
        await store.addWbStrip(actionEl.dataset.assayId);
        break;
      case 'wb-move-strip':
        await store.moveWbStrip(actionEl.dataset.assayId, actionEl.dataset.stripId, Number(actionEl.dataset.dir));
        break;
      case 'wb-delete-strip':
        await store.deleteWbStrip(actionEl.dataset.assayId, actionEl.dataset.stripId);
        break;
      case 'wb-export-montage-png': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (!wb) break;
        try {
          await triggerWbMontagePngExport(wb);
          store.toast('已导出 600 DPI WB 多条带拼图 PNG', 'success');
        } catch (err) {
          store.toast(`WB 拼图导出失败：${(err?.message || String(err))}`, 'error');
        }
        break;
      }
      case 'wb-clear-strip-marker':
        await store.clearWbStripMarkerImage(actionEl.dataset.assayId, actionEl.dataset.stripId);
        break;
      case 'wb-strip-overlay-mode':
        await store.updateWbStrip(actionEl.dataset.assayId, actionEl.dataset.stripId, 'overlayMode', actionEl.dataset.mode || 'merged');
        break;
      case 'wb-select-quant-strip':
        store.setState({ wbSelectedQuantStripId: actionEl.dataset.stripId || null });
        break;
      case 'wb-select-quant-chart':
        store.setState({ wbQuantChartTargetId: actionEl.dataset.stripId || null });
        break;
      case 'wb-strip-polarity': {
        const { assayId, stripId, polarity } = actionEl.dataset;
        await store.updateWbStrip(assayId, stripId, 'polarity', polarity || 'dark_on_light');
        const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
        const strip = wb?.strips?.find((s) => s.id === stripId);
        const rawImg = strip ? getWbStripRawImageData(strip.mediaId) : null;
        if (strip && rawImg && (strip.rois || []).length > 0) {
          const measurements = measureStripDensitometry(rawImg, strip.rois, { polarity: polarity || 'dark_on_light' });
          await store.saveWbStripRoisAndMeasurements(assayId, stripId, { rois: strip.rois, measurements });
        }
        break;
      }
      case 'wb-init-rois': {
        const { assayId, stripId } = actionEl.dataset;
        const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
        const strip = wb?.strips?.find((s) => s.id === stripId);
        if (!wb || !strip) break;
        const laneLabels =
          Array.isArray(wb.laneHeaderLabels) && wb.laneHeaderLabels.length > 0
            ? wb.laneHeaderLabels
            : (wb.lanes || []).filter((l) => !l.isMarker).map((l) => l.label);
        const rois = generateEqualLaneRois(laneLabels, { yPct: 0.24, hPct: 0.52 });
        const rawImg = getWbStripRawImageData(strip.mediaId);
        const measurements = rawImg
          ? measureStripDensitometry(rawImg, rois, { polarity: strip.polarity || 'dark_on_light' })
          : [];
        await store.saveWbStripRoisAndMeasurements(assayId, stripId, { rois, measurements });
        store.toast(
          rawImg
            ? `已等分 ${rois.length} 个泳道 ROI 并完成原始灰度计算`
            : `已生成 ${rois.length} 个泳道 ROI（上传 ECL 原图后将自动计算）`,
          'success'
        );
        break;
      }
      case 'wb-remeasure-strip': {
        const { assayId, stripId } = actionEl.dataset;
        const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
        const strip = wb?.strips?.find((s) => s.id === stripId);
        if (!wb || !strip) break;
        const rawImg = getWbStripRawImageData(strip.mediaId);
        if (!rawImg) {
          store.toast('请先在「多条带拼图」中上传此条带的原始 ECL 曝光图', 'info');
          break;
        }
        if (!(strip.rois || []).length) {
          store.toast('请先点击「一键等分泳道 ROI」生成测量框', 'info');
          break;
        }
        const measurements = measureStripDensitometry(rawImg, strip.rois, { polarity: strip.polarity || 'dark_on_light' });
        await store.saveWbStripRoisAndMeasurements(assayId, stripId, { rois: strip.rois, measurements });
        store.toast(`已重新计算 ${measurements.length} 个泳道净积分灰度`, 'success');
        break;
      }
      case 'wb-export-quant-svg': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (wb) {
          triggerWbQuantChartSvgExport(wb, actionEl.dataset.targetId || null, store.state.theme === 'dark');
          store.toast('已导出 WB 定量柱状图 SVG', 'success');
        }
        break;
      }
      case 'wb-export-quant-png': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (!wb) break;
        try {
          await triggerWbQuantChartPngExport(wb, actionEl.dataset.targetId || null, store.state.theme === 'dark');
          store.toast('已导出 2× WB 定量柱状图 PNG', 'success');
        } catch (err) {
          store.toast(`导出失败：${(err?.message || String(err))}`, 'error');
        }
        break;
      }
      case 'wb-export-quant-csv': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (wb) {
          triggerWbQuantCsvExport(wb);
          store.toast('已导出 Prism / Excel 用定量 CSV', 'success');
        }
        break;
      }
      case 'crispr-set-mode':
        store.setState({
          crisprDraft: { ...store.state.crisprDraft, mode: actionEl.dataset.mode || 'single' }
        });
        break;
      case 'crispr-set-engine':
        store.setState({
          crisprDraft: { ...store.state.crisprDraft, engine: actionEl.dataset.engine || 'local-js' }
        });
        break;
      case 'crispr-check-env': {
        const draft = store.state.crisprDraft;
        const status = await checkCrispresso2WslEnv({
          distro: draft.crispressoDistro,
          envName: draft.crispressoEnvName
        });
        store.setState({
          crisprDraft: { ...store.state.crisprDraft, crispressoEnvStatus: status }
        });
        store.toast(status.available ? `检测通过：${status.version}` : status.message, status.available ? 'success' : 'info');
        break;
      }
      case 'crispr-copy-install-script': {
        const osKind = actionEl.dataset.os || 'win';
        const envName = store.state.crisprDraft?.crispressoEnvName || 'crispresso2';
        const script =
          osKind === 'mac'
            ? buildCrispresso2MacInstallScript({ envName })
            : buildCrispresso2WslInstallScript({ envName });
        try {
          await navigator.clipboard.writeText(script);
          store.toast(
            osKind === 'mac' ? '已复制 macOS 一键安装脚本' : '已复制 Windows WSL2 一键安装脚本',
            'success'
          );
        } catch (_err) {
          store.toast('剪贴板受限，请展开下方安装脚本手动复制', 'info');
        }
        break;
      }
      case 'crispr-cancel-run': {
        await cancelCrispresso2Task();
        store.setState({
          crisprDraft: { ...store.state.crisprDraft, running: false, progressText: '已发送取消指令' }
        });
        store.toast('已取消 CRISPResso2 批量任务', 'info');
        break;
      }
      case 'crispr-set-zoom':
        store.setState({ crisprZoomMode: actionEl.dataset.mode || 'fit' });
        break;
      case 'crispr-select-assay-btn':
        store.setState({ selectedCrisprId: actionEl.dataset.assayId });
        break;
      case 'crispr-toggle-coding-exon': {
        const cur = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'crispr_qc');
        if (cur) {
          await store.updateCrisprAssay(cur.assayId, { isCodingExon: !(cur.isCodingExon !== false) });
        }
        break;
      }
      case 'crispr-write-back-genotype':
        await store.writeBackCrisprGenotype(actionEl.dataset.assayId);
        break;
      case 'crispr-run-single': {
        const draft = store.state.crisprDraft;
        const isCrispresso2 = draft.engine === 'crispresso2';
        store.setState({
          crisprDraft: {
            ...draft,
            running: true,
            progressText: isCrispresso2 ? '正在调用本地 WSL2 CRISPResso2…' : '正在本地解析单样本 BAM/FASTQ…'
          }
        });
        try {
          if (isCrispresso2) {
            const batchOut = await runCrispresso2ViaTauri({
              mode: 'single',
              sampleName: draft.sampleName,
              sgrna: draft.sgrna,
              refSeq: draft.refSeq,
              expectedHdrSeq: draft.expectedHdrSeq,
              isCodingExon: draft.isCodingExon,
              distro: draft.crispressoDistro,
              envName: draft.crispressoEnvName,
              minBpQualityOrN: draft.crispressoMinQ,
              edgeMaskBp: draft.crispressoEdgeMaskBp,
              nProcesses: draft.crispressoNProcesses,
              onProgress: (msg) => {
                store.state.crisprDraft.progressText = msg;
                const statusEl = rootEl.querySelector('.lab-btn[data-action="crispr-run-single"]')?.closest('.lab-row-between')?.querySelector('.lab-text-xs');
                if (statusEl) statusEl.textContent = msg;
              }
            });
            if (batchOut[0]?.result) {
              await store.saveCrisprAssay(batchOut[0].result);
            }
          } else {
            const result = await runCrisprSingleFromFiles({
              sampleName: draft.sampleName,
              sgrna: draft.sgrna,
              refSeq: draft.refSeq,
              minReadQ: draft.minReadQ,
              minWinQ: draft.minWinQ,
              maxLen: draft.maxLen,
              isCodingExon: draft.isCodingExon
            });
            await store.saveCrisprAssay(result);
          }
          store.setState({
            crisprDraft: { ...store.state.crisprDraft, running: false, progressText: '' }
          });
        } catch (err) {
          store.setState({
            crisprDraft: { ...store.state.crisprDraft, running: false, progressText: '' }
          });
          store.toast(`测序解析失败：${(err?.message || String(err))}`, 'error');
        }
        break;
      }
      case 'crispr-run-batch': {
        const draft = store.state.crisprDraft;
        const isCrispresso2 = draft.engine === 'crispresso2';
        store.setState({
          crisprDraft: {
            ...draft,
            running: true,
            progressText: isCrispresso2 ? '正在通过本地 WSL2 启动 CRISPResso2 批量复核…' : '正在批量解析平铺目录测序文件…'
          }
        });
        try {
          const onProgress = (msg) => {
            store.state.crisprDraft.progressText = msg;
            const statusEl = rootEl.querySelector('.lab-btn[data-action="crispr-run-batch"]')?.closest('.lab-row-between')?.querySelector('.lab-text-xs');
            if (statusEl) statusEl.textContent = msg;
          };
          const batchResults = isCrispresso2
            ? await runCrispresso2ViaTauri({
                mode: 'batch',
                batchName: draft.batchName,
                sgrna: draft.sgrna,
                refSeq: draft.refSeq,
                expectedHdrSeq: draft.expectedHdrSeq,
                isCodingExon: draft.isCodingExon,
                distro: draft.crispressoDistro,
                envName: draft.crispressoEnvName,
                minBpQualityOrN: draft.crispressoMinQ,
                edgeMaskBp: draft.crispressoEdgeMaskBp,
                nProcesses: draft.crispressoNProcesses,
                negCtrlStem: draft.negCtrlStem,
                onProgress
              })
            : await runCrisprBatchAnalysis({
                sgrna: draft.sgrna,
                refSeq: draft.refSeq,
                batchName: draft.batchName,
                minReadQ: draft.minReadQ,
                minWinQ: draft.minWinQ,
                maxLen: draft.maxLen,
                isCodingExon: draft.isCodingExon,
                negCtrlStem: draft.negCtrlStem,
                onProgress
              });
          await store.saveCrisprBatchAssays(batchResults);
          store.setState({
            crisprDraft: { ...store.state.crisprDraft, running: false, progressText: '' }
          });
        } catch (err) {
          store.setState({
            crisprDraft: { ...store.state.crisprDraft, running: false, progressText: '' }
          });
          store.toast(`批量解析失败：${(err?.message || String(err))}`, 'error');
        }
        break;
      }
      case 'crispr-export-svg':
      case 'crispr-export-png':
      case 'crispr-export-qc-csv':
      case 'crispr-export-alleles-csv':
      case 'crispr-export-fasta': {
        const cur = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'crispr_qc');
        if (!cur) break;
        const negCtrl = cur.negCtrlAssayId
          ? store.state.assays.find((a) => a.assayId === cur.negCtrlAssayId && a.type === 'crispr_qc') || null
          : null;
        const safeName = (cur.sampleName || 'Sample').replace(/[^\w.\-]+/g, '_');
        if (action === 'crispr-export-fasta') {
          triggerBlobDownload('Reference.fasta', formatReferenceFasta(cur.refSeq), 'text/plain;charset=utf-8');
          store.toast('已导出 Reference.fasta (>Reference)', 'success');
        } else if (action === 'crispr-export-qc-csv') {
          triggerBlobDownload(`${safeName}_qc_summary.csv`, formatQcSummaryCsv(cur, { negCtrlAssay: negCtrl }), 'text/csv;charset=utf-8');
          store.toast(`已导出 ${safeName}_qc_summary.csv`, 'success');
        } else if (action === 'crispr-export-alleles-csv') {
          triggerBlobDownload(`${safeName}_top_alleles.csv`, formatTopAllelesCsv(cur), 'text/csv;charset=utf-8');
          store.toast(`已导出 ${safeName}_top_alleles.csv`, 'success');
        } else if (action === 'crispr-export-svg') {
          const svg = renderCrisprReportSvg(cur, { isCodingExon: cur.isCodingExon !== false, negCtrlAssay: negCtrl });
          triggerBlobDownload(`${safeName}_crispr_report.svg`, svg, 'image/svg+xml;charset=utf-8');
          store.toast(`已导出 ${safeName}_crispr_report.svg`, 'success');
        } else {
          try {
            const svg = renderCrisprReportSvg(cur, { isCodingExon: cur.isCodingExon !== false, negCtrlAssay: negCtrl });
            const pngBlob = await rasterizeSvgToPngBlob(svg, 2880, 2000, '#F8FAFC');
            triggerBlobDownload(`${safeName}_crispr_report_2x.png`, pngBlob, 'image/png');
            store.toast(`已导出高清 2× PNG (${safeName}, 2880×2000)`, 'success');
          } catch (err) {
            store.toast(`PNG 导出失败：${(err?.message || String(err))}`, 'error');
          }
        }
        break;
      }
      case 'crispr-export-batch-csv':
      case 'crispr-export-batch-svg':
      case 'crispr-export-batch-png': {
        const allCrispr = store.state.assays.filter((a) => a.type === 'crispr_qc');
        const bid = store.state.selectedCrisprBatchId;
        const list = bid && bid !== 'all' ? allCrispr.filter((a) => a.batchId === bid) : allCrispr;
        if (list.length === 0) break;
        const isCoding = list[0]?.isCodingExon !== false;
        const negCtrlId = list.find((a) => a.negCtrlAssayId && list.some((x) => x.assayId === a.negCtrlAssayId))?.negCtrlAssayId || null;
        const baseTitle = (list[0]?.batchName || 'crispr_batch').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
        if (action === 'crispr-export-batch-csv') {
          const csv = formatBatchSummaryCsv(list, { negCtrlAssayId: negCtrlId, isCodingExon: isCoding });
          triggerBlobDownload(`${baseTitle}_summary.csv`, csv, 'text/csv;charset=utf-8');
          store.toast('已导出批量汇总 CSV', 'success');
        } else {
          const svg = renderBatchSummarySvg(list, {
            negCtrlAssayId: negCtrlId,
            isCodingExon: isCoding,
            title: list[0]?.batchName || 'CRISPR Nanopore Batch Comparison'
          });
          if (action === 'crispr-export-batch-svg') {
            triggerBlobDownload(`${baseTitle}_comparison.svg`, svg, 'image/svg+xml;charset=utf-8');
            store.toast('已导出批量对比 SVG', 'success');
          } else {
            try {
              const { width, height } = extractSvgDimensions(svg, 1200, 320);
              const pngBlob = await rasterizeSvgToPngBlob(svg, width * 2, height * 2, '#FFFFFF');
              triggerBlobDownload(`${baseTitle}_comparison_2x.png`, pngBlob, 'image/png');
              store.toast('已导出批量对比 2× PNG', 'success');
            } catch (err) {
              store.toast(`对比 PNG 导出失败：${(err?.message || String(err))}`, 'error');
            }
          }
        }
        break;
      }

      // Tab 4: Biobank & Tools
      case 'set-animals-subtab':
        store.setState({ animalsSubTab: actionEl.dataset.subtab || 'cohorts' });
        break;
      case 'set-plate-view-mode':
        store.setPlateViewMode(actionEl.dataset.mode);
        break;
      case 'qpcr-clear-draft':
        setQpcrImportDraft(actionEl.dataset.assayId, { rawText: '', fileName: '', columnMap: null });
        render();
        break;
      case 'qpcr-commit-import': {
        const assayId = actionEl.dataset.assayId;
        const draft = getQpcrImportDraft(assayId);
        const parsed = parseQpcrTableText(draft.rawText, { columnMap: draft.columnMap });
        await store.importPlateQpcrRows(assayId, parsed.rows, { overwrite: draft.overwrite });
        break;
      }
      case 'qpcr-select-gene':
        store.setState({ qpcrSelectedGene: actionEl.dataset.gene || null });
        break;
      case 'qpcr-export-svg': {
        const plate = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'plate_96');
        if (plate) triggerQpcrChartSvgExport(plate, actionEl.dataset.gene, store.state.theme === 'dark');
        break;
      }
      case 'qpcr-export-png': {
        const plate = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'plate_96');
        if (plate) {
          try {
            await triggerQpcrChartPngExport(plate, actionEl.dataset.gene, store.state.theme === 'dark');
            store.toast('已导出 qPCR 2× PNG 图表', 'success');
          } catch (err) {
            store.toast(`导出 PNG 失败：${err?.message || String(err)}`, 'error');
          }
        }
        break;
      }
      case 'qpcr-export-csv': {
        const plate = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'plate_96');
        if (plate) triggerQpcrCsvExport(plate);
        break;
      }
      case 'open-new-breeding-modal':
        store.setState({ modal: { type: 'new-breeding' } });
        break;
      case 'open-edit-breeding-modal':
        store.setState({ modal: { type: 'edit-breeding', breedingId: actionEl.dataset.breedingId } });
        break;
      case 'open-add-litter-modal':
        store.setState({ modal: { type: 'add-litter', breedingId: actionEl.dataset.breedingId } });
        break;
      case 'open-wean-litter-modal':
        store.setState({
          modal: {
            type: 'wean-litter',
            breedingId: actionEl.dataset.breedingId,
            litterId: actionEl.dataset.litterId
          }
        });
        break;
      case 'open-batch-weight-modal':
        store.setState({
          modal: {
            type: 'batch-weight',
            cohortId: actionEl.dataset.cohortId,
            cageId: actionEl.dataset.cageId
          }
        });
        break;
      case 'animal-delete-weight':
        await store.deleteAnimalWeight(
          actionEl.dataset.cohortId,
          actionEl.dataset.animalId,
          Number(actionEl.dataset.weightIndex)
        );
        break;
      case 'weight-group-by':
        store.setState({ weightGroupBy: actionEl.dataset.groupBy === 'genotype' ? 'genotype' : 'group' });
        break;
      case 'weight-export-svg': {
        const cohort = store.state.cohorts.find((c) => c.cohortId === actionEl.dataset.cohortId);
        if (cohort) triggerWeightChartSvgExport(cohort, store.state.weightGroupBy, store.state.theme === 'dark');
        break;
      }
      case 'weight-export-png': {
        const cohort = store.state.cohorts.find((c) => c.cohortId === actionEl.dataset.cohortId);
        if (cohort) {
          try {
            await triggerWeightChartPngExport(cohort, store.state.weightGroupBy, store.state.theme === 'dark');
            store.toast('已导出体重曲线 2× PNG', 'success');
          } catch (err) {
            store.toast(`导出 PNG 失败：${err?.message || String(err)}`, 'error');
          }
        }
        break;
      }
      case 'weight-export-csv': {
        const cohort = store.state.cohorts.find((c) => c.cohortId === actionEl.dataset.cohortId);
        if (cohort) triggerWeightCsvExport(cohort, store.state.weightGroupBy);
        break;
      }
      case 'open-new-project-modal':
        store.setState({ modal: { type: 'new-project' } });
        break;
      case 'open-edit-project-modal':
        store.setState({ modal: { type: 'edit-project', projectId: actionEl.dataset.projectId } });
        break;
      case 'open-new-eln-entry-modal':
        store.setState({ modal: { type: 'new-eln-entry', projectId: actionEl.dataset.projectId } });
        break;
      case 'open-edit-eln-entry-modal':
        store.setState({
          modal: {
            type: 'edit-eln-entry',
            projectId: actionEl.dataset.projectId,
            entryId: actionEl.dataset.entryId
          }
        });
        break;
      case 'open-export-eln-modal':
        store.setState({
          modal: {
            type: 'export-eln-report',
            scope: actionEl.dataset.scope || 'range',
            projectId: actionEl.dataset.projectId || store.state.selectedProjectId || ''
          }
        });
        break;
      case 'eln-quick-export-html':
        await triggerElnHtmlExport({
          state: store.state,
          adapter: store.adapter,
          scope: 'entry',
          projectId: actionEl.dataset.projectId,
          entryId: actionEl.dataset.entryId
        });
        store.toast('已导出可打印 HTML/PDF 实验报告', 'success');
        break;
      case 'eln-quick-export-md':
        triggerElnMarkdownExport({
          state: store.state,
          scope: 'entry',
          projectId: actionEl.dataset.projectId,
          entryId: actionEl.dataset.entryId
        });
        store.toast('已导出 Markdown 实验记录', 'success');
        break;
      case 'eln-jump-cohort':
        store.setState({
          activeTab: 'animals',
          animalsSubTab: 'cohorts',
          selectedCohortFilter: actionEl.dataset.cohortId || 'all'
        });
        break;
      case 'eln-jump-breeding':
        store.setState({ modal: null });
        store.jumpToBreeding(actionEl.dataset.breedingId);
        break;
      case 'eln-jump-assay': {
        const sub = actionEl.dataset.subtab || 'plate';
        store.jumpToAssay(actionEl.dataset.assayId, sub);
        if (sub === 'gel') {
          store.setState({ gelCategory: actionEl.dataset.gelCategory === 'wb' ? 'wb' : 'agarose' });
        }
        break;
      }
      case 'eln-jump-schedule':
        store.setState({ activeTab: 'today', todaySelectedDate: actionEl.dataset.date || null });
        break;
      case 'set-biobank-subtab':
        store.setState({ biobankSubTab: actionEl.dataset.subtab });
        break;
      case 'open-new-box-modal':
        store.setState({ modal: { type: 'new-box', rows: 9, cols: 9 } });
        break;
      case 'open-edit-box-modal':
        store.setState({ modal: { type: 'edit-box', boxId: actionEl.dataset.boxId } });
        break;
      case 'box-preset-dims': {
        const rows = Number(actionEl.dataset.rows);
        const cols = Number(actionEl.dataset.cols);
        store.setState({ modal: { ...store.state.modal, rows, cols } });
        break;
      }
      case 'toggle-box-multiselect':
        store.setState({
          boxMultiSelectMode: !store.state.boxMultiSelectMode,
          boxSelectedCoords: []
        });
        break;
      case 'clear-box-selection':
        store.setState({ boxSelectedCoords: [] });
        break;
      case 'batch-mark-slots':
        await store.batchUpdateSlotStatus(
          store.state.selectedBoxId,
          store.state.boxSelectedCoords,
          actionEl.dataset.status
        );
        break;
      case 'batch-move-slots': {
        const targetSelect = rootEl.querySelector('#batch-move-target-box');
        const targetBoxId = targetSelect ? targetSelect.value : store.state.selectedBoxId;
        await store.batchMoveSlots(
          store.state.selectedBoxId,
          store.state.boxSelectedCoords,
          targetBoxId
        );
        break;
      }
      case 'toggle-slot-used': {
        const box = store.state.biobank.find((b) => b.boxId === actionEl.dataset.boxId);
        const slot = box?.slots?.[actionEl.dataset.coord];
        if (!slot) break;
        const nextStatus = slot.status === 'used' ? 'stored' : 'used';
        await store.batchUpdateSlotStatus(box.boxId, [actionEl.dataset.coord], nextStatus);
        break;
      }
      case 'clear-cryo-slot':
        await store.batchUpdateSlotStatus(actionEl.dataset.boxId, [actionEl.dataset.coord], 'empty');
        break;
      case 'select-recipe': {
        const rec = store.state.recipes.find((r) => r.recipeId === actionEl.dataset.recipeId);
        store.setState({
          selectedRecipeId: actionEl.dataset.recipeId,
          recipeTargetVolumeMl: rec?.baseVolumeMl || 100
        });
        break;
      }
      case 'preset-recipe-volume':
        store.setState({ recipeTargetVolumeMl: Number(actionEl.dataset.volume) });
        break;
      case 'open-new-recipe-modal':
        store.setState({ modal: { type: 'new-recipe' } });
        break;
      case 'open-edit-recipe-modal':
        store.setState({ modal: { type: 'edit-recipe', recipeId: actionEl.dataset.recipeId } });
        break;
      case 'open-new-template-modal':
        store.setState({ modal: { type: 'new-template' } });
        break;
      case 'open-edit-template-modal':
        store.setState({ modal: { type: 'edit-template', templateId: actionEl.dataset.templateId } });
        break;
      case 'open-apply-sop-modal':
        store.setState({ modal: { type: 'apply-sop', templateId: actionEl.dataset.templateId } });
        break;

      // Dilution Calculator Actions
      case 'dilution-set-input-mode': {
        const mode = actionEl.dataset.mode === 'single' ? 'single' : 'batch';
        store.setState({
          dilutionDraft: { ...store.state.dilutionDraft, inputMode: mode }
        });
        break;
      }
      case 'dilution-set-calc-mode': {
        const mode = actionEl.dataset.mode === 'fixed_final' ? 'fixed_final' : 'fixed_stock';
        store.setState({
          dilutionDraft: { ...store.state.dilutionDraft, calcMode: mode }
        });
        break;
      }
      case 'dilution-add-row': {
        const draft = store.state.dilutionDraft;
        const nextIdx = (draft.rows?.length || 0) + 1;
        const nextRow = {
          rowId: uid('dil-row'),
          name: `Sample-${nextIdx}`,
          stockConc: '',
          stockUnit: draft.defaultStockUnit || 'ng/µL'
        };
        store.setState({
          dilutionDraft: { ...draft, rows: [...(draft.rows || []), nextRow] }
        });
        break;
      }
      case 'dilution-del-row': {
        const draft = store.state.dilutionDraft;
        const remaining = (draft.rows || []).filter((r) => r.rowId !== actionEl.dataset.rowId);
        const rows =
          remaining.length > 0
            ? remaining
            : [{ rowId: uid('dil-row'), name: 'Sample-1', stockConc: '', stockUnit: draft.defaultStockUnit || 'ng/µL' }];
        store.setState({ dilutionDraft: { ...draft, rows } });
        break;
      }
      case 'dilution-clear-rows': {
        const draft = store.state.dilutionDraft;
        const unit = draft.defaultStockUnit || 'ng/µL';
        store.setState({
          dilutionDraft: {
            ...draft,
            rows: [{ rowId: uid('dil-row'), name: 'Sample-1', stockConc: '', stockUnit: unit }]
          }
        });
        break;
      }
      case 'dilution-toggle-paste': {
        const draft = store.state.dilutionDraft;
        store.setState({
          dilutionDraft: { ...draft, pasteOpen: !draft.pasteOpen }
        });
        break;
      }
      case 'dilution-apply-paste': {
        const draft = store.state.dilutionDraft;
        const parsed = parseDilutionPasteText(draft.pasteText || '', draft.defaultStockUnit || 'ng/µL');
        if (parsed.length === 0) {
          store.toast('未识别到有效浓度行，请检查格式（如：名称<Tab>浓度）', 'error');
          break;
        }
        const newRows = parsed.map((p) => ({
          rowId: uid('dil-row'),
          name: p.name,
          stockConc: p.stockConc,
          stockUnit: p.stockUnit
        }));
        const mode = actionEl.dataset.mode || 'replace';
        const existingNonEmpty =
          mode === 'append'
            ? (draft.rows || []).filter((r) => String(r.stockConc ?? '').trim() !== '')
            : [];
        store.setState({
          dilutionDraft: {
            ...draft,
            rows: [...existingNonEmpty, ...newRows],
            pasteOpen: false
          }
        });
        store.toast(`已识别并导入 ${newRows.length} 条样本`, 'success');
        break;
      }
      case 'dilution-save-record':
        await store.saveDilutionRecord();
        break;
      case 'dilution-export-csv': {
        const payload = store.getDilutionExportPayload();
        if (!payload.items || payload.items.length === 0) {
          store.toast('请先填写至少 1 条有效的原液浓度', 'error');
          break;
        }
        const csv = formatDilutionCsv(payload);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `dilution-plan-${toLocalDateString(new Date())}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        store.toast('已导出稀释方案 CSV 表格', 'success');
        break;
      }
      case 'dilution-toggle-record': {
        const id = actionEl.dataset.dilutionId;
        const cur = store.state.expandedDilutionIds || [];
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        store.setState({ expandedDilutionIds: next });
        break;
      }
      case 'dilution-load-record':
        store.loadDilutionRecordIntoDraft(actionEl.dataset.dilutionId);
        break;
      case 'dilution-export-record-csv': {
        const rec = store.state.dilutions.find((d) => d.dilutionId === actionEl.dataset.dilutionId);
        if (!rec) break;
        const csv = formatDilutionCsv(rec);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${rec.dilutionId}-${toLocalDateString(new Date())}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        store.toast('已导出历史稀释记录 CSV', 'success');
        break;
      }

      case 'toggle-audit-snapshot': {
        const id = actionEl.dataset.logId;
        const cur = store.state.expandedAuditIds;
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        store.setState({ expandedAuditIds: next });
        break;
      }
      case 'rollback-audit-log':
        await store.rollbackAuditLog(actionEl.dataset.logId);
        break;

      // Settings / Backup & Confirmations
      case 'export-backup': {
        const bundle = await store.exportJsonBackup();
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lab-assistant-backup-${toLocalDateString(new Date())}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        store.toast('已导出完整 JSON 备份文件', 'success');
        break;
      }
      case 'set-gel-view-mode':
        store.setState({ gelViewMode: actionEl.dataset.mode || 'annotator' });
        break;
      case 'gelnote-tool':
        store.setState({ gelNoteTool: actionEl.dataset.tool || 'marker' });
        break;
      case 'gelnote-geom': {
        const { assayId, op } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        if (!entry) break;
        await store.saveGelAssay(assayId, (gel) => {
          applyGelGeometryOp(gel, op, entry);
          updateGelSidecar(gel);
        });
        break;
      }
      case 'gelnote-reset-proc': {
        const { assayId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        if (!entry) break;
        await store.saveGelAssay(assayId, (gel) => {
          applyGelGeometryOp(gel, 'reset', entry);
          updateGelSidecar(gel);
        });
        store.toast('已重置图像增强与几何参数', 'info');
        break;
      }
      case 'gelnote-auto-layout': {
        const { assayId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        if (!entry) break;
        await store.saveGelAssay(assayId, (gel) => {
          triggerAutoLayout(gel, entry);
          updateGelSidecar(gel);
        });
        store.toast('已完成标签自动避让排布', 'success');
        break;
      }
      case 'gelnote-toggle-side': {
        const { assayId, markerId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        await store.saveGelAssay(assayId, (gel) => {
          const markers = gel.gelNote?.markers || [];
          const m = markers.find((x) => x.id === markerId);
          if (!m) return;
          const nextSide = m.labelSide === 'left' ? 'right' : 'left';
          const unit = entry?.processedImageData
            ? Math.min(entry.processedImageData.width, entry.processedImageData.height)
            : Math.min(gel.gelNote?.width || 800, gel.gelNote?.height || 500);
          const fontPx = Math.max(10, (m.fontSize || 0.022) * unit);
          const nextBands = (m.bands || []).map((b) => {
            const proj = projectOnLane(m, b.point);
            const pt = sideAnchorOnLane(m, proj.t, nextSide);
            return {
              ...b,
              point: pt,
              labelPoint: defaultLabelPoint(m, pt, nextSide, fontPx)
            };
          });
          gel.gelNote.markers = markers.map((x) =>
            x.id === markerId ? { ...m, labelSide: nextSide, bands: nextBands } : x
          );
          updateGelSidecar(gel);
        });
        break;
      }
      case 'gelnote-split-band': {
        const { assayId, markerId, bandId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        if (!entry) break;
        await store.saveGelAssay(assayId, (gel) => {
          handleSplitBand(gel, markerId, bandId, entry);
          updateGelSidecar(gel, null, null);
        });
        store.toast('已尝试拆分双带并重新校验数量', 'info');
        break;
      }
      case 'gelnote-del-band': {
        const { assayId, markerId, bandId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        await store.saveGelAssay(assayId, (gel) => {
          const markers = gel.gelNote?.markers || [];
          const m = markers.find((x) => x.id === markerId);
          if (!m) return;
          const profile = DEFAULT_MARKER_PROFILES.find((p) => p.id === m.profileId) || null;
          const unit = entry?.processedImageData
            ? Math.min(entry.processedImageData.width, entry.processedImageData.height)
            : Math.min(gel.gelNote?.width || 800, gel.gelNote?.height || 500);
          const fontPx = Math.max(10, (m.fontSize || 0.022) * unit);
          const nextMarker = relabelBands(
            { ...m, bands: (m.bands || []).filter((b) => b.id !== bandId) },
            profile,
            fontPx
          );
          gel.gelNote.markers = markers.map((x) => (x.id === markerId ? nextMarker : x));
          updateGelSidecar(gel, null, null);
        });
        break;
      }
      case 'gelnote-toggle-marker-vis': {
        const { assayId, markerId } = actionEl.dataset;
        await store.saveGelAssay(assayId, (gel) => {
          gel.gelNote.markers = (gel.gelNote?.markers || []).map((m) =>
            m.id === markerId ? { ...m, visible: m.visible === false ? true : false } : m
          );
          updateGelSidecar(gel);
        });
        break;
      }
      case 'gelnote-del-marker': {
        const { assayId, markerId } = actionEl.dataset;
        let nextSelId = null;
        await store.saveGelAssay(assayId, (gel) => {
          gel.gelNote.markers = (gel.gelNote?.markers || []).filter((m) => m.id !== markerId);
          nextSelId = gel.gelNote.markers[0]?.id || null;
          updateGelSidecar(gel, null, null);
        });
        store.setState({
          gelNoteSelectedMarkerId: nextSelId,
          gelNoteSelectedTarget: nextSelId ? { kind: 'marker', id: nextSelId } : null
        });
        break;
      }
      case 'gelnote-del-ann': {
        const { assayId, annId } = actionEl.dataset;
        await store.saveGelAssay(assayId, (gel) => {
          gel.gelNote.annotations = (gel.gelNote?.annotations || []).filter((a) => a.id !== annId);
          updateGelSidecar(gel);
        });
        break;
      }
      case 'gelnote-confirm-review': {
        const { assayId } = actionEl.dataset;
        await store.saveGelAssay(assayId, (gel) => {
          updateGelSidecar(gel, 'Lab User', new Date().toISOString());
        });
        store.toast('已记录人工复核溯源', 'success');
        break;
      }
      case 'gelnote-export-png': {
        const { assayId } = actionEl.dataset;
        const scale = Number(actionEl.dataset.scale || 2);
        const dpi = Number(actionEl.dataset.dpi || 600);
        const entry = getGelRuntime(assayId);
        const gel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
        if (!gel || !entry) {
          store.toast('胶图像素尚未就绪，请先导入胶图', 'info');
          break;
        }
        const blob = await triggerAnnotatedPngExport(gel, entry, { scale, dpi });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${assayId}-annotated-${dpi}dpi.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        store.toast(`已导出 ${scale}× / ${dpi} DPI 高清标注 PNG`, 'success');
        break;
      }
      case 'gelnote-export-project': {
        const { assayId } = actionEl.dataset;
        const gel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
        if (!gel || !gel.gelNote) break;
        const payload = {
          schema: 'gelnote-project',
          version: 2,
          assayId: gel.assayId,
          name: gel.name,
          exportedAt: new Date().toISOString(),
          gelNote: gel.gelNote
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${assayId}.gelnote.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        store.toast('已导出 .gelnote.json（不含冗余原图 Base64）', 'success');
        break;
      }
      case 'drive-connect':
        await store.connectGoogleDrive();
        break;
      case 'drive-disconnect':
        store.disconnectGoogleDrive();
        break;
      case 'drive-sync-now':
        await store.syncGoogleDriveNow();
        break;
      case 'pick-desktop-data-dir':
        await store.pickDesktopDataDir();
        break;
      case 'refresh-desktop-disk':
        await store.refreshFromDisk({ quiet: false });
        break;
      case 'copy-mcp-config': {
        const snippet = store.state.mcpConfigSnippet || '';
        if (!snippet) {
          store.toast('未获取到 MCP 配置模板', 'info');
          break;
        }
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(snippet);
            store.toast('已复制桌面 AI 客户端 MCP 配置 JSON', 'success');
          } else {
            store.toast('请展开下方代码块手动复制 MCP 配置', 'info');
          }
        } catch (_err) {
          store.toast('剪贴板受限，请展开下方代码块复制', 'info');
        }
        break;
      }
      case 'request-notif-permission':
        await store.requestNotificationPermission();
        break;
      case 'send-test-notif':
        await store.sendTestNotification();
        break;
      case 'android-pin-widget':
        await store.requestPinTodayWidget();
        break;
      case 'android-open-settings':
        await store.openAndroidAppSettings();
        break;
      case 'open-clear-all-modal':
        store.setState({ modal: { type: 'confirm-clear-all' } });
        break;
      case 'confirm-clear-all-submit':
        for (const a of store.state.assays) clearGelRuntime(a.assayId);
        clearWbRuntime();
        clearCrisprRuntime();
        await store.clearAllData();
        store.setState({ modal: null });
        break;
      case 'confirm-delete':
        store.setState({
          modal: {
            type: 'confirm-delete',
            entityType: actionEl.dataset.entityType,
            entityId: actionEl.dataset.entityId,
            parentId: actionEl.dataset.parentId || '',
            label: actionEl.dataset.label || '所选记录'
          }
        });
        break;
      case 'confirm-delete-submit': {
        const m = store.state.modal;
        if (!m || m.type !== 'confirm-delete') break;
        if (m.entityType === 'assays') clearGelRuntime(m.entityId);
        await store.deleteEntityConfirmed(m);
        store.setState({ modal: null });
        break;
      }
      default:
        break;
    }
  });

  // Change / Select / File Input delegation
  rootEl.addEventListener('change', async (event) => {
    const target = event.target;
    const action = target?.dataset?.action;
    if (!action) return;

    if (action === 'set-cohort-filter') {
      store.setState({ selectedCohortFilter: target.value });
    } else if (action === 'harvest-change-cohort') {
      const cohort = store.state.cohorts.find((c) => c.cohortId === target.value);
      const firstAlive = (cohort?.animals || []).filter((a) => a.status === 'alive').slice(0, 2).map((a) => a.animalId);
      store.setState({ modal: { ...store.state.modal, cohortId: target.value, animalIds: firstAlive } });
    } else if (action === 'harvest-change-box') {
      store.setState({ modal: { ...store.state.modal, boxId: target.value } });
    } else if (action === 'harvest-toggle-mark') {
      store.setState({ modal: { ...store.state.modal, markHarvested: target.checked } });
    } else if (action === 'select-plate') {
      store.setState({ selectedPlateId: target.value, selectedWellCoord: 'A1', plateOverageOverride: null });
    } else if (action === 'select-gel') {
      store.setState({ selectedGelId: target.value });
    } else if (action === 'select-wb') {
      store.setState({ selectedWbId: target.value });
    } else if (action === 'wb-change-gel-type') {
      await store.updateWbAssay(target.dataset.assayId, { gelType: target.value });
    } else if (action === 'wb-change-marker') {
      await store.updateWbAssay(target.dataset.assayId, { markerProfileId: target.value });
    } else if (action === 'wb-toggle-dual-markers') {
      await store.updateWbAssay(target.dataset.assayId, { dualMarkers: target.checked });
    } else if (action === 'wb-montage-lanes-input') {
      await store.updateWbLanesFromText(target.dataset.assayId, target.value, { skipReload: true });
      scheduleWbPaint();
    } else if (action === 'wb-strip-field') {
      const { assayId, stripId, field } = target.dataset;
      const val = target.type === 'checkbox' ? target.checked : target.value;
      await store.updateWbStrip(assayId, stripId, field, val, { skipReload: target.type === 'range' || target.type === 'text' });
      scheduleWbPaint();
    } else if (action === 'wb-import-strip-image') {
      const file = target.files?.[0];
      if (!file) return;
      try {
        const { assayId, stripId } = target.dataset;
        const record = await decodeImageFileToRecord(file);
        const { imageData: _unusedImgData, ...dbRecord } = record;
        await setWbStripImageEntry(dbRecord.mediaId, dbRecord.blob);
        await store.importWbStripImage(assayId, stripId, dbRecord);
      } catch (err) {
        store.toast(`WB 条带图片导入失败：${(err?.message || String(err))}`, 'error');
      } finally {
        target.value = '';
      }
    } else if (action === 'wb-import-strip-marker') {
      const file = target.files?.[0];
      if (!file) return;
      try {
        const { assayId, stripId } = target.dataset;
        const record = await decodeImageFileToRecord(file);
        const { imageData: _unusedImgData, ...dbRecord } = record;
        await setWbStripImageEntry(dbRecord.mediaId, dbRecord.blob);
        await store.importWbStripMarkerImage(assayId, stripId, dbRecord);
      } catch (err) {
        store.toast(`白光 Marker 图片导入失败：${(err?.message || String(err))}`, 'error');
      } finally {
        target.value = '';
      }
    } else if (action === 'wb-toggle-export-marker') {
      await store.setWbExportIncludeMarker(target.dataset.assayId, target.checked);
    } else if (action === 'wb-pick-reagent-ab') {
      const reag = (store.state.reagents || []).find((r) => r.reagentId === target.value);
      const form = target.closest('form[data-form="wb-add-target"]');
      if (reag && form) {
        form.elements.name.value = reag.targetProtein || reag.name || '';
        if (reag.expectedKda) form.elements.kda.value = String(reag.expectedKda);
        form.elements.antibody.value = [reag.brand, reag.catalogNo].filter(Boolean).join(' ') || reag.name;
        if (reag.dilution) form.elements.dilution.value = reag.dilution;
        const statusEl = form.querySelector('[data-wb-ab-status]');
        if (statusEl) {
          statusEl.textContent = `已从抗体库带入「${reag.name}」参数`;
          statusEl.hidden = false;
        }
      }
      target.value = '';
    } else if (action === 'qpcr-import-file') {
      const file = target.files?.[0];
      if (file) {
        const text = await file.text();
        setQpcrImportDraft(target.dataset.assayId, {
          rawText: text,
          fileName: file.name,
          columnMap: null
        });
        render();
        store.toast(`已载入「${file.name}」，请确认列映射后点击导入`, 'info');
        target.value = '';
      }
    } else if (action === 'qpcr-col-map') {
      const assayId = target.dataset.assayId;
      const draft = getQpcrImportDraft(assayId);
      const parsed = parseQpcrTableText(draft.rawText, { columnMap: draft.columnMap });
      const nextMap = { ...parsed.detectedMap, [target.dataset.field]: Number.parseInt(target.value, 10) };
      setQpcrImportDraft(assayId, { columnMap: nextMap });
      render();
    } else if (action === 'qpcr-overwrite-toggle') {
      setQpcrImportDraft(target.dataset.assayId, { overwrite: target.checked });
    } else if (action === 'qpcr-pick-primer') {
      const geneVal = target.value;
      const assayId = target.dataset.assayId;
      if (geneVal) {
        const grpSel = rootEl.querySelector(`[data-qpcr-primer-group="${CSS.escape(assayId)}"]`);
        const groupId = grpSel?.value || '';
        const coords = groupId ? [] : [store.state.selectedWellCoord || 'A1'];
        await store.batchAssignPlateGene(assayId, { groupId, coords, gene: geneVal });
        const statusEl = rootEl.querySelector('[data-qpcr-primer-status]');
        if (statusEl) {
          statusEl.textContent = `已赋值基因：${geneVal}`;
          statusEl.hidden = false;
        }
      }
      target.value = '';
    } else if (action === 'qpcr-toggle-ref-gene') {
      const assayId = target.dataset.assayId;
      const gene = target.dataset.gene;
      const plate = store.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96');
      if (plate && gene) {
        const cur = new Set(plate.qpcr?.refGenes || []);
        if (target.checked) cur.add(gene);
        else cur.delete(gene);
        await store.updatePlateQpcrConfig(assayId, { refGenes: Array.from(cur) });
      }
    } else if (action === 'qpcr-control-group') {
      await store.updatePlateQpcrConfig(target.dataset.assayId, { controlGroup: target.value });
    } else if (action === 'qpcr-sd-threshold') {
      const v = Number(target.value);
      if (Number.isFinite(v) && v >= 0.1 && v <= 5) {
        await store.updatePlateQpcrConfig(target.dataset.assayId, { sdThreshold: v });
      }
    } else if (action === 'qpcr-toggle-exclude') {
      await store.togglePlateWellExcluded(target.dataset.assayId, target.dataset.coord);
    } else if (action === 'qpcr-sample-group') {
      const assayId = target.dataset.assayId;
      const sample = target.dataset.sample;
      const plate = store.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96');
      if (plate && sample) {
        const nextSampleGroups = { ...(plate.qpcr?.sampleGroups || {}), [sample]: target.value.trim() };
        await store.updatePlateQpcrConfig(assayId, { sampleGroups: nextSampleGroups });
      }
    } else if (action === 'weight-select-cohort') {
      store.setState({ weightCohortId: target.value || null });
    } else if (action === 'select-project') {
      store.setState({ selectedProjectId: target.value || null, selectedEntryId: null });
    } else if (action === 'wb-quant-control-strip') {
      await store.updateWbDensitometryConfig(target.dataset.assayId, { controlStripId: target.value || null });
    } else if (action === 'wb-quant-control-group') {
      await store.updateWbDensitometryConfig(target.dataset.assayId, { controlGroup: target.value || '' });
    } else if (action === 'wb-quant-lane-group') {
      const assayId = target.dataset.assayId;
      const idx = Number(target.dataset.laneIndex);
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      if (wb) {
        const nextGroups = Array.isArray(wb.densitometry?.laneGroups) ? [...wb.densitometry.laneGroups] : [];
        nextGroups[idx] = target.value.trim();
        await store.updateWbDensitometryConfig(assayId, { laneGroups: nextGroups });
      }
    } else if (action === 'wb-roi-band-slider') {
      const { assayId, stripId, key } = target.dataset;
      const val = Number(target.value);
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === stripId);
      if (wb && strip && (strip.rois || []).length > 0) {
        const nextRois = strip.rois.map((r) => {
          const updated = { ...r };
          if (key === 'yPct') {
            updated.yPct = Math.max(0.01, Math.min(0.98 - updated.hPct, val));
          } else if (key === 'hPct') {
            updated.hPct = Math.max(0.04, Math.min(1 - updated.yPct, val));
          }
          return updated;
        });
        const rawImg = getWbStripRawImageData(strip.mediaId);
        const measurements = rawImg
          ? measureStripDensitometry(rawImg, nextRois, { polarity: strip.polarity || 'dark_on_light' })
          : strip.measurements || [];
        await store.saveWbStripRoisAndMeasurements(assayId, stripId, { rois: nextRois, measurements });
      }
    } else if (action === 'crispr-select-batch') {
      const batchId = target.value || 'all';
      const allCrispr = store.state.assays.filter((a) => a.type === 'crispr_qc');
      const inBatch = batchId === 'all' ? allCrispr : allCrispr.filter((a) => a.batchId === batchId);
      const keepCurrent = inBatch.some((a) => a.assayId === store.state.selectedCrisprId);
      store.setState({
        selectedCrisprBatchId: batchId,
        selectedCrisprId: keepCurrent ? store.state.selectedCrisprId : inBatch[0]?.assayId || null
      });
    } else if (action === 'crispr-select-assay') {
      store.setState({ selectedCrisprId: target.value });
    } else if (action === 'crispr-set-neg-ctrl') {
      const negCtrlAssayId = target.value || null;
      const allCrispr = store.state.assays.filter((a) => a.type === 'crispr_qc');
      const activeBatchId =
        store.state.selectedCrisprBatchId && store.state.selectedCrisprBatchId !== 'all'
          ? store.state.selectedCrisprBatchId
          : 'all';
      const visibleCrispr =
        activeBatchId === 'all' ? allCrispr : allCrispr.filter((a) => a.batchId === activeBatchId);
      await store.setCrisprBatchNegativeControl(
        visibleCrispr.map((a) => a.assayId),
        negCtrlAssayId
      );
    } else if (action === 'crispr-pick-neg-stem') {
      store.setState({
        crisprDraft: {
          ...store.state.crisprDraft,
          negCtrlStem: target.value || ''
        }
      });
    } else if (action === 'crispr-draft-flag') {
      const field = target.dataset.field;
      if (field) {
        store.setState({
          crisprDraft: {
            ...store.state.crisprDraft,
            [field]: Boolean(target.checked)
          }
        });
      }
    } else if (action === 'crispr-link-animal') {
      const assayId = target.dataset.assayId;
      const animalId = target.value || null;
      const opt = target.selectedOptions?.[0];
      const cohortId = animalId ? opt?.dataset?.cohortId || null : null;
      await store.updateCrisprAssay(assayId, {
        animalId,
        cohortId,
        syncedToAnimal: false
      });
    } else if (action === 'crispr-genotype-input') {
      const assayId = target.dataset.assayId;
      await store.updateCrisprAssay(assayId, { calledGenotypeSummary: target.value });
    } else if (action === 'crispr-pick-single') {
      const kind = target.dataset.kind;
      const file = target.files?.[0] || null;
      const runtime = getCrisprRuntime();
      const nextDraft = { ...store.state.crisprDraft };
      if (kind === 'bam') {
        runtime.single.bamFile = file;
        if (file && !String(nextDraft.sampleName || '').trim()) {
          nextDraft.sampleName = file.name.replace(/(\.ref)?(\.sort)?\.bam$/i, '');
        }
      } else if (kind === 'fastq') {
        runtime.single.fastqFile = file;
      } else if (kind === 'seq') {
        runtime.single.seqFile = file;
        if (file) {
          const rawText = await file.text();
          const lines = String(rawText || '').replace(/\r/g, '').split('\n');
          const seqParts = [];
          let started = false;
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            if (trimmed.startsWith('>')) {
              if (started) break;
              started = true;
              continue;
            }
            started = true;
            seqParts.push(trimmed.replace(/[^ACGTNacgtn]/g, ''));
          }
          const cleanSeq = seqParts.join('').toUpperCase();
          if (cleanSeq) {
            nextDraft.refSeq = cleanSeq;
          }
          if (!String(nextDraft.sampleName || '').trim()) {
            nextDraft.sampleName = file.name.replace(/(?:\.\d+)?\.(seq|fasta|fa|fna)$/i, '');
          }
        }
      }
      store.setState({ crisprDraft: nextDraft });
    } else if (action === 'crispr-pick-batch') {
      const files = Array.from(target.files || []);
      if (files.length === 0) return;
      const { matchedInfo, sharedRefText } = await inspectCrisprBatchFiles(files);
      const nextDraft = {
        ...store.state.crisprDraft,
        mode: 'batch',
        matchedPreview: {
          matched: matchedInfo.matched.map((m) => ({
            stem: m.stem,
            sampleName: m.sampleName,
            bamName: m.bam?.name || '',
            fastqName: m.fastq?.name || '',
            seqName: m.seq?.name || ''
          })),
          incomplete: matchedInfo.incomplete || []
        }
      };
      if (sharedRefText && (!String(nextDraft.refSeq || '').trim() || matchedInfo.sharedSeqFile)) {
        nextDraft.refSeq = sharedRefText;
      }
      store.setState({ crisprDraft: nextDraft });
      if (matchedInfo.matched.length > 0) {
        store.toast(`已自动匹配 ${matchedInfo.matched.length} 组测序样本`, 'success');
      } else {
        store.toast('未在所选目录中匹配到成对的 .bam + .fastq 文件', 'info');
      }
    } else if (action === 'select-box') {
      store.setState({ selectedBoxId: target.value, selectedSlotCoord: 'A1', highlightedSlotCoords: [], boxSelectedCoords: [] });
    } else if (action === 'gel-lane-label') {
      await store.updateGelLane(target.dataset.assayId, Number(target.dataset.laneNumber), {
        label: target.value.trim()
      });
    } else if (action === 'gel-lane-animal') {
      const opt = target.selectedOptions[0];
      const cohortId = opt?.dataset?.cohortId || null;
      await store.updateGelLane(target.dataset.assayId, Number(target.dataset.laneNumber), {
        animalId: target.value || null,
        cohortId,
        label: target.value || `Lane ${target.dataset.laneNumber}`
      });
    } else if (action === 'gel-lane-genotype') {
      await store.updateGelLane(target.dataset.assayId, Number(target.dataset.laneNumber), {
        calledGenotype: target.value.trim()
      });
    } else if (action === 'dilution-param-select') {
      const field = target.dataset.field;
      const draft = { ...store.state.dilutionDraft, [field]: target.value };
      if (field === 'moleculeType') {
        const preset = MOLECULE_PRESETS.find((p) => p.id === target.value);
        if (preset && preset.id !== 'custom') {
          draft.lengthNt = preset.defaultLength;
        }
      } else if (field === 'defaultStockUnit') {
        draft.rows = (draft.rows || []).map((r) =>
          String(r.stockConc ?? '').trim() === '' ? { ...r, stockUnit: target.value } : r
        );
      }
      store.setState({ dilutionDraft: draft });
    } else if (action === 'dilution-single-unit') {
      const draft = store.state.dilutionDraft;
      store.setState({
        dilutionDraft: {
          ...draft,
          singleItem: { ...draft.singleItem, stockUnit: target.value }
        }
      });
    } else if (action === 'dilution-row-unit') {
      const draft = store.state.dilutionDraft;
      const rowId = target.dataset.rowId;
      store.setState({
        dilutionDraft: {
          ...draft,
          rows: (draft.rows || []).map((r) => (r.rowId === rowId ? { ...r, stockUnit: target.value } : r))
        }
      });
    } else if (action === 'upload-gel-image') {
      const file = target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        await store.updateGelImage(target.dataset.assayId, String(reader.result || ''));
      };
      reader.readAsDataURL(file);
    } else if (action === 'gelnote-import-image') {
      const file = target.files?.[0];
      if (!file) return;
      try {
        const assayId = target.dataset.assayId;
        const record = await decodeImageFileToRecord(file);
        const { imageData, ...dbRecord } = record;
        await store.adapter.putMedia(dbRecord);
        setGelRuntimeImage(assayId, record.mediaId, imageData);
        await store.saveGelAssay(assayId, (gel) => {
          gel.gelNote = {
            mediaId: record.mediaId,
            imageName: record.name,
            imageSha256: record.sha256,
            width: record.width,
            height: record.height,
            dpiX: record.dpiX,
            dpiY: record.dpiY,
            syncImageToCloud: false,
            processing: { ...DEFAULT_PROCESSING },
            markers: [],
            annotations: [],
            sidecar: null
          };
          updateGelSidecar(gel, null, null);
        });
        store.setState({ gelNoteSelectedMarkerId: null, gelNoteSelectedTarget: null });
        store.toast(`已导入原图「${record.name}」并存入本地媒体仓`, 'success');
      } catch (err) {
        store.toast(`胶图导入失败：${(err?.message || String(err))}`, 'error');
      } finally {
        target.value = '';
      }
    } else if (action === 'gelnote-profile') {
      const profileId = target.value;
      const assayId = target.dataset.assayId;
      const profile = DEFAULT_MARKER_PROFILES.find((p) => p.id === profileId) || null;
      const entry = getGelRuntime(assayId);
      const curGel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
      const markers = curGel?.gelNote?.markers || [];
      const targetMarker =
        markers.find((m) => m.id === store.state.gelNoteSelectedMarkerId) || markers[0] || null;
      if (curGel?.gelNote && targetMarker) {
        let updatedWarning = null;
        await store.saveGelAssay(assayId, (gel) => {
          const unit = entry?.processedImageData
            ? Math.min(entry.processedImageData.width, entry.processedImageData.height)
            : Math.min(gel.gelNote.width || 800, gel.gelNote.height || 500);
          const fontPx = Math.max(10, (targetMarker.fontSize || 0.022) * unit);
          gel.gelNote.markers = (gel.gelNote.markers || []).map((m) => {
            if (m.id !== targetMarker.id) return m;
            const relabeled = relabelBands({ ...m, profileId }, profile, fontPx);
            updatedWarning = relabeled.warning || null;
            return relabeled;
          });
          updateGelSidecar(gel, null, null);
        });
        store.setState({ gelNoteProfileId: profileId });
        if (updatedWarning) {
          store.toast(updatedWarning, 'info');
        }
      } else {
        store.setState({ gelNoteProfileId: profileId });
      }
    } else if (action === 'gelnote-proc-slider') {
      const { assayId, key } = target.dataset;
      const val = Number(target.value);
      await store.saveGelAssay(assayId, (gel) => {
        if (!gel.gelNote) return;
        gel.gelNote.processing = {
          ...DEFAULT_PROCESSING,
          ...(gel.gelNote.processing || {}),
          [key]: val
        };
        updateGelSidecar(gel);
      });
    } else if (action === 'gelnote-proc-flag') {
      const { assayId, key } = target.dataset;
      const checked = Boolean(target.checked);
      await store.saveGelAssay(assayId, (gel) => {
        if (!gel.gelNote) return;
        gel.gelNote.processing = {
          ...DEFAULT_PROCESSING,
          ...(gel.gelNote.processing || {}),
          [key]: checked
        };
        updateGelSidecar(gel);
      });
    } else if (action === 'gelnote-toggle-cloud-media') {
      const { assayId } = target.dataset;
      const syncImageToCloud = Boolean(target.checked);
      await store.saveGelAssay(assayId, (gel) => {
        if (!gel.gelNote) return;
        gel.gelNote.syncImageToCloud = syncImageToCloud;
      });
    } else if (action === 'import-backup') {
      const file = target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        await store.importJsonBackup(parsed);
        store.setState({ modal: null });
      } catch (err) {
        store.toast(`导入失败：${(err?.message || String(err)) || 'JSON 格式错误'}`, 'error');
      }
    }
  });

  // Live Input delegation
  rootEl.addEventListener('input', async (event) => {
    const target = event.target;
    const action = target?.dataset?.action;
    if (!action) return;

    if (action === 'search-box-slots') {
      store.setState({ boxSearchQuery: target.value, highlightedSlotCoords: [] });
    } else if (action === 'dilution-param-input') {
      const field = target.dataset.field;
      const numericFields = ['targetConc', 'fixedStockUl', 'fixedFinalUl', 'minPipetteUl', 'lengthNt', 'customMwKda'];
      store.state.dilutionDraft[field] = numericFields.includes(field)
        ? target.value === ''
          ? ''
          : Number(target.value)
        : target.value;
      refreshDilutionResultsDom(rootEl, store.state);
    } else if (action === 'dilution-single-input') {
      const field = target.dataset.field;
      store.state.dilutionDraft.singleItem[field] =
        field === 'stockConc' ? (target.value === '' ? '' : Number(target.value)) : target.value;
      refreshDilutionResultsDom(rootEl, store.state);
    } else if (action === 'dilution-row-input') {
      const field = target.dataset.field;
      const rowId = target.dataset.rowId;
      const row = (store.state.dilutionDraft.rows || []).find((r) => r.rowId === rowId);
      if (row) {
        row[field] =
          field === 'stockConc' ? (target.value === '' ? '' : Number(target.value)) : target.value;
        refreshDilutionResultsDom(rootEl, store.state);
      }
    } else if (action === 'dilution-paste-input') {
      store.state.dilutionDraft.pasteText = target.value;
    } else if (action === 'crispr-draft-input') {
      const field = target.dataset.field;
      if (field) {
        store.state.crisprDraft[field] = target.value;
      }
    } else if (action === 'crispr-genotype-input') {
      const assayId = target.dataset.assayId;
      const targetAssay = store.state.assays.find(
        (a) => a.assayId === assayId && a.type === 'crispr_qc'
      );
      if (targetAssay) {
        targetAssay.calledGenotypeSummary = target.value;
      }
    } else if (action === 'gelnote-proc-slider') {
      // Real-time 256-LUT canvas repaint without rebuilding DOM or touching IndexedDB on every tick
      const { assayId, key } = target.dataset;
      const val = Number(target.value);
      const gel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
      if (gel?.gelNote) {
        gel.gelNote.processing = {
          ...DEFAULT_PROCESSING,
          ...(gel.gelNote.processing || {}),
          [key]: val
        };
      }
      const labelSpan = target.closest('label')?.querySelector('.lab-mono');
      if (labelSpan) labelSpan.textContent = String(val);
      scheduleGelPaint(gelDragState);
    } else if (action === 'wb-strip-field') {
      const { assayId, stripId, field } = target.dataset;
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === stripId);
      if (!strip) return;
      if (field.startsWith('crop.')) {
        const key = field.slice(5);
        strip.crop = { ...(strip.crop || { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0 }), [key]: Number(target.value) || 0 };
        const labelSpan = target.closest('label')?.querySelector('.lab-mono');
        if (labelSpan) labelSpan.textContent = String(target.value);
      } else if (field === 'brightness' || field === 'contrast' || field === 'overlayOffsetX' || field === 'overlayOffsetY') {
        strip[field] = Number(target.value) || 0;
        const labelSpan = target.closest('label')?.querySelector('.lab-mono');
        if (labelSpan) labelSpan.textContent = String(target.value);
      } else if (field === 'overlayOpacity') {
        strip.overlayOpacity = Number(target.value);
        const labelSpan = target.closest('label')?.querySelector('.lab-mono');
        if (labelSpan) labelSpan.textContent = `${Math.round(Number(target.value) * 100)}%`;
      } else if (field === 'invert' || field === 'isLoadingControl') {
        strip[field] = Boolean(target.checked);
      } else if (field === 'label' || field === 'kdaLabel') {
        strip[field] = String(target.value ?? '');
      }
      scheduleWbPaint();
    } else if (action === 'wb-roi-band-slider') {
      const { assayId, stripId, key } = target.dataset;
      const val = Number(target.value);
      const wb = store.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
      const strip = wb?.strips?.find((s) => s.id === stripId);
      if (strip && (strip.rois || []).length > 0) {
        strip.rois.forEach((r) => {
          if (key === 'yPct') r.yPct = Math.max(0.01, Math.min(0.98 - r.hPct, val));
          else if (key === 'hPct') r.hPct = Math.max(0.04, Math.min(1 - r.yPct, val));
        });
        const labelSpan = target.closest('label')?.querySelector('.lab-mono');
        if (labelSpan) labelSpan.textContent = `${Math.round(val * 100)}%`;
        scheduleWbRoiPaint(null);
      }
    } else if (action === 'cmd-search-input') {
      store.state.commandQuery = target.value;
      store.state.commandActiveIndex = 0;
      const resultsEl = rootEl.querySelector('#lab-cmd-results');
      if (resultsEl) {
        const items = filterSearchItems(
          buildSearchItems(store.state),
          store.state.commandQuery,
          store.state.commandCategory
        );
        resultsEl.innerHTML = renderCommandResultsHtml(items, 0);
        const countEl = rootEl.querySelector('.lab-cmd-footer .lab-mono');
        if (countEl) countEl.textContent = `${items.length} 条结果`;
      }
    } else if (action === 'reagent-search') {
      store.setState({ reagentSearchQuery: target.value });
    } else if (action === 'qpcr-paste-input') {
      setQpcrImportDraft(target.dataset.assayId, {
        rawText: target.value,
        columnMap: null
      });
      render();
    } else if (action === 'wb-montage-lanes-input') {
      const wb = store.state.assays.find((a) => a.assayId === target.dataset.assayId && a.type === 'wb_gel');
      if (wb) {
        wb.laneHeaderLabels = String(target.value || '')
          .split(/[,，\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
        scheduleWbPaint();
      }
    } else if (action === 'change-recipe-volume') {
      const val = Number(target.value);
      if (Number.isFinite(val) && val > 0) {
        store.setState({ recipeTargetVolumeMl: val });
      }
    } else if (action === 'change-plate-overage') {
      const val = Number(target.value);
      if (Number.isFinite(val) && val >= 0) {
        store.setState({ plateOverageOverride: val });
        await store.updatePlateMasterMix(target.dataset.assayId, val);
      }
    } else if (action === 'plate-custom-dim-input' || action === 'box-custom-dim-input') {
      // Update modal dims without re-rendering over focused number inputs
      const form = target.closest('form');
      if (!form || !store.state.modal) return;
      const rows = Number.parseInt(form.elements.rows.value, 10);
      const cols = Number.parseInt(form.elements.cols.value, 10);
      store.state.modal.rows = rows;
      store.state.modal.cols = cols;
      const dim = validateGridDimensions(rows, cols);
      const previewEl = form.querySelector(
        action === 'plate-custom-dim-input' ? '[data-plate-dim-preview]' : '[data-box-dim-preview]'
      );
      if (previewEl) {
        previewEl.className = `lab-text-xs ${dim.ok ? 'lab-text-sage' : 'lab-text-danger'}`;
        if (dim.ok) {
          previewEl.textContent =
            action === 'plate-custom-dim-input'
              ? `当前规格：${rows} 行 × ${cols} 列，共 ${rows * cols} 孔`
              : `当前规格：${rows} 行 × ${cols} 列，共 ${rows * cols} 个冻存槽位`;
        } else {
          previewEl.textContent = dim.errors.join('；');
        }
      }
    }
  });

  // Form Submission delegation
  rootEl.addEventListener('submit', async (event) => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const formType = form.dataset.form;
    const fd = new FormData(form);

    const parseLinkedSamples = () =>
      fd.getAll('linkedSampleKeys').map((raw) => {
        const [boxId, coord, ...rest] = String(raw).split('::');
        return { boxId, coord, label: rest.join('::') };
      });

    if (formType === 'step-observation') {
      const ok = await store.addStepObservation(
        form.dataset.scheduleId,
        form.dataset.stepId,
        String(fd.get('observationText') || '')
      );
      if (ok) form.reset();
    } else if (formType === 'new-schedule') {
      const ok = await store.createScheduleOrStep({
        mode: String(fd.get('mode') || 'new'),
        existingScheduleId: String(fd.get('existingScheduleId') || ''),
        scheduleTitle: String(fd.get('scheduleTitle') || ''),
        stepTitle: String(fd.get('stepTitle') || ''),
        scheduledDate: String(fd.get('scheduledDate') || ''),
        scheduledTime: String(fd.get('scheduledTime') || '09:00'),
        durationMinutes: fd.get('durationMinutes'),
        linkedCohortId: String(fd.get('linkedCohortId') || ''),
        linkedCageIds: fd.getAll('linkedCageIds').map(String).filter(Boolean),
        linkedSamples: parseLinkedSamples()
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-step') {
      const ok = await store.editScheduleStep(form.dataset.scheduleId, form.dataset.stepId, {
        title: String(fd.get('title') || ''),
        scheduledDate: String(fd.get('scheduledDate') || ''),
        scheduledTime: String(fd.get('scheduledTime') || '09:00'),
        durationMinutes: fd.get('durationMinutes'),
        linkedCohortId: String(fd.get('linkedCohortId') || ''),
        linkedCageIds: fd.getAll('linkedCageIds').map(String).filter(Boolean),
        linkedSamples: parseLinkedSamples()
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'complete-cage-check') {
      await store.completeCageCheck(
        form.dataset.cohortId,
        form.dataset.cageId,
        String(fd.get('note') || '')
      );
      store.setState({ modal: null });
    } else if (formType === 'edit-cage-check') {
      const ok = await store.updateCageSchedule(form.dataset.cohortId, form.dataset.cageId, {
        nextCheckAt: String(fd.get('nextCheckAt') || ''),
        checkIntervalDays: Number(fd.get('checkIntervalDays') || 3),
        checkPurpose: String(fd.get('checkPurpose') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-cohort') {
      const ok = await store.addCohortWithCage({
        name: String(fd.get('name') || ''),
        strain: String(fd.get('strain') || ''),
        modelingMethod: String(fd.get('modelingMethod') || ''),
        cageId: String(fd.get('cageId') || ''),
        cageLocation: String(fd.get('cageLocation') || ''),
        animalCount: fd.get('animalCount'),
        group: String(fd.get('group') || ''),
        nextCheckAt: String(fd.get('nextCheckAt') || ''),
        checkIntervalDays: fd.get('checkIntervalDays'),
        checkPurpose: String(fd.get('checkPurpose') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-cohort') {
      const ok = await store.updateCohortInfo(form.dataset.cohortId, {
        name: String(fd.get('name') || ''),
        strain: String(fd.get('strain') || ''),
        modelingMethod: String(fd.get('modelingMethod') || ''),
        startDate: String(fd.get('startDate') || ''),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'add-cage') {
      const ok = await store.addCageToCohort(form.dataset.cohortId, {
        cageId: String(fd.get('cageId') || ''),
        cageLocation: String(fd.get('cageLocation') || ''),
        animalCount: fd.get('animalCount'),
        group: String(fd.get('group') || ''),
        nextCheckAt: String(fd.get('nextCheckAt') || ''),
        checkIntervalDays: fd.get('checkIntervalDays'),
        checkPurpose: String(fd.get('checkPurpose') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-cage') {
      const ok = await store.updateCageInfo(form.dataset.cohortId, form.dataset.cageId, {
        label: String(fd.get('label') || ''),
        location: String(fd.get('location') || ''),
        group: String(fd.get('group') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'add-animal') {
      const ok = await store.addAnimalToCage(form.dataset.cohortId, form.dataset.cageId, {
        animalId: String(fd.get('animalId') || ''),
        earTag: String(fd.get('earTag') || ''),
        sex: String(fd.get('sex') || 'M'),
        group: String(fd.get('group') || ''),
        genotype: String(fd.get('genotype') || '待鉴定'),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-animal') {
      const ok = await store.updateAnimal(form.dataset.cohortId, form.dataset.animalId, {
        earTag: String(fd.get('earTag') || ''),
        sex: String(fd.get('sex') || 'M'),
        cageId: String(fd.get('cageId') || ''),
        group: String(fd.get('group') || ''),
        genotype: String(fd.get('genotype') || ''),
        status: String(fd.get('status') || 'alive'),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'harvest-add-custom-tissue') {
      const t = String(fd.get('customTissue') || '').trim();
      const m = store.state.modal;
      if (t && m && m.type === 'endpoint-harvest') {
        const nextTissues = m.tissues.includes(t) ? m.tissues : [...m.tissues, t];
        store.setState({ modal: { ...m, tissues: nextTissues } });
      }
    } else if (formType === 'new-plate') {
      const ok = await store.createCustomPlate({
        name: String(fd.get('name') || ''),
        assaySubtype: String(fd.get('assaySubtype') || 'qPCR'),
        rows: Number(fd.get('rows')),
        cols: Number(fd.get('cols')),
        reactionVolumeUl: Number(fd.get('reactionVolumeUl') || 20),
        overagePercent: Number(fd.get('overagePercent') || 10)
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-plate-groups') {
      const palette = ['#3F6F58', '#C27A2C', '#3B6E8C', '#78756E', '#8F4F6D', '#2D7D7A'];
      const plate = store.state.assays.find((a) => a.assayId === form.dataset.assayId);
      const oldGroups = plate?.groups || [];
      const lines = String(fd.get('groupsText') || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const groups = lines.map((line, idx) => {
        const parts = line.split(/[|｜]/).map((s) => s.trim());
        const name = parts[0] || `Group ${idx + 1}`;
        const rawColor = parts[1] || '';
        const color = /^#[0-9A-Fa-f]{3,8}$/.test(rawColor) ? rawColor : palette[idx % palette.length];
        return {
          groupId: oldGroups[idx]?.groupId || uid('grp'),
          name,
          color
        };
      });
      const ok = await store.updatePlateGroups(form.dataset.assayId, groups);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-plate-mix') {
      const lines = String(fd.get('reagentsText') || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const reagents = lines.map((line) => {
        const parts = line.split(/[|｜]/).map((s) => s.trim());
        return {
          reagentId: uid('r'),
          name: parts[0] || '试剂组分',
          perReactionUl: Number.parseFloat(parts[1] || '0') || 0,
          stockConc: parts[2] || '-',
          finalConc: parts[3] || '-'
        };
      });
      const ok = await store.updatePlateMixConfig(form.dataset.assayId, {
        reactionVolumeUl: Number(fd.get('reactionVolumeUl') || 20),
        overagePercent: Number(fd.get('overagePercent') || 10),
        reagents
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-plate-well') {
      const ok = await store.paintOrUpdateWell(form.dataset.assayId, form.dataset.coord, {
        label: String(fd.get('label') || '').trim(),
        groupId: String(fd.get('groupId') || ''),
        animalId: String(fd.get('animalId') || '') || null,
        sampleId: String(fd.get('sampleId') || '') || null,
        concentration: String(fd.get('concentration') || '').trim(),
        notes: String(fd.get('notes') || '').trim()
      });
      if (ok) store.toast(`孔位 ${form.dataset.coord} 已更新`, 'success');
    } else if (formType === 'new-gel') {
      const ok = await store.createCustomGel({
        name: String(fd.get('name') || ''),
        gelPercent: Number(fd.get('gelPercent') || 1.5),
        ladderSpec: String(fd.get('ladderSpec') || 'DL2000 DNA Marker'),
        laneCount: Number(fd.get('laneCount') || 8)
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-wb') {
      const ok = await store.createWbAssay({
        name: String(fd.get('name') || ''),
        gelType: String(fd.get('gelType') || '4-20%'),
        markerProfileId: String(fd.get('markerProfileId') || 'protein-pageruler-plus-250'),
        laneCount: Number(fd.get('laneCount') || 10),
        dualMarkers: Boolean(form.elements.dualMarkers?.checked)
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'wb-update-lanes') {
      await store.updateWbLanesFromText(form.dataset.assayId, String(fd.get('labelsText') || ''));
    } else if (formType === 'wb-add-target') {
      const ok = await store.addWbTarget(form.dataset.assayId, {
        name: String(fd.get('name') || ''),
        kda: Number(fd.get('kda')),
        kdaMax: fd.get('kdaMax') ? Number(fd.get('kdaMax')) : undefined,
        antibody: String(fd.get('antibody') || ''),
        dilution: String(fd.get('dilution') || ''),
        isLoadingControl: Boolean(form.elements.isLoadingControl?.checked)
      });
      if (ok) form.reset();
    } else if (formType === 'wb-add-cutline') {
      const ok = await store.addWbCutLine(form.dataset.assayId, Number(fd.get('kda')));
      if (ok) form.reset();
    } else if (formType === 'new-box') {
      const ok = await store.createCustomCryoBox({
        name: String(fd.get('name') || ''),
        storageZone: String(fd.get('storageZone') || '-80℃'),
        freezerName: String(fd.get('freezerName') || ''),
        shelfRack: String(fd.get('shelfRack') || ''),
        freezerLocation: String(fd.get('freezerLocation') || ''),
        rows: Number(fd.get('rows')),
        cols: Number(fd.get('cols')),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-box') {
      const ok = await store.updateCryoBoxInfo(form.dataset.boxId, {
        name: String(fd.get('name') || ''),
        storageZone: String(fd.get('storageZone') || '-80℃'),
        freezerName: String(fd.get('freezerName') || ''),
        shelfRack: String(fd.get('shelfRack') || ''),
        freezerLocation: String(fd.get('freezerLocation') || ''),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-breeding' || formType === 'edit-breeding') {
      const payload = {
        name: String(fd.get('name') || ''),
        strain: String(fd.get('strain') || ''),
        fatherEarTag: String(fd.get('fatherEarTag') || ''),
        fatherGenotype: String(fd.get('fatherGenotype') || ''),
        motherEarTag: String(fd.get('motherEarTag') || ''),
        motherGenotype: String(fd.get('motherGenotype') || ''),
        cageLabel: String(fd.get('cageLabel') || ''),
        pairedDate: String(fd.get('pairedDate') || ''),
        cohortId: String(fd.get('cohortId') || '') || null,
        tailSnipDays: Number(fd.get('tailSnipDays') || 14),
        weanDays: Number(fd.get('weanDays') || 21),
        status: String(fd.get('status') || 'active'),
        notes: String(fd.get('notes') || '')
      };
      const ok =
        formType === 'edit-breeding'
          ? await store.updateBreeding(form.dataset.breedingId, payload)
          : await store.addBreeding(payload);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'add-litter') {
      const ok = await store.addBreedingLitter(form.dataset.breedingId, {
        dob: String(fd.get('dob') || ''),
        bornCount: Number(fd.get('bornCount') || 0),
        aliveCount: Number(fd.get('aliveCount') || 0),
        autoCreateSchedule: Boolean(form.elements.autoCreateSchedule?.checked),
        notes: String(fd.get('notes') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'wean-litter') {
      const ok = await store.weanBreedingLitter(form.dataset.breedingId, form.dataset.litterId, {
        targetCohortId: String(fd.get('targetCohortId') || ''),
        maleCount: Number(fd.get('maleCount') || 0),
        femaleCount: Number(fd.get('femaleCount') || 0),
        earTagPrefix: String(fd.get('earTagPrefix') || ''),
        maleCageId: String(fd.get('maleCageId') || ''),
        femaleCageId: String(fd.get('femaleCageId') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'batch-weight') {
      const date = String(fd.get('date') || toLocalDateString(new Date()));
      const entries = [];
      for (const inp of form.querySelectorAll('[data-weight-animal-id]')) {
        if (String(inp.value || '').trim() !== '') {
          entries.push({ animalId: inp.dataset.weightAnimalId, grams: Number(inp.value) });
        }
      }
      const ok = await store.recordCageWeights(form.dataset.cohortId, date, entries);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'animal-add-weight') {
      await store.addAnimalWeight(form.dataset.cohortId, form.dataset.animalId, {
        date: String(fd.get('date') || toLocalDateString(new Date())),
        grams: Number(fd.get('grams') || 0),
        note: String(fd.get('note') || '')
      });
    } else if (formType === 'new-project' || formType === 'edit-project') {
      const payload = {
        name: String(fd.get('name') || ''),
        status: String(fd.get('status') || 'active'),
        description: String(fd.get('description') || '')
      };
      const ok =
        formType === 'edit-project'
          ? await store.updateProject(form.dataset.projectId, payload)
          : await store.addProject(payload);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-eln-entry' || formType === 'edit-eln-entry') {
      const tags = String(fd.get('tags') || '')
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        title: String(fd.get('title') || ''),
        date: String(fd.get('date') || toLocalDateString(new Date())),
        purpose: String(fd.get('purpose') || ''),
        methods: String(fd.get('methods') || ''),
        results: String(fd.get('results') || ''),
        conclusion: String(fd.get('conclusion') || ''),
        tags,
        linkedCohortIds: fd.getAll('linkedCohortIds').map(String),
        linkedBreedingIds: fd.getAll('linkedBreedingIds').map(String),
        linkedAssayIds: fd.getAll('linkedAssayIds').map(String),
        linkedScheduleIds: fd.getAll('linkedScheduleIds').map(String)
      };
      const ok =
        formType === 'edit-eln-entry'
          ? await store.updateProjectEntry(form.dataset.projectId, form.dataset.entryId, payload)
          : await store.addProjectEntry(form.dataset.projectId, payload);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'export-eln-report') {
      const format = event.submitter?.value || fd.get('format') || 'html';
      const scope = String(fd.get('scope') || 'range');
      const projectId = String(fd.get('projectId') || store.state.selectedProjectId || '');
      const dateFrom = String(fd.get('dateFrom') || '');
      const dateTo = String(fd.get('dateTo') || '');
      const customSummary = String(fd.get('customSummary') || '');
      store.setState({ elnDateFrom: dateFrom, elnDateTo: dateTo });
      if (format === 'md') {
        triggerElnMarkdownExport({ state: store.state, scope, projectId, dateFrom, dateTo, customSummary });
        store.toast('已导出 Markdown 汇总报告', 'success');
      } else {
        await triggerElnHtmlExport({
          state: store.state,
          adapter: store.adapter,
          scope,
          projectId,
          dateFrom,
          dateTo,
          customSummary
        });
        store.toast('已导出可打印 HTML/PDF 汇总报告', 'success');
      }
      store.setState({ modal: null });
    } else if (formType === 'new-reagent' || formType === 'edit-reagent') {
      const payload = {
        name: String(fd.get('name') || ''),
        category: String(fd.get('category') || 'primary_ab'),
        targetProtein: String(fd.get('targetProtein') || ''),
        expectedKda: fd.get('expectedKda') ? Number(fd.get('expectedKda')) : null,
        hostSpecies: String(fd.get('hostSpecies') || ''),
        brand: String(fd.get('brand') || ''),
        catalogNo: String(fd.get('catalogNo') || ''),
        dilution: String(fd.get('dilution') || ''),
        concentration: String(fd.get('concentration') || ''),
        sequence: String(fd.get('sequence') || ''),
        storageZone: String(fd.get('storageZone') || '-20℃'),
        locationNote: String(fd.get('locationNote') || ''),
        stockStatus: String(fd.get('stockStatus') || 'ok'),
        linkedBoxId: String(fd.get('linkedBoxId') || '') || null,
        linkedCoord: String(fd.get('linkedCoord') || ''),
        notes: String(fd.get('notes') || '')
      };
      const ok =
        formType === 'edit-reagent'
          ? await store.updateReagent(form.dataset.reagentId, payload)
          : await store.addReagent(payload);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-cryo-slot') {
      const animalSelect = form.elements.animalId;
      const cohortId = animalSelect?.selectedOptions?.[0]?.dataset?.cohortId || null;
      await store.updateCryoSlot(form.dataset.boxId, form.dataset.coord, {
        label: String(fd.get('label') || ''),
        tissueType: String(fd.get('tissueType') || ''),
        animalId: String(fd.get('animalId') || ''),
        cohortId,
        harvestDate: String(fd.get('harvestDate') || ''),
        color: String(fd.get('color') || '#3F6F58'),
        notes: String(fd.get('notes') || '')
      });
    } else if (formType === 'apply-sop') {
      const ok = await store.applySopTemplate(form.dataset.templateId, {
        title: String(fd.get('title') || ''),
        startDate: String(fd.get('startDate') || ''),
        linkedCohortId: String(fd.get('linkedCohortId') || '') || null
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-template') {
      const ok = await store.addTemplate({
        name: String(fd.get('name') || ''),
        category: String(fd.get('category') || ''),
        description: String(fd.get('description') || ''),
        stepsText: String(fd.get('stepsText') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-template') {
      const ok = await store.updateTemplate(form.dataset.templateId, {
        name: String(fd.get('name') || ''),
        category: String(fd.get('category') || ''),
        description: String(fd.get('description') || ''),
        stepsText: String(fd.get('stepsText') || '')
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-recipe' || formType === 'edit-recipe') {
      const rawLines = String(fd.get('componentsText') || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const components = rawLines.map((line) => {
        const parts = line.split('|').map((s) => s.trim());
        return {
          name: parts[0] || '组分',
          amount: Number.parseFloat(parts[1] || '0') || 0,
          unit: parts[2] || 'mL',
          concentrationNote: parts[3] || ''
        };
      });
      const payload = {
        name: String(fd.get('name') || ''),
        category: String(fd.get('category') || ''),
        baseVolumeMl: Number(fd.get('baseVolumeMl') || 100),
        ph: String(fd.get('ph') || ''),
        storage: String(fd.get('storage') || ''),
        benchTip: String(fd.get('benchTip') || ''),
        components
      };
      const ok =
        formType === 'edit-recipe'
          ? await store.updateRecipe(form.dataset.recipeId, payload)
          : await store.addRecipe(payload);
      if (ok) store.setState({ modal: null });
    } else if (formType === 'save-google-client-id') {
      store.saveGoogleCredentials({
        clientId: String(fd.get('clientId') || ''),
        clientSecret: String(fd.get('clientSecret') || '')
      });
    } else if (formType === 'android-oauth-manual-callback') {
      await store.completeManualOAuthCallback(String(fd.get('callbackUrl') || ''));
    } else if (formType === 'save-notification-prefs') {
      await store.saveNotificationPrefs({
        enabled: true,
        timerAlerts: Boolean(form.elements.timerAlerts?.checked),
        cageAlerts: Boolean(form.elements.cageAlerts?.checked),
        cageReminderTime: String(fd.get('cageReminderTime') || '09:00')
      });
    } else if (formType === 'gelnote-add-text') {
      const text = String(fd.get('text') || '').trim();
      const assayId = form.dataset.assayId;
      const point = store.state.modal?.point || { x: 40, y: 40 };
      if (!text) return;
      await store.saveGelAssay(assayId, (gel) => {
        if (!gel.gelNote) return;
        gel.gelNote.annotations = [
          ...(gel.gelNote.annotations || []),
          {
            id: uid('ann'),
            kind: 'text',
            start: point,
            text,
            visible: true,
            style: { autoColor: true, fontSize: 0.024, halo: true, align: 'left' }
          }
        ];
        updateGelSidecar(gel);
      });
      store.setState({ modal: null });
      store.toast(`已添加文字标注「${text}」`, 'success');
    }
  });

  // Global shortcuts (⌘K / Ctrl+K) & Command Palette / Modal keyboard navigation
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (store.state.commandPaletteOpen) {
        store.closeCommandPalette();
      } else {
        store.openCommandPalette();
        requestAnimationFrame(() => rootEl.querySelector('[data-action="cmd-search-input"]')?.focus());
      }
      return;
    }

    if (store.state.commandPaletteOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        store.closeCommandPalette();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
        const items = filterSearchItems(
          buildSearchItems(store.state),
          store.state.commandQuery || '',
          store.state.commandCategory || 'all'
        );
        if (items.length === 0) return;
        event.preventDefault();
        if (event.key === 'ArrowDown') {
          store.state.commandActiveIndex = (Number(store.state.commandActiveIndex || 0) + 1) % items.length;
        } else if (event.key === 'ArrowUp') {
          store.state.commandActiveIndex =
            (Number(store.state.commandActiveIndex || 0) - 1 + items.length) % items.length;
        } else {
          const hit = items[Math.max(0, Math.min(items.length - 1, Number(store.state.commandActiveIndex || 0)))];
          store.executeCommandItem(hit);
          return;
        }
        const resultsEl = rootEl.querySelector('#lab-cmd-results');
        if (resultsEl) {
          resultsEl.innerHTML = renderCommandResultsHtml(items, store.state.commandActiveIndex);
          resultsEl.querySelector('.lab-cmd-item.is-active')?.scrollIntoView?.({ block: 'nearest' });
        }
        return;
      }
    }

    if (event.key !== 'Escape') return;
    if (store.state.modal) {
      store.setState({ modal: null });
    } else if (store.state.plateBenchMode) {
      store.setState({ plateBenchMode: false });
    }
  });

  // Auto-refresh from shared disk when Desktop window regains focus (external MCP updates)
  const handleFocusReload = () => {
    if (store.state.ready && store.state.backendInfo?.backend === 'tauri-fs') {
      void store.refreshFromDisk({ quiet: true });
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleFocusReload);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handleFocusReload();
  });

  render();
  store.init().catch((err) => {
    rootEl.innerHTML = `<div class="lab-app"><div class="lab-main"><div class="lab-card">初始化失败：${escapeHtml((err?.message || String(err)))}</div></div></div>`;
  });

  return store;
}

if (typeof document !== 'undefined') {
  const bootstrap = () => {
    const el = document.getElementById('app');
    if (el && !el.dataset.labMounted) {
      el.dataset.labMounted = 'true';
      window.__LAB_STORE__ = mountLabApp(el);
    }
    try {
      if (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        typeof location !== 'undefined' &&
        (location.protocol === 'https:' ||
          location.hostname === 'localhost' ||
          location.hostname === '127.0.0.1')
      ) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      }
    } catch (_err) {
      // Ignore SecurityError inside opaque-origin sandboxed iframes
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
}
