import {
  addDaysToDateString,
  collectElnReportData,
  renderElnReportHtml,
  renderElnReportMarkdown,
  toLocalDateString
} from '../../../shared/src/index.js';
import {
  computeWbQuantSummary,
  renderWbQuantChartSvg
} from '../../../gelnote-core/src/index.js';
import { renderCrisprReportSvg } from '../../../crispr-qc-core/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';
import { renderModalShell } from '../components/Modal.js';
import { triggerBlobDownload } from '../components/CrisprQcWorkbench.js';

const PROJECT_STATUS_LABELS = {
  active: { text: '进行中', cls: 'lab-badge--sage' },
  paused: { text: '暂停', cls: 'lab-badge--amber' },
  completed: { text: '已结题', cls: 'lab-badge--info' },
  archived: { text: '已归档', cls: 'lab-badge--neutral' }
};

async function collectExtraVisuals(reportData, adapter) {
  const extraSvgs = {};
  const mediaDataUrls = {};

  for (const item of reportData.assays || []) {
    const a = item.assay;
    if (a.type === 'wb_gel') {
      const quant = computeWbQuantSummary(a);
      if (quant.targets.length > 0) {
        extraSvgs[a.assayId] = renderWbQuantChartSvg(quant, { dark: false });
      }
      const firstStripWithMedia = (a.strips || []).find((s) => s.mediaId);
      if (firstStripWithMedia && adapter?.getMedia) {
        try {
          const med = await adapter.getMedia(firstStripWithMedia.mediaId);
          if (med?.blob) {
            mediaDataUrls[a.assayId] = await blobToDataUrl(med.blob);
          }
        } catch (_err) {
          // Ignore missing local image media
        }
      }
    } else if (a.type === 'crispr_qc') {
      try {
        extraSvgs[a.assayId] = renderCrisprReportSvg(a, { isCodingExon: a.isCodingExon !== false });
      } catch (_err) {
        // Ignore SVG render failure on incomplete CRISPR record
      }
    } else if (a.type === 'dna_gel' && a.gelNote?.mediaId && adapter?.getMedia) {
      try {
        const med = await adapter.getMedia(a.gelNote.mediaId);
        if (med?.blob) {
          mediaDataUrls[a.assayId] = await blobToDataUrl(med.blob);
        }
      } catch (_err) {
        // Ignore missing local image media
      }
    }
  }
  return { extraSvgs, mediaDataUrls };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

export async function triggerElnHtmlExport({ state, adapter, scope, projectId, entryId, dateFrom, dateTo, customSummary }) {
  const reportData = collectElnReportData({ state, scope, projectId, entryId, dateFrom, dateTo, customSummary });
  const { extraSvgs, mediaDataUrls } = await collectExtraVisuals(reportData, adapter);
  const html = renderElnReportHtml(reportData, { extraSvgs, mediaDataUrls });
  const safeName = String(reportData.title || 'lab_report').replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 48);
  triggerBlobDownload(`${safeName}.html`, new Blob([html], { type: 'text/html;charset=utf-8' }), 'text/html;charset=utf-8');
  return html;
}

export function triggerElnMarkdownExport({ state, scope, projectId, entryId, dateFrom, dateTo, customSummary }) {
  const reportData = collectElnReportData({ state, scope, projectId, entryId, dateFrom, dateTo, customSummary });
  const md = renderElnReportMarkdown(reportData);
  const safeName = String(reportData.title || 'lab_report').replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 48);
  triggerBlobDownload(`${safeName}.md`, new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'text/markdown;charset=utf-8');
  return md;
}

function renderLinkedChips(state, entry) {
  const chips = [];
  for (const cid of entry.linkedCohortIds || []) {
    const c = (state.cohorts || []).find((x) => x.cohortId === cid);
    if (c) chips.push(`<button type="button" class="lab-chip lab-chip--clickable" data-action="eln-jump-cohort" data-cohort-id="${escapeHtml(cid)}">批次：${escapeHtml(c.name)}</button>`);
  }
  for (const bid of entry.linkedBreedingIds || []) {
    const b = (state.breedings || []).find((x) => x.breedingId === bid);
    if (b) chips.push(`<button type="button" class="lab-chip lab-chip--clickable" data-action="eln-jump-breeding" data-breeding-id="${escapeHtml(bid)}">繁育：${escapeHtml(b.name)}</button>`);
  }
  for (const aid of entry.linkedAssayIds || []) {
    const a = (state.assays || []).find((x) => x.assayId === aid);
    if (!a) continue;
    const subtab = a.type === 'crispr_qc' ? 'crispr' : a.type === 'plate_96' ? 'plate' : 'gel';
    const typeLabel = a.type === 'plate_96' ? '孔板/qPCR' : a.type === 'wb_gel' ? 'WB' : a.type === 'crispr_qc' ? 'CRISPR' : '胶图';
    chips.push(`<button type="button" class="lab-chip lab-chip--sage lab-chip--clickable" data-action="eln-jump-assay" data-assay-id="${escapeHtml(aid)}" data-subtab="${subtab}" data-gel-category="${a.type === 'wb_gel' ? 'wb' : 'agarose'}">${typeLabel}：${escapeHtml(a.name)}</button>`);
  }
  for (const sid of entry.linkedScheduleIds || []) {
    const s = (state.schedules || []).find((x) => x.scheduleId === sid);
    if (s) chips.push(`<button type="button" class="lab-chip lab-chip--clickable" data-action="eln-jump-schedule" data-date="${escapeHtml(s.startDate || '')}">日程：${escapeHtml(s.title)}</button>`);
  }
  return chips.length ? `<div class="lab-pill-group">${chips.join('')}</div>` : '';
}

export function renderNotebookTab(state) {
  const projects = state.projects || [];
  const totalEntries = projects.reduce((acc, p) => acc + (p.entries || []).length, 0);
  const activeProj = projects.find((p) => p.projectId === state.selectedProjectId) || projects[0] || null;

  return `
    <div class="lab-stack-lg">
      <section class="lab-toolbar lab-wrap">
        <div class="lab-row-inline lab-wrap">
          ${
            projects.length > 0
              ? `
                <select class="lab-select" data-action="select-project" aria-label="选择课题">
                  ${projects
                    .map((p) => `<option value="${escapeHtml(p.projectId)}" ${activeProj?.projectId === p.projectId ? 'selected' : ''}>${escapeHtml(p.name)} (${(p.entries || []).length})</option>`)
                    .join('')}
                </select>
              `
              : `<span class="lab-text-sm lab-text-muted">尚无课题（共 ${totalEntries} 条记录）</span>`
          }
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-new-project-modal">
            ${iconHtml('plus', 'w-4 h-4')} 新建课题
          </button>
        </div>

        <div class="lab-btn-row-tight lab-wrap">
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-export-eln-modal" data-scope="range">
            ${iconHtml('fileText', 'w-4 h-4')} 导出组会周报
          </button>
          ${
            activeProj
              ? `<button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-eln-entry-modal" data-project-id="${escapeHtml(activeProj.projectId)}">
                  ${iconHtml('plus', 'w-4 h-4')} 新建实验记录
                </button>`
              : ''
          }
        </div>
      </section>

      ${
        !activeProj
          ? `
            <section class="lab-card">
              <div class="lab-row-between lab-wrap">
                <div>
                  <h2 class="lab-title-md">课题与电子实验记录本 (ELN)</h2>
                  <p class="lab-help-text">按课题时间线记录实验目的、方法、结果与结论，一键关联动物批次、繁育、qPCR、WB、胶图与 CRISPR 报告，导出自包含 HTML/PDF 与 Markdown 组会汇报。</p>
                </div>
                <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-project-modal">
                  ${iconHtml('plus', 'w-4 h-4')} 创建首个课题
                </button>
              </div>
            </section>
          `
          : `
            <section class="lab-card lab-stack-sm">
              <div class="lab-row-between lab-wrap">
                <div>
                  <div class="lab-row-inline lab-wrap">
                    <h2 class="lab-title-lg">${escapeHtml(activeProj.name)}</h2>
                    <span class="lab-badge ${(PROJECT_STATUS_LABELS[activeProj.status] || PROJECT_STATUS_LABELS.active).cls}">${(PROJECT_STATUS_LABELS[activeProj.status] || PROJECT_STATUS_LABELS.active).text}</span>
                    <span class="lab-badge lab-badge--neutral lab-mono">${(activeProj.entries || []).length} 条记录</span>
                  </div>
                  ${activeProj.description ? `<p class="lab-help-text" style="margin-top: 4px;">${escapeHtml(activeProj.description)}</p>` : ''}
                </div>
                <div class="lab-btn-row-tight lab-wrap">
                  <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="open-export-eln-modal" data-scope="project" data-project-id="${escapeHtml(activeProj.projectId)}">导出课题报告</button>
                  <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-edit-project-modal" data-project-id="${escapeHtml(activeProj.projectId)}">编辑课题</button>
                  <button
                    type="button"
                    class="lab-btn lab-btn--danger-soft lab-btn--sm"
                    data-action="confirm-delete"
                    data-entity-type="projects"
                    data-entity-id="${escapeHtml(activeProj.projectId)}"
                    data-label="课题「${escapeHtml(activeProj.name)}」"
                  >删除</button>
                </div>
              </div>
            </section>

            ${
              (activeProj.entries || []).length === 0
                ? `<section class="lab-card"><div class="lab-empty-inline">该课题下尚无实验记录。点击「新建实验记录」开始归档并关联实验数据。</div></section>`
                : `
                  <div class="lab-stack-md">
                    ${(activeProj.entries || [])
                      .map((entry) => {
                        const isHi = state.selectedEntryId === entry.entryId;
                        return `
                          <article class="lab-card lab-eln-entry lab-stack-sm ${isHi ? 'is-highlighted' : ''}" id="eln-${escapeHtml(entry.entryId)}">
                            <div class="lab-row-between lab-wrap">
                              <div>
                                <div class="lab-row-inline lab-wrap">
                                  <span class="lab-badge lab-badge--neutral lab-mono">${escapeHtml(entry.date)}</span>
                                  <h3 class="lab-title-md">${escapeHtml(entry.title)}</h3>
                                  ${(entry.tags || []).map((t) => `<span class="lab-chip lab-chip--sage">${escapeHtml(t)}</span>`).join('')}
                                </div>
                              </div>
                              <div class="lab-btn-row-tight lab-wrap">
                                <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="eln-quick-export-html" data-project-id="${escapeHtml(activeProj.projectId)}" data-entry-id="${escapeHtml(entry.entryId)}">HTML/PDF</button>
                                <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="eln-quick-export-md" data-project-id="${escapeHtml(activeProj.projectId)}" data-entry-id="${escapeHtml(entry.entryId)}">MD</button>
                                <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-edit-eln-entry-modal" data-project-id="${escapeHtml(activeProj.projectId)}" data-entry-id="${escapeHtml(entry.entryId)}">编辑</button>
                                <button
                                  type="button"
                                  class="lab-btn lab-btn--danger-soft lab-btn--sm"
                                  data-action="confirm-delete"
                                  data-entity-type="project-entry"
                                  data-parent-id="${escapeHtml(activeProj.projectId)}"
                                  data-entity-id="${escapeHtml(entry.entryId)}"
                                  data-label="记录「${escapeHtml(entry.title)}」"
                                >删</button>
                              </div>
                            </div>

                            ${entry.purpose ? `<div class="lab-eln-block"><span class="lab-label-sm lab-text-sage">实验目的</span><p class="lab-eln-prose">${escapeHtml(entry.purpose)}</p></div>` : ''}
                            ${entry.methods ? `<div class="lab-eln-block"><span class="lab-label-sm lab-text-sage">材料与方法</span><p class="lab-eln-prose">${escapeHtml(entry.methods)}</p></div>` : ''}
                            ${entry.results ? `<div class="lab-eln-block"><span class="lab-label-sm lab-text-sage">结果与观察</span><p class="lab-eln-prose">${escapeHtml(entry.results)}</p></div>` : ''}
                            ${entry.conclusion ? `<div class="lab-eln-block"><span class="lab-label-sm lab-text-sage">结论与下一步</span><p class="lab-eln-prose">${escapeHtml(entry.conclusion)}</p></div>` : ''}
                            ${renderLinkedChips(state, entry)}
                          </article>
                        `;
                      })
                      .join('')}
                  </div>
                `
            }
          `
      }
    </div>
  `;
}

function renderCheckGroup(title, name, items, selectedSet) {
  if (!items.length) return '';
  return `
    <div class="lab-stack-xs">
      <div class="lab-text-xs lab-text-muted">${title}</div>
      <div class="lab-pill-group">
        ${items
          .map(
            (it) => `
              <label class="lab-chip ${selectedSet.has(it.id) ? 'lab-chip--sage' : ''}" style="cursor: pointer;">
                <input type="checkbox" name="${name}" value="${escapeHtml(it.id)}" ${selectedSet.has(it.id) ? 'checked' : ''} />
                ${escapeHtml(it.label)}
              </label>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function renderNotebookModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  if (modal.type === 'new-project' || modal.type === 'edit-project') {
    const isEdit = modal.type === 'edit-project';
    const existing = isEdit ? (state.projects || []).find((p) => p.projectId === modal.projectId) : null;
    if (isEdit && !existing) return '';
    return renderModalShell({
      title: isEdit ? '编辑课题' : '新建课题',
      subtitle: '以课题为容器归档时间线实验记录与跨模块数据',
      size: 'sm',
      bodyHtml: `
        <form id="project-form" data-form="${isEdit ? 'edit-project' : 'new-project'}" data-project-id="${escapeHtml(existing?.projectId || '')}" class="lab-stack-sm">
          <label class="lab-field">
            <span class="lab-label-sm">课题名称 *</span>
            <input type="text" name="name" class="lab-input" required placeholder="例如：TargetA 敲除机制研究" value="${escapeHtml(existing?.name || '')}" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">状态</span>
            <select name="status" class="lab-select">
              <option value="active" ${existing?.status === 'active' || !existing ? 'selected' : ''}>进行中</option>
              <option value="paused" ${existing?.status === 'paused' ? 'selected' : ''}>暂停</option>
              <option value="completed" ${existing?.status === 'completed' ? 'selected' : ''}>已结题</option>
              <option value="archived" ${existing?.status === 'archived' ? 'selected' : ''}>已归档</option>
            </select>
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">课题简介</span>
            <textarea name="description" class="lab-input" rows="3" placeholder="可选：核心假设、里程碑目标">${escapeHtml(existing?.description || '')}</textarea>
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="project-form" class="lab-btn lab-btn--primary">${isEdit ? '保存修改' : '创建课题'}</button>
      `
    });
  }

  if (modal.type === 'new-eln-entry' || modal.type === 'edit-eln-entry') {
    const isEdit = modal.type === 'edit-eln-entry';
    const proj = (state.projects || []).find((p) => p.projectId === modal.projectId);
    const existing = isEdit ? proj?.entries?.find((e) => e.entryId === modal.entryId) : null;
    if (!proj || (isEdit && !existing)) return '';

    const cSet = new Set(existing?.linkedCohortIds || []);
    const bSet = new Set(existing?.linkedBreedingIds || []);
    const aSet = new Set(existing?.linkedAssayIds || []);
    const sSet = new Set(existing?.linkedScheduleIds || []);

    return renderModalShell({
      title: isEdit ? '编辑实验记录 (ELN)' : `新建实验记录 · ${proj.name}`,
      subtitle: '结构化记录目的/方法/结果/结论，并一键关联已有实验数据与图表',
      size: 'lg',
      bodyHtml: `
        <form id="eln-entry-form" data-form="${isEdit ? 'edit-eln-entry' : 'new-eln-entry'}" data-project-id="${escapeHtml(proj.projectId)}" data-entry-id="${escapeHtml(existing?.entryId || '')}" class="lab-stack-sm">
          <div class="lab-grid-3">
            <label class="lab-field" style="grid-column: span 2;">
              <span class="lab-label-sm">记录标题 *</span>
              <input type="text" name="title" class="lab-input" required placeholder="例如：F2 代 qPCR 表达量验证与 WB 确认" value="${escapeHtml(existing?.title || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">实验日期 *</span>
              <input type="date" name="date" class="lab-input lab-mono" required value="${escapeHtml(existing?.date || toLocalDateString(new Date()))}" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">标签（逗号分隔）</span>
            <input type="text" name="tags" class="lab-input" placeholder="如：qPCR, 基因型, WB" value="${escapeHtml((existing?.tags || []).join(', '))}" />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">实验目的</span>
              <textarea name="purpose" class="lab-input" rows="2">${escapeHtml(existing?.purpose || '')}</textarea>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">材料与方法</span>
              <textarea name="methods" class="lab-input" rows="2">${escapeHtml(existing?.methods || '')}</textarea>
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">结果与观察</span>
              <textarea name="results" class="lab-input" rows="3">${escapeHtml(existing?.results || '')}</textarea>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">结论与下一步</span>
              <textarea name="conclusion" class="lab-input" rows="3">${escapeHtml(existing?.conclusion || '')}</textarea>
            </label>
          </div>

          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">关联已有实验数据（导出 HTML/PDF 报告时自动内嵌图表与汇总表）</div>
            ${renderCheckGroup('动物批次（自动内嵌体重曲线）', 'linkedCohortIds', (state.cohorts || []).map((c) => ({ id: c.cohortId, label: c.name })), cSet)}
            ${renderCheckGroup('繁育配笼（自动汇总基因型比例）', 'linkedBreedingIds', (state.breedings || []).map((b) => ({ id: b.breedingId, label: b.name })), bSet)}
            ${renderCheckGroup('分子与编辑实验（孔板 qPCR / 胶图 / WB / CRISPR）', 'linkedAssayIds', (state.assays || []).map((a) => ({ id: a.assayId, label: `${a.name} (${a.type})` })), aSet)}
            ${renderCheckGroup('日程排期', 'linkedScheduleIds', (state.schedules || []).map((s) => ({ id: s.scheduleId, label: s.title })), sSet)}
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="eln-entry-form" class="lab-btn lab-btn--primary">${isEdit ? '保存修改' : '保存记录'}</button>
      `
    });
  }

  if (modal.type === 'export-eln-report') {
    const today = toLocalDateString(new Date());
    const defaultFrom = state.elnDateFrom || addDaysToDateString(today, -6);
    const defaultTo = state.elnDateTo || today;
    const scope = modal.scope || 'range';
    return renderModalShell({
      title: '导出组会 / 实验报告',
      subtitle: '支持自包含可打印 HTML/PDF（零脚本、内嵌矢量图）与 Markdown 双格式',
      size: 'sm',
      bodyHtml: `
        <form id="eln-export-form" data-form="export-eln-report" class="lab-stack-sm">
          <label class="lab-field">
            <span class="lab-label-sm">汇总范围</span>
            <select name="scope" class="lab-select">
              <option value="range" ${scope === 'range' ? 'selected' : ''}>按日期范围汇总（组会周报）</option>
              <option value="project" ${scope === 'project' ? 'selected' : ''}>当前选中课题全部记录</option>
            </select>
          </label>
          <input type="hidden" name="projectId" value="${escapeHtml(modal.projectId || state.selectedProjectId || '')}" />
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">起始日期</span>
              <input type="date" name="dateFrom" class="lab-input lab-mono" value="${escapeHtml(defaultFrom)}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">结束日期</span>
              <input type="date" name="dateTo" class="lab-input lab-mono" value="${escapeHtml(defaultTo)}" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">汇报开篇摘要（可选）</span>
            <textarea name="customSummary" class="lab-input" rows="3" placeholder="例如：本周完成 F2 代剪尾鉴定与 Il6 qPCR 复核，下周推进 WB 验证。"></textarea>
          </label>
          <div class="lab-btn-row">
            <button type="submit" name="format" value="html" class="lab-btn lab-btn--primary">导出 HTML / 打印 PDF</button>
            <button type="submit" name="format" value="md" class="lab-btn lab-btn--secondary">导出 Markdown (.md)</button>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="lab-btn lab-btn--ghost" data-action="close-modal">关闭</button>`
    });
  }

  return '';
}
