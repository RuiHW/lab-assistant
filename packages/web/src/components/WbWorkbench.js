import {
  DEFAULT_PROTEIN_MARKER_PROFILES,
  WB_GEL_PRESETS,
  exportWbMontagePngBlob,
  renderWbMontageCanvas,
  renderWbPlannerSvg
} from '../../../gelnote-core/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';
import { triggerBlobDownload } from './CrisprQcWorkbench.js';

// Runtime cache: mediaId -> { img, url, pending }
const wbStripImageCache = new Map();

export function clearWbRuntime() {
  for (const entry of wbStripImageCache.values()) {
    if (entry?.url) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch (_err) {
        // Ignore revoke errors
      }
    }
  }
  wbStripImageCache.clear();
}

export async function ensureWbStripImagesLoaded(wbAssay, storageAdapter, onLoaded) {
  const strips = Array.isArray(wbAssay?.strips) ? wbAssay.strips : [];
  if (!storageAdapter || typeof storageAdapter.getMedia !== 'function') return false;

  let loadedAny = false;
  for (const strip of strips) {
    const mediaId = strip?.mediaId;
    if (!mediaId) continue;
    const cached = wbStripImageCache.get(mediaId);
    if (cached?.img || cached?.pending) continue;

    wbStripImageCache.set(mediaId, { img: null, url: '', pending: true });
    try {
      const rec = await storageAdapter.getMedia(mediaId);
      if (!rec?.blob) {
        wbStripImageCache.delete(mediaId);
        continue;
      }
      const url = URL.createObjectURL(rec.blob);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('WB 条带图像解码失败'));
        el.src = url;
      });
      wbStripImageCache.set(mediaId, { img, url, pending: false });
      loadedAny = true;
    } catch (_err) {
      wbStripImageCache.delete(mediaId);
    }
  }
  if (loadedAny && typeof onLoaded === 'function') onLoaded();
  return loadedAny;
}

export function setWbStripImageEntry(mediaId, blob) {
  if (!mediaId || !blob) return;
  const old = wbStripImageCache.get(mediaId);
  if (old?.url) {
    try {
      URL.revokeObjectURL(old.url);
    } catch (_err) {
      // Ignore
    }
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  const entry = { img: null, url, pending: true };
  wbStripImageCache.set(mediaId, entry);
  return new Promise((resolve, reject) => {
    img.onload = () => {
      wbStripImageCache.set(mediaId, { img, url, pending: false });
      resolve(img);
    };
    img.onerror = () => {
      wbStripImageCache.delete(mediaId);
      URL.revokeObjectURL(url);
      reject(new Error('无法解码所选条带图片'));
    };
    img.src = url;
  });
}

export function paintWbMontageCanvas(rootEl, state, storageAdapter, onHydrated) {
  const canvas = rootEl?.querySelector('#wb-montage-canvas');
  if (!canvas) return;
  const assayId = canvas.dataset.assayId;
  const wb = (state.assays || []).find((a) => a.assayId === assayId && a.type === 'wb_gel');
  if (!wb) return;

  renderWbMontageCanvas(canvas, wb, wbStripImageCache, {
    scale: 2,
    showLanes: true,
    showKda: true
  });

  const hasMissing = (wb.strips || []).some(
    (s) => s.mediaId && !wbStripImageCache.get(s.mediaId)?.img && !wbStripImageCache.get(s.mediaId)?.pending
  );
  if (hasMissing) {
    void ensureWbStripImagesLoaded(wb, storageAdapter, () => {
      if (typeof onHydrated === 'function') onHydrated();
    });
  }
}

export function triggerWbPlannerSvgExport(wbAssay, dark = false) {
  const svg = renderWbPlannerSvg(wbAssay, { dark });
  const safeName = String(wbAssay?.name || 'wb-planner').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  triggerBlobDownload(`${safeName}_planner.svg`, svg, 'image/svg+xml;charset=utf-8');
}

export async function triggerWbPlannerPngExport(wbAssay, dark = false) {
  const svg = renderWbPlannerSvg(wbAssay, { dark });
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('SVG 栅格化失败'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 2240;
    canvas.height = 1360;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 上下文不可用');
    ctx.fillStyle = dark ? '#171B19' : '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 导出失败'))), 'image/png');
    });
    const safeName = String(wbAssay?.name || 'wb-planner').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
    triggerBlobDownload(`${safeName}_planner_2x.png`, pngBlob, 'image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function triggerWbMontagePngExport(wbAssay) {
  const pngBlob = await exportWbMontagePngBlob(wbAssay, wbStripImageCache, {
    scale: 2,
    dpi: 600,
    showLanes: true,
    showKda: true
  });
  const safeName = String(wbAssay?.name || 'wb-montage').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  triggerBlobDownload(`${safeName}_montage_600dpi.png`, pngBlob, 'image/png');
}

function renderWbEmptyState() {
  return `
    <div class="lab-card lab-empty-state">
      <div class="lab-empty-icon">${iconHtml('layers', 'w-5 h-5')}</div>
      <div class="lab-title-md">尚无 Western Blot (蛋白) 实验记录</div>
      <p class="lab-help-text" style="max-width: 460px; margin: 6px auto 16px;">
        先规划预染 Marker 与目的蛋白分子量排布并生成水平裁膜线；曝光后可在「多条带拼图」中非破坏性裁剪、调对比度并导出 600 DPI 拼图。
      </p>
      <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-wb-modal">
        ${iconHtml('plus', 'w-4 h-4')}
        <span>新建 WB 蛋白实验</span>
      </button>
    </div>
  `;
}

function renderWbPlannerView(state, wb) {
  const isDark = state.theme === 'dark';
  const preset = WB_GEL_PRESETS.find((p) => p.id === wb.gelType) || WB_GEL_PRESETS[0];
  const targets = Array.isArray(wb.targets) ? wb.targets : [];
  const cutLines = (Array.isArray(wb.cutLinesKda) ? wb.cutLinesKda : []).slice().sort((a, b) => b - a);
  const sampleLaneLabels = (wb.lanes || []).filter((l) => !l.isMarker).map((l) => l.label).join(', ');

  return `
    <div class="lab-stack-lg">
      <section class="lab-card lab-stack-md">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-title-md">胶图与裁膜规划 · <span class="lab-mono">${escapeHtml(preset.label)}</span></div>
            <div class="lab-help-text">按对数迁移率排布预染三色 Marker 与目的蛋白条带，虚线指示水平裁膜参考位点。</div>
          </div>
          <div class="lab-btn-row">
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="wb-auto-cutlines" data-assay-id="${escapeHtml(wb.assayId)}">
              ${iconHtml('scissors', 'w-3 h-3')}
              <span>自动推荐裁膜线</span>
            </button>
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="wb-export-planner-png" data-assay-id="${escapeHtml(wb.assayId)}">
              导出规划 PNG
            </button>
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-export-planner-svg" data-assay-id="${escapeHtml(wb.assayId)}">
              导出矢量 SVG
            </button>
          </div>
        </div>
        <div class="lab-wb-planner-wrap">
          ${renderWbPlannerSvg(wb, { dark: isDark })}
        </div>
      </section>

      <div class="lab-grid-2">
        <section class="lab-card lab-stack-md">
          <div class="lab-title-sm">凝胶、Marker 与泳道设置</div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">凝胶浓度 / 梯度</span>
              <select class="lab-input" data-action="wb-change-gel-type" data-assay-id="${escapeHtml(wb.assayId)}">
                ${WB_GEL_PRESETS.map(
                  (p) => `<option value="${escapeHtml(p.id)}" ${p.id === wb.gelType ? 'selected' : ''}>${escapeHtml(p.label)} (${p.minKda}–${p.maxKda} kDa)</option>`
                ).join('')}
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">预染蛋白 Marker</span>
              <select class="lab-input" data-action="wb-change-marker" data-assay-id="${escapeHtml(wb.assayId)}">
                ${DEFAULT_PROTEIN_MARKER_PROFILES.map(
                  (m) => `<option value="${escapeHtml(m.id)}" ${m.id === wb.markerProfileId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
                ).join('')}
              </select>
            </label>
          </div>

          <label class="lab-row-inline" style="cursor: pointer;">
            <input
              type="checkbox"
              data-action="wb-toggle-dual-markers"
              data-assay-id="${escapeHtml(wb.assayId)}"
              ${wb.dualMarkers ? 'checked' : ''}
            />
            <span class="lab-text-sm">左右双侧均点加 Marker（推荐用于对称裁膜定位）</span>
          </label>

          <form data-form="wb-update-lanes" data-assay-id="${escapeHtml(wb.assayId)}" class="lab-stack-xs">
            <label class="lab-field">
              <span class="lab-label-sm">样本泳道标签（逗号分隔，自动跳过 Marker 泳道）</span>
              <input
                type="text"
                name="labelsText"
                class="lab-input"
                value="${escapeHtml(sampleLaneLabels)}"
                placeholder="Ctrl, Treat-1, Treat-2, KO-1, KO-2"
              />
            </label>
            <div>
              <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">更新泳道表头</button>
            </div>
          </form>
        </section>

        <section class="lab-card lab-stack-md">
          <div class="lab-row-between">
            <div class="lab-title-sm">目的蛋白与内参 (${targets.length})</div>
            <span class="lab-text-xs lab-text-muted">${cutLines.length} 条裁膜线</span>
          </div>

          ${
            targets.length === 0
              ? `<div class="lab-inset-box lab-text-xs lab-text-muted">尚未添加目的蛋白，可在下方录入目标分子量 (kDa) 与一抗信息。</div>`
              : `<div class="lab-stack-xs">
                  ${targets
                    .map(
                      (t) => `
                        <div class="lab-inset-box lab-row-between lab-wrap">
                          <div class="lab-row-inline">
                            <span class="lab-dot" style="background: ${escapeHtml(t.color || '#4F6296')};"></span>
                            <div>
                              <div class="lab-text-sm lab-text-strong">
                                ${escapeHtml(t.name)}
                                ${t.isLoadingControl ? `<span class="lab-badge lab-badge--sage" style="margin-left: 4px;">内参</span>` : ''}
                              </div>
                              <div class="lab-text-xs lab-text-muted lab-mono">
                                ${t.kdaMax && t.kdaMax > t.kda ? `${t.kda}–${t.kdaMax}` : t.kda} kDa${t.antibody ? ` · ${escapeHtml(t.antibody)}` : ''}${t.dilution ? ` · ${escapeHtml(t.dilution)}` : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="wb-delete-target"
                            data-assay-id="${escapeHtml(wb.assayId)}"
                            data-target-id="${escapeHtml(t.id)}"
                          >删</button>
                        </div>
                      `
                    )
                    .join('')}
                </div>`
          }

          <form data-form="wb-add-target" data-assay-id="${escapeHtml(wb.assayId)}" class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">添加目的蛋白 / 内参</div>
            <div class="lab-grid-3">
              <input type="text" name="name" class="lab-input lab-input--sm" placeholder="蛋白名称 (如 β-Actin)" required />
              <input type="number" name="kda" class="lab-input lab-input--sm lab-mono" min="1" max="500" step="0.5" placeholder="分子量 kDa" required />
              <input type="number" name="kdaMax" class="lab-input lab-input--sm lab-mono" min="1" max="500" step="0.5" placeholder="上限 kDa (可选)" />
            </div>
            <div class="lab-grid-2">
              <input type="text" name="antibody" class="lab-input lab-input--sm" placeholder="抗体/货号 (可选)" />
              <input type="text" name="dilution" class="lab-input lab-input--sm" placeholder="稀释比 (如 1:1000)" />
            </div>
            <div class="lab-row-between lab-wrap">
              <label class="lab-row-inline" style="cursor: pointer;">
                <input type="checkbox" name="isLoadingControl" />
                <span class="lab-text-xs">标记为内参</span>
              </label>
              <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">添加条带</button>
            </div>
          </form>

          <div class="lab-stack-xs">
            <div class="lab-label-sm">水平裁膜线 (kDa)</div>
            <div class="lab-pill-group">
              ${
                cutLines.length === 0
                  ? `<span class="lab-text-xs lab-text-muted">暂无裁膜线</span>`
                  : cutLines
                      .map(
                        (kda) => `
                          <span class="lab-chip lab-mono">
                            ${kda} kDa
                            <button
                              type="button"
                              class="lab-chip-close"
                              data-action="wb-delete-cutline"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-kda="${kda}"
                              aria-label="删除 ${kda} kDa 裁膜线"
                            >×</button>
                          </span>
                        `
                      )
                      .join('')
              }
            </div>
            <form data-form="wb-add-cutline" data-assay-id="${escapeHtml(wb.assayId)}" class="lab-row-inline" style="margin-top: 4px;">
              <input type="number" name="kda" class="lab-input lab-input--sm lab-mono" min="5" max="400" step="1" placeholder="手动输入 kDa" style="max-width: 150px;" required />
              <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">添加裁膜线</button>
            </form>
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderWbMontageView(wb) {
  const strips = Array.isArray(wb.strips) ? wb.strips : [];
  const laneLabels = (
    Array.isArray(wb.laneHeaderLabels) && wb.laneHeaderLabels.length > 0
      ? wb.laneHeaderLabels
      : (wb.lanes || []).filter((l) => !l.isMarker).map((l) => l.label)
  ).join(', ');

  return `
    <div class="lab-stack-lg">
      <section class="lab-card lab-stack-md">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-title-md">多条带纵向拼图与 kDa 标注</div>
            <div class="lab-help-text">原图仅存本地媒体仓、绝不覆写源像素；所有裁剪、反相与亮度/对比度均实时非破坏性渲染。</div>
          </div>
          <div class="lab-btn-row">
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="wb-add-strip" data-assay-id="${escapeHtml(wb.assayId)}">
              ${iconHtml('plus', 'w-3 h-3')}
              <span>新增条带膜</span>
            </button>
            <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="wb-export-montage-png" data-assay-id="${escapeHtml(wb.assayId)}">
              导出 600 DPI 拼图 PNG
            </button>
          </div>
        </div>

        <label class="lab-field">
          <span class="lab-label-sm">顶部对齐泳道表头（逗号分隔）</span>
          <input
            type="text"
            class="lab-input lab-input--sm"
            value="${escapeHtml(laneLabels)}"
            placeholder="Ctrl, Treat-1, Treat-2, KO-1"
            data-action="wb-montage-lanes-input"
            data-assay-id="${escapeHtml(wb.assayId)}"
          />
        </label>

        <div class="lab-wb-montage-wrap">
          <canvas id="wb-montage-canvas" class="lab-wb-montage-canvas" data-assay-id="${escapeHtml(wb.assayId)}"></canvas>
        </div>
      </section>

      <section class="lab-stack-sm">
        ${
          strips.length === 0
            ? `<div class="lab-card lab-inset-box lab-text-sm lab-text-muted">点击上方「新增条带膜」，为每个目的蛋白或内参上传曝光原图。</div>`
            : strips
                .map((s, idx) => {
                  const crop = s.crop || { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0 };
                  return `
                    <article class="lab-card lab-stack-sm">
                      <div class="lab-row-between lab-wrap">
                        <div class="lab-row-inline lab-wrap">
                          <span class="lab-badge lab-badge--neutral lab-mono">#${idx + 1}</span>
                          <input
                            type="text"
                            class="lab-input lab-input--sm"
                            style="width: 150px;"
                            value="${escapeHtml(s.label || '')}"
                            placeholder="蛋白名称"
                            data-action="wb-strip-field"
                            data-assay-id="${escapeHtml(wb.assayId)}"
                            data-strip-id="${escapeHtml(s.id)}"
                            data-field="label"
                          />
                          <input
                            type="text"
                            class="lab-input lab-input--sm lab-mono"
                            style="width: 100px;"
                            value="${escapeHtml(s.kdaLabel || '')}"
                            placeholder="如 42 kDa"
                            data-action="wb-strip-field"
                            data-assay-id="${escapeHtml(wb.assayId)}"
                            data-strip-id="${escapeHtml(s.id)}"
                            data-field="kdaLabel"
                          />
                          <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
                            ${iconHtml('upload', 'w-3 h-3')}
                            <span>${s.mediaId ? '替换原图' : '上传原图'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              class="lab-sr-only"
                              data-action="wb-import-strip-image"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-strip-id="${escapeHtml(s.id)}"
                            />
                          </label>
                          ${s.imageName ? `<span class="lab-text-xs lab-text-muted">${escapeHtml(s.imageName)}</span>` : ''}
                        </div>
                        <div class="lab-btn-row-tight">
                          <label class="lab-row-inline lab-text-xs" style="cursor: pointer; margin-right: 6px;">
                            <input
                              type="checkbox"
                              data-action="wb-strip-field"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-strip-id="${escapeHtml(s.id)}"
                              data-field="invert"
                              ${s.invert ? 'checked' : ''}
                            />
                            反相
                          </label>
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-move-strip" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>上移</button>
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-move-strip" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-dir="1" ${idx === strips.length - 1 ? 'disabled' : ''}>下移</button>
                          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-delete-strip" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}">删</button>
                        </div>
                      </div>

                      <div class="lab-grid-3">
                        <label class="lab-field">
                          <span class="lab-label-sm">亮度 (<span class="lab-mono">${s.brightness ?? 0}</span>)</span>
                          <input type="range" min="-100" max="100" step="2" value="${s.brightness ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="brightness" />
                        </label>
                        <label class="lab-field">
                          <span class="lab-label-sm">对比度 (<span class="lab-mono">${s.contrast ?? 0}</span>)</span>
                          <input type="range" min="-100" max="100" step="2" value="${s.contrast ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="contrast" />
                        </label>
                        <label class="lab-field">
                          <span class="lab-label-sm">上裁切 % (<span class="lab-mono">${crop.topPct ?? 0}</span>)</span>
                          <input type="range" min="0" max="45" step="1" value="${crop.topPct ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="crop.topPct" />
                        </label>
                        <label class="lab-field">
                          <span class="lab-label-sm">下裁切 % (<span class="lab-mono">${crop.bottomPct ?? 0}</span>)</span>
                          <input type="range" min="0" max="45" step="1" value="${crop.bottomPct ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="crop.bottomPct" />
                        </label>
                        <label class="lab-field">
                          <span class="lab-label-sm">左裁切 % (<span class="lab-mono">${crop.leftPct ?? 0}</span>)</span>
                          <input type="range" min="0" max="45" step="1" value="${crop.leftPct ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="crop.leftPct" />
                        </label>
                        <label class="lab-field">
                          <span class="lab-label-sm">右裁切 % (<span class="lab-mono">${crop.rightPct ?? 0}</span>)</span>
                          <input type="range" min="0" max="45" step="1" value="${crop.rightPct ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="crop.rightPct" />
                        </label>
                      </div>
                    </article>
                  `;
                })
                .join('')
        }
      </section>
    </div>
  `;
}

export function renderWbWorkbench(state, wbs) {
  if (!Array.isArray(wbs) || wbs.length === 0) {
    return renderWbEmptyState();
  }

  const wb = wbs.find((w) => w.assayId === state.selectedWbId) || wbs[0];
  const viewMode = state.wbViewMode === 'montage' ? 'montage' : 'planner';

  return `
    <div class="lab-stack-lg">
      <div class="lab-toolbar">
        <div class="lab-row-inline lab-wrap">
          <select class="lab-select" data-action="select-wb" aria-label="选择 WB 实验">
            ${wbs
              .map(
                (w) => `<option value="${escapeHtml(w.assayId)}" ${w.assayId === wb.assayId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`
              )
              .join('')}
          </select>
          <span class="lab-badge lab-badge--info lab-mono">${escapeHtml(wb.gelType || '4-20%')}</span>
          <div class="lab-pill-group" role="tablist" aria-label="WB 视图切换">
            <button
              type="button"
              class="lab-pill ${viewMode === 'planner' ? 'is-active' : ''}"
              data-action="wb-set-view"
              data-mode="planner"
            >胶图与裁膜规划</button>
            <button
              type="button"
              class="lab-pill ${viewMode === 'montage' ? 'is-active' : ''}"
              data-action="wb-set-view"
              data-mode="montage"
            >多条带拼图 (${(wb.strips || []).length})</button>
          </div>
        </div>
        <div class="lab-btn-row">
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-wb-modal">
            ${iconHtml('plus', 'w-3 h-3')}
            <span>新建 WB</span>
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft lab-btn--sm"
            data-action="confirm-delete"
            data-entity-type="assays"
            data-entity-id="${escapeHtml(wb.assayId)}"
            data-label="${escapeHtml(wb.name)}"
          >删除实验</button>
        </div>
      </div>

      ${viewMode === 'montage' ? renderWbMontageView(wb) : renderWbPlannerView(state, wb)}
    </div>
  `;
}
