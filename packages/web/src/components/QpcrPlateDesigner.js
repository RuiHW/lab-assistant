import { deriveQpcrDefinitions } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';
import { renderLabGrid } from './LabGrid.js';

const REPORTER_OPTIONS = ['SYBR', 'FAM', 'VIC', 'HEX', 'ROX', 'Cy5', 'TET'];
const QUENCHER_OPTIONS = ['None', 'NFQ-MGB', 'TAMRA', 'BHQ1'];

function summarizeSelectionPreview(coords) {
  if (!coords || coords.length === 0) return '';
  if (coords.length <= 4) return coords.join(', ');
  return `${coords.slice(0, 3).join(', ')} … ${coords[coords.length - 1]}`;
}

function getCheckboxState(coords, wells, predicate) {
  if (!coords.length) return { checked: false, indeterminate: false };
  let hit = 0;
  for (const c of coords) {
    if (predicate(wells[c] || null)) hit += 1;
  }
  return {
    checked: hit === coords.length,
    indeterminate: hit > 0 && hit < coords.length
  };
}

/**
 * QuantStudio 3/5 (Q3) inspired "Assign Targets and Samples" Step 1 designer.
 * Left: editable Targets (with Ref toggle + optional collapsible probe columns) & Samples (with Group column)
 * Right: interactive plate grid supporting mouse drag box-select, Shift/Ctrl multi-select, and Row/Col headers.
 */
export function renderQpcrPlateDesigner(state, plate, { allAnimals = [], allCryoSamples = [], groupsById = {} } = {}) {
  const wells = plate.wells || {};
  const totalCap = plate.rows * plate.cols;
  const { targets, samples } = deriveQpcrDefinitions(plate);
  const showProbeCols = Boolean(plate.qpcr?.showProbeCols);
  const primers = (state.reagents || []).filter((r) => r.category === 'primer_sgrna');
  const cohorts = state.cohorts || [];

  const activeCoords = Array.isArray(state.selectedWellCoords) && state.selectedWellCoords.length > 0
    ? state.selectedWellCoords
    : state.selectedWellCoord
      ? [state.selectedWellCoord]
      : [];
  const hasSelection = activeCoords.length > 0;
  const singleCoord = activeCoords.length === 1 ? activeCoords[0] : (state.selectedWellCoord || 'A1');
  const singleWell = wells[singleCoord] || null;

  const targetsByName = Object.fromEntries(targets.filter((t) => t.name).map((t) => [t.name, t]));
  const samplesByName = Object.fromEntries(samples.filter((s) => s.name).map((s) => [s.name, s]));
  const refGenesSet = new Set(targets.filter((t) => t.isRef && t.name).map((t) => t.name));

  // Task strip status across selected wells
  const taskCounts = { U: 0, N: 0, S: 0 };
  let sharedQty = '';
  let qtyKnown = false;
  let qtyConsistent = true;
  for (const c of activeCoords) {
    const w = wells[c];
    const t = w ? (String(w.task || 'U').toUpperCase()) : 'U';
    if (t === 'N') taskCounts.N += 1;
    else if (t === 'S') taskCounts.S += 1;
    else taskCounts.U += 1;
    if (t === 'S') {
      const q = w?.quantity != null ? String(w.quantity) : '';
      if (!qtyKnown) {
        sharedQty = q;
        qtyKnown = true;
      } else if (sharedQty !== q) {
        qtyConsistent = false;
      }
    }
  }
  const activeTask = !hasSelection
    ? ''
    : taskCounts.N === activeCoords.length
      ? 'N'
      : taskCounts.S === activeCoords.length
        ? 'S'
        : taskCounts.U === activeCoords.length
          ? 'U'
          : 'mixed';

  // Live plate summary counts
  let uCount = 0;
  let sCount = 0;
  let nCount = 0;
  let occupiedCount = 0;
  for (const w of Object.values(wells)) {
    if (!w) continue;
    const t = String(w.task || 'U').toUpperCase();
    const isOcc = Boolean(w.gene || w.sampleName || w.label || t !== 'U' || w.ct != null || w.undetermined);
    if (!isOcc) continue;
    occupiedCount += 1;
    if (t === 'N') nCount += 1;
    else if (t === 'S') sCount += 1;
    else uCount += 1;
  }
  const emptyCount = Math.max(0, totalCap - occupiedCount);

  return `
    <section class="lab-card lab-stack-md">
      <div class="lab-row-between lab-wrap">
        <div>
          <h2 class="lab-title-md">${escapeHtml(plate.name)}</h2>
        </div>
        <div class="lab-btn-row lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--sm"
            data-action="open-qpcr-auto-layout-modal"
            data-assay-id="${escapeHtml(plate.assayId)}"
          >
            ${iconHtml('sparkles', 'w-3 h-3')} 一键自动排板
          </button>
        </div>
      </div>

      <div class="lab-q3-layout" data-q3-assay-id="${escapeHtml(plate.assayId)}">
        <!-- Left Sidebar: Targets & Samples -->
        <aside class="lab-q3-sidebar">
          <!-- Targets Panel -->
          <div class="lab-q3-panel">
            <div class="lab-q3-panel-head">
              <strong class="lab-text-strong">Targets · 基因 / 内参</strong>
              <div class="lab-btn-row-tight lab-wrap">
                <button
                  type="button"
                  class="lab-btn lab-btn--ghost lab-btn--sm ${showProbeCols ? 'is-active' : ''}"
                  data-action="q3-toggle-probe-cols"
                  data-assay-id="${escapeHtml(plate.assayId)}"
                  title="显示/折叠 Reporter 与 Quencher（TaqMan 探针）"
                >
                  ${showProbeCols ? '收起探针' : '探针列'}
                </button>
                <button
                  type="button"
                  class="lab-btn lab-btn--secondary lab-btn--sm"
                  data-action="q3-add-target"
                  data-assay-id="${escapeHtml(plate.assayId)}"
                >
                  ${iconHtml('plus', 'w-3 h-3')} 添加
                </button>
              </div>
            </div>

            ${
              primers.length > 0
                ? `<div class="lab-q3-quick-bar">
                    <select class="lab-select lab-input--sm" data-action="q3-add-primer-target" data-assay-id="${escapeHtml(plate.assayId)}" aria-label="从试剂库添加引物基因">
                      <option value="">从试剂库引物快速添加…</option>
                      ${primers
                        .map((p) => {
                          const effText = p.primerEfficiency ? ` · E=${p.primerEfficiency}%` : '';
                          return `<option value="${escapeHtml(p.targetProtein || p.name)}" data-efficiency="${p.primerEfficiency ?? ''}">${escapeHtml(p.name)}${p.targetProtein ? ` (${escapeHtml(p.targetProtein)})` : ''}${escapeHtml(effText)}</option>`;
                        })
                        .join('')}
                    </select>
                  </div>`
                : ''
            }

            <div class="lab-q3-list" role="list" aria-label="Targets 基因列表">
              ${
                targets.length === 0
                  ? `<div class="lab-q3-empty">点击「添加」创建目的基因或内参基因</div>`
                  : targets
                      .map((t) => {
                        const cb = getCheckboxState(activeCoords, wells, (w) => Boolean(w && t.name && w.gene === t.name));
                        return `
                          <div class="lab-q3-row" role="listitem">
                            <div class="lab-q3-row-main">
                              <input
                                type="checkbox"
                                class="lab-q3-cb"
                                data-action="q3-assign-target"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-target-id="${escapeHtml(t.targetId)}"
                                ${cb.checked ? 'checked' : ''}
                                ${cb.indeterminate ? 'data-indeterminate="true"' : ''}
                                ${!hasSelection ? 'disabled' : ''}
                                aria-label="将基因 ${escapeHtml(t.name)} 分配给选中孔位"
                              />
                              <span class="lab-q3-swatch" style="background: ${escapeHtml(t.color)};"></span>
                              <input
                                type="text"
                                class="lab-input lab-input--sm lab-mono lab-q3-inline-input"
                                value="${escapeHtml(t.name)}"
                                placeholder="基因名"
                                data-action="q3-edit-target-name"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-target-id="${escapeHtml(t.targetId)}"
                                aria-label="基因名称"
                              />
                              <button
                                type="button"
                                class="lab-q3-ref-btn ${t.isRef ? 'is-ref' : ''}"
                                data-action="q3-toggle-target-ref"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-target-id="${escapeHtml(t.targetId)}"
                                title="设为内参基因（自动同步第 3 步 ΔΔCt 计算）"
                              >
                                内参
                              </button>
                              <button
                                type="button"
                                class="lab-chip-close lab-q3-del-btn"
                                data-action="q3-delete-target"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-target-id="${escapeHtml(t.targetId)}"
                                title="移除此基因"
                                aria-label="移除基因 ${escapeHtml(t.name)}"
                              >×</button>
                            </div>
                            ${
                              showProbeCols
                                ? `<div class="lab-q3-probe-row">
                                    <select class="lab-select lab-input--sm" data-action="q3-edit-target-reporter" data-assay-id="${escapeHtml(plate.assayId)}" data-target-id="${escapeHtml(t.targetId)}" aria-label="Reporter 荧光基团">
                                      <option value="" ${!t.reporter ? 'selected' : ''}>Reporter</option>
                                      ${REPORTER_OPTIONS.map((opt) => `<option value="${opt}" ${t.reporter === opt ? 'selected' : ''}>${opt}</option>`).join('')}
                                    </select>
                                    <select class="lab-select lab-input--sm" data-action="q3-edit-target-quencher" data-assay-id="${escapeHtml(plate.assayId)}" data-target-id="${escapeHtml(t.targetId)}" aria-label="Quencher 淬灭基团">
                                      <option value="" ${!t.quencher ? 'selected' : ''}>Quencher</option>
                                      ${QUENCHER_OPTIONS.map((opt) => `<option value="${opt}" ${t.quencher === opt ? 'selected' : ''}>${opt}</option>`).join('')}
                                    </select>
                                  </div>`
                                : ''
                            }
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>

            <!-- Task & Quantity Bar -->
            <div class="lab-q3-task-bar">
              <div class="lab-row-between lab-wrap">
                <span class="lab-label-sm">孔类型 (Task)</span>
                <div class="lab-btn-row-tight">
                  <button type="button" class="lab-q3-task-btn ${activeTask === 'U' ? 'is-active is-u' : ''}" data-action="q3-set-wells-task" data-assay-id="${escapeHtml(plate.assayId)}" data-task="U" ${!hasSelection ? 'disabled' : ''}>U 未知</button>
                  <button type="button" class="lab-q3-task-btn ${activeTask === 'N' ? 'is-active is-n' : ''}" data-action="q3-set-wells-task" data-assay-id="${escapeHtml(plate.assayId)}" data-task="N" ${!hasSelection ? 'disabled' : ''}>N 阴性</button>
                  <button type="button" class="lab-q3-task-btn ${activeTask === 'S' ? 'is-active is-s' : ''}" data-action="q3-set-wells-task" data-assay-id="${escapeHtml(plate.assayId)}" data-task="S" ${!hasSelection ? 'disabled' : ''}>S 标准品</button>
                </div>
              </div>
              ${
                activeTask === 'S' || taskCounts.S > 0
                  ? `<label class="lab-row-between lab-wrap">
                      <span class="lab-text-muted">标准品量 (Quantity)</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        class="lab-input lab-input--sm lab-mono lab-q3-qty-input"
                        value="${qtyConsistent ? escapeHtml(sharedQty) : ''}"
                        placeholder="如 1000"
                        data-action="q3-set-wells-quantity"
                        data-assay-id="${escapeHtml(plate.assayId)}"
                      />
                    </label>`
                  : ''
              }
            </div>
          </div>

          <!-- Samples Panel -->
          <div class="lab-q3-panel">
            <div class="lab-q3-panel-head">
              <strong class="lab-text-strong">Samples · 样本与分组</strong>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="q3-add-sample"
                data-assay-id="${escapeHtml(plate.assayId)}"
              >
                ${iconHtml('plus', 'w-3 h-3')} 添加
              </button>
            </div>

            ${
              cohorts.length > 0
                ? `<div class="lab-q3-quick-bar">
                    <select class="lab-select lab-input--sm" data-action="q3-import-cohort-samples" data-assay-id="${escapeHtml(plate.assayId)}" aria-label="从动物批次导入样本">
                      <option value="">从动物批次一键导入样本…</option>
                      ${cohorts.map((c) => `<option value="${escapeHtml(c.cohortId)}">${escapeHtml(c.name)} (${(c.animals || []).filter((a) => a.status === 'alive').length} 只)</option>`).join('')}
                    </select>
                  </div>`
                : ''
            }

            <div class="lab-q3-list" role="list" aria-label="Samples 样本列表">
              ${
                samples.length === 0
                  ? `<div class="lab-q3-empty">点击「添加」录入样本名与分组（如 WT / KO）</div>`
                  : samples
                      .map((s) => {
                        const cb = getCheckboxState(activeCoords, wells, (w) => Boolean(w && s.name && w.sampleName === s.name));
                        return `
                          <div class="lab-q3-row" role="listitem">
                            <div class="lab-q3-row-main lab-q3-row-sample">
                              <input
                                type="checkbox"
                                class="lab-q3-cb"
                                data-action="q3-assign-sample"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-sample-id="${escapeHtml(s.sampleId)}"
                                ${cb.checked ? 'checked' : ''}
                                ${cb.indeterminate ? 'data-indeterminate="true"' : ''}
                                ${!hasSelection ? 'disabled' : ''}
                                aria-label="将样本 ${escapeHtml(s.name)} 分配给选中孔位"
                              />
                              <span class="lab-q3-swatch" style="background: ${escapeHtml(s.color)};"></span>
                              <input
                                type="text"
                                class="lab-input lab-input--sm lab-q3-inline-input"
                                value="${escapeHtml(s.name)}"
                                placeholder="样本名"
                                data-action="q3-edit-sample-name"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-sample-id="${escapeHtml(s.sampleId)}"
                                aria-label="样本名称"
                              />
                              <input
                                type="text"
                                class="lab-input lab-input--sm lab-q3-group-input"
                                value="${escapeHtml(s.group)}"
                                placeholder="分组"
                                data-action="q3-edit-sample-group"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-sample-id="${escapeHtml(s.sampleId)}"
                                aria-label="生物分组"
                              />
                              <button
                                type="button"
                                class="lab-chip-close lab-q3-del-btn"
                                data-action="q3-delete-sample"
                                data-assay-id="${escapeHtml(plate.assayId)}"
                                data-sample-id="${escapeHtml(s.sampleId)}"
                                title="移除此样本"
                                aria-label="移除样本 ${escapeHtml(s.name)}"
                              >×</button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>
        </aside>

        <!-- Right Panel: Interactive Plate Grid -->
        <div class="lab-q3-plate-panel">
          <div class="lab-row-between lab-wrap">
            <div class="lab-row-inline lab-wrap">
              <span class="lab-badge ${hasSelection ? 'lab-badge--info' : 'lab-badge--neutral'} lab-mono" data-q3-selection-count>
                ${hasSelection ? `已选 ${activeCoords.length} 孔` : '未选中孔位'}
              </span>
              ${hasSelection ? `<span class="lab-text-muted lab-mono">${escapeHtml(summarizeSelectionPreview(activeCoords))}</span>` : ''}
            </div>
            <div class="lab-btn-row-tight lab-wrap">
              <button
                type="button"
                class="lab-pill ${state.qpcrMultiSelectMode ? 'is-active' : ''}"
                data-action="q3-toggle-multiselect"
              >
                多选模式${state.qpcrMultiSelectMode ? '：开' : ''}
              </button>
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="q3-select-all-wells" data-assay-id="${escapeHtml(plate.assayId)}">全选</button>
              ${hasSelection ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="q3-clear-selection">取消选区</button>` : ''}
              ${hasSelection ? `<button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="q3-clear-selected-wells" data-assay-id="${escapeHtml(plate.assayId)}">清空所选孔</button>` : ''}
            </div>
          </div>

          ${renderLabGrid({
            gridId: 'qpcr-q3-grid',
            rows: plate.rows,
            cols: plate.cols,
            mode: 'qpcr-q3',
            itemsByCoord: wells,
            groupsById,
            targetsByName,
            samplesByName,
            refGenesSet,
            interactiveHeaders: true,
            selectedCoords: activeCoords
          })}

          <div class="lab-q3-status-bar lab-row-between lab-wrap">
            <div class="lab-row-inline lab-wrap">
              <span class="lab-badge lab-badge--info lab-mono">U 未知 ${uCount}</span>
              <span class="lab-badge lab-badge--amber lab-mono">S 标准 ${sCount}</span>
              <span class="lab-badge lab-badge--neutral lab-mono">N 阴性 ${nCount}</span>
              <span class="lab-badge lab-badge--neutral lab-mono">空孔 ${emptyCount}</span>
            </div>
            <span class="lab-text-muted">鼠标拖拽框选 · 点行/列头整排选 · Shift 区域选 · Ctrl 点选</span>
          </div>
        </div>
      </div>

      ${
        activeCoords.length <= 1
          ? `<details class="lab-dilution-advanced">
              <summary>单孔高级明细编辑（${escapeHtml(singleCoord)} · Ct / 关联小鼠 / 冻存管）</summary>
              <form class="lab-stack-sm" data-form="edit-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(singleCoord)}">
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">样本名 (Sample)</span>
                    <input type="text" name="sampleName" class="lab-input" value="${escapeHtml(singleWell?.sampleName || '')}" placeholder="如：Ctrl-1 / NTC" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">生物分组 (Group)</span>
                    <input type="text" name="sampleGroup" class="lab-input" value="${escapeHtml(singleWell?.sampleGroup || '')}" placeholder="如：Control / Treat" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">基因名 (Target / Ref)</span>
                    <input type="text" name="gene" class="lab-input lab-mono" value="${escapeHtml(singleWell?.gene || '')}" placeholder="如：Gapdh / Il6" />
                  </label>
                </div>
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">显示标签 (可选)</span>
                    <input type="text" name="label" class="lab-input" value="${escapeHtml(singleWell?.label || '')}" placeholder="自动：样本 · 基因" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">条件分组</span>
                    <select name="groupId" class="lab-input">
                      <option value="">未分组</option>
                      ${(plate.groups || [])
                        .map(
                          (g) =>
                            `<option value="${escapeHtml(g.groupId)}" ${singleWell?.groupId === g.groupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">Ct 值 (选填)</span>
                    <input type="number" step="0.001" min="0" max="55" name="ct" class="lab-input lab-mono" value="${singleWell?.ct != null ? escapeHtml(String(singleWell.ct)) : ''}" placeholder="如：18.42" />
                  </label>
                </div>
                <div class="lab-grid-2">
                  <label class="lab-field">
                    <span class="lab-label-sm">关联小鼠 (animalId)</span>
                    <select name="animalId" class="lab-input">
                      <option value="">无关联小鼠</option>
                      ${allAnimals
                        .map(
                          (a) =>
                            `<option value="${escapeHtml(a.animalId)}" ${singleWell?.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} (${escapeHtml(a.group)} · ${escapeHtml(a.genotype)})</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">关联冻存管 (sampleId)</span>
                    <select name="sampleId" class="lab-input">
                      <option value="">无关联冻存样本</option>
                      ${allCryoSamples
                        .map(
                          (s) =>
                            `<option value="${escapeHtml(s.sampleId)}" ${singleWell?.sampleId === s.sampleId ? 'selected' : ''}>${escapeHtml(s.coord)} · ${escapeHtml(s.label)}</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                </div>
                <div class="lab-btn-row">
                  <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存孔位明细</button>
                  <button
                    type="button"
                    class="lab-btn ${singleWell?.checked ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--sm"
                    data-action="toggle-well-checked"
                    data-assay-id="${escapeHtml(plate.assayId)}"
                    data-coord="${escapeHtml(singleCoord)}"
                  >
                    ${iconHtml('check', 'w-3 h-3')} ${singleWell?.checked ? '已加样打卡' : '标记已加样'}
                  </button>
                  ${
                    singleWell
                      ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="clear-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(singleCoord)}">清空此孔</button>`
                      : ''
                  }
                </div>
              </form>
            </details>`
          : ''
      }
    </section>
  `;
}
