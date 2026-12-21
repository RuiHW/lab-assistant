import {
  DEFAULT_PROTEIN_MARKER_PROFILES,
  WB_GEL_PRESETS,
  computeWbQuantSummary,
  exportWbMontagePngBlob,
  formatWbQuantCsv,
  inferLaneGroupName,
  renderWbMontageCanvas,
  renderWbPlannerSvg,
  renderWbQuantChartSvg
} from '../../../gelnote-core/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';
import { triggerBlobDownload } from './CrisprQcWorkbench.js';

// Runtime cache: mediaId -> { img, url, pending, rawImageData }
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

function decodeRawImageDataFromImg(img) {
  try {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, w, h);
  } catch (_err) {
    return null;
  }
}

export function getWbStripRawImageData(mediaId) {
  if (!mediaId) return null;
  const entry = wbStripImageCache.get(mediaId);
  if (!entry?.img) return null;
  if (!entry.rawImageData) {
    entry.rawImageData = decodeRawImageDataFromImg(entry.img);
  }
  return entry.rawImageData || null;
}

export async function ensureWbStripImagesLoaded(wbAssay, storageAdapter, onLoaded) {
  const strips = Array.isArray(wbAssay?.strips) ? wbAssay.strips : [];
  if (!storageAdapter || typeof storageAdapter.getMedia !== 'function') return false;

  const mediaIds = [];
  for (const strip of strips) {
    if (strip?.mediaId) mediaIds.push(strip.mediaId);
    if (strip?.markerMediaId) mediaIds.push(strip.markerMediaId);
  }

  let loadedAny = false;
  for (const mediaId of mediaIds) {
    const cached = wbStripImageCache.get(mediaId);
    if (cached?.img || cached?.pending) continue;

    wbStripImageCache.set(mediaId, { img: null, url: '', pending: true, rawImageData: null });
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
      const rawImageData = decodeRawImageDataFromImg(img);
      wbStripImageCache.set(mediaId, { img, url, pending: false, rawImageData });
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
  wbStripImageCache.set(mediaId, { img: null, url, pending: true, rawImageData: null });
  return new Promise((resolve, reject) => {
    img.onload = () => {
      const rawImageData = decodeRawImageDataFromImg(img);
      wbStripImageCache.set(mediaId, { img, url, pending: false, rawImageData });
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

function hasAnyMissingMedia(wb) {
  return (wb.strips || []).some((s) => {
    const missEcl = s.mediaId && !wbStripImageCache.get(s.mediaId)?.img && !wbStripImageCache.get(s.mediaId)?.pending;
    const missMrk = s.markerMediaId && !wbStripImageCache.get(s.markerMediaId)?.img && !wbStripImageCache.get(s.markerMediaId)?.pending;
    return missEcl || missMrk;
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
    showKda: true,
    includeMarkerOverlay: wb.exportIncludeMarkerOverlay !== false
  });

  if (hasAnyMissingMedia(wb)) {
    void ensureWbStripImagesLoaded(wb, storageAdapter, () => {
      if (typeof onHydrated === 'function') onHydrated();
    });
  }
}

export function paintWbRoiCanvas(rootEl, state, storageAdapter, onHydrated, activeDrag = null) {
  const canvas = rootEl?.querySelector('#wb-roi-canvas');
  if (!canvas) return;
  const assayId = canvas.dataset.assayId;
  const stripId = canvas.dataset.stripId;
  const wb = (state.assays || []).find((a) => a.assayId === assayId && a.type === 'wb_gel');
  const strip = wb?.strips?.find((s) => s.id === stripId);
  if (!wb || !strip) return;

  const eclEntry = strip.mediaId ? wbStripImageCache.get(strip.mediaId) : null;
  if (hasAnyMissingMedia(wb)) {
    void ensureWbStripImagesLoaded(wb, storageAdapter, () => {
      if (typeof onHydrated === 'function') onHydrated();
    });
  }

  const maxDisplayW = 760;
  let w = 720;
  let h = 190;
  if (eclEntry?.img && eclEntry.img.complete) {
    const natW = eclEntry.img.naturalWidth || 720;
    const natH = eclEntry.img.naturalHeight || 190;
    const ratio = natH / Math.max(1, natW);
    w = maxDisplayW;
    h = Math.max(130, Math.min(340, Math.round(w * ratio)));
  }

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = state.theme === 'dark' ? '#171C19' : '#F4F4F0';
  ctx.fillRect(0, 0, w, h);

  if (eclEntry?.img && eclEntry.img.complete) {
    ctx.drawImage(eclEntry.img, 0, 0, w, h);
  } else {
    ctx.fillStyle = state.theme === 'dark' ? '#94A39B' : '#6C7570';
    ctx.font = '500 13px "PingFang SC","Noto Sans SC",sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('请先在「多条带拼图」中上传此条带的原始 ECL 曝光图', w / 2, h / 2);
  }

  const rois = Array.isArray(strip.rois) ? strip.rois : [];
  rois.forEach((roi, idx) => {
    const rx = roi.xPct * w;
    const ry = roi.yPct * h;
    const rw = roi.wPct * w;
    const rh = roi.hPct * h;
    const isDragging = activeDrag && activeDrag.roiId === roi.id;

    // Local background sampling bands (visual aid)
    const bgH = Math.max(3, Math.round(rh * 0.14));
    ctx.fillStyle = 'rgba(224, 159, 82, 0.22)';
    ctx.fillRect(rx, Math.max(0, ry - bgH), rw, Math.min(bgH, ry));
    ctx.fillRect(rx, ry + rh, rw, Math.min(bgH, h - (ry + rh)));

    // ROI box
    ctx.fillStyle = isDragging ? 'rgba(56, 102, 80, 0.28)' : 'rgba(56, 102, 80, 0.14)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = isDragging ? '#E09F52' : '#3E8E6A';
    ctx.lineWidth = isDragging ? 2.4 : 1.6;
    ctx.strokeRect(rx, ry, rw, rh);

    // Label pill
    ctx.fillStyle = isDragging ? '#E09F52' : '#181B19';
    ctx.fillRect(rx, Math.max(0, ry - 18), Math.max(24, Math.min(rw, 78)), 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const shortLbl = String(roi.laneLabel || `L${idx + 1}`).slice(0, 8);
    ctx.fillText(shortLbl, rx + 4, Math.max(8, ry - 10), Math.max(16, rw - 6));
  });
}

export function hitTestWbRoi(canvas, strip, pt) {
  if (!canvas || !strip || !Array.isArray(strip.rois)) return null;
  const w = canvas.width || 1;
  const h = canvas.height || 1;
  for (let i = strip.rois.length - 1; i >= 0; i -= 1) {
    const r = strip.rois[i];
    const rx = r.xPct * w;
    const ry = r.yPct * h;
    const rw = r.wPct * w;
    const rh = r.hPct * h;
    if (pt.x >= rx - 4 && pt.x <= rx + rw + 4 && pt.y >= ry - 16 && pt.y <= ry + rh + 4) {
      return r;
    }
  }
  return null;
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
    showKda: true,
    includeMarkerOverlay: wbAssay?.exportIncludeMarkerOverlay !== false
  });
  const safeName = String(wbAssay?.name || 'wb-montage').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  triggerBlobDownload(`${safeName}_montage_600dpi.png`, pngBlob, 'image/png');
}

export function triggerWbQuantChartSvgExport(wbAssay, targetStripId, dark = false) {
  const summary = computeWbQuantSummary(wbAssay);
  const svg = renderWbQuantChartSvg(summary, { targetStripId, dark });
  const safeName = String(wbAssay?.name || 'wb-quant').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  triggerBlobDownload(`${safeName}_quant_chart.svg`, svg, 'image/svg+xml;charset=utf-8');
}

export async function triggerWbQuantChartPngExport(wbAssay, targetStripId, dark = false) {
  const summary = computeWbQuantSummary(wbAssay);
  const svg = renderWbQuantChartSvg(summary, { targetStripId, dark });
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('定量柱状图 SVG 栅格化失败'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 1760;
    canvas.height = 840;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 上下文不可用');
    ctx.fillStyle = dark ? '#171B19' : '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 导出失败'))), 'image/png');
    });
    const safeName = String(wbAssay?.name || 'wb-quant').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
    triggerBlobDownload(`${safeName}_quant_chart_2x.png`, pngBlob, 'image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function triggerWbQuantCsvExport(wbAssay) {
  const summary = computeWbQuantSummary(wbAssay);
  const csv = formatWbQuantCsv(wbAssay, summary);
  const safeName = String(wbAssay?.name || 'wb-quant').replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_');
  triggerBlobDownload(`${safeName}_quant.csv`, csv, 'text/csv;charset=utf-8');
}

function renderWbEmptyState() {
  return `
    <div class="lab-card lab-empty-state">
      <div class="lab-empty-icon">${iconHtml('layers', 'w-5 h-5')}</div>
      <div class="lab-title-md">尚无 Western Blot (蛋白) 实验记录</div>
      <p class="lab-help-text" style="max-width: 480px; margin: 6px auto 16px;">
        先规划预染 Marker 与目的蛋白分子量排布并生成水平裁膜线；曝光后可在「多条带拼图」叠加白光 Marker 并导出 600 DPI 拼图，或在「灰度定量」中框选 ROI 生成 Mean ± SD 柱状图。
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
  const primaryAbs = (state.reagents || []).filter((r) => r.category === 'primary_ab');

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
                placeholder="Ctrl-1, Ctrl-2, Treat-1, Treat-2"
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
            <div class="lab-row-between lab-wrap">
              <div class="lab-label-sm">添加目的蛋白 / 内参</div>
              ${
                primaryAbs.length > 0
                  ? `<select class="lab-select lab-input--sm" style="min-width: 170px;" data-action="wb-pick-reagent-ab" aria-label="从抗体库快速带入">
                      <option value="">从抗体库快速带入…</option>
                      ${primaryAbs
                        .map(
                          (ab) => `<option value="${escapeHtml(ab.reagentId)}">${escapeHtml(ab.targetProtein || ab.name)}${ab.expectedKda ? ` (${ab.expectedKda} kDa)` : ''}</option>`
                        )
                        .join('')}
                    </select>`
                  : `<span class="lab-text-xs lab-text-muted">提示：录入一抗后可在此快速带入</span>`
              }
            </div>
            <div class="lab-text-xs lab-text-sage" data-wb-ab-status aria-live="polite" hidden></div>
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
  const includeOverlay = wb.exportIncludeMarkerOverlay !== false;

  return `
    <div class="lab-stack-lg">
      <section class="lab-card lab-stack-md">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-title-md">多条带纵向拼图与白光 Marker 叠加</div>
            <div class="lab-help-text">ECL 与白光 Marker 原图独立存入本地媒体仓、绝不覆写源像素；可自由切换合并/纯 ECL/纯 Marker 预览。</div>
          </div>
          <div class="lab-btn-row lab-wrap">
            <label class="lab-row-inline lab-text-xs" style="cursor: pointer; margin-right: 4px;">
              <input
                type="checkbox"
                data-action="wb-toggle-export-marker"
                data-assay-id="${escapeHtml(wb.assayId)}"
                ${includeOverlay ? 'checked' : ''}
              />
              <span>导出保留 Marker 叠加</span>
            </label>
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
            placeholder="Ctrl-1, Ctrl-2, Treat-1, Treat-2"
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
            ? `<div class="lab-card lab-inset-box lab-text-sm lab-text-muted">点击上方「新增条带膜」，为每个目的蛋白或内参上传 ECL 发光图与可选白光 Marker 图。</div>`
            : strips
                .map((s, idx) => {
                  const crop = s.crop || { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0 };
                  const mode = s.overlayMode || 'merged';
                  const opacityPct = Math.round((s.overlayOpacity ?? 0.45) * 100);
                  return `
                    <article class="lab-card lab-stack-sm">
                      <div class="lab-row-between lab-wrap">
                        <div class="lab-row-inline lab-wrap">
                          <span class="lab-badge lab-badge--neutral lab-mono">#${idx + 1}</span>
                          <input
                            type="text"
                            class="lab-input lab-input--sm"
                            style="width: 140px;"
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
                            style="width: 96px;"
                            value="${escapeHtml(s.kdaLabel || '')}"
                            placeholder="如 42 kDa"
                            data-action="wb-strip-field"
                            data-assay-id="${escapeHtml(wb.assayId)}"
                            data-strip-id="${escapeHtml(s.id)}"
                            data-field="kdaLabel"
                          />
                          <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
                            ${iconHtml('upload', 'w-3 h-3')}
                            <span>${s.mediaId ? '替换 ECL' : '上传 ECL'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              class="lab-sr-only"
                              data-action="wb-import-strip-image"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-strip-id="${escapeHtml(s.id)}"
                            />
                          </label>
                          <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
                            ${iconHtml('layers', 'w-3 h-3')}
                            <span>${s.markerMediaId ? '替换 Marker 图' : '白光 Marker 图'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              class="lab-sr-only"
                              data-action="wb-import-strip-marker"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-strip-id="${escapeHtml(s.id)}"
                            />
                          </label>
                          ${
                            s.markerMediaId
                              ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-clear-strip-marker" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}">移除 Marker</button>`
                              : ''
                          }
                        </div>
                        <div class="lab-btn-row-tight lab-wrap">
                          <label class="lab-row-inline lab-text-xs" style="cursor: pointer; margin-right: 4px;">
                            <input
                              type="checkbox"
                              data-action="wb-strip-field"
                              data-assay-id="${escapeHtml(wb.assayId)}"
                              data-strip-id="${escapeHtml(s.id)}"
                              data-field="isLoadingControl"
                              ${s.isLoadingControl ? 'checked' : ''}
                            />
                            内参
                          </label>
                          <label class="lab-row-inline lab-text-xs" style="cursor: pointer; margin-right: 4px;">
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

                      ${
                        s.markerMediaId
                          ? `<div class="lab-inset-box lab-stack-xs">
                              <div class="lab-row-between lab-wrap">
                                <span class="lab-label-sm">双通道叠加配准（${escapeHtml(s.markerImageName || '白光 Marker')}）</span>
                                <div class="lab-pill-group">
                                  <button type="button" class="lab-pill ${mode === 'merged' ? 'is-active' : ''}" data-action="wb-strip-overlay-mode" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-mode="merged">合并</button>
                                  <button type="button" class="lab-pill ${mode === 'ecl' ? 'is-active' : ''}" data-action="wb-strip-overlay-mode" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-mode="ecl">纯 ECL</button>
                                  <button type="button" class="lab-pill ${mode === 'marker' ? 'is-active' : ''}" data-action="wb-strip-overlay-mode" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-mode="marker">纯 Marker</button>
                                </div>
                              </div>
                              <div class="lab-grid-3">
                                <label class="lab-field">
                                  <span class="lab-label-sm">Marker 透明度 (<span class="lab-mono">${opacityPct}%</span>)</span>
                                  <input type="range" min="0" max="1" step="0.05" value="${s.overlayOpacity ?? 0.45}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="overlayOpacity" />
                                </label>
                                <label class="lab-field">
                                  <span class="lab-label-sm">X 偏移 px (<span class="lab-mono">${s.overlayOffsetX ?? 0}</span>)</span>
                                  <input type="range" min="-120" max="120" step="1" value="${s.overlayOffsetX ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="overlayOffsetX" />
                                </label>
                                <label class="lab-field">
                                  <span class="lab-label-sm">Y 偏移 px (<span class="lab-mono">${s.overlayOffsetY ?? 0}</span>)</span>
                                  <input type="range" min="-60" max="60" step="1" value="${s.overlayOffsetY ?? 0}" data-action="wb-strip-field" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(s.id)}" data-field="overlayOffsetY" />
                                </label>
                              </div>
                            </div>`
                          : ''
                      }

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

function renderWbDensitometryView(state, wb) {
  const strips = Array.isArray(wb.strips) ? wb.strips : [];
  if (strips.length === 0) {
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('barChart', 'w-5 h-5')}</div>
        <div class="lab-title-md">尚未添加待定量条带</div>
        <p class="lab-help-text" style="margin: 6px auto 14px;">请先前往「多条带拼图」新增条带膜并上传原始 ECL 曝光图。</p>
        <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="wb-set-view" data-mode="montage">前往多条带拼图</button>
      </div>
    `;
  }

  const activeStrip =
    strips.find((s) => s.id === state.wbSelectedQuantStripId) || strips[0];
  const sampleLabels =
    Array.isArray(wb.laneHeaderLabels) && wb.laneHeaderLabels.length > 0
      ? wb.laneHeaderLabels
      : (wb.lanes || []).filter((l) => !l.isMarker).map((l) => l.label);

  const laneGroups = Array.isArray(wb.densitometry?.laneGroups) ? wb.densitometry.laneGroups : [];
  const resolvedGroups = sampleLabels.map((lbl, idx) => String(laneGroups[idx] || '').trim() || inferLaneGroupName(lbl));
  const uniqueGroups = Array.from(new Set(resolvedGroups.filter(Boolean)));
  const summary = computeWbQuantSummary(wb);
  const activeChartId =
    (state.wbQuantChartTargetId && summary.targets.some((t) => t.stripId === state.wbQuantChartTargetId)
      ? state.wbQuantChartTargetId
      : summary.targets[0]?.stripId) || null;
  const activeTargetSummary = summary.targets.find((t) => t.stripId === activeChartId) || summary.targets[0] || null;
  const firstRoi = (activeStrip.rois || [])[0] || { yPct: 0.24, hPct: 0.52 };

  return `
    <div class="lab-stack-lg">
      <section class="lab-card lab-stack-md">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-title-md">原始像素 ROI 灰度定量</div>
            <div class="lab-help-text">严格基于未拉伸的原始 ECL 像素扣背景（橙色区域为上下局域背景带），可拖拽单个泳道框微调位置。</div>
          </div>
          <div class="lab-btn-row lab-wrap">
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="wb-init-rois" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}">
              ${iconHtml('crosshair', 'w-3 h-3')}
              <span>一键等分泳道 ROI</span>
            </button>
            <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="wb-remeasure-strip" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}">
              重新计算灰度
            </button>
          </div>
        </div>

        <div class="lab-row-between lab-wrap">
          <div class="lab-pill-group">
            ${strips
              .map(
                (s) => `<button type="button" class="lab-pill ${s.id === activeStrip.id ? 'is-active' : ''}" data-action="wb-select-quant-strip" data-strip-id="${escapeHtml(s.id)}">${escapeHtml(s.label || 'Strip')}${s.isLoadingControl ? ' (内参)' : ''}</button>`
              )
              .join('')}
          </div>
          <div class="lab-pill-group">
            <button type="button" class="lab-pill ${(activeStrip.polarity || 'dark_on_light') === 'dark_on_light' ? 'is-active' : ''}" data-action="wb-strip-polarity" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}" data-polarity="dark_on_light">白底黑带</button>
            <button type="button" class="lab-pill ${activeStrip.polarity === 'light_on_dark' ? 'is-active' : ''}" data-action="wb-strip-polarity" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}" data-polarity="light_on_dark">黑底白带</button>
          </div>
        </div>

        <div class="lab-wb-roi-wrap">
          <canvas
            id="wb-roi-canvas"
            class="lab-wb-roi-canvas"
            data-assay-id="${escapeHtml(wb.assayId)}"
            data-strip-id="${escapeHtml(activeStrip.id)}"
          ></canvas>
        </div>

        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-label-sm">统一垂直起点 Y (<span class="lab-mono">${Math.round((firstRoi.yPct || 0.24) * 100)}%</span>)</span>
            <input type="range" min="0.02" max="0.85" step="0.01" value="${firstRoi.yPct ?? 0.24}" data-action="wb-roi-band-slider" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}" data-key="yPct" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">统一框高度 H (<span class="lab-mono">${Math.round((firstRoi.hPct || 0.52) * 100)}%</span>)</span>
            <input type="range" min="0.08" max="0.90" step="0.01" value="${firstRoi.hPct ?? 0.52}" data-action="wb-roi-band-slider" data-assay-id="${escapeHtml(wb.assayId)}" data-strip-id="${escapeHtml(activeStrip.id)}" data-key="hPct" />
          </label>
        </div>
      </section>

      <div class="lab-grid-2">
        <section class="lab-card lab-stack-md">
          <div class="lab-title-sm">内参与分组归一化设置</div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">内参条带 (Loading Control)</span>
              <select class="lab-input lab-input--sm" data-action="wb-quant-control-strip" data-assay-id="${escapeHtml(wb.assayId)}">
                <option value="">不扣内参（显示净积分灰度）</option>
                ${strips
                  .map((s) => `<option value="${escapeHtml(s.id)}" ${summary.controlStripId === s.id ? 'selected' : ''}>${escapeHtml(s.label || 'Strip')}</option>`)
                  .join('')}
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">归一化对照组 (= 1.0)</span>
              <select class="lab-input lab-input--sm" data-action="wb-quant-control-group" data-assay-id="${escapeHtml(wb.assayId)}">
                <option value="">不做对照组归一化</option>
                ${uniqueGroups
                  .map((g) => `<option value="${escapeHtml(g)}" ${(wb.densitometry?.controlGroup || '') === g ? 'selected' : ''}>${escapeHtml(g)}</option>`)
                  .join('')}
              </select>
            </label>
          </div>
          <div class="lab-stack-xs">
            <div class="lab-label-sm">泳道分组（默认自动去除尾号，可手改）</div>
            <div class="lab-wb-group-grid">
              ${sampleLabels
                .map(
                  (lbl, i) => `
                    <label class="lab-field">
                      <span class="lab-text-xs lab-text-muted lab-mono">${escapeHtml(lbl)}</span>
                      <input
                        type="text"
                        class="lab-input lab-input--sm"
                        value="${escapeHtml(resolvedGroups[i] || '')}"
                        data-action="wb-quant-lane-group"
                        data-assay-id="${escapeHtml(wb.assayId)}"
                        data-lane-index="${i}"
                      />
                    </label>
                  `
                )
                .join('')}
            </div>
          </div>
        </section>

        <section class="lab-card lab-stack-md">
          <div class="lab-row-between lab-wrap">
            <div class="lab-title-sm">统计柱状图（Mean ± SD）</div>
            <div class="lab-btn-row">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="wb-export-quant-png" data-assay-id="${escapeHtml(wb.assayId)}" data-target-id="${escapeHtml(activeChartId || '')}">导出 2× PNG</button>
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-export-quant-svg" data-assay-id="${escapeHtml(wb.assayId)}" data-target-id="${escapeHtml(activeChartId || '')}">SVG</button>
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="wb-export-quant-csv" data-assay-id="${escapeHtml(wb.assayId)}">Prism/Excel CSV</button>
            </div>
          </div>
          ${
            summary.targets.length > 1
              ? `<div class="lab-pill-group">
                  ${summary.targets
                    .map((t) => `<button type="button" class="lab-pill ${t.stripId === activeChartId ? 'is-active' : ''}" data-action="wb-select-quant-chart" data-strip-id="${escapeHtml(t.stripId)}">${escapeHtml(t.label)}</button>`)
                    .join('')}
                </div>`
              : ''
          }
          <div class="lab-wb-chart-wrap">
            ${renderWbQuantChartSvg(summary, { targetStripId: activeChartId, dark: state.theme === 'dark' })}
          </div>
        </section>
      </div>

      ${
        activeTargetSummary
          ? `<section class="lab-card lab-stack-sm">
              <div class="lab-title-sm">逐泳道定量明细 · ${escapeHtml(activeTargetSummary.label)}</div>
              <div class="lab-table-wrap">
                <table class="lab-table">
                  <thead>
                    <tr>
                      <th>泳道</th>
                      <th>分组</th>
                      <th class="lab-mono">原始均值</th>
                      <th class="lab-mono">局部背景</th>
                      <th class="lab-mono">净积分灰度</th>
                      ${activeTargetSummary.hasControl ? `<th class="lab-mono">内参灰度</th><th class="lab-mono">比值</th>` : ''}
                      <th class="lab-mono">归一化值</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${activeTargetSummary.rows
                      .map(
                        (r) => `
                          <tr>
                            <td class="lab-mono">${escapeHtml(r.laneLabel)}</td>
                            <td>${escapeHtml(r.group)}</td>
                            <td class="lab-mono">${r.rawMean}</td>
                            <td class="lab-mono">${r.bgMedian}</td>
                            <td class="lab-mono">${r.netIntDen}</td>
                            ${activeTargetSummary.hasControl ? `<td class="lab-mono">${r.controlIntDen ?? '-'}</td><td class="lab-mono">${r.ratio}</td>` : ''}
                            <td class="lab-mono lab-text-strong">${r.normalized}</td>
                          </tr>
                        `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </section>`
          : ''
      }
    </div>
  `;
}

export function renderWbWorkbench(state, wbs) {
  if (!Array.isArray(wbs) || wbs.length === 0) {
    return renderWbEmptyState();
  }

  const wb = wbs.find((w) => w.assayId === state.selectedWbId) || wbs[0];
  const viewMode =
    state.wbViewMode === 'montage'
      ? 'montage'
      : state.wbViewMode === 'densitometry'
        ? 'densitometry'
        : 'planner';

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
            <button
              type="button"
              class="lab-pill ${viewMode === 'densitometry' ? 'is-active' : ''}"
              data-action="wb-set-view"
              data-mode="densitometry"
            >灰度定量</button>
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

      ${
        viewMode === 'montage'
          ? renderWbMontageView(wb)
          : viewMode === 'densitometry'
            ? renderWbDensitometryView(state, wb)
            : renderWbPlannerView(state, wb)
      }
    </div>
  `;
}
