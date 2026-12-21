import { STORAGE_ZONES, parseFreezerLocation } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

const ZONE_META = {
  '-80℃': { label: '-80℃ 超低温冰箱', tone: 'info' },
  '-20℃': { label: '-20℃ 低温冰箱', tone: 'sage' },
  '4℃': { label: '4℃ 冷藏柜', tone: 'amber' },
  LN2: { label: '液氮罐 (LN2)', tone: 'danger' }
};

function computeBoxStats(box) {
  const total = Math.max(1, Number(box.rows || 9) * Number(box.cols || 9));
  const vals = Object.values(box.slots || {});
  const stored = vals.filter((s) => s.status !== 'used').length;
  const used = vals.filter((s) => s.status === 'used').length;
  const empty = Math.max(0, total - stored);
  const pct = Math.min(100, Math.round((stored / total) * 100));
  const heatClass = pct >= 90 ? 'is-danger' : pct >= 75 ? 'is-amber' : 'is-sage';
  return { total, stored, used, empty, pct, heatClass };
}

export function renderSpatialBiobank(state) {
  const boxes = Array.isArray(state.biobank) ? state.biobank : [];
  if (boxes.length === 0) {
    return `
      <div class="lab-card lab-empty-state">
        <div class="lab-empty-icon">${iconHtml('thermometer', 'w-5 h-5')}</div>
        <div class="lab-title-md">尚无空间冻存盒记录</div>
        <p class="lab-help-text" style="max-width: 440px; margin: 6px auto 16px;">
          按「-80℃ / -20℃ / 4℃ / 液氮罐 → 设备 → 架层 → 冻存盒」直观管理全部样本位置与容量热力条。
        </p>
        <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-box-modal">
          ${iconHtml('plus', 'w-4 h-4')}
          <span>新建冻存盒</span>
        </button>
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

  // Build Zone -> Freezer -> Rack -> Box cards tree
  const zoneMap = new Map();
  for (const z of STORAGE_ZONES) {
    const zoneItems = filtered.filter((e) => e.storageZone === z);
    if (!zoneItems.length) continue;
    const freezerMap = new Map();
    for (const item of zoneItems) {
      if (!freezerMap.has(item.freezerName)) freezerMap.set(item.freezerName, new Map());
      const rackMap = freezerMap.get(item.freezerName);
      if (!rackMap.has(item.shelfRack)) rackMap.set(item.shelfRack, []);
      rackMap.get(item.shelfRack).push(item);
    }
    zoneMap.set(z, freezerMap);
  }

  return `
    <div class="lab-stack-lg">
      <div class="lab-toolbar lab-wrap">
        <div class="lab-pill-group">
          <button
            type="button"
            class="lab-pill ${activeZone === 'all' ? 'is-active' : ''}"
            data-action="set-biobank-zone-filter"
            data-zone="all"
          >全部温区 (${zoneCounts.all})</button>
          ${STORAGE_ZONES.map(
            (z) => `
              <button
                type="button"
                class="lab-pill ${activeZone === z ? 'is-active' : ''}"
                data-action="set-biobank-zone-filter"
                data-zone="${escapeHtml(z)}"
              >${escapeHtml(z === 'LN2' ? '液氮罐' : z)} (${zoneCounts[z]})</button>
            `
          ).join('')}
        </div>
        <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-box-modal">
          ${iconHtml('plus', 'w-3 h-3')}
          <span>新建冻存盒</span>
        </button>
      </div>

      ${
        zoneMap.size === 0
          ? `<div class="lab-card lab-empty-inline">该温区下暂无冻存盒</div>`
          : Array.from(zoneMap.entries())
              .map(([zone, freezerMap]) => {
                const meta = ZONE_META[zone] || { label: zone, tone: 'sage' };
                const totalBoxes = Array.from(freezerMap.values()).reduce(
                  (acc, rackMap) => acc + Array.from(rackMap.values()).reduce((a, arr) => a + arr.length, 0),
                  0
                );
                return `
                  <section class="lab-card lab-stack-md">
                    <div class="lab-row-between lab-wrap">
                      <div class="lab-row-inline">
                        <span class="lab-badge lab-badge--${meta.tone}">${escapeHtml(meta.label)}</span>
                        <span class="lab-text-xs lab-text-muted">${freezerMap.size} 台设备 · ${totalBoxes} 个盒子</span>
                      </div>
                    </div>

                    <div class="lab-stack-md">
                      ${Array.from(freezerMap.entries())
                        .map(([freezerName, rackMap]) => `
                          <div class="lab-spatial-freezer">
                            <div class="lab-spatial-freezer-head">
                              ${iconHtml('thermometer', 'w-4 h-4')}
                              <span>${escapeHtml(freezerName)}</span>
                            </div>
                            <div class="lab-stack-sm">
                              ${Array.from(rackMap.entries())
                                .map(([rackName, rackItems]) => `
                                  <div class="lab-spatial-rack">
                                    <div class="lab-text-xs lab-text-muted lab-spatial-rack-title">${escapeHtml(rackName)}</div>
                                    <div class="lab-spatial-box-grid">
                                      ${rackItems
                                        .map(({ box, stats }) => `
                                          <button
                                            type="button"
                                            class="lab-spatial-box-card"
                                            data-action="open-spatial-box"
                                            data-box-id="${escapeHtml(box.boxId)}"
                                          >
                                            <div class="lab-row-between">
                                              <span class="lab-text-strong lab-text-sm">${escapeHtml(box.name)}</span>
                                              <span class="lab-badge lab-badge--neutral lab-mono">${escapeHtml(box.specLabel)}</span>
                                            </div>
                                            <div class="lab-heat-track" aria-label="容量占用 ${stats.pct}%">
                                              <div class="lab-heat-fill ${stats.heatClass}" style="width: ${stats.pct}%;"></div>
                                            </div>
                                            <div class="lab-row-between lab-text-xs lab-text-muted lab-mono">
                                              <span>在库 ${stats.stored}/${stats.total}</span>
                                              <span>空位 ${stats.empty}</span>
                                            </div>
                                          </button>
                                        `)
                                        .join('')}
                                    </div>
                                  </div>
                                `)
                                .join('')}
                            </div>
                          </div>
                        `)
                        .join('')}
                    </div>
                  </section>
                `;
              })
              .join('')
      }
    </div>
  `;
}
