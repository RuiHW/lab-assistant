import {
  QPCR_GENE_COLORS,
  QPCR_SAMPLE_COLORS,
  applyQpcrBatchAssignment,
  buildQpcrAutoLayout,
  calculateBatchDilution,
  calculateDilutionItem,
  deepClone,
  deriveQpcrDefinitions,
  findEmptyCoords,
  isNtcSampleName,
  toLocalDateString,
  validateAssay,
  validateCohort,
  validateDilution,
  validateGridDimensions
} from '../../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  WB_TARGET_COLORS,
  createCustomMarkerProfile,
  createDefaultWbAssay,
  suggestWbCutLines
} from '../../../gelnote-core/src/index.js';
import { createDefaultDilutionDraft } from '../components/DilutionCalculator.js';
import { uid } from '../utils/dom.js';

const clone = deepClone;

export const molecularMethods = {
  async createCustomPlate({ name, assaySubtype, rows, cols, reactionVolumeUl = 20, overagePercent = 10 }) {
    const dim = validateGridDimensions(Number(rows), Number(cols));
    if (!dim.ok) {
      this.toast(dim.errors.join('；'), 'error');
      return false;
    }
    const subtype = assaySubtype || 'PCR';
    const assayId = uid('assay-plate');
    const plate = {
      assayId,
      type: 'plate_96',
      name: (name || '').trim() || `${subtype === 'qPCR' ? 'qPCR 板' : '自定义孔板'} (${dim.data.rows}×${dim.data.cols})`,
      assaySubtype: subtype,
      rows: dim.data.rows,
      cols: dim.data.cols,
      specLabel: `${dim.data.rows}×${dim.data.cols}`,
      date: toLocalDateString(new Date()),
      notes: `自定义规格 ${dim.data.rows} 行 × ${dim.data.cols} 列（共 ${dim.data.rows * dim.data.cols} 孔）`,
      groups: [
        { groupId: 'grp-ctrl', name: 'Control', color: '#1E5A94' },
        { groupId: 'grp-treat', name: 'Treatment', color: '#C27A2C' },
        { groupId: 'grp-std', name: '标准品 / Pos', color: '#386650' },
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
    if (subtype === 'qPCR') {
      this.state.selectedQpcrPlateId = assayId;
      this.state.molecularSubTab = 'qpcr';
      this.state.qpcrStep = 'design';
    } else {
      this.state.selectedPlateId = assayId;
    }
    this.state.selectedWellCoord = 'A1';
    this.state.plateOverageOverride = null;
    await this.reloadAll();
    this.toast(`已新建 ${dim.data.rows}×${dim.data.cols} ${subtype === 'qPCR' ? 'qPCR 实验板' : '孔板'}「${res.data.name}」`, 'success');
    return true;
  },

  async convertPlateSubtype(assayId, nextSubtype = 'qPCR') {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    plate.assaySubtype = nextSubtype;
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    if (nextSubtype === 'qPCR') {
      this.state.selectedQpcrPlateId = assayId;
      this.state.molecularSubTab = 'qpcr';
      this.state.qpcrStep = 'design';
    } else {
      this.state.selectedPlateId = assayId;
      this.state.molecularSubTab = 'plate';
    }
    await this.reloadAll();
    this.toast(`已将「${res.data.name}」转至${nextSubtype === 'qPCR' ? ' qPCR 工作台' : '通用孔板加样'}`, 'success');
    return true;
  },

  async applyQpcrAutoLayout(assayId, options = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const layout = buildQpcrAutoLayout({
      rows: plate.rows,
      cols: plate.cols,
      samples: options.samples || [],
      targetGenes: options.targetGenes || [],
      refGenes: options.refGenes || [],
      techReps: options.techReps ?? 3,
      includeNtc: options.includeNtc !== false,
      layoutMode: options.layoutMode || 'by_gene_row',
      controlGroup: options.controlGroup || ''
    });
    if (!layout.ok) {
      this.toast(layout.errors.join('；'), 'error');
      return false;
    }

    plate.assaySubtype = 'qPCR';
    plate.groups = layout.groups;
    plate.wells = layout.wells;
    plate.qpcr = {
      ...(plate.qpcr || {}),
      refGenes: layout.qpcrPatch.refGenes,
      controlGroup: layout.qpcrPatch.controlGroup,
      sampleGroups: layout.qpcrPatch.sampleGroups,
      targets: layout.qpcrPatch.targets,
      samples: layout.qpcrPatch.samples,
      geneEfficiencies: {
        ...(plate.qpcr?.geneEfficiencies || {}),
        ...(options.geneEfficiencies || {})
      }
    };

    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedQpcrPlateId = assayId;
    this.state.selectedWellCoord = Object.keys(layout.wells)[0] || 'A1';
    this.state.selectedWellCoords = [];
    this.state.wellSelectionAnchor = this.state.selectedWellCoord;
    this.state.qpcrStep = 'design';
    await this.reloadAll();
    this.toast(
      `已自动排布 ${layout.summary.totalWells} 孔（${layout.summary.geneCount} 基因 × ${layout.summary.sampleCount} 样本${layout.summary.includeNtc ? ' + NTC' : ''} × ${layout.summary.techReps} 复孔）`,
      'success'
    );
    return true;
  },

  async addQpcrTarget(assayId, { name = '', isRef = false, reporter = '', quencher = '', efficiencyPct = null } = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return null;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const usedColors = new Set(targets.map((t) => t.color));
    const color = QPCR_GENE_COLORS.find((c) => !usedColors.has(c)) || QPCR_GENE_COLORS[targets.length % QPCR_GENE_COLORS.length];
    const cleanName = String(name || '').trim() || `Target ${targets.length + 1}`;
    const targetId = uid('tgt');
    const newTarget = {
      targetId,
      name: cleanName,
      color,
      isRef: Boolean(isRef),
      reporter: String(reporter || '').trim(),
      quencher: String(quencher || '').trim(),
      comments: ''
    };
    const nextTargets = [...targets, newTarget];
    const nextGroups = Array.isArray(plate.groups) ? [...plate.groups] : [];
    if (!nextGroups.some((g) => String(g.name || '').trim() === cleanName)) {
      nextGroups.push({ groupId: uid('grp-gene'), name: cleanName, color });
    }
    const nextEff = { ...(plate.qpcr?.geneEfficiencies || {}) };
    if (efficiencyPct !== null && efficiencyPct !== '' && Number.isFinite(Number(efficiencyPct))) {
      const v = Number(efficiencyPct);
      if (v >= 50 && v <= 130) nextEff[cleanName] = Math.round(v * 10) / 10;
    }
    plate.groups = nextGroups;
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets: nextTargets,
      samples,
      refGenes: nextTargets.filter((t) => t.isRef && t.name).map((t) => t.name),
      geneEfficiencies: nextEff
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return null;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return targetId;
  },

  async updateQpcrTarget(assayId, targetId, patch = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const idx = targets.findIndex((t) => t.targetId === targetId);
    if (idx < 0) return false;
    const prev = targets[idx];
    const nextName = patch.name !== undefined ? String(patch.name || '').trim() : prev.name;
    if (!nextName) {
      this.toast('基因名称不能为空', 'error');
      return false;
    }
    const updated = {
      ...prev,
      name: nextName,
      isRef: patch.isRef !== undefined ? Boolean(patch.isRef) : prev.isRef,
      reporter: patch.reporter !== undefined ? String(patch.reporter || '').trim() : prev.reporter,
      quencher: patch.quencher !== undefined ? String(patch.quencher || '').trim() : prev.quencher,
      comments: patch.comments !== undefined ? String(patch.comments || '').trim() : prev.comments
    };
    const nextTargets = targets.map((t, i) => (i === idx ? updated : t));

    const nextGroups = Array.isArray(plate.groups) ? plate.groups.map((g) => ({ ...g })) : [];
    const oldGrp = nextGroups.find((g) => String(g.name || '').trim() === prev.name);
    if (oldGrp && nextName !== prev.name) {
      oldGrp.name = nextName;
    } else if (!oldGrp && nextName) {
      nextGroups.push({ groupId: uid('grp-gene'), name: nextName, color: updated.color });
    }

    const nextEff = { ...(plate.qpcr?.geneEfficiencies || {}) };
    if (prev.name !== nextName && nextEff[prev.name] !== undefined) {
      nextEff[nextName] = nextEff[prev.name];
      delete nextEff[prev.name];
    }

    for (const [coord, w] of Object.entries(plate.wells || {})) {
      if (w && w.gene === prev.name) {
        const samplePart = String(w.sampleName || '').trim();
        plate.wells[coord] = {
          ...w,
          gene: nextName,
          reporter: updated.reporter,
          quencher: updated.quencher,
          label: samplePart ? `${samplePart} · ${nextName}` : nextName
        };
      }
    }

    plate.groups = nextGroups;
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets: nextTargets,
      samples,
      refGenes: nextTargets.filter((t) => t.isRef && t.name).map((t) => t.name),
      geneEfficiencies: nextEff
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  },

  async deleteQpcrTarget(assayId, targetId) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const target = targets.find((t) => t.targetId === targetId);
    if (!target) return false;
    const nextTargets = targets.filter((t) => t.targetId !== targetId);
    for (const [coord, w] of Object.entries(plate.wells || {})) {
      if (w && w.gene === target.name) {
        const nextW = { ...w, gene: '', groupId: '', reporter: '', quencher: '' };
        nextW.label = nextW.sampleName || '';
        const isEmpty = !(
          nextW.gene || nextW.sampleName || nextW.label || nextW.sampleId ||
          nextW.animalId || (nextW.ct !== null && nextW.ct !== undefined && nextW.ct !== '') ||
          nextW.undetermined || nextW.checked || (nextW.task && nextW.task !== 'U')
        );
        if (isEmpty) delete plate.wells[coord];
        else plate.wells[coord] = nextW;
      }
    }
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets: nextTargets,
      samples,
      refGenes: nextTargets.filter((t) => t.isRef && t.name).map((t) => t.name)
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已移除基因「${target.name}」`, 'info');
    return true;
  },

  async addQpcrSample(assayId, { name = '', group = '', comments = '' } = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return null;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const usedColors = new Set(samples.map((s) => s.color));
    const color = QPCR_SAMPLE_COLORS.find((c) => !usedColors.has(c)) || QPCR_SAMPLE_COLORS[samples.length % QPCR_SAMPLE_COLORS.length];
    const cleanName = String(name || '').trim() || `Sample ${samples.length + 1}`;
    const cleanGroup = String(group || '').trim();
    const sampleId = uid('smp');
    const nextSamples = [
      ...samples,
      {
        sampleId,
        name: cleanName,
        color,
        group: cleanGroup,
        comments: String(comments || '').trim()
      }
    ];
    const nextSampleGroups = { ...(plate.qpcr?.sampleGroups || {}) };
    if (cleanGroup && !isNtcSampleName(cleanName)) {
      nextSampleGroups[cleanName] = cleanGroup;
    }
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets,
      samples: nextSamples,
      sampleGroups: nextSampleGroups
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return null;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return sampleId;
  },

  async addQpcrSamplesFromCohort(assayId, cohortId) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    const cohort = (this.state.cohorts || []).find((c) => c.cohortId === cohortId);
    if (!plate || !cohort) return 0;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const existingNames = new Set(samples.map((s) => s.name));
    const nextSamples = [...samples];
    const nextSampleGroups = { ...(plate.qpcr?.sampleGroups || {}) };
    let added = 0;
    for (const animal of cohort.animals || []) {
      if (animal.status !== 'alive') continue;
      const sName = String(animal.animalId || '').trim();
      if (!sName || existingNames.has(sName)) continue;
      existingNames.add(sName);
      const grp = String(animal.group || animal.genotype || '').trim();
      nextSamples.push({
        sampleId: uid('smp'),
        name: sName,
        color: QPCR_SAMPLE_COLORS[nextSamples.length % QPCR_SAMPLE_COLORS.length],
        group: grp,
        comments: ''
      });
      if (grp && !isNtcSampleName(sName)) nextSampleGroups[sName] = grp;
      added += 1;
    }
    if (added === 0) {
      this.toast(`批次「${cohort.name}」没有新增可导入的存活小鼠`, 'info');
      return 0;
    }
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets,
      samples: nextSamples,
      sampleGroups: nextSampleGroups
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return 0;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已从批次「${cohort.name}」导入 ${added} 个样本`, 'success');
    return added;
  },

  async updateQpcrSample(assayId, sampleId, patch = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const idx = samples.findIndex((s) => s.sampleId === sampleId);
    if (idx < 0) return false;
    const prev = samples[idx];
    const nextName = patch.name !== undefined ? String(patch.name || '').trim() : prev.name;
    if (!nextName) {
      this.toast('样本名称不能为空', 'error');
      return false;
    }
    const nextGroup = patch.group !== undefined ? String(patch.group || '').trim() : prev.group;
    const updated = {
      ...prev,
      name: nextName,
      group: nextGroup,
      comments: patch.comments !== undefined ? String(patch.comments || '').trim() : prev.comments
    };
    const nextSamples = samples.map((s, i) => (i === idx ? updated : s));
    const nextSampleGroups = { ...(plate.qpcr?.sampleGroups || {}) };
    if (prev.name !== nextName) delete nextSampleGroups[prev.name];
    if (isNtcSampleName(nextName)) delete nextSampleGroups[nextName];
    else if (nextGroup) nextSampleGroups[nextName] = nextGroup;
    else delete nextSampleGroups[nextName];

    for (const [coord, w] of Object.entries(plate.wells || {})) {
      if (w && w.sampleName === prev.name) {
        const isNtc = isNtcSampleName(nextName);
        plate.wells[coord] = {
          ...w,
          sampleName: nextName,
          sampleGroup: isNtc ? 'NTC' : nextGroup,
          task: isNtc ? 'N' : (w.task === 'N' ? 'U' : w.task),
          label: w.gene ? `${nextName} · ${w.gene}` : nextName
        };
      }
    }

    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets,
      samples: nextSamples,
      sampleGroups: nextSampleGroups
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  },

  async deleteQpcrSample(assayId, sampleId) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const { targets, samples } = deriveQpcrDefinitions(plate);
    const sample = samples.find((s) => s.sampleId === sampleId);
    if (!sample) return false;
    const nextSamples = samples.filter((s) => s.sampleId !== sampleId);
    const nextSampleGroups = { ...(plate.qpcr?.sampleGroups || {}) };
    delete nextSampleGroups[sample.name];
    for (const [coord, w] of Object.entries(plate.wells || {})) {
      if (w && w.sampleName === sample.name) {
        const nextW = { ...w, sampleName: '', sampleGroup: '' };
        nextW.label = nextW.gene || '';
        const isEmpty = !(
          nextW.gene || nextW.sampleName || nextW.label || nextW.sampleId ||
          nextW.animalId || (nextW.ct !== null && nextW.ct !== undefined && nextW.ct !== '') ||
          nextW.undetermined || nextW.checked || (nextW.task && nextW.task !== 'U')
        );
        if (isEmpty) delete plate.wells[coord];
        else plate.wells[coord] = nextW;
      }
    }
    plate.qpcr = {
      ...(plate.qpcr || {}),
      targets,
      samples: nextSamples,
      sampleGroups: nextSampleGroups
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已移除样本「${sample.name}」`, 'info');
    return true;
  },

  async toggleQpcrShowProbeCols(assayId) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    plate.qpcr = {
      ...(plate.qpcr || {}),
      showProbeCols: !Boolean(plate.qpcr?.showProbeCols)
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  },

  async batchAssignQpcrWells(assayId, coords, op = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    if (!Array.isArray(coords) || coords.length === 0) {
      this.toast('请先在右侧孔板点击、拖拽或点行/列头选择至少 1 个孔位', 'info');
      return false;
    }
    const next = applyQpcrBatchAssignment(plate, coords, op);
    const res = validateAssay(next);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    if (op.kind === 'clear-wells') {
      this.toast(`已清空选中的 ${coords.length} 个孔位`, 'info');
    }
    return true;
  },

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
  },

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
  },

  async clearWell(assayId, coord) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return;
    delete plate.wells[coord];
    await this.adapter.put('assays', plate);
    await this.reloadAll();
    this.toast(`已清空孔位 ${coord}`, 'info');
  },

  async updatePlateMasterMix(assayId, overagePercent) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return;
    plate.masterMix.overagePercent = Math.max(0, Number(overagePercent) || 0);
    await this.adapter.put('assays', plate);
    await this.reloadAll();
  },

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
  },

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
  },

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
  },

  getAllDnaMarkerProfiles() {
    const custom = Array.isArray(this.state?.customMarkerProfiles) ? this.state.customMarkerProfiles : [];
    return [...DEFAULT_MARKER_PROFILES, ...custom];
  },

  _syncGelLadderSummary(gel) {
    const allProfiles = this.getAllDnaMarkerProfiles();
    const markerLanes = (gel.lanes || []).filter((l) => l.isLadder);
    if (markerLanes.length === 0) {
      gel.ladderSpec = gel.ladderSpec && gel.ladderSpec !== '未指定 Marker' ? gel.ladderSpec : '未指定 Marker';
      return;
    }
    const specs = [];
    const bandSet = new Set();
    for (const lane of markerLanes) {
      const p = allProfiles.find((x) => x.id === lane.markerProfileId);
      specs.push(p ? p.displayName || p.name : lane.label);
      const bands = lane.observedBandsBp?.length ? lane.observedBandsBp : lane.expectedBandsBp || p?.bands || [];
      for (const b of bands) {
        if (Number.isFinite(Number(b)) && Number(b) > 0) bandSet.add(Number(b));
      }
    }
    gel.ladderSpec = Array.from(new Set(specs)).join(' / ');
    if (bandSet.size > 0) {
      gel.ladderBands = Array.from(bandSet).sort((a, b) => b - a);
    }
  },

  async createCustomGel({
    name,
    gelPercent = 1.5,
    markerProfileId = '',
    markerPlacement = 'first',
    markerLanesCustom = '',
    ladderSpec = '',
    laneCount = 8
  }) {
    const count = Math.max(2, Math.min(24, Number.parseInt(laneCount, 10) || 8));
    const allProfiles = this.getAllDnaMarkerProfiles();
    let chosenProfile = markerProfileId ? allProfiles.find((p) => p.id === markerProfileId) || null : null;
    if (!chosenProfile && !markerProfileId && ladderSpec) {
      chosenProfile =
        allProfiles.find((p) => p.name === ladderSpec || p.displayName === ladderSpec) ||
        allProfiles.find((p) => p.id === 'profile-standard-dl2000') ||
        DEFAULT_MARKER_PROFILES[4];
    }

    const markerLaneNums = new Set();
    if (chosenProfile && markerPlacement !== 'none') {
      if (markerPlacement === 'both') {
        markerLaneNums.add(1);
        markerLaneNums.add(count);
      } else if (markerPlacement === 'custom') {
        const parsed = String(markerLanesCustom || '')
          .split(/[,，;\s]+/)
          .map((v) => Number.parseInt(v.trim(), 10))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= count);
        for (const n of parsed) markerLaneNums.add(n);
      } else {
        markerLaneNums.add(1);
      }
    }

    const lanes = [];
    let sampleSeq = 1;
    for (let i = 1; i <= count; i += 1) {
      if (markerLaneNums.has(i) && chosenProfile) {
        lanes.push({
          laneNumber: i,
          label: chosenProfile.displayName || chosenProfile.name,
          isLadder: true,
          markerProfileId: chosenProfile.id,
          cohortId: null,
          animalId: null,
          expectedBandsBp: [...chosenProfile.bands],
          observedBandsBp: [...chosenProfile.bands],
          calledGenotype: '',
          syncedToAnimal: false,
          notes: 'DNA Marker'
        });
      } else {
        const isLastSample = i === count && !markerLaneNums.has(count) && count >= 3;
        lanes.push({
          laneNumber: i,
          label: isLastSample ? 'NTC' : `Sample-${sampleSeq}`,
          isLadder: false,
          markerProfileId: null,
          cohortId: null,
          animalId: null,
          expectedBandsBp: [],
          observedBandsBp: [],
          calledGenotype: '',
          syncedToAnimal: false,
          notes: ''
        });
        if (!isLastSample) sampleSeq += 1;
      }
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
      defaultMarkerProfileId: chosenProfile?.id || null,
      ladderSpec: chosenProfile ? chosenProfile.name : ladderSpec || '未指定 Marker',
      ladderBands: chosenProfile ? [...chosenProfile.bands] : [2000, 1000, 750, 500, 250, 100],
      imageUrl: '',
      genotypeRules: [
        { genotype: 'WT', bandsBp: [420], color: '#3F6F58' },
        { genotype: 'Het', bandsBp: [420, 260], color: '#C27A2C' },
        { genotype: 'KO', bandsBp: [260], color: '#3B6E8C' }
      ],
      lanes,
      notes: ''
    };
    this._syncGelLadderSummary(gel);

    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    this.state.selectedGelId = assayId;
    if (chosenProfile) {
      this.state.gelNoteProfileId = chosenProfile.id;
    }
    await this.reloadAll();
    this.toast(`已新建核酸胶「${res.data.name}」`, 'success');
    return true;
  },

  async toggleGelLaneMarker(assayId, laneNumber, markerProfileId = '') {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const lane = gel.lanes.find((l) => l.laneNumber === laneNumber);
    if (!lane) return false;

    const allProfiles = this.getAllDnaMarkerProfiles();
    if (lane.isLadder) {
      lane.isLadder = false;
      lane.markerProfileId = null;
      lane.expectedBandsBp = [];
      lane.observedBandsBp = [];
      lane.label = `Sample-${lane.laneNumber}`;
      lane.notes = '';
    } else {
      const preferredId = markerProfileId || gel.defaultMarkerProfileId || this.state.gelNoteProfileId || 'profile-standard-dl2000';
      const profile = allProfiles.find((p) => p.id === preferredId) || allProfiles[0];
      lane.isLadder = true;
      lane.markerProfileId = profile.id;
      lane.label = profile.displayName || profile.name;
      lane.animalId = null;
      lane.cohortId = null;
      lane.calledGenotype = '';
      lane.syncedToAnimal = false;
      lane.expectedBandsBp = [...profile.bands];
      lane.observedBandsBp = [...profile.bands];
      lane.notes = 'DNA Marker';
    }
    this._syncGelLadderSummary(gel);
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(lane.isLadder ? `已将 L${laneNumber} 设为 Marker（${lane.label}）` : `已将 L${laneNumber} 改为样本泳道`, 'info');
    return true;
  },

  async setGelLaneMarkerProfile(assayId, laneNumber, markerProfileId) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const lane = gel.lanes.find((l) => l.laneNumber === laneNumber);
    if (!lane) return false;
    const profile = this.getAllDnaMarkerProfiles().find((p) => p.id === markerProfileId);
    if (!profile) {
      this.toast('未找到所选 Marker 型号', 'error');
      return false;
    }
    lane.isLadder = true;
    lane.markerProfileId = profile.id;
    lane.label = profile.displayName || profile.name;
    lane.expectedBandsBp = [...profile.bands];
    lane.observedBandsBp = [...profile.bands];
    this._syncGelLadderSummary(gel);
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`L${laneNumber} Marker 型号已切换为「${profile.name}」`, 'success');
    return true;
  },

  async addCustomMarkerProfile({ name, displayName = '', bandsText = '', labelSide = 'right', note = '' }) {
    const built = createCustomMarkerProfile({
      name,
      displayName,
      bands: bandsText,
      labelSide,
      note
    });
    if (!built.ok) {
      this.toast(built.errors.join('；'), 'error');
      return false;
    }
    const existing = Array.isArray(this.state.customMarkerProfiles) ? [...this.state.customMarkerProfiles] : [];
    const next = [...existing, built.profile];
    await this.adapter.put('meta', { key: 'custom_marker_profiles_v1', value: next });
    this.state.gelNoteProfileId = built.profile.id;
    await this.reloadAll();
    this.toast(`已保存自定义 Marker「${built.profile.name}」`, 'success');
    return built.profile;
  },

  async deleteCustomMarkerProfile(profileId) {
    const existing = Array.isArray(this.state.customMarkerProfiles) ? this.state.customMarkerProfiles : [];
    const next = existing.filter((p) => p.id !== profileId);
    await this.adapter.put('meta', { key: 'custom_marker_profiles_v1', value: next });
    if (this.state.gelNoteProfileId === profileId) {
      this.state.gelNoteProfileId = 'profile-vazyme-dl2000-plus';
    }
    await this.reloadAll();
    this.toast('已删除自定义 Marker 型号', 'info');
    return true;
  },

  async addGelLane(assayId, label = '') {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const maxNum = (gel.lanes || []).reduce((mx, l) => Math.max(mx, l.laneNumber || 0), 0);
    const nextNum = maxNum + 1;
    gel.lanes.push({
      laneNumber: nextNum,
      label: (label || '').trim() || `Sample-${nextNum}`,
      isLadder: false,
      markerProfileId: null,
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
  },

  async deleteGelLane(assayId, laneNumber) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return false;
    const target = gel.lanes.find((l) => l.laneNumber === laneNumber);
    if (!target) return false;
    if (gel.lanes.length <= 1) {
      this.toast('至少保留 1 个泳道', 'error');
      return false;
    }
    gel.lanes = gel.lanes.filter((l) => l.laneNumber !== laneNumber);
    this._syncGelLadderSummary(gel);
    const res = validateAssay(gel);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    this.toast(`已删除泳道 L${laneNumber}`, 'info');
    return true;
  },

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
  },

  async updateGelImage(assayId, imageUrl) {
    const gel = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel'));
    if (!gel) return;
    gel.imageUrl = imageUrl || '';
    await this.adapter.put('assays', gel);
    await this.reloadAll();
    this.toast(imageUrl ? '已更新凝胶原图预览' : '已清除凝胶原图', 'info');
  },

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
      onClick: () => this.setState({ activeTab: 'animals', animalsSubTab: 'cohorts', plateBenchMode: false })
    });
    return updatedCount;
  },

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
  },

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
  },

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
  },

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
  },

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
      onClick: () => this.setState({ activeTab: 'animals', animalsSubTab: 'cohorts', plateBenchMode: false })
    });
    return true;
  },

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
  },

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
      minPipetteUl: Number(draft.minPipetteUl || 0.2),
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
  },

  async deleteDilutionRecord(dilutionId) {
    await this.adapter.delete('dilutions', dilutionId);
    this.state.expandedDilutionIds = (this.state.expandedDilutionIds || []).filter((id) => id !== dilutionId);
    await this.reloadAll();
    this.toast('已删除稀释记录', 'info');
    return true;
  },

  loadDilutionRecordIntoDraft(dilutionId) {
    const rec = this.state.dilutions.find((d) => d.dilutionId === dilutionId);
    if (!rec) return false;
    const rows = (rec.items || []).map((it, idx) => ({
      rowId: uid(`dil-row-${idx + 1}`),
      name: it.name,
      stockConc: it.stockConc,
      stockUnit: it.stockUnit,
      fixedStockUl:
        rec.calcMode === 'fixed_stock' && Number(it.stockUl) !== Number(rec.fixedStockUl)
          ? it.stockUl
          : ''
    }));
    const first = rows[0] || { rowId: 'single', name: 'Sample-1', stockConc: '', stockUnit: 'ng/µL', fixedStockUl: '' };
    this.setState({
      dilutionDraft: {
        ...createDefaultDilutionDraft(),
        inputMode: rec.inputMode || 'batch',
        calcMode: rec.calcMode || 'fixed_stock',
        targetConc: rec.targetConc,
        targetUnit: rec.targetUnit,
        fixedStockUl: rec.fixedStockUl || 1,
        fixedFinalUl: rec.fixedFinalUl || 20,
        minPipetteUl: rec.minPipetteUl || 0.2,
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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  async deleteWbTarget(assayId, targetId) {
    return this._mutateWbAssay(
      assayId,
      (wb) => {
        wb.targets = (wb.targets || []).filter((t) => t.id !== targetId);
      },
      { toastMsg: '已移除目的蛋白条带' }
    );
  },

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
  },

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
  },

  async deleteWbCutLine(assayId, kda) {
    const targetVal = Number(kda);
    return this._mutateWbAssay(assayId, (wb) => {
      wb.cutLinesKda = (wb.cutLinesKda || []).filter((n) => Number(n) !== targetVal);
    });
  },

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
  },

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
  },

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
  },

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
  },

  async setWbExportIncludeMarker(assayId, include) {
    return this._mutateWbAssay(assayId, (wb) => {
      wb.exportIncludeMarkerOverlay = Boolean(include);
    });
  },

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
  },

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
  },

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
  },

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
  },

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
  },

  setPlateViewMode(mode) {
    const plateViewMode = mode === 'qpcr' ? 'qpcr' : 'design';
    this.setState({ plateViewMode });
  },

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
      if (plate.qpcr) {
        plate.qpcr.sampleGroups = {};
        plate.qpcr.controlGroup = '';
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
  },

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
  },

  async togglePlateWellExcluded(assayId, coord) {
    const plate = this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96');
    const well = plate?.wells?.[coord];
    if (!well) return false;
    return this.updatePlateWellQpcr(assayId, coord, { excluded: !well.excluded });
  },

  async updatePlateQpcrConfig(assayId, patch = {}) {
    const plate = clone(this.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96'));
    if (!plate) return false;
    const prevEff = plate.qpcr?.geneEfficiencies || {};
    const nextEff = patch.geneEfficiencies === null
      ? {}
      : patch.geneEfficiencies !== undefined
        ? { ...prevEff, ...patch.geneEfficiencies }
        : { ...prevEff };
    plate.qpcr = {
      refGenes: plate.qpcr?.refGenes || [],
      controlGroup: plate.qpcr?.controlGroup || '',
      sdThreshold: plate.qpcr?.sdThreshold ?? 0.5,
      sampleGroups: { ...(plate.qpcr?.sampleGroups || {}) },
      strictRefComplete: plate.qpcr?.strictRefComplete !== false,
      chartScale: plate.qpcr?.chartScale === 'log2' ? 'log2' : 'fc',
      ...patch,
      geneEfficiencies: nextEff
    };
    const res = validateAssay(plate);
    if (!res.ok) {
      this.toast(res.errors.join('；'), 'error');
      return false;
    }
    await this.adapter.put('assays', res.data);
    await this.reloadAll();
    return true;
  },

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
};
