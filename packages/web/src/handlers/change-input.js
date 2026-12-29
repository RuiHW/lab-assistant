import {
  MOLECULE_PRESETS,
  parseQpcrTableText,
  toLocalDateString,
  validateGridDimensions
} from '../../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  measureStripDensitometry,
  relabelBands
} from '../../../gelnote-core/src/index.js';
import { uid } from '../utils/dom.js';
import {
  decodeImageFileToRecord,
  getAllDnaMarkerProfiles,
  getGelRuntime,
  setGelRuntimeImage
} from '../components/GelAnnotator.js';
import {
  getCrisprRuntime,
  inspectCrisprBatchFiles
} from '../components/CrisprQcWorkbench.js';
import {
  getWbStripRawImageData,
  setWbStripImageEntry
} from '../components/WbWorkbench.js';
import {
  getQpcrImportDraft,
  setQpcrImportDraft
} from '../components/QpcrWorkbench.js';
import { createCryoBatchDraft } from '../utils/cryo-batch.js';
import {
  buildSearchItems,
  filterSearchItems,
  renderCommandResultsHtml
} from '../components/CommandPalette.js';
import { refreshDilutionResultsDom } from '../components/DilutionCalculator.js';
import { getCryoPhotoDraft, setCryoPhotoDraft } from '../components/CryoPhotoImport.js';
import { compressImageFileToJpegDataUrl, getVisionProviderPreset } from '../utils/vision-ai.js';

export function bindChangeAndInputHandlers(ctx) {
  const {
    rootEl,
    store,
    render,
    updateGelSidecar,
    scheduleGelPaint,
    scheduleWbPaint,
    scheduleWbRoiPaint,
    getGelDragState
  } = ctx;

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
    } else if (action === 'select-qpcr-plate') {
      store.setState({ selectedQpcrPlateId: target.value, selectedWellCoord: 'A1', selectedWellCoords: [], wellSelectionAnchor: 'A1', plateOverageOverride: null });
    } else if (action === 'qpcr-wizard-pick-cohort') {
      const cohort = (store.state.cohorts || []).find((c) => c.cohortId === target.value);
      const ta = rootEl.querySelector('form[data-form="qpcr-auto-layout"] textarea[name="samplesText"]');
      if (cohort && ta) {
        const lines = (cohort.animals || [])
          .filter((a) => a.status === 'alive')
          .map((a) => `${a.animalId}, ${a.group || 'Control'}`);
        ta.value = lines.join('\n');
        store.toast(`已填入批次「${cohort.name}」的 ${lines.length} 只存活小鼠`, 'info');
      }
      target.value = '';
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
      const selectedOpt = target.selectedOptions?.[0];
      const effAttr = selectedOpt?.dataset?.efficiency ?? '';
      if (geneVal) {
        const grpSel = rootEl.querySelector(`[data-qpcr-primer-group="${CSS.escape(assayId)}"]`);
        const groupId = grpSel?.value || '';
        const coords = groupId ? [] : [store.state.selectedWellCoord || 'A1'];
        await store.batchAssignPlateGene(assayId, { groupId, coords, gene: geneVal });
        const effNum = effAttr !== '' ? Number(effAttr) : NaN;
        let effNote = '';
        if (Number.isFinite(effNum) && effNum >= 50 && effNum <= 130) {
          await store.updatePlateQpcrConfig(assayId, { geneEfficiencies: { [geneVal]: effNum } });
          effNote = `（已带入扩增效率 E=${effNum}%）`;
        }
        const statusEl = rootEl.querySelector('[data-qpcr-primer-status]');
        if (statusEl) {
          statusEl.textContent = `已赋值基因：${geneVal}${effNote}`;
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
    } else if (action === 'qpcr-strict-ref-toggle') {
      await store.updatePlateQpcrConfig(target.dataset.assayId, { strictRefComplete: target.checked });
    } else if (action === 'qpcr-gene-eff') {
      const assayId = target.dataset.assayId;
      const gene = target.dataset.gene;
      const raw = String(target.value || '').trim();
      if (gene && raw !== '') {
        const v = Number(raw);
        if (Number.isFinite(v) && v >= 50 && v <= 130) {
          await store.updatePlateQpcrConfig(assayId, { geneEfficiencies: { [gene]: Math.round(v * 10) / 10 } });
        } else {
          store.toast('扩增效率需在 50%–130% 之间', 'error');
        }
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
    } else if (action === 'q3-assign-target') {
      const coords = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
        ? store.state.selectedWellCoords
        : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
      await store.batchAssignQpcrWells(target.dataset.assayId, coords, {
        kind: 'assign-target',
        targetId: target.dataset.targetId,
        assign: Boolean(target.checked)
      });
    } else if (action === 'q3-assign-sample') {
      const coords = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
        ? store.state.selectedWellCoords
        : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
      await store.batchAssignQpcrWells(target.dataset.assayId, coords, {
        kind: 'assign-sample',
        sampleId: target.dataset.sampleId,
        assign: Boolean(target.checked)
      });
    } else if (action === 'q3-edit-target-name') {
      await store.updateQpcrTarget(target.dataset.assayId, target.dataset.targetId, { name: target.value });
    } else if (action === 'q3-edit-target-reporter') {
      await store.updateQpcrTarget(target.dataset.assayId, target.dataset.targetId, { reporter: target.value });
    } else if (action === 'q3-edit-target-quencher') {
      await store.updateQpcrTarget(target.dataset.assayId, target.dataset.targetId, { quencher: target.value });
    } else if (action === 'q3-edit-sample-name') {
      await store.updateQpcrSample(target.dataset.assayId, target.dataset.sampleId, { name: target.value });
    } else if (action === 'q3-edit-sample-group') {
      await store.updateQpcrSample(target.dataset.assayId, target.dataset.sampleId, { group: target.value });
    } else if (action === 'q3-set-wells-quantity') {
      const coords = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
        ? store.state.selectedWellCoords
        : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
      const raw = String(target.value || '').trim();
      await store.batchAssignQpcrWells(target.dataset.assayId, coords, {
        kind: 'set-task',
        task: 'S',
        quantity: raw === '' ? null : Number(raw),
        keepQuantity: false
      });
    } else if (action === 'q3-add-primer-target') {
      const geneVal = String(target.value || '').trim();
      const effAttr = target.selectedOptions?.[0]?.dataset?.efficiency ?? '';
      if (geneVal) {
        const effNum = effAttr !== '' ? Number(effAttr) : null;
        await store.addQpcrTarget(target.dataset.assayId, { name: geneVal, efficiencyPct: effNum });
        store.toast(`已添加引物基因「${geneVal}」`, 'success');
      }
      target.value = '';
    } else if (action === 'q3-import-cohort-samples') {
      if (target.value) {
        await store.addQpcrSamplesFromCohort(target.dataset.assayId, target.value);
      }
      target.value = '';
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
      store.setState({
        selectedBoxId: target.value,
        selectedSlotCoord: 'A1',
        highlightedSlotCoords: [],
        boxSelectedCoords: [],
        cryoBatchDraft: null,
        cryoBoxDisplayMode: 'grid'
      });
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
    } else if (action === 'gel-lane-marker-profile') {
      await store.setGelLaneMarkerProfile(
        target.dataset.assayId,
        Number(target.dataset.laneNumber),
        target.value
      );
    } else if (action === 'gelnote-default-profile') {
      store.setState({ gelNoteProfileId: target.value });
    } else if (action === 'gelnote-marker-profile' || action === 'gelnote-profile') {
      const profileId = target.value;
      const assayId = target.dataset.assayId;
      const targetMarkerId = target.dataset.markerId || store.state.gelNoteSelectedMarkerId;
      const allProfiles = getAllDnaMarkerProfiles(store.state);
      const profile = allProfiles.find((p) => p.id === profileId) || null;
      const entry = getGelRuntime(assayId);
      const curGel = store.state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
      const markers = curGel?.gelNote?.markers || [];
      const targetMarker =
        markers.find((m) => m.id === targetMarkerId) || markers[0] || null;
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
        if (updatedWarning) {
          store.toast(updatedWarning, 'info');
        } else if (profile) {
          store.toast(`已将该 Marker 切换为「${profile.name}」`, 'success');
        }
      } else if (action === 'gelnote-profile') {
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
    } else if (action === 'vision-provider-preset') {
      const preset = getVisionProviderPreset(target.value);
      const form = target.closest('form[data-form="save-vision-ai-config"]');
      if (form && preset) {
        if (form.elements.baseUrl) form.elements.baseUrl.value = preset.baseUrl;
        if (form.elements.model) form.elements.model.value = preset.model;
        if (form.elements.apiKey) form.elements.apiKey.placeholder = preset.keyPlaceholder || 'API Key';
      }
    } else if (action === 'cryo-photo-pick') {
      const file = target.files?.[0];
      if (!file) return;
      try {
        const compressed = await compressImageFileToJpegDataUrl(file);
        setCryoPhotoDraft({
          imageDataUrl: compressed.dataUrl,
          base64Jpeg: compressed.base64Jpeg,
          imageWidth: compressed.width || 0,
          imageHeight: compressed.height || 0,
          imageName: file.name || 'cryobox.jpg',
          error: '',
          usedAi: false,
          manualStage: true
        });
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
        store.toast(`已载入照片「${file.name || 'photo'}」，可点击 AI 自动识别或直接对照录入`, 'success');
      } catch (err) {
        store.toast(`照片读取失败：${err?.message || String(err)}`, 'error');
      } finally {
        target.value = '';
      }
    } else if (action === 'cryo-photo-meta') {
      const field = target.dataset.field;
      const numeric = field === 'rows' || field === 'cols';
      const val = numeric ? Math.max(1, Math.min(field === 'rows' ? 16 : 24, Number.parseInt(target.value, 10) || 9)) : target.value;
      setCryoPhotoDraft({ [field]: val });
      if (numeric) {
        store.setState({ modal: { type: 'cryo-photo-import', rev: Date.now() } });
      }
    } else if (action === 'cryo-table-cell-input') {
      const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
      if (!box) return;
      const draft = store.state.cryoBatchDraft?.boxId === box.boxId
        ? store.state.cryoBatchDraft
        : createCryoBatchDraft(box);
      const coord = target.dataset.coord;
      const field = target.dataset.field;
      if (coord && field && draft.rows?.[coord]) {
        draft.rows[coord] = {
          ...draft.rows[coord],
          [field]: field === 'status' ? (target.value === 'used' ? 'used' : 'stored') : target.value
        };
        draft.dirty = true;
        store.state.cryoBatchDraft = draft;
        const badge = rootEl.querySelector('[data-cryo-batch-dirty-badge]');
        if (badge) {
          badge.innerHTML = '<span class="lab-badge lab-badge--amber">有未保存改动</span>';
        }
      }
    } else if (action === 'shortcut-toggle') {
      const id = target.dataset.shortcutId;
      if (id) {
        const ok = store.updateShortcut(id, { enabled: target.checked });
        if (!ok) {
          target.checked = !target.checked;
        }
      }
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
    } else if (action === 'cryo-table-tool-input') {
      const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
      if (!box) return;
      const draft = store.state.cryoBatchDraft?.boxId === box.boxId
        ? store.state.cryoBatchDraft
        : createCryoBatchDraft(box);
      const field = target.dataset.field;
      if (field === 'findText' || field === 'replaceText' || field === 'batchTissueType') {
        draft[field] = target.value;
        store.state.cryoBatchDraft = draft;
      }
    } else if (action === 'cryo-table-cell-input') {
      const box = store.state.biobank.find((b) => b.boxId === store.state.selectedBoxId) || store.state.biobank[0];
      if (!box) return;
      const draft = store.state.cryoBatchDraft?.boxId === box.boxId
        ? store.state.cryoBatchDraft
        : createCryoBatchDraft(box);
      const coord = target.dataset.coord;
      const field = target.dataset.field;
      if (coord && field && draft.rows?.[coord]) {
        draft.rows[coord] = {
          ...draft.rows[coord],
          [field]: field === 'status' ? (target.value === 'used' ? 'used' : 'stored') : target.value
        };
        draft.dirty = true;
        store.state.cryoBatchDraft = draft;
        const badge = rootEl.querySelector('[data-cryo-batch-dirty-badge]');
        if (badge) {
          badge.innerHTML = '<span class="lab-badge lab-badge--amber">有未保存改动</span>';
        }
      }
    } else if (action === 'cryo-photo-tool-input') {
      const field = target.dataset.field;
      if (field === 'findText' || field === 'replaceText' || field === 'batchTissueType') {
        setCryoPhotoDraft({ [field]: target.value });
      }
    } else if (action === 'cryo-photo-meta') {
      const field = target.dataset.field;
      if (field && field !== 'rows' && field !== 'cols') {
        setCryoPhotoDraft({ [field]: target.value });
      }
    } else if (action === 'cryo-photo-cell-input') {
      const coord = target.dataset.coord || getCryoPhotoDraft().selectedCoord || 'A1';
      const field = target.dataset.field;
      const draft = getCryoPhotoDraft();
      const prev = draft.slots?.[coord] || { coord, label: '', animalId: '', tissueType: '', notes: '', confidence: 1 };
      const updated = { ...prev, coord, [field]: target.value, confidence: 1 };
      const nextSlots = { ...(draft.slots || {}) };
      const hasVal = String(updated.label || '').trim() || String(updated.tissueType || '').trim() || String(updated.animalId || '').trim();
      if (hasVal) {
        nextSlots[coord] = updated;
      } else {
        delete nextSlots[coord];
      }
      setCryoPhotoDraft({ slots: nextSlots });
      const rowEl = rootEl.querySelector(`.lab-batch-row[data-coord="${coord}"]`);
      if (rowEl) {
        rowEl.classList.remove('is-flagged');
        rowEl.querySelector('[data-photo-flag-badge]')?.remove();
      }
      const cellBtn = rootEl.querySelector(`[data-action="cryo-photo-select-cell"][data-coord="${coord}"]`);
      if (cellBtn) {
        cellBtn.classList.toggle('is-filled', Boolean(hasVal));
        cellBtn.classList.remove('is-low-conf');
        const txt = hasVal ? (updated.label || updated.animalId || updated.tissueType) : '';
        let txtSpan = cellBtn.querySelector('.lab-cryo-mini-cell-txt');
        if (txt) {
          if (!txtSpan) {
            txtSpan = document.createElement('span');
            txtSpan.className = 'lab-cryo-mini-cell-txt';
            cellBtn.appendChild(txtSpan);
          }
          txtSpan.textContent = txt;
        } else if (txtSpan) {
          txtSpan.remove();
        }
      }
      const commitBtn = rootEl.querySelector('[data-action="cryo-photo-commit"]');
      if (commitBtn) {
        const cnt = Object.values(nextSlots).filter((s) => s && (s.label || s.tissueType || s.animalId)).length;
        commitBtn.textContent = `确认导入（${cnt} 个样本）`;
      }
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
          field === 'stockConc' || field === 'fixedStockUl'
            ? target.value === ''
              ? ''
              : Number(target.value)
            : target.value;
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
      scheduleGelPaint(getGelDragState());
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
}
