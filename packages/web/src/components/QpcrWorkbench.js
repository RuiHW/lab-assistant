import {
  computeQpcrDdct,
  formatQpcrCsv,
  parseQpcrTableText,
  renderQpcrChartSvg
} from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { isDarkTheme } from '../utils/themes.js';
import { rasterizeSvgToPngBlob, toSafeFilename, triggerBlobDownload } from '../utils/export.js';
import { iconHtml } from './Icons.js';

// Transient per-plate import draft (text + custom column overrides) so re-renders never lose pasted data
const qpcrImportDrafts = new Map();

export function getQpcrImportDraft(assayId) {
  if (!qpcrImportDrafts.has(assayId)) {
    qpcrImportDrafts.set(assayId, {
      rawText: '',
      fileName: '',
      columnMap: null,
      overwrite: false
    });
  }
  return qpcrImportDrafts.get(assayId);
}

export function setQpcrImportDraft(assayId, patch = {}) {
  const cur = getQpcrImportDraft(assayId);
  qpcrImportDrafts.set(assayId, { ...cur, ...patch });
  return qpcrImportDrafts.get(assayId);
}

export function clearQpcrDrafts() {
  qpcrImportDrafts.clear();
}

export function triggerQpcrChartSvgExport(plate, gene = null, dark = false, scale = null) {
  const result = computeQpcrDdct(plate);
  const activeScale = scale === 'log2' || scale === 'fc' ? scale : result.chartScale;
  const svg = renderQpcrChartSvg(result, { gene, dark, scale: activeScale });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const safeName = toSafeFilename(plate?.name, 'qpcr');
  const safeGene = toSafeFilename(gene || result.targets[0]?.gene, 'target');
  triggerBlobDownload(`${safeName}_${safeGene}_${activeScale}.svg`, blob, 'image/svg+xml;charset=utf-8');
}

export async function triggerQpcrChartPngExport(plate, gene = null, dark = false, scale = null) {
  const result = computeQpcrDdct(plate);
  const activeScale = scale === 'log2' || scale === 'fc' ? scale : result.chartScale;
  const svg = renderQpcrChartSvg(result, { gene, dark, scale: activeScale });
  const blob = await rasterizeSvgToPngBlob(svg, 1760, 880, dark ? '#171B19' : '#FFFFFF');
  const safeName = toSafeFilename(plate?.name, 'qpcr');
  const safeGene = toSafeFilename(gene || result.targets[0]?.gene, 'target');
  triggerBlobDownload(`${safeName}_${safeGene}_${activeScale}_2x.png`, blob, 'image/png');
}

export function triggerQpcrCsvExport(plate) {
  const result = computeQpcrDdct(plate);
  const csv = formatQpcrCsv(result, plate?.name || 'qPCR');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const safeName = toSafeFilename(plate?.name, 'qpcr');
  triggerBlobDownload(`${safeName}_qpcr_miqe.csv`, blob, 'text/csv;charset=utf-8');
}

function renderColumnSelect(assayId, field, label, headers, selectedIdx) {
  return `
    <label class="lab-field">
      <span class="lab-text-xs lab-text-muted">${label}</span>
      <select class="lab-select lab-input--sm" data-action="qpcr-col-map" data-assay-id="${escapeHtml(assayId)}" data-field="${field}">
        <option value="-1" ${selectedIdx < 0 ? 'selected' : ''}>(自动 / 无)</option>
        ${headers
          .map(
            (h, idx) =>
              `<option value="${idx}" ${idx === selectedIdx ? 'selected' : ''}>[${idx + 1}] ${escapeHtml(h || `列${idx + 1}`)}</option>`
          )
          .join('')}
      </select>
    </label>
  `;
}

export function renderQpcrWorkbench(state, plate) {
  const dark = isDarkTheme(state.theme);
  const draft = getQpcrImportDraft(plate.assayId);
  const parsedPreview = draft.rawText ? parseQpcrTableText(draft.rawText, { columnMap: draft.columnMap }) : null;
  const result = computeQpcrDdct(plate);
  const activeTargetGene =
    state.qpcrSelectedGene && result.targets.some((t) => t.gene === state.qpcrSelectedGene)
      ? state.qpcrSelectedGene
      : result.targets[0]?.gene || '';
  const activeTarget = result.targets.find((t) => t.gene === activeTargetGene) || null;
  const primers = (state.reagents || []).filter((r) => r.category === 'primer_sgrna');

  return `
    <div class="lab-stack-lg">
      <!-- 1. Import Card -->
      <section class="lab-card lab-stack-md">
        <div class="lab-row-between lab-wrap">
          <div>
            <h2 class="lab-title-md">qPCR Ct 数据导入（Bio-Rad / ABI / Excel）</h2>
            <p class="lab-help-text">支持上传仪器导出的 CSV/TSV/TXT 文件或直接粘贴 Excel 表格，自动跳过表头元数据并识别孔位 / 基因 / 样本 / Ct 列。</p>
          </div>
          <label class="lab-btn lab-btn--secondary lab-btn--sm" style="cursor: pointer;">
            ${iconHtml('upload', 'w-4 h-4')} 选择 CSV / TSV 文件
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              hidden
              data-action="qpcr-import-file"
              data-assay-id="${escapeHtml(plate.assayId)}"
            />
          </label>
        </div>

        <textarea
          class="lab-input lab-mono lab-qpcr-textarea"
          rows="5"
          placeholder="直接粘贴 Excel / Bio-Rad / ABI 导出的 Ct 表格（如：Well&#9;Sample&#9;Target&#9;Ct）&#10;支持 3 列无表头粘贴：Sample&#9;Gene&#9;Ct&#10;未扩增支持 Undetermined / N/A"
          data-action="qpcr-paste-input"
          data-assay-id="${escapeHtml(plate.assayId)}"
        >${escapeHtml(draft.rawText)}</textarea>

        ${
          parsedPreview && parsedPreview.headers.length > 0
            ? `
              <div class="lab-inset-box lab-stack-sm">
                <div class="lab-row-between lab-wrap">
                  <div class="lab-text-xs">
                    ${draft.fileName ? `文件：<strong>${escapeHtml(draft.fileName)}</strong> · ` : ''}已跳过 ${parsedPreview.skippedLines} 行表头/元数据 · 预览识别到 <strong>${parsedPreview.rows.length}</strong> 条数据行
                  </div>
                  <label class="lab-row-inline" style="cursor: pointer;">
                    <input type="checkbox" data-action="qpcr-overwrite-toggle" data-assay-id="${escapeHtml(plate.assayId)}" ${draft.overwrite ? 'checked' : ''} />
                    <span class="lab-text-xs">导入时清空旧 Ct 数据</span>
                  </label>
                </div>
                <div class="lab-grid-4">
                  ${renderColumnSelect(plate.assayId, 'well', '孔位列 (Well)', parsedPreview.headers, parsedPreview.detectedMap.well)}
                  ${renderColumnSelect(plate.assayId, 'sample', '样本列 (Sample)', parsedPreview.headers, parsedPreview.detectedMap.sample)}
                  ${renderColumnSelect(plate.assayId, 'gene', '基因列 (Target)', parsedPreview.headers, parsedPreview.detectedMap.gene)}
                  ${renderColumnSelect(plate.assayId, 'ct', 'Ct / Cq 列', parsedPreview.headers, parsedPreview.detectedMap.ct)}
                </div>
                <div class="lab-row-between lab-wrap">
                  <span class="lab-text-xs lab-text-muted">若未包含 Well 列，将按 A1→A2→… 自动分配至空白孔位。</span>
                  <div class="lab-btn-row-tight">
                    <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="qpcr-clear-draft" data-assay-id="${escapeHtml(plate.assayId)}">清空草稿</button>
                    <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="qpcr-commit-import" data-assay-id="${escapeHtml(plate.assayId)}">
                      导入 ${parsedPreview.rows.length} 条至孔板
                    </button>
                  </div>
                </div>
              </div>
            `
            : ''
        }

        <!-- Primer quick-fill from Reagent Inventory -->
        <div class="lab-inset-box lab-row-between lab-wrap">
          <div class="lab-row-inline lab-wrap">
            <span class="lab-label-sm">从试剂库引物快速赋基因名：</span>
            <select class="lab-select lab-input--sm" style="min-width: 150px;" data-qpcr-primer-group="${escapeHtml(plate.assayId)}">
              <option value="">当前选中孔 (${escapeHtml(state.selectedWellCoord || 'A1')})</option>
              ${(plate.groups || [])
                .map((g) => `<option value="${escapeHtml(g.groupId)}">分组：${escapeHtml(g.name)}</option>`)
                .join('')}
            </select>
            ${
              primers.length > 0
                ? `<select class="lab-select lab-input--sm" style="min-width: 170px;" data-action="qpcr-pick-primer" data-assay-id="${escapeHtml(plate.assayId)}">
                    <option value="">选择引物快速填充…</option>
                    ${primers
                      .map((p) => {
                        const effText = p.primerEfficiency ? ` · E=${p.primerEfficiency}%` : '';
                        return `<option value="${escapeHtml(p.targetProtein || p.name)}" data-efficiency="${p.primerEfficiency ?? ''}">${escapeHtml(p.name)}${p.targetProtein ? ` (${escapeHtml(p.targetProtein)})` : ''}${escapeHtml(effText)}</option>`;
                      })
                      .join('')}
                  </select>`
                : `<span class="lab-text-xs lab-text-muted">提示：在「样本库 → 抗体与试剂库」录入引物后可在此快速带入</span>`
            }
          </div>
          <span class="lab-text-xs lab-text-sage" data-qpcr-primer-status aria-live="polite" hidden></span>
        </div>
      </section>

      <!-- 2. Analysis Settings -->
      ${
        result.wellRows.length === 0
          ? `
            <section class="lab-card">
              <div class="lab-empty-inline">当前孔板尚无 Ct 数据。请粘贴 Excel 表格或上传 Bio-Rad/ABI CSV 文件开始 ΔΔCt 分析。</div>
            </section>
          `
          : `
            <section class="lab-card lab-stack-md">
              <div class="lab-row-between lab-wrap">
                <div>
                  <h2 class="lab-title-md">MIQE 2.0 定量口径与内参设置</h2>
                  <p class="lab-help-text">严格遵循「技术复孔均值 → 生物样本 log2(NRQ) → 几何均值 / 对数标度」；默认 E=100% 等价 Livak 2^-ΔΔCt，可按基因设置扩增效率切换 Pfaffl / qBase 校正。</p>
                </div>
                <div class="lab-btn-row-tight lab-wrap">
                  ${result.usesEfficiencyCorrection ? `<span class="lab-badge lab-badge--info">Pfaffl / qBase 效率校正</span>` : ''}
                  ${result.flaggedCount > 0 ? `<span class="lab-badge lab-badge--amber">待核查异常孔 ${result.flaggedCount} 个</span>` : `<span class="lab-badge lab-badge--sage">技术复孔质控良好</span>`}
                  <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="qpcr-export-csv" data-assay-id="${escapeHtml(plate.assayId)}">导出 MIQE CSV</button>
                </div>
              </div>

              ${
                result.ntcSummary.totalNtcWells > 0
                  ? (() => {
                      const ns = result.ntcSummary;
                      const badgeCls = ns.status === 'fail' ? 'danger' : ns.status === 'warn' ? 'amber' : 'sage';
                      const label = ns.status === 'fail' ? 'NTC 检出污染风险' : ns.status === 'warn' ? 'NTC 晚期微弱扩增提醒' : 'NTC 无模板污染';
                      const detail = ns.status === 'pass'
                        ? `已自动识别并从生物分组中隔离 ${ns.totalNtcWells} 个 NTC/空白对照孔，全部为 Undetermined。`
                        : ns.genes
                            .filter((q) => q.status !== 'pass')
                            .map((q) => `${q.gene}: min NTC Ct=${q.minNtcCt}${q.deltaCt !== null ? ` (ΔCt=${q.deltaCt})` : ''}`)
                            .join('；');
                      return `
                        <div class="lab-inset-box lab-row-between lab-wrap" data-qpcr-ntc-banner="${escapeHtml(ns.status)}">
                          <div class="lab-row-inline lab-wrap">
                            <span class="lab-badge lab-badge--${badgeCls}">${label}</span>
                            <span class="lab-text-xs">${escapeHtml(detail)}</span>
                          </div>
                          <span class="lab-text-xs lab-text-muted">NTC 孔不进入分组统计与柱状图</span>
                        </div>
                      `;
                    })()
                  : ''
              }

              ${
                result.incompleteRefSamples.length > 0
                  ? `
                    <div class="lab-inset-box lab-row-between lab-wrap" data-qpcr-incomplete-ref-banner>
                      <div class="lab-row-inline lab-wrap">
                        <span class="lab-badge lab-badge--amber">多内参缺失提醒</span>
                        <span class="lab-text-xs">
                          ${result.incompleteRefSamples.map((s) => `${escapeHtml(s.sampleName)} 缺 ${escapeHtml(s.missingRefs.join('/'))}`).join('；')}
                          （当前${result.strictRefComplete ? '已严格剔除' : '按现有内参降级计算并标 partialRef'}）
                        </span>
                      </div>
                    </div>
                  `
                  : ''
              }

              <div class="lab-grid-3">
                <div class="lab-field">
                  <span class="lab-label-sm">内参基因（可多选取几何均值）</span>
                  <div class="lab-pill-group">
                    ${result.allGenes
                      .map((g) => {
                        const checked = result.refGenes.includes(g);
                        return `
                          <label class="lab-chip ${checked ? 'lab-chip--sage' : ''}" style="cursor: pointer;">
                            <input
                              type="checkbox"
                              data-action="qpcr-toggle-ref-gene"
                              data-assay-id="${escapeHtml(plate.assayId)}"
                              data-gene="${escapeHtml(g)}"
                              ${checked ? 'checked' : ''}
                            />
                            ${escapeHtml(g)}
                          </label>
                        `;
                      })
                      .join('')}
                  </div>
                  ${!result.refGenes.length && result.suggestedRefGene ? `<span class="lab-text-xs lab-text-muted">建议勾选内参：<strong>${escapeHtml(result.suggestedRefGene)}</strong></span>` : ''}
                  ${
                    result.refGenes.length >= 2
                      ? `
                        <label class="lab-row-inline" style="cursor: pointer; margin-top: 4px;">
                          <input
                            type="checkbox"
                            data-action="qpcr-strict-ref-toggle"
                            data-assay-id="${escapeHtml(plate.assayId)}"
                            ${result.strictRefComplete ? 'checked' : ''}
                          />
                          <span class="lab-text-xs">严格要求所有多内参齐全（缺任一内参则剔除样本）</span>
                        </label>
                      `
                      : ''
                  }
                </div>

                <label class="lab-field">
                  <span class="lab-label-sm">对照组（线性=1.0 / log2=0.0）</span>
                  <select class="lab-select lab-input--sm" data-action="qpcr-control-group" data-assay-id="${escapeHtml(plate.assayId)}">
                    ${result.allGroups
                      .map((g) => `<option value="${escapeHtml(g)}" ${g === result.controlGroup ? 'selected' : ''}>${escapeHtml(g)}</option>`)
                      .join('')}
                  </select>
                </label>

                <label class="lab-field">
                  <span class="lab-label-sm">技术复孔 SD 标黄阈值</span>
                  <input
                    type="number"
                    class="lab-input lab-input--sm lab-mono"
                    min="0.1"
                    max="5"
                    step="0.05"
                    value="${result.sdThreshold}"
                    data-action="qpcr-sd-threshold"
                    data-assay-id="${escapeHtml(plate.assayId)}"
                  />
                </label>
              </div>

              <!-- Optional Per-Gene Amplification Efficiency E% Panel (Pfaffl / qBase) -->
              <details class="lab-inset-box" ${result.usesEfficiencyCorrection ? 'open' : ''}>
                <summary class="lab-label-sm" style="cursor: pointer;">
                  引物扩增效率 E% 校正（Pfaffl 2001 / qBase 2007，可选；默认 100% 等价 Livak）
                </summary>
                <div class="lab-stack-sm" style="margin-top: 10px;">
                  <div class="lab-grid-4">
                    ${result.allGenes
                      .map(
                        (g) => `
                          <label class="lab-field">
                            <span class="lab-text-xs lab-text-muted">${escapeHtml(g)} 效率 (%)</span>
                            <input
                              type="number"
                              class="lab-input lab-input--sm lab-mono"
                              min="50"
                              max="130"
                              step="0.1"
                              value="${result.geneEfficiencies[g] ?? 100}"
                              data-action="qpcr-gene-eff"
                              data-assay-id="${escapeHtml(plate.assayId)}"
                              data-gene="${escapeHtml(g)}"
                            />
                          </label>
                        `
                      )
                      .join('')}
                  </div>
                  <div class="lab-row-between lab-wrap">
                    <div class="lab-row-inline lab-wrap">
                      <span class="lab-text-xs lab-text-muted">标曲斜率 Slope → E%：</span>
                      <select class="lab-select lab-input--sm lab-select--compact" data-qpcr-slope-gene="${escapeHtml(plate.assayId)}">
                        ${result.allGenes
                          .map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`)
                          .join('')}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        class="lab-input lab-input--sm lab-mono"
                        style="width: 96px;"
                        placeholder="-3.32"
                        data-qpcr-slope-input="${escapeHtml(plate.assayId)}"
                      />
                      <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="qpcr-apply-slope" data-assay-id="${escapeHtml(plate.assayId)}">换算并应用</button>
                    </div>
                    <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="qpcr-reset-eff" data-assay-id="${escapeHtml(plate.assayId)}">重置全部为 100%</button>
                  </div>
                </div>
              </details>
            </section>

            <!-- 3. Publication Chart & Group Summary -->
            <section class="lab-card lab-stack-md">
              <div class="lab-row-between lab-wrap">
                <div class="lab-row-inline lab-wrap">
                  <div class="lab-pill-group">
                    ${
                      result.targets.length > 0
                        ? result.targets
                            .map(
                              (t) => `
                                <button
                                  type="button"
                                  class="lab-pill ${t.gene === activeTargetGene ? 'is-active' : ''}"
                                  data-action="qpcr-select-gene"
                                  data-gene="${escapeHtml(t.gene)}"
                                >${escapeHtml(t.gene)}</button>
                              `
                            )
                            .join('')
                        : `<span class="lab-text-xs lab-text-muted">请至少勾选 1 个内参基因以计算目的基因定量</span>`
                    }
                  </div>
                  <div class="lab-pill-group" role="group" aria-label="图表标度切换">
                    <button
                      type="button"
                      class="lab-pill ${result.chartScale !== 'log2' ? 'is-active' : ''}"
                      data-action="qpcr-chart-scale"
                      data-assay-id="${escapeHtml(plate.assayId)}"
                      data-scale="fc"
                    >线性倍数 (2^-ΔΔCt)</button>
                    <button
                      type="button"
                      class="lab-pill ${result.chartScale === 'log2' ? 'is-active' : ''}"
                      data-action="qpcr-chart-scale"
                      data-assay-id="${escapeHtml(plate.assayId)}"
                      data-scale="log2"
                    >log2(FC)</button>
                  </div>
                </div>
                ${
                  activeTarget
                    ? `
                      <div class="lab-btn-row-tight">
                        <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="qpcr-export-svg" data-assay-id="${escapeHtml(plate.assayId)}" data-gene="${escapeHtml(activeTarget.gene)}" data-scale="${escapeHtml(result.chartScale)}">导出 SVG</button>
                        <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="qpcr-export-png" data-assay-id="${escapeHtml(plate.assayId)}" data-gene="${escapeHtml(activeTarget.gene)}" data-scale="${escapeHtml(result.chartScale)}">导出 2× PNG</button>
                      </div>
                    `
                    : ''
                }
              </div>

              <div class="lab-wb-chart-wrap lab-qpcr-chart-wrap">
                ${renderQpcrChartSvg(result, { gene: activeTargetGene, dark, scale: result.chartScale })}
              </div>

              ${
                activeTarget
                  ? `
                    <div class="lab-table-wrap">
                      <table class="lab-table">
                        <thead>
                          <tr>
                            <th>分组</th>
                            <th>生物样本数 n</th>
                            <th>几何均值 [下限–上限]</th>
                            <th>log2(FC) Mean ± SD</th>
                            <th>Welch (log2${activeTarget.multipleComparisonAdjusted ? ', Holm校正' : ''}) vs ${escapeHtml(activeTarget.controlGroup || '-')}</th>
                            <th>个体样本值 (${result.chartScale === 'log2' ? 'log2' : 'FC'})</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${activeTarget.groups
                            .map((g) => {
                              const indiv = result.chartScale === 'log2' ? g.log2Values : g.values;
                              return `
                                <tr>
                                  <td><strong>${escapeHtml(g.group)}</strong></td>
                                  <td class="lab-mono">${g.n}</td>
                                  <td class="lab-mono">${g.geoMean.toFixed(3)} <span class="lab-text-xs lab-text-muted">[${g.fcLower.toFixed(2)}–${g.fcUpper.toFixed(2)}]</span></td>
                                  <td class="lab-mono">${g.log2Mean.toFixed(3)} ± ${g.log2Sd.toFixed(3)}</td>
                                  <td class="lab-mono">
                                    ${
                                      g.welch
                                        ? `t=${g.welch.t.toFixed(2)}, ${g.welch.adjusted ? `p<sub>adj</sub>=${g.welch.pAdj} <span class="lab-text-xs lab-text-muted">(raw ${g.welch.pRaw})</span>` : `p=${g.welch.p}`} <span class="lab-badge lab-badge--sage">${escapeHtml(g.welch.stars)}</span>`
                                        : '<span class="lab-text-muted">-</span>'
                                    }
                                  </td>
                                  <td class="lab-mono lab-text-xs">${(indiv || []).map((v) => v.toFixed(2)).join(', ')}</td>
                                </tr>
                              `;
                            })
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  `
                  : ''
              }
            </section>

            <!-- 4. Technical Replicate QC Table -->
            <section class="lab-card lab-stack-sm">
              <div class="lab-row-between lab-wrap">
                <h3 class="lab-title-md">技术复孔质控明细 (${result.wellRows.length} 孔)</h3>
                <span class="lab-text-xs lab-text-muted">SD &gt; ${result.sdThreshold} 或 Undetermined 已自动标黄；NTC 孔独立质控不进入生物分组</span>
              </div>
              <div class="lab-table-wrap">
                <table class="lab-table">
                  <thead>
                    <tr>
                      <th>剔除</th>
                      <th>孔位</th>
                      <th>样本</th>
                      <th>分组</th>
                      <th>基因</th>
                      <th>Ct</th>
                      <th>复孔均值 / SD</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${result.wellRows
                      .map((r) => {
                        const rowCls = r.excluded
                          ? 'is-excluded'
                          : r.flagged
                            ? 'is-flagged'
                            : '';
                        return `
                          <tr class="${rowCls}">
                            <td>
                              <input
                                type="checkbox"
                                data-action="qpcr-toggle-exclude"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-coord="${escapeHtml(r.coord)}"
                                ${r.excluded ? 'checked' : ''}
                                aria-label="剔除 ${escapeHtml(r.coord)}"
                              />
                            </td>
                            <td class="lab-mono">${escapeHtml(r.coord)}</td>
                            <td>
                              ${escapeHtml(r.sampleName)}
                              ${r.isNtc ? '<span class="lab-badge lab-badge--info" style="margin-left: 4px;">NTC</span>' : ''}
                            </td>
                            <td>
                              ${
                                r.isNtc
                                  ? '<span class="lab-text-xs lab-text-muted">NTC</span>'
                                  : `<input
                                      type="text"
                                      class="lab-input lab-input--sm"
                                      style="max-width: 110px;"
                                      value="${escapeHtml(r.group)}"
                                      data-action="qpcr-sample-group"
                                      data-assay-id="${escapeHtml(plate.assayId)}"
                                      data-sample="${escapeHtml(r.sampleName)}"
                                    />`
                              }
                            </td>
                            <td>${escapeHtml(r.gene)}</td>
                            <td class="lab-mono">${r.undetermined ? 'Undetermined' : r.ct?.toFixed(3) ?? '-'}</td>
                            <td class="lab-mono">${r.techMeanCt !== null ? r.techMeanCt.toFixed(3) : '-'} / ${r.techSd.toFixed(3)}</td>
                            <td>
                              ${
                                r.excluded
                                  ? '<span class="lab-badge lab-badge--neutral">已剔除</span>'
                                  : r.isNtc
                                    ? r.undetermined
                                      ? '<span class="lab-badge lab-badge--sage">NTC 正常</span>'
                                      : '<span class="lab-badge lab-badge--danger">NTC 污染</span>'
                                    : r.undetermined
                                      ? '<span class="lab-badge lab-badge--danger">未检出</span>'
                                      : r.highSd
                                        ? '<span class="lab-badge lab-badge--amber">SD 偏高</span>'
                                        : '<span class="lab-badge lab-badge--sage">正常</span>'
                              }
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </section>
          `
      }
    </div>
  `;
}
