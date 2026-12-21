import { STORAGE_ZONES } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';
import { renderModalShell } from './Modal.js';

export const REAGENT_CATEGORY_META = [
  { id: 'primary_ab', label: '一抗' },
  { id: 'secondary_ab', label: '二抗' },
  { id: 'primer_sgrna', label: '引物 / sgRNA' },
  { id: 'plasmid_virus', label: '质粒 / 病毒' }
];

export const REAGENT_STOCK_META = {
  ok: { label: '充足', badge: 'sage' },
  low: { label: '偏低', badge: 'amber' },
  empty: { label: '耗尽', badge: 'danger' }
};

function catLabel(id) {
  return REAGENT_CATEGORY_META.find((c) => c.id === id)?.label || id;
}

export function renderReagentInventory(state) {
  const all = Array.isArray(state.reagents) ? state.reagents : [];
  const catFilter = state.reagentCategoryFilter || 'all';
  const stockFilter = state.reagentStockFilter || 'all';
  const query = String(state.reagentSearchQuery || '').trim().toLowerCase();

  const filtered = all.filter((r) => {
    if (catFilter !== 'all' && r.category !== catFilter) return false;
    if (stockFilter !== 'all' && r.stockStatus !== stockFilter) return false;
    if (query) {
      const hay = `${r.name} ${r.targetProtein || ''} ${r.brand || ''} ${r.catalogNo || ''} ${r.hostSpecies || ''} ${r.dilution || ''} ${r.sequence || ''} ${r.locationNote || ''} ${r.notes || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (all.length === 0) {
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('vial', 'w-5 h-5')}</div>
        <div class="lab-title-md">抗体与试剂库为空</div>
        <p class="lab-help-text" style="max-width: 460px; margin: 6px auto 16px;">
          统一记录一抗、二抗、引物/sgRNA 与质粒/病毒的货号、分子量、稀释比与存放位置；录入的一抗可在 WB 规划页一键带入。
        </p>
        <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-reagent-modal">
          ${iconHtml('plus', 'w-4 h-4')}
          <span>录入抗体 / 试剂</span>
        </button>
      </div>
    `;
  }

  return `
    <div class="lab-stack-lg">
      <div class="lab-toolbar lab-wrap">
        <div class="lab-pill-group">
          <button type="button" class="lab-pill ${catFilter === 'all' ? 'is-active' : ''}" data-action="reagent-set-cat" data-category="all">全部 (${all.length})</button>
          ${REAGENT_CATEGORY_META.map((c) => {
            const cnt = all.filter((r) => r.category === c.id).length;
            return `<button type="button" class="lab-pill ${catFilter === c.id ? 'is-active' : ''}" data-action="reagent-set-cat" data-category="${escapeHtml(c.id)}">${escapeHtml(c.label)} (${cnt})</button>`;
          }).join('')}
        </div>
        <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-reagent-modal">
          ${iconHtml('plus', 'w-3 h-3')}
          <span>录入抗体 / 试剂</span>
        </button>
      </div>

      <div class="lab-row-between lab-wrap">
        <div class="lab-search-box" style="flex: 1; min-width: 220px;">
          ${iconHtml('search', 'w-4 h-4')}
          <input
            type="search"
            class="lab-input"
            placeholder="搜索名称 / 靶点 / 货号 / 稀释比 / 序列…"
            value="${escapeHtml(state.reagentSearchQuery || '')}"
            data-action="reagent-search"
          />
        </div>
        <div class="lab-pill-group">
          <button type="button" class="lab-pill ${stockFilter === 'all' ? 'is-active' : ''}" data-action="reagent-set-stock" data-stock="all">全部状态</button>
          <button type="button" class="lab-pill ${stockFilter === 'ok' ? 'is-active' : ''}" data-action="reagent-set-stock" data-stock="ok">充足</button>
          <button type="button" class="lab-pill ${stockFilter === 'low' ? 'is-active' : ''}" data-action="reagent-set-stock" data-stock="low">偏低</button>
          <button type="button" class="lab-pill ${stockFilter === 'empty' ? 'is-active' : ''}" data-action="reagent-set-stock" data-stock="empty">耗尽</button>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="lab-card lab-empty-inline">当前筛选条件下无匹配抗体或试剂</div>`
          : `<div class="lab-reagent-grid">
              ${filtered
                .map((r) => {
                  const st = REAGENT_STOCK_META[r.stockStatus] || REAGENT_STOCK_META.ok;
                  const linkedBox = r.linkedBoxId
                    ? (state.biobank || []).find((b) => b.boxId === r.linkedBoxId)
                    : null;
                  return `
                    <article class="lab-card lab-stack-sm">
                      <div class="lab-row-between lab-wrap">
                        <div class="lab-row-inline lab-wrap">
                          <span class="lab-badge lab-badge--info">${escapeHtml(catLabel(r.category))}</span>
                          <span class="lab-title-sm">${escapeHtml(r.name)}</span>
                        </div>
                        <button
                          type="button"
                          class="lab-badge lab-badge--${st.badge}"
                          style="cursor: pointer;"
                          data-action="reagent-cycle-stock"
                          data-reagent-id="${escapeHtml(r.reagentId)}"
                          title="点击切换余量状态"
                        >${escapeHtml(st.label)}</button>
                      </div>

                      <div class="lab-reagent-meta lab-text-xs lab-text-secondary">
                        ${r.targetProtein ? `<span>靶点：<strong>${escapeHtml(r.targetProtein)}</strong></span>` : ''}
                        ${r.expectedKda ? `<span class="lab-mono">${r.expectedKda} kDa</span>` : ''}
                        ${r.hostSpecies ? `<span>宿主：${escapeHtml(r.hostSpecies)}</span>` : ''}
                        ${r.brand || r.catalogNo ? `<span class="lab-mono">${escapeHtml([r.brand, r.catalogNo].filter(Boolean).join(' '))}</span>` : ''}
                        ${r.dilution ? `<span class="lab-mono">稀释比：${escapeHtml(r.dilution)}</span>` : ''}
                        ${r.concentration ? `<span class="lab-mono">浓度：${escapeHtml(r.concentration)}</span>` : ''}
                        ${r.primerEfficiency ? `<span class="lab-mono">E=${escapeHtml(String(r.primerEfficiency))}%</span>` : ''}
                      </div>

                      ${r.sequence ? `<div class="lab-inset-box lab-mono lab-text-xs" style="word-break: break-all;">${escapeHtml(r.sequence)}</div>` : ''}

                      <div class="lab-row-between lab-wrap">
                        <div class="lab-row-inline lab-wrap">
                          <span class="lab-chip lab-mono">${escapeHtml(r.storageZone || '-20℃')}${r.locationNote ? ` · ${escapeHtml(r.locationNote)}` : ''}</span>
                          ${
                            linkedBox
                              ? `<button type="button" class="lab-chip lab-chip--sage lab-chip--clickable" data-action="jump-cryo" data-box-id="${escapeHtml(linkedBox.boxId)}" data-coord="${escapeHtml(r.linkedCoord || 'A1')}">${escapeHtml(linkedBox.name)}${r.linkedCoord ? ` (${escapeHtml(r.linkedCoord)})` : ''}</button>`
                              : ''
                          }
                        </div>
                        <div class="lab-btn-row-tight">
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="open-edit-reagent-modal" data-reagent-id="${escapeHtml(r.reagentId)}">编辑</button>
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="confirm-delete"
                            data-entity-type="reagents"
                            data-entity-id="${escapeHtml(r.reagentId)}"
                            data-label="${escapeHtml(r.name)}"
                          >删</button>
                        </div>
                      </div>
                    </article>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `;
}

export function renderReagentModal(state) {
  const modal = state.modal;
  if (!modal || (modal.type !== 'new-reagent' && modal.type !== 'edit-reagent')) return '';
  const isEdit = modal.type === 'edit-reagent';
  const existing = isEdit ? (state.reagents || []).find((r) => r.reagentId === modal.reagentId) : null;
  if (isEdit && !existing) return '';

  return renderModalShell({
    title: isEdit ? `编辑抗体 / 试剂 · ${existing.name}` : '录入抗体 / 试剂',
    subtitle: '零预设空白录入；一抗记录靶点与 kDa 后可直接在 WB 规划中一键带入',
    bodyHtml: `
      <form id="reagent-form" data-form="${isEdit ? 'edit-reagent' : 'new-reagent'}" ${isEdit ? `data-reagent-id="${escapeHtml(existing.reagentId)}"` : ''} class="lab-stack-md">
        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-label-sm">名称 *</span>
            <input type="text" name="name" class="lab-input" value="${escapeHtml(existing?.name || '')}" placeholder="如：p-ERK1/2 一抗 / sgRNA-F" required />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">类别 *</span>
            <select name="category" class="lab-input">
              ${REAGENT_CATEGORY_META.map(
                (c) => `<option value="${escapeHtml(c.id)}" ${(existing?.category || 'primary_ab') === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
              ).join('')}
            </select>
          </label>
        </div>

        <div class="lab-grid-3">
          <label class="lab-field">
            <span class="lab-label-sm">靶点蛋白 (WB 联动)</span>
            <input type="text" name="targetProtein" class="lab-input" value="${escapeHtml(existing?.targetProtein || '')}" placeholder="如：p-ERK1/2" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">分子量 (kDa)</span>
            <input type="number" name="expectedKda" class="lab-input lab-mono" min="1" max="500" step="0.5" value="${existing?.expectedKda ?? ''}" placeholder="如：42" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">宿主种属</span>
            <input type="text" name="hostSpecies" class="lab-input" value="${escapeHtml(existing?.hostSpecies || '')}" placeholder="如：Rabbit / Mouse" />
          </label>
        </div>

        <div class="lab-grid-3">
          <label class="lab-field">
            <span class="lab-label-sm">品牌</span>
            <input type="text" name="brand" class="lab-input" value="${escapeHtml(existing?.brand || '')}" placeholder="如：CST / Abcam" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">货号</span>
            <input type="text" name="catalogNo" class="lab-input lab-mono" value="${escapeHtml(existing?.catalogNo || '')}" placeholder="如：#4370" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">推荐稀释比</span>
            <input type="text" name="dilution" class="lab-input lab-mono" value="${escapeHtml(existing?.dilution || '')}" placeholder="如：1:1000" />
          </label>
        </div>

        <div class="lab-grid-3">
          <label class="lab-field">
            <span class="lab-label-sm">浓度 / 规格（可选）</span>
            <input type="text" name="concentration" class="lab-input lab-mono" value="${escapeHtml(existing?.concentration || '')}" placeholder="如：100 µM / 100 µL" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">引物 / sgRNA 序列（可选）</span>
            <input type="text" name="sequence" class="lab-input lab-mono" value="${escapeHtml(existing?.sequence || '')}" placeholder="5' → 3'" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">扩增效率 E%（qPCR 可选）</span>
            <input type="number" name="primerEfficiency" class="lab-input lab-mono" min="50" max="130" step="0.1" value="${existing?.primerEfficiency ?? ''}" placeholder="如：98.5" />
          </label>
        </div>

        <div class="lab-grid-3">
          <label class="lab-field">
            <span class="lab-label-sm">保存温区</span>
            <select name="storageZone" class="lab-input">
              ${STORAGE_ZONES.map(
                (z) => `<option value="${escapeHtml(z)}" ${(existing?.storageZone || '-20℃') === z ? 'selected' : ''}>${escapeHtml(z === 'LN2' ? '液氮罐 (LN2)' : z)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">位置说明</span>
            <input type="text" name="locationNote" class="lab-input" value="${escapeHtml(existing?.locationNote || '')}" placeholder="如：2号门架白盒" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">余量状态</span>
            <select name="stockStatus" class="lab-input">
              <option value="ok" ${(existing?.stockStatus || 'ok') === 'ok' ? 'selected' : ''}>充足</option>
              <option value="low" ${existing?.stockStatus === 'low' ? 'selected' : ''}>偏低</option>
              <option value="empty" ${existing?.stockStatus === 'empty' ? 'selected' : ''}>耗尽</option>
            </select>
          </label>
        </div>

        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-label-sm">关联冻存盒（可选）</span>
            <select name="linkedBoxId" class="lab-input">
              <option value="">不关联</option>
              ${(state.biobank || [])
                .map((b) => `<option value="${escapeHtml(b.boxId)}" ${existing?.linkedBoxId === b.boxId ? 'selected' : ''}>${escapeHtml(b.name)}</option>`)
                .join('')}
            </select>
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">槽位坐标（可选）</span>
            <input type="text" name="linkedCoord" class="lab-input lab-mono" value="${escapeHtml(existing?.linkedCoord || '')}" placeholder="如：A3" />
          </label>
        </div>

        <label class="lab-field">
          <span class="lab-label-sm">备注</span>
          <input type="text" name="notes" class="lab-input" value="${escapeHtml(existing?.notes || '')}" placeholder="可选：分装次数、验证种属等" />
        </label>
      </form>
    `,
    footerHtml: `
      <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
      <button type="submit" form="reagent-form" class="lab-btn lab-btn--primary">保存</button>
    `
  });
}
