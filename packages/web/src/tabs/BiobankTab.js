import {
  CRYOBOX_PRESETS,
  STORAGE_ZONES,
  scaleRecipe,
  toLocalDateString,
  validateGridDimensions
} from '../../../shared/src/index.js';
import { escapeHtml, formatIsoShort } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';
import { renderLabGrid } from '../components/LabGrid.js';
import { renderModalShell } from '../components/Modal.js';
import { renderModuleHub, renderSubpageBar } from '../components/ModuleHub.js';
import { createCryoBatchDraft, sortCoordsNaturally } from '../utils/cryo-batch.js';
import { renderDilutionCalculator } from '../components/DilutionCalculator.js';
import { renderSpatialBiobank } from '../components/SpatialBiobank.js';
import { renderCryoPhotoModal } from '../components/CryoPhotoImport.js';
import { renderReagentInventory, renderReagentModal } from '../components/ReagentInventory.js';

function renderCryoBoxView(state) {
  const box = state.biobank.find((b) => b.boxId === state.selectedBoxId) || state.biobank[0];
  if (!box) {
    return `
      <div class="lab-card">
        <div class="lab-row-between">
          <div>
            <h3 class="lab-title-md">暂无冻存盒</h3>
          </div>
          <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-box-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新建冻存盒
          </button>
        </div>
      </div>
    `;
  }

  const slots = Object.values(box.slots || {});
  const storedCount = slots.filter((s) => s.status !== 'used').length;
  const usedCount = slots.filter((s) => s.status === 'used').length;
  const totalSlots = box.rows * box.cols;
  const emptyCount = totalSlots - storedCount;

  const query = (state.boxSearchQuery || '').trim().toLowerCase();
  let matchedCoords = null;
  if (query) {
    matchedCoords = [];
    for (const [coord, slot] of Object.entries(box.slots || {})) {
      const hay = `${coord} ${slot.label || ''} ${slot.animalId || ''} ${slot.tissueType || ''} ${slot.notes || ''}`.toLowerCase();
      if (hay.includes(query)) {
        matchedCoords.push(coord);
      }
    }
  }

  const selectedCoord = state.selectedSlotCoord || 'A1';
  const selectedSlot = box.slots?.[selectedCoord] || null;

  const allAnimals = [];
  for (const c of state.cohorts) {
    for (const a of c.animals || []) {
      allAnimals.push({ cohortId: c.cohortId, ...a });
    }
  }

  const displayMode = state.cryoBoxDisplayMode === 'table' ? 'table' : 'grid';
  const batchDraft =
    state.cryoBatchDraft && state.cryoBatchDraft.boxId === box.boxId
      ? state.cryoBatchDraft
      : createCryoBatchDraft(box);
  const allBatchCoords = sortCoordsNaturally(Object.keys(batchDraft.rows || {}));
  const visibleBatchCoords = allBatchCoords.filter((coord) => {
    if (!query) return true;
    const row = batchDraft.rows[coord];
    if (!row) return false;
    const hay = `${coord} ${row.label || ''} ${row.animalId || ''} ${row.tissueType || ''} ${row.notes || ''}`.toLowerCase();
    return hay.includes(query);
  });

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--sm"
            data-action="set-biobank-view"
            data-mode="spatial"
          >
            ${iconHtml('arrowLeft', 'w-3 h-3')} 返回空间总览
          </button>
          <select class="lab-select" data-action="select-box" aria-label="选择冻存盒">
            ${state.biobank
              .map(
                (b) =>
                  `<option value="${escapeHtml(b.boxId)}" ${b.boxId === box.boxId ? 'selected' : ''}>${escapeHtml(b.name)} (${escapeHtml(b.specLabel)})</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--neutral">${escapeHtml(box.freezerLocation)}</span>
          <span class="lab-badge lab-badge--neutral lab-mono">在库 ${storedCount} · 空位 ${emptyCount}${usedCount > 0 ? ` · 已用完 ${usedCount}` : ''}</span>
        </div>

        <div class="lab-btn-row lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--sm"
            data-action="open-cryo-photo-modal"
            data-mode="append"
            data-box-id="${escapeHtml(box.boxId)}"
          >
            ${iconHtml('camera', 'w-3 h-3')} 拍照补充导入
          </button>
          ${
            displayMode === 'grid'
              ? `<button
                  type="button"
                  class="lab-btn ${state.boxMultiSelectMode ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--glove"
                  data-action="toggle-box-multiselect"
                >
                  ${state.boxMultiSelectMode ? '退出多选批量' : '多选批量操作'}
                </button>`
              : ''
          }
          <button type="button" class="lab-btn lab-btn--primary lab-btn--glove" data-action="open-new-box-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新建冻存盒
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--ghost lab-btn--sm"
            data-action="open-edit-box-modal"
            data-box-id="${escapeHtml(box.boxId)}"
          >
            编辑盒信息
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="biobank"
            data-entity-id="${escapeHtml(box.boxId)}"
            data-label="冻存盒「${escapeHtml(box.name)}」"
          >
            删除冻存盒
          </button>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div class="lab-search-box">
            ${iconHtml('search', 'w-4 h-4')}
            <input
              type="search"
              class="lab-input"
              placeholder="搜索小鼠号 / 样本名 / 组织（如：M-03 或 肝脏）..."
              value="${escapeHtml(state.boxSearchQuery || '')}"
              data-action="search-box-slots"
            />
            ${
              query
                ? `<span class="lab-badge lab-badge--sage lab-mono">命中 ${displayMode === 'table' ? visibleBatchCoords.length : matchedCoords.length} 格</span>`
                : ''
            }
          </div>
          <div class="lab-pill-group lab-pill-group--segmented" role="tablist" aria-label="冻存盒视图切换">
            <button
              type="button"
              class="lab-pill ${displayMode === 'grid' ? 'is-active' : ''}"
              data-action="set-cryobox-display-mode"
              data-mode="grid"
            >
              盒图视图
            </button>
            <button
              type="button"
              class="lab-pill ${displayMode === 'table' ? 'is-active' : ''}"
              data-action="set-cryobox-display-mode"
              data-mode="table"
            >
              表格批量编辑 (${storedCount + usedCount})
            </button>
          </div>
        </div>

        ${
          displayMode === 'grid'
            ? `
              ${
                state.boxMultiSelectMode
                  ? `
                    <div class="lab-inset-box lab-inset-box--sage lab-row-between lab-wrap" style="margin-bottom: 16px;">
                      <div class="lab-row-inline">
                        <span class="lab-text-strong">多选模式：已选中 <span class="lab-mono">${state.boxSelectedCoords.length}</span> 格</span>
                        ${
                          state.boxSelectedCoords.length > 0
                            ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="clear-box-selection">清空选择</button>`
                            : ''
                        }
                      </div>
                      <div class="lab-btn-row lab-wrap">
                        <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="batch-mark-slots" data-status="used">
                          标为已用完
                        </button>
                        <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="batch-mark-slots" data-status="stored">
                          恢复在库
                        </button>
                        <div class="lab-row-inline">
                          <select class="lab-input lab-input--sm" id="batch-move-target-box" aria-label="选择目标冻存盒">
                            ${state.biobank
                              .map(
                                (b) =>
                                  `<option value="${escapeHtml(b.boxId)}" ${b.boxId === box.boxId ? 'selected' : ''}>${escapeHtml(b.name)} (${escapeHtml(b.specLabel)})</option>`
                              )
                              .join('')}
                          </select>
                          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="batch-move-slots">
                            批量移至目标盒空位
                          </button>
                        </div>
                      </div>
                    </div>
                  `
                  : `<div class="lab-cryo-selected-bar">
                      <span class="lab-badge lab-badge--neutral lab-mono">${escapeHtml(selectedCoord)}</span>
                      <span class="lab-text-strong lab-cryo-selected-name">${selectedSlot ? escapeHtml(selectedSlot.label || selectedSlot.tissueType) : '空槽位'}</span>
                      ${selectedSlot?.tissueType ? `<span class="lab-text-xs lab-text-muted">${escapeHtml(selectedSlot.tissueType)}</span>` : ''}
                      ${selectedSlot?.status === 'used' ? `<span class="lab-badge lab-badge--amber">已用完</span>` : ''}
                    </div>`
              }

              ${renderLabGrid({
                gridId: 'biobank-grid',
                rows: box.rows,
                cols: box.cols,
                mode: 'biobank',
                itemsByCoord: box.slots || {},
                selectedCoords: state.boxMultiSelectMode ? state.boxSelectedCoords : [selectedCoord],
                highlightedCoords: state.highlightedSlotCoords,
                dimUnmatched: Boolean(query),
                matchedCoords
              })}
            `
            : `
              <div class="lab-batch-toolbar">
                <div class="lab-batch-tool-group">
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="查找（如 s91）"
                    value="${escapeHtml(batchDraft.findText || '')}"
                    data-action="cryo-table-tool-input"
                    data-field="findText"
                  />
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="替换为（如 s1）"
                    value="${escapeHtml(batchDraft.replaceText || '')}"
                    data-action="cryo-table-tool-input"
                    data-field="replaceText"
                  />
                  <button
                    type="button"
                    class="lab-btn lab-btn--secondary lab-btn--sm"
                    data-action="cryo-table-find-replace"
                  >
                    批量替换
                  </button>
                </div>
                <div class="lab-batch-tool-group">
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="统一样本类型"
                    value="${escapeHtml(batchDraft.batchTissueType || '')}"
                    data-action="cryo-table-tool-input"
                    data-field="batchTissueType"
                  />
                  <button
                    type="button"
                    class="lab-btn lab-btn--secondary lab-btn--sm"
                    data-action="cryo-table-batch-tissue"
                  >
                    统一改类型
                  </button>
                </div>
                <div class="lab-batch-tool-actions">
                  <span data-cryo-batch-dirty-badge>${
                    batchDraft.dirty
                      ? `<span class="lab-badge lab-badge--amber">有未保存改动</span>`
                      : ''
                  }</span>
                  <button
                    type="button"
                    class="lab-btn lab-btn--primary lab-btn--sm"
                    data-action="cryo-table-save-all"
                  >
                    保存全部修改
                  </button>
                  <button
                    type="button"
                    class="lab-btn lab-btn--ghost lab-btn--sm"
                    data-action="cryo-table-discard"
                  >
                    放弃改动
                  </button>
                </div>
              </div>
              ${
                batchDraft.removed?.length
                  ? `<div class="lab-text-xs lab-text-amber" style="margin-bottom: 8px;">已暂移 ${batchDraft.removed.length} 格，点击「保存全部修改」后生效</div>`
                  : ''
              }
              ${
                visibleBatchCoords.length === 0
                  ? `<div class="lab-empty-inline">${query ? '没有匹配的样本行' : '当前冻存盒暂无样本'}</div>`
                  : `<div class="lab-batch-table">
                      <div class="lab-batch-head">
                        <span>坐标</span>
                        <span>标签</span>
                        <span>组织/类型</span>
                        <span>备注</span>
                        <span>状态</span>
                        <span>操作</span>
                      </div>
                      ${visibleBatchCoords
                        .map((coord) => {
                          const row = batchDraft.rows[coord];
                          return `
                            <div class="lab-batch-row" data-coord="${escapeHtml(coord)}">
                              <span class="lab-batch-coord lab-mono lab-text-strong">${escapeHtml(coord)}</span>
                              <input
                                type="text"
                                class="lab-input lab-input--sm"
                                placeholder="管标签"
                                aria-label="${escapeHtml(coord)} 标签"
                                value="${escapeHtml(row.label || '')}"
                                data-action="cryo-table-cell-input"
                                data-coord="${escapeHtml(coord)}"
                                data-field="label"
                              />
                              <input
                                type="text"
                                class="lab-input lab-input--sm"
                                placeholder="组织 / 样本类型"
                                aria-label="${escapeHtml(coord)} 组织类型"
                                value="${escapeHtml(row.tissueType || '')}"
                                data-action="cryo-table-cell-input"
                                data-coord="${escapeHtml(coord)}"
                                data-field="tissueType"
                              />
                              <input
                                type="text"
                                class="lab-input lab-input--sm"
                                placeholder="备注"
                                aria-label="${escapeHtml(coord)} 备注"
                                value="${escapeHtml(row.notes || '')}"
                                data-action="cryo-table-cell-input"
                                data-coord="${escapeHtml(coord)}"
                                data-field="notes"
                              />
                              <select
                                class="lab-input lab-input--sm"
                                aria-label="${escapeHtml(coord)} 状态"
                                data-action="cryo-table-cell-input"
                                data-coord="${escapeHtml(coord)}"
                                data-field="status"
                              >
                                <option value="stored" ${row.status !== 'used' ? 'selected' : ''}>在库</option>
                                <option value="used" ${row.status === 'used' ? 'selected' : ''}>已用完</option>
                              </select>
                              <button
                                type="button"
                                class="lab-btn lab-btn--ghost lab-btn--sm"
                                data-action="cryo-table-remove-row"
                                data-coord="${escapeHtml(coord)}"
                              >
                                移除
                              </button>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            `
        }
      </section>

      ${
        displayMode === 'grid' && !state.boxMultiSelectMode
          ? `
            <section class="lab-card">
              <div class="lab-row-between lab-wrap" style="margin-bottom: 16px;">
                <div>
                  <h3 class="lab-title-md lab-mono">
                    ${escapeHtml(selectedCoord)} ${selectedSlot ? `· ${escapeHtml(selectedSlot.label)}` : '(当前为空槽位)'}
                  </h3>
                </div>
                ${
                  selectedSlot
                    ? `<div class="lab-btn-row-tight">
                        <span class="lab-badge lab-badge--neutral">
                          ${selectedSlot.status === 'used' ? '已用完 (可复用槽位)' : '在库冻存中'}
                        </span>
                        <button
                          type="button"
                          class="lab-btn lab-btn--secondary lab-btn--sm"
                          data-action="toggle-slot-used"
                          data-box-id="${escapeHtml(box.boxId)}"
                          data-coord="${escapeHtml(selectedCoord)}"
                        >
                          ${selectedSlot.status === 'used' ? '恢复为在库' : '标记已用完'}
                        </button>
                      </div>`
                    : ''
                }
              </div>

              <form class="lab-stack-sm" data-form="edit-cryo-slot" data-box-id="${escapeHtml(box.boxId)}" data-coord="${escapeHtml(selectedCoord)}">
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">管标签 (label)</span>
                    <input type="text" name="label" class="lab-input" value="${escapeHtml(selectedSlot?.label || '')}" placeholder="如：M-09 肝脏" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">组织 / 样本类型 *</span>
                    <input type="text" name="tissueType" class="lab-input" value="${escapeHtml(selectedSlot?.tissueType || '')}" placeholder="如：肝脏 / 血清 / cDNA" required />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">关联小鼠 (animalId)</span>
                    <select name="animalId" class="lab-input">
                      <option value="">不关联 / 通用细胞/试剂</option>
                      ${allAnimals
                        .map(
                          (a) =>
                            `<option value="${escapeHtml(a.animalId)}" data-cohort-id="${escapeHtml(a.cohortId)}" ${selectedSlot?.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} (${escapeHtml(a.group)} · ${escapeHtml(a.genotype)})</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                </div>

                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">取材 / 冻存日期</span>
                    <input type="date" name="harvestDate" class="lab-input" value="${escapeHtml(selectedSlot?.harvestDate || toLocalDateString(new Date()))}" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">色点标签</span>
                    <select name="color" class="lab-input">
                      <option value="#3F6F58" ${selectedSlot?.color === '#3F6F58' ? 'selected' : ''}>鼠尾草绿 (Control / 常规)</option>
                      <option value="#C27A2C" ${selectedSlot?.color === '#C27A2C' ? 'selected' : ''}>琥珀橙 (Model / 重点)</option>
                      <option value="#3B6E8C" ${selectedSlot?.color === '#3B6E8C' ? 'selected' : ''}>钢蓝 (Treatment / 给药)</option>
                      <option value="#78756E" ${selectedSlot?.color === '#78756E' ? 'selected' : ''}>中性灰 (其他)</option>
                    </select>
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">备注</span>
                    <input type="text" name="notes" class="lab-input" value="${escapeHtml(selectedSlot?.notes || '')}" placeholder="如：分装管 1/2" />
                  </label>
                </div>

                <div class="lab-btn-row" style="margin-top: 8px;">
                  <button type="submit" class="lab-btn lab-btn--primary">
                    ${selectedSlot ? '更新冻存格信息' : '存入此空槽位'}
                  </button>
                  ${
                    selectedSlot
                      ? `<button type="button" class="lab-btn lab-btn--ghost" data-action="clear-cryo-slot" data-box-id="${escapeHtml(box.boxId)}" data-coord="${escapeHtml(selectedCoord)}">清空槽位</button>`
                      : ''
                  }
                </div>
              </form>
            </section>
          `
          : ''
      }
    </div>
  `;
}

function renderRecipesView(state) {
  const recipe = state.recipes.find((r) => r.recipeId === state.selectedRecipeId) || state.recipes[0];
  if (!recipe) {
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('flask', 'w-5 h-5')}</div>
        <h3 class="lab-title-md">暂无个人试剂配方</h3>
        <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-recipe-modal">
          ${iconHtml('plus', 'w-4 h-4')} 新增配方
        </button>
      </div>
    `;
  }

  const targetVol = Math.max(0.1, Number(state.recipeTargetVolumeMl || recipe.baseVolumeMl));
  const scaled = scaleRecipe(recipe, targetVol);
  const presetVolumes = [10, 50, 100, 250, 500, 1000];

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar">
        <div class="lab-pill-group">
          ${state.recipes
            .map(
              (r) => `
                <button
                  type="button"
                  class="lab-pill ${r.recipeId === recipe.recipeId ? 'is-active' : ''}"
                  data-action="select-recipe"
                  data-recipe-id="${escapeHtml(r.recipeId)}"
                >
                  ${escapeHtml(r.name)}
                </button>
              `
            )
            .join('')}
        </div>
        <div class="lab-btn-row-tight lab-wrap">
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--glove" data-action="open-new-recipe-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新增配方
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--ghost lab-btn--sm"
            data-action="open-edit-recipe-modal"
            data-recipe-id="${escapeHtml(recipe.recipeId)}"
          >
            编辑配方
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="recipes"
            data-entity-id="${escapeHtml(recipe.recipeId)}"
            data-label="配方「${escapeHtml(recipe.name)}」"
          >
            删除配方
          </button>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <div class="lab-eyebrow">${escapeHtml(recipe.category)} · 基准配制 ${recipe.baseVolumeMl} mL</div>
            <h2 class="lab-title-lg">${escapeHtml(recipe.name)}</h2>
            <p class="lab-help-text">pH: ${escapeHtml(recipe.ph || '-')} · 保存条件：${escapeHtml(recipe.storage || '-')}</p>
          </div>

          <div class="lab-volume-picker">
            <label class="lab-field">
              <span class="lab-label-sm">本次配制目标体积 (mL)</span>
              <div class="lab-row-inline">
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  class="lab-input lab-mono"
                  style="width: 120px;"
                  value="${targetVol}"
                  data-action="change-recipe-volume"
                />
                <span class="lab-text-sm">mL <span class="lab-text-muted">(×${scaled.factor})</span></span>
              </div>
            </label>
          </div>
        </div>

        <div class="lab-pill-group" style="margin-bottom: 16px;">
          <span class="lab-text-xs lab-text-muted">常用体积快捷切换：</span>
          ${presetVolumes
            .map(
              (v) => `
                <button
                  type="button"
                  class="lab-pill lab-mono ${targetVol === v ? 'is-active' : ''}"
                  data-action="preset-recipe-volume"
                  data-volume="${v}"
                >${v} mL</button>
              `
            )
            .join('')}
        </div>

        ${
          scaled.benchTip
            ? `
              <div class="lab-tip-callout" style="margin-bottom: 16px;">
                <div class="lab-tip-icon">${iconHtml('alert', 'w-5 h-5')}</div>
                <div>
                  <div class="lab-tip-title">实验台避坑提示 (Bench Tip)</div>
                  <div class="lab-tip-body">${escapeHtml(scaled.benchTip)}</div>
                </div>
              </div>
            `
            : ''
        }

        <div class="lab-table-wrap">
          <table class="lab-table">
            <thead>
              <tr>
                <th>组分名称</th>
                <th class="lab-num">基准 (${recipe.baseVolumeMl} mL)</th>
                <th class="lab-num">当前用量 (${targetVol} mL)</th>
                <th>浓度 / 溶解说明</th>
              </tr>
            </thead>
            <tbody>
              ${scaled.components
                .map(
                  (c) => `
                    <tr>
                      <td class="lab-text-strong">${escapeHtml(c.name)}</td>
                      <td class="lab-num lab-mono lab-text-muted">${c.amount} ${escapeHtml(c.unit)}</td>
                      <td class="lab-num lab-mono lab-text-sage">
                        <strong>${c.scaledAmount} ${escapeHtml(c.displayUnit)}</strong>
                        ${c.helperNote ? `<span class="lab-text-xs lab-text-muted">(${escapeHtml(c.helperNote)})</span>` : ''}
                      </td>
                      <td class="lab-text-xs lab-text-muted">${escapeHtml(c.concentrationNote || '-')}</td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderSopAndAuditView(state) {
  return `
    <div class="lab-stack-lg">
      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h2 class="lab-title-md">SOP 相对时间模板库 (${state.templates.length})</h2>
          </div>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-template-modal">
            ${iconHtml('plus', 'w-3 h-3')} 新建 SOP 模板
          </button>
        </div>

        ${
          state.templates.length > 0
            ? `<div class="lab-grid-3">
                ${state.templates
                  .map(
                    (tpl) => `
                      <article class="lab-tpl-card">
                        <div class="lab-row-between">
                          <span class="lab-badge lab-badge--neutral">${escapeHtml(tpl.category)}</span>
                          <span class="lab-text-xs lab-text-muted">${tpl.steps.length} 个步骤</span>
                        </div>
                        <h3 class="lab-title-sm" style="margin-top: 8px;">${escapeHtml(tpl.name)}</h3>
                        <p class="lab-help-text" style="margin: 8px 0;">${escapeHtml(tpl.description)}</p>
                        <div class="lab-stack-xs" style="margin-bottom: 16px;">
                          ${tpl.steps
                            .map(
                              (s) => `
                                <div class="lab-text-xs">
                                  <span class="lab-mono lab-text-sage">${escapeHtml(s.offsetLabel)}</span> · ${escapeHtml(s.title)} (${s.durationMinutes}m)
                                </div>
                              `
                            )
                            .join('')}
                        </div>
                        <div class="lab-stack-xs" style="margin-top: auto;">
                          <button
                            type="button"
                            class="lab-btn lab-btn--primary lab-btn--glove"
                            style="width: 100%;"
                            data-action="open-apply-sop-modal"
                            data-template-id="${escapeHtml(tpl.templateId)}"
                          >
                            一键套用生成排期
                          </button>
                          <div class="lab-btn-row-tight">
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              style="flex: 1;"
                              data-action="open-edit-template-modal"
                              data-template-id="${escapeHtml(tpl.templateId)}"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              style="flex: 1;"
                              data-action="confirm-delete"
                              data-entity-type="templates"
                              data-entity-id="${escapeHtml(tpl.templateId)}"
                              data-label="SOP 模板「${escapeHtml(tpl.name)}」"
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      </article>
                    `
                  )
                  .join('')}
              </div>`
            : `<div class="lab-empty-inline">暂无 SOP 模板</div>`
        }
      </section>

      ${
        state.audit_logs.length === 0
          ? `<details class="lab-card">
              <summary class="lab-text-sm lab-text-muted" style="cursor: pointer; font-weight: 600;">AI 修改记录与撤销回滚 (0)</summary>
              <div class="lab-empty-inline" style="margin-top: 8px;">暂无 AI 修改记录</div>
            </details>`
          : `<section class="lab-card">
              <div class="lab-card-subhead lab-wrap">
                <div>
                  <h2 class="lab-title-md">AI 修改记录与撤销回滚</h2>
                </div>
              </div>

              <div class="lab-stack-sm">
                ${state.audit_logs
                  .map((log) => {
                    const isExpanded = state.expandedAuditIds.includes(log.logId);
                    if (log.rolledBack) {
                      return `
                        <article class="lab-audit-card is-rolled-back">
                          <button
                            type="button"
                            class="lab-row-clickable lab-row-between lab-wrap"
                            style="border: none; padding: 0; background: transparent;"
                            data-action="toggle-audit-snapshot"
                            data-log-id="${escapeHtml(log.logId)}"
                          >
                            <div>
                              <div class="lab-row-inline lab-wrap">
                                <span class="lab-mono lab-badge lab-badge--neutral">${escapeHtml(log.toolName)}</span>
                                <span class="lab-mono lab-text-sm">${escapeHtml(log.targetPath)}</span>
                                <span class="lab-text-xs lab-text-muted">${escapeHtml(formatIsoShort(log.timestamp))} · ${escapeHtml(log.actor)}</span>
                                <span class="lab-badge lab-badge--neutral">已回滚 (${escapeHtml(formatIsoShort(log.rolledBackAt))})</span>
                              </div>
                              <div class="lab-text-strong" style="margin-top: 8px;">${escapeHtml(log.summary)}</div>
                              ${log.afterSummary ? `<div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">变更摘要：${escapeHtml(log.afterSummary)}</div>` : ''}
                            </div>
                            <span class="lab-text-xs lab-text-muted">${isExpanded ? '收起快照 ▴' : '查看旧快照 ▾'}</span>
                          </button>
                          ${
                            isExpanded
                              ? `<pre class="lab-code-pre">${escapeHtml(JSON.stringify(log.beforeSnapshot, null, 2))}</pre>`
                              : ''
                          }
                        </article>
                      `;
                    }
                    return `
                      <article class="lab-audit-card">
                        <div class="lab-row-between lab-wrap">
                          <div>
                            <div class="lab-row-inline lab-wrap">
                              <span class="lab-mono lab-badge lab-badge--neutral">${escapeHtml(log.toolName)}</span>
                              <span class="lab-mono lab-text-sm">${escapeHtml(log.targetPath)}</span>
                              <span class="lab-text-xs lab-text-muted">${escapeHtml(formatIsoShort(log.timestamp))} · ${escapeHtml(log.actor)}</span>
                            </div>
                            <div class="lab-text-strong" style="margin-top: 8px;">${escapeHtml(log.summary)}</div>
                            ${log.afterSummary ? `<div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">变更摘要：${escapeHtml(log.afterSummary)}</div>` : ''}
                          </div>

                          <div class="lab-btn-row">
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              data-action="toggle-audit-snapshot"
                              data-log-id="${escapeHtml(log.logId)}"
                            >
                              ${isExpanded ? '收起旧快照' : '查看旧快照'}
                            </button>
                            <button
                              type="button"
                              class="lab-btn lab-btn--danger-soft lab-btn--glove"
                              data-action="rollback-audit-log"
                              data-log-id="${escapeHtml(log.logId)}"
                            >
                              ${iconHtml('undo', 'w-4 h-4')} 撤销本次修改
                            </button>
                          </div>
                        </div>

                        ${
                          isExpanded
                            ? `<pre class="lab-code-pre">${escapeHtml(JSON.stringify(log.beforeSnapshot, null, 2))}</pre>`
                            : ''
                        }
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </section>`
      }
    </div>
  `;
}

export function renderBiobankTab(state) {
  const isMobile = Boolean(state.isMobileViewport);
  const rawSubTab = state.biobankSubTab || (isMobile ? 'hub' : 'cryobox');
  if (isMobile && !['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit'].includes(rawSubTab)) {
    return `<div class="lab-page-pad">${renderModuleHub({
      actionName: 'set-biobank-subtab',
      items: [
        {
          id: 'cryobox',
          icon: 'biobank',
          label: '空间冻存库'
        },
        {
          id: 'reagents',
          icon: 'vial',
          label: '抗体与试剂库'
        },
        {
          id: 'dilution',
          icon: 'crosshair',
          label: '稀释计算器'
        },
        {
          id: 'recipes',
          icon: 'flask',
          label: 'Buffer / 试剂换算器'
        },
        {
          id: 'sop_audit',
          icon: 'fileText',
          label: 'SOP 模板与变更记录'
        }
      ]
    })}</div>`;
  }

  const activeSubTab = ['cryobox', 'reagents', 'dilution', 'recipes', 'sop_audit'].includes(rawSubTab)
    ? rawSubTab
    : 'cryobox';
  const subTitles = {
    cryobox: `空间冻存库 (${state.biobank.length})`,
    reagents: `抗体与试剂库 (${(state.reagents || []).length})`,
    dilution: `稀释计算器 (${(state.dilutions || []).length})`,
    recipes: `Buffer / 试剂换算器 (${state.recipes.length})`,
    sop_audit: `SOP 模板与变更记录 (${state.templates.length})`
  };

  const biobankViewMode = state.biobankViewMode === 'grid' ? 'grid' : 'spatial';
  const cryoboxContent =
    biobankViewMode === 'spatial'
      ? renderSpatialBiobank(state)
      : renderCryoBoxView(state);

  const navHeaderHtml = isMobile
    ? renderSubpageBar({
        backLabel: '返回样本库',
        title: subTitles[activeSubTab],
        actionName: 'set-biobank-subtab'
      })
    : `
      <div class="lab-subtabs">
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'cryobox' ? 'is-active' : ''}"
          data-action="set-biobank-subtab"
          data-subtab="cryobox"
        >
          空间冻存库 (${state.biobank.length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'reagents' ? 'is-active' : ''}"
          data-action="set-biobank-subtab"
          data-subtab="reagents"
        >
          抗体与试剂库 (${(state.reagents || []).length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'dilution' ? 'is-active' : ''}"
          data-action="set-biobank-subtab"
          data-subtab="dilution"
        >
          稀释计算器 (${(state.dilutions || []).length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'recipes' ? 'is-active' : ''}"
          data-action="set-biobank-subtab"
          data-subtab="recipes"
        >
          Buffer / 试剂换算器 (${state.recipes.length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'sop_audit' ? 'is-active' : ''}"
          data-action="set-biobank-subtab"
          data-subtab="sop_audit"
        >
          SOP 模板与变更记录 (${state.templates.length})
        </button>
      </div>
    `;

  return `
    <div class="lab-tab-frame">
      ${navHeaderHtml}

      <div class="lab-page-pad">
        ${
          activeSubTab === 'cryobox'
            ? cryoboxContent
            : activeSubTab === 'reagents'
              ? renderReagentInventory(state)
              : activeSubTab === 'dilution'
                ? renderDilutionCalculator(state)
                : activeSubTab === 'recipes'
                  ? renderRecipesView(state)
                  : renderSopAndAuditView(state)
        }
      </div>
    </div>
  `;
}

export function renderBiobankModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  const cryoPhotoModal = renderCryoPhotoModal(state);
  if (cryoPhotoModal) return cryoPhotoModal;

  const reagentModal = renderReagentModal(state);
  if (reagentModal) return reagentModal;

  if (modal.type === 'new-box') {
    const rows = Number(modal.rows ?? 9);
    const cols = Number(modal.cols ?? 9);
    const dim = validateGridDimensions(rows, cols);
    return renderModalShell({
      title: '新建冻存样本盒',
      subtitle: '支持 -80℃ / -20℃ / 4℃ / 液氮罐空间归类及自定义行列（1–16 行 × 1–24 列）',
      bodyHtml: `
        <form id="new-box-form" data-form="new-box" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">冻存盒名称 *</span>
              <input type="text" name="name" class="lab-input" placeholder="如：C57 队列样本盒 #02" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">保存温区</span>
              <select name="storageZone" class="lab-input">
                ${STORAGE_ZONES.map(
                  (z) => `<option value="${escapeHtml(z)}">${escapeHtml(z === 'LN2' ? '液氮罐 (LN2)' : z)}</option>`
                ).join('')}
              </select>
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">冰箱 / 罐体名称（可选）</span>
              <input type="text" name="freezerName" class="lab-input" placeholder="如：2号 -80℃ 冰箱" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">层 / 冻存架（可选）</span>
              <input type="text" name="shelfRack" class="lab-input" placeholder="如：B层 4架" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">完整架位描述（可选，留空自动由上方组合）</span>
            <input type="text" name="freezerLocation" class="lab-input" placeholder="如：2号 -80℃ · B层 4架" />
          </label>

          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">常用规格预设</div>
            <div class="lab-pill-group">
              ${CRYOBOX_PRESETS.map(
                (p) => `
                  <button
                    type="button"
                    class="lab-pill ${rows === p.rows && cols === p.cols ? 'is-active' : ''}"
                    data-action="box-preset-dims"
                    data-rows="${p.rows}"
                    data-cols="${p.cols}"
                  >${escapeHtml(p.label)}</button>
                `
              ).join('')}
            </div>

            <div class="lab-grid-2" style="margin-top: 16px;">
              <label class="lab-field">
                <span class="lab-label-sm">自定义行数 (1–16，A–P)</span>
                <input type="number" name="rows" class="lab-input lab-mono" min="1" max="16" value="${rows}" data-action="box-custom-dim-input" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">自定义列数 (1–24)</span>
                <input type="number" name="cols" class="lab-input lab-mono" min="1" max="24" value="${cols}" data-action="box-custom-dim-input" required />
              </label>
            </div>
            <div class="lab-text-xs ${dim.ok ? 'lab-text-sage' : 'lab-text-danger'}" style="margin-top: 8px;" data-box-dim-preview="true">
              ${dim.ok ? `当前规格：${rows} 行 × ${cols} 列，共 ${rows * cols} 个冻存槽位` : escapeHtml(dim.errors.join('；'))}
            </div>
          </div>

          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" placeholder="可选：存放样本类型说明" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-box-form" class="lab-btn lab-btn--primary">创建冻存盒</button>
      `
    });
  }

  if (modal.type === 'edit-box') {
    const box = state.biobank.find((b) => b.boxId === modal.boxId);
    if (!box) return '';
    return renderModalShell({
      title: `编辑冻存盒 · ${box.name}`,
      bodyHtml: `
        <form id="edit-box-form" data-form="edit-box" data-box-id="${escapeHtml(box.boxId)}" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">冻存盒名称 *</span>
              <input type="text" name="name" class="lab-input" value="${escapeHtml(box.name)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">保存温区</span>
              <select name="storageZone" class="lab-input">
                ${STORAGE_ZONES.map(
                  (z) => `<option value="${escapeHtml(z)}" ${(box.storageZone || '-80℃') === z ? 'selected' : ''}>${escapeHtml(z === 'LN2' ? '液氮罐 (LN2)' : z)}</option>`
                ).join('')}
              </select>
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">冰箱 / 罐体名称</span>
              <input type="text" name="freezerName" class="lab-input" value="${escapeHtml(box.freezerName || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">层 / 冻存架</span>
              <input type="text" name="shelfRack" class="lab-input" value="${escapeHtml(box.shelfRack || '')}" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">冰箱架位坐标</span>
            <input type="text" name="freezerLocation" class="lab-input" value="${escapeHtml(box.freezerLocation)}" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" value="${escapeHtml(box.notes || '')}" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-box-form" class="lab-btn lab-btn--primary">保存修改</button>
      `
    });
  }

  if (modal.type === 'apply-sop') {
    const tpl = state.templates.find((t) => t.templateId === modal.templateId);
    if (!tpl) return '';
    const today = toLocalDateString(new Date());
    return renderModalShell({
      title: `套用 SOP 模板 · ${tpl.name}`,
      subtitle: '自动按相对时间（Day 0 / +24h / +72h）展开为具体日期排期',
      bodyHtml: `
        <form id="apply-sop-form" data-form="apply-sop" data-template-id="${escapeHtml(tpl.templateId)}" class="lab-stack-md">
          <label class="lab-field">
            <span class="lab-label-sm">排期标题 *</span>
            <input type="text" name="title" class="lab-input" value="${escapeHtml(tpl.name)} (${today})" required />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">Day 0 起始日期 *</span>
              <input type="date" name="startDate" class="lab-input" value="${today}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">关联动物批次（可选）</span>
              <select name="linkedCohortId" class="lab-input">
                <option value="">不关联</option>
                ${state.cohorts
                  .map((c) => `<option value="${escapeHtml(c.cohortId)}">${escapeHtml(c.name)}</option>`)
                  .join('')}
              </select>
            </label>
          </div>
          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">将生成以下 ${tpl.steps.length} 个步骤：</div>
            ${tpl.steps
              .map(
                (s) =>
                  `<div class="lab-text-xs"><span class="lab-mono lab-text-sage">${escapeHtml(s.offsetLabel)}</span> · ${escapeHtml(s.title)} (${s.durationMinutes} min)</div>`
              )
              .join('')}
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="apply-sop-form" class="lab-btn lab-btn--primary">生成实验排期</button>
      `
    });
  }

  if (modal.type === 'new-recipe' || modal.type === 'edit-recipe') {
    const isEdit = modal.type === 'edit-recipe';
    const existing = isEdit ? state.recipes.find((r) => r.recipeId === modal.recipeId) : null;
    if (isEdit && !existing) return '';
    const componentsText = existing
      ? (existing.components || [])
          .map((c) => `${c.name} | ${c.amount} | ${c.unit} | ${c.concentrationNote || ''}`)
          .join('\n')
      : '';
    return renderModalShell({
      title: isEdit ? `编辑配方 · ${existing.name}` : '新增 Buffer / 试剂配方',
      bodyHtml: `
        <form id="recipe-form" data-form="${isEdit ? 'edit-recipe' : 'new-recipe'}" ${isEdit ? `data-recipe-id="${escapeHtml(existing.recipeId)}"` : ''} class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">配方名称 *</span>
              <input type="text" name="name" class="lab-input" value="${escapeHtml(existing?.name || '')}" placeholder="如：4% PFA 组织固定液 / 10× PBS" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">分类</span>
              <input type="text" name="category" class="lab-input" value="${escapeHtml(existing?.category || '')}" placeholder="如：缓冲液 / 裂解液" />
            </label>
          </div>
          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">基准体积 (mL) *</span>
              <input type="number" name="baseVolumeMl" class="lab-input lab-mono" value="${escapeHtml(String(existing?.baseVolumeMl ?? 100))}" min="0.1" step="any" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">pH</span>
              <input type="text" name="ph" class="lab-input" value="${escapeHtml(existing?.ph || '')}" placeholder="如：7.4" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">保存条件</span>
              <input type="text" name="storage" class="lab-input" value="${escapeHtml(existing?.storage || '')}" placeholder="如：4℃ 避光 1个月" />
            </label>
          </div>
          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">核心组分（每行格式：<code>组分名 | 用量 | 单位 | 备注</code>）*</div>
            <textarea name="componentsText" rows="4" class="lab-input lab-mono" required placeholder="NaCl | 80 | g | 搅拌溶解&#10;ddH2O | 1000 | mL | 调 pH 后定容">${escapeHtml(componentsText)}</textarea>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">实操避坑提示 (benchTip)</span>
            <input type="text" name="benchTip" class="lab-input" value="${escapeHtml(existing?.benchTip || '')}" placeholder="可选：如称量注意、助溶温度、避光保存等" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="recipe-form" class="lab-btn lab-btn--primary">保存配方</button>
      `
    });
  }

  if (modal.type === 'new-template' || modal.type === 'edit-template') {
    const isEdit = modal.type === 'edit-template';
    const existing = isEdit ? state.templates.find((t) => t.templateId === modal.templateId) : null;
    if (isEdit && !existing) return '';
    const stepsText = existing
      ? (existing.steps || [])
          .map((s) => `${s.offsetLabel} | ${s.title} | ${s.durationMinutes}`)
          .join('\n')
      : '';
    return renderModalShell({
      title: isEdit ? `编辑 SOP 模板 · ${existing.name}` : '新建 SOP 相对时间模板',
      subtitle: '按 Day 0 / +2h / +24h / +72h 定义相对时间步骤，套用时自动计算实际日期',
      bodyHtml: `
        <form id="template-form" data-form="${isEdit ? 'edit-template' : 'new-template'}" ${isEdit ? `data-template-id="${escapeHtml(existing.templateId)}"` : ''} class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">模板名称 *</span>
              <input type="text" name="name" class="lab-input" value="${escapeHtml(existing?.name || '')}" placeholder="如：CRISPR sgRNA 细胞转染与收样" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">实验分类</span>
              <input type="text" name="category" class="lab-input" value="${escapeHtml(existing?.category || '')}" placeholder="如：细胞实验 / 动物给药 / 分子克隆" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">简要说明</span>
            <input type="text" name="description" class="lab-input" value="${escapeHtml(existing?.description || '')}" placeholder="可选：关键节点说明" />
          </label>
          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">时间节点步骤（每行：<code>相对时间 | 步骤名称 | 分钟数</code>，如 Day 0 / +2h / +24h）*</div>
            <textarea name="stepsText" rows="5" class="lab-input lab-mono" required placeholder="Day 0 | 细胞铺板 | 30&#10;+24h | Lipo 转染 sgRNA | 45&#10;+72h | 提取基因组 DNA | 60">${escapeHtml(stepsText)}</textarea>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="template-form" class="lab-btn lab-btn--primary">保存模板</button>
      `
    });
  }

  return '';
}
