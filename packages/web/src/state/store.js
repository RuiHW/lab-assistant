import {
  addDaysToDateString,
  calculateBatchDilution,
  calculateDilutionItem,
  findEmptyCoords,
  formatFreezerLocation,
  instantiateSopTemplate,
  parseFreezerLocation,
  parseSopStepsText,
  planEndpointHarvest,
  planLitterWeaning,
  toLocalDateString,
  validateAssay,
  validateBreeding,
  validateCohort,
  validateCryoBox,
  validateDilution,
  validateGridDimensions,
  validateProject,
  validateReagent,
  validateRecipe,
  validateSchedule,
  validateTemplate
} from '../../../shared/src/index.js';
import {
  COLLECTIONS,
  ID_FIELDS
} from '../storage/adapter.js';
import {
  createPlatformStorageAdapter,
  requestPersistentWebStorage
} from '../platform/storage-factory.js';
import { getCapacitorPlugins } from '../platform/runtime.js';
import { hasPendingPkceSession } from '../platform/oauth-pkce.js';
import { syncAndroidTodayWidget } from '../platform/android-widget.js';
import {
  DEFAULT_NOTIFICATION_PREFS,
  NotificationManager
} from '../platform/notifications.js';
import {
  DebouncedSyncManager,
  GoogleDriveAdapter,
  resolveGoogleClientId,
  resolveGoogleClientSecret
} from '../storage/google-drive.js';
import { createDefaultDilutionDraft } from '../components/DilutionCalculator.js';
import { createDefaultCrisprDraft } from '../components/CrisprQcWorkbench.js';
import {
  WB_TARGET_COLORS,
  createDefaultWbAssay,
  suggestWbCutLines
} from '../../../gelnote-core/src/index.js';
import { uid } from '../utils/dom.js';

const LS_THEME_KEY = 'lab_assistant_theme_v1';

function safeReadTheme() {
  try {
    const val = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_THEME_KEY) : null;
    return val === 'dark' ? 'dark' : 'light';
  } catch (_err) {
    return 'light';
  }
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

export class LabStore {
  constructor() {
    const { runtime, adapter } = createPlatformStorageAdapter();
    this.runtime = runtime;
    this.adapter = adapter;
    this.driveAdapter = new GoogleDriveAdapter({ runtime: this.runtime });
    this.notifications = new NotificationManager({
      storageAdapter: this.adapter,
      runtime: this.runtime
    });
    this.syncManager = new DebouncedSyncManager({
      storageAdapter: this.adapter,
      driveAdapter: this.driveAdapter,
      debounceMs: 5000,
      onStateChange: (driveStatus) => {
        if (this.state.ready) {
          this.state.driveStatus = driveStatus;
          this.emit();
        }
      }
    });

    // Automatically queue 5s debounced Drive sync whenever any collection entity is saved
    const rawPut = this.adapter.put.bind(this.adapter);
    this.adapter.put = async (collection, entity) => {
      const saved = await rawPut(collection, entity);
      if (COLLECTIONS.includes(collection)) {
        const idField = ID_FIELDS[collection];
        if (idField && saved?.[idField]) {
          this.syncManager.markDirty(collection, saved[idField]);
        }
      }
      return saved;
    };

    this.listeners = new Set();
    this.state = {
      ready: false,
      runtime: this.runtime,
      backendInfo: { backend: 'memory', label: '初始化中...', persistent: false },
      desktopDataDir: '',
      mcpConfigSnippet: '',
      theme: safeReadTheme(), // 'light' | 'dark'
      activeTab: 'today', // 'today' | 'animals' | 'molecular' | 'biobank' | 'notebook'
      animalsSubTab: 'cohorts', // 'cohorts' | 'breeding' | 'weights'
      molecularSubTab: 'plate', // 'plate' | 'gel' | 'crispr'
      gelCategory: 'agarose', // 'agarose' | 'wb'
      biobankSubTab: 'cryobox', // 'cryobox' | 'reagents' | 'dilution' | 'recipes' | 'sop_audit'

      // Collections
      cohorts: [],
      biobank: [],
      reagents: [],
      breedings: [],
      projects: [],
      assays: [],
      templates: [],
      schedules: [],
      recipes: [],
      dilutions: [],
      audit_logs: [],

      // UI selections & filters
      todaySelectedDate: null,
      animalFilter: 'all', // 'all' | 'due'
      selectedCohortFilter: 'all',
      highlightedCageId: null,
      inspectAnimalId: null,
      highlightedBreedingId: null,
      weightCohortId: null,
      weightGroupBy: 'group', // 'group' | 'genotype'

      selectedPlateId: null,
      plateViewMode: 'design', // 'design' | 'qpcr'
      qpcrSelectedGene: null,
      selectedWellCoord: null,
      platePaintGroupId: null, // null = inspect/edit mode, string = quick group paint
      plateBenchMode: false,
      benchGroupFilter: 'all',
      benchLastCheckedCoord: null,
      plateOverageOverride: null,

      selectedProjectId: null,
      selectedEntryId: null,
      elnDateFrom: '',
      elnDateTo: '',

      selectedGelId: null,
      gelViewMode: 'annotator', // 'annotator' | 'virtual'
      gelNoteTool: 'marker', // 'marker' | 'add-band' | 'text' | 'select'
      gelNoteProfileId: 'profile-vazyme-dl2000-plus',
      gelNoteSelectedMarkerId: null,
      gelNoteSelectedTarget: null,

      selectedWbId: null,
      wbViewMode: 'planner', // 'planner' | 'montage' | 'densitometry'
      wbSelectedQuantStripId: null,
      wbQuantChartTargetId: null,

      selectedCrisprId: null,
      selectedCrisprBatchId: 'all',
      crisprZoomMode: 'fit',
      crisprDraft: createDefaultCrisprDraft(),

      biobankViewMode: 'spatial', // 'spatial' | 'grid'
      biobankZoneFilter: 'all',
      selectedBoxId: null,
      selectedSlotCoord: null,
      boxSearchQuery: '',
      boxMultiSelectMode: false,
      boxSelectedCoords: [],
      highlightedSlotCoords: [],

      reagentCategoryFilter: 'all',
      reagentStockFilter: 'all',
      reagentSearchQuery: '',

      commandPaletteOpen: false,
      commandQuery: '',
      commandCategory: 'all',
      commandActiveIndex: 0,

      selectedRecipeId: null,
      recipeTargetVolumeMl: null,

      dilutionDraft: createDefaultDilutionDraft(),
      expandedDilutionIds: [],

      expandedAuditIds: [],

      googleClientId: resolveGoogleClientId(),
      googleClientSecret: resolveGoogleClientSecret(),
      driveStatus: this.syncManager.getStatus(),
      androidBuildInfo: null,
      notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
      notificationPermission: 'prompt',

      modal: null,
      toasts: []
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }

  setState(patch) {
    Object.assign(this.state, patch);
    this.emit();
  }

  toast(message, kind = 'success', action = null) {
    const id = uid('toast');
    const item = { id, message, kind, action };
    this.state.toasts = [...this.state.toasts, item].slice(-2);
    this.emit();
    setTimeout(() => {
      this.dismissToast(id);
    }, 4500);
  }

  dismissToast(id) {
    if (!this.state.toasts.some((t) => t.id === id)) return;
    this.state.toasts = this.state.toasts.filter((t) => t.id !== id);
    this.emit();
  }

  async _initAndroidBridge() {
    if (this.runtime?.platform !== 'capacitor') {
      return { buildInfo: null, pendingUrl: '' };
    }
    const plugins = getCapacitorPlugins();
    const LabAndroid = plugins?.LabAndroid || null;
    const AppPlugin = plugins?.App || null;
    let buildInfo = null;
    let pendingUrl = '';

    try {
      if (typeof LabAndroid?.getBuildInfo === 'function') {
        buildInfo = await LabAndroid.getBuildInfo().catch(() => null);
      }
      if (typeof LabAndroid?.consumePendingLaunchTab === 'function') {
        const tabRes = await LabAndroid.consumePendingLaunchTab().catch(() => null);
        if (tabRes?.tab && ['today', 'animals', 'molecular', 'biobank'].includes(tabRes.tab)) {
          this.state.activeTab = tabRes.tab;
        }
      }
      if (typeof LabAndroid?.consumePendingOAuthUrl === 'function') {
        const res = await LabAndroid.consumePendingOAuthUrl().catch(() => null);
        if (res?.url) pendingUrl = res.url;
      }
      if (!pendingUrl && typeof AppPlugin?.getLaunchUrl === 'function') {
        const launch = await AppPlugin.getLaunchUrl().catch(() => null);
        if (launch?.url) pendingUrl = launch.url;
      }

      if (!this._androidListenersBound) {
        this._androidListenersBound = true;
        LabAndroid?.addListener?.('oauthCallback', (ev) => {
          if (ev?.url) void this.handleIncomingOAuthUrl(ev.url);
        });
        LabAndroid?.addListener?.('openTab', (ev) => {
          if (ev?.tab && ['today', 'animals', 'molecular', 'biobank'].includes(ev.tab)) {
            this.setActiveTab(ev.tab);
          }
        });
        AppPlugin?.addListener?.('appUrlOpen', (ev) => {
          if (ev?.url) void this.handleIncomingOAuthUrl(ev.url);
        });
        AppPlugin?.addListener?.('appStateChange', async (ev) => {
          if (!ev?.isActive || this._activeConnectPromise || !hasPendingPkceSession()) return;
          if (typeof LabAndroid?.consumePendingOAuthUrl === 'function') {
            const pending = await LabAndroid.consumePendingOAuthUrl().catch(() => null);
            if (pending?.url) {
              void this.handleIncomingOAuthUrl(pending.url);
            }
          }
        });
      }
    } catch (_err) {
      // Non-fatal in case a bridge method is stubbed in tests
    }

    return { buildInfo, pendingUrl };
  }

  async init() {
    const backendInfo = await this.adapter.init();
    await this.driveAdapter.restorePersistedSession(this.adapter).catch(() => false);
    this.state.googleClientId = this.driveAdapter.clientId;
    this.state.googleClientSecret = this.driveAdapter.clientSecret;

    await this.syncManager.loadSyncMeta();
    const notificationPrefs = await this.notifications.loadPrefs();
    const notificationPermission = await this.notifications.getPermissionStatus();
    let desktopDataDir = backendInfo.dataDir || '';
    let mcpConfigSnippet = '';
    if (this.runtime.platform === 'tauri' && typeof this.adapter.getMcpConfigSnippet === 'function') {
      mcpConfigSnippet = (await this.adapter.getMcpConfigSnippet().catch(() => '')) || '';
    }
    if (this.runtime.platform === 'web') {
      void requestPersistentWebStorage();
    }
    const androidStartup = await this._initAndroidBridge();
    await this.reloadAll();
    this.setState({
      ready: true,
      backendInfo,
      desktopDataDir,
      mcpConfigSnippet,
      notificationPrefs,
      notificationPermission,
      googleClientId: this.driveAdapter.clientId,
      googleClientSecret: this.driveAdapter.clientSecret,
      driveStatus: this.syncManager.getStatus(),
      androidBuildInfo: androidStartup.buildInfo || null
    });

    if (androidStartup.pendingUrl) {
      void this.handleIncomingOAuthUrl(androidStartup.pendingUrl);
    }
  }

  async reloadAll() {
    const loaded = {};
    for (const c of COLLECTIONS) {
      loaded[c] = await this.adapter.list(c);
    }
    loaded.audit_logs.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    loaded.dilutions.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    loaded.breedings.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    loaded.projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

    const plates = loaded.assays.filter((a) => a.type === 'plate_96');
    const gels = loaded.assays.filter((a) => a.type === 'dna_gel');
    const wbs = loaded.assays.filter((a) => a.type === 'wb_gel');
    const crisprs = loaded.assays.filter((a) => a.type === 'crispr_qc');

    const selectedPlateId =
      plates.some((p) => p.assayId === this.state.selectedPlateId)
        ? this.state.selectedPlateId
        : plates[0]?.assayId || null;

    const selectedGelId =
      gels.some((g) => g.assayId === this.state.selectedGelId)
        ? this.state.selectedGelId
        : gels[0]?.assayId || null;

    const selectedWbId =
      wbs.some((w) => w.assayId === this.state.selectedWbId)
        ? this.state.selectedWbId
        : wbs[0]?.assayId || null;

    const selectedCrisprId =
      crisprs.some((c) => c.assayId === this.state.selectedCrisprId)
        ? this.state.selectedCrisprId
        : crisprs[0]?.assayId || null;

    const selectedBoxId =
      loaded.biobank.some((b) => b.boxId === this.state.selectedBoxId)
        ? this.state.selectedBoxId
        : loaded.biobank[0]?.boxId || null;

    const selectedRecipeId =
      loaded.recipes.some((r) => r.recipeId === this.state.selectedRecipeId)
        ? this.state.selectedRecipeId
        : loaded.recipes[0]?.recipeId || null;

    const weightCohortId =
      loaded.cohorts.some((c) => c.cohortId === this.state.weightCohortId)
        ? this.state.weightCohortId
        : loaded.cohorts[0]?.cohortId || null;

    const selectedProjectId =
      loaded.projects.some((p) => p.projectId === this.state.selectedProjectId)
        ? this.state.selectedProjectId
        : loaded.projects[0]?.projectId || null;

    const currentRecipe = loaded.recipes.find((r) => r.recipeId === selectedRecipeId);
    const recipeTargetVolumeMl =
      this.state.recipeTargetVolumeMl && loaded.recipes.some((r) => r.recipeId === this.state.selectedRecipeId)
        ? this.state.recipeTargetVolumeMl
        : currentRecipe?.baseVolumeMl || 100;

    this.setState({
      ...loaded,
      selectedPlateId,
      selectedGelId,
      selectedWbId,
      selectedCrisprId,
      selectedBoxId,
      selectedRecipeId,
      weightCohortId,
      selectedProjectId,
      recipeTargetVolumeMl
    });

    this.notifications
      .syncAllReminders({ schedules: loaded.schedules, cohorts: loaded.cohorts })
      .catch(() => {});
    syncAndroidTodayWidget({
      schedules: loaded.schedules,
      cohorts: loaded.cohorts,
      breedings: loaded.breedings,
      runtime: this.runtime,
      plugins: getCapacitorPlugins()
    }).catch(() => {});
  }

  // --- Theme & Navigation ---
  setTheme(nextTheme) {
    const theme = nextTheme === 'dark' ? 'dark' : 'light';
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LS_THEME_KEY, theme);
    } catch (_err) {
      // Ignore storage quota errors
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = theme;
    }
    this.setState({ theme });
  }

  toggleTheme() {
    this.setTheme(this.state.theme === 'dark' ? 'light' : 'dark');
  }

  setGelCategory(category) {
    this.setState({ gelCategory: category === 'wb' ? 'wb' : 'agarose' });
  }

  setWbViewMode(mode) {
    const valid = ['planner', 'montage', 'densitometry'].includes(mode) ? mode : 'planner';
    this.setState({ wbViewMode: valid });
  }

  openCommandPalette() {
    this.setState({
      commandPaletteOpen: true,
      commandQuery: '',
      commandCategory: 'all',
      commandActiveIndex: 0
    });
  }

  closeCommandPalette() {
    if (!this.state.commandPaletteOpen) return;
    this.setState({ commandPaletteOpen: false });
  }

  executeCommandItem(item) {
    if (!item) return;
    this.state.commandPaletteOpen = false;
    if (item.kind === 'action') {
      if (item.id === 'act-new-wb') {
        this.setState({ activeTab: 'molecular', molecularSubTab: 'gel', gelCategory: 'wb', modal: { type: 'new-wb' } });
      } else if (item.id === 'act-new-breeding') {
        this.setState({ activeTab: 'animals', animalsSubTab: 'breeding', modal: { type: 'new-breeding' } });
      } else if (item.id === 'act-new-eln') {
        const projId = this.state.selectedProjectId || this.state.projects[0]?.projectId || '';
        this.setState({
          activeTab: 'notebook',
          modal: projId ? { type: 'new-eln-entry', projectId: projId } : { type: 'new-project' }
        });
      } else if (item.id === 'act-new-box') {
        this.setState({ activeTab: 'biobank', biobankSubTab: 'cryobox', modal: { type: 'new-box', rows: 9, cols: 9 } });
      } else if (item.id === 'act-new-reagent') {
        this.setState({ activeTab: 'biobank', biobankSubTab: 'reagents', modal: { type: 'new-reagent' } });
      } else if (item.id === 'act-new-schedule') {
        this.setState({ activeTab: 'today', modal: { type: 'new-schedule', scheduleId: '' } });
      } else if (item.id === 'act-toggle-theme') {
        this.toggleTheme();
      }
      return;
    }
    if (item.kind === 'cage') {
      this.jumpToCage(item.cohortId, item.cageId);
    } else if (item.kind === 'animal') {
      this.setState({
        activeTab: 'animals',
        animalsSubTab: 'cohorts',
        animalFilter: 'all',
        selectedCohortFilter: item.cohortId || 'all',
        highlightedCageId: item.cageId || null,
        modal: { type: 'animal-detail', cohortId: item.cohortId, animalId: item.animalId }
      });
    } else if (item.kind === 'breeding') {
      this.jumpToBreeding(item.breedingId);
    } else if (item.kind === 'project') {
      this.setState({
        activeTab: 'notebook',
        selectedProjectId: item.projectId,
        selectedEntryId: null
      });
    } else if (item.kind === 'eln-entry') {
      this.jumpToProjectEntry(item.projectId, item.entryId);
    } else if (item.kind === 'box') {
      this.setState({
        activeTab: 'biobank',
        biobankSubTab: 'cryobox',
        biobankViewMode: 'grid',
        selectedBoxId: item.boxId,
        selectedSlotCoord: 'A1',
        highlightedSlotCoords: []
      });
    } else if (item.kind === 'slot') {
      this.jumpToCryoSlot(item.boxId, item.coord);
    } else if (item.kind === 'reagent') {
      this.setState({
        activeTab: 'biobank',
        biobankSubTab: 'reagents',
        reagentCategoryFilter: 'all',
        reagentStockFilter: 'all',
        reagentSearchQuery: '',
        modal: { type: 'edit-reagent', reagentId: item.reagentId }
      });
    } else if (item.kind === 'assay') {
      if (item.subtab === 'gel' && item.gelCategory === 'wb') {
        this.setState({
          activeTab: 'molecular',
          molecularSubTab: 'gel',
          gelCategory: 'wb',
          selectedWbId: item.assayId
        });
      } else {
        this.jumpToAssay(item.assayId, item.subtab || 'plate');
        if (item.subtab === 'gel') this.setState({ gelCategory: 'agarose' });
      }
    } else if (item.kind === 'schedule') {
      this.setState({
        activeTab: 'today',
        todaySelectedDate: item.date || null
      });
    } else if (item.kind === 'recipe') {
      const rec = this.state.recipes.find((r) => r.recipeId === item.recipeId);
      this.setState({
        activeTab: 'biobank',
        biobankSubTab: 'recipes',
        selectedRecipeId: item.recipeId,
        recipeTargetVolumeMl: rec?.baseVolumeMl || 100
      });
    } else if (item.kind === 'template') {
      this.setState({
        activeTab: 'biobank',
        biobankSubTab: 'sop_audit',
        modal: { type: 'edit-template', templateId: item.templateId }
      });
    }
  }

  setActiveTab(tab) {
    this.setState({ activeTab: tab, plateBenchMode: false });
  }

  jumpToCryoSlot(boxId, coord) {
    this.setState({
      activeTab: 'biobank',
      biobankSubTab: 'cryobox',
      biobankViewMode: 'grid',
      selectedBoxId: boxId,
      selectedSlotCoord: coord,
      highlightedSlotCoords: coord ? [coord] : [],
      boxSearchQuery: '',
      boxMultiSelectMode: false,
      boxSelectedCoords: [],
      plateBenchMode: false
    });
    if (coord) {
      this.toast(`已定位至冻存格 ${coord}`, 'info');
    }
  }

  jumpToCage(cohortId, cageId) {
    this.setState({
      activeTab: 'animals',
      animalFilter: 'all',
      selectedCohortFilter: cohortId || 'all',
      highlightedCageId: cageId,
      plateBenchMode: false
    });
  }

  jumpToAssay(assayId, subTab = 'plate') {
    const patch = {
      activeTab: 'molecular',
      molecularSubTab: subTab,
      plateBenchMode: false
    };
    if (subTab === 'plate') patch.selectedPlateId = assayId;
    if (subTab === 'gel') patch.selectedGelId = assayId;
    this.setState(patch);
  }

  // --- Tab 1: Today Schedule & Timer Actions ---
  async _updateScheduleStep(scheduleId, stepId, updater) {
    const sched = clone(this.state.schedules.find((s) => s.scheduleId === scheduleId));
    if (!sched) return;
    const step = sched.steps.find((st) => st.stepId === stepId);
    if (!step) return;
    updater(step, sched);
    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadAll();
  }

  async restartStepTimer(scheduleId, stepId) {
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      step.status = 'in_progress';
      step.startedAt = new Date().toISOString();
      step.completedAt = null;
    });
    this.toast('已按当前时间重新开始倒计时', 'success');
  }

  async startScheduleStep(scheduleId, stepId) {
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      step.status = 'in_progress';
      step.startedAt = new Date().toISOString();
      step.completedAt = null;
    });
    this.toast('已开始该实验步骤', 'success');
  }

  async completeScheduleStep(scheduleId, stepId) {
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      step.status = 'completed';
      step.completedAt = new Date().toISOString();
      if (!step.startedAt) step.startedAt = step.completedAt;
    });
    this.toast('步骤已标记完成', 'success');
  }

  async toggleScheduleStep(scheduleId, stepId) {
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      if (step.status === 'completed') {
        step.status = 'pending';
        step.completedAt = null;
      } else {
        step.status = 'completed';
        step.completedAt = new Date().toISOString();
      }
    });
  }

  async addStepObservation(scheduleId, stepId, text) {
    const clean = (text || '').trim();
    if (!clean) {
      this.toast('请输入观察记录内容', 'error');
      return false;
    }
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      step.observations = step.observations || [];
      step.observations.unshift({
        id: uid('obs'),
        createdAt: new Date().toISOString(),
        text: clean
      });
    });
    this.toast('观察记录已挂载到当前步骤', 'success');
    return true;
  }

  async createScheduleOrStep(payload) {
    const today = toLocalDateString(new Date());
    const stepTitle = (payload.stepTitle || '').trim();
    if (!stepTitle) {
      this.toast('请填写实验步骤名称', 'error');
      return false;
    }
    const scheduledDate = (payload.scheduledDate || '').trim() || today;
    const scheduledTime = (payload.scheduledTime || '').trim() || '09:00';
    const durationMinutes = Math.max(1, Number.parseInt(payload.durationMinutes || '30', 10) || 30);
    const linkedCohortId = (payload.linkedCohortId || '').trim() || null;
    const linkedCageIds = Array.isArray(payload.linkedCageIds) ? payload.linkedCageIds.filter(Boolean) : [];
    const linkedSamples = Array.isArray(payload.linkedSamples) ? payload.linkedSamples : [];

    const newStep = {
      stepId: uid('step'),
      title: stepTitle,
      offsetLabel: payload.offsetLabel || '自定义',
      scheduledDate,
      scheduledTime,
      durationMinutes,
      status: 'pending',
      startedAt: null,
      completedAt: null,
      linkedCohortId,
      linkedCageIds,
      linkedSamples,
      observations: []
    };

    let targetSched;
    if (payload.mode === 'existing' && payload.existingScheduleId) {
      targetSched = clone(this.state.schedules.find((s) => s.scheduleId === payload.existingScheduleId));
      if (!targetSched) {
        this.toast('未找到所选排期', 'error');
        return false;
      }
      targetSched.steps.push(newStep);
    } else {
      const scheduleTitle = (payload.scheduleTitle || '').trim() || `${stepTitle} (${scheduledDate})`;
      targetSched = {
        scheduleId: uid('sched'),
        title: scheduleTitle,
        templateId: null,
        startDate: scheduledDate,
        status: 'active',
        googleCalendarSyncStatus: 'unconfigured',
        steps: [newStep]
      };
    }

    const res = validateSchedule(targetSched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    this.state.todaySelectedDate = scheduledDate;
    await this.reloadAll();
    this.toast(`已添加实验步骤「${stepTitle}」`, 'success');
    return true;
  }

  async editScheduleStep(scheduleId, stepId, patch) {
    const cleanTitle = (patch.title || '').trim();
    if (!cleanTitle) {
      this.toast('步骤名称不能为空', 'error');
      return false;
    }
    let ok = false;
    await this._updateScheduleStep(scheduleId, stepId, (step) => {
      step.title = cleanTitle;
      if (patch.scheduledDate) step.scheduledDate = patch.scheduledDate;
      if (patch.scheduledTime) step.scheduledTime = patch.scheduledTime;
      if (patch.durationMinutes !== undefined) {
        step.durationMinutes = Math.max(1, Number.parseInt(patch.durationMinutes, 10) || 30);
      }
      if (patch.linkedCohortId !== undefined) step.linkedCohortId = patch.linkedCohortId || null;
      if (Array.isArray(patch.linkedCageIds)) step.linkedCageIds = patch.linkedCageIds;
      if (Array.isArray(patch.linkedSamples)) step.linkedSamples = patch.linkedSamples;
      ok = true;
    });
    if (ok) {
      if (patch.scheduledDate) this.setState({ todaySelectedDate: patch.scheduledDate });
      this.toast('已更新实验步骤', 'success');
    }
    return ok;
  }

  async deleteScheduleStep(scheduleId, stepId) {
    const sched = clone(this.state.schedules.find((s) => s.scheduleId === scheduleId));
    if (!sched) return false;
    sched.steps = (sched.steps || []).filter((st) => st.stepId !== stepId);
    if (sched.steps.length === 0) {
      await this.adapter.delete('schedules', scheduleId);
      await this.reloadAll();
      this.toast('已删除该步骤及空排期', 'info');
      return true;
    }
    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadAll();
    this.toast('已删除实验步骤', 'info');
    return true;
  }

  async deleteSchedule(scheduleId) {
    await this.adapter.delete('schedules', scheduleId);
    await this.reloadAll();
    this.toast('已删除整个排期', 'info');
    return true;
  }

  // --- Tab 2: Animals (Cages, Check Schedule, Harvest) ---
  async completeCageCheck(cohortId, cageId, note = '') {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return;

    const today = toLocalDateString(new Date());
    const interval = Number(cage.checkIntervalDays || 3);
    cage.lastCheckedAt = today;
    cage.nextCheckAt = addDaysToDateString(today, interval);
    cage.checkHistory = cage.checkHistory || [];
    cage.checkHistory.unshift({
      checkedAt: new Date().toISOString(),
      note: (note || '').trim() || '已完成巡检，状态正常'
    });

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`${cage.cageId} 已记录检查，下次检查安排在 ${cage.nextCheckAt}`, 'success');
  }

  async updateCageSchedule(cohortId, cageId, { nextCheckAt, checkIntervalDays, checkPurpose }) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return false;

    cage.nextCheckAt = nextCheckAt;
    cage.checkIntervalDays = Number(checkIntervalDays);
    cage.checkPurpose = (checkPurpose || '').trim() || '常规巡检';

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`${cage.cageId} 检查计划已更新`, 'success');
    return true;
  }

  async addCohortWithCage(payload) {
    const today = toLocalDateString(new Date());
    const cohortId = uid('cohort');
    const cageId = (payload.cageId || '').trim() || `C-${Math.floor(10 + Math.random() * 89)}`;
    const count = Math.max(1, Math.min(20, Number.parseInt(payload.animalCount || '4', 10) || 4));
    const group = (payload.group || '').trim() || '实验组';
    const interval = Math.max(1, Number.parseInt(payload.checkIntervalDays || '3', 10) || 3);
    const nextCheckAt = payload.nextCheckAt || addDaysToDateString(today, interval);

    const animals = [];
    for (let i = 1; i <= count; i += 1) {
      const code = `${cageId.replace(/[^A-Za-z0-9]/g, '')}-${String(i).padStart(2, '0')}`;
      animals.push({
        animalId: code,
        cageId,
        earTag: String(i).padStart(2, '0'),
        sex: payload.sex || 'M',
        group,
        genotype: payload.genotype || '待鉴定',
        status: 'alive',
        notes: ''
      });
    }

    const newCohort = {
      cohortId,
      name: (payload.name || '').trim(),
      strain: (payload.strain || '').trim() || 'C57BL/6J',
      modelingMethod: (payload.modelingMethod || '').trim() || '常规饲养观察',
      startDate: today,
      status: 'active',
      notes: (payload.notes || '').trim(),
      cages: [
        {
          cageId,
          label: (payload.cageLabel || '').trim() || `${cageId}（${group}）`,
          location: (payload.cageLocation || '').trim() || 'SPF 动物房',
          group,
          checkIntervalDays: interval,
          nextCheckAt,
          checkPurpose: (payload.checkPurpose || '').trim() || '常规巡检与状态确认',
          lastCheckedAt: null,
          checkHistory: []
        }
      ],
      animals
    };

    const res = validateCohort(newCohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已创建批次「${res.data.name}」与笼位 ${cageId}`, 'success');
    return true;
  }

  async addCageToCohort(cohortId, payload) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const today = toLocalDateString(new Date());
    const cageId = (payload.cageId || '').trim();
    if (!cageId) {
      this.toast('请填写笼位编号', 'error');
      return false;
    }
    const interval = Math.max(1, Number.parseInt(payload.checkIntervalDays || '3', 10) || 3);
    const nextCheckAt = payload.nextCheckAt || addDaysToDateString(today, interval);
    const group = (payload.group || '').trim() || '实验组';
    const count = Math.max(0, Math.min(20, Number.parseInt(payload.animalCount || '4', 10) || 0));

    cohort.cages.push({
      cageId,
      label: (payload.cageLabel || '').trim() || `${cageId}（${group}）`,
      location: (payload.cageLocation || '').trim() || 'SPF 动物房',
      group,
      checkIntervalDays: interval,
      nextCheckAt,
      checkPurpose: (payload.checkPurpose || '').trim() || '常规巡检',
      lastCheckedAt: null,
      checkHistory: []
    });

    const existingIds = new Set(cohort.animals.map((a) => a.animalId));
    let seq = cohort.animals.length + 1;
    for (let i = 1; i <= count; i += 1) {
      let candidate = `M-${String(seq).padStart(2, '0')}`;
      while (existingIds.has(candidate)) {
        seq += 1;
        candidate = `M-${String(seq).padStart(2, '0')}`;
      }
      existingIds.add(candidate);
      cohort.animals.push({
        animalId: candidate,
        cageId,
        earTag: String(seq).padStart(2, '0'),
        sex: payload.sex || 'M',
        group,
        genotype: payload.genotype || '待鉴定',
        status: 'alive',
        notes: ''
      });
      seq += 1;
    }

    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已向批次添加笼位 ${cageId}（${count} 只小鼠）`, 'success');
    return true;
  }

  async addAnimalToCage(cohortId, cageId, payload) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const animal = {
      animalId: (payload.animalId || '').trim(),
      cageId,
      earTag: (payload.earTag || '').trim() || payload.animalId,
      sex: payload.sex || 'M',
      group: (payload.group || '').trim() || '默认组',
      genotype: (payload.genotype || '').trim() || '待鉴定',
      status: 'alive',
      notes: (payload.notes || '').trim()
    };
    cohort.animals.push(animal);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已添加小鼠 ${animal.animalId} 到 ${cageId}`, 'success');
    return true;
  }

  async updateCohortInfo(cohortId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.name = (patch.name || '').trim();
    cohort.strain = (patch.strain || '').trim();
    cohort.modelingMethod = (patch.modelingMethod || '').trim();
    if (patch.startDate) cohort.startDate = patch.startDate;
    cohort.notes = (patch.notes || '').trim();
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已更新动物批次「${res.data.name}」`, 'success');
    return true;
  }

  async deleteCohort(cohortId) {
    await this.adapter.delete('cohorts', cohortId);
    if (this.state.selectedCohortFilter === cohortId) {
      this.state.selectedCohortFilter = 'all';
    }
    this.state.highlightedCageId = null;
    await this.reloadAll();
    this.toast('已删除动物批次', 'info');
    return true;
  }

  async updateCageInfo(cohortId, cageId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cage = cohort.cages.find((cg) => cg.cageId === cageId);
    if (!cage) return false;
    cage.label = (patch.label || '').trim() || cage.cageId;
    cage.location = (patch.location || '').trim();
    cage.group = (patch.group || '').trim();
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已更新笼位 ${cage.cageId}`, 'success');
    return true;
  }

  async deleteCage(cohortId, cageId) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.cages = cohort.cages.filter((cg) => cg.cageId !== cageId);
    cohort.animals = cohort.animals.filter((a) => a.cageId !== cageId);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    if (this.state.highlightedCageId === cageId) this.state.highlightedCageId = null;
    await this.reloadAll();
    this.toast(`已删除笼位 ${cageId} 及其笼内小鼠记录`, 'info');
    return true;
  }

  async updateAnimal(cohortId, animalId, patch) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const animal = cohort.animals.find((a) => a.animalId === animalId);
    if (!animal) return false;
    if (patch.earTag !== undefined) animal.earTag = String(patch.earTag).trim() || animal.earTag;
    if (patch.sex !== undefined) animal.sex = patch.sex || animal.sex;
    if (patch.group !== undefined) animal.group = String(patch.group).trim();
    if (patch.genotype !== undefined) animal.genotype = String(patch.genotype).trim() || '待鉴定';
    if (patch.status !== undefined) animal.status = patch.status || 'alive';
    if (patch.cageId !== undefined && patch.cageId) animal.cageId = patch.cageId;
    if (patch.notes !== undefined) animal.notes = String(patch.notes).trim();
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已保存小鼠 ${animalId} 档案`, 'success');
    return true;
  }

  async deleteAnimal(cohortId, animalId) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    cohort.animals = cohort.animals.filter((a) => a.animalId !== animalId);
    const res = validateCohort(cohort);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', res.data);
    await this.reloadAll();
    this.toast(`已删除小鼠 ${animalId}`, 'info');
    return true;
  }

  async executeEndpointHarvest({ cohortId, animalIds, tissues, boxId, markHarvested = true }) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!cohort || !box) {
      this.toast('未找到指定批次或冻存盒', 'error');
      return false;
    }

    const selectedAnimals = cohort.animals
      .filter((a) => animalIds.includes(a.animalId))
      .map((a) => ({ ...a, cohortId: cohort.cohortId }));

    const colorMap = {
      Control: '#3F6F58',
      Model: '#C27A2C',
      'Drug-10mg': '#3B6E8C'
    };

    const today = toLocalDateString(new Date());
    const plan = planEndpointHarvest(box, selectedAnimals, tissues, today, colorMap);
    if (!plan.ok) {
      this.toast(plan.errors.join('；'), 'error');
      return false;
    }

    for (const entry of plan.entries) {
      box.slots[entry.coord] = entry;
    }
    box.updatedAt = today;

    const boxVal = validateCryoBox(box);
    if (!boxVal.ok) {
      this.toast(boxVal.errors.join('；'), 'error');
      return false;
    }

    if (markHarvested) {
      for (const animal of cohort.animals) {
        if (animalIds.includes(animal.animalId)) {
          animal.status = 'harvested';
        }
      }
    }
    const cohortVal = validateCohort(cohort);
    if (!cohortVal.ok) {
      this.toast(cohortVal.errors.join('；'), 'error');
      return false;
    }

    await this.adapter.put('biobank', boxVal.data);
    await this.adapter.put('cohorts', cohortVal.data);
    await this.reloadAll();

    const firstCoord = plan.entries[0]?.coord;
    const coordsSummary = plan.entries.map((e) => e.coord).slice(0, 6).join(', ') + (plan.entries.length > 6 ? '…' : '');
    this.toast(`成功入库 ${plan.entries.length} 管至「${box.name}」(${coordsSummary})`, 'success', {
      label: '去冻存盒查看',
      onClick: () => this.jumpToCryoSlot(box.boxId, firstCoord)
    });
    return true;
  }

  // --- Tab 3: Molecular Plates & DNA Gel ---
  async createCustomPlate({ name, assaySubtype, rows, cols, reactionVolumeUl = 20, overagePercent = 10 }) {
    const dim = validateGridDimensions(Number(rows), Number(cols));
    if (!dim.ok) {
      this.toast(dim.errors.join('；'), 'error');
      return false;
    }
    const assayId = uid('assay-plate');
    const plate = {
      assayId,
      type: 'plate_96',
      name: (name || '').trim() || `自定义孔板 (${dim.data.rows}×${dim.data.cols})`,
      assaySubtype: assaySubtype || 'qPCR',
      rows: dim.data.rows,
      cols: dim.data.cols,
      specLabel: `${dim.data.rows}×${dim.data.cols}`,
      date: toLocalDateString(new Date()),
      notes: `自定义规格 ${dim.data.rows} 行 × ${dim.data.cols} 列（共 ${dim.data.rows * dim.data.cols} 孔）`,
      groups: [
        { groupId: 'grp-ctrl', name: 'Control', color: '#3F6F58' },
        { groupId: 'grp-treat', name: 'Treatment', color: '#C27A2C' },
        { groupId: 'grp-std', name: '标准品 / Pos', color: '#3B6E8C' },
        { groupId: 'grp-ntc', name: 'NTC 对照', color: '#78756E' }
      ],
      wells: {},
      masterMix: {
        reactionVolumeUl: Number(reactionVolumeUl) || 20,
        overagePercent: Number(overagePercent) ?? 10,
        reagents: [
          { reagentId: uid('r'), name: '2× Reaction Master Mix', perReactionUl: (Number(reactionVolumeUl) || 20) * 0.5, stockConc: '2×', finalConc: '1×' },
          { reagentId: uid('r'), name: 'Forward + Reverse Primers', perReactionUl: 1.6, stockConc: '10 µM', finalConc: '0.4 µM' },
          { reagentId: uid('r'), name: 'Nuclease-free Water', perReactionUl: Math.max(0, (Number(reactionVolumeUl) || 20) * 0.5 - 3.6), stockConc: '-', finalConc: '补足体系' }
        ]
      }
    };

    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedPlateId = assayId;
    this.state.selectedWellCoord = 'A1';
    this.state.plateOverageOverride = null;
    await this.reloadAll();
    this.toast(`已新建 ${dim.data.rows}×${dim.data.cols} 孔板「${res.data.name}」`, 'success');
    return true;
  }

  async toggleWellChecked(assayId, coord) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return;
    if (!plate.wells[coord]) {
      plate.wells[coord] = {
        coord,
        label: coord,
        groupId: '',
        concentration: '',
        sampleId: null,
        animalId: null,
        cohortId: null,
        checked: true,
        notes: ''
      };
    } else {
      plate.wells[coord].checked = !plate.wells[coord].checked;
    }
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return;
    }
    await this.adapter.put('assays', res.data);
    this.state.benchLastCheckedCoord = plate.wells[coord].checked ? coord : this.state.benchLastCheckedCoord;
    await this.reloadAll();
  }

  async paintOrUpdateWell(assayId, coord, patch, { removeIfEmpty = false } = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    if (removeIfEmpty && !patch.label && !patch.groupId && !patch.sampleId && !patch.animalId) {
      delete plate.wells[coord];
    } else {
      const existing = plate.wells[coord] || {
        coord,
        label: '',
        groupId: '',
        concentration: '',
        sampleId: null,
        animalId: null,
        cohortId: null,
        checked: false,
        notes: ''
      };
      plate.wells[coord] = { ...existing, ...patch, coord };
    }
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  }

  async clearWell(assayId, coord) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return;
    delete plate.wells[coord];
    await this.adapter.put('assays', plate);
    await this.reloadAll();
    this.toast(`已清空孔位 ${coord}`, 'info');
  }

  async updatePlateMasterMix(assayId, overagePercent) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return;
    plate.masterMix.overagePercent = Math.max(0, Number(overagePercent) || 0);
    await this.adapter.put('assays', plate);
    await this.reloadAll();
  }

  async updatePlateGroups(assayId, groups) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    if (!Array.isArray(groups) || groups.length === 0) {
      this.toast('请至少保留 1 个分组', 'error');
      return false;
    }
    plate.groups = groups;
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    if (this.state.platePaintGroupId && !groups.some((g) => g.groupId === this.state.platePaintGroupId)) {
      this.state.platePaintGroupId = null;
    }
    await this.reloadAll();
    this.toast('已更新孔板条件分组', 'success');
    return true;
  }

  async updatePlateMixConfig(assayId, { reactionVolumeUl, overagePercent, reagents }) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    plate.masterMix = {
      reactionVolumeUl: Number(reactionVolumeUl),
      overagePercent: Math.max(0, Number(overagePercent) || 0),
      reagents: Array.isArray(reagents) ? reagents : []
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.plateOverageOverride = null;
    await this.reloadAll();
    this.toast('已更新 Master Mix 配液配方', 'success');
    return true;
  }

  async deleteAssay(assayId) {
    const assay = this.state.assays.find((a) => a.assayId === assayId);
    if (assay?.gelNote?.mediaId && typeof this.adapter.deleteMedia === 'function') {
      await this.adapter.deleteMedia(assay.gelNote.mediaId).catch(() => {});
    }
    if (assay?.type === 'wb_gel' && Array.isArray(assay.strips) && typeof this.adapter.deleteMedia === 'function') {
      for (const s of assay.strips) {
        if (s?.mediaId) {
          await this.adapter.deleteMedia(s.mediaId).catch(() => {});
        }
        if (s?.markerMediaId) {
          await this.adapter.deleteMedia(s.markerMediaId).catch(() => {});
        }
      }
    }
    await this.adapter.delete('assays', assayId);
    if (this.state.selectedPlateId === assayId) {
      this.state.selectedPlateId = null;
      this.state.selectedWellCoord = 'A1';
      this.state.plateBenchMode = false;
    }
    if (this.state.selectedGelId === assayId) {
      this.state.selectedGelId = null;
    }
    if (this.state.selectedWbId === assayId) {
      this.state.selectedWbId = null;
    }
    if (this.state.selectedCrisprId === assayId) {
      this.state.selectedCrisprId = null;
    }
    await this.reloadAll();
    this.toast('已删除该分子实验', 'info');
    return true;
  }

  async createCustomGel({ name, gelPercent = 1.5, ladderSpec = 'DL2000 DNA Marker', laneCount = 8 }) {
    const count = Math.max(2, Math.min(24, Number.parseInt(laneCount, 10) || 8));
    const lanes = [
      {
        laneNumber: 1,
        label: ladderSpec,
        isLadder: true,
        cohortId: null,
        animalId: null,
        expectedBandsBp: [2000, 1000, 750, 500, 250, 100],
        observedBandsBp: [2000, 1000, 750, 500, 250, 100],
        calledGenotype: '',
        syncedToAnimal: false,
        notes: 'DNA Ladder'
      }
    ];
    for (let i = 2; i <= count; i += 1) {
      lanes.push({
        laneNumber: i,
        label: i === count ? 'NTC' : `Sample-${i - 1}`,
        isLadder: false,
        cohortId: null,
        animalId: null,
        expectedBandsBp: [],
        observedBandsBp: [],
        calledGenotype: '',
        syncedToAnimal: false,
        notes: ''
      });
    }
    const assayId = uid('assay-gel');
    const gel = {
      assayId,
      type: 'dna_gel',
      name: (name || '').trim() || `PCR 琼脂糖电泳 (${count} 泳道)`,
      date: toLocalDateString(new Date()),
      gelPercent: Number(gelPercent) || 1.5,
      buffer: '1× TAE',
      voltage: 120,
      runMinutes: 35,
      ladderSpec,
      ladderBands: [2000, 1000, 750, 500, 250, 100],
      imageUrl: '',
      genotypeRules: [
        { genotype: 'WT', bandsBp: [420], color: '#3F6F58' },
        { genotype: 'Het', bandsBp: [420, 260], color: '#C27A2C' },
        { genotype: 'KO', bandsBp: [260], color: '#3B6E8C' }
      ],
      lanes,
      notes: ''
    };

    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedGelId = assayId;
    await this.reloadAll();
    this.toast(`已新建核酸胶「${res.data.name}」`, 'success');
    return true;
  }

  async addGelLane(assayId, label = '') {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const maxNum = (gel.lanes || []).reduce((mx, l) => Math.max(mx, l.laneNumber || 0), 0);
    const nextNum = maxNum + 1;
    gel.lanes.push({
      laneNumber: nextNum,
      label: (label || '').trim() || `Sample-${nextNum}`,
      isLadder: false,
      cohortId: null,
      animalId: null,
      expectedBandsBp: [],
      observedBandsBp: [],
      calledGenotype: '',
      syncedToAnimal: false,
      notes: ''
    });
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已新增泳道 L${nextNum}`, 'success');
    return true;
  }

  async deleteGelLane(assayId, laneNumber) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const target = gel.lanes.find((l) => l.laneNumber === laneNumber);
    if (!target) return false;
    if (target.isLadder) {
      this.toast('Marker 泳道不可删除', 'error');
      return false;
    }
    if (gel.lanes.length <= 1) {
      this.toast('至少保留 1 个泳道', 'error');
      return false;
    }
    gel.lanes = gel.lanes.filter((l) => l.laneNumber !== laneNumber);
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已删除泳道 L${laneNumber}`, 'info');
    return true;
  }

  async updateGelLane(assayId, laneNumber, patch) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return;
    const lane = gel.lanes.find((l) => l.laneNumber === laneNumber);
    if (!lane) return;
    if (patch.label !== undefined && !String(patch.label).trim()) {
      this.toast('泳道标签不能为空', 'error');
      return;
    }
    Object.assign(lane, patch);
    if (patch.calledGenotype !== undefined) {
      lane.syncedToAnimal = false;
      const rule = (gel.genotypeRules || []).find((r) => r.genotype === patch.calledGenotype);
      if (rule && (!patch.observedBandsBp)) {
        lane.observedBandsBp = [...rule.bandsBp];
      }
    }
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
  }

  async updateGelImage(assayId, imageUrl) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return;
    gel.imageUrl = imageUrl || '';
    await this.adapter.put('assays', gel);
    await this.reloadAll();
    this.toast(imageUrl ? '已更新凝胶原图预览' : '已清除凝胶原图', 'info');
  }

  async writeBackGelGenotypes(assayId, laneNumbers = null) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return 0;

    const cohorts = clone(this.state.cohorts);
    const touchedCohorts = new Set();
    let updatedCount = 0;

    for (const lane of gel.lanes) {
      if (lane.isLadder || !lane.animalId || !lane.calledGenotype) continue;
      if (laneNumbers && !laneNumbers.includes(lane.laneNumber)) continue;

      for (const cohort of cohorts) {
        if (lane.cohortId && cohort.cohortId !== lane.cohortId) continue;
        const animal = cohort.animals.find((a) => a.animalId === lane.animalId);
        if (animal) {
          animal.genotype = lane.calledGenotype;
          lane.syncedToAnimal = true;
          touchedCohorts.add(cohort.cohortId);
          updatedCount += 1;
        }
      }
    }

    if (updatedCount === 0) {
      this.toast('没有可回写的有效基因型（请先关联小鼠并选择基因型）', 'info');
      return 0;
    }

    for (const cohortId of touchedCohorts) {
      const c = cohorts.find((item) => item.cohortId === cohortId);
      await this.adapter.put('cohorts', c);
    }
    await this.adapter.put('assays', gel);
    await this.reloadAll();

    this.toast(`已将 ${updatedCount} 只小鼠的基因型回写至动物档案！`, 'success', {
      label: '去动物页查看',
      onClick: () => this.setActiveTab('animals')
    });
    return updatedCount;
  }

  async saveCrisprAssay(result, extraMeta = {}) {
    if (!result || typeof result !== 'object') {
      this.toast('测序质控结果无效，无法保存', 'error');
      return null;
    }
    const assayId = extraMeta.assayId || result.assayId || uid('assay-crispr');
    const candidate = {
      ...clone(result),
      ...clone(extraMeta),
      assayId,
      type: 'crispr_qc',
      name: (extraMeta.name || result.name || result.sampleName || 'CRISPR QC').trim(),
      sampleName: (extraMeta.sampleName || result.sampleName || result.name || 'Sample').trim(),
      date: extraMeta.date || result.date || toLocalDateString(new Date()),
      batchId: extraMeta.batchId ?? result.batchId ?? '',
      batchName: extraMeta.batchName ?? result.batchName ?? '',
      negCtrlAssayId: extraMeta.negCtrlAssayId ?? result.negCtrlAssayId ?? null,
      cohortId: extraMeta.cohortId ?? result.cohortId ?? null,
      animalId: extraMeta.animalId ?? result.animalId ?? null,
      syncedToAnimal: Boolean(extraMeta.syncedToAnimal ?? result.syncedToAnimal)
    };
    const res = validateAssay(candidate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return null;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedCrisprId = res.data.assayId;
    this.state.selectedCrisprBatchId = res.data.batchId || 'all';
    await this.reloadAll();
    this.toast(
      `已完成「${res.data.sampleName}」质控解析（编辑效率 ${Number(res.data.editingMetrics?.editingPct || 0).toFixed(2)}%）`,
      'success'
    );
    return res.data;
  }

  async saveCrisprBatchAssays(batchItems, extraOpts = {}) {
    const items = Array.isArray(batchItems) ? batchItems : [];
    if (items.length === 0) {
      this.toast('未解析到可保存的批量测序样本', 'info');
      return [];
    }
    const batchId = extraOpts.batchId || uid('crispr-batch');
    const resolvedName =
      String(extraOpts.batchName || items[0]?.batchName || '').trim() ||
      `测序批次 (${items.length} 样本)`;
    const today = toLocalDateString(new Date());

    const assigned = items.map((entry) => {
      const parsed = entry?.result || entry;
      return {
        entry,
        parsed,
        assayId: uid('assay-crispr')
      };
    });
    const negEntry = assigned.find((x) => x.entry?.isNegCtrl);
    const negCtrlAssayId = negEntry ? negEntry.assayId : null;

    const saved = [];
    for (const item of assigned) {
      const parsed = item.parsed;
      const candidate = {
        ...clone(parsed),
        assayId: item.assayId,
        type: 'crispr_qc',
        name: (parsed.name || parsed.sampleName || 'Sample').trim(),
        sampleName: (parsed.sampleName || parsed.name || 'Sample').trim(),
        date: parsed.date || today,
        batchId,
        batchName: resolvedName,
        negCtrlAssayId,
        cohortId: parsed.cohortId ?? null,
        animalId: parsed.animalId ?? null,
        syncedToAnimal: false
      };
      const res = validateAssay(candidate);
      if (!res.ok) {
        this.toast(`样本「${candidate.sampleName}」校验失败：${res.errors.join('；')}`, 'error');
        return [];
      }
      await this.adapter.put('assays', res.data);
      saved.push(res.data);
    }

    const preferred = saved.find((s) => s.assayId !== negCtrlAssayId) || saved[0];
    this.state.selectedCrisprBatchId = batchId;
    this.state.selectedCrisprId = preferred ? preferred.assayId : null;
    await this.reloadAll();
    this.toast(`已完成并保存整批 ${saved.length} 个 CRISPR 测序样本`, 'success');
    return saved;
  }

  async updateCrisprAssay(assayId, patchOrFn) {
    const existing = this.state.assays.find((a) => a.assayId === assayId && a.type === 'crispr_qc');
    if (!existing) return null;
    const next = clone(existing);
    if (typeof patchOrFn === 'function') {
      patchOrFn(next);
    } else if (patchOrFn && typeof patchOrFn === 'object') {
      Object.assign(next, clone(patchOrFn));
    }
    const res = validateAssay(next);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return null;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return res.data;
  }

  async setCrisprBatchNegativeControl(assayIds, negCtrlAssayId = null) {
    const idSet = new Set(Array.isArray(assayIds) ? assayIds : []);
    if (idSet.size === 0) return false;
    const targets = this.state.assays.filter((a) => a.type === 'crispr_qc' && idSet.has(a.assayId));
    for (const item of targets) {
      const next = clone(item);
      next.negCtrlAssayId = negCtrlAssayId || null;
      const res = validateAssay(next);
      if (!res.ok) {
        this.toast(res.errors.join('；'), 'error');
        return false;
      }
      await this.adapter.put('assays', res.data);
    }
    await this.reloadAll();
    this.toast(
      negCtrlAssayId ? '已设置阴性对照并自动扣减本底编辑噪音' : '已取消阴性对照本底扣减',
      'success'
    );
    return true;
  }

  async writeBackCrisprGenotype(assayId) {
    const assay = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'crispr_qc'));
    if (!assay) return false;
    if (!assay.animalId) {
      this.toast('请先在下拉框中关联需要回写的动物个体', 'info');
      return false;
    }
    const summary = String(assay.calledGenotypeSummary || '').trim();
    if (!summary) {
      this.toast('请填写基因型或编辑结论后再回写', 'info');
      return false;
    }

    const cohorts = clone(this.state.cohorts);
    let targetCohort = assay.cohortId
      ? cohorts.find((c) => c.cohortId === assay.cohortId)
      : null;
    let animal = targetCohort?.animals?.find((a) => a.animalId === assay.animalId) || null;
    if (!animal) {
      for (const c of cohorts) {
        const hit = (c.animals || []).find((a) => a.animalId === assay.animalId);
        if (hit) {
          targetCohort = c;
          animal = hit;
          break;
        }
      }
    }
    if (!targetCohort || !animal) {
      this.toast('未找到所关联的动物档案，可能已被删除', 'error');
      return false;
    }

    animal.genotype = summary;
    assay.cohortId = targetCohort.cohortId;
    assay.syncedToAnimal = true;

    const cohortCheck = validateCohort(targetCohort);
    if (!cohortCheck.ok) {
      this.toast(cohortCheck.errors.join('；'), 'error');
      return false;
    }
    const assayCheck = validateAssay(assay);
    if (!assayCheck.ok) {
      this.toast(assayCheck.errors.join('；'), 'error');
      return false;
    }

    await this.adapter.put('cohorts', cohortCheck.data);
    await this.adapter.put('assays', assayCheck.data);
    await this.reloadAll();
    this.toast(`已将测序结论「${summary}」回写至动物 ${animal.animalId}`, 'success', {
      label: '去动物页查看',
      onClick: () => this.setActiveTab('animals')
    });
    return true;
  }

  // --- Tab 4: Biobank CryoBox, Recipes, SOP & Audit Rollback ---
  async createCustomCryoBox({ name, freezerLocation, storageZone = '-80℃', freezerName = '', shelfRack = '', rows, cols, notes = '' }) {
    const dim = validateGridDimensions(Number(rows), Number(cols));
    if (!dim.ok) {
      this.toast(dim.errors.join('；'), 'error');
      return false;
    }
    const today = toLocalDateString(new Date());
    const boxId = uid('box');
    const composedLoc = formatFreezerLocation({ storageZone, freezerName, shelfRack, freezerLocation });
    const parsed = parseFreezerLocation(composedLoc, { storageZone, freezerName, shelfRack });
    const box = {
      boxId,
      name: (name || '').trim() || `冻存盒 (${dim.data.rows}×${dim.data.cols})`,
      freezerLocation: composedLoc,
      storageZone: parsed.storageZone,
      freezerName: parsed.freezerName,
      shelfRack: parsed.shelfRack,
      rows: dim.data.rows,
      cols: dim.data.cols,
      specLabel: `${dim.data.rows}×${dim.data.cols}`,
      createdAt: today,
      updatedAt: today,
      notes: (notes || '').trim(),
      slots: {}
    };

    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    this.state.selectedBoxId = boxId;
    this.state.selectedSlotCoord = 'A1';
    this.state.highlightedSlotCoords = [];
    this.state.boxSelectedCoords = [];
    await this.reloadAll();
    this.toast(`已新建 ${dim.data.rows}×${dim.data.cols} 冻存盒「${res.data.name}」`, 'success');
    return true;
  }

  async updateCryoSlot(boxId, coord, payload) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return false;
    const today = toLocalDateString(new Date());
    const existing = box.slots[coord];
    const tissueType = (payload.tissueType || '').trim();
    if (!tissueType) {
      this.toast('请填写组织/样本类型', 'error');
      return false;
    }
    const animalId = (payload.animalId || '').trim() || null;
    box.slots[coord] = {
      sampleId: existing?.sampleId || uid('smp'),
      coord,
      label: (payload.label || '').trim() || `${animalId || ''} ${tissueType}`.trim(),
      cohortId: payload.cohortId || existing?.cohortId || null,
      animalId,
      tissueType,
      harvestDate: payload.harvestDate || existing?.harvestDate || today,
      color: payload.color || existing?.color || '#3F6F58',
      status: payload.status || 'stored',
      notes: (payload.notes || '').trim()
    };
    box.updatedAt = today;

    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    await this.reloadAll();
    this.toast(`冻存格 ${coord} 已保存`, 'success');
    return true;
  }

  async batchUpdateSlotStatus(boxId, coords, targetStatus) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return;
    let count = 0;
    for (const coord of coords) {
      if (box.slots[coord]) {
        if (targetStatus === 'empty') {
          delete box.slots[coord];
        } else {
          box.slots[coord].status = targetStatus;
        }
        count += 1;
      }
    }
    if (count === 0) {
      this.toast('选中的格子中没有可操作的样本', 'info');
      return;
    }
    box.updatedAt = toLocalDateString(new Date());
    await this.adapter.put('biobank', box);
    this.state.boxSelectedCoords = [];
    await this.reloadAll();
    const label = targetStatus === 'used' ? '已标记为已用完' : targetStatus === 'empty' ? '已清空' : '已恢复为在库';
    this.toast(`已对 ${count} 个冻存格完成「${label}」`, 'success');
  }

  async batchMoveSlots(sourceBoxId, coords, targetBoxId) {
    const sourceBox = clone(this.state.biobank.find((b) => b.boxId === sourceBoxId));
    if (!sourceBox) return false;

    const movableCoords = coords.filter((c) => sourceBox.slots[c] && sourceBox.slots[c].status !== 'used');
    if (movableCoords.length === 0) {
      this.toast('请选择包含在库样本的格子后再批量移动', 'info');
      return false;
    }

    const targetBox =
      sourceBoxId === targetBoxId
        ? sourceBox
        : clone(this.state.biobank.find((b) => b.boxId === targetBoxId));

    if (!targetBox) {
      this.toast('未找到目标冻存盒', 'error');
      return false;
    }

    const empty = findEmptyCoords(targetBox.rows, targetBox.cols, targetBox.slots, movableCoords.length);
    if (!empty.ok) {
      this.toast(empty.errors.join('；'), 'error');
      return false;
    }

    const movedEntries = movableCoords.map((c) => sourceBox.slots[c]);
    for (const c of movableCoords) {
      delete sourceBox.slots[c];
    }
    movedEntries.forEach((entry, idx) => {
      const destCoord = empty.coords[idx];
      targetBox.slots[destCoord] = {
        ...entry,
        coord: destCoord
      };
    });

    const today = toLocalDateString(new Date());
    sourceBox.updatedAt = today;
    targetBox.updatedAt = today;

    await this.adapter.put('biobank', sourceBox);
    if (sourceBoxId !== targetBoxId) {
      await this.adapter.put('biobank', targetBox);
    }
    this.state.boxSelectedCoords = [];
    this.state.boxMultiSelectMode = false;
    this.state.selectedBoxId = targetBox.boxId;
    this.state.highlightedSlotCoords = empty.coords;
    await this.reloadAll();
    this.toast(`已将 ${movedEntries.length} 个样本移入「${targetBox.name}」(${empty.coords.join(', ')})`, 'success');
    return true;
  }

  async updateCryoBoxInfo(boxId, patch) {
    const box = clone(this.state.biobank.find((b) => b.boxId === boxId));
    if (!box) return false;
    box.name = (patch.name || '').trim();
    const composedLoc = formatFreezerLocation({
      storageZone: patch.storageZone || box.storageZone || '-80℃',
      freezerName: patch.freezerName ?? '',
      shelfRack: patch.shelfRack ?? '',
      freezerLocation: patch.freezerLocation || box.freezerLocation
    });
    const parsed = parseFreezerLocation(composedLoc, {
      storageZone: patch.storageZone || box.storageZone,
      freezerName: patch.freezerName,
      shelfRack: patch.shelfRack
    });
    box.freezerLocation = composedLoc;
    box.storageZone = parsed.storageZone;
    box.freezerName = parsed.freezerName;
    box.shelfRack = parsed.shelfRack;
    box.notes = (patch.notes || '').trim();
    box.updatedAt = toLocalDateString(new Date());
    const res = validateCryoBox(box);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('biobank', res.data);
    await this.reloadAll();
    this.toast(`已更新冻存盒「${res.data.name}」`, 'success');
    return true;
  }

  async deleteCryoBox(boxId) {
    await this.adapter.delete('biobank', boxId);
    if (this.state.selectedBoxId === boxId) {
      this.state.selectedBoxId = null;
      this.state.selectedSlotCoord = 'A1';
      this.state.highlightedSlotCoords = [];
      this.state.boxSelectedCoords = [];
    }
    await this.reloadAll();
    this.toast('已删除冻存盒', 'info');
    return true;
  }

  async addRecipe(payload) {
    const recipe = {
      recipeId: uid('rec'),
      name: (payload.name || '').trim(),
      category: (payload.category || '').trim() || '常用缓冲液',
      baseVolumeMl: Number(payload.baseVolumeMl),
      ph: (payload.ph || '').trim(),
      storage: (payload.storage || '').trim() || '室温',
      benchTip: (payload.benchTip || '').trim(),
      components: payload.components
    };
    const res = validateRecipe(recipe);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('recipes', res.data);
    this.state.selectedRecipeId = res.data.recipeId;
    this.state.recipeTargetVolumeMl = res.data.baseVolumeMl;
    await this.reloadAll();
    this.toast(`已新增配方「${res.data.name}」`, 'success');
    return true;
  }

  async updateRecipe(recipeId, payload) {
    const existing = this.state.recipes.find((r) => r.recipeId === recipeId);
    if (!existing) return false;
    const recipe = {
      ...clone(existing),
      name: (payload.name || '').trim(),
      category: (payload.category || '').trim() || '常用缓冲液',
      baseVolumeMl: Number(payload.baseVolumeMl),
      ph: (payload.ph || '').trim(),
      storage: (payload.storage || '').trim() || '室温',
      benchTip: (payload.benchTip || '').trim(),
      components: payload.components
    };
    const res = validateRecipe(recipe);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('recipes', res.data);
    this.state.recipeTargetVolumeMl = res.data.baseVolumeMl;
    await this.reloadAll();
    this.toast(`已更新配方「${res.data.name}」`, 'success');
    return true;
  }

  async deleteRecipe(recipeId) {
    await this.adapter.delete('recipes', recipeId);
    if (this.state.selectedRecipeId === recipeId) {
      this.state.selectedRecipeId = null;
      this.state.recipeTargetVolumeMl = null;
    }
    await this.reloadAll();
    this.toast('已删除配方', 'info');
    return true;
  }

  async addTemplate({ name, category, description, stepsText }) {
    let steps;
    try {
      steps = parseSopStepsText(stepsText);
    } catch (err) {
      this.toast((err?.message || String(err)), 'error');
      return false;
    }
    const tpl = {
      templateId: uid('tpl'),
      name: (name || '').trim(),
      category: (category || '').trim() || '常规实验',
      description: (description || '').trim(),
      steps
    };
    const res = validateTemplate(tpl);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('templates', res.data);
    await this.reloadAll();
    this.toast(`已新增 SOP 模板「${res.data.name}」`, 'success');
    return true;
  }

  async updateTemplate(templateId, { name, category, description, stepsText }) {
    const existing = this.state.templates.find((t) => t.templateId === templateId);
    if (!existing) return false;
    let steps;
    try {
      steps = parseSopStepsText(stepsText);
    } catch (err) {
      this.toast((err?.message || String(err)), 'error');
      return false;
    }
    const tpl = {
      ...clone(existing),
      name: (name || '').trim(),
      category: (category || '').trim() || '常规实验',
      description: (description || '').trim(),
      steps
    };
    const res = validateTemplate(tpl);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('templates', res.data);
    await this.reloadAll();
    this.toast(`已更新 SOP 模板「${res.data.name}」`, 'success');
    return true;
  }

  async deleteTemplate(templateId) {
    await this.adapter.delete('templates', templateId);
    await this.reloadAll();
    this.toast('已删除 SOP 模板', 'info');
    return true;
  }

  getDilutionExportPayload() {
    const draft = this.state.dilutionDraft;
    if (draft.inputMode === 'single') {
      const res = calculateDilutionItem(draft.singleItem || {}, draft);
      return {
        title: (draft.recordTitle || '').trim() || `${res.name} → ${draft.targetConc} ${draft.targetUnit}`,
        targetConc: Number(draft.targetConc),
        targetUnit: draft.targetUnit,
        diluentName: draft.diluentName || 'Nuclease-free Water',
        items: String(draft.singleItem?.stockConc ?? '').trim() !== '' ? [res] : []
      };
    }
    const activeRows = (draft.rows || []).filter((r) => String(r.stockConc ?? '').trim() !== '');
    const batch = calculateBatchDilution({ ...draft, items: activeRows });
    return {
      title:
        (draft.recordTitle || '').trim() ||
        `${activeRows[0]?.name || '批量稀释'} 等 ${activeRows.length} 条 → ${draft.targetConc} ${draft.targetUnit}`,
      targetConc: Number(draft.targetConc),
      targetUnit: draft.targetUnit,
      diluentName: draft.diluentName || 'Nuclease-free Water',
      items: batch.items
    };
  }

  async saveDilutionRecord() {
    const draft = this.state.dilutionDraft;
    const payload = this.getDilutionExportPayload();
    if (!payload.items || payload.items.length === 0) {
      this.toast('请先填写至少 1 条有效的原液浓度', 'error');
      return null;
    }
    const entity = {
      dilutionId: uid('dil'),
      title: payload.title,
      createdAt: new Date().toISOString(),
      inputMode: draft.inputMode,
      calcMode: draft.calcMode,
      targetConc: Number(draft.targetConc),
      targetUnit: draft.targetUnit,
      fixedStockUl: Number(draft.fixedStockUl || 1),
      fixedFinalUl: Number(draft.fixedFinalUl || 20),
      minPipetteUl: Number(draft.minPipetteUl || 0.5),
      diluentName: draft.diluentName || 'Nuclease-free Water',
      moleculeType: draft.moleculeType || 'ssRNA',
      lengthNt: Number(draft.lengthNt || 100),
      customMwKda: Number(draft.customMwKda || 160),
      notes: (draft.recordNotes || '').trim(),
      items: payload.items.map((it) => ({
        name: it.name,
        stockConc: it.stockConc,
        stockUnit: it.stockUnit,
        targetConc: it.targetConc,
        targetUnit: it.targetUnit,
        dilutionFactor: it.dilutionFactor,
        stockUl: it.stockUl,
        diluentUl: it.diluentUl,
        finalUl: it.finalUl,
        status: it.status,
        warnings: it.warnings || [],
        enlargedPlan: it.enlargedPlan || null,
        twoStepPlan: it.twoStepPlan || null,
        suggestionText: it.suggestionText || ''
      }))
    };

    const res = validateDilution(entity);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return null;
    }
    await this.adapter.put('dilutions', res.data);
    this.state.expandedDilutionIds = Array.from(new Set([res.data.dilutionId, ...(this.state.expandedDilutionIds || [])]));
    await this.reloadAll();
    this.toast(`已保存稀释记录「${res.data.title}」`, 'success');
    return res.data;
  }

  async deleteDilutionRecord(dilutionId) {
    await this.adapter.delete('dilutions', dilutionId);
    this.state.expandedDilutionIds = (this.state.expandedDilutionIds || []).filter((id) => id !== dilutionId);
    await this.reloadAll();
    this.toast('已删除稀释记录', 'info');
    return true;
  }

  loadDilutionRecordIntoDraft(dilutionId) {
    const rec = this.state.dilutions.find((d) => d.dilutionId === dilutionId);
    if (!rec) return false;
    const rows = (rec.items || []).map((it, idx) => ({
      rowId: uid(`dil-row-${idx + 1}`),
      name: it.name,
      stockConc: it.stockConc,
      stockUnit: it.stockUnit
    }));
    const first = rows[0] || { rowId: 'single', name: 'Sample-1', stockConc: '', stockUnit: 'ng/µL' };
    this.setState({
      dilutionDraft: {
        ...createDefaultDilutionDraft(),
        inputMode: rec.inputMode || 'batch',
        calcMode: rec.calcMode || 'fixed_stock',
        targetConc: rec.targetConc,
        targetUnit: rec.targetUnit,
        fixedStockUl: rec.fixedStockUl || 1,
        fixedFinalUl: rec.fixedFinalUl || 20,
        minPipetteUl: rec.minPipetteUl || 0.5,
        diluentName: rec.diluentName || 'Nuclease-free Water',
        moleculeType: rec.moleculeType || 'ssRNA',
        lengthNt: rec.lengthNt || 100,
        customMwKda: rec.customMwKda || 160,
        recordTitle: rec.title || '',
        recordNotes: rec.notes || '',
        singleItem: { ...first, rowId: 'single' },
        rows: rows.length > 0 ? rows : createDefaultDilutionDraft().rows
      }
    });
    this.toast(`已将「${rec.title}」载入计算器`, 'info');
    return true;
  }

  async deleteEntityConfirmed({ entityType, entityId, parentId } = {}) {
    if (entityType === 'schedules') return this.deleteSchedule(entityId);
    if (entityType === 'schedule_step') return this.deleteScheduleStep(parentId, entityId);
    if (entityType === 'cohorts') return this.deleteCohort(entityId);
    if (entityType === 'cages') return this.deleteCage(parentId, entityId);
    if (entityType === 'animals') return this.deleteAnimal(parentId, entityId);
    if (entityType === 'breedings') return this.deleteBreeding(entityId);
    if (entityType === 'breeding-litter') return this.deleteBreedingLitter(parentId, entityId);
    if (entityType === 'projects') return this.deleteProject(entityId);
    if (entityType === 'project-entry') return this.deleteProjectEntry(parentId, entityId);
    if (entityType === 'assays') return this.deleteAssay(entityId);
    if (entityType === 'gel_lane') return this.deleteGelLane(parentId, Number(entityId));
    if (entityType === 'biobank') return this.deleteCryoBox(entityId);
    if (entityType === 'reagents') return this.deleteReagent(entityId);
    if (entityType === 'recipes') return this.deleteRecipe(entityId);
    if (entityType === 'templates') return this.deleteTemplate(entityId);
    if (entityType === 'dilutions') return this.deleteDilutionRecord(entityId);
    return false;
  }

  async applySopTemplate(templateId, options) {
    const tpl = this.state.templates.find((t) => t.templateId === templateId);
    if (!tpl) return false;
    const sched = instantiateSopTemplate(tpl, {
      scheduleId: uid('sched'),
      startDate: options.startDate || toLocalDateString(new Date()),
      title: (options.title || '').trim() || `${tpl.name} (${options.startDate || toLocalDateString(new Date())})`,
      linkedCohortId: options.linkedCohortId || null,
      linkedCageIds: options.linkedCageIds || []
    });

    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadAll();
    this.toast(`已套用 SOP「${tpl.name}」，生成 ${res.data.steps.length} 个排期步骤`, 'success', {
      label: '去今天页查看',
      onClick: () => this.setActiveTab('today')
    });
    return true;
  }

  async rollbackAuditLog(logId) {
    const log = clone(this.state.audit_logs.find((l) => l.logId === logId));
    if (!log) return;
    if (log.rolledBack) {
      this.toast('该日志已经执行过回滚', 'info');
      return;
    }
    const collection = log.entityType;
    if (!COLLECTIONS.includes(collection)) {
      this.toast(`不支持回滚实体类型: ${collection}`, 'error');
      return;
    }

    const snapshot = clone(log.beforeSnapshot);
    const idField = ID_FIELDS[collection];
    if (!snapshot || !snapshot[idField]) {
      this.toast('旧快照数据不完整，无法回滚', 'error');
      return;
    }

    await this.adapter.put(collection, snapshot);
    log.rolledBack = true;
    log.rolledBackAt = new Date().toISOString();
    await this.adapter.put('audit_logs', log);
    await this.reloadAll();
    this.toast(`已回滚「${log.targetPath}」至操作前完整快照！`, 'success');
  }

  saveGelAssay(assayId, mutator) {
    this._gelPendingOps = (this._gelPendingOps || 0) + 1;
    const prev = this._gelSaveChain || Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(async () => {
        const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
        if (!gel) return null;
        mutator(gel);
        const res = validateAssay(gel);
        if (!res.ok) {
          this.toast(res.errors.join('；'), 'error');
          return null;
        }
        this.state.assays = this.state.assays.map((a) => (a.assayId === assayId ? res.data : a));
        await this.adapter.put('assays', res.data);
        return res.data;
      })
      .finally(() => {
        this._gelPendingOps = Math.max(0, (this._gelPendingOps || 1) - 1);
        if (this._gelPendingOps === 0) {
          this.setState({ assays: this.state.assays });
        }
      });
    this._gelSaveChain = run;
    return run;
  }

  // --- Western Blot (wb_gel) CRUD ---
  async createWbAssay({
    name,
    gelType = '4-20%',
    markerProfileId = 'protein-pageruler-plus-250',
    laneCount = 10,
    dualMarkers = true
  }) {
    const assayId = uid('assay-wb');
    const draft = createDefaultWbAssay({
      assayId,
      name: String(name || '').trim() || 'WB 蛋白电泳实验',
      gelType,
      markerProfileId,
      laneCount,
      dualMarkers,
      date: toLocalDateString(new Date())
    });
    const res = validateAssay(draft);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedWbId = assayId;
    this.state.gelCategory = 'wb';
    this.state.wbViewMode = 'planner';
    await this.reloadAll();
    this.toast(`已创建 WB 实验「${res.data.name}」`, 'success');
    return true;
  }

  async _mutateWbAssay(assayId, mutator, { toastMsg = '', skipReload = false } = {}) {
    const wb = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel'));
    if (!wb) return false;
    const msgOrFalse = await mutator(wb);
    if (msgOrFalse === false) return false;
    const res = validateAssay(wb);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    this.state.assays = this.state.assays.map((a) => (a.assayId === assayId ? res.data : a));
    await this.adapter.put('assays', res.data);
    if (skipReload) {
      this.emit();
    } else {
      await this.reloadAll();
    }
    if (toastMsg) this.toast(toastMsg, 'success');
    return true;
  }

  async updateWbAssay(assayId, patch = {}) {
    return this._mutateWbAssay(assayId, (wb) => {
      if (patch.gelType !== undefined) wb.gelType = patch.gelType;
      if (patch.markerProfileId !== undefined) wb.markerProfileId = patch.markerProfileId;
      if (patch.dualMarkers !== undefined) {
        wb.dualMarkers = Boolean(patch.dualMarkers);
        const lanes = Array.isArray(wb.lanes) ? wb.lanes : [];
        if (lanes.length >= 3) {
          lanes[lanes.length - 1].isMarker = wb.dualMarkers;
          if (wb.dualMarkers) {
            lanes[lanes.length - 1].label = 'Marker';
          } else if (lanes[lanes.length - 1].label === 'Marker') {
            lanes[lanes.length - 1].label = `Sample ${lanes.length - 1}`;
          }
          wb.laneHeaderLabels = lanes.filter((l) => !l.isMarker).map((l) => l.label);
        }
      }
      if (patch.name !== undefined) wb.name = String(patch.name).trim() || wb.name;
    });
  }

  async updateWbLanesFromText(assayId, labelsText, { skipReload = false } = {}) {
    const labels = String(labelsText || '')
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        if (labels.length === 0) return;
        wb.laneHeaderLabels = labels;
        const sampleLanes = (wb.lanes || []).filter((l) => !l.isMarker);
        const neededSamples = labels.length;
        if (neededSamples === sampleLanes.length) {
          sampleLanes.forEach((l, i) => {
            l.label = labels[i];
          });
        } else {
          const next = [{ laneNumber: 1, label: 'Marker', isMarker: true }];
          labels.forEach((lbl, idx) => {
            next.push({ laneNumber: idx + 2, label: lbl, isMarker: false });
          });
          if (wb.dualMarkers) {
            next.push({ laneNumber: next.length + 1, label: 'Marker', isMarker: true });
          }
          wb.lanes = next;
        }
      },
      { toastMsg: skipReload ? '' : '已更新 WB 泳道表头', skipReload }
    );
  }

  async addWbTarget(assayId, { name, kda, kdaMax, antibody = '', dilution = '', isLoadingControl = false }) {
    const cleanName = String(name || '').trim();
    const mw = Number(kda);
    if (!cleanName || !Number.isFinite(mw) || mw <= 0) {
      this.toast('请填写有效的蛋白名称与分子量 (kDa)', 'error');
      return false;
    }
    const mwMax = Number(kdaMax);
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const targets = Array.isArray(wb.targets) ? wb.targets : [];
        targets.push({
          id: uid('wbt'),
          name: cleanName,
          kda: mw,
          kdaMax: Number.isFinite(mwMax) && mwMax >= mw ? mwMax : mw,
          antibody: String(antibody || '').trim(),
          dilution: String(dilution || '').trim(),
          isLoadingControl: Boolean(isLoadingControl),
          color: WB_TARGET_COLORS[targets.length % WB_TARGET_COLORS.length]
        });
        wb.targets = targets;
      },
      { toastMsg: `已添加目的蛋白「${cleanName} (${mw} kDa)」` }
    );
  }

  async deleteWbTarget(assayId, targetId) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        wb.targets = (wb.targets || []).filter((t) => t.id !== targetId);
      },
      { toastMsg: '已移除目的蛋白条带' }
    );
  }

  async autoSuggestWbCutLines(assayId) {
    return this._mutateWbAssay(assayId, (wb) => {
      const cuts = suggestWbCutLines(wb.targets || [], wb.gelType || '4-20%');
      wb.cutLinesKda = cuts;
      if (cuts.length === 0) {
        this.toast('当前蛋白间距过近或数量不足 2 条，无法自动切分', 'info');
      } else {
        this.toast(`已生成 ${cuts.length} 条水平裁膜线：${cuts.join(' / ')} kDa`, 'success');
      }
    });
  }

  async addWbCutLine(assayId, kda) {
    const val = Math.round(Number(kda));
    if (!Number.isFinite(val) || val <= 0) {
      this.toast('请输入有效的裁膜分子量 (kDa)', 'error');
      return false;
    }
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const set = new Set((wb.cutLinesKda || []).map((n) => Number(n)).filter((n) => n > 0));
        set.add(val);
        wb.cutLinesKda = Array.from(set).sort((a, b) => b - a);
      },
      { toastMsg: `已添加 ${val} kDa 裁膜线` }
    );
  }

  async deleteWbCutLine(assayId, kda) {
    const targetVal = Number(kda);
    return this._mutateWbAssay(assayId, (wb) => {
      wb.cutLinesKda = (wb.cutLinesKda || []).filter((n) => Number(n) !== targetVal);
    });
  }

  async addWbStrip(assayId, { label = '', kdaLabel = '' } = {}) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const strips = Array.isArray(wb.strips) ? wb.strips : [];
        strips.push({
          id: uid('wbs'),
          label: String(label || '').trim() || `Band ${strips.length + 1}`,
          kdaLabel: String(kdaLabel || '').trim(),
          mediaId: null,
          imageName: '',
          crop: { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0 },
          brightness: 0,
          contrast: 0,
          invert: false
        });
        wb.strips = strips;
      },
      { toastMsg: '已新增条带膜槽位' }
    );
  }

  async importWbStripImage(assayId, stripId, dbMediaRecord) {
    if (!dbMediaRecord?.mediaId) return false;
    const wbCurrent = this.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
    const prevMediaId = wbCurrent?.strips?.find((s) => s.id === stripId)?.mediaId || null;
    await this.adapter.putMedia(dbMediaRecord);
    const ok = await this._mutateWbAssay(
      assayId,
      (wb) => {
        const strip = (wb.strips || []).find((s) => s.id === stripId);
        if (!strip) return false;
        strip.mediaId = dbMediaRecord.mediaId;
        strip.imageName = dbMediaRecord.name || '';
      },
      { toastMsg: `已导入原图「${dbMediaRecord.name || 'WB 曝光图'}」` }
    );
    if (ok && prevMediaId && prevMediaId !== dbMediaRecord.mediaId && typeof this.adapter.deleteMedia === 'function') {
      await this.adapter.deleteMedia(prevMediaId).catch(() => {});
    }
    return ok;
  }

  async importWbStripMarkerImage(assayId, stripId, dbMediaRecord) {
    if (!dbMediaRecord?.mediaId) return false;
    const wbCurrent = this.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
    const prevMediaId = wbCurrent?.strips?.find((s) => s.id === stripId)?.markerMediaId || null;
    await this.adapter.putMedia(dbMediaRecord);
    const ok = await this._mutateWbAssay(
      assayId,
      (wb) => {
        const strip = (wb.strips || []).find((s) => s.id === stripId);
        if (!strip) return false;
        strip.markerMediaId = dbMediaRecord.mediaId;
        strip.markerImageName = dbMediaRecord.name || '';
        strip.overlayMode = 'merged';
      },
      { toastMsg: `已叠加白光 Marker 原图「${dbMediaRecord.name || 'Marker'}」` }
    );
    if (ok && prevMediaId && prevMediaId !== dbMediaRecord.mediaId && typeof this.adapter.deleteMedia === 'function') {
      await this.adapter.deleteMedia(prevMediaId).catch(() => {});
    }
    return ok;
  }

  async clearWbStripMarkerImage(assayId, stripId) {
    const wbCurrent = this.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
    const prevMediaId = wbCurrent?.strips?.find((s) => s.id === stripId)?.markerMediaId || null;
    const ok = await this._mutateWbAssay(
      assayId,
      (wb) => {
        const strip = (wb.strips || []).find((s) => s.id === stripId);
        if (!strip) return false;
        strip.markerMediaId = null;
        strip.markerImageName = '';
        strip.overlayMode = 'ecl';
      },
      { toastMsg: '已移除该条带白光 Marker 叠加图' }
    );
    if (ok && prevMediaId && typeof this.adapter.deleteMedia === 'function') {
      await this.adapter.deleteMedia(prevMediaId).catch(() => {});
    }
    return ok;
  }

  async setWbExportIncludeMarker(assayId, include) {
    return this._mutateWbAssay(assayId, (wb) => {
      wb.exportIncludeMarkerOverlay = Boolean(include);
    });
  }

  async saveWbStripRoisAndMeasurements(assayId, stripId, { rois, measurements, skipReload = false }) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const strip = (wb.strips || []).find((s) => s.id === stripId);
        if (!strip) return false;
        if (Array.isArray(rois)) strip.rois = rois;
        if (Array.isArray(measurements)) strip.measurements = measurements;
      },
      { skipReload }
    );
  }

  async updateWbDensitometryConfig(assayId, patch = {}, { skipReload = false } = {}) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const cur = wb.densitometry || { controlStripId: null, controlGroup: '', laneGroups: [] };
        wb.densitometry = {
          controlStripId: patch.controlStripId !== undefined ? (patch.controlStripId || null) : cur.controlStripId,
          controlGroup: patch.controlGroup !== undefined ? String(patch.controlGroup || '') : cur.controlGroup,
          laneGroups: Array.isArray(patch.laneGroups) ? patch.laneGroups.map((g) => String(g ?? '')) : cur.laneGroups
        };
      },
      { skipReload }
    );
  }

  async updateWbStrip(assayId, stripId, field, value, { skipReload = false } = {}) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        const strip = (wb.strips || []).find((s) => s.id === stripId);
        if (!strip) return false;
        if (field.startsWith('crop.')) {
          const key = field.slice(5);
          strip.crop = { ...(strip.crop || { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0 }), [key]: Number(value) || 0 };
        } else if (field === 'brightness' || field === 'contrast' || field === 'overlayOpacity' || field === 'overlayOffsetX' || field === 'overlayOffsetY') {
          strip[field] = Number(value) || 0;
        } else if (field === 'invert' || field === 'isLoadingControl') {
          strip[field] = Boolean(value);
          if (field === 'isLoadingControl' && value) {
            wb.densitometry = {
              ...(wb.densitometry || { controlStripId: null, controlGroup: '', laneGroups: [] }),
              controlStripId: stripId
            };
          }
        } else if (field === 'overlayMode' || field === 'polarity' || field === 'label' || field === 'kdaLabel') {
          strip[field] = String(value ?? '');
        }
      },
      { skipReload }
    );
  }

  async moveWbStrip(assayId, stripId, direction) {
    return this._mutateWbAssay(assayId, (wb) => {
      const strips = Array.isArray(wb.strips) ? wb.strips : [];
      const idx = strips.findIndex((s) => s.id === stripId);
      const nextIdx = idx + Number(direction);
      if (idx < 0 || nextIdx < 0 || nextIdx >= strips.length) return false;
      const [item] = strips.splice(idx, 1);
      strips.splice(nextIdx, 0, item);
      wb.strips = strips;
    });
  }

  async deleteWbStrip(assayId, stripId) {
    const wbCurrent = this.state.assays.find((a) => a.assayId === assayId && a.type === 'wb_gel');
    const targetStrip = wbCurrent?.strips?.find((s) => s.id === stripId);
    const mediaId = targetStrip?.mediaId || null;
    const markerMediaId = targetStrip?.markerMediaId || null;
    const ok = await this._mutateWbAssay(
      assayId,
      (wb) => {
        wb.strips = (wb.strips || []).filter((s) => s.id !== stripId);
        if (wb.densitometry?.controlStripId === stripId) {
          wb.densitometry.controlStripId = null;
        }
      },
      { toastMsg: '已移除该条带膜' }
    );
    if (ok && typeof this.adapter.deleteMedia === 'function') {
      if (mediaId) await this.adapter.deleteMedia(mediaId).catch(() => {});
      if (markerMediaId) await this.adapter.deleteMedia(markerMediaId).catch(() => {});
    }
    return ok;
  }

  // --- Reagents / Antibody Inventory CRUD ---
  async addReagent(payload) {
    const check = validateReagent({
      reagentId: uid('reag'),
      ...payload,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('reagents', check.data);
    await this.reloadAll();
    this.toast(`已录入「${check.data.name}」`, 'success');
    return true;
  }

  async updateReagent(reagentId, payload) {
    const existing = this.state.reagents.find((r) => r.reagentId === reagentId);
    if (!existing) return false;
    const check = validateReagent({
      ...existing,
      ...payload,
      reagentId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('reagents', check.data);
    await this.reloadAll();
    this.toast(`已更新「${check.data.name}」`, 'success');
    return true;
  }

  async deleteReagent(reagentId) {
    await this.adapter.delete('reagents', reagentId);
    await this.reloadAll();
    this.toast('已删除抗体/试剂记录', 'info');
    return true;
  }

  async cycleReagentStockStatus(reagentId) {
    const existing = this.state.reagents.find((r) => r.reagentId === reagentId);
    if (!existing) return false;
    const order = ['ok', 'low', 'empty'];
    const next = order[(order.indexOf(existing.stockStatus) + 1) % order.length];
    return this.updateReagent(reagentId, { stockStatus: next });
  }

  // --- qPCR ΔΔCt ---
  setPlateViewMode(mode) {
    const plateViewMode = mode === 'qpcr' ? 'qpcr' : 'design';
    this.setState({ plateViewMode });
  }

  async importPlateQpcrRows(assayId, rows = [], { overwrite = false } = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    if (!Array.isArray(rows) || !rows.length) {
      this.toast('未解析到有效的 qPCR Ct 行', 'error');
      return false;
    }

    const allCoords = [];
    for (let r = 0; r < plate.rows; r += 1) {
      const rl = String.fromCharCode(65 + r);
      for (let c = 1; c <= plate.cols; c += 1) {
        allCoords.push(`${rl}${c}`);
      }
    }
    let nextEmptyIdx = 0;
    const pickAutoCoord = () => {
      while (nextEmptyIdx < allCoords.length) {
        const c = allCoords[nextEmptyIdx];
        nextEmptyIdx += 1;
        const w = plate.wells[c];
        if (!w || (!w.gene && w.ct === null && !w.undetermined)) return c;
      }
      return null;
    };

    let imported = 0;
    if (overwrite) {
      for (const w of Object.values(plate.wells)) {
        w.gene = '';
        w.sampleName = '';
        w.sampleGroup = '';
        w.ct = null;
        w.undetermined = false;
        w.excluded = false;
      }
    }

    for (const row of rows) {
      const coord = row.well && allCoords.includes(row.well) ? row.well : pickAutoCoord();
      if (!coord) break;
      const existing = plate.wells[coord] || {
        coord,
        label: '',
        groupId: '',
        concentration: '',
        sampleId: null,
        animalId: null,
        cohortId: null,
        checked: false,
        notes: ''
      };
      plate.wells[coord] = {
        ...existing,
        coord,
        label: existing.label || row.sampleName || coord,
        gene: row.gene || existing.gene || '',
        sampleName: row.sampleName || existing.sampleName || existing.label || coord,
        sampleGroup: row.sampleGroup || existing.sampleGroup || '',
        ct: row.undetermined ? null : (row.ct ?? existing.ct ?? null),
        undetermined: Boolean(row.undetermined),
        excluded: false
      };
      imported += 1;
    }

    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已导入 ${imported} 条 qPCR Ct 数据至孔板`, 'success');
    return imported;
  }

  async updatePlateWellQpcr(assayId, coord, patch = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const existing = plate.wells[coord] || { coord, label: '', groupId: '', checked: false };
    plate.wells[coord] = { ...existing, ...patch, coord };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  }

  async togglePlateWellExcluded(assayId, coord) {
    const plate = this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96');
    const well = plate?.wells?.[coord];
    if (!well) return false;
    return this.updatePlateWellQpcr(assayId, coord, { excluded: !well.excluded });
  }

  async updatePlateQpcrConfig(assayId, patch = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    plate.qpcr = {
      refGenes: plate.qpcr?.refGenes || [],
      controlGroup: plate.qpcr?.controlGroup || '',
      sdThreshold: plate.qpcr?.sdThreshold ?? 0.5,
      sampleGroups: { ...(plate.qpcr?.sampleGroups || {}) },
      ...patch
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  }

  async batchAssignPlateGene(assayId, { groupId = '', coords = [], gene = '' } = {}) {
    const cleanGene = String(gene || '').trim();
    if (!cleanGene) return false;
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    let count = 0;
    const targetCoords = coords.length > 0
      ? coords
      : Object.values(plate.wells)
          .filter((w) => groupId && w.groupId === groupId)
          .map((w) => w.coord);
    for (const c of targetCoords) {
      if (!plate.wells[c]) plate.wells[c] = { coord: c, label: '', groupId: '', checked: false };
      plate.wells[c].gene = cleanGene;
      count += 1;
    }
    if (count === 0) {
      this.toast('请先选择目标分组或孔位', 'info');
      return false;
    }
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已将 ${count} 个孔位的基因设为「${cleanGene}」`, 'success');
    return true;
  }

  // --- Mouse Breeding & Lightweight Weight Tracking ---
  jumpToBreeding(breedingId) {
    this.setState({
      activeTab: 'animals',
      animalsSubTab: 'breeding',
      highlightedBreedingId: breedingId || null
    });
  }

  async addBreeding(payload) {
    const check = validateBreeding({
      breedingId: uid('breed'),
      pairedDate: toLocalDateString(new Date()),
      ...payload,
      litters: [],
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.setState({ highlightedBreedingId: check.data.breedingId });
    this.toast(`已创建繁育配笼「${check.data.name}」`, 'success');
    return check.data;
  }

  async updateBreeding(breedingId, patch) {
    const existing = this.state.breedings.find((b) => b.breedingId === breedingId);
    if (!existing) return false;
    const check = validateBreeding({
      ...existing,
      ...patch,
      breedingId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast(`已更新繁育配笼「${check.data.name}」`, 'success');
    return true;
  }

  async deleteBreeding(breedingId) {
    await this.adapter.delete('breedings', breedingId);
    await this.reloadAll();
    this.toast('已删除繁育配笼记录', 'info');
    return true;
  }

  async addBreedingLitter(breedingId, payload) {
    const existing = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    if (!existing) return false;
    const dob = String(payload.dob || '').trim();
    if (!dob) {
      this.toast('请填写出生日期 (DOB)', 'error');
      return false;
    }
    const tailDays = Math.max(1, Number(existing.tailSnipDays || 14));
    const weanDays = Math.max(1, Number(existing.weanDays || 21));
    const tailSnipDate = addDaysToDateString(dob, tailDays);
    const weanDate = addDaysToDateString(dob, weanDays);
    const litterId = uid('lit');

    let scheduleId = null;
    if (payload.autoCreateSchedule !== false) {
      const schedCandidate = validateSchedule({
        scheduleId: uid('sched'),
        title: `繁育里程碑 · ${existing.name} (${dob})`,
        startDate: dob,
        status: 'active',
        steps: [
          {
            stepId: uid('step'),
            title: `P${tailDays} 剪尾基因型鉴定 (${existing.name})`,
            scheduledDate: tailSnipDate,
            scheduledTime: '09:30',
            durationMinutes: 30,
            status: 'pending',
            linkedCohortId: existing.cohortId || null,
            linkedCageIds: existing.cageLabel ? [existing.cageLabel] : []
          },
          {
            stepId: uid('step'),
            title: `P${weanDays} 离乳分笼 (${existing.name})`,
            scheduledDate: weanDate,
            scheduledTime: '10:00',
            durationMinutes: 30,
            status: 'pending',
            linkedCohortId: existing.cohortId || null,
            linkedCageIds: existing.cageLabel ? [existing.cageLabel] : []
          }
        ]
      });
      if (schedCandidate.ok) {
        await this.adapter.put('schedules', schedCandidate.data);
        scheduleId = schedCandidate.data.scheduleId;
      }
    }

    existing.litters = [
      ...(existing.litters || []),
      {
        litterId,
        dob,
        bornCount: Math.max(0, Number(payload.bornCount) || 0),
        aliveCount: Math.max(0, Number(payload.aliveCount ?? payload.bornCount) || 0),
        maleCount: Math.max(0, Number(payload.maleCount) || 0),
        femaleCount: Math.max(0, Number(payload.femaleCount) || 0),
        tailSnipDate,
        weanDate,
        scheduleId,
        weaned: false,
        weanedAnimalIds: [],
        notes: String(payload.notes || '').trim()
      }
    ];
    existing.updatedAt = new Date().toISOString();

    const check = validateBreeding(existing);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast(
      scheduleId
        ? `已登记产仔 (${dob})，并自动生成 P${tailDays} 剪尾 (${tailSnipDate}) 与 P${weanDays} 离乳 (${weanDate}) 日程`
        : `已登记产仔 (${dob})`,
      'success'
    );
    return true;
  }

  async deleteBreedingLitter(breedingId, litterId) {
    const existing = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    if (!existing) return false;
    existing.litters = (existing.litters || []).filter((l) => l.litterId !== litterId);
    existing.updatedAt = new Date().toISOString();
    const check = validateBreeding(existing);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('breedings', check.data);
    await this.reloadAll();
    this.toast('已删除该胎产仔记录', 'info');
    return true;
  }

  async weanBreedingLitter(breedingId, litterId, options = {}) {
    const breeding = clone(this.state.breedings.find((b) => b.breedingId === breedingId));
    const litter = breeding?.litters?.find((l) => l.litterId === litterId);
    const cohort = clone(
      this.state.cohorts.find((c) => c.cohortId === (options.targetCohortId || breeding?.cohortId)) ||
        this.state.cohorts[0]
    );
    if (!breeding || !litter) return false;
    if (!cohort) {
      this.toast('请先在「实验批次与笼位」中创建一个目标动物批次后再离乳分笼', 'error');
      return false;
    }

    const plan = planLitterWeaning({
      breeding,
      litter,
      targetCohort: cohort,
      maleCount: options.maleCount,
      femaleCount: options.femaleCount,
      earTagPrefix: options.earTagPrefix,
      maleCageId: options.maleCageId,
      femaleCageId: options.femaleCageId,
      maleCageLabel: options.maleCageLabel,
      femaleCageLabel: options.femaleCageLabel
    });

    if (!plan.newAnimals.length) {
      this.toast('公鼠和母鼠离乳数量不能同时为 0', 'error');
      return false;
    }

    cohort.cages = [...(cohort.cages || []), ...plan.newCages];
    cohort.animals = [...(cohort.animals || []), ...plan.newAnimals];
    const cCheck = validateCohort(cohort);
    if (!cCheck.ok) {
      this.toast(cCheck.errors.join('；'), 'error');
      return false;
    }

    litter.weaned = true;
    litter.maleCount = Math.max(0, Number(options.maleCount) || 0);
    litter.femaleCount = Math.max(0, Number(options.femaleCount) || 0);
    litter.weanedAnimalIds = plan.newAnimals.map((a) => a.animalId);
    breeding.cohortId = breeding.cohortId || cohort.cohortId;
    breeding.updatedAt = new Date().toISOString();
    const bCheck = validateBreeding(breeding);
    if (!bCheck.ok) {
      this.toast(bCheck.errors.join('；'), 'error');
      return false;
    }

    await this.adapter.put('cohorts', cCheck.data);
    await this.adapter.put('breedings', bCheck.data);
    await this.reloadAll();
    this.toast(`离乳建档完成：${plan.summary}（已写入批次「${cohort.name}」）`, 'success');
    return true;
  }

  async recordCageWeights(cohortId, date, entries = []) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    if (!cohort) return false;
    const cleanDate = String(date || toLocalDateString(new Date())).trim();
    let updatedCount = 0;

    for (const ent of entries || []) {
      const g = Number(ent.grams);
      if (!Number.isFinite(g) || g <= 0) continue;
      const animal = cohort.animals.find((a) => a.animalId === ent.animalId);
      if (!animal) continue;
      const list = Array.isArray(animal.weights) ? [...animal.weights] : [];
      const existingIdx = list.findIndex((w) => w.date === cleanDate);
      const rec = {
        date: cleanDate,
        grams: Math.round(g * 100) / 100,
        note: String(ent.note || '').trim()
      };
      if (existingIdx >= 0) list[existingIdx] = rec;
      else list.push(rec);
      list.sort((a, b) => a.date.localeCompare(b.date));
      animal.weights = list;
      updatedCount += 1;
    }

    if (updatedCount === 0) {
      this.toast('请至少为 1 只小鼠填写有效体重 (g)', 'info');
      return false;
    }
    const check = validateCohort(cohort);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', check.data);
    await this.reloadAll();
    this.toast(`已保存 ${updatedCount} 只小鼠 ${cleanDate} 体重记录`, 'success');
    return true;
  }

  async addAnimalWeight(cohortId, animalId, { date, grams, note = '' }) {
    return this.recordCageWeights(cohortId, date, [{ animalId, grams, note }]);
  }

  async deleteAnimalWeight(cohortId, animalId, weightIndex) {
    const cohort = clone(this.state.cohorts.find((c) => c.cohortId === cohortId));
    const animal = cohort?.animals?.find((a) => a.animalId === animalId);
    if (!cohort || !animal || !Array.isArray(animal.weights)) return false;
    animal.weights.splice(weightIndex, 1);
    const check = validateCohort(cohort);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('cohorts', check.data);
    await this.reloadAll();
    this.toast('已删除体重记录', 'info');
    return true;
  }

  // --- Projects & ELN Notebook ---
  jumpToProjectEntry(projectId, entryId = null) {
    this.setState({
      activeTab: 'notebook',
      selectedProjectId: projectId || null,
      selectedEntryId: entryId || null
    });
  }

  async addProject(payload) {
    const nowIso = new Date().toISOString();
    const check = validateProject({
      projectId: uid('proj'),
      ...payload,
      entries: [],
      createdAt: nowIso,
      updatedAt: nowIso
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    this.state.selectedProjectId = check.data.projectId;
    await this.reloadAll();
    this.toast(`已新建课题「${check.data.name}」`, 'success');
    return check.data;
  }

  async updateProject(projectId, patch) {
    const existing = this.state.projects.find((p) => p.projectId === projectId);
    if (!existing) return false;
    const check = validateProject({
      ...existing,
      ...patch,
      projectId,
      updatedAt: new Date().toISOString()
    });
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast(`已更新课题「${check.data.name}」`, 'success');
    return true;
  }

  async deleteProject(projectId) {
    await this.adapter.delete('projects', projectId);
    if (this.state.selectedProjectId === projectId) this.state.selectedProjectId = null;
    await this.reloadAll();
    this.toast('已删除课题及其实验记录', 'info');
    return true;
  }

  async addProjectEntry(projectId, payload) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    const nowIso = new Date().toISOString();
    const entryId = uid('eln');
    project.entries = [
      {
        entryId,
        date: payload.date || toLocalDateString(new Date()),
        title: payload.title,
        purpose: payload.purpose || '',
        methods: payload.methods || '',
        results: payload.results || '',
        conclusion: payload.conclusion || '',
        tags: payload.tags || [],
        linkedCohortIds: payload.linkedCohortIds || [],
        linkedBreedingIds: payload.linkedBreedingIds || [],
        linkedAssayIds: payload.linkedAssayIds || [],
        linkedScheduleIds: payload.linkedScheduleIds || [],
        createdAt: nowIso,
        updatedAt: nowIso
      },
      ...(project.entries || [])
    ];
    project.updatedAt = nowIso;
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    this.state.selectedProjectId = projectId;
    this.state.selectedEntryId = entryId;
    await this.reloadAll();
    this.toast(`已保存实验记录「${payload.title}」`, 'success');
    return true;
  }

  async updateProjectEntry(projectId, entryId, patch) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    const idx = (project.entries || []).findIndex((e) => e.entryId === entryId);
    if (idx === -1) return false;
    const nowIso = new Date().toISOString();
    project.entries[idx] = {
      ...project.entries[idx],
      ...patch,
      entryId,
      updatedAt: nowIso
    };
    project.updatedAt = nowIso;
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast('已更新实验记录', 'success');
    return true;
  }

  async deleteProjectEntry(projectId, entryId) {
    const project = clone(this.state.projects.find((p) => p.projectId === projectId));
    if (!project) return false;
    project.entries = (project.entries || []).filter((e) => e.entryId !== entryId);
    project.updatedAt = new Date().toISOString();
    const check = validateProject(project);
    if (!check.ok) {
      this.toast(check.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('projects', check.data);
    await this.reloadAll();
    this.toast('已删除该条实验记录', 'info');
    return true;
  }

  saveGoogleClientId(clientId) {
    return this.saveGoogleCredentials({ clientId });
  }

  saveGoogleCredentials({ clientId, clientSecret } = {}) {
    this.driveAdapter.setCredentials({ clientId, clientSecret });
    void this.driveAdapter.persistSession(this.adapter).catch(() => {});
    this.setState({
      googleClientId: this.driveAdapter.clientId,
      googleClientSecret: this.driveAdapter.clientSecret,
      driveStatus: this.syncManager.getStatus()
    });
    this.toast(
      this.driveAdapter.clientId ? '已保存 Google OAuth 凭据' : '已清空 Client ID（纯本地模式）',
      'info'
    );
  }

  async pickDesktopDataDir() {
    if (typeof this.adapter.pickDataDir !== 'function') return;
    const picked = await this.adapter.pickDataDir();
    if (!picked) return;
    const mcpConfigSnippet =
      (await this.adapter.getMcpConfigSnippet?.().catch(() => '')) || this.state.mcpConfigSnippet;
    await this.reloadAll();
    this.setState({
      desktopDataDir: picked,
      mcpConfigSnippet,
      backendInfo: this.adapter.getBackendInfo()
    });
    this.toast(`已切换桌面端分片目录至：${picked}`, 'success');
  }

  async refreshFromDisk({ quiet = false } = {}) {
    await this.reloadAll();
    if (!quiet) {
      this.toast('已从本地分片目录重新加载最新数据', 'info');
    }
  }

  async saveNotificationPrefs(patch) {
    const notificationPrefs = await this.notifications.savePrefs(patch);
    await this.notifications.syncAllReminders({
      schedules: this.state.schedules,
      cohorts: this.state.cohorts
    });
    this.setState({ notificationPrefs });
    this.toast(`已保存提醒设置（每日笼位提醒 ${notificationPrefs.cageReminderTime}）`, 'success');
  }

  async requestNotificationPermission() {
    const notificationPermission = await this.notifications.requestPermission();
    await this.notifications.syncAllReminders({
      schedules: this.state.schedules,
      cohorts: this.state.cohorts
    });
    this.setState({ notificationPermission });
    this.toast(
      notificationPermission === 'granted' ? '已获取系统通知权限' : `通知权限状态：${notificationPermission}`,
      notificationPermission === 'granted' ? 'success' : 'info'
    );
  }

  async sendTestNotification() {
    const res = await this.notifications.sendTestNotification();
    this.setState({ notificationPermission: res.permission });
    this.toast(res.message, res.ok ? 'success' : 'info');
  }

  async connectGoogleDrive() {
    this._activeConnectPromise = true;
    try {
      await this.driveAdapter.authorize({ prompt: 'consent' });
      await this.driveAdapter.persistSession(this.adapter).catch(() => {});
      this.setState({ driveStatus: this.syncManager.getStatus() });
      this.toast('Google Drive 授权成功，正在首次同步…', 'success');
      await this.syncGoogleDriveNow();
    } catch (err) {
      this.setState({ driveStatus: this.syncManager.getStatus() });
      this.toast(`授权失败：${(err?.message || String(err))}`, 'error');
    } finally {
      this._activeConnectPromise = false;
    }
  }

  async handleIncomingOAuthUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url || this._activeConnectPromise || this._handlingOAuthUrl) return false;
    if (!url.includes('oauth2redirect') && !url.includes('code=') && !url.includes('error=')) {
      return false;
    }
    if (!hasPendingPkceSession()) {
      return false;
    }
    this._handlingOAuthUrl = true;
    try {
      await this.driveAdapter.completePendingOAuthCallback(url);
      await this.driveAdapter.persistSession(this.adapter).catch(() => {});
      this.setState({
        googleClientId: this.driveAdapter.clientId,
        googleClientSecret: this.driveAdapter.clientSecret,
        driveStatus: this.syncManager.getStatus()
      });
      this.toast('Google Drive 已恢复授权，正在同步…', 'success');
      await this.syncGoogleDriveNow();
      return true;
    } catch (err) {
      this.toast(`恢复授权失败：${(err?.message || String(err))}`, 'error');
      return false;
    } finally {
      this._handlingOAuthUrl = false;
    }
  }

  async completeManualOAuthCallback(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) {
      this.toast('请先粘贴浏览器重定向后的完整回调链接', 'info');
      return false;
    }
    if (this._handlingOAuthUrl) return false;
    this._handlingOAuthUrl = true;
    try {
      await this.driveAdapter.completePendingOAuthCallback(url);
      await this.driveAdapter.persistSession(this.adapter).catch(() => {});
      this.setState({
        googleClientId: this.driveAdapter.clientId,
        googleClientSecret: this.driveAdapter.clientSecret,
        driveStatus: this.syncManager.getStatus()
      });
      this.toast('已通过回调链接完成 Google Drive 授权，正在同步…', 'success');
      await this.syncGoogleDriveNow();
      return true;
    } catch (err) {
      this.toast(`手动回调失败：${(err?.message || String(err))}`, 'error');
      return false;
    } finally {
      this._handlingOAuthUrl = false;
    }
  }

  disconnectGoogleDrive() {
    this.driveAdapter.disconnect();
    void this.driveAdapter.persistSession(this.adapter, { clearRefresh: true }).catch(() => {});
    this.setState({ driveStatus: this.syncManager.getStatus() });
    this.toast('已断开 Google Drive 授权，保持纯本地离线', 'info');
  }

  async requestPinTodayWidget() {
    const LabAndroid = getCapacitorPlugins()?.LabAndroid || null;
    if (typeof LabAndroid?.requestPinTodayWidget !== 'function') {
      this.toast('仅 Android 安装包支持一键添加 2×4 桌面小部件', 'info');
      return false;
    }
    try {
      const res = await LabAndroid.requestPinTodayWidget();
      if (res?.requested) {
        this.toast('已向小米桌面发送添加「今日待办 (2×4)」确认弹窗', 'success');
        return true;
      }
      this.toast(
        '当前桌面启动器限制了自动钉选：请在手机桌面双指捏合 → 添加小组件 → 搜索「湿实验助手」2×4 卡片',
        'info'
      );
      return false;
    } catch (err) {
      this.toast(`添加小部件失败：${(err?.message || String(err))}`, 'error');
      return false;
    }
  }

  async openAndroidAppSettings() {
    const LabAndroid = getCapacitorPlugins()?.LabAndroid || null;
    if (typeof LabAndroid?.openAppSystemSettings !== 'function') {
      this.toast('请在手机 系统设置 → 应用管理 → 湿实验助手 中关闭省电限制', 'info');
      return false;
    }
    try {
      await LabAndroid.openAppSystemSettings();
      return true;
    } catch (err) {
      this.toast(`无法跳转系统应用设置：${(err?.message || String(err))}`, 'error');
      return false;
    }
  }

  async syncGoogleDriveNow() {
    try {
      const res = await this.syncManager.syncAllNow();
      await this.reloadAll();
      this.setState({ driveStatus: this.syncManager.getStatus() });
      if (res.conflicts?.length) {
        this.toast(`同步完成，检测到 ${res.conflicts.length} 个并发冲突副本（已保留本地与云端版本）`, 'info');
      } else {
        this.toast(`云端同步完成：上传 ${res.pushed} 个分片，拉取 ${res.pulled || 0} 个分片`, 'success');
      }
    } catch (err) {
      this.setState({ driveStatus: this.syncManager.getStatus() });
      this.toast(`同步失败：${(err?.message || String(err))}`, 'error');
    }
  }

  // --- Settings & Backup ---
  async exportJsonBackup() {
    return this.adapter.exportAll();
  }

  async importJsonBackup(bundle) {
    await this.adapter.importAll(bundle);
    await this.reloadAll();
    this.toast('已从 JSON 备份恢复全部实验数据', 'success');
  }

  async clearAllData() {
    await this.adapter.clearAll();
    this.syncManager.dirtyQueue?.clear();
    this.state.animalsSubTab = 'cohorts';
    this.state.highlightedBreedingId = null;
    this.state.weightCohortId = null;
    this.state.weightGroupBy = 'group';
    this.state.selectedPlateId = null;
    this.state.plateViewMode = 'design';
    this.state.qpcrSelectedGene = null;
    this.state.selectedProjectId = null;
    this.state.selectedEntryId = null;
    this.state.elnDateFrom = '';
    this.state.elnDateTo = '';
    this.state.selectedGelId = null;
    this.state.selectedWbId = null;
    this.state.wbSelectedQuantStripId = null;
    this.state.wbQuantChartTargetId = null;
    this.state.selectedCrisprId = null;
    this.state.selectedCrisprBatchId = 'all';
    this.state.crisprDraft = createDefaultCrisprDraft();
    this.state.biobankViewMode = 'spatial';
    this.state.biobankZoneFilter = 'all';
    this.state.reagentCategoryFilter = 'all';
    this.state.reagentStockFilter = 'all';
    this.state.reagentSearchQuery = '';
    this.state.commandPaletteOpen = false;
    this.state.commandQuery = '';
    this.state.commandCategory = 'all';
    this.state.commandActiveIndex = 0;
    this.state.selectedBoxId = null;
    this.state.selectedRecipeId = null;
    this.state.selectedSlotCoord = null;
    this.state.selectedWellCoord = null;
    this.state.highlightedSlotCoords = [];
    this.state.highlightedCageId = null;
    this.state.selectedCohortFilter = 'all';
    this.state.expandedDilutionIds = [];
    this.state.expandedAuditIds = [];
    this.state.todaySelectedDate = null;
    this.state.dilutionDraft = createDefaultDilutionDraft();
    await this.reloadAll();
    this.toast('已清空全部本地数据', 'info');
  }
}
