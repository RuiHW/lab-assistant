import {
  PLATE_PRESETS,
  calculateMasterMix,
  calculatePerGeneMasterMix,
  validateGridDimensions
} from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';
import { renderLabGrid } from '../components/LabGrid.js';
import { renderModalShell } from '../components/Modal.js';
import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROTEIN_MARKER_PROFILES,
  WB_GEL_PRESETS
} from '../../../gelnote-core/src/index.js';
import { getAllDnaMarkerProfiles, renderGelAnnotatorSection } from '../components/GelAnnotator.js';
import { renderWbWorkbench } from '../components/WbWorkbench.js';
import { renderCrisprQcView } from '../components/CrisprQcWorkbench.js';
import { renderQpcrWorkbench } from '../components/QpcrWorkbench.js';

function bpToPercentY(bp, minBp = 80, maxBp = 2200) {
  const clamped = Math.max(minBp, Math.min(maxBp, bp));
  const logMax = Math.log10(maxBp);
  const logMin = Math.log10(minBp);
  const logVal = Math.log10(clamped);
  const ratio = (logMax - logVal) / (logMax - logMin);
  return Math.round((10 + ratio * 78) * 10) / 10; // 10%..88% from top
}

function renderPlateView(state, allPlates) {
  const generalPlates = allPlates.filter((p) => p.assaySubtype !== 'qPCR');
  const filterMode = state.plateListFilter === 'all' ? 'all' : 'general';
  const plates = filterMode === 'all' ? allPlates : generalPlates;
  const plate = plates.find((p) => p.assayId === state.selectedPlateId) || plates[0];
  const filterBarHtml = `
    <div class="lab-row-between lab-wrap">
      <div class="lab-pill-group lab-pill-group--segmented" role="tablist" aria-label="孔板列表筛选">
        <button type="button" class="lab-pill ${filterMode === 'general' ? 'is-active' : ''}" data-action="set-plate-list-filter" data-filter="general">
          通用孔板 (${generalPlates.length})
        </button>
        <button type="button" class="lab-pill ${filterMode === 'all' ? 'is-active' : ''}" data-action="set-plate-list-filter" data-filter="all">
          全部孔板 (${allPlates.length})
        </button>
      </div>
    </div>
  `;
  if (!plate) {
    return `
      <div class="lab-stack-md">
        ${filterBarHtml}
        <div class="lab-card">
          <div class="lab-row-between lab-wrap">
            <div>
              <h3 class="lab-title-md">${filterMode === 'general' && allPlates.length > 0 ? '暂无通用孔板' : '暂无孔板实验'}</h3>
              <p class="lab-help-text">用于普通 PCR、ELISA、BCA、细胞铺板等加样打卡；qPCR 实验已独立至左侧「qPCR 定量分析」标签页。</p>
            </div>
            <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-plate-modal" data-default-subtype="PCR">
              ${iconHtml('plus', 'w-4 h-4')} 新建通用孔板
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const groupsById = Object.fromEntries((plate.groups || []).map((g) => [g.groupId, g]));
  const mix = calculateMasterMix(plate, state.plateOverageOverride);
  const selectedCoord = state.selectedWellCoord || 'A1';
  const selectedWell = plate.wells[selectedCoord] || null;

  // All animals & cryobox samples for linking dropdowns
  const allAnimals = [];
  for (const c of state.cohorts) {
    for (const a of c.animals || []) {
      allAnimals.push({ cohortId: c.cohortId, ...a });
    }
  }
  const allCryoSamples = [];
  for (const box of state.biobank) {
    for (const slot of Object.values(box.slots || {})) {
      if (slot.status !== 'used') {
        allCryoSamples.push({ boxId: box.boxId, boxName: box.name, ...slot });
      }
    }
  }

  return `
    <div class="lab-stack-lg">
      ${filterBarHtml}
      <section class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          <select class="lab-select" data-action="select-plate" aria-label="选择孔板">
            ${plates
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.assayId)}" ${p.assayId === plate.assayId ? 'selected' : ''}>${escapeHtml(p.name)} (${escapeHtml(p.assaySubtype)} · ${escapeHtml(p.specLabel)})</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--sage">${escapeHtml(plate.assaySubtype)} · ${plate.rows}×${plate.cols}</span>
          <span class="lab-badge lab-badge--neutral lab-mono">已加样 ${mix.checkedCount} / ${mix.occupiedCount} 孔</span>
        </div>

        <div class="lab-btn-row lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--ghost lab-btn--sm"
            data-action="convert-plate-subtype"
            data-assay-id="${escapeHtml(plate.assayId)}"
            data-subtype="qPCR"
          >
            ${plate.assaySubtype === 'qPCR' ? '在 qPCR 工作台打开 →' : '转至 qPCR 工作台 →'}
          </button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--glove" data-action="open-new-plate-modal" data-default-subtype="PCR">
            ${iconHtml('plus', 'w-4 h-4')} 新建孔板
          </button>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--glove" data-action="enter-bench-mode">
            全屏台面加样打卡
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="assays"
            data-entity-id="${escapeHtml(plate.assayId)}"
            data-label="孔板「${escapeHtml(plate.name)}」"
          >
            删除孔板
          </button>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h2 class="lab-title-md">${escapeHtml(plate.name)}</h2>
            <p class="lab-help-text">${escapeHtml(plate.notes || '点击孔位查看或编辑详情；选择下方分组进入快速上色模式。')}</p>
          </div>
          <div class="lab-pill-group">
            <button
              type="button"
              class="lab-pill ${state.platePaintGroupId === null ? 'is-active' : ''}"
              data-action="set-plate-paint-group"
              data-group-id=""
            >
              点选查看 / 编辑
            </button>
            ${(plate.groups || [])
              .map(
                (g) => `
                  <button
                    type="button"
                    class="lab-pill ${state.platePaintGroupId === g.groupId ? 'is-active' : ''}"
                    data-action="set-plate-paint-group"
                    data-group-id="${escapeHtml(g.groupId)}"
                  >
                    <span class="lab-dot" style="background: ${escapeHtml(g.color)};"></span>
                    涂色：${escapeHtml(g.name)}
                  </button>
                `
              )
              .join('')}
            <button
              type="button"
              class="lab-btn lab-btn--ghost lab-btn--sm"
              data-action="open-edit-plate-groups-modal"
              data-assay-id="${escapeHtml(plate.assayId)}"
            >
              管理分组
            </button>
          </div>
        </div>

        ${renderLabGrid({
          gridId: 'plate-grid',
          rows: plate.rows,
          cols: plate.cols,
          mode: 'plate',
          itemsByCoord: plate.wells || {},
          groupsById,
          selectedCoords: [selectedCoord]
        })}
      </section>

      <div class="lab-grid-2">
        <section class="lab-card">
          <div class="lab-row-between" style="margin-bottom: 12px;">
            <div>
              <div class="lab-eyebrow">当前选中孔位</div>
              <h3 class="lab-title-md lab-mono">${escapeHtml(selectedCoord)} ${selectedWell?.label ? `· ${escapeHtml(selectedWell.label)}` : '(空孔)'}</h3>
            </div>
            <button
              type="button"
              class="lab-btn ${selectedWell?.checked ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--glove"
              data-action="toggle-well-checked"
              data-assay-id="${escapeHtml(plate.assayId)}"
              data-coord="${escapeHtml(selectedCoord)}"
            >
              ${iconHtml('check', 'w-4 h-4')} ${selectedWell?.checked ? '已加样打卡' : '标记已加样'}
            </button>
          </div>

          <form class="lab-stack-sm" data-form="edit-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(selectedCoord)}">
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">孔位名称 / 样本标签</span>
                <input type="text" name="label" class="lab-input" value="${escapeHtml(selectedWell?.label || '')}" placeholder="如：Ctrl-M01#1" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">条件分组</span>
                <select name="groupId" class="lab-input">
                  <option value="">未分组</option>
                  ${(plate.groups || [])
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g.groupId)}" ${selectedWell?.groupId === g.groupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
                    )
                    .join('')}
                </select>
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
                        `<option value="${escapeHtml(a.animalId)}" ${selectedWell?.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} (${escapeHtml(a.group)} · ${escapeHtml(a.genotype)})</option>`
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
                        `<option value="${escapeHtml(s.sampleId)}" ${selectedWell?.sampleId === s.sampleId ? 'selected' : ''}>${escapeHtml(s.coord)} · ${escapeHtml(s.label)}</option>`
                    )
                    .join('')}
                </select>
              </label>
            </div>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">浓度 / 稀释梯度</span>
                <input type="text" name="concentration" class="lab-input" value="${escapeHtml(selectedWell?.concentration || '')}" placeholder="如：50 ng/µL" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">备注</span>
                <input type="text" name="notes" class="lab-input" value="${escapeHtml(selectedWell?.notes || '')}" placeholder="可选" />
              </label>
            </div>
            <div class="lab-btn-row" style="margin-top: 6px;">
              <button type="submit" class="lab-btn lab-btn--primary">保存孔位设置</button>
              ${
                selectedWell
                  ? `<button type="button" class="lab-btn lab-btn--ghost" data-action="clear-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(selectedCoord)}">清空此孔</button>`
                  : ''
              }
            </div>
          </form>
        </section>

        <section class="lab-card">
          <div class="lab-card-subhead lab-wrap">
            <div>
              <div class="lab-eyebrow">自动配液核算</div>
              <h3 class="lab-title-md">整板 Master Mix 配液单</h3>
            </div>
            <div class="lab-row-inline lab-wrap">
              <label class="lab-row-inline">
                <span class="lab-text-xs lab-text-muted">余量 %</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  class="lab-input lab-input--xs lab-mono"
                  value="${mix.overagePercent}"
                  data-action="change-plate-overage"
                  data-assay-id="${escapeHtml(plate.assayId)}"
                />
              </label>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="open-edit-plate-mix-modal"
                data-assay-id="${escapeHtml(plate.assayId)}"
              >
                编辑配方
              </button>
            </div>
          </div>

          <div class="lab-inset-box lab-inset-box--sage" style="margin-bottom: 12px;">
            <div class="lab-row-between lab-wrap">
              <span class="lab-text-sm">已设置孔数：<strong class="lab-mono">${mix.occupiedCount} 孔</strong></span>
              <span class="lab-text-sm">按 +${mix.overagePercent}% 余量折算：<strong class="lab-mono">${mix.effectiveReactions} 反应</strong></span>
            </div>
            <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">
              单孔体系 ${mix.reactionVolumeUl} µL（Master Mix 预混 ${mix.sumPerReactionUl} µL/孔） · 本管共需配制 <strong class="lab-mono">${mix.totalMixUl} µL</strong>
            </div>
          </div>

          <div class="lab-table-wrap">
            <table class="lab-table">
              <thead>
                <tr>
                  <th>组分名称</th>
                  <th class="lab-num">单孔 (µL)</th>
                  <th class="lab-num">总配液 (µL)</th>
                  <th>浓度说明</th>
                </tr>
              </thead>
              <tbody>
                ${mix.reagents
                  .map(
                    (r) => `
                      <tr>
                        <td class="lab-text-strong">${escapeHtml(r.name)}</td>
                        <td class="lab-num lab-mono">${r.perReactionUl}</td>
                        <td class="lab-num lab-mono lab-text-sage"><strong>${r.totalUl}</strong></td>
                        <td class="lab-text-xs lab-text-muted">${escapeHtml(r.finalConc || r.stockConc || '-')}</td>
                      </tr>
                    `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderQpcrTabView(state, allPlates) {
  const qpcrPlates = allPlates.filter((p) => p.assaySubtype === 'qPCR');
  const plate = qpcrPlates.find((p) => p.assayId === state.selectedQpcrPlateId) || qpcrPlates[0];
  const step = ['design', 'bench', 'analyze'].includes(state.qpcrStep) ? state.qpcrStep : 'design';

  if (!plate) {
    const generalPlates = allPlates.filter((p) => p.assaySubtype !== 'qPCR');
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('barChart', 'w-5 h-5')}</div>
        <h3 class="lab-title-md">一站式 qPCR 定量工作台</h3>
        <p class="lab-help-text" style="max-width: 520px; margin: 6px auto 16px;">
          按「① 一键自动布板 & 分基因 Master Mix 配液 → ② 逐孔防串孔加样打卡 → ③ 导入 Ct 值、MIQE 2.0 质控、ΔΔCt / Pfaffl 统计与 Prism CSV / SVG 出图」闭环完成实验。
        </p>
        <div class="lab-btn-row lab-wrap" style="justify-content: center;">
          <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-plate-modal" data-default-subtype="qPCR">
            ${iconHtml('plus', 'w-4 h-4')} 新建 qPCR 实验板
          </button>
          ${
            generalPlates.length > 0
              ? `<button
                  type="button"
                  class="lab-btn lab-btn--secondary"
                  data-action="convert-plate-subtype"
                  data-assay-id="${escapeHtml(generalPlates[0].assayId)}"
                  data-subtype="qPCR"
                >
                  将「${escapeHtml(generalPlates[0].name)}」转入 qPCR
                </button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  const groupsById = Object.fromEntries((plate.groups || []).map((g) => [g.groupId, g]));
  const mix = calculateMasterMix(plate, state.plateOverageOverride);
  const geneMix = calculatePerGeneMasterMix(plate, state.plateOverageOverride);
  const selectedCoord = state.selectedWellCoord || 'A1';
  const selectedWell = plate.wells[selectedCoord] || null;
  const ctFilledCount = Object.values(plate.wells || {}).filter((w) => w.ct != null || w.undetermined).length;
  const activeBenchGroup = state.benchGroupFilter || 'all';

  const allAnimals = [];
  for (const c of state.cohorts) {
    for (const a of c.animals || []) {
      allAnimals.push({ cohortId: c.cohortId, ...a });
    }
  }
  const allCryoSamples = [];
  for (const box of state.biobank) {
    for (const slot of Object.values(box.slots || {})) {
      if (slot.status !== 'used') {
        allCryoSamples.push({ boxId: box.boxId, boxName: box.name, ...slot });
      }
    }
  }

  let bodyHtml = '';
  if (step === 'design') {
    bodyHtml = `
      <div class="lab-stack-lg">
        <section class="lab-card">
          <div class="lab-card-subhead lab-wrap">
            <div>
              <h2 class="lab-title-md">${escapeHtml(plate.name)}</h2>
              <p class="lab-help-text">推荐使用「一键自动排板向导」按基因与复孔自动布板，也可点选下方基因涂色或点孔微调。</p>
            </div>
            <div class="lab-pill-group lab-wrap">
              <button
                type="button"
                class="lab-pill ${state.platePaintGroupId === null ? 'is-active' : ''}"
                data-action="set-plate-paint-group"
                data-group-id=""
              >
                点选查看 / 编辑
              </button>
              ${(plate.groups || [])
                .map(
                  (g) => `
                    <button
                      type="button"
                      class="lab-pill ${state.platePaintGroupId === g.groupId ? 'is-active' : ''}"
                      data-action="set-plate-paint-group"
                      data-group-id="${escapeHtml(g.groupId)}"
                    >
                      <span class="lab-dot" style="background: ${escapeHtml(g.color)};"></span>
                      涂色：${escapeHtml(g.name)}
                    </button>
                  `
                )
                .join('')}
              <button
                type="button"
                class="lab-btn lab-btn--ghost lab-btn--sm"
                data-action="open-edit-plate-groups-modal"
                data-assay-id="${escapeHtml(plate.assayId)}"
              >
                管理分组
              </button>
            </div>
          </div>

          ${renderLabGrid({
            gridId: 'plate-grid',
            rows: plate.rows,
            cols: plate.cols,
            mode: 'plate',
            itemsByCoord: plate.wells || {},
            groupsById,
            selectedCoords: [selectedCoord]
          })}
        </section>

        <section class="lab-card">
          <div class="lab-row-between lab-wrap" style="margin-bottom: 12px;">
            <div>
              <div class="lab-eyebrow">当前选中孔位（qPCR 属性）</div>
              <h3 class="lab-title-md lab-mono">${escapeHtml(selectedCoord)} ${selectedWell?.sampleName || selectedWell?.label ? `· ${escapeHtml(selectedWell.sampleName || selectedWell.label)}` : '(空孔)'}</h3>
            </div>
            <button
              type="button"
              class="lab-btn ${selectedWell?.checked ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--sm"
              data-action="toggle-well-checked"
              data-assay-id="${escapeHtml(plate.assayId)}"
              data-coord="${escapeHtml(selectedCoord)}"
            >
              ${iconHtml('check', 'w-4 h-4')} ${selectedWell?.checked ? '已加样打卡' : '标记已加样'}
            </button>
          </div>
          <form class="lab-stack-sm" data-form="edit-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(selectedCoord)}">
            <div class="lab-grid-3">
              <label class="lab-field">
                <span class="lab-label-sm">样本名 (Sample)</span>
                <input type="text" name="sampleName" class="lab-input" value="${escapeHtml(selectedWell?.sampleName || '')}" placeholder="如：Ctrl-1 / NTC" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">生物分组 (Group)</span>
                <input type="text" name="sampleGroup" class="lab-input" value="${escapeHtml(selectedWell?.sampleGroup || '')}" placeholder="如：Control / Treat" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">基因名 (Target / Ref)</span>
                <input type="text" name="gene" class="lab-input lab-mono" value="${escapeHtml(selectedWell?.gene || '')}" placeholder="如：Gapdh / Il6" />
              </label>
            </div>
            <div class="lab-grid-3">
              <label class="lab-field">
                <span class="lab-label-sm">显示标签 (可选)</span>
                <input type="text" name="label" class="lab-input" value="${escapeHtml(selectedWell?.label || '')}" placeholder="自动：样本 · 基因" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">条件分组</span>
                <select name="groupId" class="lab-input">
                  <option value="">未分组</option>
                  ${(plate.groups || [])
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g.groupId)}" ${selectedWell?.groupId === g.groupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
                    )
                    .join('')}
                </select>
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">Ct 值 (选填)</span>
                <input type="number" step="0.001" min="0" max="55" name="ct" class="lab-input lab-mono" value="${selectedWell?.ct != null ? escapeHtml(String(selectedWell.ct)) : ''}" placeholder="如：18.42" />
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
                        `<option value="${escapeHtml(a.animalId)}" ${selectedWell?.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} (${escapeHtml(a.group)} · ${escapeHtml(a.genotype)})</option>`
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
                        `<option value="${escapeHtml(s.sampleId)}" ${selectedWell?.sampleId === s.sampleId ? 'selected' : ''}>${escapeHtml(s.coord)} · ${escapeHtml(s.label)}</option>`
                    )
                    .join('')}
                </select>
              </label>
            </div>
            <div class="lab-btn-row" style="margin-top: 4px;">
              <button type="submit" class="lab-btn lab-btn--primary">保存孔位</button>
              ${
                selectedWell
                  ? `<button type="button" class="lab-btn lab-btn--ghost" data-action="clear-plate-well" data-assay-id="${escapeHtml(plate.assayId)}" data-coord="${escapeHtml(selectedCoord)}">清空此孔</button>`
                  : ''
              }
            </div>
          </form>
        </section>

        <section class="lab-card lab-stack-md">
          <div class="lab-card-subhead lab-wrap">
            <div>
              <div class="lab-eyebrow">分基因自动配液核算</div>
              <h3 class="lab-title-md">每基因 Master Mix 配液单（+${geneMix.overagePercent}% 余量）</h3>
              <p class="lab-help-text">按板内每个基因独立汇总孔数与预混体积，避免漏算引物或预混液不足。</p>
            </div>
            <div class="lab-row-inline lab-wrap">
              <label class="lab-row-inline">
                <span class="lab-text-xs lab-text-muted">余量 %</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  class="lab-input lab-input--xs lab-mono"
                  value="${geneMix.overagePercent}"
                  data-action="change-plate-overage"
                  data-assay-id="${escapeHtml(plate.assayId)}"
                />
              </label>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="open-edit-plate-mix-modal"
                data-assay-id="${escapeHtml(plate.assayId)}"
              >
                编辑单孔配方
              </button>
            </div>
          </div>

          ${
            geneMix.items.length > 0
              ? `<div class="lab-qpcr-mix-grid">
                  ${geneMix.items
                    .map(
                      (gm) => `
                        <article class="lab-qpcr-mix-card">
                          <div class="lab-row-between lab-wrap" style="margin-bottom: 8px;">
                            <div class="lab-row-inline">
                              <span class="lab-dot" style="background: ${escapeHtml(gm.color)};"></span>
                              <strong class="lab-mono">${escapeHtml(gm.gene)}</strong>
                            </div>
                            <span class="lab-badge lab-badge--sage lab-mono">${gm.wellCount} 孔 → ${gm.effectiveReactions} 反应</span>
                          </div>
                          <table class="lab-table">
                            <thead>
                              <tr>
                                <th>组分</th>
                                <th class="lab-num">单孔 µL</th>
                                <th class="lab-num">配液 µL</th>
                              </tr>
                            </thead>
                            <tbody>
                              ${gm.reagents
                                .map(
                                  (r) => `
                                    <tr>
                                      <td>${escapeHtml(r.name)}</td>
                                      <td class="lab-num lab-mono">${r.perReactionUl}</td>
                                      <td class="lab-num lab-mono lab-text-sage"><strong>${r.totalUl}</strong></td>
                                    </tr>
                                  `
                                )
                                .join('')}
                            </tbody>
                          </table>
                          <div class="lab-text-xs lab-text-muted lab-mono" style="margin-top: 6px;">
                            本管 Master Mix 合计：${gm.totalMixUl} µL（单孔反应体系 ${gm.reactionVolumeUl} µL）
                          </div>
                        </article>
                      `
                    )
                    .join('')}
                </div>`
              : `<div class="lab-empty-inline">暂未排布任何孔位。点击上方「一键自动排板向导」或点孔填写后即可自动生成每基因独立配液单。</div>`
          }
          <div class="lab-row-between lab-wrap">
            <span class="lab-text-xs lab-text-muted">配液完成后进入下一步逐孔打卡，防止漏加或串孔。</span>
            <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="set-qpcr-step" data-step="bench">
              下一步：加样打卡 →
            </button>
          </div>
        </section>
      </div>
    `;
  } else if (step === 'bench') {
    const pct = mix.occupiedCount > 0 ? Math.round((mix.checkedCount / mix.occupiedCount) * 100) : 0;
    bodyHtml = `
      <div class="lab-stack-md">
        <section class="lab-card lab-stack-md">
          <div class="lab-row-between lab-wrap">
            <div>
              <div class="lab-eyebrow">步骤 2 · 防串孔加样打卡</div>
              <h3 class="lab-title-md">已加样 <span class="lab-mono">${mix.checkedCount} / ${mix.occupiedCount}</span> 孔（${pct}%）</h3>
              <p class="lab-help-text">点击下方任意孔位即可实时打卡/取消；可按基因高亮逐排加样。</p>
            </div>
            <div class="lab-btn-row lab-wrap">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="enter-bench-mode">
                全屏台面模式
              </button>
              <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="set-qpcr-step" data-step="analyze">
                已完成加样 → 导入 Ct 分析
              </button>
            </div>
          </div>

          <div class="lab-pill-group lab-wrap">
            <button
              type="button"
              class="lab-pill ${activeBenchGroup === 'all' ? 'is-active' : ''}"
              data-action="set-bench-group-filter"
              data-group-id="all"
            >
              全部基因 (${mix.checkedCount}/${mix.occupiedCount})
            </button>
            ${geneMix.items
              .map(
                (gm) => `
                  <button
                    type="button"
                    class="lab-pill ${activeBenchGroup === gm.groupId ? 'is-active' : ''}"
                    data-action="set-bench-group-filter"
                    data-group-id="${escapeHtml(gm.groupId)}"
                  >
                    <span class="lab-dot" style="background: ${escapeHtml(gm.color)};"></span>
                    ${escapeHtml(gm.gene)} (${gm.checkedCount}/${gm.wellCount})
                  </button>
                `
              )
              .join('')}
          </div>

          ${renderLabGrid({
            gridId: 'bench-grid',
            rows: plate.rows,
            cols: plate.cols,
            mode: 'bench-check',
            itemsByCoord: plate.wells || {},
            groupsById,
            highlightedCoords: state.benchLastCheckedCoord ? [state.benchLastCheckedCoord] : [],
            benchGroupFilter: activeBenchGroup
          })}
        </section>
      </div>
    `;
  } else {
    bodyHtml = renderQpcrWorkbench(state, plate);
  }

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          <select class="lab-select" data-action="select-qpcr-plate" aria-label="选择 qPCR 实验板">
            ${qpcrPlates
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.assayId)}" ${p.assayId === plate.assayId ? 'selected' : ''}>${escapeHtml(p.name)} (${escapeHtml(p.specLabel)})</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--sage">${plate.rows}×${plate.cols}</span>
          <span class="lab-badge lab-badge--neutral lab-mono">已设 ${mix.occupiedCount} 孔 · Ct ${ctFilledCount} 孔</span>
        </div>

        <div class="lab-btn-row lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--primary lab-btn--sm"
            data-action="open-qpcr-auto-layout-modal"
            data-assay-id="${escapeHtml(plate.assayId)}"
          >
            ${iconHtml('sparkles', 'w-3 h-3')} 一键自动排板向导
          </button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-new-plate-modal" data-default-subtype="qPCR">
            ${iconHtml('plus', 'w-3 h-3')} 新建 qPCR 板
          </button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="enter-bench-mode">
            全屏加样打卡
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="assays"
            data-entity-id="${escapeHtml(plate.assayId)}"
            data-label="qPCR 实验板「${escapeHtml(plate.name)}」"
          >
            删除
          </button>
        </div>
      </section>

      <div class="lab-qpcr-stepper" role="tablist" aria-label="qPCR 一站式流程">
        <button type="button" class="lab-qpcr-step-btn ${step === 'design' ? 'is-active' : ''}" data-action="set-qpcr-step" data-step="design">
          <span class="lab-qpcr-step-num">1</span>
          <span>
            <strong style="display: block; font-size: 13px;">布板与配液</strong>
            <span class="lab-text-xs lab-text-muted">${geneMix.geneCount} 基因 · ${mix.occupiedCount} 孔</span>
          </span>
        </button>
        <button type="button" class="lab-qpcr-step-btn ${step === 'bench' ? 'is-active' : ''}" data-action="set-qpcr-step" data-step="bench">
          <span class="lab-qpcr-step-num">2</span>
          <span>
            <strong style="display: block; font-size: 13px;">加样打卡</strong>
            <span class="lab-text-xs lab-text-muted">已加 ${mix.checkedCount} / ${mix.occupiedCount} 孔</span>
          </span>
        </button>
        <button type="button" class="lab-qpcr-step-btn ${step === 'analyze' ? 'is-active' : ''}" data-action="set-qpcr-step" data-step="analyze">
          <span class="lab-qpcr-step-num">3</span>
          <span>
            <strong style="display: block; font-size: 13px;">Ct 导入与分析出图</strong>
            <span class="lab-text-xs lab-text-muted">MIQE 2.0 · ${ctFilledCount} 孔有 Ct</span>
          </span>
        </button>
      </div>

      ${bodyHtml}
    </div>
  `;
}

function renderBenchOverlay(state, plate) {
  const groupsById = Object.fromEntries((plate.groups || []).map((g) => [g.groupId, g]));
  const mix = calculateMasterMix(plate);
  const pct = mix.occupiedCount > 0 ? Math.round((mix.checkedCount / mix.occupiedCount) * 100) : 0;

  return `
    <div class="lab-bench-overlay" role="dialog" aria-modal="true">
      <div class="lab-bench-header">
        <div>
          <div class="lab-eyebrow">全屏台面逐孔加样打卡（防串孔模式）</div>
          <h2 class="lab-title-lg">${escapeHtml(plate.name)}</h2>
        </div>
        <div class="lab-row-inline lab-wrap">
          <div class="lab-bench-progress">
            <span class="lab-mono lab-text-strong">已加样 ${mix.checkedCount} / ${mix.occupiedCount} 孔 (${pct}%)</span>
            ${state.benchLastCheckedCoord ? `<span class="lab-badge lab-badge--sage lab-mono">刚打卡：${escapeHtml(state.benchLastCheckedCoord)}</span>` : ''}
          </div>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--glove" data-action="exit-bench-mode">
            退出台面模式
          </button>
        </div>
      </div>

      <div class="lab-bench-filters">
        <span class="lab-text-xs lab-text-muted">防串孔高亮筛选：</span>
        <button
          type="button"
          class="lab-pill ${state.benchGroupFilter === 'all' ? 'is-active' : ''}"
          data-action="set-bench-filter"
          data-group-id="all"
        >
          显示全部孔位
        </button>
        ${(plate.groups || [])
          .map(
            (g) => `
              <button
                type="button"
                class="lab-pill ${state.benchGroupFilter === g.groupId ? 'is-active' : ''}"
                data-action="set-bench-filter"
                data-group-id="${escapeHtml(g.groupId)}"
              >
                <span class="lab-dot" style="background: ${escapeHtml(g.color)};"></span>
                只突出 ${escapeHtml(g.name)}
              </button>
            `
          )
          .join('')}
      </div>

      <div class="lab-bench-body">
        ${renderLabGrid({
          gridId: 'bench-plate-grid',
          rows: plate.rows,
          cols: plate.cols,
          mode: 'bench-check',
          itemsByCoord: plate.wells || {},
          groupsById,
          selectedCoords: state.benchLastCheckedCoord ? [state.benchLastCheckedCoord] : [],
          benchGroupFilter: state.benchGroupFilter
        })}
      </div>
    </div>
  `;
}

function renderGelView(state, gels) {
  const gel = gels.find((g) => g.assayId === state.selectedGelId) || gels[0];
  if (!gel) {
    return `
      <div class="lab-card">
        <div class="lab-row-between">
          <div>
            <h3 class="lab-title-md">暂无核酸电泳记录</h3>
            <p class="lab-help-text">支持泳道可视化与基因型直接回写动物表。</p>
          </div>
          <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-gel-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新建电泳胶
          </button>
        </div>
      </div>
    `;
  }

  const allAnimals = [];
  for (const c of state.cohorts) {
    for (const a of c.animals || []) {
      allAnimals.push({ cohortId: c.cohortId, ...a });
    }
  }

  const pendingSyncCount = (gel.lanes || []).filter(
    (l) => !l.isLadder && l.animalId && l.calledGenotype && !l.syncedToAnimal
  ).length;

  const allProfiles = getAllDnaMarkerProfiles(state);
  const customProfiles = allProfiles.filter((p) => p.custom);
  const renderDnaProfileOptions = (selectedId) => `
    <optgroup label="内置 DNA Marker">
      ${DEFAULT_MARKER_PROFILES.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (${p.bands.length}条 · ${p.bands[p.bands.length - 1]}–${p.bands[0]} bp)</option>`
      ).join('')}
    </optgroup>
    ${
      customProfiles.length > 0
        ? `<optgroup label="自定义 Marker">
            ${customProfiles
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (${p.bands.length}条 · ${p.bands[p.bands.length - 1]}–${p.bands[0]} bp)</option>`
              )
              .join('')}
          </optgroup>`
        : ''
    }
  `;

  const allMarkerBands = [];
  for (const b of gel.ladderBands || []) allMarkerBands.push(Number(b));
  for (const lane of gel.lanes || []) {
    if (lane.isLadder) {
      for (const b of lane.observedBandsBp || lane.expectedBandsBp || []) {
        allMarkerBands.push(Number(b));
      }
    }
  }
  const validRulerBands = Array.from(new Set(allMarkerBands.filter((v) => Number.isFinite(v) && v > 0))).sort((a, b) => b - a);
  const rulerBands = validRulerBands.length > 0 ? validRulerBands : [2000, 1000, 750, 500, 250, 100];
  const maxBp = Math.max(...rulerBands, 2000) * 1.1;
  const minBp = Math.max(40, Math.min(...rulerBands, 100) * 0.8);

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          <select class="lab-select" data-action="select-gel" aria-label="选择电泳胶">
            ${gels
              .map(
                (g) =>
                  `<option value="${escapeHtml(g.assayId)}" ${g.assayId === gel.assayId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--neutral">${gel.gelPercent}% Agarose · ${escapeHtml(gel.buffer)} · ${gel.voltage}V / ${gel.runMinutes}min</span>
          <div class="lab-pill-group">
            <button type="button" class="lab-pill ${state.gelViewMode !== 'virtual' ? 'is-active' : ''}" data-action="set-gel-view-mode" data-mode="annotator">真实胶图标注 (GelNote)</button>
            <button type="button" class="lab-pill ${state.gelViewMode === 'virtual' ? 'is-active' : ''}" data-action="set-gel-view-mode" data-mode="virtual">虚拟示意胶图</button>
          </div>
        </div>

        <div class="lab-btn-row lab-wrap">
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--glove" data-action="open-new-gel-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新建电泳胶
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--primary lab-btn--glove"
            data-action="write-back-all-genotypes"
            data-assay-id="${escapeHtml(gel.assayId)}"
          >
            ${iconHtml('check', 'w-4 h-4')} 一键回写全部已标定基因型 (${pendingSyncCount} 条待同步)
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="assays"
            data-entity-id="${escapeHtml(gel.assayId)}"
            data-label="电泳胶图「${escapeHtml(gel.name)}」"
          >
            删除胶图
          </button>
        </div>
      </section>

      ${state.gelViewMode !== 'virtual' ? renderGelAnnotatorSection(state, gel) : ''}

      ${
        state.gelViewMode === 'virtual' || !gel.gelNote?.mediaId
          ? `
      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h2 class="lab-title-md">${escapeHtml(gel.name)} · 虚拟泳道示意图</h2>
            <p class="lab-help-text">${escapeHtml(gel.notes || '依据各 Marker 泳道对数迁移率绘制条带位置；可把任意泳道切换为 Marker 并独立选型号。')}</p>
          </div>
          <div class="lab-row-inline lab-wrap">
            ${(gel.genotypeRules || [])
              .map(
                (r) =>
                  `<span class="lab-chip"><span class="lab-dot" style="background: ${escapeHtml(r.color)};"></span> ${escapeHtml(r.genotype)}: ${escapeHtml(r.bandsBp.join('+'))} bp</span>`
              )
              .join('')}
          </div>
        </div>

        <div class="lab-gel-scroll">
          <div class="lab-gel-chamber">
            <div class="lab-gel-ruler">
              ${rulerBands
                .map(
                  (bp) =>
                    `<div class="lab-gel-ruler-tick lab-mono" style="top: ${bpToPercentY(bp, minBp, maxBp)}%;">${bp} bp</div>`
                )
                .join('')}
            </div>

            <div class="lab-gel-lanes" style="--lane-count: ${gel.lanes.length};">
              ${gel.lanes
                .map((lane) => {
                  const bands = lane.observedBandsBp?.length ? lane.observedBandsBp : lane.expectedBandsBp || [];
                  const isBright = lane.isLadder;
                  const mp = lane.isLadder ? allProfiles.find((p) => p.id === lane.markerProfileId) : null;
                  return `
                    <div class="lab-gel-lane">
                      <div class="lab-gel-lane-head">
                        <span class="lab-mono lab-gel-lane-num">L${lane.laneNumber}</span>
                        <span class="lab-gel-lane-name">${escapeHtml(lane.animalId || lane.label)}</span>
                      </div>
                      <div class="lab-gel-track">
                        <div class="lab-gel-well-pocket"></div>
                        ${bands
                          .map((bp) => {
                            const top = bpToPercentY(bp, minBp, maxBp);
                            const brightClass = isBright || bp === 500 || bp === 750 ? 'is-bright' : '';
                            return `<div class="lab-gel-band ${brightClass}" style="top: ${top}%;" title="${bp} bp"></div>`;
                          })
                          .join('')}
                      </div>
                      <div class="lab-gel-lane-foot">
                        ${
                          lane.isLadder
                            ? `<span class="lab-badge lab-badge--neutral">${escapeHtml(mp?.displayName || 'Marker')}</span>`
                            : lane.calledGenotype
                              ? `<span class="lab-badge ${lane.syncedToAnimal ? 'lab-badge--sage' : 'lab-badge--amber'}">${escapeHtml(lane.calledGenotype)}</span>`
                              : `<span class="lab-text-xs lab-text-muted">-</span>`
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      </section>
      `
          : ''
      }

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h3 class="lab-title-md">泳道标注与基因型回写</h3>
            <p class="lab-help-text">任意泳道均可切换为 Marker 并独立选择型号；样本泳道修改基因型后可一键回写动物表。</p>
          </div>
          <div class="lab-btn-row-tight lab-wrap">
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="open-custom-marker-modal">
              管理自定义 Marker 型号${customProfiles.length ? ` (${customProfiles.length})` : ''}
            </button>
            <button
              type="button"
              class="lab-btn lab-btn--secondary lab-btn--sm"
              data-action="add-gel-lane"
              data-assay-id="${escapeHtml(gel.assayId)}"
            >
              ${iconHtml('plus', 'w-3 h-3')} 新增泳道
            </button>
          </div>
        </div>

        <datalist id="gel-genotype-options-${escapeHtml(gel.assayId)}">
          ${Array.from(
            new Set([
              'WT',
              'Het',
              'KO',
              '+/+',
              '+/-',
              '-/-',
              'Cre+',
              'Flox/Flox',
              ...(gel.genotypeRules || []).map((r) => r.genotype)
            ])
          )
            .map((gt) => `<option value="${escapeHtml(gt)}"></option>`)
            .join('')}
        </datalist>

        <div class="lab-table-wrap">
          <table class="lab-table">
            <thead>
              <tr>
                <th>泳道</th>
                <th>泳道标签</th>
                <th>类型 / Marker 型号 / 关联小鼠</th>
                <th>条带 (bp)</th>
                <th>判读基因型</th>
                <th>回写状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${gel.lanes
                .map((lane) => {
                  if (lane.isLadder) {
                    return `
                      <tr>
                        <td class="lab-mono">L${lane.laneNumber}</td>
                        <td>
                          <input
                            type="text"
                            class="lab-input lab-input--sm"
                            style="min-width: 105px;"
                            value="${escapeHtml(lane.label)}"
                            data-action="gel-lane-label"
                            data-assay-id="${escapeHtml(gel.assayId)}"
                            data-lane-number="${lane.laneNumber}"
                          />
                        </td>
                        <td>
                          <select
                            class="lab-input lab-input--sm"
                            style="min-width: 170px;"
                            data-action="gel-lane-marker-profile"
                            data-assay-id="${escapeHtml(gel.assayId)}"
                            data-lane-number="${lane.laneNumber}"
                            aria-label="选择 L${lane.laneNumber} Marker 型号"
                          >
                            ${renderDnaProfileOptions(lane.markerProfileId || gel.defaultMarkerProfileId || 'profile-standard-dl2000')}
                          </select>
                        </td>
                        <td class="lab-mono lab-text-xs">${escapeHtml((lane.observedBandsBp || []).join(', '))}</td>
                        <td><span class="lab-badge lab-badge--neutral">Marker</span></td>
                        <td>-</td>
                        <td>
                          <div class="lab-btn-row-tight">
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              data-action="gel-lane-toggle-marker"
                              data-assay-id="${escapeHtml(gel.assayId)}"
                              data-lane-number="${lane.laneNumber}"
                            >取消 Marker</button>
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              data-action="confirm-delete"
                              data-entity-type="gel_lane"
                              data-parent-id="${escapeHtml(gel.assayId)}"
                              data-entity-id="${lane.laneNumber}"
                              data-label="泳道 L${lane.laneNumber} (${escapeHtml(lane.label)})"
                            >删</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  }
                  return `
                    <tr>
                      <td class="lab-mono">L${lane.laneNumber}</td>
                      <td>
                        <input
                          type="text"
                          class="lab-input lab-input--sm"
                          style="min-width: 105px;"
                          value="${escapeHtml(lane.label)}"
                          data-action="gel-lane-label"
                          data-assay-id="${escapeHtml(gel.assayId)}"
                          data-lane-number="${lane.laneNumber}"
                        />
                      </td>
                      <td>
                        <select
                          class="lab-input lab-input--sm"
                          style="min-width: 130px;"
                          data-action="gel-lane-animal"
                          data-assay-id="${escapeHtml(gel.assayId)}"
                          data-lane-number="${lane.laneNumber}"
                        >
                          <option value="">不关联</option>
                          ${allAnimals
                            .map(
                              (a) =>
                                `<option value="${escapeHtml(a.animalId)}" data-cohort-id="${escapeHtml(a.cohortId)}" ${lane.animalId === a.animalId ? 'selected' : ''}>${escapeHtml(a.animalId)} (${escapeHtml(a.cageId)} · 当前:${escapeHtml(a.genotype)})</option>`
                            )
                            .join('')}
                        </select>
                      </td>
                      <td class="lab-mono lab-text-xs">${escapeHtml((lane.observedBandsBp || []).join(' + ') || '无条带')}</td>
                      <td>
                        <input
                          type="text"
                          list="gel-genotype-options-${escapeHtml(gel.assayId)}"
                          class="lab-input lab-input--sm"
                          style="min-width: 110px;"
                          value="${escapeHtml(lane.calledGenotype || '')}"
                          placeholder="如 WT / Het / KO"
                          data-action="gel-lane-genotype"
                          data-assay-id="${escapeHtml(gel.assayId)}"
                          data-lane-number="${lane.laneNumber}"
                        />
                      </td>
                      <td>
                        ${
                          !lane.animalId || !lane.calledGenotype
                            ? `<span class="lab-text-xs lab-text-muted">未关联</span>`
                            : lane.syncedToAnimal
                              ? `<span class="lab-badge lab-badge--sage">已回写</span>`
                              : `<span class="lab-badge lab-badge--amber">待回写</span>`
                        }
                      </td>
                      <td>
                        <div class="lab-btn-row-tight">
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="gel-lane-toggle-marker"
                            data-assay-id="${escapeHtml(gel.assayId)}"
                            data-lane-number="${lane.laneNumber}"
                          >设为 Marker</button>
                          ${
                            lane.animalId && lane.calledGenotype
                              ? `<button
                                  type="button"
                                  class="lab-btn lab-btn--secondary lab-btn--sm"
                                  data-action="write-back-single-lane"
                                  data-assay-id="${escapeHtml(gel.assayId)}"
                                  data-lane-number="${lane.laneNumber}"
                                >${lane.syncedToAnimal ? '再次同步' : '回写'}</button>`
                              : ''
                          }
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="confirm-delete"
                            data-entity-type="gel_lane"
                            data-parent-id="${escapeHtml(gel.assayId)}"
                            data-entity-id="${lane.laneNumber}"
                            data-label="泳道 L${lane.laneNumber} (${escapeHtml(lane.label)})"
                          >删</button>
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

export function renderMolecularTab(state) {
  const plates = state.assays.filter((a) => a.type === 'plate_96');
  const qpcrPlates = plates.filter((p) => p.assaySubtype === 'qPCR');
  const generalPlates = plates.filter((p) => p.assaySubtype !== 'qPCR');
  const gels = state.assays.filter((a) => a.type === 'dna_gel');
  const wbs = state.assays.filter((a) => a.type === 'wb_gel');
  const crisprs = state.assays.filter((a) => a.type === 'crispr_qc');
  const currentGeneralPlate =
    (state.plateListFilter === 'all' ? plates : generalPlates).find((p) => p.assayId === state.selectedPlateId) ||
    (state.plateListFilter === 'all' ? plates[0] : generalPlates[0]);
  const currentQpcrPlate =
    qpcrPlates.find((p) => p.assayId === state.selectedQpcrPlateId) || qpcrPlates[0];
  const gelCategory = state.gelCategory === 'wb' ? 'wb' : 'agarose';
  const activeSubTab = ['gel', 'crispr', 'qpcr', 'plate'].includes(state.molecularSubTab)
    ? state.molecularSubTab
    : 'gel';

  let activeContent = '';
  if (activeSubTab === 'gel') {
    const switcherHtml = `
      <div class="lab-gel-category-bar">
        <div class="lab-pill-group lab-pill-group--segmented" role="tablist" aria-label="跑胶分析分类">
          <button
            type="button"
            class="lab-pill ${gelCategory === 'agarose' ? 'is-active' : ''}"
            data-action="set-gel-category"
            data-category="agarose"
          >
            ${iconHtml('dna', 'w-3 h-3')}
            <span>琼脂糖凝胶电泳 (DNA · bp) (${gels.length})</span>
          </button>
          <button
            type="button"
            class="lab-pill ${gelCategory === 'wb' ? 'is-active' : ''}"
            data-action="set-gel-category"
            data-category="wb"
          >
            ${iconHtml('layers', 'w-3 h-3')}
            <span>Western Blot (蛋白 · kDa) (${wbs.length})</span>
          </button>
        </div>
      </div>
    `;
    activeContent = `
      <div class="lab-stack-md">
        ${switcherHtml}
        ${gelCategory === 'wb' ? renderWbWorkbench(state, wbs) : renderGelView(state, gels)}
      </div>
    `;
  } else if (activeSubTab === 'crispr') {
    activeContent = renderCrisprQcView(state, crisprs);
  } else if (activeSubTab === 'qpcr') {
    activeContent = renderQpcrTabView(state, plates);
  } else {
    activeContent = renderPlateView(state, plates);
  }

  const mainHtml = `
    <div class="lab-stack-lg">
      <div class="lab-subtabs">
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'gel' ? 'is-active' : ''}"
          data-action="set-molecular-subtab"
          data-subtab="gel"
        >
          跑胶分析 (${gels.length + wbs.length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'crispr' ? 'is-active' : ''}"
          data-action="set-molecular-subtab"
          data-subtab="crispr"
        >
          CRISPR 测序质控 (${crisprs.length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'qpcr' ? 'is-active' : ''}"
          data-action="set-molecular-subtab"
          data-subtab="qpcr"
        >
          qPCR 定量 (${qpcrPlates.length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'plate' ? 'is-active' : ''}"
          data-action="set-molecular-subtab"
          data-subtab="plate"
        >
          孔板加样 (${generalPlates.length})
        </button>
      </div>

      ${activeContent}
    </div>
  `;

  const benchPlate =
    activeSubTab === 'qpcr' ? currentQpcrPlate : activeSubTab === 'plate' ? currentGeneralPlate : null;
  if (state.plateBenchMode && benchPlate) {
    return mainHtml + renderBenchOverlay(state, benchPlate);
  }
  return mainHtml;
}

export function renderMolecularModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  if (modal.type === 'qpcr-auto-layout') {
    const plate = state.assays.find((a) => a.assayId === modal.assayId && a.type === 'plate_96');
    if (!plate) return '';
    const primers = (state.reagents || []).filter((r) => r.category === 'primer_sgrna');
    const cohorts = state.cohorts || [];
    const draftSamples = modal.samplesText ?? '';
    const draftRefs = modal.refGenesText ?? ((plate.qpcr?.refGenes || []).join(', ') || 'Gapdh');
    const draftTargets = modal.targetGenesText ?? '';
    return renderModalShell({
      title: 'qPCR 一键自动排板向导',
      subtitle: `${plate.name}（${plate.rows}×${plate.cols} = ${plate.rows * plate.cols} 孔）· 自动分组配色并生成每基因 Master Mix 配液单`,
      size: 'lg',
      bodyHtml: `
        <form id="qpcr-auto-layout-form" data-form="qpcr-auto-layout" data-assay-id="${escapeHtml(plate.assayId)}" class="lab-stack-md">
          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-row-between lab-wrap">
              <span class="lab-label-sm">1. 样本列表（每行一条：<code>样本名, 分组</code> 或仅填样本名）</span>
              ${
                cohorts.length > 0
                  ? `<div class="lab-row-inline">
                      <select class="lab-select lab-input--sm" data-action="qpcr-wizard-pick-cohort" data-assay-id="${escapeHtml(plate.assayId)}">
                        <option value="">+ 从动物批次一键填入…</option>
                        ${cohorts.map((c) => `<option value="${escapeHtml(c.cohortId)}">${escapeHtml(c.name)} (${(c.animals || []).filter((a) => a.status === 'alive').length} 只)</option>`).join('')}
                      </select>
                    </div>`
                  : ''
              }
            </div>
            <textarea
              name="samplesText"
              rows="4"
              class="lab-input lab-mono"
              required
              placeholder="示例：&#10;Ctrl-1, Control&#10;Ctrl-2, Control&#10;Treat-1, Treatment&#10;Treat-2, Treatment"
            >${escapeHtml(draftSamples)}</textarea>
          </div>

          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">2. 内参基因（逗号/空格分隔） *</span>
                <input type="text" name="refGenesText" class="lab-input lab-mono" value="${escapeHtml(draftRefs)}" placeholder="如：Gapdh 或 Gapdh, Actb" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">3. 目的基因（逗号/空格分隔）</span>
                <input type="text" name="targetGenesText" class="lab-input lab-mono" value="${escapeHtml(draftTargets)}" placeholder="如：Il6, Tnfa, Ccl2" />
              </label>
            </div>
            ${
              primers.length > 0
                ? `<div class="lab-row-inline lab-wrap" style="gap: 6px;">
                    <span class="lab-text-xs lab-text-muted">从试剂库引物快速追加目的基因：</span>
                    ${primers
                      .slice(0, 12)
                      .map((p) => {
                        const gene = p.targetProtein || p.name;
                        return `<button type="button" class="lab-chip lab-chip--clickable" data-action="qpcr-wizard-add-gene" data-gene="${escapeHtml(gene)}" data-efficiency="${p.primerEfficiency ?? ''}">${escapeHtml(gene)}${p.primerEfficiency ? ` (${p.primerEfficiency}%)` : ''}</button>`;
                      })
                      .join('')}
                  </div>`
                : ''
            }
          </div>

          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">技术复孔数</span>
              <select name="techReps" class="lab-input">
                <option value="1">1 孔（无复孔）</option>
                <option value="2">2 复孔</option>
                <option value="3" selected>3 复孔（推荐）</option>
                <option value="4">4 复孔</option>
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">排布方向</span>
              <select name="layoutMode" class="lab-input">
                <option value="by_gene_row" selected>按基因分行（推荐，方便多道排枪）</option>
                <option value="compact">连续紧凑排布（省行）</option>
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">对照组名（选填，默认自动识别）</span>
              <input type="text" name="controlGroup" class="lab-input" value="${escapeHtml(plate.qpcr?.controlGroup || '')}" placeholder="如：Control" />
            </label>
          </div>

          <label class="lab-row-inline lab-text-sm" style="cursor: pointer;">
            <input type="checkbox" name="includeNtc" checked />
            <span>每个基因自动追加 <strong>NTC 无模板阴性对照</strong>（MIQE 2.0 推荐）</span>
          </label>
          <div class="lab-text-xs lab-text-muted">注意：应用后将重新生成本板的孔位布局与基因分组（可在第 1 步继续手动微调）。</div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="qpcr-auto-layout-form" class="lab-btn lab-btn--primary">生成布局并计算配液</button>
      `
    });
  }

  if (modal.type === 'new-plate') {
    const rows = Number(modal.rows ?? 8);
    const cols = Number(modal.cols ?? 12);
    const defaultSubtype = modal.defaultSubtype || (state.molecularSubTab === 'qpcr' ? 'qPCR' : 'PCR');
    const dim = validateGridDimensions(rows, cols);
    return renderModalShell({
      title: defaultSubtype === 'qPCR' ? '新建 qPCR 实验板' : '新建分子实验孔板',
      subtitle: '可选择常用标准规格，或自行输入行数 × 列数（支持 1–16 行 × 1–24 列）',
      bodyHtml: `
        <form id="new-plate-form" data-form="new-plate" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">孔板名称 *</span>
              <input type="text" name="name" class="lab-input" placeholder="${defaultSubtype === 'qPCR' ? '如：肝脏炎症因子 qPCR 96孔板' : '如：TNF-α 细胞处理 24孔板'}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">实验类型</span>
              <select name="assaySubtype" class="lab-input">
                <option value="qPCR" ${defaultSubtype === 'qPCR' ? 'selected' : ''}>qPCR</option>
                <option value="PCR" ${defaultSubtype === 'PCR' ? 'selected' : ''}>PCR</option>
                <option value="ELISA" ${defaultSubtype === 'ELISA' ? 'selected' : ''}>ELISA</option>
                <option value="BCA" ${defaultSubtype === 'BCA' ? 'selected' : ''}>BCA 蛋白定量</option>
                <option value="细胞铺板" ${defaultSubtype === '细胞铺板' ? 'selected' : ''}>细胞铺板</option>
                <option value="其他" ${defaultSubtype === '其他' ? 'selected' : ''}>其他</option>
              </select>
            </label>
          </div>

          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">快速规格预设</div>
            <div class="lab-pill-group">
              ${PLATE_PRESETS.map(
                (p) => `
                  <button
                    type="button"
                    class="lab-pill ${rows === p.rows && cols === p.cols ? 'is-active' : ''}"
                    data-action="plate-preset-dims"
                    data-rows="${p.rows}"
                    data-cols="${p.cols}"
                  >${escapeHtml(p.label)}</button>
                `
              ).join('')}
            </div>

            <div class="lab-grid-2" style="margin-top: 12px;">
              <label class="lab-field">
                <span class="lab-label-sm">自定义行数 (1–16，A–P)</span>
                <input type="number" name="rows" class="lab-input lab-mono" min="1" max="16" value="${rows}" data-action="plate-custom-dim-input" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">自定义列数 (1–24)</span>
                <input type="number" name="cols" class="lab-input lab-mono" min="1" max="24" value="${cols}" data-action="plate-custom-dim-input" required />
              </label>
            </div>
            <div class="lab-text-xs ${dim.ok ? 'lab-text-sage' : 'lab-text-danger'}" style="margin-top: 8px;" data-plate-dim-preview="true">
              ${dim.ok ? `当前规格：${rows} 行 × ${cols} 列，共 ${rows * cols} 孔` : escapeHtml(dim.errors.join('；'))}
            </div>
          </div>

          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">单孔反应体系 (µL)</span>
              <input type="number" name="reactionVolumeUl" class="lab-input lab-mono" min="1" step="0.5" value="20" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">Master Mix 默认余量 (%)</span>
              <input type="number" name="overagePercent" class="lab-input lab-mono" min="0" max="50" value="10" required />
            </label>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-plate-form" class="lab-btn lab-btn--primary">创建孔板</button>
      `
    });
  }

  if (modal.type === 'edit-plate-groups') {
    const plate = state.assays.find((a) => a.assayId === modal.assayId && a.type === 'plate_96');
    if (!plate) return '';
    const groupsText = (plate.groups || [])
      .map((g) => `${g.name} | ${g.color || '#3F6F58'}`)
      .join('\n');
    return renderModalShell({
      title: `管理孔板条件分组 · ${plate.name}`,
      subtitle: '每行定义一个分组，格式：分组名称 | 颜色HEX（可选）',
      bodyHtml: `
        <form id="edit-plate-groups-form" data-form="edit-plate-groups" data-assay-id="${escapeHtml(plate.assayId)}" class="lab-stack-md">
          <label class="lab-field">
            <span class="lab-label-sm">分组列表（至少 1 个）*</span>
            <textarea name="groupsText" rows="6" class="lab-input lab-mono" required placeholder="Control | #3F6F58&#10;Treatment | #C27A2C">${escapeHtml(groupsText)}</textarea>
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-plate-groups-form" class="lab-btn lab-btn--primary">保存分组</button>
      `
    });
  }

  if (modal.type === 'edit-plate-mix') {
    const plate = state.assays.find((a) => a.assayId === modal.assayId && a.type === 'plate_96');
    if (!plate) return '';
    const mm = plate.masterMix || { reactionVolumeUl: 20, overagePercent: 10, reagents: [] };
    const reagentsText = (mm.reagents || [])
      .map((r) => `${r.name} | ${r.perReactionUl} | ${r.stockConc || '-'} | ${r.finalConc || '-'}`)
      .join('\n');
    return renderModalShell({
      title: `编辑 Master Mix 配液配方 · ${plate.name}`,
      subtitle: '自定义单孔总体系与试剂组分',
      bodyHtml: `
        <form id="edit-plate-mix-form" data-form="edit-plate-mix" data-assay-id="${escapeHtml(plate.assayId)}" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">单孔反应总体积 (µL) *</span>
              <input type="number" name="reactionVolumeUl" class="lab-input lab-mono" min="0.5" step="0.5" value="${mm.reactionVolumeUl || 20}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">默认余量 (%) *</span>
              <input type="number" name="overagePercent" class="lab-input lab-mono" min="0" max="50" step="1" value="${mm.overagePercent ?? 10}" required />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">组分列表（每行：<code>组分名 | 单孔µL | 母液浓度 | 终浓度</code>）*</span>
            <textarea name="reagentsText" rows="6" class="lab-input lab-mono" required placeholder="2× SYBR Mix | 10 | 2× | 1×">${escapeHtml(reagentsText)}</textarea>
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-plate-mix-form" class="lab-btn lab-btn--primary">保存配方</button>
      `
    });
  }

  if (modal.type === 'new-gel') {
    const allProfiles = getAllDnaMarkerProfiles(state);
    const customProfiles = allProfiles.filter((p) => p.custom);
    return renderModalShell({
      title: '新建琼脂糖核酸电泳胶图',
      subtitle: '可下拉选择预设/自定义 Marker 并自由设定位置，创建后也能随时把任意泳道改为不同型号的 Marker',
      bodyHtml: `
        <form id="new-gel-form" data-form="new-gel" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">胶图名称 *</span>
              <input type="text" name="name" class="lab-input" placeholder="如：第 2 批子代基因型鉴定" required />
            </label>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">琼脂糖浓度 (%)</span>
                <input type="number" name="gelPercent" class="lab-input lab-mono" step="0.1" min="0.5" max="4" value="1.5" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">总泳道数</span>
                <input type="number" name="laneCount" class="lab-input lab-mono" min="2" max="24" value="8" required />
              </label>
            </div>
          </div>

          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-row-between lab-wrap">
              <span class="lab-label-sm">初始 DNA Marker（可选）</span>
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="open-custom-marker-modal">
                + 管理自定义型号
              </button>
            </div>
            <label class="lab-field">
              <span class="lab-text-xs lab-text-muted">选择 Marker 型号</span>
              <select name="markerProfileId" class="lab-input">
                <option value="">暂不预设（建好后在泳道表自由指定）</option>
                <optgroup label="内置 DNA Marker">
                  ${DEFAULT_MARKER_PROFILES.map(
                    (p) =>
                      `<option value="${escapeHtml(p.id)}" ${p.id === 'profile-standard-dl2000' ? 'selected' : ''}>${escapeHtml(p.name)} (${p.bands.length}条 · ${p.bands[p.bands.length - 1]}–${p.bands[0]} bp)</option>`
                  ).join('')}
                </optgroup>
                ${
                  customProfiles.length > 0
                    ? `<optgroup label="自定义 Marker">
                        ${customProfiles
                          .map(
                            (p) =>
                              `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${p.bands.length}条 · ${p.bands[p.bands.length - 1]}–${p.bands[0]} bp)</option>`
                          )
                          .join('')}
                      </optgroup>`
                    : ''
                }
              </select>
            </label>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">初始 Marker 泳道分布</span>
                <select name="markerPlacement" class="lab-input">
                  <option value="none">先不锁定泳道（建好后任意勾选）</option>
                  <option value="first" selected>仅第 1 道 (L1)</option>
                  <option value="both">左右双侧 (L1 + 末道)</option>
                  <option value="custom">自定义多泳道号</option>
                </select>
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">自定义泳道号（仅选自定义时生效）</span>
                <input type="text" name="markerLanesCustom" class="lab-input lab-mono" placeholder="如：1, 8, 16" />
              </label>
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-gel-form" class="lab-btn lab-btn--primary">创建电泳胶</button>
      `
    });
  }

  if (modal.type === 'custom-marker-profiles') {
    const customProfiles = Array.isArray(state.customMarkerProfiles) ? state.customMarkerProfiles : [];
    return renderModalShell({
      title: '管理自定义 DNA Marker 型号',
      subtitle: '保存后将永久保存在本机（含 JSON 备份导出），新建胶图、泳道表及 GelNote 画布均可直接下拉选择',
      bodyHtml: `
        <div class="lab-stack-md">
          <form id="custom-marker-form" data-form="add-custom-marker" class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">新增自定义 Marker 型号</div>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">型号名称 *</span>
                <input type="text" name="name" class="lab-input" placeholder="如：实验室自配 8 带 Marker" required />
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">简称（选填，用于标签显示）</span>
                <input type="text" name="displayName" class="lab-input" placeholder="如：Custom-8" />
              </label>
            </div>
            <label class="lab-field">
              <span class="lab-text-xs lab-text-muted">条带大小 bp（逗号 / 空格 / 换行分隔，自动去重降序） *</span>
              <textarea name="bandsText" rows="2" class="lab-input lab-mono" placeholder="如：3000, 2000, 1500, 1000, 750, 500, 250, 100" required></textarea>
            </label>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">默认标签位置</span>
                <select name="labelSide" class="lab-input">
                  <option value="right">右侧</option>
                  <option value="left">左侧</option>
                </select>
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">备注（选填）</span>
                <input type="text" name="note" class="lab-input" placeholder="如：货号或适用胶浓度" />
              </label>
            </div>
            <div style="display: flex; justify-content: flex-end;">
              <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存自定义型号</button>
            </div>
          </form>

          <div class="lab-inset-box lab-stack-xs">
            <div class="lab-label-sm">已保存的自定义型号 (${customProfiles.length})</div>
            ${
              customProfiles.length > 0
                ? customProfiles
                    .map(
                      (p) => `
                        <div class="lab-row-between lab-wrap" style="padding: 8px 10px; background: var(--lab-surface); border: 1px solid var(--lab-border); border-radius: 8px;">
                          <div>
                            <div class="lab-text-strong lab-text-sm">${escapeHtml(p.name)} <span class="lab-badge lab-badge--neutral">${p.bands.length} 条</span></div>
                            <div class="lab-text-xs lab-mono lab-text-muted" style="margin-top: 2px;">${escapeHtml(p.bands.join(', '))} bp</div>
                          </div>
                          <button
                            type="button"
                            class="lab-btn lab-btn--danger-soft lab-btn--sm"
                            data-action="delete-custom-marker"
                            data-profile-id="${escapeHtml(p.id)}"
                          >删除</button>
                        </div>
                      `
                    )
                    .join('')
                : `<div class="lab-empty-inline">暂未添加自定义 Marker 型号。</div>`
            }
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">完成关闭</button>`
    });
  }

  if (modal.type === 'new-wb') {
    return renderModalShell({
      title: '新建 Western Blot 蛋白实验',
      subtitle: '创建空白规划表，可按需添加目的蛋白、预染 Marker、裁膜线与曝光条带原图',
      bodyHtml: `
        <form id="new-wb-form" data-form="new-wb" class="lab-stack-md">
          <label class="lab-field">
            <span class="lab-label-sm">实验名称 *</span>
            <input type="text" name="name" class="lab-input" placeholder="如：目标蛋白裂解验证 WB" required />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">凝胶类型</span>
              <select name="gelType" class="lab-input">
                ${WB_GEL_PRESETS.map(
                  (p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)} (${p.minKda}–${p.maxKda} kDa)</option>`
                ).join('')}
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">预染蛋白 Marker</span>
              <select name="markerProfileId" class="lab-input">
                ${DEFAULT_PROTEIN_MARKER_PROFILES.map(
                  (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`
                ).join('')}
              </select>
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">总泳道数 (含 Marker)</span>
              <input type="number" name="laneCount" class="lab-input lab-mono" min="2" max="20" value="10" required />
            </label>
            <label class="lab-row-inline" style="cursor: pointer; padding-top: 22px;">
              <input type="checkbox" name="dualMarkers" checked />
              <span class="lab-text-sm">左右双侧点加 Marker</span>
            </label>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-wb-form" class="lab-btn lab-btn--primary">创建 WB 实验</button>
      `
    });
  }

  return '';
}
