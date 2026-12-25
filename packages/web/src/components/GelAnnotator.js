import {
  DEFAULT_MARKER_PROFILES,
  DEFAULT_PROCESSING,
  GelImagePipeline,
  autoCropRect,
  buildGelNoteResultSidecar,
  detectMarkerRegion,
  drawGelOverlay,
  exportAnnotatedPngBlob,
  inspectImageHeader,
  projectOnLane,
  rectToLaneCorners,
  relabelBands,
  resolveTextOverlaps,
  sideAnchorOnLane,
  splitMarkerBand,
  transformContentGeometry,
  transformCropForRotation
} from '../../../gelnote-core/src/index.js';
import { escapeHtml, uid } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

// Runtime non-serializable cache (keeps heavy pixels & canvases out of JSON store)
const runtimePipelines = new Map(); // assayId -> { pipeline, mediaId, baseSize, processedImageData, pendingLoad }

export async function sha256Hex(buffer) {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const hash = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch (_err) {
    // Fallback when crypto.subtle is unavailable (e.g. non-secure context or opaque sandbox)
  }
  return `len-${buffer.byteLength}`;
}

export function getGelRuntime(assayId) {
  return runtimePipelines.get(assayId) || null;
}

export function clearGelRuntime(assayId) {
  runtimePipelines.delete(assayId);
}

export function setGelRuntimeImage(assayId, mediaId, imageData) {
  const pipeline = new GelImagePipeline();
  pipeline.setBaseImage(imageData);
  const processed = pipeline.getProcessedImageData(DEFAULT_PROCESSING);
  const entry = {
    pipeline,
    mediaId,
    baseSize: { width: imageData.width, height: imageData.height },
    processedImageData: processed,
    pendingLoad: false
  };
  runtimePipelines.set(assayId, entry);
  return entry;
}

export async function decodeImageFileToRecord(file) {
  const buf = await file.arrayBuffer();
  const sha256 = await sha256Hex(buf);
  let header = {};
  try {
    header = inspectImageHeader(new Uint8Array(buf));
  } catch (_e) {
    header = {};
  }

  const blob = new Blob([buf], { type: file.type || 'image/png' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解码图片（浏览器不支持该格式或文件损坏；Mac/Win TIFF 建议先转 PNG/JPG 或在专业版使用 UTIF）'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      mediaId: uid('media'),
      name: file.name,
      sha256,
      width: canvas.width,
      height: canvas.height,
      dpiX: header.dpiX || 300,
      dpiY: header.dpiY || 300,
      mimeType: blob.type,
      blob,
      imageData,
      createdAt: new Date().toISOString()
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function ensureGelMediaLoaded(assay, storageAdapter, onLoaded) {
  const mediaId = assay?.gelNote?.mediaId;
  if (!mediaId) return null;
  const existing = runtimePipelines.get(assay.assayId);
  if (existing && existing.mediaId === mediaId && existing.pipeline.baseImageData) {
    return existing;
  }
  if (existing?.pendingLoad) return null;

  runtimePipelines.set(assay.assayId, {
    pipeline: null,
    mediaId,
    pendingLoad: true
  });

  try {
    const rec = await storageAdapter.getMedia(mediaId);
    if (!rec || !rec.blob) {
      runtimePipelines.delete(assay.assayId);
      return null;
    }
    const url = URL.createObjectURL(rec.blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('媒体解码失败'));
        el.src = url;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
      const imageData = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
      const entry = setGelRuntimeImage(assay.assayId, mediaId, imageData);
      onLoaded?.();
      return entry;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (_err) {
    runtimePipelines.delete(assay.assayId);
    return null;
  }
}

export function getAllDnaMarkerProfiles(state) {
  const custom = Array.isArray(state?.customMarkerProfiles) ? state.customMarkerProfiles : [];
  return [...DEFAULT_MARKER_PROFILES, ...custom];
}

/**
 * Paint processed image + vector overlay directly onto #gelnote-canvas (ZERO toDataURL!).
 */
export function paintGelCanvas(rootEl, state, storageAdapter, onHydrated, draftDragBox = null) {
  const canvas = rootEl.querySelector('#gelnote-canvas');
  if (!canvas) return;
  const assayId = canvas.dataset.assayId;
  const gel = state.assays.find((a) => a.assayId === assayId && a.type === 'dna_gel');
  if (!gel || !gel.gelNote?.mediaId) return;

  const entry = runtimePipelines.get(assayId);
  if (!entry || !entry.pipeline?.baseImageData) {
    void ensureGelMediaLoaded(gel, storageAdapter, onHydrated);
    return;
  }

  const proc = gel.gelNote.processing || DEFAULT_PROCESSING;
  const processed = entry.pipeline.getProcessedImageData(proc);
  entry.processedImageData = processed;

  if (canvas.width !== processed.width || canvas.height !== processed.height) {
    canvas.width = processed.width;
    canvas.height = processed.height;
  }
  const ctx = canvas.getContext('2d');
  ctx.putImageData(processed, 0, 0);

  drawGelOverlay(ctx, {
    imageData: processed,
    content: {
      markers: gel.gelNote.markers || [],
      annotations: gel.gelNote.annotations || []
    },
    profiles: getAllDnaMarkerProfiles(state),
    settings: { showFarLeader: true, leaderThreshold: 1.5 },
    showGuides: true,
    selectedTarget: state.gelNoteSelectedTarget || null
  });

  if (draftDragBox) {
    ctx.save();
    ctx.strokeStyle = '#FBBF24';
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    const x = Math.min(draftDragBox.x1, draftDragBox.x2);
    const y = Math.min(draftDragBox.y1, draftDragBox.y2);
    const w = Math.abs(draftDragBox.x2 - draftDragBox.x1);
    const h = Math.abs(draftDragBox.y2 - draftDragBox.y1);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

export function renderGelAnnotatorSection(state, gel) {
  const allProfiles = getAllDnaMarkerProfiles(state);
  const customProfiles = allProfiles.filter((p) => p.custom);
  const gn = gel.gelNote || {
    mediaId: null,
    imageName: '',
    imageSha256: '',
    width: 0,
    height: 0,
    dpiX: 300,
    dpiY: 300,
    syncImageToCloud: false,
    processing: { ...DEFAULT_PROCESSING },
    markers: [],
    annotations: [],
    sidecar: null
  };
  const proc = { ...DEFAULT_PROCESSING, ...(gn.processing || {}) };
  const tool = state.gelNoteTool || 'marker';
  const activeProfileId =
    allProfiles.some((p) => p.id === state.gelNoteProfileId)
      ? state.gelNoteProfileId
      : 'profile-vazyme-dl2000-plus';
  const markers = gn.markers || [];
  const annotations = gn.annotations || [];
  const selectedMarker = markers.find((m) => m.id === state.gelNoteSelectedMarkerId) || markers[0] || null;
  const selectedProfile = selectedMarker
    ? allProfiles.find((p) => p.id === selectedMarker.profileId)
    : allProfiles.find((p) => p.id === activeProfileId);

  const renderProfileOptions = (selectedId) => `
    <optgroup label="内置 DNA Marker">
      ${DEFAULT_MARKER_PROFILES.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (${p.bands.length}条)</option>`
      ).join('')}
    </optgroup>
    ${
      customProfiles.length > 0
        ? `<optgroup label="自定义 Marker">
            ${customProfiles
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (${p.bands.length}条)</option>`
              )
              .join('')}
          </optgroup>`
        : ''
    }
  `;

  const sidecar = buildGelNoteResultSidecar({
    imageName: gn.imageName || gel.name,
    imageSha256: gn.imageSha256 || '',
    marker: selectedMarker,
    profile: selectedProfile,
    manualEdits: (selectedMarker?.bands || []).filter((b) => b.manual).length,
    processing: proc,
    reviewedBy: gn.sidecar?.reviewedBy || null,
    reviewedAt: gn.sidecar?.reviewedAt || null
  });

  if (!gn.mediaId) {
    return `
      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <div class="lab-eyebrow">GelNote 高速胶图引擎 · 256-LUT + 独立 Blob 原图存储</div>
            <h2 class="lab-title-md">导入真实电泳胶图并自动检测 Marker</h2>
            <p class="lab-help-text">原图像素永不修改；条带数与 Marker 不一致时严格提示，绝不静默错标 bp。</p>
          </div>
          <div class="lab-btn-row lab-wrap">
            <label class="lab-btn lab-btn--primary lab-btn--glove lab-file-label">
              导入 PNG / JPG 胶图
              <input type="file" accept="image/png,image/jpeg,image/webp" class="lab-sr-only" data-action="gelnote-import-image" data-assay-id="${escapeHtml(gel.assayId)}" />
            </label>
            <label class="lab-btn lab-btn--secondary lab-btn--glove lab-file-label">
              📷 相机直拍胶图
              <input type="file" accept="image/*" capture="environment" class="lab-sr-only" data-action="gelnote-import-image" data-assay-id="${escapeHtml(gel.assayId)}" />
            </label>
          </div>
        </div>
      </section>
    `;
  }

  return `
    <section class="lab-card">
      <div class="lab-card-subhead lab-wrap">
        <div>
          <div class="lab-eyebrow">GelNote 真实胶图标注 · ${escapeHtml(gn.imageName)} (${gn.width}×${gn.height}px · ${gn.dpiX || 300} DPI)</div>
          <h2 class="lab-title-md">${escapeHtml(gel.name)} — 实时图像处理与 Marker 检测</h2>
        </div>
        <div class="lab-btn-row lab-wrap">
          <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
            更换胶图
            <input type="file" accept="image/png,image/jpeg,image/webp" class="lab-sr-only" data-action="gelnote-import-image" data-assay-id="${escapeHtml(gel.assayId)}" />
          </label>
          <label class="lab-btn lab-btn--secondary lab-btn--sm lab-file-label">
            📷 直拍替换
            <input type="file" accept="image/*" capture="environment" class="lab-sr-only" data-action="gelnote-import-image" data-assay-id="${escapeHtml(gel.assayId)}" />
          </label>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-export-png" data-assay-id="${escapeHtml(gel.assayId)}" data-scale="2" data-dpi="600">
            导出 2× / 600 DPI PNG
          </button>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-export-project" data-assay-id="${escapeHtml(gel.assayId)}">
            导出 .gelnote.json
          </button>
        </div>
      </div>

      <div class="lab-gelnote-toolbar">
        <div class="lab-pill-group">
          <span class="lab-text-xs lab-text-muted">工具：</span>
          <button type="button" class="lab-pill ${tool === 'marker' ? 'is-active' : ''}" data-action="gelnote-tool" data-tool="marker">框选 Marker 泳道</button>
          <button type="button" class="lab-pill ${tool === 'add-band' ? 'is-active' : ''}" data-action="gelnote-tool" data-tool="add-band">点击补条带</button>
          <button type="button" class="lab-pill ${tool === 'text' ? 'is-active' : ''}" data-action="gelnote-tool" data-tool="text">点击加文字标注</button>
          <button type="button" class="lab-pill ${tool === 'select' ? 'is-active' : ''}" data-action="gelnote-tool" data-tool="select">点选/删除</button>
        </div>

        <div class="lab-row-inline lab-wrap">
          <label class="lab-row-inline">
            <span class="lab-text-xs lab-text-muted">新框选默认型号：</span>
            <select class="lab-input lab-input--sm" data-action="gelnote-default-profile" data-assay-id="${escapeHtml(gel.assayId)}">
              ${renderProfileOptions(activeProfileId)}
            </select>
          </label>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="open-custom-marker-modal">
            + 自定义型号
          </button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-auto-layout" data-assay-id="${escapeHtml(gel.assayId)}">
            文字自动避让
          </button>
        </div>
      </div>

      <div class="lab-gelnote-layout">
        <div class="lab-gelnote-canvas-wrap">
          <canvas
            id="gelnote-canvas"
            class="lab-gelnote-canvas"
            data-assay-id="${escapeHtml(gel.assayId)}"
            data-tool="${escapeHtml(tool)}"
          ></canvas>
          <div class="lab-text-xs lab-text-muted" style="margin-top: 6px;">
            ${
              tool === 'marker'
                ? '提示：在胶图上按住左键拖拽框选 Marker 泳道，可连续框选多个 Marker（各自独立选型号）。'
                : tool === 'add-band'
                  ? '提示：点击当前 Marker 泳道位置补充漏检条带，数量与型号一致后自动赋值 bp。'
                  : tool === 'text'
                    ? '提示：点击胶图任意位置输入样本名或目标产物 bp（如 M-05 WT 420bp）。'
                    : '提示：点击已有条带或文字标签查看/删除。'
            }
          </div>
        </div>

        <aside class="lab-gelnote-sidebar lab-stack-sm">
          <div class="lab-inset-box">
            <div class="lab-row-between">
              <span class="lab-label-sm">图像几何与 256-LUT 增强</span>
              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-reset-proc" data-assay-id="${escapeHtml(gel.assayId)}">重置</button>
            </div>
            <div class="lab-btn-row-tight lab-wrap" style="margin-top: 8px;">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-geom" data-op="rot-90" data-assay-id="${escapeHtml(gel.assayId)}">↺ 90°</button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-geom" data-op="rot+90" data-assay-id="${escapeHtml(gel.assayId)}">↻ 90°</button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-geom" data-op="mirrorX" data-assay-id="${escapeHtml(gel.assayId)}">水平镜像</button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-geom" data-op="autoCrop" data-assay-id="${escapeHtml(gel.assayId)}">自动裁边</button>
            </div>
            <div class="lab-stack-xs" style="margin-top: 10px;">
              <label class="lab-row-between lab-text-xs">
                <span>亮度 (<span class="lab-mono">${proc.brightness}</span>)</span>
                <input type="range" min="0.4" max="2.2" step="0.05" value="${proc.brightness}" data-action="gelnote-proc-slider" data-key="brightness" data-assay-id="${escapeHtml(gel.assayId)}" />
              </label>
              <label class="lab-row-between lab-text-xs">
                <span>对比度 (<span class="lab-mono">${proc.contrast}</span>)</span>
                <input type="range" min="0.4" max="2.4" step="0.05" value="${proc.contrast}" data-action="gelnote-proc-slider" data-key="contrast" data-assay-id="${escapeHtml(gel.assayId)}" />
              </label>
              <label class="lab-row-between lab-text-xs">
                <span>Gamma (<span class="lab-mono">${proc.gamma}</span>)</span>
                <input type="range" min="0.3" max="2.2" step="0.05" value="${proc.gamma}" data-action="gelnote-proc-slider" data-key="gamma" data-assay-id="${escapeHtml(gel.assayId)}" />
              </label>
              <div class="lab-btn-row-tight lab-wrap" style="margin-top: 4px;">
                <label class="lab-row-inline lab-text-xs"><input type="checkbox" data-action="gelnote-proc-flag" data-key="invert" data-assay-id="${escapeHtml(gel.assayId)}" ${proc.invert ? 'checked' : ''} /> 反相</label>
                <label class="lab-row-inline lab-text-xs"><input type="checkbox" data-action="gelnote-proc-flag" data-key="grayscale" data-assay-id="${escapeHtml(gel.assayId)}" ${proc.grayscale ? 'checked' : ''} /> 灰度</label>
                <label class="lab-row-inline lab-text-xs"><input type="checkbox" data-action="gelnote-proc-flag" data-key="backgroundEqualization" data-assay-id="${escapeHtml(gel.assayId)}" ${proc.backgroundEqualization ? 'checked' : ''} /> 背景均衡</label>
              </div>
            </div>
          </div>

          <div class="lab-inset-box">
            <div class="lab-row-between">
              <span class="lab-label-sm">已检测 Marker (${markers.length})</span>
              ${
                selectedMarker
                  ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-toggle-side" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}">标签放${selectedMarker.labelSide === 'left' ? '右侧' : '左侧'}</button>`
                  : ''
              }
            </div>
            ${
              markers.length > 0
                ? `<div class="lab-marker-chip-list">
                    ${markers
                      .map((m, idx) => {
                        const mp = allProfiles.find((p) => p.id === m.profileId);
                        const isSel = selectedMarker?.id === m.id;
                        const dotCls = m.warning ? 'is-amber' : 'is-sage';
                        return `
                          <button
                            type="button"
                            class="lab-marker-chip ${isSel ? 'is-active' : ''}"
                            data-action="gelnote-select-marker"
                            data-marker-id="${escapeHtml(m.id)}"
                          >
                            <span class="lab-sync-dot ${dotCls}"></span>
                            <span class="lab-mono">M${idx + 1}</span>
                            <span>${escapeHtml(mp?.displayName || mp?.name || '未指定')}</span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>`
                : ''
            }
            ${
              selectedMarker
                ? `
                  <label class="lab-field" style="margin-top: 8px;">
                    <span class="lab-text-xs lab-text-muted">当前 Marker 型号（独立生效）</span>
                    <select class="lab-input lab-input--sm" data-action="gelnote-marker-profile" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}">
                      ${renderProfileOptions(selectedMarker.profileId)}
                    </select>
                  </label>
                  ${
                    selectedMarker.warning
                      ? `<div class="lab-tip-callout" style="margin-top: 8px;">
                          <div class="lab-tip-icon">${iconHtml('alert', 'w-4')}</div>
                          <div class="lab-text-xs">${escapeHtml(selectedMarker.warning)}</div>
                        </div>`
                      : `<div class="lab-text-xs lab-text-sage" style="margin-top: 6px;">
                          ✓ 条带数匹配 (${selectedMarker.bands.length}/${selectedProfile?.bands?.length || '?'}) · 置信度 ${Math.round((selectedMarker.confidence || 0) * 100)}%
                        </div>`
                  }
                  <div class="lab-stack-xs" style="margin-top: 8px; max-height: 185px; overflow-y: auto;">
                    ${(selectedMarker.bands || [])
                      .map(
                        (b, idx) => `
                          <div class="lab-row-between lab-text-xs" style="padding: 4px 6px; background: var(--lab-surface); border-radius: 6px; border: 1px solid var(--lab-border);">
                            <span class="lab-mono">#${idx + 1} · ${b.bp ? `<strong>${b.bp} bp</strong>` : '<span class="lab-text-danger">未赋值</span>'}</span>
                            <div class="lab-btn-row-tight">
                              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-split-band" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}" data-band-id="${escapeHtml(b.id)}">拆分双带</button>
                              <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-del-band" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}" data-band-id="${escapeHtml(b.id)}">删</button>
                            </div>
                          </div>
                        `
                      )
                      .join('')}
                  </div>
                  <div class="lab-btn-row" style="margin-top: 8px;">
                    <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-toggle-marker-vis" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}">
                      ${selectedMarker.visible === false ? '显示 Marker' : '隐藏 Marker'}
                    </button>
                    <button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="gelnote-del-marker" data-assay-id="${escapeHtml(gel.assayId)}" data-marker-id="${escapeHtml(selectedMarker.id)}">
                      删除 Marker
                    </button>
                  </div>
                `
                : `<div class="lab-text-xs lab-text-muted" style="margin-top: 6px;">尚未框选 Marker 泳道，请在左侧胶图拖拽框选。</div>`
            }
          </div>

          <div class="lab-inset-box">
            <div class="lab-row-between">
              <span class="lab-label-sm">文字标注 (${annotations.length}) & 溯源</span>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="gelnote-confirm-review" data-assay-id="${escapeHtml(gel.assayId)}">
                ${gn.sidecar?.reviewedBy ? '✓ 已人工复核' : '确认复核并记录'}
              </button>
            </div>
            ${
              annotations.length > 0
                ? `<div class="lab-stack-xs" style="margin-top: 6px; max-height: 110px; overflow-y: auto;">
                    ${annotations
                      .map(
                        (a) => `
                          <div class="lab-row-between lab-text-xs">
                            <span>${escapeHtml(a.text || a.kind)}</span>
                            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="gelnote-del-ann" data-assay-id="${escapeHtml(gel.assayId)}" data-ann-id="${escapeHtml(a.id)}">删</button>
                          </div>
                        `
                      )
                      .join('')}
                  </div>`
                : ''
            }
            <div class="lab-text-xs lab-text-muted lab-mono" style="margin-top: 8px; word-break: break-all;">
              SHA-256: ${escapeHtml((gn.imageSha256 || '').slice(0, 16) || 'local')}… · needsReview: ${String(sidecar.needsReview)}
            </div>
            <label class="lab-row-inline lab-text-xs" style="margin-top: 8px;">
              <input type="checkbox" data-action="gelnote-toggle-cloud-media" data-assay-id="${escapeHtml(gel.assayId)}" ${gn.syncImageToCloud ? 'checked' : ''} />
              <span>允许同步此胶图原图至云盘 <code>/LabAssistant/media/</code></span>
            </label>
          </div>
        </aside>
      </div>
    </section>
  `;
}

export function applyGelGeometryOp(gel, op, entry) {
  const gn = gel.gelNote;
  const cur = { ...DEFAULT_PROCESSING, ...(gn.processing || {}) };
  let next = { ...cur };
  if (op === 'rot-90') {
    next.rotation = cur.rotation - 90;
    next.crop = transformCropForRotation(cur.crop, entry.baseSize.width, entry.baseSize.height, -90);
  } else if (op === 'rot+90') {
    next.rotation = cur.rotation + 90;
    next.crop = transformCropForRotation(cur.crop, entry.baseSize.width, entry.baseSize.height, 90);
  } else if (op === 'mirrorX') {
    next.mirrorX = !cur.mirrorX;
  } else if (op === 'autoCrop') {
    const geomData = entry.pipeline.getGeometryImageData({ ...cur, crop: null });
    const rect = autoCropRect(geomData);
    if (rect) next.crop = rect;
  } else if (op === 'reset') {
    next = { ...DEFAULT_PROCESSING };
  }

  const mapped = transformContentGeometry(
    {
      processing: cur,
      markers: gn.markers || [],
      annotations: gn.annotations || []
    },
    entry.baseSize,
    next
  );
  gn.processing = mapped.processing;
  gn.markers = mapped.markers;
  gn.annotations = mapped.annotations;
}

export function handleAddBandOnMarker(gel, markerId, pt, entry, profiles = DEFAULT_MARKER_PROFILES) {
  const gn = gel.gelNote;
  const marker = (gn.markers || []).find((m) => m.id === markerId);
  if (!marker) return;
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_MARKER_PROFILES;
  const profile = list.find((p) => p.id === marker.profileId) || null;
  const proj = projectOnLane(marker, pt);
  const side = marker.labelSide || 'right';
  const anchor = sideAnchorOnLane(marker, proj.t, side);
  const unit = Math.min(entry.processedImageData.width, entry.processedImageData.height);
  const fontPx = Math.max(10, (marker.fontSize || 0.022) * unit);

  const nextBand = {
    id: uid('band'),
    t: proj.t,
    point: anchor,
    labelPoint: { x: anchor.x + (side === 'right' ? fontPx * 1.55 + 5 : -(fontPx * 1.55 + 5)), y: anchor.y },
    manual: true,
    confidence: 1,
    labelVisible: true
  };
  const merged = [...(marker.bands || []), nextBand].sort(
    (a, b) => projectOnLane(marker, a.point).t - projectOnLane(marker, b.point).t
  );
  const relabeled = relabelBands({ ...marker, bands: merged }, profile, fontPx);
  gn.markers = gn.markers.map((m) => (m.id === markerId ? relabeled : m));
}

export function handleDetectMarkerBox(gel, box, profileId, entry, profiles = DEFAULT_MARKER_PROFILES) {
  const gn = gel.gelNote;
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_MARKER_PROFILES;
  const profile = list.find((p) => p.id === profileId) || list[4] || DEFAULT_MARKER_PROFILES[4];
  const imgData = entry.processedImageData || entry.pipeline.getProcessedImageData(gn.processing || DEFAULT_PROCESSING);
  const unit = Math.min(imgData.width, imgData.height);
  const fontPx = Math.max(10, 0.022 * unit);
  const region = {
    id: uid('marker'),
    corners: rectToLaneCorners(box.x1, box.y1, box.x2, box.y2),
    profileId: profile.id,
    status: 'confirmed',
    labelSide: profile.labelSide || 'right',
    polarity: 'auto',
    sensitivity: 60,
    fontSize: 0.022,
    visible: true,
    locked: false
  };
  const detected = detectMarkerRegion(region, imgData, profile, fontPx);
  gn.markers = [...(gn.markers || []), detected];
  return detected;
}

export function handleSplitBand(gel, markerId, bandId, entry, profiles = DEFAULT_MARKER_PROFILES) {
  const gn = gel.gelNote;
  const marker = (gn.markers || []).find((m) => m.id === markerId);
  if (!marker) return;
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_MARKER_PROFILES;
  const profile = list.find((p) => p.id === marker.profileId) || null;
  const imgData = entry.processedImageData || entry.pipeline.getProcessedImageData(gn.processing || DEFAULT_PROCESSING);
  const fontPx = Math.max(10, 0.022 * Math.min(imgData.width, imgData.height));
  const updated = splitMarkerBand(marker, imgData, bandId, profile, fontPx);
  gn.markers = gn.markers.map((m) => (m.id === markerId ? updated : m));
}

export async function triggerAnnotatedPngExport(gel, entry, { scale = 2, dpi = 600, profiles = DEFAULT_MARKER_PROFILES } = {}) {
  const gn = gel.gelNote;
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_MARKER_PROFILES;
  const imgData = entry.processedImageData || entry.pipeline.getProcessedImageData(gn.processing || DEFAULT_PROCESSING);
  const blob = await exportAnnotatedPngBlob({
    imageData: imgData,
    content: {
      markers: gn.markers || [],
      annotations: gn.annotations || []
    },
    profiles: list,
    scale,
    dpiX: dpi,
    dpiY: dpi
  });
  return blob;
}

export function triggerAutoLayout(gel, entry, profiles = DEFAULT_MARKER_PROFILES) {
  const gn = gel.gelNote;
  const list = Array.isArray(profiles) && profiles.length ? profiles : DEFAULT_MARKER_PROFILES;
  const imgData = entry.processedImageData || entry.pipeline.getProcessedImageData(gn.processing || DEFAULT_PROCESSING);
  const laid = resolveTextOverlaps(
    {
      markers: gn.markers || [],
      annotations: gn.annotations || []
    },
    { width: imgData.width, height: imgData.height },
    list,
    { type: 'all' }
  );
  gn.markers = laid.markers;
  gn.annotations = laid.annotations;
}
