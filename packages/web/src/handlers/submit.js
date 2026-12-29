import {
  toLocalDateString,
  validateGridDimensions
} from '../../../shared/src/index.js';
import { uid } from '../utils/dom.js';
import { handleAddBandOnMarker } from '../components/GelAnnotator.js';
import {
  triggerElnHtmlExport,
  triggerElnMarkdownExport
} from '../tabs/NotebookTab.js';
import { readAnimalDetailDraft } from '../tabs/AnimalsTab.js';
import { setCryoPhotoDraft } from '../components/CryoPhotoImport.js';
import { saveVisionConfig } from '../utils/vision-ai.js';

export function bindSubmitHandlers(ctx) {
  const { rootEl, store, updateGelSidecar } = ctx;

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
      const schedDate = String(fd.get('scheduledDate') || '');
      const ok = await store.createScheduleOrStep({
        mode: String(fd.get('mode') || 'new'),
        existingScheduleId: String(fd.get('existingScheduleId') || ''),
        scheduleTitle: String(fd.get('scheduleTitle') || ''),
        stepTitle: String(fd.get('stepTitle') || ''),
        startDate: String(fd.get('startDate') || schedDate || ''),
        endDate: String(fd.get('endDate') || ''),
        color: String(fd.get('color') || '#1E5A94'),
        scheduledDate: schedDate || String(fd.get('startDate') || ''),
        scheduledTime: String(fd.get('scheduledTime') || '09:00'),
        durationMinutes: fd.get('durationMinutes'),
        linkedCohortId: String(fd.get('linkedCohortId') || ''),
        linkedCageIds: fd.getAll('linkedCageIds').map(String).filter(Boolean),
        linkedSamples: parseLinkedSamples()
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'edit-schedule') {
      const ok = await store.updateScheduleMeta(form.dataset.scheduleId, {
        title: String(fd.get('title') || ''),
        startDate: String(fd.get('startDate') || ''),
        endDate: String(fd.get('endDate') || ''),
        color: String(fd.get('color') || '#1E5A94')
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
        newCageId: String(fd.get('cageId') || ''),
        label: String(fd.get('label') || ''),
        location: String(fd.get('location') || ''),
        group: String(fd.get('group') || ''),
        nextCheckAt: String(fd.get('nextCheckAt') || ''),
        checkIntervalDays: Number(fd.get('checkIntervalDays') || 3),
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
      const patch = {
        label: String(fd.get('label') || '').trim(),
        groupId: String(fd.get('groupId') || ''),
        animalId: String(fd.get('animalId') || '') || null,
        sampleId: String(fd.get('sampleId') || '') || null,
        concentration: String(fd.get('concentration') || '').trim(),
        notes: String(fd.get('notes') || '').trim()
      };
      if (fd.has('sampleName')) patch.sampleName = String(fd.get('sampleName') || '').trim();
      if (fd.has('sampleGroup')) patch.sampleGroup = String(fd.get('sampleGroup') || '').trim();
      if (fd.has('gene')) patch.gene = String(fd.get('gene') || '').trim();
      if (fd.has('ct')) {
        const rawCt = String(fd.get('ct') || '').trim();
        patch.ct = rawCt === '' ? null : Number(rawCt);
      }
      if (!patch.label && patch.sampleName && patch.gene) {
        patch.label = `${patch.sampleName} · ${patch.gene}`;
      }
      const ok = await store.paintOrUpdateWell(form.dataset.assayId, form.dataset.coord, patch);
      if (ok) store.toast(`孔位 ${form.dataset.coord} 已更新`, 'success');
    } else if (formType === 'qpcr-auto-layout') {
      const sampleLines = String(fd.get('samplesText') || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const samples = sampleLines.map((line) => {
        const parts = line.split(/[,，\t]+/).map((s) => s.trim());
        return { name: parts[0] || '', group: parts[1] || '' };
      }).filter((s) => s.name);
      const splitGenes = (raw) =>
        String(raw || '')
          .split(/[,，\s;；]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      const refGenes = splitGenes(fd.get('refGenesText'));
      const targetGenes = splitGenes(fd.get('targetGenesText'));
      const geneEfficiencies = {};
      for (const r of store.state.reagents || []) {
        if (r.category !== 'primer_sgrna') continue;
        const gName = String(r.targetProtein || r.name || '').trim();
        const eff = Number(r.primerEfficiency);
        if (gName && Number.isFinite(eff) && eff >= 50 && eff <= 130 && (refGenes.includes(gName) || targetGenes.includes(gName))) {
          geneEfficiencies[gName] = eff;
        }
      }
      const ok = await store.applyQpcrAutoLayout(form.dataset.assayId, {
        samples,
        refGenes,
        targetGenes,
        techReps: Number(fd.get('techReps') || 3),
        includeNtc: Boolean(form.elements.includeNtc?.checked),
        layoutMode: String(fd.get('layoutMode') || 'by_gene_row'),
        controlGroup: String(fd.get('controlGroup') || '').trim(),
        geneEfficiencies
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'new-gel') {
      const ok = await store.createCustomGel({
        name: String(fd.get('name') || ''),
        gelPercent: Number(fd.get('gelPercent') || 1.5),
        markerProfileId: String(fd.get('markerProfileId') || ''),
        markerPlacement: String(fd.get('markerPlacement') || 'none'),
        markerLanesCustom: String(fd.get('markerLanesCustom') || ''),
        laneCount: Number(fd.get('laneCount') || 8)
      });
      if (ok) store.setState({ modal: null });
    } else if (formType === 'add-custom-marker') {
      const created = await store.addCustomMarkerProfile({
        name: String(fd.get('name') || ''),
        displayName: String(fd.get('displayName') || ''),
        bandsText: String(fd.get('bandsText') || ''),
        labelSide: String(fd.get('labelSide') || 'right'),
        note: String(fd.get('note') || '')
      });
      if (created) form.reset();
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
      const draft = readAnimalDetailDraft(rootEl);
      await store.addAnimalWeight(form.dataset.cohortId, form.dataset.animalId, {
        date: String(fd.get('date') || toLocalDateString(new Date())),
        grams: Number(fd.get('grams') || 0),
        note: String(fd.get('note') || '')
      });
      if (store.state.modal?.type === 'animal-detail') {
        store.setState({ modal: { ...store.state.modal, draft: draft || store.state.modal.draft } });
      }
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
        primerEfficiency: String(fd.get('primerEfficiency') || '').trim() !== '' ? Number(fd.get('primerEfficiency')) : null,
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
    } else if (formType === 'save-vision-ai-config') {
      saveVisionConfig({
        provider: String(fd.get('provider') || 'gemini'),
        baseUrl: String(fd.get('baseUrl') || '').trim(),
        model: String(fd.get('model') || '').trim(),
        apiKey: String(fd.get('apiKey') || '').trim()
      });
      store.toast('已保存视觉识别密钥（仅保存在当前设备）', 'success');
      if (form.dataset.stayModal === 'cryo-photo-import') {
        setCryoPhotoDraft({ showAiConfig: false });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
      } else {
        store.setState({ modal: { ...(store.state.modal || {}), type: 'settings', rev: Date.now() } });
      }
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
}
