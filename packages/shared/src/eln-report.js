import { computeLitterGenotypeStats, computeWeightSeries, renderWeightChartSvg } from './breeding-weight.js';
import { computeQpcrDdct, renderQpcrChartSvg } from './qpcr.js';

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inDateRange(dateStr, from, to) {
  if (!from && !to) return true;
  const d = String(dateStr || '').slice(0, 10);
  if (!d) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

/**
 * Collect ELN entries and all linked or date-matched experimental data for reporting.
 */
export function collectElnReportData({
  state,
  scope = 'entry',
  projectId = null,
  entryId = null,
  dateFrom = '',
  dateTo = '',
  customSummary = ''
}) {
  const projects = state?.projects || [];
  const project = projectId ? projects.find((p) => p.projectId === projectId) : projects[0] || null;
  let title = 'Lab Assistant 实验报告';
  let subtitle = '';
  let entries = [];

  if (scope === 'entry' && project && entryId) {
    const found = (project.entries || []).find((e) => e.entryId === entryId);
    if (found) {
      entries = [{ ...found, projectName: project.name, projectId: project.projectId }];
      title = found.title;
      subtitle = `课题：${project.name} · 日期：${found.date}`;
    }
  } else if (scope === 'project' && project) {
    entries = (project.entries || [])
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .map((e) => ({ ...e, projectName: project.name, projectId: project.projectId }));
    title = `${project.name} · 课题进展报告`;
    subtitle = `共 ${entries.length} 条实验记录 · 状态：${project.status || 'active'}`;
  } else {
    for (const p of projects) {
      for (const e of p.entries || []) {
        if (inDateRange(e.date, dateFrom, dateTo)) {
          entries.push({ ...e, projectName: p.name, projectId: p.projectId });
        }
      }
    }
    entries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    title = `组会周报与实验汇总 (${dateFrom || '起始'} ~ ${dateTo || '至今'})`;
    subtitle = `跨课题汇总 · 共 ${entries.length} 条记录`;
  }

  const cohortIds = new Set();
  const breedingIds = new Set();
  const assayIds = new Set();
  const scheduleIds = new Set();

  for (const e of entries) {
    for (const id of e.linkedCohortIds || []) cohortIds.add(id);
    for (const id of e.linkedBreedingIds || []) breedingIds.add(id);
    for (const id of e.linkedAssayIds || []) assayIds.add(id);
    for (const id of e.linkedScheduleIds || []) scheduleIds.add(id);
  }

  // In range mode, also include date-matched assays/schedules so weekly reports are rich even before manual linking
  if (scope === 'range' && (dateFrom || dateTo)) {
    for (const a of state?.assays || []) {
      if (inDateRange(a.date, dateFrom, dateTo)) assayIds.add(a.assayId);
    }
    for (const s of state?.schedules || []) {
      if (inDateRange(s.startDate, dateFrom, dateTo) || (s.steps || []).some((st) => inDateRange(st.scheduledDate, dateFrom, dateTo))) {
        scheduleIds.add(s.scheduleId);
      }
    }
  }

  const cohorts = (state?.cohorts || [])
    .filter((c) => cohortIds.has(c.cohortId))
    .map((c) => {
      const weightSeries = computeWeightSeries(c, { groupBy: 'group', dark: false });
      return {
        cohort: c,
        aliveCount: (c.animals || []).filter((a) => a.status === 'alive').length,
        totalCount: (c.animals || []).length,
        cageCount: (c.cages || []).length,
        weightSeries,
        weightSvg: weightSeries.dates.length > 0 ? renderWeightChartSvg(weightSeries, { title: `${c.name} 体重曲线`, dark: false }) : ''
      };
    });

  const breedings = (state?.breedings || [])
    .filter((b) => breedingIds.has(b.breedingId))
    .map((b) => ({
      breeding: b,
      litters: (b.litters || []).map((l) => ({
        ...l,
        stats: computeLitterGenotypeStats(l, state?.cohorts || [])
      }))
    }));

  const assays = (state?.assays || [])
    .filter((a) => assayIds.has(a.assayId))
    .map((a) => {
      const item = { assay: a, qpcrResult: null, qpcrSvgs: [] };
      if (a.type === 'plate_96') {
        const res = computeQpcrDdct(a);
        if (res.targets.length > 0) {
          item.qpcrResult = res;
          item.qpcrSvgs = res.targets.map((t) => ({
            gene: t.gene,
            svg: renderQpcrChartSvg(res, { gene: t.gene, dark: false })
          }));
        }
      }
      return item;
    });

  const schedules = (state?.schedules || []).filter((s) => scheduleIds.has(s.scheduleId));

  return {
    scope,
    title,
    subtitle,
    generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    customSummary: String(customSummary || '').trim(),
    dateFrom,
    dateTo,
    project,
    entries,
    cohorts,
    breedings,
    assays,
    schedules
  };
}

/**
 * Render self-contained printable A4 HTML report with zero script tags and zero external links.
 */
export function renderElnReportHtml(reportData, { extraSvgs = {}, mediaDataUrls = {} } = {}) {
  const sections = [];

  if (reportData.customSummary) {
    sections.push(`
      <section class="rpt-card">
        <h2>汇报摘要</h2>
        <p class="rpt-prose">${escHtml(reportData.customSummary).replace(/\n/g, '<br/>')}</p>
      </section>
    `);
  }

  if (reportData.entries.length > 0) {
    const entryBlocks = reportData.entries.map((e) => {
      const tags = (e.tags || []).map((t) => `<span class="rpt-tag">${escHtml(t)}</span>`).join(' ');
      const field = (label, text) =>
        text ? `<div class="rpt-field"><div class="rpt-label">${label}</div><div class="rpt-prose">${escHtml(text).replace(/\n/g, '<br/>')}</div></div>` : '';
      return `
        <article class="rpt-entry">
          <div class="rpt-entry-head">
            <div>
              <h3>${escHtml(e.title)}</h3>
              <div class="rpt-meta">${escHtml(e.projectName || '')} · ${escHtml(e.date || '')} ${tags}</div>
            </div>
          </div>
          ${field('实验目的', e.purpose)}
          ${field('材料与方法', e.methods)}
          ${field('结果与观察', e.results)}
          ${field('结论与下一步', e.conclusion)}
        </article>
      `;
    }).join('');
    sections.push(`<section class="rpt-card"><h2>实验记录 (${reportData.entries.length})</h2>${entryBlocks}</section>`);
  }

  if (reportData.cohorts.length > 0) {
    const cohortBlocks = reportData.cohorts.map((c) => `
      <div class="rpt-sub">
        <h3>${escHtml(c.cohort.name)} <span class="rpt-muted">(${escHtml(c.cohort.strain)} · ${c.aliveCount}/${c.totalCount} 只在笼 · ${c.cageCount} 笼)</span></h3>
        ${c.weightSvg ? `<div class="rpt-chart">${c.weightSvg}</div>` : '<p class="rpt-muted">暂无体重曲线数据</p>'}
      </div>
    `).join('');
    sections.push(`<section class="rpt-card"><h2>动物批次与体重曲线</h2>${cohortBlocks}</section>`);
  }

  if (reportData.breedings.length > 0) {
    const bRows = [];
    for (const b of reportData.breedings) {
      for (const l of b.litters) {
        const ratio = l.stats.items.map((it) => `${it.label}: ${it.count} (${it.pct}%)`).join(' / ') || '尚未离乳或鉴定';
        bRows.push(`<tr><td>${escHtml(b.breeding.name)}</td><td>${escHtml(b.breeding.fatherEarTag)} × ${escHtml(b.breeding.motherEarTag)}</td><td>${escHtml(l.dob)}</td><td>${l.aliveCount ?? l.bornCount ?? '-'}</td><td>${l.weaned ? '已离乳' : '哺乳中'}</td><td>${escHtml(ratio)}</td></tr>`);
      }
      if (!b.litters.length) {
        bRows.push(`<tr><td>${escHtml(b.breeding.name)}</td><td>${escHtml(b.breeding.fatherEarTag)} × ${escHtml(b.breeding.motherEarTag)}</td><td>-</td><td>-</td><td>待产</td><td>-</td></tr>`);
      }
    }
    sections.push(`
      <section class="rpt-card">
        <h2>繁育配笼与基因型比例</h2>
        <table>
          <thead><tr><th>配笼名称</th><th>亲本</th><th>出生日期</th><th>存活数</th><th>状态</th><th>同窝基因型比例</th></tr></thead>
          <tbody>${bRows.join('')}</tbody>
        </table>
      </section>
    `);
  }

  if (reportData.assays.length > 0) {
    const assayBlocks = reportData.assays.map((item) => {
      const a = item.assay;
      const parts = [`<div class="rpt-sub"><h3>${escHtml(a.name)} <span class="rpt-muted">(${escHtml(a.type)}${a.date ? ` · ${escHtml(a.date)}` : ''})</span></h3>`];

      if (a.type === 'plate_96' && item.qpcrSvgs.length > 0) {
        for (const ch of item.qpcrSvgs) {
          parts.push(`<div class="rpt-chart">${ch.svg}</div>`);
        }
        const rows = [];
        for (const t of item.qpcrResult.targets) {
          for (const g of t.groups) {
            rows.push(`<tr><td>${escHtml(t.gene)}</td><td>${escHtml(g.group)}</td><td>${g.n}</td><td>${g.mean.toFixed(3)} ± ${g.sd.toFixed(3)}</td><td>${g.welch ? `${g.welch.p} (${escHtml(g.welch.stars)})` : '-'}</td></tr>`);
          }
        }
        parts.push(`<table><thead><tr><th>基因</th><th>分组</th><th>n</th><th>Mean ± SD (2^-ΔΔCt)</th><th>探索性 Welch p</th></tr></thead><tbody>${rows.join('')}</tbody></table>`);
      } else if (a.type === 'wb_gel') {
        const wbSvg = extraSvgs[a.assayId];
        if (wbSvg) parts.push(`<div class="rpt-chart">${wbSvg}</div>`);
        const imgUrl = mediaDataUrls[a.assayId];
        if (imgUrl) parts.push(`<div class="rpt-chart"><img src="${imgUrl}" alt="${escHtml(a.name)}" /></div>`);
        if (!wbSvg && !imgUrl) parts.push('<p class="rpt-muted">已关联 Western Blot 实验（请先在 WB 模块完成灰度定量或挂载条带图）</p>');
      } else if (a.type === 'crispr_qc') {
        const ed = a.editingMetrics || {};
        const nPass = Number(a.qcSummary?.strictQcPassedReads || 0);
        const editPct = ed.editingPct !== undefined ? Number(ed.editingPct) : (nPass > 0 ? ((Number(ed.editedReads || 0) / nPass) * 100) : 0);
        const fsPct = ed.frameshiftPct !== undefined ? Number(ed.frameshiftPct) : (nPass > 0 ? ((Number(ed.frameshiftReads || 0) / nPass) * 100) : 0);
        parts.push(`<p class="rpt-prose">样本：${escHtml(a.sampleName)} · 总编辑效率：<strong>${editPct.toFixed(2)}%</strong> · 移码：${fsPct.toFixed(2)}%</p>`);
        const cSvg = extraSvgs[a.assayId];
        if (cSvg) parts.push(`<div class="rpt-chart">${cSvg}</div>`);
      } else if (a.type === 'dna_gel') {
        const imgUrl = mediaDataUrls[a.assayId];
        if (imgUrl) parts.push(`<div class="rpt-chart"><img src="${imgUrl}" alt="${escHtml(a.name)}" /></div>`);
        const laneRows = (a.lanes || [])
          .filter((l) => !l.isLadder)
          .map((l) => `<tr><td>${l.laneNumber}</td><td>${escHtml(l.label)}</td><td>${escHtml(l.calledGenotype || '-')}</td></tr>`)
          .join('');
        if (laneRows) {
          parts.push(`<table><thead><tr><th>泳道</th><th>样本</th><th>判读基因型</th></tr></thead><tbody>${laneRows}</tbody></table>`);
        }
      }
      parts.push('</div>');
      return parts.join('');
    }).join('');
    sections.push(`<section class="rpt-card"><h2>关联分子与编辑数据 (${reportData.assays.length})</h2>${assayBlocks}</section>`);
  }

  if (reportData.schedules.length > 0) {
    const sRows = [];
    for (const s of reportData.schedules) {
      for (const st of s.steps || []) {
        sRows.push(`<tr><td>${escHtml(s.title)}</td><td>${escHtml(st.scheduledDate)}</td><td>${escHtml(st.title)}</td><td>${escHtml(st.status || 'pending')}</td></tr>`);
      }
    }
    sections.push(`
      <section class="rpt-card">
        <h2>关联日程与里程碑</h2>
        <table>
          <thead><tr><th>日程</th><th>日期</th><th>步骤</th><th>状态</th></tr></thead>
          <tbody>${sRows.join('')}</tbody>
        </table>
      </section>
    `);
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escHtml(reportData.title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 20px 48px; background: #F5F6F3; color: #181B19; font-family: "PingFang SC","Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size: 13.5px; line-height: 1.6; }
  .rpt-wrap { max-width: 920px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  .rpt-head { background: #FFFFFF; border: 1px solid #DDE2DC; border-radius: 16px; padding: 24px 28px; }
  .rpt-head h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.3; }
  .rpt-subhead { color: #5B645E; font-size: 13px; }
  .rpt-card { background: #FFFFFF; border: 1px solid #DDE2DC; border-radius: 16px; padding: 20px 24px; break-inside: avoid; }
  .rpt-card h2 { margin: 0 0 14px; font-size: 16px; border-bottom: 1px solid #EBEEEA; padding-bottom: 8px; }
  .rpt-sub { margin-top: 14px; }
  .rpt-sub h3, .rpt-entry h3 { margin: 0 0 6px; font-size: 14.5px; }
  .rpt-entry { padding: 14px 0; border-top: 1px dashed #DDE2DC; }
  .rpt-entry:first-of-type { border-top: none; padding-top: 0; }
  .rpt-meta, .rpt-muted { color: #6C7570; font-size: 12px; }
  .rpt-tag { display: inline-block; background: #E9F2EC; color: #2B513F; border-radius: 999px; padding: 1px 8px; font-size: 11px; margin-left: 4px; }
  .rpt-field { margin-top: 8px; }
  .rpt-label { font-weight: 700; font-size: 12px; color: #386650; }
  .rpt-prose { margin: 2px 0 0; }
  .rpt-chart { margin: 12px 0; padding: 10px; background: #FCFCFA; border: 1px solid #EBEEEA; border-radius: 12px; overflow-x: auto; }
  .rpt-chart svg, .rpt-chart img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12.5px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #EBEEEA; }
  th { background: #F4F6F3; font-weight: 700; color: #363D39; }
  .rpt-foot { text-align: center; color: #7C857F; font-size: 11.5px; }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .rpt-wrap { max-width: 100%; gap: 12px; }
    .rpt-head, .rpt-card { border: none; border-bottom: 1px solid #DDE2DC; border-radius: 0; padding: 12px 0; }
    @page { size: A4; margin: 14mm; }
  }
</style>
</head>
<body>
  <div class="rpt-wrap">
    <header class="rpt-head">
      <h1>${escHtml(reportData.title)}</h1>
      <div class="rpt-subhead">${escHtml(reportData.subtitle)} · 生成时间：${escHtml(reportData.generatedAt)}</div>
    </header>
    ${sections.join('\n')}
    <footer class="rpt-foot">由 个人湿实验助手 · Lab Assistant 本地离线生成（可直接按 Ctrl/Cmd+P 打印或另存为 PDF）</footer>
  </div>
</body>
</html>`;
}

/**
 * Render structured Markdown report suitable for Obsidian, Notion, or Word.
 */
export function renderElnReportMarkdown(reportData) {
  const lines = [];
  lines.push(`# ${reportData.title}`);
  lines.push('');
  lines.push(`> ${reportData.subtitle} · 生成时间：${reportData.generatedAt}`);
  lines.push('');

  if (reportData.customSummary) {
    lines.push('## 汇报摘要');
    lines.push('');
    lines.push(reportData.customSummary);
    lines.push('');
  }

  if (reportData.entries.length > 0) {
    lines.push(`## 实验记录 (${reportData.entries.length})`);
    lines.push('');
    for (const e of reportData.entries) {
      const tags = (e.tags || []).length ? ` · 标签：${e.tags.map((t) => `\`${t}\``).join(' ')}` : '';
      lines.push(`### ${e.title}`);
      lines.push(`- 课题：${e.projectName || '-'} · 日期：${e.date || '-'}${tags}`);
      if (e.purpose) lines.push(`- **实验目的**：${e.purpose}`);
      if (e.methods) lines.push(`- **材料与方法**：${e.methods}`);
      if (e.results) lines.push(`- **结果与观察**：${e.results}`);
      if (e.conclusion) lines.push(`- **结论与下一步**：${e.conclusion}`);
      lines.push('');
    }
  }

  if (reportData.cohorts.length > 0) {
    lines.push('## 动物批次与体重汇总');
    lines.push('');
    lines.push('| 批次 | 品系 | 在笼/总数 | 笼数 | 体重记录点 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const c of reportData.cohorts) {
      lines.push(`| ${c.cohort.name} | ${c.cohort.strain} | ${c.aliveCount}/${c.totalCount} | ${c.cageCount} | ${c.weightSeries.dates.length} |`);
    }
    lines.push('');
  }

  if (reportData.breedings.length > 0) {
    lines.push('## 繁育配笼与基因型比例');
    lines.push('');
    lines.push('| 配笼 | 亲本 | 出生日期 | 存活数 | 状态 | 同窝基因型比例 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const b of reportData.breedings) {
      if (!b.litters.length) {
        lines.push(`| ${b.breeding.name} | ${b.breeding.fatherEarTag} × ${b.breeding.motherEarTag} | - | - | 待产 | - |`);
      }
      for (const l of b.litters) {
        const ratio = l.stats.items.map((it) => `${it.label}: ${it.count} (${it.pct}%)`).join(' / ') || '-';
        lines.push(`| ${b.breeding.name} | ${b.breeding.fatherEarTag} × ${b.breeding.motherEarTag} | ${l.dob} | ${l.aliveCount ?? l.bornCount ?? '-'} | ${l.weaned ? '已离乳' : '哺乳中'} | ${ratio} |`);
      }
    }
    lines.push('');
  }

  if (reportData.assays.length > 0) {
    lines.push('## 关联分子与编辑实验');
    lines.push('');
    for (const item of reportData.assays) {
      const a = item.assay;
      lines.push(`### ${a.name} (${a.type}${a.date ? ` · ${a.date}` : ''})`);
      if (a.type === 'plate_96' && item.qpcrResult) {
        lines.push('');
        lines.push('| 基因 | 分组 | n | Mean ± SD (2^-ΔΔCt) | 探索性 Welch p |');
        lines.push('| --- | --- | --- | --- | --- |');
        for (const t of item.qpcrResult.targets) {
          for (const g of t.groups) {
            lines.push(`| ${t.gene} | ${g.group} | ${g.n} | ${g.mean.toFixed(3)} ± ${g.sd.toFixed(3)} | ${g.welch ? `${g.welch.p} (${g.welch.stars})` : '-'} |`);
          }
        }
      } else if (a.type === 'dna_gel') {
        lines.push('');
        lines.push('| 泳道 | 样本 | 判读基因型 |');
        lines.push('| --- | --- | --- |');
        for (const l of (a.lanes || []).filter((x) => !x.isLadder)) {
          lines.push(`| ${l.laneNumber} | ${l.label} | ${l.calledGenotype || '-'} |`);
        }
      }
      lines.push('');
    }
  }

  if (reportData.schedules.length > 0) {
    lines.push('## 关联日程');
    lines.push('');
    lines.push('| 日程 | 日期 | 步骤 | 状态 |');
    lines.push('| --- | --- | --- | --- |');
    for (const s of reportData.schedules) {
      for (const st of s.steps || []) {
        lines.push(`| ${s.title} | ${st.scheduledDate} | ${st.title} | ${st.status || 'pending'} |`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
