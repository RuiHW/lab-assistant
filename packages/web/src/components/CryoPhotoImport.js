import { STORAGE_ZONES, formatCoord, rowIndexToLabel } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { sortCoordsNaturally } from '../utils/cryo-batch.js';
import { VISION_PROVIDER_PRESETS, isVisionConfigured, loadVisionConfig } from '../utils/vision-ai.js';
import { iconHtml } from './Icons.js';
import { renderModalShell } from './Modal.js';

let cryoPhotoDraft = null;

export function createDefaultCryoPhotoDraft({ mode = 'new', targetBox = null } = {}) {
  return {
    mode: mode === 'append' && targetBox ? 'append' : 'new',
    targetBoxId: targetBox?.boxId || '',
    imageDataUrl: '',
    base64Jpeg: '',
    imageName: '',
    imageWidth: 0,
    imageHeight: 0,
    recognizing: false,
    error: '',
    photoZoomed: false,
    manualStage: false,
    showAiConfig: false,
    boxName: targetBox?.name || '',
    storageZone: targetBox?.storageZone || '-80℃',
    freezerName: targetBox?.freezerName || '',
    shelfRack: targetBox?.shelfRack || '',
    rows: Number(targetBox?.rows || 9),
    cols: Number(targetBox?.cols || 9),
    defaultTissueType: '冻存样本',
    mergeStrategy: 'fill_empty',
    notes: '',
    slots: {},
    selectedCoord: 'A1',
    viewTab: 'grid', // 'grid' | 'table'
    findText: '',
    replaceText: '',
    batchTissueType: '',
    recognizedCount: 0,
    usedAi: false
  };
}

export function getCryoPhotoDraft() {
  if (!cryoPhotoDraft) cryoPhotoDraft = createDefaultCryoPhotoDraft();
  return cryoPhotoDraft;
}

export function setCryoPhotoDraft(patch = {}) {
  cryoPhotoDraft = { ...getCryoPhotoDraft(), ...patch };
  return cryoPhotoDraft;
}

export function resetCryoPhotoDraft(options = {}) {
  cryoPhotoDraft = createDefaultCryoPhotoDraft(options);
  return cryoPhotoDraft;
}

export function renderCryoPhotoModal(state) {
  const modal = state.modal;
  if (!modal || modal.type !== 'cryo-photo-import') return '';

  const draft = getCryoPhotoDraft();
  const visionCfg = loadVisionConfig();
  const aiReady = isVisionConfigured(visionCfg);
  const slotEntries = Object.values(draft.slots || {}).filter(
    (s) => s && (s.label || s.tissueType || s.animalId)
  );
  const lowConfCount = slotEntries.filter((s) => Number(s.confidence ?? 1) < 0.75).length;
  const rows = Math.max(1, Math.min(16, Number.parseInt(draft.rows, 10) || 9));
  const cols = Math.max(1, Math.min(24, Number.parseInt(draft.cols, 10) || 9));
  const selectedCoord = draft.selectedCoord || 'A1';
  const selectedSlot = draft.slots?.[selectedCoord] || { coord: selectedCoord, label: '', animalId: '', tissueType: '', notes: '', confidence: 1 };
  const targetBox = draft.mode === 'append'
    ? (state.biobank || []).find((b) => b.boxId === draft.targetBoxId) || null
    : null;

  const miniGridHtml = (() => {
    const colStyle = `--mini-cols: ${cols};`;
    let html = `<div class="lab-cryo-mini-scroll"><div class="lab-cryo-mini-grid" style="${colStyle}">`;
    html += `<div class="lab-cryo-mini-head"></div>`;
    for (let c = 0; c < cols; c += 1) {
      html += `<div class="lab-cryo-mini-head">${c + 1}</div>`;
    }
    for (let r = 0; r < rows; r += 1) {
      html += `<div class="lab-cryo-mini-head">${rowIndexToLabel(r)}</div>`;
      for (let c = 0; c < cols; c += 1) {
        const coord = formatCoord(r, c);
        const s = draft.slots?.[coord];
        const filled = Boolean(s && (s.label || s.tissueType || s.animalId));
        const lowConf = filled && Number(s.confidence ?? 1) < 0.75;
        const isSel = coord === selectedCoord;
        const cls = [
          'lab-cryo-mini-cell',
          filled ? 'is-filled' : '',
          lowConf ? 'is-low-conf' : '',
          isSel ? 'is-selected' : ''
        ].filter(Boolean).join(' ');
        const txt = filled ? (s.label || s.animalId || s.tissueType) : '';
        html += `<button type="button" class="${cls}" data-action="cryo-photo-select-cell" data-coord="${coord}" title="${coord}${txt ? ' · ' + escapeHtml(txt) : ''}">
          <span class="lab-cryo-mini-cell-coord">${coord}</span>
          ${txt ? `<span class="lab-cryo-mini-cell-txt">${escapeHtml(txt)}</span>` : ''}
        </button>`;
      }
    }
    html += `</div></div>`;
    return html;
  })();

  const sortedSlotEntries = sortCoordsNaturally(slotEntries.map((s) => s.coord))
    .map((coord) => draft.slots?.[coord])
    .filter(Boolean);

  const tableHtml = sortedSlotEntries.length > 0
    ? `<div class="lab-stack-sm">
        <div class="lab-batch-toolbar lab-batch-toolbar--compact">
          <div class="lab-batch-tool-group">
            <input
              type="text"
              class="lab-input lab-input--sm"
              placeholder="查找（如 s91）"
              value="${escapeHtml(draft.findText || '')}"
              data-action="cryo-photo-tool-input"
              data-field="findText"
            />
            <input
              type="text"
              class="lab-input lab-input--sm"
              placeholder="替换为（如 s1）"
              value="${escapeHtml(draft.replaceText || '')}"
              data-action="cryo-photo-tool-input"
              data-field="replaceText"
            />
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cryo-photo-find-replace">批量替换</button>
          </div>
          <div class="lab-batch-tool-group">
            <input
              type="text"
              class="lab-input lab-input--sm"
              placeholder="统一样本类型"
              value="${escapeHtml(draft.batchTissueType || '')}"
              data-action="cryo-photo-tool-input"
              data-field="batchTissueType"
            />
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cryo-photo-batch-tissue">统一改类型</button>
          </div>
        </div>
        <div class="lab-batch-table lab-batch-table--photo" style="max-height: 280px; overflow-y: auto;">
          <div class="lab-batch-head">
            <span>坐标</span>
            <span>标签</span>
            <span>组织/类型</span>
            <span>动物号</span>
            <span>备注</span>
            <span>操作</span>
          </div>
          ${sortedSlotEntries
            .map((s) => {
              const isFlagged = Number(s.confidence ?? 1) < 0.75;
              return `
                <div class="lab-batch-row ${isFlagged ? 'is-flagged' : ''}" data-coord="${escapeHtml(s.coord)}">
                  <span class="lab-batch-coord lab-mono lab-text-strong">
                    ${escapeHtml(s.coord)}
                    ${isFlagged ? '<span class="lab-badge lab-badge--amber" data-photo-flag-badge>待核对</span>' : ''}
                  </span>
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="标签"
                    aria-label="${escapeHtml(s.coord)} 标签"
                    value="${escapeHtml(s.label || '')}"
                    data-action="cryo-photo-cell-input"
                    data-coord="${escapeHtml(s.coord)}"
                    data-field="label"
                  />
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="组织/类型"
                    aria-label="${escapeHtml(s.coord)} 组织类型"
                    value="${escapeHtml(s.tissueType || draft.defaultTissueType || '')}"
                    data-action="cryo-photo-cell-input"
                    data-coord="${escapeHtml(s.coord)}"
                    data-field="tissueType"
                  />
                  <input
                    type="text"
                    class="lab-input lab-input--sm lab-mono"
                    placeholder="动物号"
                    aria-label="${escapeHtml(s.coord)} 动物号"
                    value="${escapeHtml(s.animalId || '')}"
                    data-action="cryo-photo-cell-input"
                    data-coord="${escapeHtml(s.coord)}"
                    data-field="animalId"
                  />
                  <input
                    type="text"
                    class="lab-input lab-input--sm"
                    placeholder="备注"
                    aria-label="${escapeHtml(s.coord)} 备注"
                    value="${escapeHtml(s.notes || '')}"
                    data-action="cryo-photo-cell-input"
                    data-coord="${escapeHtml(s.coord)}"
                    data-field="notes"
                  />
                  <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="cryo-photo-clear-cell" data-coord="${escapeHtml(s.coord)}">移除</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>`
    : `<div class="lab-empty-inline">尚未录入任何格子。</div>`;

  const inlineAiConfigHtml = draft.showAiConfig
    ? `<form class="lab-inset-box lab-stack-xs" data-form="save-vision-ai-config" data-stay-modal="cryo-photo-import" style="background: var(--lab-surface);">
        <div class="lab-row-between lab-wrap">
          <span class="lab-label-sm">配置视觉识别密钥（仅存本机）</span>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="cryo-photo-toggle-ai-config">收起</button>
        </div>
        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">模型服务商</span>
            <select name="provider" class="lab-input lab-input--sm" data-action="vision-provider-preset">
              ${VISION_PROVIDER_PRESETS.map(
                (p) => `<option value="${escapeHtml(p.id)}" ${visionCfg.provider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">模型名称</span>
            <input type="text" name="model" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.model)}" placeholder="gemini-2.5-flash" />
          </label>
        </div>
        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">接口地址</span>
            <input type="text" name="baseUrl" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.baseUrl)}" />
          </label>
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">API 密钥（仅存本机）</span>
            <input type="password" name="apiKey" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.apiKey)}" placeholder="填入您的视觉模型密钥" autocomplete="off" />
          </label>
        </div>
        <div class="lab-btn-row lab-wrap">
          <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存并启用 AI 识别</button>
        </div>
      </form>`
    : '';

  const uploadBannerHtml = `
    <div class="lab-inset-box lab-stack-sm">
      <div class="lab-row-between lab-wrap">
        <div class="lab-row-inline lab-wrap">
          <span class="lab-badge lab-badge--neutral">
            ${aiReady ? `视觉识别已就绪 · ${escapeHtml(visionCfg.model)}` : '未配置识别密钥 · 离线对照模式'}
          </span>
          ${draft.imageName ? `<span class="lab-text-xs lab-text-muted lab-mono">${escapeHtml(draft.imageName)}</span>` : ''}
        </div>
        <div class="lab-btn-row-tight lab-wrap">
          <label class="lab-btn lab-btn--primary lab-btn--sm" style="cursor: pointer;">
            ${iconHtml('camera', 'w-4 h-4')} ${draft.imageDataUrl ? '重拍 / 更换照片' : '拍照或选择照片'}
            <input type="file" accept="image/*" capture="environment" hidden data-action="cryo-photo-pick" />
          </label>
          ${
            draft.imageDataUrl && aiReady
              ? `<button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cryo-photo-run-ai" ${draft.recognizing ? 'disabled' : ''}>
                  ${iconHtml('sparkles', 'w-3 h-3')} ${draft.recognizing ? '正在识别…' : 'AI 自动识别整盒'}
                </button>`
              : ''
          }
          ${
            !aiReady
              ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="cryo-photo-toggle-ai-config">${draft.showAiConfig ? '收起密钥配置' : '配置视觉识别密钥'}</button>`
              : ''
          }
        </div>
      </div>
      ${inlineAiConfigHtml}
      ${
        draft.error
          ? `<div class="lab-text-xs lab-text-danger">${escapeHtml(draft.error)}</div>`
          : ''
      }
      ${
        draft.usedAi
          ? `<div class="lab-text-xs lab-text-muted">已识别 <strong>${draft.recognizedCount}</strong> 个槽位${lowConfCount > 0 ? `，其中 <strong class="lab-text-amber">${lowConfCount}</strong> 个低置信度格子已用琥珀色标出，请核对后再导入。` : '，请核对无误后导入。'}</div>`
          : ''
      }
    </div>
  `;

  const imgDimsAttr =
    draft.imageWidth > 0 && draft.imageHeight > 0
      ? ` width="${draft.imageWidth}" height="${draft.imageHeight}"`
      : '';

  const showEditor = Boolean(draft.imageDataUrl || draft.manualStage || slotEntries.length > 0);
  const bodyHtml = `
    <div class="lab-stack-md">
      ${uploadBannerHtml}

      ${
        !showEditor
          ? `<div class="lab-row-between lab-wrap">
              <span class="lab-text-xs lab-text-muted">暂时没有照片？也可以直接用空网格录入。</span>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cryo-photo-enter-manual">进入手动网格快录</button>
            </div>`
          : `
            <div class="lab-cryo-photo-layout">
              <div class="lab-stack-sm">
                <div class="lab-row-between">
                  <span class="lab-label-sm">原图对照${draft.imageDataUrl ? '' : '（未选图）'}</span>
                  ${
                    draft.imageDataUrl
                      ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="cryo-photo-toggle-zoom">${draft.photoZoomed ? '适应窗口' : '放大查看'}</button>`
                      : ''
                  }
                </div>
                <div class="lab-cryo-photo-frame ${draft.photoZoomed ? 'is-zoomed' : ''}">
                  ${
                    draft.imageDataUrl
                      ? `<img src="${draft.imageDataUrl}" alt="冻存盒原图"${imgDimsAttr} />`
                      : `<div class="lab-empty-inline" style="padding: 24px 16px;">未选择照片（可直接对照实体盒点格录入）</div>`
                  }
                </div>

                ${
                  draft.mode === 'new'
                    ? `<div class="lab-inset-box lab-stack-xs">
                        <div class="lab-label-sm">新冻存盒信息</div>
                        <input type="text" class="lab-input lab-input--sm" placeholder="冻存盒名称 *" value="${escapeHtml(draft.boxName)}" data-action="cryo-photo-meta" data-field="boxName" />
                        <div class="lab-grid-2">
                          <select class="lab-input lab-input--sm" data-action="cryo-photo-meta" data-field="storageZone">
                            ${STORAGE_ZONES.map((z) => `<option value="${escapeHtml(z)}" ${draft.storageZone === z ? 'selected' : ''}>${escapeHtml(z === 'LN2' ? '液氮罐' : z)}</option>`).join('')}
                          </select>
                          <input type="text" class="lab-input lab-input--sm" placeholder="默认组织/类型" value="${escapeHtml(draft.defaultTissueType)}" data-action="cryo-photo-meta" data-field="defaultTissueType" />
                        </div>
                        <div class="lab-grid-2">
                          <input type="text" class="lab-input lab-input--sm" placeholder="冰箱名 (选填)" value="${escapeHtml(draft.freezerName)}" data-action="cryo-photo-meta" data-field="freezerName" />
                          <input type="text" class="lab-input lab-input--sm" placeholder="架层 (选填)" value="${escapeHtml(draft.shelfRack)}" data-action="cryo-photo-meta" data-field="shelfRack" />
                        </div>
                        <div class="lab-grid-2">
                          <label class="lab-field"><span class="lab-text-xs lab-text-muted">行数 (1–16)</span><input type="number" min="1" max="16" class="lab-input lab-input--sm lab-mono" value="${rows}" data-action="cryo-photo-meta" data-field="rows" /></label>
                          <label class="lab-field"><span class="lab-text-xs lab-text-muted">列数 (1–24)</span><input type="number" min="1" max="24" class="lab-input lab-input--sm lab-mono" value="${cols}" data-action="cryo-photo-meta" data-field="cols" /></label>
                        </div>
                      </div>`
                    : `<div class="lab-inset-box lab-stack-xs">
                        <div class="lab-label-sm">导入至已有冻存盒：${escapeHtml(targetBox?.name || '')}（${rows}×${cols}）</div>
                        <div class="lab-grid-2">
                          <label class="lab-field">
                            <span class="lab-text-xs lab-text-muted">冲突处理策略</span>
                            <select class="lab-input lab-input--sm" data-action="cryo-photo-meta" data-field="mergeStrategy">
                              <option value="fill_empty" ${draft.mergeStrategy === 'fill_empty' ? 'selected' : ''}>仅填入空位（保留已有样本）</option>
                              <option value="overwrite" ${draft.mergeStrategy === 'overwrite' ? 'selected' : ''}>覆盖同坐标已有样本</option>
                            </select>
                          </label>
                          <label class="lab-field">
                            <span class="lab-text-xs lab-text-muted">默认组织/类型</span>
                            <input type="text" class="lab-input lab-input--sm" value="${escapeHtml(draft.defaultTissueType)}" data-action="cryo-photo-meta" data-field="defaultTissueType" />
                          </label>
                        </div>
                      </div>`
                }
              </div>

              <div class="lab-stack-sm">
                <div class="lab-row-between lab-wrap">
                  <div class="lab-pill-group lab-pill-group--segmented">
                    <button type="button" class="lab-pill ${draft.viewTab === 'grid' ? 'is-active' : ''}" data-action="cryo-photo-view-tab" data-tab="grid">网格核对 (${slotEntries.length})</button>
                    <button type="button" class="lab-pill ${draft.viewTab === 'table' ? 'is-active' : ''}" data-action="cryo-photo-view-tab" data-tab="table">表格明细 (${slotEntries.length})</button>
                  </div>
                  ${lowConfCount > 0 ? `<span class="lab-badge lab-badge--amber">琥珀格待核对: ${lowConfCount}</span>` : ''}
                </div>

                ${
                  draft.viewTab === 'grid'
                    ? `${miniGridHtml}
                       <div class="lab-inset-box lab-stack-xs">
                         <div class="lab-row-between">
                           <span class="lab-label-sm lab-mono">编辑坐标 ${escapeHtml(selectedCoord)}</span>
                           <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="cryo-photo-clear-cell" data-coord="${escapeHtml(selectedCoord)}">清空此格</button>
                         </div>
                         <div class="lab-grid-2">
                           <label class="lab-field"><span class="lab-text-xs lab-text-muted">管盖标签</span><input type="text" class="lab-input lab-input--sm" placeholder="如：M-01 肝脏" value="${escapeHtml(selectedSlot.label || '')}" data-action="cryo-photo-cell-input" data-coord="${escapeHtml(selectedCoord)}" data-field="label" /></label>
                           <label class="lab-field"><span class="lab-text-xs lab-text-muted">组织 / 样本类型</span><input type="text" class="lab-input lab-input--sm" placeholder="如：肝脏 / 血清" value="${escapeHtml(selectedSlot.tissueType || '')}" data-action="cryo-photo-cell-input" data-coord="${escapeHtml(selectedCoord)}" data-field="tissueType" /></label>
                         </div>
                         <div class="lab-grid-2">
                           <label class="lab-field"><span class="lab-text-xs lab-text-muted">动物编号 (选填)</span><input type="text" class="lab-input lab-input--sm lab-mono" placeholder="如：M-01" value="${escapeHtml(selectedSlot.animalId || '')}" data-action="cryo-photo-cell-input" data-coord="${escapeHtml(selectedCoord)}" data-field="animalId" /></label>
                           <label class="lab-field"><span class="lab-text-xs lab-text-muted">备注 (选填)</span><input type="text" class="lab-input lab-input--sm" placeholder="可选" value="${escapeHtml(selectedSlot.notes || '')}" data-action="cryo-photo-cell-input" data-coord="${escapeHtml(selectedCoord)}" data-field="notes" /></label>
                         </div>
                       </div>`
                    : tableHtml
                }
              </div>
            </div>
          `
      }
    </div>
  `;

  return renderModalShell({
    title: draft.mode === 'append' ? `拍照补充导入：${targetBox?.name || '冻存盒'}` : '拍照新建冻存盒',
    subtitle: 'AI 识别结果仅供核对，确认后才写入本地冻存库；密钥仅保存在当前设备',
    size: 'lg',
    bodyHtml,
    footerHtml: `
      <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
      <button type="button" class="lab-btn lab-btn--primary" data-action="cryo-photo-commit">
        确认导入（${slotEntries.length} 个样本）
      </button>
    `
  });
}
