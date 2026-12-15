import {
  getCageCheckStatus,
  toLocalDateString,
  validateGridDimensions
} from '../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  buildGelNoteResultSidecar,
  defaultLabelPoint,
  distance,
  projectOnLane,
  relabelBands,
  sideAnchorOnLane
} from '../../gelnote-core/src/index.js';
import { LabStore } from './state/store.js';
import { escapeHtml, formatTimeClock, uid } from './utils/dom.js';
import { iconHtml } from './components/Icons.js';
import { renderModalShell } from './components/Modal.js';
import {
  applyGelGeometryOp,
  createSyntheticGelMediaRecord,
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
import { renderSettingsModal } from './components/SettingsModal.js';
import { computeCountdownInfo, renderTodayTab } from './tabs/TodayTab.js';
import { renderAnimalsModal, renderAnimalsTab } from './tabs/AnimalsTab.js';
import { renderMolecularModal, renderMolecularTab } from './tabs/MolecularTab.js';
import { renderBiobankModal, renderBiobankTab } from './tabs/BiobankTab.js';

const TABS = [
  { id: 'today', label: '今天', icon: 'today' },
  { id: 'animals', label: '动物', icon: 'animals' },
  { id: 'molecular', label: '分子', icon: 'molecular' },
  { id: 'biobank', label: '样本库', icon: 'biobank' }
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
    renderAnimalsModal(state) ||
    renderMolecularModal(state) ||
    renderBiobankModal(state) ||
    ''
  );
}

function renderAppShell(state) {
  if (!state.ready) {
    return `
      <div class="lab-app">
        <div class="lab-main" style="text-align: center; padding-top: 80px;">
          <div class="lab-title-md">正在加载个人湿实验工作台…</div>
          <p class="lab-help-text">初始化本地离线存储与演示数据</p>
        </div>
      </div>
    `;
  }

  const dueCount = countDueCages(state);
  const ds = state.driveStatus || {};
  const driveBadgeClass = ds.authorized
    ? ds.syncing
      ? 'lab-badge--amber'
      : 'lab-badge--sage'
    : ds.configured
      ? 'lab-badge--amber'
      : 'lab-badge--neutral';
  const driveBadgeText = ds.authorized
    ? ds.syncing
      ? 'Drive 同步中…'
      : ds.pendingCount > 0
        ? `Drive 待推 (${ds.pendingCount})`
        : 'Drive 已同步'
    : ds.configured
      ? 'Drive 待授权'
      : 'Drive 未配置';

  const tabHtml =
    state.activeTab === 'today'
      ? renderTodayTab(state)
      : state.activeTab === 'animals'
        ? renderAnimalsTab(state)
        : state.activeTab === 'molecular'
          ? renderMolecularTab(state)
          : renderBiobankTab(state);

  return `
    <div class="lab-app">
      <header class="lab-header">
        <div class="lab-header-inner">
          <div class="lab-brand">
            <span class="lab-brand-mark">${iconHtml('flask', 'w-5 h-5')}</span>
            <div>
              <h1 class="lab-brand-title">湿实验科学助手</h1>
              <div class="lab-brand-sub">离线优先 · 动物 → 冻存 → 孔板/胶图全链路溯源</div>
            </div>
          </div>

          <nav class="lab-nav-desktop" aria-label="主导航">
            ${TABS.map(
              (t) => `
                <button
                  type="button"
                  class="lab-tab-btn ${state.activeTab === t.id ? 'is-active' : ''}"
                  data-action="switch-tab"
                  data-tab="${t.id}"
                >
                  ${iconHtml(t.icon, 'w-4 h-4')}
                  <span>${t.label}</span>
                  ${t.id === 'animals' && dueCount > 0 ? `<span class="lab-tab-badge">${dueCount}</span>` : ''}
                </button>
              `
            ).join('')}
          </nav>

          <div class="lab-header-actions">
            <button
              type="button"
              class="lab-badge ${driveBadgeClass}"
              style="cursor: pointer; border: none;"
              data-action="open-settings-modal"
              title="配置 Google Drive Client ID 与多端同步"
            >
              ${escapeHtml(driveBadgeText)}
            </button>
            <span class="lab-badge ${state.backendInfo.persistent ? 'lab-badge--sage' : 'lab-badge--neutral'}">
              ${
                state.backendInfo.backend === 'tauri-fs'
                  ? '桌面共享目录'
                  : state.backendInfo.backend === 'capacitor-fs'
                    ? 'Android 原生存储'
                    : state.backendInfo.backend === 'indexeddb'
                      ? 'IndexedDB 离线就绪'
                      : '内存临时会话'
              }
            </span>
            <button
              type="button"
              class="lab-icon-btn"
              data-action="open-settings-modal"
              title="存储、JSON 备份与同步设置"
              aria-label="打开设置"
            >
              ${iconHtml('settings', 'w-5 h-5')}
            </button>
          </div>
        </div>
      </header>

      <main class="lab-main">
        ${tabHtml}
      </main>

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
    const selStart = activeEl && 'selectionStart' in activeEl ? activeEl.selectionStart : null;
    const selEnd = activeEl && 'selectionEnd' in activeEl ? activeEl.selectionEnd : null;

    rootEl.innerHTML = renderAppShell(store.state);

    if (
      store.state.activeTab === 'molecular' &&
      store.state.molecularSubTab === 'gel' &&
      store.state.gelViewMode !== 'virtual'
    ) {
      paintGelCanvas(rootEl, store.state, store.adapter, () => render(), gelDragState);
    }

    if (preserveKey && ['search-box-slots', 'change-recipe-volume', 'change-plate-overage'].includes(preserveKey)) {
      const nextInput = rootEl.querySelector(`[data-action="${preserveKey}"]`);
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

  // GelNote Canvas pointer drag for marker box selection
  rootEl.addEventListener('pointerdown', (event) => {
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
      case 'open-add-cage-modal':
        store.setState({ modal: { type: 'add-cage', cohortId: actionEl.dataset.cohortId } });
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
        const defaultAlive = (firstCohort?.animals || [])
          .filter((a) => a.status === 'alive')
          .slice(0, 2)
          .map((a) => a.animalId);
        store.setState({
          modal: {
            type: 'endpoint-harvest',
            cohortId: firstCohort?.cohortId || '',
            boxId: firstBox?.boxId || '',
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
      case 'clear-gel-image':
        await store.updateGelImage(actionEl.dataset.assayId, '');
        break;
      case 'write-back-all-genotypes':
        await store.writeBackGelGenotypes(actionEl.dataset.assayId);
        break;
      case 'write-back-single-lane':
        await store.writeBackGelGenotypes(actionEl.dataset.assayId, [Number(actionEl.dataset.laneNumber)]);
        break;

      // Tab 4: Biobank & Tools
      case 'set-biobank-subtab':
        store.setState({ biobankSubTab: actionEl.dataset.subtab });
        break;
      case 'open-new-box-modal':
        store.setState({ modal: { type: 'new-box', rows: 9, cols: 9 } });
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
      case 'open-apply-sop-modal':
        store.setState({ modal: { type: 'apply-sop', templateId: actionEl.dataset.templateId } });
        break;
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

      // Settings / Backup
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
      case 'gelnote-load-demo': {
        const assayId = actionEl.dataset.assayId;
        const profile =
          DEFAULT_MARKER_PROFILES.find((p) => p.id === 'profile-vazyme-dl2000-plus') ||
          DEFAULT_MARKER_PROFILES[4];
        const { record, ladderRect } = await createSyntheticGelMediaRecord(profile);
        const { imageData, ...dbRecord } = record;
        await store.adapter.putMedia(dbRecord);
        const entry = setGelRuntimeImage(assayId, record.mediaId, imageData);
        let detectedMarkerId = null;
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
          const detected = handleDetectMarkerBox(gel, ladderRect, profile.id, entry);
          detectedMarkerId = detected?.id || null;
          updateGelSidecar(gel, null, null);
        });
        store.setState({
          gelNoteProfileId: profile.id,
          gelNoteSelectedMarkerId: detectedMarkerId,
          gelNoteSelectedTarget: detectedMarkerId ? { kind: 'marker', id: detectedMarkerId } : null
        });
        store.toast('已加载示例胶图并自动识别 7/7 条 DL2000 Plus 条带', 'success');
        break;
      }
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
          store.toast('胶图像素尚未就绪，请先导入或加载示例胶图', 'info');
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
      case 'reset-demo':
        await store.resetDemo();
        store.setState({ modal: null });
        break;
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
    } else if (action === 'select-box') {
      store.setState({ selectedBoxId: target.value, selectedSlotCoord: 'A1', highlightedSlotCoords: [], boxSelectedCoords: [] });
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
        calledGenotype: target.value || ''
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
        store.toast(`胶图导入失败：${err.message}`, 'error');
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
        store.toast(`导入失败：${err.message || 'JSON 格式错误'}`, 'error');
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

    if (formType === 'step-observation') {
      const ok = await store.addStepObservation(
        form.dataset.scheduleId,
        form.dataset.stepId,
        String(fd.get('observationText') || '')
      );
      if (ok) form.reset();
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
    } else if (formType === 'new-box') {
      const ok = await store.createCustomCryoBox({
        name: String(fd.get('name') || ''),
        freezerLocation: String(fd.get('freezerLocation') || ''),
        rows: Number(fd.get('rows')),
        cols: Number(fd.get('cols')),
        notes: String(fd.get('notes') || '')
      });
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
    } else if (formType === 'new-recipe') {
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
      const ok = await store.addRecipe({
        name: String(fd.get('name') || ''),
        category: String(fd.get('category') || ''),
        baseVolumeMl: Number(fd.get('baseVolumeMl') || 100),
        ph: String(fd.get('ph') || ''),
        storage: String(fd.get('storage') || ''),
        benchTip: String(fd.get('benchTip') || ''),
        components
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'save-google-client-id') {
      store.saveGoogleCredentials({
        clientId: String(fd.get('clientId') || ''),
        clientSecret: String(fd.get('clientSecret') || '')
      });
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

  // Escape key closes modals or bench overlay
  document.addEventListener('keydown', (event) => {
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
    rootEl.innerHTML = `<div class="lab-app"><div class="lab-main"><div class="lab-card">初始化失败：${escapeHtml(err.message)}</div></div></div>`;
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
