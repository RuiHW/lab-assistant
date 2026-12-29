import {
  getCageCheckStatus,
  getCoordsInRect,
  toLocalDateString
} from '../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  buildGelNoteResultSidecar,
  distance
} from '../../gelnote-core/src/index.js';
import { LabStore, detectIsMobileViewport } from './state/store.js';
import { escapeHtml, formatTimeClock } from './utils/dom.js';
import {
  getThemeMeta,
  isDarkTheme
} from './utils/themes.js';
import {
  eventToShortcutCombo,
  matchesShortcut
} from './utils/shortcuts.js';
import { iconHtml } from './components/Icons.js';
import { renderModalShell } from './components/Modal.js';
import {
  getAllDnaMarkerProfiles,
  getGelRuntime,
  handleAddBandOnMarker,
  paintGelCanvas
} from './components/GelAnnotator.js';
import { paintWbMontageCanvas, paintWbRoiCanvas } from './components/WbWorkbench.js';
import {
  buildSearchItems,
  filterSearchItems,
  renderCommandPalette,
  renderCommandResultsHtml
} from './components/CommandPalette.js';
import { renderSettingsModal } from './components/SettingsModal.js';
import { computeCountdownInfo, renderTodayModal, renderTodayTab } from './tabs/TodayTab.js';
import { renderAnimalsModal, renderAnimalsTab } from './tabs/AnimalsTab.js';
import { renderMolecularModal, renderMolecularTab } from './tabs/MolecularTab.js';
import { renderBiobankModal, renderBiobankTab } from './tabs/BiobankTab.js';
import { renderNotebookModal, renderNotebookTab } from './tabs/NotebookTab.js';
import { bindCanvasPointerHandlers } from './handlers/canvas-pointers.js';
import { handleGeneralClick } from './handlers/click-general.js';
import { handleMolecularClick } from './handlers/click-molecular.js';
import { bindChangeAndInputHandlers } from './handlers/change-input.js';
import { bindSubmitHandlers } from './handlers/submit.js';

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
      if (st.state === 'overdue' || st.state === 'today' || st.state === 'upcoming') n += 1;
    }
  }
  return n;
}

function renderActiveModal(state) {
  if (!state.modal) return '';
  if (state.modal.type === 'settings') return renderSettingsModal(state);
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

function renderToastsHtml(state) {
  return (state.toasts || [])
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
    .join('');
}

function renderLoadingSkeletonShell() {
  return `
    <div class="lab-shell" aria-busy="true" aria-label="正在加载工作台">
      <aside class="lab-rail" aria-hidden="true">
        <div class="lab-rail-top">
          <div class="lab-skel" style="width: 34px; height: 34px; border-radius: 8px;"></div>
        </div>
        <div class="lab-rail-nav">
          ${[0, 1, 2, 3, 4].map(() => `<div class="lab-skel" style="width: 44px; height: 42px; border-radius: 8px;"></div>`).join('')}
        </div>
        <div class="lab-rail-bottom">
          <div class="lab-skel" style="width: 32px; height: 32px; border-radius: 8px;"></div>
          <div class="lab-skel" style="width: 32px; height: 32px; border-radius: 8px;"></div>
        </div>
      </aside>
      <div class="lab-workspace">
        <header class="lab-header">
          <div class="lab-header-inner">
            <div class="lab-stack-xs" style="gap: 8px;">
              <div class="lab-skel" style="width: 72px; height: 22px;"></div>
              <div class="lab-skel" style="width: 210px; height: 12px;"></div>
            </div>
            <div class="lab-row-inline" style="gap: 8px;">
              <div class="lab-skel" style="width: 90px; height: 28px; border-radius: 9999px;"></div>
              <div class="lab-skel" style="width: 68px; height: 24px; border-radius: 9999px;"></div>
              <div class="lab-skel" style="width: 32px; height: 32px; border-radius: 8px;"></div>
            </div>
          </div>
        </header>
        <main class="lab-main">
          <div class="lab-stack-lg">
            <section class="lab-card lab-stack-sm">
              <div class="lab-skel" style="width: 140px; height: 12px;"></div>
              <div class="lab-skel" style="width: 260px; height: 24px;"></div>
              <div class="lab-skel" style="width: 62%; height: 14px;"></div>
            </section>
            <div class="lab-grid-2">
              <section class="lab-card lab-stack-sm">
                <div class="lab-skel" style="width: 150px; height: 18px;"></div>
                <div class="lab-skel" style="width: 100%; height: 52px;"></div>
                <div class="lab-skel" style="width: 100%; height: 52px;"></div>
              </section>
              <section class="lab-card lab-stack-sm">
                <div class="lab-skel" style="width: 130px; height: 18px;"></div>
                <div class="lab-skel" style="width: 100%; height: 52px;"></div>
                <div class="lab-skel" style="width: 100%; height: 52px;"></div>
              </section>
            </div>
            <section class="lab-card lab-stack-sm">
              <div class="lab-skel" style="width: 180px; height: 20px;"></div>
              <div class="lab-skel" style="width: 100%; height: 220px; border-radius: 8px;"></div>
            </section>
          </div>
        </main>
      </div>
    </div>
    <div class="lab-nav-mobile" aria-hidden="true">
      ${[0, 1, 2, 3, 4].map(() => `<div class="lab-skel" style="flex: 1; height: 34px; margin: 0 4px;"></div>`).join('')}
    </div>
  `;
}

function getDrivePillState(ds = {}) {
  const conflictCount = Array.isArray(ds.conflicts) ? ds.conflicts.length : 0;
  const dotClass = ds.authorized
    ? ds.syncing
      ? 'is-amber'
      : conflictCount > 0
        ? 'is-amber'
        : 'is-sage'
    : ds.configured
      ? 'is-amber'
      : '';
  const text = ds.authorized
    ? ds.syncing
      ? '同步中…'
      : conflictCount > 0
        ? `冲突 (${conflictCount})`
        : ds.pendingCount > 0
          ? `待推 (${ds.pendingCount})`
          : '已同步'
    : ds.configured
      ? '待授权'
      : '未连接';
  return { dotClass, text };
}

function renderAppShellInner(state) {
  const themeMeta = getThemeMeta(state.theme);
  const theme = themeMeta.id;
  if (!state.ready) {
    return renderLoadingSkeletonShell();
  }

  const dueCount = countDueCages(state);
  const { dotClass: driveDotClass, text: driveBadgeText } = getDrivePillState(state.driveStatus);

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
              data-action="open-settings-modal"
              title="设置"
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
                </div>
              </div>

              <div class="lab-header-actions">
                <button
                  type="button"
                  class="lab-cmd-trigger lab-cmd-trigger--desktop"
                  data-action="open-command-palette"
                  title="全局检索"
                >
                  ${iconHtml('search', 'w-3 h-3')}
                  <span>搜索…</span>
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
                  data-section="sync"
                  title="Google Drive 同步与存储设置"
                >
                  <span class="lab-sync-dot ${driveDotClass}" data-drive-pill-dot="true"></span>
                  <span data-drive-pill-text="true">Drive ${escapeHtml(driveBadgeText)}</span>
                </button>
                <span class="lab-badge ${state.backendInfo.persistent ? 'lab-badge--neutral' : 'lab-badge--amber'}">
                  ${escapeHtml(storageShortLabel)}
                </span>
                <button
                  type="button"
                  class="lab-icon-btn"
                  data-action="open-settings-modal"
                  title="设置"
                  aria-label="打开设置"
                >
                  ${iconHtml('settings', 'w-4 h-4')}
                </button>
              </div>
            </div>
          </header>

          <main class="lab-main">
            ${tabHtml}
            <footer class="lab-footer">
              <span>Lab Assistant · 个人湿实验科学助手</span>
              <span aria-hidden="true">·</span>
              <a href="${
                typeof window !== 'undefined' &&
                (window.location?.protocol === 'http:' || window.location?.protocol === 'https:') &&
                !state.runtime?.isNative
                  ? './privacy.html'
                  : 'https://ruihw.github.io/lab-assistant/privacy.html'
              }" target="_blank" rel="noopener noreferrer">隐私政策 / Privacy Policy</a>
              <span aria-hidden="true">·</span>
              <a href="https://github.com/RuiHW/lab-assistant" target="_blank" rel="noopener noreferrer">GitHub</a>
            </footer>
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

  `;
}

export function mountLabApp(rootEl) {
  const store = new LabStore();
  let gelDragState = null;
  let gelRafId = null;
  let wbRafId = null;
  let wbRoiDragState = null;
  let wbRoiRafId = null;

  const initialMeta = getThemeMeta(store.state.theme);
  rootEl.innerHTML = `
    <div class="lab-app" data-theme="${initialMeta.id}" data-scheme="${initialMeta.scheme}">
      <div id="lab-shell-root"></div>
      <div id="lab-modal-root"></div>
      <div id="lab-cmd-root"></div>
      <div id="lab-toast-root" class="lab-toast-container" aria-live="polite"></div>
    </div>
  `;
  const appEl = rootEl.querySelector('.lab-app');
  const shellRoot = rootEl.querySelector('#lab-shell-root');
  const modalRoot = rootEl.querySelector('#lab-modal-root');
  const cmdRoot = rootEl.querySelector('#lab-cmd-root');
  const toastRoot = rootEl.querySelector('#lab-toast-root');

  const updateGelSidecar = (gel, reviewedBy = undefined, reviewedAt = undefined) => {
    if (!gel?.gelNote) return;
    const allProfiles = getAllDnaMarkerProfiles(store.state);
    const gn = gel.gelNote;
    const markers = gn.markers || [];
    const marker =
      markers.find((m) => m.id === store.state.gelNoteSelectedMarkerId) || markers[0] || null;
    const profile = marker
      ? allProfiles.find((p) => p.id === marker.profileId) || null
      : allProfiles.find((p) => p.id === store.state.gelNoteProfileId) || null;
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

  const renderToasts = () => {
    if (toastRoot) toastRoot.innerHTML = renderToastsHtml(store.state);
  };

  let lastRenderedModalRef = null;

  const renderModal = () => {
    lastRenderedModalRef = store.state.modal || null;
    if (modalRoot) modalRoot.innerHTML = renderActiveModal(store.state);
  };

  const renderCommand = () => {
    if (!cmdRoot) return;
    const activeEl = document.activeElement;
    const wasInCmd = Boolean(activeEl && cmdRoot.contains(activeEl) && activeEl.dataset?.action === 'cmd-search-input');
    const selStart = wasInCmd && 'selectionStart' in activeEl ? activeEl.selectionStart : null;
    const selEnd = wasInCmd && 'selectionEnd' in activeEl ? activeEl.selectionEnd : null;
    cmdRoot.innerHTML = renderCommandPalette(store.state);
    if (wasInCmd) {
      const nextInput = cmdRoot.querySelector('[data-action="cmd-search-input"]');
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null && typeof nextInput.setSelectionRange === 'function') {
          try { nextInput.setSelectionRange(selStart, selEnd); } catch (_err) { /* ignore */ }
        }
      }
    }
  };

  const renderShell = () => {
    const themeMeta = getThemeMeta(store.state.theme);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = themeMeta.id;
      document.documentElement.dataset.scheme = themeMeta.scheme;
    }
    if (appEl) {
      appEl.dataset.theme = themeMeta.id;
      appEl.dataset.scheme = themeMeta.scheme;
    }

    const activeEl = document.activeElement;
    const inShell = Boolean(activeEl && shellRoot && shellRoot.contains(activeEl));
    const preserveKey = inShell && activeEl?.dataset?.action ? activeEl.dataset.action : null;
    const preserveLaneIdx = activeEl?.dataset?.laneIndex ?? null;
    const preserveSample = activeEl?.dataset?.sample ?? null;
    const preserveGene = activeEl?.dataset?.gene ?? null;
    const selStart = inShell && activeEl && 'selectionStart' in activeEl ? activeEl.selectionStart : null;
    const selEnd = inShell && activeEl && 'selectionEnd' in activeEl ? activeEl.selectionEnd : null;

    if (shellRoot) {
      shellRoot.innerHTML = renderAppShellInner(store.state);
      shellRoot.querySelectorAll('input[type="checkbox"][data-indeterminate="true"]').forEach((el) => {
        el.indeterminate = true;
      });
    }

    if (store.state.activeTab === 'molecular' && store.state.molecularSubTab === 'gel') {
      if (store.state.gelCategory === 'wb') {
        if (store.state.wbViewMode === 'montage') {
          paintWbMontageCanvas(rootEl, store.state, store.adapter, () => renderShell());
        } else if (store.state.wbViewMode === 'densitometry') {
          paintWbRoiCanvas(rootEl, store.state, store.adapter, () => renderShell(), wbRoiDragState);
        }
      } else if (store.state.gelViewMode !== 'virtual') {
        paintGelCanvas(rootEl, store.state, store.adapter, () => renderShell(), gelDragState);
      }
    }

    if (
      preserveKey &&
      ['search-box-slots', 'change-recipe-volume', 'change-plate-overage', 'reagent-search', 'wb-quant-lane-group', 'qpcr-paste-input', 'qpcr-sample-group', 'qpcr-gene-eff'].includes(preserveKey)
    ) {
      const selector =
        preserveKey === 'wb-quant-lane-group' && preserveLaneIdx !== null
          ? `[data-action="${preserveKey}"][data-lane-index="${preserveLaneIdx}"]`
          : preserveKey === 'qpcr-sample-group' && preserveSample !== null
            ? `[data-action="${preserveKey}"][data-sample="${CSS.escape(preserveSample)}"]`
            : preserveKey === 'qpcr-gene-eff' && preserveGene !== null
              ? `[data-action="${preserveKey}"][data-gene="${CSS.escape(preserveGene)}"]`
              : `[data-action="${preserveKey}"]`;
      const nextInput = shellRoot?.querySelector(selector);
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null && typeof nextInput.setSelectionRange === 'function') {
          try { nextInput.setSelectionRange(selStart, selEnd); } catch (_err) { /* ignore */ }
        }
      }
    }
  };

  const isEditingFieldInModal = () => {
    if (!modalRoot || typeof document === 'undefined') return false;
    const el = document.activeElement;
    if (!el || !modalRoot.contains(el)) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(t);
    }
    return false;
  };

  const renderAll = () => {
    renderShell();
    const curModal = store.state.modal || null;
    const modalRefChanged = curModal !== lastRenderedModalRef;
    const isUnfocusedSettingsModal = curModal?.type === 'settings' && !isEditingFieldInModal();
    if (modalRefChanged || isUnfocusedSettingsModal) {
      renderModal();
    }
    renderCommand();
    renderToasts();
  };

  const scheduleGelPaint = (draftBox = null) => {
    if (gelRafId !== null) cancelAnimationFrame(gelRafId);
    gelRafId = requestAnimationFrame(() => {
      gelRafId = null;
      paintGelCanvas(rootEl, store.state, store.adapter, () => renderShell(), draftBox);
    });
  };

  const scheduleWbPaint = () => {
    if (wbRafId !== null) cancelAnimationFrame(wbRafId);
    wbRafId = requestAnimationFrame(() => {
      wbRafId = null;
      paintWbMontageCanvas(rootEl, store.state, store.adapter, () => renderShell());
    });
  };

  const scheduleWbRoiPaint = (activeDrag = null) => {
    if (wbRoiRafId !== null) cancelAnimationFrame(wbRoiRafId);
    wbRoiRafId = requestAnimationFrame(() => {
      wbRoiRafId = null;
      paintWbRoiCanvas(rootEl, store.state, store.adapter, () => renderShell(), activeDrag);
    });
  };

  const renderDrivePill = () => {
    const { dotClass, text } = getDrivePillState(store.state.driveStatus);
    const dotEl = rootEl.querySelector('[data-drive-pill-dot="true"]');
    const textEl = rootEl.querySelector('[data-drive-pill-text="true"]');
    if (dotEl) {
      dotEl.className = dotClass ? `lab-sync-dot ${dotClass}` : 'lab-sync-dot';
    }
    if (textEl) {
      textEl.textContent = `Drive ${text}`;
    }
    if (store.state.modal?.type === 'settings' && !isEditingFieldInModal()) {
      renderModal();
    }
  };

  store.subscribe((_state, channel = 'all') => {
    if (channel === 'toast') renderToasts();
    else if (channel === 'modal') renderModal();
    else if (channel === 'cmd') renderCommand();
    else if (channel === 'drive') renderDrivePill();
    else if (channel === 'shell') renderShell();
    else renderAll();
  });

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

  const ctx = {
    rootEl,
    store,
    render: renderAll,
    renderShell,
    renderModal,
    renderCommand,
    renderToasts,
    updateGelSidecar,
    getCanvasPoint,
    scheduleGelPaint,
    scheduleWbPaint,
    scheduleWbRoiPaint,
    getGelDragState: () => gelDragState,
    setGelDragState: (v) => { gelDragState = v; },
    getWbRoiDragState: () => wbRoiDragState,
    setWbRoiDragState: (v) => { wbRoiDragState = v; }
  };

  bindCanvasPointerHandlers(ctx);

  // QuantStudio 3/5 (Q3) mouse-only drag box-select for qpcr-q3-grid
  let q3DragState = null;
  let suppressNextQ3Click = false;
  const resolveActiveQpcrPlate = () => {
    const qpcrPlates = store.state.assays.filter((a) => a.type === 'plate_96' && a.assaySubtype === 'qPCR');
    return qpcrPlates.find((p) => p.assayId === store.state.selectedQpcrPlateId) || qpcrPlates[0] || null;
  };
  const clearQ3DragPreview = () => {
    rootEl.querySelectorAll('[data-grid-id="qpcr-q3-grid"].is-drag-selecting').forEach((el) => {
      el.classList.remove('is-drag-selecting');
    });
  };
  rootEl.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    const cell = event.target.closest?.('[data-grid-id="qpcr-q3-grid"][data-coord]');
    if (!cell) return;
    const plate = resolveActiveQpcrPlate();
    if (!plate) return;
    q3DragState = {
      startCoord: cell.dataset.coord,
      curCoord: cell.dataset.coord,
      rows: plate.rows,
      cols: plate.cols,
      additive: Boolean(event.ctrlKey || event.metaKey || store.state.qpcrMultiSelectMode),
      moved: false
    };
  });
  rootEl.addEventListener('pointermove', (event) => {
    if (!q3DragState || event.pointerType !== 'mouse') return;
    const targetEl = document.elementFromPoint?.(event.clientX, event.clientY) || event.target;
    const cell = targetEl?.closest?.('[data-grid-id="qpcr-q3-grid"][data-coord]');
    if (!cell) return;
    const nextCoord = cell.dataset.coord;
    if (nextCoord === q3DragState.curCoord) return;
    q3DragState.curCoord = nextCoord;
    q3DragState.moved = true;
    const rectCoords = new Set(getCoordsInRect(q3DragState.startCoord, q3DragState.curCoord, q3DragState.rows, q3DragState.cols));
    rootEl.querySelectorAll('[data-grid-id="qpcr-q3-grid"][data-coord]').forEach((el) => {
      el.classList.toggle('is-drag-selecting', rectCoords.has(el.dataset.coord));
    });
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', () => {
      if (!q3DragState) return;
      const ds = q3DragState;
      q3DragState = null;
      clearQ3DragPreview();
      if (!ds.moved) return;
      const rectCoords = getCoordsInRect(ds.startCoord, ds.curCoord, ds.rows, ds.cols);
      if (rectCoords.length <= 1) return;
      suppressNextQ3Click = true;
      const base = ds.additive ? (store.state.selectedWellCoords || []) : [];
      const merged = Array.from(new Set([...base, ...rectCoords]));
      store.setState({
        selectedWellCoords: merged,
        selectedWellCoord: ds.curCoord,
        wellSelectionAnchor: ds.startCoord
      });
    });
  }

  // Click delegation
  rootEl.addEventListener('click', async (event) => {
    // Handle grid cells first
    const cellBtn = event.target.closest('[data-grid-id][data-coord]');
    if (cellBtn) {
      const gridId = cellBtn.dataset.gridId;
      const coord = cellBtn.dataset.coord;
      const resolveActivePlate = () => {
        const allPlates = store.state.assays.filter((a) => a.type === 'plate_96');
        if (store.state.molecularSubTab === 'qpcr') {
          const qpcrPlates = allPlates.filter((p) => p.assaySubtype === 'qPCR');
          return qpcrPlates.find((p) => p.assayId === store.state.selectedQpcrPlateId) || qpcrPlates[0] || null;
        }
        const generalPlates = allPlates.filter((p) => p.assaySubtype !== 'qPCR');
        const list = store.state.plateListFilter === 'all' ? allPlates : generalPlates;
        return list.find((p) => p.assayId === store.state.selectedPlateId) || list[0] || null;
      };
      if (gridId === 'qpcr-q3-grid') {
        if (suppressNextQ3Click) {
          suppressNextQ3Click = false;
          return;
        }
        const plate = resolveActivePlate();
        if (!plate) return;
        const curList = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
          ? store.state.selectedWellCoords
          : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
        if (event.shiftKey && store.state.wellSelectionAnchor) {
          const rect = getCoordsInRect(store.state.wellSelectionAnchor, coord, plate.rows, plate.cols);
          const next = (event.ctrlKey || event.metaKey)
            ? Array.from(new Set([...curList, ...rect]))
            : rect;
          store.setState({ selectedWellCoords: next, selectedWellCoord: coord });
        } else if (event.ctrlKey || event.metaKey || store.state.qpcrMultiSelectMode) {
          const exists = curList.includes(coord);
          const next = exists ? curList.filter((c) => c !== coord) : [...curList, coord];
          store.setState({
            selectedWellCoords: next,
            selectedWellCoord: next[next.length - 1] || null,
            wellSelectionAnchor: coord
          });
        } else {
          store.setState({
            selectedWellCoords: [coord],
            selectedWellCoord: coord,
            wellSelectionAnchor: coord
          });
        }
        return;
      }
      if (gridId === 'bench-plate-grid' || gridId === 'bench-grid') {
        const activePlate = resolveActivePlate();
        if (activePlate) await store.toggleWellChecked(activePlate.assayId, coord);
        return;
      }
      if (gridId === 'plate-grid') {
        const plate = resolveActivePlate();
        if (!plate) return;
        if (store.state.platePaintGroupId) {
          const grp = plate.groups.find((g) => g.groupId === store.state.platePaintGroupId);
          const existing = plate.wells[coord];
          const patch = {
            groupId: store.state.platePaintGroupId,
            label: existing?.label || `${grp?.name || 'Group'}-${coord}`
          };
          if (plate.assaySubtype === 'qPCR') {
            patch.gene = existing?.gene || grp?.name || '';
          }
          await store.paintOrUpdateWell(plate.assayId, coord, patch);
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
          handleAddBandOnMarker(g, targetMarker.id, pt, entry, getAllDnaMarkerProfiles(store.state));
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
    if (calDragSuppressClick && actionEl.dataset.action === 'select-today-date') {
      calDragSuppressClick = false;
      return;
    }
    const action = actionEl.dataset.action;
    await Promise.all([
      handleMolecularClick(ctx, action, actionEl, event),
      handleGeneralClick(ctx, action, actionEl, event)
    ]);
  });

  // Calendar drag-to-select continuous date range (Month / Week)
  let calDragState = null;
  let calDragSuppressClick = false;
  const clearCalDragHighlight = () => {
    for (const el of rootEl.querySelectorAll('.is-drag-range')) {
      el.classList.remove('is-drag-range');
    }
  };
  const updateCalDragHighlight = (a, b) => {
    if (!a || !b) return;
    const minD = a <= b ? a : b;
    const maxD = a <= b ? b : a;
    for (const el of rootEl.querySelectorAll('[data-action="select-today-date"][data-date]')) {
      const d = el.dataset.date || '';
      el.classList.toggle('is-drag-range', Boolean(d && d >= minD && d <= maxD));
    }
  };
  rootEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || store.state.activeTab !== 'today' || store.state.modal) return;
    const cell = event.target.closest?.('[data-action="select-today-date"][data-date]');
    if (!cell || !cell.dataset.date) return;
    calDragState = {
      pointerId: event.pointerId,
      startDate: cell.dataset.date,
      currentDate: cell.dataset.date,
      moved: false
    };
  });
  rootEl.addEventListener('pointermove', (event) => {
    if (!calDragState || event.pointerId !== calDragState.pointerId) return;
    const elUnder = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(event.clientX, event.clientY)
      : event.target;
    const cell = elUnder?.closest?.('[data-action="select-today-date"][data-date]');
    if (!cell || !cell.dataset.date) return;
    if (cell.dataset.date !== calDragState.currentDate) {
      calDragState.currentDate = cell.dataset.date;
      if (calDragState.currentDate !== calDragState.startDate) {
        calDragState.moved = true;
      }
      if (calDragState.moved) {
        updateCalDragHighlight(calDragState.startDate, calDragState.currentDate);
      }
    }
  });
  const finishCalDrag = (event, cancelled = false) => {
    if (!calDragState) return;
    if (event && event.pointerId !== undefined && event.pointerId !== calDragState.pointerId) return;
    const st = calDragState;
    calDragState = null;
    clearCalDragHighlight();
    if (!cancelled && st.moved && st.startDate && st.currentDate && st.startDate !== st.currentDate) {
      const minD = st.startDate <= st.currentDate ? st.startDate : st.currentDate;
      const maxD = st.startDate <= st.currentDate ? st.currentDate : st.startDate;
      calDragSuppressClick = true;
      setTimeout(() => { calDragSuppressClick = false; }, 120);
      store.setState({
        modal: {
          type: 'new-schedule',
          scheduleId: '',
          defaultDate: minD,
          defaultEndDate: maxD
        }
      });
    }
  };
  document.addEventListener('pointerup', (e) => finishCalDrag(e, false));
  document.addEventListener('pointercancel', (e) => finishCalDrag(e, true));

  bindChangeAndInputHandlers(ctx);
  bindSubmitHandlers(ctx);

  // Sync responsive viewport mode (desktop subtabs vs mobile card hub)
  const syncViewport = () => {
    store.setViewportMode(detectIsMobileViewport());
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewport);
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 780px)') : null;
    mq?.addEventListener?.('change', syncViewport);
  }

  // Global customizable shortcuts & Command Palette / Modal keyboard navigation
  document.addEventListener('keydown', (event) => {
    if (event.isComposing) return;

    // 1. Shortcut recording capture inside Settings -> Shortcuts
    if (store.state.modal?.type === 'settings' && store.state.modal?.recordingShortcutId) {
      const recId = store.state.modal.recordingShortcutId;
      const combo = eventToShortcutCombo(event);
      if (!combo) return;
      event.preventDefault();
      const ok = store.updateShortcut(recId, { combo });
      if (ok) {
        store.setState({
          modal: { ...(store.state.modal || {}), type: 'settings', recordingShortcutId: null }
        });
      }
      return;
    }

    const sc = store.state.shortcuts || {};
    const activeEl = document.activeElement;
    const isTyping = Boolean(
      activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
    );

    if (matchesShortcut(event, sc.open_search)) {
      event.preventDefault();
      if (store.state.commandPaletteOpen) {
        store.closeCommandPalette();
      } else {
        store.openCommandPalette();
        requestAnimationFrame(() => rootEl.querySelector('[data-action="cmd-search-input"]')?.focus());
      }
      return;
    }

    if (matchesShortcut(event, sc.open_settings)) {
      event.preventDefault();
      if (store.state.modal?.type === 'settings') {
        store.setState({ modal: null });
      } else {
        store.setState({ modal: { type: 'settings', section: 'appearance', mobileDetail: false } });
      }
      return;
    }

    if (store.state.commandPaletteOpen) {
      if (event.key === 'Escape' || matchesShortcut(event, sc.navigate_back)) {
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

    if (matchesShortcut(event, sc.navigate_back)) {
      if (store.state.modal) {
        event.preventDefault();
        if (
          store.state.isMobileViewport &&
          store.state.modal.type === 'settings' &&
          store.state.modal.mobileDetail
        ) {
          store.setState({
            modal: { ...(store.state.modal || {}), type: 'settings', mobileDetail: false, recordingShortcutId: null }
          });
        } else {
          store.setState({ modal: null });
        }
        return;
      }
      if (store.state.plateBenchMode) {
        event.preventDefault();
        store.setState({ plateBenchMode: false });
        return;
      }
      if (isTyping) {
        activeEl.blur();
        return;
      }
      if (store.navigateBack()) {
        event.preventDefault();
      }
      return;
    }

    if (store.state.modal || store.state.commandPaletteOpen || isTyping) return;

    if (matchesShortcut(event, sc.new_schedule)) {
      event.preventDefault();
      store.setState({
        modal: {
          type: 'new-schedule',
          scheduleId: '',
          defaultDate: store.state.todaySelectedDate || toLocalDateString(new Date()),
          defaultEndDate: ''
        }
      });
      return;
    }

    const tabShortcutMap = [
      ['tab_today', 'today'],
      ['tab_animals', 'animals'],
      ['tab_molecular', 'molecular'],
      ['tab_biobank', 'biobank'],
      ['tab_notebook', 'notebook']
    ];
    for (const [scId, tabId] of tabShortcutMap) {
      if (matchesShortcut(event, sc[scId])) {
        event.preventDefault();
        store.setActiveTab(tabId);
        return;
      }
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

  renderAll();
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

