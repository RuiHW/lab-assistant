import {
  DILUTION_UNITS,
  MOLECULE_PRESETS,
  calculateBatchDilution,
  calculateDilutionItem,
  computeMolecularWeightDa,
  isMolarUnit
} from '../../../shared/src/index.js';
import { escapeHtml, formatIsoShort } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

export function createDefaultDilutionDraft() {
  return {
    inputMode: 'batch', // 'batch' | 'single'
    calcMode: 'fixed_stock', // 'fixed_stock' | 'fixed_final'
    targetConc: 50,
    targetUnit: 'ng/µL',
    fixedStockUl: 1,
    fixedFinalUl: 20,
    minPipetteUl: 0.5,
    maxSingleStepUl: 1500,
    diluentName: 'Nuclease-free Water',
    defaultStockUnit: 'ng/µL',
    moleculeType: 'ssRNA',
    lengthNt: 100,
    customMwKda: 160,
    pasteOpen: false,
    pasteText: '',
    recordTitle: '',
    recordNotes: '',
    singleItem: {
      rowId: 'single',
      name: 'Sample-1',
      stockConc: '',
      stockUnit: 'ng/µL'
    },
    rows: [
      { rowId: 'dil-row-1', name: 'Sample-1', stockConc: '', stockUnit: 'ng/µL' },
      { rowId: 'dil-row-2', name: 'Sample-2', stockConc: '', stockUnit: 'ng/µL' },
      { rowId: 'dil-row-3', name: 'Sample-3', stockConc: '', stockUnit: 'ng/µL' }
    ]
  };
}

function hasCrossFamilyUnits(draft) {
  const targetMolar = isMolarUnit(draft.targetUnit);
  if (draft.inputMode === 'single') {
    return isMolarUnit(draft.singleItem?.stockUnit) !== targetMolar;
  }
  return (
    isMolarUnit(draft.defaultStockUnit) !== targetMolar ||
    (draft.rows || []).some((r) => isMolarUnit(r.stockUnit) !== targetMolar)
  );
}

function fmtUl(val, ok = true) {
  if (!ok) return '-';
  return Number(val || 0).toFixed(1);
}

function statusBadgeHtml(res) {
  if (res.status === 'ok') {
    return `<span class="lab-badge lab-badge--sage">可单步移液</span>`;
  }
  if (res.status === 'micro_warning') {
    return `<span class="lab-badge lab-badge--amber">微量移液提醒</span>`;
  }
  if (res.status === 'volume_warning') {
    return `<span class="lab-badge lab-badge--amber">超单管上限</span>`;
  }
  if (res.status === 'insufficient') {
    return `<span class="lab-badge lab-badge--danger">原液浓度不足</span>`;
  }
  return `<span class="lab-badge lab-badge--neutral">待输入浓度</span>`;
}

function renderPlansHtml(res) {
  const parts = [];
  if (res.warnings?.length) {
    parts.push(`<div class="lab-text-xs lab-text-amber">${escapeHtml(res.warnings.join('；'))}</div>`);
  } else if (res.status === 'invalid' && res.error) {
    parts.push(`<div class="lab-text-xs lab-text-muted">${escapeHtml(res.error)}</div>`);
  } else if (res.status === 'ok' && res.dilutionFactor === 1) {
    parts.push(`<div class="lab-text-xs lab-text-sage">${escapeHtml(res.suggestionText)}</div>`);
  }
  if (res.enlargedPlan) {
    parts.push(`<div class="lab-dilution-plan-item">${escapeHtml(res.enlargedPlan.summary)}</div>`);
  }
  if (res.twoStepPlan) {
    parts.push(`<div class="lab-dilution-plan-item">${escapeHtml(res.twoStepPlan.summary)}</div>`);
  }
  return parts.join('');
}

function renderSingleOutputHtml(res, draft) {
  const valid = res.status !== 'invalid' && res.status !== 'insufficient';
  const badge = statusBadgeHtml(res);
  const plansHtml = renderPlansHtml(res);

  return `
    <div class="lab-row-between lab-wrap" style="margin-bottom: 10px;">
      <div class="lab-row-inline lab-wrap">
        <span class="lab-text-strong">${escapeHtml(res.name)}</span>
        ${badge}
      </div>
      <span class="lab-text-xs lab-text-muted lab-mono">
        目标：${escapeHtml(String(draft.targetConc || 0))} ${escapeHtml(draft.targetUnit)}
        ${res.mwDa ? ` · 约 ${(res.mwDa / 1000).toFixed(2)} kDa` : ''}
      </span>
    </div>

    <div class="lab-dilution-metric-grid">
      <div class="lab-dilution-metric">
        <span class="lab-label-sm">取原液 (µL)</span>
        <strong class="lab-mono lab-dilution-metric-val">${fmtUl(res.stockUl, valid)}</strong>
      </div>
      <div class="lab-dilution-metric is-sage">
        <span class="lab-label-sm">加 ${escapeHtml(draft.diluentName || '稀释液')} (µL)</span>
        <strong class="lab-mono lab-dilution-metric-val lab-text-sage">${fmtUl(res.diluentUl, valid)}</strong>
      </div>
      <div class="lab-dilution-metric">
        <span class="lab-label-sm">终体积 (µL)</span>
        <strong class="lab-mono lab-dilution-metric-val">${fmtUl(res.finalUl, valid)}</strong>
      </div>
      <div class="lab-dilution-metric">
        <span class="lab-label-sm">稀释倍数</span>
        <strong class="lab-mono lab-dilution-metric-val">${res.dilutionFactor ? `${res.dilutionFactor}×` : '-'}</strong>
      </div>
    </div>

    ${
      plansHtml
        ? `<div class="lab-dilution-plan-box" style="margin-top: 12px;">
            ${plansHtml}
          </div>`
        : valid
          ? `<div class="lab-text-xs lab-text-sage" style="margin-top: 10px;">全部体积均 ≥ 最小移液量 (${draft.minPipetteUl} µL)，可直接按上述单步移液配制。</div>`
          : ''
    }
  `;
}

function renderBatchSummaryHtml(summary, draft) {
  return `
    <div class="lab-inset-box lab-inset-box--sage lab-row-between lab-wrap">
      <div class="lab-row-inline lab-wrap">
        <span class="lab-badge lab-badge--sage lab-mono">可配 ${summary.okCount} 条</span>
        ${summary.warningCount > 0 ? `<span class="lab-badge lab-badge--amber lab-mono">微量/超体积提醒 ${summary.warningCount} 条</span>` : ''}
        ${summary.insufficientCount > 0 ? `<span class="lab-badge lab-badge--danger lab-mono">浓度不足 ${summary.insufficientCount} 条</span>` : ''}
      </div>
      <div class="lab-text-xs lab-mono">
        原液总需 <strong>${summary.totalStockUl.toFixed(1)} µL</strong> ·
        ${escapeHtml(draft.diluentName || '稀释液')} 合计 <strong>${summary.totalDiluentUl.toFixed(1)} µL</strong> ·
        终体积合计 <strong>${summary.totalFinalUl.toFixed(1)} µL</strong>
      </div>
    </div>
  `;
}

export function refreshDilutionResultsDom(rootEl, state) {
  const draft = state.dilutionDraft;
  if (!draft) return;

  const mwDisplay = rootEl.querySelector('[data-dilution-mw-display]');
  if (mwDisplay) {
    const mwDa = computeMolecularWeightDa({
      moleculeType: draft.moleculeType,
      lengthNt: draft.lengthNt,
      customMwKda: draft.customMwKda
    });
    mwDisplay.textContent = mwDa ? `估算分子量：${(mwDa / 1000).toFixed(2)} kDa (${mwDa} Da)` : '请填写有效长度 / 分子量';
  }

  if (draft.inputMode === 'single') {
    const singleEl = rootEl.querySelector('[data-dilution-single-output]');
    if (singleEl) {
      const res = calculateDilutionItem(draft.singleItem || {}, draft);
      singleEl.innerHTML = renderSingleOutputHtml(res, draft);
    }
    return;
  }

  const batch = calculateBatchDilution({
    ...draft,
    items: draft.rows || []
  });

  for (const res of batch.items) {
    if (!res.rowId) continue;
    const valid = res.status !== 'invalid' && res.status !== 'insufficient';
    const factorCell = rootEl.querySelector(`[data-dilution-cell="factor"][data-row-id="${res.rowId}"]`);
    const stockCell = rootEl.querySelector(`[data-dilution-cell="stock"][data-row-id="${res.rowId}"]`);
    const dilCell = rootEl.querySelector(`[data-dilution-cell="diluent"][data-row-id="${res.rowId}"]`);
    const finalCell = rootEl.querySelector(`[data-dilution-cell="final"][data-row-id="${res.rowId}"]`);
    const statusCell = rootEl.querySelector(`[data-dilution-cell="status"][data-row-id="${res.rowId}"]`);

    if (factorCell) factorCell.textContent = res.dilutionFactor ? `${res.dilutionFactor}×` : '-';
    if (stockCell) stockCell.textContent = fmtUl(res.stockUl, valid);
    if (dilCell) dilCell.textContent = fmtUl(res.diluentUl, valid);
    if (finalCell) finalCell.textContent = fmtUl(res.finalUl, valid);
    if (statusCell) {
      statusCell.innerHTML = `${statusBadgeHtml(res)}${renderPlansHtml(res)}`;
    }
  }

  const sumEl = rootEl.querySelector('[data-dilution-batch-summary]');
  if (sumEl) {
    sumEl.innerHTML = renderBatchSummaryHtml(batch.summary, draft);
  }
}

function renderSavedDilutionHistory(state) {
  const list = state.dilutions || [];
  if (list.length === 0) {
    return `<div class="lab-empty-inline">暂无已保存的稀释记录，计算完成后可点击上方「保存为记录」归档并多端同步。</div>`;
  }

  return list
    .map((rec) => {
      const isExpanded = (state.expandedDilutionIds || []).includes(rec.dilutionId);
      const okCount = (rec.items || []).filter((i) => i.status === 'ok').length;
      const warnCount = (rec.items || []).filter((i) => i.status === 'micro_warning' || i.status === 'volume_warning').length;
      const modeText = rec.calcMode === 'fixed_final' ? `固定终体积 ${rec.fixedFinalUl} µL` : `固定取原液 ${rec.fixedStockUl} µL`;
      return `
        <article class="lab-audit-card">
          <div class="lab-row-between lab-wrap">
            <div>
              <div class="lab-row-inline lab-wrap">
                <span class="lab-text-strong">${escapeHtml(rec.title)}</span>
                <span class="lab-badge lab-badge--sage lab-mono">目标 ${rec.targetConc} ${escapeHtml(rec.targetUnit)}</span>
                <span class="lab-badge lab-badge--neutral">${escapeHtml(modeText)}</span>
                <span class="lab-badge lab-badge--neutral">${(rec.items || []).length} 条样本${warnCount ? ` · ${warnCount} 提醒` : ` · ${okCount} 正常`}</span>
              </div>
              <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">
                保存于 ${escapeHtml(formatIsoShort(rec.createdAt))} · 稀释液：${escapeHtml(rec.diluentName || 'Nuclease-free Water')}
                ${rec.notes ? ` · 备注：${escapeHtml(rec.notes)}` : ''}
              </div>
            </div>

            <div class="lab-btn-row-tight lab-wrap">
              <button
                type="button"
                class="lab-btn lab-btn--ghost lab-btn--sm"
                data-action="dilution-toggle-record"
                data-dilution-id="${escapeHtml(rec.dilutionId)}"
              >
                ${isExpanded ? '收起明细' : '查看明细'}
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="dilution-load-record"
                data-dilution-id="${escapeHtml(rec.dilutionId)}"
              >
                载入计算器
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="dilution-export-record-csv"
                data-dilution-id="${escapeHtml(rec.dilutionId)}"
              >
                导出 CSV
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--danger-soft lab-btn--sm"
                data-action="confirm-delete"
                data-entity-type="dilutions"
                data-entity-id="${escapeHtml(rec.dilutionId)}"
                data-label="稀释记录「${escapeHtml(rec.title)}」"
              >
                删除
              </button>
            </div>
          </div>

          ${
            isExpanded
              ? `<div class="lab-table-wrap" style="margin-top: 10px;">
                  <table class="lab-table">
                    <thead>
                      <tr>
                        <th>样本</th>
                        <th class="lab-num">原液浓度</th>
                        <th class="lab-num">倍数</th>
                        <th class="lab-num">取原液 (µL)</th>
                        <th class="lab-num">加稀释液 (µL)</th>
                        <th class="lab-num">终体积 (µL)</th>
                        <th>状态与建议</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${(rec.items || [])
                        .map((it) => {
                          const ok = it.status !== 'invalid' && it.status !== 'insufficient';
                          return `
                            <tr>
                              <td class="lab-text-strong">${escapeHtml(it.name)}</td>
                              <td class="lab-num lab-mono">${it.stockConc} ${escapeHtml(it.stockUnit)}</td>
                              <td class="lab-num lab-mono">${it.dilutionFactor ? `${it.dilutionFactor}×` : '-'}</td>
                              <td class="lab-num lab-mono">${fmtUl(it.stockUl, ok)}</td>
                              <td class="lab-num lab-mono lab-text-sage"><strong>${fmtUl(it.diluentUl, ok)}</strong></td>
                              <td class="lab-num lab-mono">${fmtUl(it.finalUl, ok)}</td>
                              <td class="lab-text-xs">${escapeHtml(it.suggestionText || (ok ? '正常' : '-'))}</td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : ''
          }
        </article>
      `;
    })
    .join('');
}

export function renderDilutionCalculator(state) {
  const draft = state.dilutionDraft || createDefaultDilutionDraft();
  const mwDa = computeMolecularWeightDa({
    moleculeType: draft.moleculeType,
    lengthNt: draft.lengthNt,
    customMwKda: draft.customMwKda
  });
  const activePreset = MOLECULE_PRESETS.find((p) => p.id === draft.moleculeType) || MOLECULE_PRESETS[0];
  const crossFamily = hasCrossFamilyUnits(draft);

  const singleResult =
    draft.inputMode === 'single'
      ? calculateDilutionItem(draft.singleItem || {}, draft)
      : null;
  const batchResult =
    draft.inputMode === 'batch'
      ? calculateBatchDilution({ ...draft, items: draft.rows || [] })
      : null;

  return `
    <div class="lab-stack-lg">
      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <div class="lab-eyebrow">微量稀释与浓度归一化 (C₁V₁ = C₂V₂ · 保留 0.1 µL)</div>
            <h2 class="lab-title-md">sgRNA / 引物 / 质粒微量稀释计算器</h2>
            <p class="lab-help-text">支持批量粘贴 NanoDrop 数据或单条计算；当取样或稀释液低于最小可移液量时，自动给出放大一步与两步系列稀释方案。</p>
          </div>
          <div class="lab-pill-group">
            <button
              type="button"
              class="lab-pill ${draft.inputMode === 'batch' ? 'is-active' : ''}"
              data-action="dilution-set-input-mode"
              data-mode="batch"
            >
              批量表格计算
            </button>
            <button
              type="button"
              class="lab-pill ${draft.inputMode === 'single' ? 'is-active' : ''}"
              data-action="dilution-set-input-mode"
              data-mode="single"
            >
              单条快速计算
            </button>
          </div>
        </div>

        <div class="lab-inset-box lab-stack-sm">
          <div class="lab-row-between lab-wrap">
            <div class="lab-pill-group">
              <span class="lab-text-xs lab-text-muted">计算基准：</span>
              <button
                type="button"
                class="lab-pill ${draft.calcMode === 'fixed_stock' ? 'is-active' : ''}"
                data-action="dilution-set-calc-mode"
                data-mode="fixed_stock"
              >
                固定原液取样量（算加多少水）
              </button>
              <button
                type="button"
                class="lab-pill ${draft.calcMode === 'fixed_final' ? 'is-active' : ''}"
                data-action="dilution-set-calc-mode"
                data-mode="fixed_final"
              >
                固定终体积（算原液 + 水）
              </button>
            </div>
          </div>

          <div class="lab-grid-4">
            <label class="lab-field">
              <span class="lab-label-sm">目标浓度 *</span>
              <div class="lab-row-inline">
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  class="lab-input lab-mono"
                  value="${escapeHtml(String(draft.targetConc ?? 50))}"
                  data-action="dilution-param-input"
                  data-field="targetConc"
                />
                <select
                  class="lab-select lab-select--compact"
                  data-action="dilution-param-select"
                  data-field="targetUnit"
                  aria-label="目标浓度单位"
                >
                  ${DILUTION_UNITS.map(
                    (u) => `<option value="${escapeHtml(u)}" ${draft.targetUnit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                  ).join('')}
                </select>
              </div>
            </label>

            ${
              draft.calcMode === 'fixed_stock'
                ? `<label class="lab-field">
                    <span class="lab-label-sm">固定原液取样量 (µL)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      class="lab-input lab-mono"
                      value="${escapeHtml(String(draft.fixedStockUl ?? 1))}"
                      data-action="dilution-param-input"
                      data-field="fixedStockUl"
                    />
                  </label>`
                : `<label class="lab-field">
                    <span class="lab-label-sm">目标终体积 (µL)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      class="lab-input lab-mono"
                      value="${escapeHtml(String(draft.fixedFinalUl ?? 20))}"
                      data-action="dilution-param-input"
                      data-field="fixedFinalUl"
                    />
                  </label>`
            }

            <label class="lab-field">
              <span class="lab-label-sm">最小可移液量 (µL)</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                class="lab-input lab-mono"
                value="${escapeHtml(String(draft.minPipetteUl ?? 0.5))}"
                data-action="dilution-param-input"
                data-field="minPipetteUl"
              />
            </label>

            <label class="lab-field">
              <span class="lab-label-sm">稀释液名称</span>
              <input
                type="text"
                class="lab-input"
                value="${escapeHtml(draft.diluentName || 'Nuclease-free Water')}"
                data-action="dilution-param-input"
                data-field="diluentName"
                placeholder="如：Nuclease-free Water / TE"
              />
            </label>
          </div>

          <div class="lab-inset-box ${crossFamily ? 'lab-inset-box--sage' : ''}" style="margin-top: 4px;">
            <div class="lab-row-between lab-wrap">
              <div class="lab-row-inline lab-wrap">
                <span class="lab-label-sm">质量浓度 ↔ 摩尔浓度换算参数（使用 µM / nM 时生效）</span>
                ${crossFamily ? `<span class="lab-badge lab-badge--sage">跨单位换算已激活</span>` : ''}
              </div>
              <span class="lab-text-xs lab-mono lab-text-sage" data-dilution-mw-display="true">
                ${mwDa ? `估算分子量：${(mwDa / 1000).toFixed(2)} kDa (${mwDa} Da)` : '请填写有效长度 / 分子量'}
              </span>
            </div>
            <div class="lab-grid-2" style="margin-top: 8px;">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">核酸 / 分子类型</span>
                <select
                  class="lab-input lab-input--sm"
                  data-action="dilution-param-select"
                  data-field="moleculeType"
                >
                  ${MOLECULE_PRESETS.map(
                    (p) =>
                      `<option value="${escapeHtml(p.id)}" ${draft.moleculeType === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
                  ).join('')}
                </select>
              </label>

              ${
                draft.moleculeType === 'custom'
                  ? `<label class="lab-field">
                      <span class="lab-text-xs lab-text-muted">分子量 (kDa)</span>
                      <input
                        type="number"
                        step="any"
                        min="0.1"
                        class="lab-input lab-input--sm lab-mono"
                        value="${escapeHtml(String(draft.customMwKda ?? 160))}"
                        data-action="dilution-param-input"
                        data-field="customMwKda"
                      />
                    </label>`
                  : `<label class="lab-field">
                      <span class="lab-text-xs lab-text-muted">序列长度 (${escapeHtml(activePreset.unitLabel)})</span>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        class="lab-input lab-input--sm lab-mono"
                        value="${escapeHtml(String(draft.lengthNt ?? activePreset.defaultLength))}"
                        data-action="dilution-param-input"
                        data-field="lengthNt"
                      />
                    </label>`
              }
            </div>
          </div>
        </div>

        ${
          draft.inputMode === 'single'
            ? `
              <div class="lab-stack-md" style="margin-top: 14px;">
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">样本名称</span>
                    <input
                      type="text"
                      class="lab-input"
                      value="${escapeHtml(draft.singleItem?.name || '')}"
                      data-action="dilution-single-input"
                      data-field="name"
                      placeholder="如：sgRNA-Trp53"
                    />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">原液实测浓度 *</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      class="lab-input lab-mono"
                      value="${escapeHtml(String(draft.singleItem?.stockConc ?? ''))}"
                      data-action="dilution-single-input"
                      data-field="stockConc"
                      placeholder="输入实测浓度（如 480）"
                    />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">原液单位</span>
                    <select
                      class="lab-input"
                      data-action="dilution-single-unit"
                      aria-label="原液浓度单位"
                    >
                      ${DILUTION_UNITS.map(
                        (u) =>
                          `<option value="${escapeHtml(u)}" ${(draft.singleItem?.stockUnit || 'ng/µL') === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                      ).join('')}
                    </select>
                  </label>
                </div>

                <div class="lab-inset-box" data-dilution-single-output="true">
                  ${renderSingleOutputHtml(singleResult, draft)}
                </div>
              </div>
            `
            : `
              <div class="lab-stack-md" style="margin-top: 14px;">
                <div class="lab-toolbar">
                  <div class="lab-row-inline lab-wrap">
                    <span class="lab-text-xs lab-text-muted">默认原液单位：</span>
                    <select
                      class="lab-select lab-select--compact"
                      data-action="dilution-param-select"
                      data-field="defaultStockUnit"
                      aria-label="默认原液单位"
                    >
                      ${DILUTION_UNITS.map(
                        (u) =>
                          `<option value="${escapeHtml(u)}" ${draft.defaultStockUnit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                      ).join('')}
                    </select>
                  </div>

                  <div class="lab-btn-row-tight lab-wrap">
                    <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-add-row">
                      ${iconHtml('plus', 'w-3 h-3')} 添加行
                    </button>
                    <button
                      type="button"
                      class="lab-btn ${draft.pasteOpen ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--sm"
                      data-action="dilution-toggle-paste"
                    >
                      批量粘贴 (Excel / NanoDrop)
                    </button>
                    <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="dilution-clear-rows">
                      清空表格
                    </button>
                  </div>
                </div>

                ${
                  draft.pasteOpen
                    ? `<div class="lab-inset-box lab-stack-sm">
                        <div class="lab-label-sm">粘贴多行样本浓度（支持 Tab / 逗号 / 空格分隔，如 <code>sgRNA-1&nbsp;&nbsp;500</code> 或仅填数字）</div>
                        <textarea
                          rows="4"
                          class="lab-input lab-mono"
                          data-action="dilution-paste-input"
                          placeholder="示例（每行一条）：&#10;sgRNA-1	500&#10;sgRNA-2	58&#10;sgRNA-3	0.5 mg/mL"
                        >${escapeHtml(draft.pasteText || '')}</textarea>
                        <div class="lab-btn-row-tight">
                          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="dilution-apply-paste" data-mode="replace">
                            识别并替换表格
                          </button>
                          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-apply-paste" data-mode="append">
                            追加到现有表格
                          </button>
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="dilution-toggle-paste">
                            收起
                          </button>
                        </div>
                      </div>`
                    : ''
                }

                <div class="lab-table-wrap">
                  <table class="lab-table lab-dilution-table">
                    <thead>
                      <tr>
                        <th>样本名称</th>
                        <th>原液浓度</th>
                        <th>单位</th>
                        <th class="lab-num">倍数</th>
                        <th class="lab-num">取原液 (µL)</th>
                        <th class="lab-num">加稀释液 (µL)</th>
                        <th class="lab-num">终体积 (µL)</th>
                        <th>状态与微量移液方案</th>
                        <th>删</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${(draft.rows || [])
                        .map((row, idx) => {
                          const res = batchResult.items[idx] || calculateDilutionItem(row, draft);
                          const valid = res.status !== 'invalid' && res.status !== 'insufficient';
                          return `
                            <tr>
                              <td>
                                <input
                                  type="text"
                                  class="lab-input lab-input--sm"
                                  style="min-width: 110px;"
                                  value="${escapeHtml(row.name || '')}"
                                  data-action="dilution-row-input"
                                  data-row-id="${escapeHtml(row.rowId)}"
                                  data-field="name"
                                  placeholder="Sample-${idx + 1}"
                                />
                              </td>
                              <td>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  class="lab-input lab-input--sm lab-mono"
                                  style="min-width: 88px;"
                                  value="${escapeHtml(String(row.stockConc ?? ''))}"
                                  data-action="dilution-row-input"
                                  data-row-id="${escapeHtml(row.rowId)}"
                                  data-field="stockConc"
                                  placeholder="浓度"
                                />
                              </td>
                              <td>
                                <select
                                  class="lab-input lab-input--sm"
                                  style="min-width: 86px;"
                                  data-action="dilution-row-unit"
                                  data-row-id="${escapeHtml(row.rowId)}"
                                >
                                  ${DILUTION_UNITS.map(
                                    (u) =>
                                      `<option value="${escapeHtml(u)}" ${(row.stockUnit || draft.defaultStockUnit) === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                                  ).join('')}
                                </select>
                              </td>
                              <td class="lab-num lab-mono" data-dilution-cell="factor" data-row-id="${escapeHtml(row.rowId)}">
                                ${res.dilutionFactor ? `${res.dilutionFactor}×` : '-'}
                              </td>
                              <td class="lab-num lab-mono" data-dilution-cell="stock" data-row-id="${escapeHtml(row.rowId)}">
                                ${fmtUl(res.stockUl, valid)}
                              </td>
                              <td class="lab-num lab-mono lab-text-sage">
                                <strong data-dilution-cell="diluent" data-row-id="${escapeHtml(row.rowId)}">${fmtUl(res.diluentUl, valid)}</strong>
                              </td>
                              <td class="lab-num lab-mono" data-dilution-cell="final" data-row-id="${escapeHtml(row.rowId)}">
                                ${fmtUl(res.finalUl, valid)}
                              </td>
                              <td data-dilution-cell="status" data-row-id="${escapeHtml(row.rowId)}" style="min-width: 210px;">
                                ${statusBadgeHtml(res)}
                                ${renderPlansHtml(res)}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  class="lab-btn lab-btn--ghost lab-btn--sm"
                                  data-action="dilution-del-row"
                                  data-row-id="${escapeHtml(row.rowId)}"
                                  title="删除此行"
                                >
                                  ✕
                                </button>
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>

                <div data-dilution-batch-summary="true">
                  ${renderBatchSummaryHtml(batchResult.summary, draft)}
                </div>
              </div>
            `
        }

        <div class="lab-inset-box" style="margin-top: 14px;">
          <div class="lab-grid-3" style="align-items: end;">
            <label class="lab-field">
              <span class="lab-label-sm">记录标题（保存用，留空自动生成）</span>
              <input
                type="text"
                class="lab-input lab-input--sm"
                value="${escapeHtml(draft.recordTitle || '')}"
                data-action="dilution-param-input"
                data-field="recordTitle"
                placeholder="如：sgRNA 稀释 → ${escapeHtml(String(draft.targetConc || 50))} ${escapeHtml(draft.targetUnit)}"
              />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">备注（可选）</span>
              <input
                type="text"
                class="lab-input lab-input--sm"
                value="${escapeHtml(draft.recordNotes || '')}"
                data-action="dilution-param-input"
                data-field="recordNotes"
                placeholder="如：用于第 2 批转染"
              />
            </label>
            <div class="lab-btn-row-tight lab-wrap">
              <button type="button" class="lab-btn lab-btn--primary" data-action="dilution-save-record">
                保存为记录
              </button>
              <button type="button" class="lab-btn lab-btn--secondary" data-action="dilution-export-csv">
                导出 CSV
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h3 class="lab-title-md">已保存的稀释计算记录 (${(state.dilutions || []).length})</h3>
            <p class="lab-help-text">支持载入继续调整参数、导出 Excel 兼容 CSV 或多端同步。</p>
          </div>
        </div>
        <div class="lab-stack-sm">
          ${renderSavedDilutionHistory(state)}
        </div>
      </section>
    </div>
  `;
}
