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
    inputMode: 'single', // 'single' (simplified default) | 'batch'
    calcMode: 'fixed_final', // 'fixed_final' | 'fixed_stock'
    planView: 'auto', // 'auto' | 'one_step' | 'two_step'
    advancedOpen: false,
    historyOpen: false,
    targetConc: 50,
    targetUnit: 'ng/µL',
    fixedStockUl: 1,
    fixedFinalUl: 20,
    minPipetteUl: 1,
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
    return `<span class="lab-badge lab-badge--sage">一步直接移液</span>`;
  }
  if (res.status === 'micro_warning') {
    return `<span class="lab-badge lab-badge--amber">${res.recommendedPlan === 'two_step' ? '推荐两步稀释' : '微量移液提醒'}</span>`;
  }
  if (res.status === 'volume_warning') {
    return `<span class="lab-badge lab-badge--amber">推荐两步（防超体积）</span>`;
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
  if (res.twoStepPlan && (res.recommendedPlan === 'two_step' || res.warnings?.length)) {
    parts.push(`<div class="lab-dilution-plan-item">${escapeHtml(res.twoStepPlan.summary)}</div>`);
  }
  return parts.join('');
}

function renderSingleOutputHtml(res, draft) {
  const valid = res.status !== 'invalid' && res.status !== 'insufficient';
  const badge = statusBadgeHtml(res);
  const diluentLabel = draft.diluentName || '稀释液';
  const hasTwoStep = Boolean(valid && res.twoStepPlan);
  const recommended = res.recommendedPlan === 'two_step' && hasTwoStep ? 'two_step' : 'one_step';
  const requested = draft.planView || 'auto';
  const activeView =
    !hasTwoStep
      ? 'one_step'
      : requested === 'one_step' || requested === 'two_step'
        ? requested
        : recommended;

  const switcherHtml = hasTwoStep
    ? `<div class="lab-pill-group lab-pill-group--segmented">
        <button type="button" class="lab-pill ${activeView === 'one_step' ? 'is-active' : ''}" data-action="dilution-set-plan-view" data-plan-view="one_step">
          一步稀释${recommended === 'one_step' ? ' (推荐)' : ''}
        </button>
        <button type="button" class="lab-pill ${activeView === 'two_step' ? 'is-active' : ''}" data-action="dilution-set-plan-view" data-plan-view="two_step">
          两步稀释${recommended === 'two_step' ? ' (推荐)' : ''}
        </button>
      </div>`
    : '';

  if (!valid) {
    return `
      <div class="lab-dilution-result-card">
        <div class="lab-row-between lab-wrap">
          <div class="lab-row-inline lab-wrap">
            ${badge}
            <span class="lab-text-sm lab-text-muted">${escapeHtml(res.error || '请输入初始浓度和目标终浓度，立即得出移液方案')}</span>
          </div>
          ${res.mwDa && hasCrossFamilyUnits(draft) ? `<span class="lab-text-xs lab-mono lab-text-muted">分子量 ${(res.mwDa / 1000).toFixed(2)} kDa</span>` : ''}
        </div>
      </div>
    `;
  }

  const headerHtml = `
    <div class="lab-row-between lab-wrap" style="gap: 8px; margin-bottom: 12px;">
      <div class="lab-row-inline lab-wrap">
        ${badge}
        <span class="lab-badge lab-badge--neutral lab-mono">总稀释 ${res.dilutionFactor}×</span>
        ${res.stockUnit !== res.targetUnit ? `<span class="lab-text-xs lab-mono lab-text-muted">折合 ${res.stockInTargetUnit} ${escapeHtml(res.targetUnit)}</span>` : ''}
      </div>
      ${switcherHtml}
    </div>
  `;

  if (activeView === 'two_step' && res.twoStepPlan) {
    const tp = res.twoStepPlan;
    return `
      <div class="lab-dilution-result-card is-recommended">
        ${headerHtml}
        <div class="lab-text-xs lab-text-muted" style="margin-bottom: 8px;">
          ${res.warnings?.length ? `${escapeHtml(res.warnings.join('；'))}。自动拆分为两步好移液方案：` : '已为您生成好移液的两步中间稀释方案：'}
        </div>
        <div class="lab-dilution-step-flow">
          <div class="lab-dilution-step-card">
            <div class="lab-dilution-step-badge">① 配制中间液 · ${tp.step1Factor}×（${tp.intermediateConc} ${escapeHtml(tp.intermediateUnit)}）</div>
            <div class="lab-text-sm">取原液 <strong class="lab-mono">${tp.step1.stockUl.toFixed(1)} µL</strong></div>
            <div class="lab-text-sm">加 ${escapeHtml(diluentLabel)} <strong class="lab-mono lab-text-sage">${tp.step1.diluentUl.toFixed(1)} µL</strong></div>
            <div class="lab-text-xs lab-text-muted lab-mono">中间液终体积：${tp.step1.finalUl.toFixed(1)} µL</div>
          </div>
          <div class="lab-dilution-step-card">
            <div class="lab-dilution-step-badge">② 配制工作液 · ${tp.step2Factor}×（${draft.targetConc} ${escapeHtml(draft.targetUnit)}）</div>
            <div class="lab-text-sm">取 ① 中间液 <strong class="lab-mono">${tp.step2.intermediateUl.toFixed(1)} µL</strong></div>
            <div class="lab-text-sm">加 ${escapeHtml(diluentLabel)} <strong class="lab-mono lab-text-sage">${tp.step2.diluentUl.toFixed(1)} µL</strong></div>
            <div class="lab-text-xs lab-text-muted lab-mono">工作液终体积：${tp.step2.finalUl.toFixed(1)} µL</div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="lab-dilution-result-card ${recommended === 'one_step' ? 'is-recommended' : ''}">
      ${headerHtml}
      <div class="lab-dilution-metric-grid">
        <div class="lab-dilution-metric">
          <span class="lab-label-sm">取原液 (µL)</span>
          <strong class="lab-mono lab-dilution-metric-val">${fmtUl(res.stockUl, true)}</strong>
        </div>
        <div class="lab-dilution-metric is-sage">
          <span class="lab-label-sm">加 ${escapeHtml(diluentLabel)} (µL)</span>
          <strong class="lab-mono lab-dilution-metric-val lab-text-sage">${fmtUl(res.diluentUl, true)}</strong>
        </div>
        <div class="lab-dilution-metric">
          <span class="lab-label-sm">终体积 (µL)</span>
          <strong class="lab-mono lab-dilution-metric-val">${fmtUl(res.finalUl, true)}</strong>
        </div>
        <div class="lab-dilution-metric">
          <span class="lab-label-sm">稀释倍数</span>
          <strong class="lab-mono lab-dilution-metric-val">${res.dilutionFactor}×</strong>
        </div>
      </div>
      ${
        res.warnings?.length || res.enlargedPlan
          ? `<div class="lab-dilution-plan-box" style="margin-top: 10px;">
              ${res.warnings?.length ? `<div class="lab-text-xs lab-text-amber">${escapeHtml(res.warnings.join('；'))}</div>` : ''}
              ${res.enlargedPlan ? `<div class="lab-dilution-plan-item">${escapeHtml(res.enlargedPlan.summary)}</div>` : ''}
              ${hasTwoStep ? `<button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" style="margin-top: 4px;" data-action="dilution-set-plan-view" data-plan-view="two_step">查看两步中间稀释方案 →</button>` : ''}
            </div>`
          : res.dilutionFactor === 1
            ? `<div class="lab-text-xs lab-text-sage" style="margin-top: 10px;">${escapeHtml(res.suggestionText)}</div>`
            : `<div class="lab-text-xs lab-text-sage" style="margin-top: 10px;">各项移液量均 ≥ ${draft.minPipetteUl} µL，可直接按上述一步移液配制。</div>`
      }
    </div>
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
    return `<div class="lab-empty-inline">暂无已保存的稀释记录，计算完成后可点击「保存记录」归档。</div>`;
  }

  return list
    .map((rec) => {
      const isExpanded = (state.expandedDilutionIds || []).includes(rec.dilutionId);
      const okCount = (rec.items || []).filter((i) => i.status === 'ok').length;
      const warnCount = (rec.items || []).filter((i) => i.status === 'micro_warning' || i.status === 'volume_warning').length;
      const modeText = rec.calcMode === 'fixed_final' ? `终体积 ${rec.fixedFinalUl} µL` : `取原液 ${rec.fixedStockUl} µL`;
      return `
        <article class="lab-audit-card">
          <div class="lab-row-between lab-wrap">
            <div>
              <div class="lab-row-inline lab-wrap">
                <span class="lab-text-strong">${escapeHtml(rec.title)}</span>
                <span class="lab-badge lab-badge--sage lab-mono">目标 ${rec.targetConc} ${escapeHtml(rec.targetUnit)}</span>
                <span class="lab-badge lab-badge--neutral">${escapeHtml(modeText)}</span>
                <span class="lab-badge lab-badge--neutral">${(rec.items || []).length} 条${warnCount ? ` · ${warnCount} 提醒` : ` · ${okCount} 正常`}</span>
              </div>
              <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">
                保存于 ${escapeHtml(formatIsoShort(rec.createdAt))} · 稀释液：${escapeHtml(rec.diluentName || 'Nuclease-free Water')}
                ${rec.notes ? ` · 备注：${escapeHtml(rec.notes)}` : ''}
              </div>
            </div>

            <div class="lab-btn-row-tight lab-wrap">
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="dilution-toggle-record" data-dilution-id="${escapeHtml(rec.dilutionId)}">
                ${isExpanded ? '收起明细' : '查看明细'}
              </button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-load-record" data-dilution-id="${escapeHtml(rec.dilutionId)}">
                载入
              </button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-export-record-csv" data-dilution-id="${escapeHtml(rec.dilutionId)}">
                导出 CSV
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--danger-soft lab-btn--sm"
                data-action="confirm-delete"
                data-entity-type="dilutions"
                data-entity-id="${escapeHtml(rec.dilutionId)}"
                data-label="稀释记录「${escapeHtml(rec.title)}」"
              >删除</button>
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

function renderAdvancedSettingsHtml(draft, mwDa, activePreset, crossFamily) {
  const shouldOpen = Boolean(draft.advancedOpen || crossFamily);
  return `
    <details class="lab-dilution-advanced" ${shouldOpen ? 'open' : ''}>
      <summary data-action="dilution-toggle-advanced">高级选项（最小移液量 / 固定原液取样 / 稀释液 / 分子量换算）</summary>
      <div class="lab-stack-sm">
        <div class="lab-grid-3">
          <label class="lab-field">
            <span class="lab-label-sm">计算基准</span>
            <div class="lab-pill-group lab-pill-group--segmented">
              <button type="button" class="lab-pill ${draft.calcMode === 'fixed_final' ? 'is-active' : ''}" data-action="dilution-set-calc-mode" data-mode="fixed_final">固定终体积</button>
              <button type="button" class="lab-pill ${draft.calcMode === 'fixed_stock' ? 'is-active' : ''}" data-action="dilution-set-calc-mode" data-mode="fixed_stock">固定原液量</button>
            </div>
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">最小可移液量 (µL)</span>
            <input type="number" step="0.1" min="0.1" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(String(draft.minPipetteUl ?? 1))}" data-action="dilution-param-input" data-field="minPipetteUl" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">稀释液名称</span>
            <input type="text" class="lab-input lab-input--sm" value="${escapeHtml(draft.diluentName || 'Nuclease-free Water')}" data-action="dilution-param-input" data-field="diluentName" placeholder="如：Nuclease-free Water" />
          </label>
        </div>

        <div class="lab-grid-3">
          ${
            draft.inputMode === 'single'
              ? `<label class="lab-field">
                  <span class="lab-label-sm">样本名称（保存记录用）</span>
                  <input type="text" class="lab-input lab-input--sm" value="${escapeHtml(draft.singleItem?.name || '')}" data-action="dilution-single-input" data-field="name" placeholder="如：Sample-1" />
                </label>`
              : `<label class="lab-field">
                  <span class="lab-label-sm">记录标题（选填）</span>
                  <input type="text" class="lab-input lab-input--sm" value="${escapeHtml(draft.recordTitle || '')}" data-action="dilution-param-input" data-field="recordTitle" placeholder="如：批次稀释计划" />
                </label>`
          }
          <label class="lab-field">
            <span class="lab-label-sm">跨量纲分子类型</span>
            <select class="lab-input lab-input--sm" data-action="dilution-param-select" data-field="moleculeType">
              ${MOLECULE_PRESETS.map(
                (p) => `<option value="${escapeHtml(p.id)}" ${draft.moleculeType === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
              ).join('')}
            </select>
          </label>
          ${
            draft.moleculeType === 'custom'
              ? `<label class="lab-field">
                  <span class="lab-label-sm">分子量 (kDa)</span>
                  <input type="number" step="any" min="0.1" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(String(draft.customMwKda ?? 160))}" data-action="dilution-param-input" data-field="customMwKda" />
                </label>`
              : `<label class="lab-field">
                  <span class="lab-label-sm">序列长度 (${escapeHtml(activePreset.unitLabel)})</span>
                  <input type="number" step="1" min="1" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(String(draft.lengthNt ?? activePreset.defaultLength))}" data-action="dilution-param-input" data-field="lengthNt" />
                </label>`
          }
        </div>

        <div class="lab-row-between lab-wrap">
          <span class="lab-text-xs lab-mono lab-text-sage" data-dilution-mw-display="true">
            ${mwDa ? `估算分子量：${(mwDa / 1000).toFixed(2)} kDa (${mwDa} Da)` : '请填写有效长度 / 分子量'}
          </span>
          ${crossFamily ? `<span class="lab-badge lab-badge--sage">质量↔摩尔跨单位换算已激活</span>` : ''}
        </div>
      </div>
    </details>
  `;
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
    draft.inputMode === 'single' ? calculateDilutionItem(draft.singleItem || {}, draft) : null;
  const batchResult =
    draft.inputMode === 'batch' ? calculateBatchDilution({ ...draft, items: draft.rows || [] }) : null;
  const savedCount = (state.dilutions || []).length;

  return `
    <div class="lab-stack-md">
      <section class="lab-card lab-stack-md">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h2 class="lab-title-md">稀释计算器</h2>
            <p class="lab-help-text">输入初始浓度、目标浓度和体积（默认 µL），自动判断一步直接稀释或两步中间稀释。</p>
          </div>
          <div class="lab-pill-group lab-pill-group--segmented">
            <button type="button" class="lab-pill ${draft.inputMode === 'single' ? 'is-active' : ''}" data-action="dilution-set-input-mode" data-mode="single">
              单条快速计算
            </button>
            <button type="button" class="lab-pill ${draft.inputMode === 'batch' ? 'is-active' : ''}" data-action="dilution-set-input-mode" data-mode="batch">
              批量多管
            </button>
          </div>
        </div>

        ${
          draft.inputMode === 'single'
            ? `
              <div class="lab-dilution-simple-grid">
                <label class="lab-field">
                  <span class="lab-label-sm">初始浓度 (C₁) *</span>
                  <div class="lab-dilution-unit-pair">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      class="lab-input lab-mono"
                      value="${escapeHtml(String(draft.singleItem?.stockConc ?? ''))}"
                      data-action="dilution-single-input"
                      data-field="stockConc"
                      placeholder="例如：5000"
                    />
                    <select class="lab-select lab-select--compact" data-action="dilution-single-unit" aria-label="初始浓度单位">
                      ${DILUTION_UNITS.map(
                        (u) => `<option value="${escapeHtml(u)}" ${(draft.singleItem?.stockUnit || 'ng/µL') === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                      ).join('')}
                    </select>
                  </div>
                </label>

                <label class="lab-field">
                  <span class="lab-label-sm">目标终浓度 (C₂) *</span>
                  <div class="lab-dilution-unit-pair">
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      class="lab-input lab-mono"
                      value="${escapeHtml(String(draft.targetConc ?? 50))}"
                      data-action="dilution-param-input"
                      data-field="targetConc"
                      placeholder="例如：50"
                    />
                    <select class="lab-select lab-select--compact" data-action="dilution-param-select" data-field="targetUnit" aria-label="目标浓度单位">
                      ${DILUTION_UNITS.map(
                        (u) => `<option value="${escapeHtml(u)}" ${draft.targetUnit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                      ).join('')}
                    </select>
                  </div>
                </label>

                <div class="lab-field">
                  ${
                    draft.calcMode === 'fixed_stock'
                      ? `<label class="lab-field">
                          <span class="lab-label-sm">固定原液取样量 (µL)</span>
                          <input type="number" step="0.1" min="0.1" class="lab-input lab-mono" value="${escapeHtml(String(draft.fixedStockUl ?? 1))}" data-action="dilution-param-input" data-field="fixedStockUl" />
                        </label>`
                      : `<label class="lab-field">
                          <span class="lab-label-sm">目标终体积 (V₂, µL)</span>
                          <input type="number" step="0.5" min="0.5" class="lab-input lab-mono" value="${escapeHtml(String(draft.fixedFinalUl ?? 20))}" data-action="dilution-param-input" data-field="fixedFinalUl" />
                        </label>
                        <div class="lab-pill-group" style="margin-top: 2px;">
                          ${[10, 20, 50, 100]
                            .map(
                              (v) => `<button type="button" class="lab-pill ${Number(draft.fixedFinalUl) === v ? 'is-active' : ''}" data-action="dilution-quick-vol" data-volume="${v}">${v} µL</button>`
                            )
                            .join('')}
                        </div>`
                  }
                </div>
              </div>

              <div data-dilution-single-output="true">
                ${renderSingleOutputHtml(singleResult, draft)}
              </div>
            `
            : `
              <div class="lab-stack-sm">
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">目标终浓度 (C₂) *</span>
                    <div class="lab-dilution-unit-pair">
                      <input type="number" step="any" min="0.0001" class="lab-input lab-mono" value="${escapeHtml(String(draft.targetConc ?? 50))}" data-action="dilution-param-input" data-field="targetConc" />
                      <select class="lab-select lab-select--compact" data-action="dilution-param-select" data-field="targetUnit" aria-label="目标浓度单位">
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
                          <input type="number" step="0.1" min="0.1" class="lab-input lab-mono" value="${escapeHtml(String(draft.fixedStockUl ?? 1))}" data-action="dilution-param-input" data-field="fixedStockUl" />
                        </label>`
                      : `<label class="lab-field">
                          <span class="lab-label-sm">目标终体积 (µL)</span>
                          <input type="number" step="0.5" min="0.5" class="lab-input lab-mono" value="${escapeHtml(String(draft.fixedFinalUl ?? 20))}" data-action="dilution-param-input" data-field="fixedFinalUl" />
                        </label>`
                  }
                  <label class="lab-field">
                    <span class="lab-label-sm">默认原液单位</span>
                    <select class="lab-select" data-action="dilution-param-select" data-field="defaultStockUnit" aria-label="默认原液单位">
                      ${DILUTION_UNITS.map(
                        (u) => `<option value="${escapeHtml(u)}" ${draft.defaultStockUnit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                      ).join('')}
                    </select>
                  </label>
                </div>

                <div class="lab-toolbar">
                  <div class="lab-btn-row-tight lab-wrap">
                    <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-add-row">
                      ${iconHtml('plus', 'w-3 h-3')} 添加行
                    </button>
                    <button type="button" class="lab-btn ${draft.pasteOpen ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--sm" data-action="dilution-toggle-paste">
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
                        <div class="lab-label-sm">粘贴多行样本浓度（支持 Tab / 逗号 / 空格分隔，如 <code>Sample-1&nbsp;&nbsp;500</code>）</div>
                        <textarea rows="4" class="lab-input lab-mono" data-action="dilution-paste-input" placeholder="示例（每行一条）：&#10;Sample-1	500&#10;Sample-2	58&#10;Sample-3	0.5 mg/mL">${escapeHtml(draft.pasteText || '')}</textarea>
                        <div class="lab-btn-row-tight">
                          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="dilution-apply-paste" data-mode="replace">识别并替换表格</button>
                          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-apply-paste" data-mode="append">追加到现有表格</button>
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="dilution-toggle-paste">收起</button>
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
                        <th>状态与建议方案</th>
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
                              <td><input type="text" class="lab-input lab-input--sm" style="min-width: 100px;" value="${escapeHtml(row.name || '')}" data-action="dilution-row-input" data-field="name" data-row-id="${escapeHtml(row.rowId)}" /></td>
                              <td><input type="number" step="any" min="0" class="lab-input lab-input--sm lab-mono" style="min-width: 82px;" value="${escapeHtml(String(row.stockConc ?? ''))}" data-action="dilution-row-input" data-field="stockConc" data-row-id="${escapeHtml(row.rowId)}" placeholder="浓度" /></td>
                              <td>
                                <select class="lab-input lab-input--sm" data-action="dilution-row-unit" data-row-id="${escapeHtml(row.rowId)}">
                                  ${DILUTION_UNITS.map(
                                    (u) => `<option value="${escapeHtml(u)}" ${(row.stockUnit || draft.defaultStockUnit) === u ? 'selected' : ''}>${escapeHtml(u)}</option>`
                                  ).join('')}
                                </select>
                              </td>
                              <td class="lab-num lab-mono" data-dilution-cell="factor" data-row-id="${escapeHtml(row.rowId)}">${res.dilutionFactor ? `${res.dilutionFactor}×` : '-'}</td>
                              <td class="lab-num lab-mono" data-dilution-cell="stock" data-row-id="${escapeHtml(row.rowId)}">${fmtUl(res.stockUl, valid)}</td>
                              <td class="lab-num lab-mono lab-text-sage"><strong data-dilution-cell="diluent" data-row-id="${escapeHtml(row.rowId)}">${fmtUl(res.diluentUl, valid)}</strong></td>
                              <td class="lab-num lab-mono" data-dilution-cell="final" data-row-id="${escapeHtml(row.rowId)}">${fmtUl(res.finalUl, valid)}</td>
                              <td data-dilution-cell="status" data-row-id="${escapeHtml(row.rowId)}" style="min-width: 200px;">${statusBadgeHtml(res)}${renderPlansHtml(res)}</td>
                              <td><button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="dilution-del-row" data-row-id="${escapeHtml(row.rowId)}">删</button></td>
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

        ${renderAdvancedSettingsHtml(draft, mwDa, activePreset, crossFamily)}

        <div class="lab-row-between lab-wrap">
          <span class="lab-text-xs lab-text-muted">需要归档留存时可保存记录或导出 CSV。</span>
          <div class="lab-btn-row-tight lab-wrap">
            <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="dilution-save-record">保存记录</button>
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="dilution-export-csv">导出 CSV</button>
          </div>
        </div>
      </section>

      <details class="lab-dilution-advanced" ${draft.historyOpen ? 'open' : ''}>
        <summary data-action="dilution-toggle-history">已保存的稀释计算记录 (${savedCount})</summary>
        <div class="lab-stack-sm" style="margin-top: 8px;">
          ${renderSavedDilutionHistory(state)}
        </div>
      </details>
    </div>
  `;
}
