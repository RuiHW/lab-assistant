import { addDaysToDateString, shiftMonthDate, toLocalDateString } from '../../../shared/src/index.js';
import { triggerBlobDownload } from '../utils/export.js';
import { clearGelRuntime } from '../components/GelAnnotator.js';
import { clearCrisprRuntime } from '../components/CrisprQcWorkbench.js';
import { clearWbRuntime } from '../components/WbWorkbench.js';
import { clearQpcrDrafts } from '../components/QpcrWorkbench.js';
import {
  triggerWeightChartPngExport,
  triggerWeightChartSvgExport,
  triggerWeightCsvExport
} from '../components/WeightTracker.js';
import {
  triggerElnHtmlExport,
  triggerElnMarkdownExport
} from '../tabs/NotebookTab.js';
import {
  buildSearchItems,
  filterSearchItems
} from '../components/CommandPalette.js';
import { readAnimalDetailDraft } from '../tabs/AnimalsTab.js';
import {
  getCryoPhotoDraft,
  resetCryoPhotoDraft,
  setCryoPhotoDraft
} from '../components/CryoPhotoImport.js';
import {
  applyBatchFindReplace,
  applyBatchTissueType,
  createCryoBatchDraft
} from '../utils/cryo-batch.js';
import {
  clearVisionConfig,
  loadVisionConfig,
  recognizeCryoboxPhoto
} from '../utils/vision-ai.js';
import { isDarkTheme } from '../utils/themes.js';

export async function handleGeneralClick(ctx, action, actionEl) {
  const { rootEl, store, render } = ctx;

  switch (action) {
      case 'switch-tab':
        store.setActiveTab(actionEl.dataset.tab);
        break;
      case 'toggle-theme':
        store.toggleTheme();
        break;
      case 'open-theme-modal':
        store.setState({ modal: { type: 'settings', section: 'appearance', mobileDetail: true } });
        break;
      case 'select-theme':
        store.setTheme(actionEl.dataset.themeId);
        break;
      case 'toggle-today-schedules':
        store.setState({ todaySchedulesExpanded: !store.state.todaySchedulesExpanded });
        break;
      case 'toggle-today-archived-schedules':
        store.setState({ todayArchivedSchedulesExpanded: !store.state.todayArchivedSchedulesExpanded });
        break;
      case 'toggle-sidebar':
        store.toggleSidebar();
        break;
      case 'toggle-cage-expand': {
        const cageId = actionEl.dataset.cageId;
        if (cageId) {
          const prev = store.state.expandedCageIds || {};
          store.setState({ expandedCageIds: { ...prev, [cageId]: !prev[cageId] } });
        }
        break;
      }
      case 'clear-vision-ai-config':
        clearVisionConfig();
        store.toast('已清除本机视觉 AI API Key', 'info');
        store.setState({ modal: { ...(store.state.modal || {}), type: 'settings', rev: Date.now() } });
        break;
      case 'open-cryo-photo-modal': {
        const mode = actionEl.dataset.mode === 'append' ? 'append' : 'new';
        const targetBox = mode === 'append'
          ? (store.state.biobank || []).find((b) => b.boxId === (actionEl.dataset.boxId || store.state.selectedBoxId)) || null
          : null;
        resetCryoPhotoDraft({ mode, targetBox });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      }
      case 'cryo-photo-enter-manual':
        setCryoPhotoDraft({ manualStage: true, error: '' });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      case 'cryo-photo-toggle-ai-config': {
        const draft = getCryoPhotoDraft();
        setCryoPhotoDraft({ showAiConfig: !draft.showAiConfig });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      }
      case 'cryo-photo-toggle-zoom': {
        const draft = getCryoPhotoDraft();
        setCryoPhotoDraft({ photoZoomed: !draft.photoZoomed });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      }
      case 'cryo-photo-view-tab':
        setCryoPhotoDraft({ viewTab: actionEl.dataset.tab === 'table' ? 'table' : 'grid' });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      case 'cryo-photo-select-cell':
        setCryoPhotoDraft({ selectedCoord: actionEl.dataset.coord || 'A1' });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      case 'cryo-photo-clear-cell': {
        const coord = actionEl.dataset.coord || getCryoPhotoDraft().selectedCoord || 'A1';
        const nextSlots = { ...(getCryoPhotoDraft().slots || {}) };
        delete nextSlots[coord];
        setCryoPhotoDraft({ slots: nextSlots });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        break;
      }
      case 'cryo-photo-find-replace': {
        const draft = getCryoPhotoDraft();
        if (!String(draft.findText || '')) {
          store.toast('请输入要查找的文字', 'info');
          break;
        }
        const { nextSlots, replacedCount } = applyBatchFindReplace(draft.slots || {}, {
          findText: draft.findText,
          replaceText: draft.replaceText,
          fields: ['label', 'tissueType', 'animalId', 'notes']
        });
        setCryoPhotoDraft({ slots: nextSlots });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        store.toast(replacedCount > 0 ? `已替换 ${replacedCount} 行` : '未找到匹配内容', replacedCount > 0 ? 'success' : 'info');
        break;
      }
      case 'cryo-photo-batch-tissue': {
        const draft = getCryoPhotoDraft();
        const nextType = String(draft.batchTissueType || '').trim();
        if (!nextType) {
          store.toast('请输入目标组织 / 样本类型', 'info');
          break;
        }
        const { nextSlots, updatedCount } = applyBatchTissueType(draft.slots || {}, {
          tissueType: nextType
        });
        setCryoPhotoDraft({ slots: nextSlots });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        store.toast(updatedCount > 0 ? `已统一更新 ${updatedCount} 行类型` : '全部行已是该类型', updatedCount > 0 ? 'success' : 'info');
        break;
      }
      case 'cryo-photo-run-ai': {
        const draft = getCryoPhotoDraft();
        setCryoPhotoDraft({ recognizing: true, error: '' });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        const cfg = loadVisionConfig();
        const res = await recognizeCryoboxPhoto({
          base64Jpeg: draft.base64Jpeg,
          config: cfg,
          mode: draft.mode,
          rows: Number(draft.rows || 9),
          cols: Number(draft.cols || 9),
          existingBoxName: draft.boxName || ''
        });
        if (!res.ok) {
          setCryoPhotoDraft({ recognizing: false, error: res.error || '识别失败' });
          store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
          store.toast(res.error || 'AI 识别失败，可直接使用右侧网格手动对照录入', 'error');
        } else {
          const cur = getCryoPhotoDraft();
          const firstCoord = Object.keys(res.slots || {})[0] || cur.selectedCoord || 'A1';
          setCryoPhotoDraft({
            recognizing: false,
            error: '',
            usedAi: true,
            recognizedCount: res.count,
            boxName: cur.mode === 'new' ? (res.boxName || cur.boxName) : cur.boxName,
            storageZone: cur.mode === 'new' ? (res.storageZone || cur.storageZone) : cur.storageZone,
            freezerName: cur.mode === 'new' ? (res.freezerName || cur.freezerName) : cur.freezerName,
            shelfRack: cur.mode === 'new' ? (res.shelfRack || cur.shelfRack) : cur.shelfRack,
            rows: cur.mode === 'new' ? (res.rows || cur.rows) : cur.rows,
            cols: cur.mode === 'new' ? (res.cols || cur.cols) : cur.cols,
            notes: res.notes || cur.notes,
            slots: res.slots || {},
            selectedCoord: firstCoord
          });
          store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
          store.toast(`AI 已识别 ${res.count} 个槽位，请核对后点击「确认导入」`, 'success');
        }
        break;
      }
      case 'cryo-photo-commit': {
        const draft = getCryoPhotoDraft();
        const ok = await store.commitCryoPhotoImport(draft);
        if (ok) {
          resetCryoPhotoDraft();
          store.setState({ modal: null });
        }
        break;
      }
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
        store.setState({
          biobankViewMode: actionEl.dataset.mode === 'grid' ? 'grid' : 'spatial',
          cryoBoxDisplayMode: 'grid',
          cryoBatchDraft: null
        });
        break;
      case 'set-biobank-zone-filter':
        store.setState({ biobankZoneFilter: actionEl.dataset.zone || 'all' });
        break;
      case 'open-spatial-box':
        store.setState({
          biobankViewMode: 'grid',
          cryoBoxDisplayMode: 'grid',
          cryoBatchDraft: null,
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
      case 'open-settings-modal': {
        const sec = actionEl.dataset.section || '';
        store.setState({
          modal: {
            type: 'settings',
            section: sec || 'appearance',
            mobileDetail: Boolean(sec)
          }
        });
        break;
      }
      case 'settings-select-section': {
        const sec = actionEl.dataset.section || 'appearance';
        store.setState({
          modal: {
            ...(store.state.modal || {}),
            type: 'settings',
            section: sec,
            mobileDetail: true,
            recordingShortcutId: null
          }
        });
        break;
      }
      case 'settings-mobile-back':
        store.setState({
          modal: {
            ...(store.state.modal || {}),
            type: 'settings',
            mobileDetail: false,
            recordingShortcutId: null
          }
        });
        break;
      case 'shortcut-record':
        store.setState({
          modal: {
            ...(store.state.modal || {}),
            type: 'settings',
            recordingShortcutId: actionEl.dataset.shortcutId || null
          }
        });
        break;
      case 'shortcut-cancel-record':
        store.setState({
          modal: {
            ...(store.state.modal || {}),
            type: 'settings',
            recordingShortcutId: null
          }
        });
        break;
      case 'shortcut-reset-all':
        store.resetAllShortcuts();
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
        store.setState({
          todaySelectedDate: actionEl.dataset.date || null,
          todayCalendarCursor: actionEl.dataset.date || store.state.todayCalendarCursor
        });
        break;
      case 'today-cal-mode':
        store.setState({ todayCalendarMode: actionEl.dataset.mode === 'week' ? 'week' : 'month' });
        break;
      case 'today-cal-nav': {
        const dir = actionEl.dataset.dir || 'today';
        const todayStr = toLocalDateString(new Date());
        if (dir === 'today') {
          store.setState({ todaySelectedDate: todayStr, todayCalendarCursor: todayStr });
        } else {
          const delta = dir === 'prev' ? -1 : 1;
          const cursor = store.state.todayCalendarCursor || store.state.todaySelectedDate || todayStr;
          const mode = store.state.todayCalendarMode === 'week' ? 'week' : 'month';
          const nextCursor =
            mode === 'week'
              ? addDaysToDateString(cursor, delta * 7)
              : shiftMonthDate(cursor, delta);
          store.setState({ todayCalendarCursor: nextCursor });
        }
        break;
      }
      case 'today-cal-filter': {
        const f = actionEl.dataset.filter || 'all';
        store.setState({
          todayCalendarFilter: ['all', 'step', 'cage_check', 'breeding_milestone'].includes(f) ? f : 'all'
        });
        break;
      }
      case 'open-new-schedule-modal':
        store.setState({
          modal: {
            type: 'new-schedule',
            scheduleId: actionEl.dataset.scheduleId || '',
            defaultDate: actionEl.dataset.date || '',
            defaultEndDate: actionEl.dataset.endDate || ''
          }
        });
        break;
      case 'open-edit-schedule-modal':
        store.setState({
          modal: {
            type: 'edit-schedule',
            scheduleId: actionEl.dataset.scheduleId
          }
        });
        break;
      case 'toggle-schedule-archived': {
        const schedId = actionEl.dataset.scheduleId;
        const archived = actionEl.dataset.archived === 'true';
        const ok = await store.toggleScheduleArchived(schedId, archived);
        if (ok && store.state.modal?.type === 'edit-schedule') {
          store.setState({ modal: null });
        }
        break;
      }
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
      case 'set-animals-subtab':
        store.setState({ animalsSubTab: actionEl.dataset.subtab || 'hub' });
        break;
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
      case 'animal-delete-weight': {
        const draft = readAnimalDetailDraft(rootEl);
        await store.deleteAnimalWeight(
          actionEl.dataset.cohortId,
          actionEl.dataset.animalId,
          Number(actionEl.dataset.weightIndex)
        );
        if (store.state.modal?.type === 'animal-detail') {
          store.setState({ modal: { ...store.state.modal, draft: draft || store.state.modal.draft } });
        }
        break;
      }
      case 'weight-group-by':
        store.setState({ weightGroupBy: actionEl.dataset.groupBy === 'genotype' ? 'genotype' : 'group' });
        break;
      case 'weight-export-svg': {
        const cohort = store.state.cohorts.find((c) => c.cohortId === actionEl.dataset.cohortId);
        if (cohort) triggerWeightChartSvgExport(cohort, store.state.weightGroupBy, isDarkTheme(store.state.theme));
        break;
      }
      case 'weight-export-png': {
        const cohort = store.state.cohorts.find((c) => c.cohortId === actionEl.dataset.cohortId);
        if (cohort) {
          try {
            await triggerWeightChartPngExport(cohort, store.state.weightGroupBy, isDarkTheme(store.state.theme));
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
        store.setState({ biobankSubTab: actionEl.dataset.subtab || 'hub' });
        break;
      case 'set-cryobox-display-mode': {
        const mode = actionEl.dataset.mode === 'table' ? 'table' : 'grid';
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        store.setState({
          cryoBoxDisplayMode: mode,
          boxMultiSelectMode: mode === 'table' ? false : store.state.boxMultiSelectMode,
          cryoBatchDraft:
            mode === 'table' && box
              ? store.state.cryoBatchDraft?.boxId === box.boxId
                ? store.state.cryoBatchDraft
                : createCryoBatchDraft(box)
              : store.state.cryoBatchDraft
        });
        break;
      }
      case 'cryo-table-find-replace': {
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        if (!box) break;
        const draft = store.state.cryoBatchDraft?.boxId === box.boxId
          ? store.state.cryoBatchDraft
          : createCryoBatchDraft(box);
        if (!String(draft.findText || '')) {
          store.toast('请输入要查找的文字', 'info');
          break;
        }
        const query = (store.state.boxSearchQuery || '').trim().toLowerCase();
        const coords = query
          ? Object.entries(draft.rows || {})
              .filter(([coord, row]) => {
                const hay = `${coord} ${row.label || ''} ${row.animalId || ''} ${row.tissueType || ''} ${row.notes || ''}`.toLowerCase();
                return hay.includes(query);
              })
              .map(([coord]) => coord)
          : null;
        const { nextSlots, replacedCount } = applyBatchFindReplace(draft.rows || {}, {
          findText: draft.findText,
          replaceText: draft.replaceText,
          coords,
          fields: ['label', 'tissueType', 'animalId', 'notes']
        });
        store.setState({
          cryoBatchDraft: {
            ...draft,
            rows: nextSlots,
            dirty: draft.dirty || replacedCount > 0
          }
        });
        store.toast(replacedCount > 0 ? `已替换 ${replacedCount} 行` : '未找到匹配内容', replacedCount > 0 ? 'success' : 'info');
        break;
      }
      case 'cryo-table-batch-tissue': {
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        if (!box) break;
        const draft = store.state.cryoBatchDraft?.boxId === box.boxId
          ? store.state.cryoBatchDraft
          : createCryoBatchDraft(box);
        const nextType = String(draft.batchTissueType || '').trim();
        if (!nextType) {
          store.toast('请输入目标组织 / 样本类型', 'info');
          break;
        }
        const query = (store.state.boxSearchQuery || '').trim().toLowerCase();
        const coords = query
          ? Object.entries(draft.rows || {})
              .filter(([coord, row]) => {
                const hay = `${coord} ${row.label || ''} ${row.animalId || ''} ${row.tissueType || ''} ${row.notes || ''}`.toLowerCase();
                return hay.includes(query);
              })
              .map(([coord]) => coord)
          : null;
        const { nextSlots, updatedCount } = applyBatchTissueType(draft.rows || {}, {
          tissueType: nextType,
          coords
        });
        store.setState({
          cryoBatchDraft: {
            ...draft,
            rows: nextSlots,
            dirty: draft.dirty || updatedCount > 0
          }
        });
        store.toast(updatedCount > 0 ? `已统一更新 ${updatedCount} 行类型` : '全部行已是该类型', updatedCount > 0 ? 'success' : 'info');
        break;
      }
      case 'cryo-table-remove-row': {
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        const coord = actionEl.dataset.coord;
        if (!box || !coord) break;
        const draft = store.state.cryoBatchDraft?.boxId === box.boxId
          ? store.state.cryoBatchDraft
          : createCryoBatchDraft(box);
        const nextRows = { ...(draft.rows || {}) };
        delete nextRows[coord];
        const removed = Array.from(new Set([...(draft.removed || []), coord]));
        store.setState({
          cryoBatchDraft: {
            ...draft,
            rows: nextRows,
            removed,
            dirty: true
          }
        });
        break;
      }
      case 'cryo-table-save-all': {
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        if (!box) break;
        const draft = store.state.cryoBatchDraft?.boxId === box.boxId
          ? store.state.cryoBatchDraft
          : createCryoBatchDraft(box);
        await store.batchSaveCryoSlots(box.boxId, draft.rows, draft.removed);
        break;
      }
      case 'cryo-table-discard': {
        const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
        store.setState({ cryoBatchDraft: box ? createCryoBatchDraft(box) : null });
        store.toast('已放弃未保存改动', 'info');
        break;
      }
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
        triggerBlobDownload(`lab-assistant-backup-${toLocalDateString(new Date())}.json`, JSON.stringify(bundle, null, 2), 'application/json');
        store.toast('已导出完整 JSON 备份文件', 'success');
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
      case 'drive-reset-credentials':
        store.resetGoogleCredentialsToBuiltIn();
        break;
      case 'drive-archive-conflicts':
        await store.archiveDriveConflicts();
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
        store.setState({ modal: { ...(store.state.modal || {}), type: 'settings', confirmClearAll: true } });
        break;
      case 'cancel-clear-all-inline':
        store.setState({ modal: { ...(store.state.modal || {}), type: 'settings', confirmClearAll: false } });
        break;
      case 'confirm-clear-all-submit':
        for (const a of store.state.assays) clearGelRuntime(a.assayId);
        clearWbRuntime();
        clearCrisprRuntime();
        clearQpcrDrafts();
        await store.clearAllData();
        store.setState({ modal: null });
        break;
      case 'confirm-delete': {
        const inlineTarget = {
          entityType: actionEl.dataset.entityType,
          entityId: actionEl.dataset.entityId,
          parentId: actionEl.dataset.parentId || '',
          label: actionEl.dataset.label || '所选记录'
        };
        if (store.state.modal?.type === 'animal-detail') {
          const draft = readAnimalDetailDraft(rootEl);
          store.setState({
            modal: {
              ...store.state.modal,
              ...(draft ? { draft } : {}),
              confirmDeleteInline: inlineTarget
            }
          });
        } else {
          store.setState({
            modal: {
              type: 'confirm-delete',
              ...inlineTarget
            }
          });
        }
        break;
      }
      case 'cancel-inline-delete':
        if (store.state.modal) {
          const draft = store.state.modal.type === 'animal-detail' ? readAnimalDetailDraft(rootEl) : null;
          store.setState({
            modal: {
              ...store.state.modal,
              ...(draft ? { draft } : {}),
              confirmDeleteInline: null
            }
          });
        }
        break;
      case 'confirm-delete-submit': {
        const m = store.state.modal;
        const target = m?.type === 'confirm-delete' ? m : m?.confirmDeleteInline || null;
        if (!target) break;
        if (target.entityType === 'assays') clearGelRuntime(target.entityId);
        await store.deleteEntityConfirmed(target);
        store.setState({ modal: null });
        break;
      }
    default:
      return false;
  }
  return true;
}
