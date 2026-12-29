import {
  efficiencyFromSlope,
  formatDilutionCsv,
  getAllPlateCoords,
  getColCoords,
  getRowCoords,
  parseDilutionPasteText,
  parseQpcrTableText,
  toLocalDateString
} from '../../../shared/src/index.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  defaultLabelPoint,
  generateEqualLaneRois,
  measureStripDensitometry,
  projectOnLane,
  relabelBands,
  sideAnchorOnLane
} from '../../../gelnote-core/src/index.js';
import {
  buildCrispresso2MacInstallScript,
  buildCrispresso2WslInstallScript,
  formatBatchSummaryCsv,
  formatQcSummaryCsv,
  formatReferenceFasta,
  formatTopAllelesCsv,
  renderBatchSummarySvg,
  renderCrisprReportSvg
} from '../../../crispr-qc-core/src/index.js';
import { uid } from '../utils/dom.js';
import { isDarkTheme } from '../utils/themes.js';
import { rasterizeSvgToPngBlob, toSafeFilename, triggerBlobDownload } from '../utils/export.js';
import {
  applyGelGeometryOp,
  getAllDnaMarkerProfiles,
  getGelRuntime,
  handleSplitBand,
  triggerAnnotatedPngExport,
  triggerAutoLayout
} from '../components/GelAnnotator.js';
import {
  cancelCrispresso2Task,
  checkCrispresso2WslEnv,
  extractSvgDimensions,
  getCrisprRuntime,
  runCrispresso2ViaTauri,
  runCrisprBatchAnalysis,
  runCrisprSingleFromFiles
} from '../components/CrisprQcWorkbench.js';
import {
  getWbStripRawImageData,
  triggerWbMontagePngExport,
  triggerWbPlannerPngExport,
  triggerWbPlannerSvgExport,
  triggerWbQuantChartPngExport,
  triggerWbQuantChartSvgExport,
  triggerWbQuantCsvExport
} from '../components/WbWorkbench.js';
import {
  getQpcrImportDraft,
  setQpcrImportDraft,
  triggerQpcrChartPngExport,
  triggerQpcrChartSvgExport,
  triggerQpcrCsvExport
} from '../components/QpcrWorkbench.js';

export async function handleMolecularClick(ctx, action, actionEl, event) {
  const { rootEl, store, render, updateGelSidecar } = ctx;

  switch (action) {
      case 'set-molecular-subtab':
        store.setState({ molecularSubTab: actionEl.dataset.subtab || 'hub' });
        break;
      case 'open-new-plate-modal':
        store.setState({
          modal: {
            type: 'new-plate',
            rows: 8,
            cols: 12,
            defaultSubtype: actionEl.dataset.defaultSubtype || (store.state.molecularSubTab === 'qpcr' ? 'qPCR' : 'PCR')
          }
        });
        break;
      case 'set-plate-list-filter':
        store.setState({ plateListFilter: actionEl.dataset.filter === 'all' ? 'all' : 'general' });
        break;
      case 'convert-plate-subtype':
        await store.convertPlateSubtype(actionEl.dataset.assayId, actionEl.dataset.subtype || 'qPCR');
        break;
      case 'set-qpcr-step':
        store.setState({ qpcrStep: ['design', 'bench', 'analyze'].includes(actionEl.dataset.step) ? actionEl.dataset.step : 'design' });
        break;
      case 'open-qpcr-auto-layout-modal':
        store.setState({ modal: { type: 'qpcr-auto-layout', assayId: actionEl.dataset.assayId } });
        break;
      case 'qpcr-wizard-add-gene': {
        const gene = String(actionEl.dataset.gene || '').trim();
        const input = rootEl.querySelector('form[data-form="qpcr-auto-layout"] input[name="targetGenesText"]');
        if (gene && input) {
          const cur = input.value.split(/[,，\s;；]+/).map((s) => s.trim()).filter(Boolean);
          if (!cur.includes(gene)) {
            cur.push(gene);
            input.value = cur.join(', ');
          }
        }
        break;
      }
      case 'q3-add-target':
        await store.addQpcrTarget(actionEl.dataset.assayId);
        break;
      case 'q3-delete-target':
        await store.deleteQpcrTarget(actionEl.dataset.assayId, actionEl.dataset.targetId);
        break;
      case 'q3-toggle-target-ref': {
        const assayId = actionEl.dataset.assayId;
        const targetId = actionEl.dataset.targetId;
        const plate = store.state.assays.find((a) => a.assayId === assayId && a.type === 'plate_96');
        const t = (plate?.qpcr?.targets || []).find((x) => x.targetId === targetId);
        const curIsRef = t ? Boolean(t.isRef) : actionEl.classList.contains('is-ref');
        await store.updateQpcrTarget(assayId, targetId, { isRef: !curIsRef });
        break;
      }
      case 'q3-toggle-probe-cols':
        await store.toggleQpcrShowProbeCols(actionEl.dataset.assayId);
        break;
      case 'q3-add-sample':
        await store.addQpcrSample(actionEl.dataset.assayId);
        break;
      case 'q3-delete-sample':
        await store.deleteQpcrSample(actionEl.dataset.assayId, actionEl.dataset.sampleId);
        break;
      case 'q3-toggle-multiselect':
        store.setState({ qpcrMultiSelectMode: !store.state.qpcrMultiSelectMode });
        break;
      case 'q3-clear-selection':
        store.setState({ selectedWellCoords: [], wellSelectionAnchor: null });
        break;
      case 'q3-select-all-wells': {
        const qpcrPlates = store.state.assays.filter((a) => a.type === 'plate_96' && a.assaySubtype === 'qPCR');
        const plate = qpcrPlates.find((p) => p.assayId === (actionEl.dataset.assayId || store.state.selectedQpcrPlateId)) || qpcrPlates[0];
        if (plate) {
          const all = getAllPlateCoords(plate.rows, plate.cols);
          store.setState({ selectedWellCoords: all, selectedWellCoord: all[0] || 'A1', wellSelectionAnchor: all[0] || 'A1' });
        }
        break;
      }
      case 'q3-select-row': {
        const qpcrPlates = store.state.assays.filter((a) => a.type === 'plate_96' && a.assaySubtype === 'qPCR');
        const plate = qpcrPlates.find((p) => p.assayId === store.state.selectedQpcrPlateId) || qpcrPlates[0];
        if (!plate) break;
        const rowCoords = getRowCoords(Number(actionEl.dataset.row), plate.cols);
        const cur = Array.isArray(store.state.selectedWellCoords) ? store.state.selectedWellCoords : [];
        const additive = Boolean(event?.shiftKey || event?.ctrlKey || event?.metaKey || store.state.qpcrMultiSelectMode);
        const allInRowSelected = rowCoords.length > 0 && rowCoords.every((c) => cur.includes(c));
        const next = additive
          ? (allInRowSelected ? cur.filter((c) => !rowCoords.includes(c)) : Array.from(new Set([...cur, ...rowCoords])))
          : rowCoords;
        store.setState({
          selectedWellCoords: next,
          selectedWellCoord: next[0] || null,
          wellSelectionAnchor: rowCoords[0] || null
        });
        break;
      }
      case 'q3-select-col': {
        const qpcrPlates = store.state.assays.filter((a) => a.type === 'plate_96' && a.assaySubtype === 'qPCR');
        const plate = qpcrPlates.find((p) => p.assayId === store.state.selectedQpcrPlateId) || qpcrPlates[0];
        if (!plate) break;
        const colCoords = getColCoords(Number(actionEl.dataset.col), plate.rows);
        const cur = Array.isArray(store.state.selectedWellCoords) ? store.state.selectedWellCoords : [];
        const additive = Boolean(event?.shiftKey || event?.ctrlKey || event?.metaKey || store.state.qpcrMultiSelectMode);
        const allInColSelected = colCoords.length > 0 && colCoords.every((c) => cur.includes(c));
        const next = additive
          ? (allInColSelected ? cur.filter((c) => !colCoords.includes(c)) : Array.from(new Set([...cur, ...colCoords])))
          : colCoords;
        store.setState({
          selectedWellCoords: next,
          selectedWellCoord: next[0] || null,
          wellSelectionAnchor: colCoords[0] || null
        });
        break;
      }
      case 'q3-set-wells-task': {
        const coords = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
          ? store.state.selectedWellCoords
          : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
        await store.batchAssignQpcrWells(actionEl.dataset.assayId, coords, {
          kind: 'set-task',
          task: actionEl.dataset.task || 'U',
          keepQuantity: actionEl.dataset.task === 'S'
        });
        break;
      }
      case 'q3-clear-selected-wells': {
        const coords = Array.isArray(store.state.selectedWellCoords) && store.state.selectedWellCoords.length > 0
          ? store.state.selectedWellCoords
          : (store.state.selectedWellCoord ? [store.state.selectedWellCoord] : []);
        await store.batchAssignQpcrWells(actionEl.dataset.assayId, coords, { kind: 'clear-wells' });
        break;
      }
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
      case 'set-bench-group-filter':
        store.setState({ benchGroupFilter: actionEl.dataset.groupId || 'all' });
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
          triggerWbPlannerSvgExport(wb, isDarkTheme(store.state.theme));
          store.toast('已导出 WB 规划矢量 SVG', 'success');
        }
        break;
      }
      case 'wb-export-planner-png': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (!wb) break;
        try {
          await triggerWbPlannerPngExport(wb, isDarkTheme(store.state.theme));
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
          triggerWbQuantChartSvgExport(wb, actionEl.dataset.targetId || null, isDarkTheme(store.state.theme));
          store.toast('已导出 WB 定量柱状图 SVG', 'success');
        }
        break;
      }
      case 'wb-export-quant-png': {
        const wb = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'wb_gel');
        if (!wb) break;
        try {
          await triggerWbQuantChartPngExport(wb, actionEl.dataset.targetId || null, isDarkTheme(store.state.theme));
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
        const safeName = toSafeFilename(cur.sampleName, 'Sample');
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
        const baseTitle = toSafeFilename(list[0]?.batchName, 'crispr_batch');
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
      case 'qpcr-chart-scale': {
        const nextScale = actionEl.dataset.scale === 'log2' ? 'log2' : 'fc';
        await store.updatePlateQpcrConfig(actionEl.dataset.assayId, { chartScale: nextScale });
        break;
      }
      case 'qpcr-apply-slope': {
        const assayId = actionEl.dataset.assayId;
        const slopeEl = rootEl.querySelector(`[data-qpcr-slope-input="${CSS.escape(assayId)}"]`);
        const geneEl = rootEl.querySelector(`[data-qpcr-slope-gene="${CSS.escape(assayId)}"]`);
        const geneName = geneEl?.value || '';
        const conv = efficiencyFromSlope(slopeEl?.value);
        if (!geneName) {
          store.toast('请先选择目标基因', 'error');
          break;
        }
        if (!conv || !conv.valid) {
          store.toast(conv ? `斜率换算效率 ${conv.efficiencyPct}% 超出 50%–130% 有效范围` : '请输入有效的负斜率（如 -3.32）', 'error');
          break;
        }
        await store.updatePlateQpcrConfig(assayId, { geneEfficiencies: { [geneName]: conv.efficiencyPct } });
        store.toast(`已将 ${geneName} 扩增效率设为 ${conv.efficiencyPct}%${conv.idealRange ? '（理想范围 90–110%）' : '（偏离理想范围 90–110%）'}`, conv.idealRange ? 'success' : 'info');
        break;
      }
      case 'qpcr-reset-eff':
        await store.updatePlateQpcrConfig(actionEl.dataset.assayId, { geneEfficiencies: null });
        store.toast('已将全部基因扩增效率重置为 100%（Livak 2^-ΔΔCt）', 'info');
        break;
      case 'qpcr-export-svg': {
        const plate = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'plate_96');
        if (plate) triggerQpcrChartSvgExport(plate, actionEl.dataset.gene, isDarkTheme(store.state.theme), actionEl.dataset.scale || null);
        break;
      }
      case 'qpcr-export-png': {
        const plate = store.state.assays.find((a) => a.assayId === actionEl.dataset.assayId && a.type === 'plate_96');
        if (plate) {
          try {
            await triggerQpcrChartPngExport(plate, actionEl.dataset.gene, isDarkTheme(store.state.theme), actionEl.dataset.scale || null);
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
      case 'dilution-set-plan-view': {
        const pv = actionEl.dataset.planView || 'auto';
        store.setState({
          dilutionDraft: {
            ...store.state.dilutionDraft,
            planView: ['auto', 'one_step', 'two_step'].includes(pv) ? pv : 'auto'
          }
        });
        break;
      }
      case 'dilution-quick-vol': {
        const vol = Number(actionEl.dataset.volume);
        const mode = actionEl.dataset.mode === 'fixed_final' ? 'fixed_final' : 'fixed_stock';
        if (Number.isFinite(vol) && vol > 0) {
          store.setState({
            dilutionDraft: {
              ...store.state.dilutionDraft,
              calcMode: mode,
              ...(mode === 'fixed_stock' ? { fixedStockUl: vol } : { fixedFinalUl: vol })
            }
          });
        }
        break;
      }
      case 'dilution-set-min-pipette': {
        const minUl = Number(actionEl.dataset.minUl);
        if (Number.isFinite(minUl) && minUl > 0) {
          store.setState({
            dilutionDraft: {
              ...store.state.dilutionDraft,
              minPipetteUl: minUl
            }
          });
        }
        break;
      }
      case 'dilution-toggle-advanced':
        event?.preventDefault?.();
        store.setState({
          dilutionDraft: {
            ...store.state.dilutionDraft,
            advancedOpen: !store.state.dilutionDraft.advancedOpen
          }
        });
        break;
      case 'dilution-toggle-history':
        event?.preventDefault?.();
        store.setState({
          dilutionDraft: {
            ...store.state.dilutionDraft,
            historyOpen: !store.state.dilutionDraft.historyOpen
          }
        });
        break;
      case 'dilution-add-row': {
        const draft = store.state.dilutionDraft;
        const nextIdx = (draft.rows?.length || 0) + 1;
        const nextRow = {
          rowId: uid('dil-row'),
          name: `Sample-${nextIdx}`,
          stockConc: '',
          stockUnit: draft.defaultStockUnit || 'ng/µL',
          fixedStockUl: ''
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
            : [{ rowId: uid('dil-row'), name: 'Sample-1', stockConc: '', stockUnit: draft.defaultStockUnit || 'ng/µL', fixedStockUl: '' }];
        store.setState({ dilutionDraft: { ...draft, rows } });
        break;
      }
      case 'dilution-clear-rows': {
        const draft = store.state.dilutionDraft;
        const unit = draft.defaultStockUnit || 'ng/µL';
        store.setState({
          dilutionDraft: {
            ...draft,
            rows: [{ rowId: uid('dil-row'), name: 'Sample-1', stockConc: '', stockUnit: unit, fixedStockUl: '' }]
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
          stockUnit: p.stockUnit,
          fixedStockUl: ''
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
        triggerBlobDownload(`dilution-plan-${toLocalDateString(new Date())}.csv`, csv, 'text/csv;charset=utf-8');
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
        triggerBlobDownload(`${toSafeFilename(rec.dilutionId, 'dilution')}-${toLocalDateString(new Date())}.csv`, csv, 'text/csv;charset=utf-8');
        store.toast('已导出历史稀释记录 CSV', 'success');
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
      case 'gel-lane-toggle-marker':
        await store.toggleGelLaneMarker(
          actionEl.dataset.assayId,
          Number(actionEl.dataset.laneNumber)
        );
        break;
      case 'open-custom-marker-modal':
        store.setState({ modal: { type: 'custom-marker-profiles' } });
        break;
      case 'new-gel-toggle-inline-marker': {
        const form = rootEl.querySelector('#new-gel-form');
        const draft = form
          ? {
              name: String(form.elements.name?.value || ''),
              gelPercent: String(form.elements.gelPercent?.value || '1.5'),
              laneCount: String(form.elements.laneCount?.value || '8'),
              markerProfileId: String(form.elements.markerProfileId?.value ?? ''),
              markerPlacement: String(form.elements.markerPlacement?.value || 'first'),
              markerLanesCustom: String(form.elements.markerLanesCustom?.value || '')
            }
          : store.state.modal?.draft || {};
        store.setState({
          modal: {
            ...(store.state.modal || { type: 'new-gel' }),
            draft,
            showInlineMarkerForm: !store.state.modal?.showInlineMarkerForm
          }
        });
        break;
      }
      case 'new-gel-add-inline-marker': {
        const form = rootEl.querySelector('#new-gel-form');
        const draft = form
          ? {
              name: String(form.elements.name?.value || ''),
              gelPercent: String(form.elements.gelPercent?.value || '1.5'),
              laneCount: String(form.elements.laneCount?.value || '8'),
              markerProfileId: String(form.elements.markerProfileId?.value ?? ''),
              markerPlacement: String(form.elements.markerPlacement?.value || 'first'),
              markerLanesCustom: String(form.elements.markerLanesCustom?.value || '')
            }
          : store.state.modal?.draft || {};
        const name = String(rootEl.querySelector('[data-inline-marker-field="name"]')?.value || '');
        const displayName = String(rootEl.querySelector('[data-inline-marker-field="displayName"]')?.value || '');
        const bandsText = String(rootEl.querySelector('[data-inline-marker-field="bandsText"]')?.value || '');
        const created = await store.addCustomMarkerProfile({ name, displayName, bandsText });
        if (created) {
          store.setState({
            modal: {
              ...(store.state.modal || { type: 'new-gel' }),
              draft: { ...draft, markerProfileId: created.id },
              showInlineMarkerForm: false
            }
          });
        }
        break;
      }
      case 'delete-custom-marker':
        await store.deleteCustomMarkerProfile(actionEl.dataset.profileId);
        if (store.state.modal?.type === 'custom-marker-profiles') {
          store.setState({ modal: { type: 'custom-marker-profiles' } });
        }
        break;
      case 'gelnote-select-marker': {
        const markerId = actionEl.dataset.markerId || null;
        store.setState({
          gelNoteSelectedMarkerId: markerId,
          gelNoteSelectedTarget: markerId ? { kind: 'marker', id: markerId } : null
        });
        break;
      }
      case 'gelnote-auto-layout': {
        const { assayId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        if (!entry) break;
        await store.saveGelAssay(assayId, (gel) => {
          triggerAutoLayout(gel, entry, getAllDnaMarkerProfiles(store.state));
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
          handleSplitBand(gel, markerId, bandId, entry, getAllDnaMarkerProfiles(store.state));
          updateGelSidecar(gel, null, null);
        });
        store.toast('已尝试拆分双带并重新校验数量', 'info');
        break;
      }
      case 'gelnote-del-band': {
        const { assayId, markerId, bandId } = actionEl.dataset;
        const entry = getGelRuntime(assayId);
        const allProfiles = getAllDnaMarkerProfiles(store.state);
        await store.saveGelAssay(assayId, (gel) => {
          const markers = gel.gelNote?.markers || [];
          const m = markers.find((x) => x.id === markerId);
          if (!m) return;
          const profile = allProfiles.find((p) => p.id === m.profileId) || null;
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
        const blob = await triggerAnnotatedPngExport(gel, entry, {
          scale,
          dpi,
          profiles: getAllDnaMarkerProfiles(store.state)
        });
        triggerBlobDownload(`${toSafeFilename(assayId, 'gel')}-annotated-${dpi}dpi.png`, blob, 'image/png');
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
        triggerBlobDownload(`${toSafeFilename(assayId, 'gel')}.gelnote.json`, JSON.stringify(payload, null, 2), 'application/json');
        store.toast('已导出 .gelnote.json（不含冗余原图 Base64）', 'success');
        break;
      }
    default:
      return false;
  }
  return true;
}
