import {
  deepClone,
  isScheduleExpired,
  toLocalDateString,
  validateSchedule
} from '../../../shared/src/index.js';
import { COLLECTIONS, ID_FIELDS } from '../storage/adapter.js';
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
import { uid } from '../utils/dom.js';
import {
  findShortcutConflict,
  loadShortcuts,
  resetShortcuts,
  saveShortcuts
} from '../utils/shortcuts.js';
import {
  getThemeMeta,
  getToggledThemeId,
  normalizeThemeId
} from '../utils/themes.js';
import { animalMethods } from './store-animals.js';
import { molecularMethods } from './store-molecular.js';
import { biobankMethods } from './store-biobank.js';
import { notebookMethods } from './store-notebook.js';

const LS_THEME_KEY = 'lab_assistant_theme_v1';
const LS_SIDEBAR_KEY = 'lab_assistant_sidebar_collapsed';

function safeReadTheme() {
  try {
    const val = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_THEME_KEY) : null;
    return normalizeThemeId(val);
  } catch (_err) {
    return normalizeThemeId('');
  }
}

function safeReadSidebarCollapsed() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(LS_SIDEBAR_KEY) === '1';
  } catch (_err) {
    return false;
  }
}

export function detectIsMobileViewport() {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 780px)').matches;
  }
  return Number(window.innerWidth || 1280) <= 780;
}

const clone = deepClone;

export class LabStore {
  constructor() {
    const { runtime, adapter } = createPlatformStorageAdapter();
    this.runtime = runtime;
    this.adapter = adapter;
    this.driveAdapter = new GoogleDriveAdapter({
      runtime: this.runtime,
      onAuthInvalidated: () => {
        void this.driveAdapter.persistSession(this.adapter, { clearRefresh: true }).catch(() => {});
        if (this.state.ready) {
          this.state.driveStatus = this.syncManager.getStatus();
          this.emit('drive');
          if (this.state.modal) {
            this.emit('modal');
          }
        }
      }
    });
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
          this.emit('drive');
        }
      }
    });

    // Automatically queue 5s debounced Drive sync whenever any collection entity is saved or deleted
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
    const rawDelete = this.adapter.delete.bind(this.adapter);
    this.adapter.delete = async (collection, id) => {
      const deleted = await rawDelete(collection, id);
      if (COLLECTIONS.includes(collection) && id) {
        this.syncManager.markDeleted(collection, id);
      }
      return deleted;
    };
    const rawClearAll = this.adapter.clearAll.bind(this.adapter);
    this.adapter.clearAll = async () => {
      this.syncManager.suspendTracking = true;
      try {
        return await rawClearAll();
      } finally {
        this.syncManager.suspendTracking = false;
        this.syncManager.resetLocalSyncState();
      }
    };

    const initialMobile = detectIsMobileViewport();
    this.listeners = new Set();
    this.state = {
      ready: false,
      runtime: this.runtime,
      backendInfo: { backend: 'memory', label: '初始化中...', persistent: false },
      desktopDataDir: '',
      mcpConfigSnippet: '',
      theme: safeReadTheme(), // 7-theme ID, default 'tongji-light'
      isMobileViewport: initialMobile,
      sidebarCollapsed: safeReadSidebarCollapsed(),
      expandedCageIds: {},
      shortcuts: loadShortcuts(),
      activeTab: 'today', // 'today' | 'animals' | 'molecular' | 'biobank' | 'notebook'
      animalsSubTab: initialMobile ? 'hub' : 'cohorts', // 'hub' | 'cohorts' | 'breeding' | 'weights'
      molecularSubTab: initialMobile ? 'hub' : 'gel', // 'hub' | 'gel' | 'crispr' | 'qpcr' | 'plate'
      gelCategory: 'agarose', // 'agarose' | 'wb'
      biobankSubTab: initialMobile ? 'hub' : 'cryobox', // 'hub' | 'cryobox' | 'reagents' | 'dilution' | 'recipes' | 'sop_audit'
      cryoBoxDisplayMode: 'grid', // 'grid' | 'table'
      cryoBatchDraft: null,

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
      todayCalendarMode: 'month', // 'month' | 'week'
      todayCalendarCursor: null,
      todayCalendarFilter: 'all', // 'all' | 'step' | 'cage_check' | 'breeding_milestone'
      todaySchedulesExpanded: false,
      todayArchivedSchedulesExpanded: false,
      animalFilter: 'all', // 'all' | 'due'
      selectedCohortFilter: 'all',
      highlightedCageId: null,
      inspectAnimalId: null,
      highlightedBreedingId: null,
      weightCohortId: null,
      weightGroupBy: 'group', // 'group' | 'genotype'

      selectedPlateId: null,
      selectedQpcrPlateId: null,
      qpcrStep: 'design', // 'design' | 'bench' | 'analyze'
      plateListFilter: 'general', // 'general' | 'all'
      plateViewMode: 'design', // legacy fallback
      qpcrSelectedGene: null,
      selectedWellCoord: null,
      selectedWellCoords: [],
      wellSelectionAnchor: null,
      qpcrMultiSelectMode: false,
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
      customMarkerProfiles: [],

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

  emit(channel = 'all') {
    for (const fn of this.listeners) {
      fn(this.state, channel);
    }
  }

  setState(patch) {
    const keys = Object.keys(patch || {});
    Object.assign(this.state, patch);
    let channel = 'all';
    if (keys.length > 0 && keys.every((k) => k === 'modal')) {
      channel = 'modal';
    } else if (
      keys.length > 0 &&
      keys.every((k) => k === 'commandPaletteOpen' || k === 'commandQuery' || k === 'commandActiveIndex' || k === 'commandCategory')
    ) {
      channel = 'cmd';
    }
    this.emit(channel);
  }

  toast(message, kind = 'success', action = null) {
    const id = uid('toast');
    const item = { id, message, kind, action };
    this.state.toasts = [...this.state.toasts, item].slice(-1);
    this.emit('toast');
    setTimeout(() => {
      this.dismissToast(id);
    }, 2800);
  }

  dismissToast(id) {
    if (!this.state.toasts.some((t) => t.id === id)) return;
    this.state.toasts = this.state.toasts.filter((t) => t.id !== id);
    this.emit('toast');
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
    return this.reloadCollections([...COLLECTIONS, 'meta_custom_markers']);
  }

  async reloadCollections(collections = []) {
    const requested = new Set(Array.isArray(collections) ? collections : []);
    if (requested.size === 0) return;
    const targetCols = COLLECTIONS.filter((c) => requested.has(c));
    const loadMarkers = requested.has('meta_custom_markers');

    const [colResults, customProfilesRec] = await Promise.all([
      Promise.all(targetCols.map((c) => this.adapter.list(c))),
      loadMarkers
        ? this.adapter.get('meta', 'custom_marker_profiles_v1').catch(() => null)
        : Promise.resolve(null)
    ]);

    const patch = {};
    targetCols.forEach((c, idx) => {
      const items = colResults[idx];
      if (c === 'audit_logs') items.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      else if (c === 'dilutions') items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      else if (c === 'breedings') items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      else if (c === 'projects') items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      patch[c] = items;
    });

    if (patch.assays) {
      const plates = patch.assays.filter((a) => a.type === 'plate_96');
      const qpcrPlates = plates.filter((p) => p.assaySubtype === 'qPCR');
      const generalPlates = plates.filter((p) => p.assaySubtype !== 'qPCR');
      const gels = patch.assays.filter((a) => a.type === 'dna_gel');
      const wbs = patch.assays.filter((a) => a.type === 'wb_gel');
      const crisprs = patch.assays.filter((a) => a.type === 'crispr_qc');

      const platePool = this.state.plateListFilter === 'all' ? plates : generalPlates;
      patch.selectedPlateId = platePool.some((p) => p.assayId === this.state.selectedPlateId)
        ? this.state.selectedPlateId
        : platePool[0]?.assayId || null;
      patch.selectedQpcrPlateId = qpcrPlates.some((p) => p.assayId === this.state.selectedQpcrPlateId)
        ? this.state.selectedQpcrPlateId
        : qpcrPlates[0]?.assayId || null;
      patch.selectedGelId = gels.some((g) => g.assayId === this.state.selectedGelId)
        ? this.state.selectedGelId
        : gels[0]?.assayId || null;
      patch.selectedWbId = wbs.some((w) => w.assayId === this.state.selectedWbId)
        ? this.state.selectedWbId
        : wbs[0]?.assayId || null;
      patch.selectedCrisprId = crisprs.some((c) => c.assayId === this.state.selectedCrisprId)
        ? this.state.selectedCrisprId
        : crisprs[0]?.assayId || null;
    }

    if (patch.biobank) {
      patch.selectedBoxId = patch.biobank.some((b) => b.boxId === this.state.selectedBoxId)
        ? this.state.selectedBoxId
        : patch.biobank[0]?.boxId || null;
    }

    if (patch.recipes) {
      patch.selectedRecipeId = patch.recipes.some((r) => r.recipeId === this.state.selectedRecipeId)
        ? this.state.selectedRecipeId
        : patch.recipes[0]?.recipeId || null;
      const currentRecipe = patch.recipes.find((r) => r.recipeId === patch.selectedRecipeId);
      patch.recipeTargetVolumeMl =
        this.state.recipeTargetVolumeMl && patch.recipes.some((r) => r.recipeId === this.state.selectedRecipeId)
          ? this.state.recipeTargetVolumeMl
          : currentRecipe?.baseVolumeMl || 100;
    }

    if (patch.cohorts) {
      patch.weightCohortId = patch.cohorts.some((c) => c.cohortId === this.state.weightCohortId)
        ? this.state.weightCohortId
        : patch.cohorts[0]?.cohortId || null;
    }

    if (patch.projects) {
      patch.selectedProjectId = patch.projects.some((p) => p.projectId === this.state.selectedProjectId)
        ? this.state.selectedProjectId
        : patch.projects[0]?.projectId || null;
    }

    if (loadMarkers) {
      patch.customMarkerProfiles = Array.isArray(customProfilesRec?.value)
        ? customProfilesRec.value.filter((p) => p && p.id && p.name && Array.isArray(p.bands) && p.bands.length >= 2)
        : [];
    }

    if (patch.schedules) {
      patch.schedules = await this.autoArchiveExpiredSchedules(patch.schedules);
    }

    this.setState(patch);

    const schedules = patch.schedules ?? this.state.schedules;
    const cohorts = patch.cohorts ?? this.state.cohorts;
    const breedings = patch.breedings ?? this.state.breedings;
    if (requested.has('schedules') || requested.has('cohorts')) {
      this.notifications.syncAllReminders({ schedules, cohorts }).catch(() => {});
    }
    if (requested.has('schedules') || requested.has('cohorts') || requested.has('breedings')) {
      syncAndroidTodayWidget({
        schedules,
        cohorts,
        breedings,
        runtime: this.runtime,
        plugins: getCapacitorPlugins()
      }).catch(() => {});
    }
  }

  // --- Theme & Navigation ---
  setTheme(nextTheme) {
    const theme = normalizeThemeId(nextTheme);
    const meta = getThemeMeta(theme);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LS_THEME_KEY, theme);
    } catch (_err) {
      // Ignore storage quota errors
    }
    if (typeof document !== 'undefined') {
      if (document.documentElement) {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.scheme = meta.scheme;
      }
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', meta.metaColor);
    }
    this.setState({ theme });
  }

  toggleTheme() {
    this.setTheme(getToggledThemeId(this.state.theme));
  }

  toggleSidebar() {
    const next = !this.state.sidebarCollapsed;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_SIDEBAR_KEY, next ? '1' : '0');
      }
    } catch (_err) {
      // Ignore storage quota errors
    }
    this.setState({ sidebarCollapsed: next });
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
      } else if (item.id === 'act-open-theme-picker') {
        this.setState({ modal: { type: 'settings', section: 'appearance', mobileDetail: true } });
      } else if (item.id === 'act-theme-tongji-light') {
        this.setTheme('tongji-light');
      } else if (item.id === 'act-theme-tongji-dark') {
        this.setTheme('tongji-dark');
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

  setViewportMode(isMobile) {
    const nextMobile = Boolean(isMobile);
    if (nextMobile === Boolean(this.state.isMobileViewport)) return;
    const patch = { isMobileViewport: nextMobile };
    if (!nextMobile) {
      if (!['cohorts', 'breeding', 'weights'].includes(this.state.animalsSubTab)) {
        patch.animalsSubTab = 'cohorts';
      }
      if (!['gel', 'crispr', 'qpcr', 'plate'].includes(this.state.molecularSubTab)) {
        patch.molecularSubTab = 'gel';
      }
      if (!['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit'].includes(this.state.biobankSubTab)) {
        patch.biobankSubTab = 'cryobox';
      }
    }
    this.setState(patch);
  }

  updateShortcut(id, patch = {}) {
    const cur = this.state.shortcuts || {};
    const prevEntry = cur[id] || { combo: '', enabled: true };
    const nextEntry = {
      combo: patch.combo !== undefined ? String(patch.combo || '').trim() : prevEntry.combo,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prevEntry.enabled !== false
    };
    if (nextEntry.enabled && nextEntry.combo) {
      const conflict = findShortcutConflict(cur, id, nextEntry.combo);
      if (conflict) {
        this.toast(`快捷键冲突：该按键已用于「${conflict.label}」`, 'error');
        return false;
      }
    }
    const nextMap = saveShortcuts({ ...cur, [id]: nextEntry });
    this.state.shortcuts = nextMap;
    this.emit('modal');
    return true;
  }

  resetAllShortcuts() {
    this.state.shortcuts = resetShortcuts();
    this.emit('modal');
    this.toast('已恢复全部默认快捷键', 'success');
  }

  setActiveTab(tab) {
    const patch = { activeTab: tab, plateBenchMode: false };
    if (this.state.isMobileViewport) {
      if (tab === 'animals') patch.animalsSubTab = 'hub';
      else if (tab === 'molecular') patch.molecularSubTab = 'hub';
      else if (tab === 'biobank') patch.biobankSubTab = 'hub';
    } else {
      if (tab === 'animals' && !['cohorts', 'breeding', 'weights'].includes(this.state.animalsSubTab)) {
        patch.animalsSubTab = 'cohorts';
      } else if (tab === 'molecular' && !['gel', 'crispr', 'qpcr', 'plate'].includes(this.state.molecularSubTab)) {
        patch.molecularSubTab = 'gel';
      } else if (
        tab === 'biobank' &&
        !['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit'].includes(this.state.biobankSubTab)
      ) {
        patch.biobankSubTab = 'cryobox';
      }
    }
    this.setState(patch);
  }

  navigateBack() {
    const { activeTab, biobankSubTab, biobankViewMode, animalsSubTab, molecularSubTab, isMobileViewport } = this.state;
    if (activeTab === 'biobank' && biobankSubTab === 'cryobox' && biobankViewMode === 'grid') {
      this.setState({ biobankViewMode: 'spatial', cryoBoxDisplayMode: 'grid', cryoBatchDraft: null });
      return true;
    }
    if (!isMobileViewport) {
      return false;
    }
    if (activeTab === 'biobank' && biobankSubTab && biobankSubTab !== 'hub') {
      this.setState({ biobankSubTab: 'hub' });
      return true;
    }
    if (activeTab === 'animals' && animalsSubTab && animalsSubTab !== 'hub') {
      this.setState({ animalsSubTab: 'hub' });
      return true;
    }
    if (activeTab === 'molecular' && molecularSubTab && molecularSubTab !== 'hub') {
      this.setState({ molecularSubTab: 'hub' });
      return true;
    }
    return false;
  }

  jumpToCryoSlot(boxId, coord) {
    this.setState({
      activeTab: 'biobank',
      biobankSubTab: 'cryobox',
      biobankViewMode: 'grid',
      cryoBoxDisplayMode: 'grid',
      cryoBatchDraft: null,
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
      animalsSubTab: 'cohorts',
      animalFilter: 'all',
      selectedCohortFilter: cohortId || 'all',
      highlightedCageId: cageId,
      plateBenchMode: false
    });
  }

  jumpToAssay(assayId, subTab = 'plate') {
    const targetAssay = (this.state.assays || []).find((a) => a.assayId === assayId);
    const resolvedSubTab =
      subTab === 'plate' && targetAssay?.type === 'plate_96' && targetAssay?.assaySubtype === 'qPCR'
        ? 'qpcr'
        : subTab;
    const patch = {
      activeTab: 'molecular',
      molecularSubTab: resolvedSubTab,
      plateBenchMode: false
    };
    if (resolvedSubTab === 'qpcr') patch.selectedQpcrPlateId = assayId;
    if (resolvedSubTab === 'plate') patch.selectedPlateId = assayId;
    if (resolvedSubTab === 'gel') patch.selectedGelId = assayId;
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

  async autoArchiveExpiredSchedules(schedulesList = []) {
    const today = toLocalDateString(new Date());
    const out = [];
    for (const sched of schedulesList || []) {
      if (sched && !sched.archived && isScheduleExpired(sched, today)) {
        const next = { ...sched, archived: true, archivedAt: today };
        const res = validateSchedule(next);
        if (res.ok) {
          await this.adapter.put('schedules', res.data).catch(() => {});
          out.push(res.data);
          continue;
        }
      }
      out.push(sched);
    }
    return out;
  }

  async createScheduleOrStep(payload) {
    const today = toLocalDateString(new Date());
    const mode = payload.mode === 'existing' && payload.existingScheduleId ? 'existing' : 'new';
    const stepTitle = (payload.stepTitle || '').trim();
    const rawSchedTitle = (payload.scheduleTitle || '').trim();
    const startDate = (payload.startDate || payload.scheduledDate || '').trim() || today;
    const rawEndDate = (payload.endDate || '').trim();
    const scheduledDate = (payload.scheduledDate || startDate).trim() || startDate;
    const scheduledTime = (payload.scheduledTime || '').trim() || '09:00';
    const durationMinutes = Math.max(1, Number.parseInt(payload.durationMinutes || '30', 10) || 30);
    const color = /^#[0-9A-Fa-f]{3,8}$/.test(String(payload.color || '').trim())
      ? String(payload.color).trim()
      : '#1E5A94';
    const linkedCohortId = (payload.linkedCohortId || '').trim() || null;
    const linkedCageIds = Array.isArray(payload.linkedCageIds) ? payload.linkedCageIds.filter(Boolean) : [];
    const linkedSamples = Array.isArray(payload.linkedSamples) ? payload.linkedSamples : [];

    if (mode === 'existing' && !stepTitle) {
      this.toast('请填写实验步骤名称', 'error');
      return false;
    }
    if (mode === 'new' && !stepTitle && !rawSchedTitle) {
      this.toast('请填写排期标题或步骤名称', 'error');
      return false;
    }

    const newStep = stepTitle
      ? {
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
        }
      : null;

    let targetSched;
    if (mode === 'existing') {
      targetSched = clone(this.state.schedules.find((s) => s.scheduleId === payload.existingScheduleId));
      if (!targetSched) {
        this.toast('未找到所选排期', 'error');
        return false;
      }
      targetSched.steps.push(newStep);
    } else {
      const scheduleTitle = rawSchedTitle || `${stepTitle} (${startDate})`;
      targetSched = {
        scheduleId: uid('sched'),
        title: scheduleTitle,
        templateId: null,
        startDate,
        endDate: rawEndDate || null,
        color,
        archived: false,
        archivedAt: null,
        autoArchiveDisabled: false,
        status: 'active',
        googleCalendarSyncStatus: 'unconfigured',
        steps: newStep ? [newStep] : []
      };
    }

    const res = validateSchedule(targetSched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    const jumpDate = newStep ? scheduledDate : startDate;
    if (jumpDate >= today) {
      this.state.todaySelectedDate = jumpDate;
    }
    await this.reloadAll();
    this.toast(
      newStep ? `已添加实验步骤「${stepTitle}」` : `已新建排期「${res.data.title}」`,
      'success'
    );
    return true;
  }

  async updateScheduleMeta(scheduleId, patch = {}) {
    const sched = clone(this.state.schedules.find((s) => s.scheduleId === scheduleId));
    if (!sched) {
      this.toast('未找到目标排期', 'error');
      return false;
    }
    const today = toLocalDateString(new Date());
    const nextTitle = patch.title !== undefined ? String(patch.title || '').trim() : sched.title;
    if (!nextTitle) {
      this.toast('排期标题不能为空', 'error');
      return false;
    }
    const nextStart = patch.startDate !== undefined ? String(patch.startDate || '').trim() : sched.startDate;
    const nextEndRaw = patch.endDate !== undefined ? String(patch.endDate || '').trim() : (sched.endDate || '');
    const nextColor = patch.color !== undefined ? String(patch.color || '').trim() : (sched.color || '#1E5A94');
    sched.title = nextTitle;
    sched.startDate = nextStart;
    sched.endDate = nextEndRaw || null;
    sched.color = /^#[0-9A-Fa-f]{3,8}$/.test(nextColor) ? nextColor : '#1E5A94';
    if (sched.endDate && sched.endDate >= today) {
      sched.autoArchiveDisabled = false;
      sched.archived = false;
      sched.archivedAt = null;
    }
    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadAll();
    this.toast('已保存排期设置', 'success');
    return true;
  }

  async toggleScheduleArchived(scheduleId, archived) {
    const sched = clone(this.state.schedules.find((s) => s.scheduleId === scheduleId));
    if (!sched) return false;
    const today = toLocalDateString(new Date());
    if (archived) {
      sched.archived = true;
      sched.archivedAt = today;
      sched.autoArchiveDisabled = false;
    } else {
      sched.archived = false;
      sched.archivedAt = null;
      sched.autoArchiveDisabled = true;
    }
    const res = validateSchedule(sched);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('schedules', res.data);
    await this.reloadAll();
    this.toast(archived ? '已归档该排期' : '已恢复为进行中排期', 'success');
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
    if (sched.steps.length === 0 && !sched.endDate) {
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

  saveGoogleClientId(clientId) {
    return this.saveGoogleCredentials({ clientId });
  }

  resetGoogleCredentialsToBuiltIn() {
    return this.saveGoogleCredentials({ clientId: '', clientSecret: '' });
  }

  saveGoogleCredentials({ clientId, clientSecret } = {}) {
    this.driveAdapter.setCredentials({ clientId, clientSecret });
    void this.driveAdapter.persistSession(this.adapter).catch(() => {});
    this.setState({
      googleClientId: this.driveAdapter.clientId,
      googleClientSecret: this.driveAdapter.clientSecret,
      driveStatus: this.syncManager.getStatus()
    });
    const clearedToDefault = !String(clientId || '').trim() && Boolean(this.driveAdapter.clientId);
    this.toast(
      clearedToDefault
        ? '已恢复默认内置 Google OAuth 凭据'
        : this.driveAdapter.clientId
          ? '已保存 Google OAuth 凭据'
          : '已清空 Client ID（纯本地模式）',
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
      const status = this.syncManager.getStatus();
      this.setState({ driveStatus: status });
      const deletedCount = (res.deletedRemote || 0) + (res.deletedLocal || 0);
      const deletedSuffix = deletedCount > 0 ? `，同步删除 ${deletedCount} 个分片` : '';
      const allConflicts = status.conflicts || [];
      if (allConflicts.length > 0) {
        this.toast(
          `同步完成，检测到云端存在 ${allConflicts.length} 个冲突副本，请在设置页查看或归档${deletedSuffix}`,
          'info'
        );
      } else {
        this.toast(`云端同步完成：上传 ${res.pushed} 个分片，拉取 ${res.pulled || 0} 个分片${deletedSuffix}`, 'success');
      }
    } catch (err) {
      this.setState({ driveStatus: this.syncManager.getStatus() });
      this.toast(`同步失败：${(err?.message || String(err))}`, 'error');
    }
  }

  async archiveDriveConflicts() {
    try {
      const res = await this.syncManager.archiveAllConflicts();
      this.setState({ driveStatus: this.syncManager.getStatus() });
      if (this.state.modal) this.emit('modal');
      this.toast(`已将 ${res.archived} 个冲突副本归档至 /LabAssistant/_conflict_archive`, 'success');
      return res;
    } catch (err) {
      this.toast(`归档冲突副本失败：${(err?.message || String(err))}`, 'error');
      return { archived: 0 };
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
    const isMobile = Boolean(this.state.isMobileViewport);
    this.state.animalsSubTab = isMobile ? 'hub' : 'cohorts';
    this.state.molecularSubTab = isMobile ? 'hub' : 'gel';
    this.state.biobankSubTab = isMobile ? 'hub' : 'cryobox';
    this.state.todayArchivedSchedulesExpanded = false;
    this.state.cryoBoxDisplayMode = 'grid';
    this.state.cryoBatchDraft = null;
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
    this.state.todayCalendarMode = 'month';
    this.state.todayCalendarCursor = null;
    this.state.todayCalendarFilter = 'all';
    this.state.customMarkerProfiles = [];
    this.state.dilutionDraft = createDefaultDilutionDraft();
    await this.reloadAll();
    this.toast('已清空全部本地数据', 'info');
  }
}

Object.assign(
  LabStore.prototype,
  animalMethods,
  molecularMethods,
  biobankMethods,
  notebookMethods
);
