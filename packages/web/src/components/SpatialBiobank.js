import { STORAGE_ZONES, parseFreezerLocation } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

const ZONE_META = {
  '-80℃': { label: '-80℃', tone: 'info' },
  '-20℃': { label: '-20℃', tone: 'sage' },
  '4℃': { label: '4℃', tone: 'amber' },
  LN2: { label: '液氮罐', tone: 'danger' }
};

function computeBoxStats(box) {
  const total = Math.max(1, Number(box.rows || 9) * Number(box.cols || 9));
  const stored = Object.values(box.slots || {}).filter((s) => s.status !== 'used').length;
  return { total, stored };
}

export function renderSpatialBiobank(state) {
  const boxes = Array.isArray(state.biobank) ? state.biobank : [];
  if (boxes.length === 0) {
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('thermometer', 'w-5 h-5')}</div>
        <div class="lab-title-md">尚无冻存盒</div>
        <p class="lab-help-text" style="max-width: 440px; margin: 6px auto 16px;">
          首页仅展示简洁的冻存盒名称卡片，点击任意卡片即可进入该盒的独立网格详情页。
        </p>
        <div class="lab-btn-row lab-wrap" style="justify-content: center;">
          <button type="button" class="lab-btn lab-btn--secondary" data-action="open-cryo-photo-modal" data-mode="new">
            ${iconHtml('camera', 'w-4 h-4')}
            <span>拍照新建冻存盒</span>
          </button>
          <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-box-modal">
            ${iconHtml('plus', 'w-4 h-4')}
            <span>新建冻存盒</span>
          </button>
        </div>
      </div>
    `;
  }

  const enriched = boxes.map((box) => {
    const loc = parseFreezerLocation(box.freezerLocation, box);
    return { box, ...loc, stats: computeBoxStats(box) };
  });

  const zoneCounts = { all: enriched.length };
  for (const z of STORAGE_ZONES) {
    zoneCounts[z] = enriched.filter((e) => e.storageZone === z).length;
  }

  const activeZone = state.biobankZoneFilter || 'all';
  const filtered = activeZone === 'all' ? enriched : enriched.filter((e) => e.storageZone === activeZone);

  return `
    <div class="lab-stack-md">
      <div class="lab-toolbar lab-wrap">
        <div class="lab-pill-group">
          <button
            type="button"
            class="lab-pill ${activeZone === 'all' ? 'is-active' : ''}"
            data-action="set-biobank-zone-filter"
            data-zone="all"
          >全部 (${zoneCounts.all})</button>
          ${STORAGE_ZONES.map(
            (z) => `
              <button
                type="button"
                class="lab-pill ${activeZone === z ? 'is-active' : ''}"
                data-action="set-biobank-zone-filter"
                data-zone="${escapeHtml(z)}"
              >${escapeHtml(ZONE_META[z]?.label || z)} (${zoneCounts[z]})</button>
            `
          ).join('')}
        </div>
        <div class="lab-btn-row-tight lab-wrap">
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-cryo-photo-modal" data-mode="new">
            ${iconHtml('camera', 'w-3 h-3')}
            <span>拍照新建</span>
          </button>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-box-modal">
            ${iconHtml('plus', 'w-3 h-3')}
            <span>新建冻存盒</span>
          </button>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="lab-card lab-empty-inline">该温区下暂无冻存盒</div>`
          : `<div class="lab-spatial-name-grid">
              ${filtered
                .map(({ box, storageZone, freezerName, shelfRack, stats }) => {
                  const meta = ZONE_META[storageZone] || { label: storageZone, tone: 'sage' };
                  const locParts = [freezerName, shelfRack].filter(Boolean).join(' · ');
                  return `
                    <button
                      type="button"
                      class="lab-spatial-name-card"
                      data-action="open-spatial-box"
                      data-box-id="${escapeHtml(box.boxId)}"
                    >
                      <div class="lab-spatial-box-name">${escapeHtml(box.name)}</div>
                      <div class="lab-row-between" style="width: 100%; gap: 8px;">
                        <span class="lab-row-inline lab-text-xs lab-text-muted" style="gap: 6px; min-width: 0;">
                          <span class="lab-spatial-zone-dot is-${meta.tone}"></span>
                          <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(meta.label)}${locParts ? ` · ${escapeHtml(locParts)}` : ''}</span>
                        </span>
                        <span class="lab-badge lab-badge--neutral lab-mono">${stats.stored}/${stats.total}</span>
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `;
}
