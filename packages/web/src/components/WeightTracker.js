import {
  computeWeightSeries,
  formatWeightCsv,
  renderWeightChartSvg,
  toLocalDateString
} from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { renderModalShell } from './Modal.js';
import { rasterizeSvgToPngBlob, triggerBlobDownload } from './CrisprQcWorkbench.js';

export function triggerWeightChartSvgExport(cohort, groupBy = 'group', dark = false) {
  const series = computeWeightSeries(cohort, { groupBy, dark });
  const svg = renderWeightChartSvg(series, { title: `${cohort?.name || 'Cohort'} 体重曲线`, dark });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const safeName = String(cohort?.name || 'cohort').replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, '_');
  triggerBlobDownload(`${safeName}_weight_${groupBy}.svg`, blob, 'image/svg+xml;charset=utf-8');
}

export async function triggerWeightChartPngExport(cohort, groupBy = 'group', dark = false) {
  const series = computeWeightSeries(cohort, { groupBy, dark });
  const svg = renderWeightChartSvg(series, { title: `${cohort?.name || 'Cohort'} 体重曲线`, dark });
  const blob = await rasterizeSvgToPngBlob(svg, 1760, 840);
  const safeName = String(cohort?.name || 'cohort').replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, '_');
  triggerBlobDownload(`${safeName}_weight_${groupBy}_2x.png`, blob, 'image/png');
}

export function triggerWeightCsvExport(cohort, groupBy = 'group') {
  const series = computeWeightSeries(cohort, { groupBy, dark: false });
  const csv = formatWeightCsv(series, cohort?.name || 'Cohort');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const safeName = String(cohort?.name || 'cohort').replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, '_');
  triggerBlobDownload(`${safeName}_weights.csv`, blob, 'text/csv;charset=utf-8');
}

export function renderWeightTracker(state) {
  const cohorts = state.cohorts || [];
  if (cohorts.length === 0) {
    return `
      <section class="lab-card">
        <div class="lab-empty-inline">尚无动物批次。请先创建批次与小鼠，再在笼位卡片点击「称重」记录体重 (g)。</div>
      </section>
    `;
  }

  const cohort = cohorts.find((c) => c.cohortId === state.weightCohortId) || cohorts[0];
  const groupBy = state.weightGroupBy === 'genotype' ? 'genotype' : 'group';
  const dark = state.theme === 'dark';
  const series = computeWeightSeries(cohort, { groupBy, dark });

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar lab-wrap">
        <div class="lab-row-inline lab-wrap">
          <select class="lab-select" data-action="weight-select-cohort" aria-label="选择批次">
            ${cohorts
              .map((c) => `<option value="${escapeHtml(c.cohortId)}" ${c.cohortId === cohort.cohortId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
              .join('')}
          </select>
          <div class="lab-pill-group">
            <button type="button" class="lab-pill ${groupBy === 'group' ? 'is-active' : ''}" data-action="weight-group-by" data-group-by="group">按分组</button>
            <button type="button" class="lab-pill ${groupBy === 'genotype' ? 'is-active' : ''}" data-action="weight-group-by" data-group-by="genotype">按基因型</button>
          </div>
        </div>
        <div class="lab-btn-row-tight lab-wrap">
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="weight-export-svg" data-cohort-id="${escapeHtml(cohort.cohortId)}">导出 SVG</button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="weight-export-csv" data-cohort-id="${escapeHtml(cohort.cohortId)}">导出 Prism CSV</button>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="weight-export-png" data-cohort-id="${escapeHtml(cohort.cohortId)}">导出 2× PNG</button>
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-wb-chart-wrap">
          ${renderWeightChartSvg(series, { title: `${cohort.name} 体重曲线`, dark })}
        </div>
      </section>

      <section class="lab-card lab-stack-sm">
        <h3 class="lab-title-md">称重记录汇总 (${series.rows.length} 条 · ${series.dates.length} 个日期)</h3>
        ${
          series.rows.length === 0
            ? `<div class="lab-empty-inline">当前批次暂无体重记录。请前往「实验批次与笼位」点击任意笼位上的「称重」按钮批量录入体重 (g)。</div>`
            : `
              <div class="lab-table-scroll">
                <table class="lab-table">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>小鼠</th>
                      <th>耳标</th>
                      <th>分组</th>
                      <th>基因型</th>
                      <th>体重 (g)</th>
                      <th>备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${series.rows
                      .slice()
                      .reverse()
                      .slice(0, 60)
                      .map(
                        (r) => `
                          <tr>
                            <td class="lab-mono">${escapeHtml(r.date)}</td>
                            <td class="lab-mono">${escapeHtml(r.animalId)}</td>
                            <td>${escapeHtml(r.earTag)}</td>
                            <td>${escapeHtml(r.group)}</td>
                            <td>${escapeHtml(r.genotype)}</td>
                            <td class="lab-mono"><strong>${r.grams.toFixed(2)}</strong></td>
                            <td class="lab-text-xs lab-text-muted">${escapeHtml(r.note)}</td>
                          </tr>
                        `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
        }
      </section>
    </div>
  `;
}

export function renderBatchWeightModal(state) {
  const modal = state.modal;
  if (!modal || modal.type !== 'batch-weight') return '';
  const cohort = (state.cohorts || []).find((c) => c.cohortId === modal.cohortId);
  const cage = cohort?.cages?.find((cg) => cg.cageId === modal.cageId);
  if (!cohort || !cage) return '';
  const mice = (cohort.animals || []).filter((a) => a.cageId === cage.cageId && a.status === 'alive');
  const today = toLocalDateString(new Date());

  return renderModalShell({
    title: `笼位批量称重 · ${cage.cageId}`,
    subtitle: `${cohort.name} · ${cage.label}（仅记录体重 g；留空的小鼠本次跳过）`,
    bodyHtml: `
      ${
        mice.length === 0
          ? `<div class="lab-empty-inline">该笼位当前没有在笼小鼠。</div>`
          : `
            <form id="batch-weight-form" data-form="batch-weight" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-cage-id="${escapeHtml(cage.cageId)}" class="lab-stack-sm">
              <label class="lab-field">
                <span class="lab-label-sm">称重日期 *</span>
                <input type="date" name="date" class="lab-input lab-mono" required value="${escapeHtml(today)}" />
              </label>
              <div class="lab-stack-xs">
                ${mice
                  .map((m) => {
                    const last = (m.weights || []).slice(-1)[0];
                    return `
                      <div class="lab-inset-box lab-row-between lab-wrap">
                        <div>
                          <span class="lab-mono lab-text-strong">${escapeHtml(m.animalId)}</span>
                          <span class="lab-text-xs lab-text-muted">${escapeHtml(m.earTag)} · ${escapeHtml(m.genotype || '待鉴定')}${last ? ` · 上次 ${last.grams}g (${last.date})` : ''}</span>
                        </div>
                        <input
                          type="number"
                          class="lab-input lab-input--sm lab-mono"
                          style="width: 110px;"
                          step="0.01"
                          min="0.1"
                          max="200"
                          placeholder="体重 g"
                          name="w_${escapeHtml(m.animalId)}"
                          data-weight-animal-id="${escapeHtml(m.animalId)}"
                        />
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </form>
          `
      }
    `,
    footerHtml: `
      <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
      ${mice.length > 0 ? `<button type="submit" form="batch-weight-form" class="lab-btn lab-btn--primary">保存体重</button>` : ''}
    `
  });
}
