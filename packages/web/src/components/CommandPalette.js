import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

const CMD_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'actions', label: '快捷指令' },
  { id: 'animals', label: '动物与繁育' },
  { id: 'notebook', label: '课题与记录' },
  { id: 'biobank', label: '冻存样本' },
  { id: 'reagents', label: '抗体与试剂' },
  { id: 'molecular', label: '分子实验' },
  { id: 'schedule', label: '日程与配方' }
];

const REAGENT_CAT_LABELS = {
  primary_ab: '一抗',
  secondary_ab: '二抗',
  primer_sgrna: '引物/sgRNA',
  plasmid_virus: '质粒/病毒'
};

export function buildSearchItems(state) {
  const items = [];

  // 1. Quick actions
  items.push(
    {
      id: 'act-new-wb',
      category: 'actions',
      kind: 'action',
      icon: 'layers',
      title: '新建 Western Blot 蛋白实验',
      subtitle: '创建空白 WB 胶图规划与定量表',
      keywords: 'wb western blot 蛋白 电泳 裁膜 新建'
    },
    {
      id: 'act-new-breeding',
      category: 'actions',
      kind: 'action',
      icon: 'gitBranch',
      title: '新建繁育配笼',
      subtitle: '登记亲本耳标与基因型，自动追踪 P14/P21 里程碑',
      keywords: 'breeding 繁育 配笼 产仔 离乳 小鼠 新建'
    },
    {
      id: 'act-new-eln',
      category: 'actions',
      kind: 'action',
      icon: 'book',
      title: '新建实验记录 (ELN)',
      subtitle: '在课题时间线下记录目的/方法/结果并关联实验数据',
      keywords: 'eln notebook 实验记录 课题 组会 报告 周报 新建'
    },
    {
      id: 'act-new-box',
      category: 'actions',
      kind: 'action',
      icon: 'thermometer',
      title: '新建冻存盒',
      subtitle: '支持 -80℃ / -20℃ / 4℃ / 液氮罐与自定义行列',
      keywords: 'cryobox 冻存盒 冰箱 样本库 新建'
    },
    {
      id: 'act-new-reagent',
      category: 'actions',
      kind: 'action',
      icon: 'vial',
      title: '录入抗体 / 试剂',
      subtitle: '新增一抗、二抗、引物/sgRNA 或质粒库存',
      keywords: 'antibody 抗体 一抗 二抗 引物 sgrna 质粒 试剂 新建'
    },
    {
      id: 'act-new-schedule',
      category: 'actions',
      kind: 'action',
      icon: 'today',
      title: '新建实验日程 / 步骤',
      subtitle: '安排今日或未来排期与倒计时步骤',
      keywords: 'schedule 日程 排期 计划 新建'
    },
    {
      id: 'act-open-theme-picker',
      category: 'actions',
      kind: 'action',
      icon: 'palette',
      title: '切换配色主题（7 套科研配色）',
      subtitle: '同济蓝白 / 午夜同济深蓝 / 鼠尾草 / 护眼暗绿 / 石墨 / 科研紫 / 暖杏',
      keywords: 'theme palette 主题 配色 同济蓝 深色 浅色 护眼 紫 暖杏 黑白'
    },
    {
      id: 'act-toggle-theme',
      category: 'actions',
      kind: 'action',
      icon: state.theme === 'dark' || state.theme === 'tongji-dark' ? 'sun' : 'moon',
      title: '明暗主题快速切换',
      subtitle: '在当前浅色 / 深色配色之间一键切换',
      keywords: 'theme dark light 主题 深色 浅色 护眼 明暗'
    },
    {
      id: 'act-theme-tongji-light',
      category: 'actions',
      kind: 'action',
      icon: 'palette',
      title: '主题：同济蓝白',
      subtitle: '纯白卡片 + 浅冰蓝底 + 同济蓝主色',
      keywords: 'tongji blue light 同济 同济蓝 蓝白 浅色'
    },
    {
      id: 'act-theme-tongji-dark',
      category: 'actions',
      kind: 'action',
      icon: 'moon',
      title: '主题：午夜同济深蓝',
      subtitle: '深海蓝黑 + 亮冰蓝高亮（暗室护眼）',
      keywords: 'tongji dark blue 同济 深蓝 暗色 护眼'
    }
  );

  // 2. Animals & cages
  for (const cohort of state.cohorts || []) {
    for (const cage of cohort.cages || []) {
      items.push({
        id: `cage-${cohort.cohortId}-${cage.cageId}`,
        category: 'animals',
        kind: 'cage',
        icon: 'animals',
        cohortId: cohort.cohortId,
        cageId: cage.cageId,
        title: `笼位 ${cage.cageId}${cage.label ? ` · ${cage.label}` : ''}`,
        subtitle: `${cohort.name} · ${cage.location || '未填位置'}`,
        keywords: `${cohort.name} ${cohort.strain || ''} ${cage.cageId} ${cage.label || ''} ${cage.group || ''}`
      });
    }
    for (const a of cohort.animals || []) {
      items.push({
        id: `animal-${cohort.cohortId}-${a.animalId}`,
        category: 'animals',
        kind: 'animal',
        icon: 'animals',
        cohortId: cohort.cohortId,
        cageId: a.cageId || '',
        animalId: a.animalId,
        title: `${a.animalId}${a.earTag ? ` (${a.earTag})` : ''}`,
        subtitle: `${cohort.name} · 基因型 ${a.genotype || '待鉴定'} · 笼位 ${a.cageId || '-'}`,
        keywords: `${cohort.name} ${a.animalId} ${a.earTag || ''} ${a.genotype || ''} ${a.group || ''} ${a.notes || ''}`
      });
    }
  }

  // 3. Cryo boxes & slots
  for (const box of state.biobank || []) {
    items.push({
      id: `box-${box.boxId}`,
      category: 'biobank',
      kind: 'box',
      icon: 'biobank',
      boxId: box.boxId,
      title: box.name,
      subtitle: `${box.storageZone || '-80℃'} · ${box.freezerLocation || ''} · ${box.specLabel}`,
      keywords: `${box.name} ${box.storageZone || ''} ${box.freezerName || ''} ${box.shelfRack || ''} ${box.freezerLocation || ''} ${box.notes || ''}`
    });
    for (const [coord, slot] of Object.entries(box.slots || {})) {
      if (!slot || slot.status === 'empty') continue;
      items.push({
        id: `slot-${box.boxId}-${coord}`,
        category: 'biobank',
        kind: 'slot',
        icon: 'biobank',
        boxId: box.boxId,
        coord,
        title: `${slot.label || slot.tissueType} (${coord})`,
        subtitle: `${box.name} · ${slot.tissueType || ''}${slot.animalId ? ` · 小鼠 ${slot.animalId}` : ''}`,
        keywords: `${box.name} ${coord} ${slot.label || ''} ${slot.tissueType || ''} ${slot.animalId || ''} ${slot.notes || ''}`
      });
    }
  }

  // 4. Reagents & antibodies
  for (const r of state.reagents || []) {
    const catLabel = REAGENT_CAT_LABELS[r.category] || r.category;
    items.push({
      id: `reagent-${r.reagentId}`,
      category: 'reagents',
      kind: 'reagent',
      icon: 'vial',
      reagentId: r.reagentId,
      title: r.name,
      subtitle: `${catLabel}${r.targetProtein ? ` · ${r.targetProtein}` : ''}${r.expectedKda ? ` (${r.expectedKda} kDa)` : ''}${r.catalogNo ? ` · ${r.catalogNo}` : ''} · ${r.storageZone || '-20℃'}`,
      keywords: `${r.name} ${catLabel} ${r.targetProtein || ''} ${r.brand || ''} ${r.catalogNo || ''} ${r.hostSpecies || ''} ${r.dilution || ''} ${r.sequence || ''} ${r.notes || ''}`
    });
  }

  // 5. Molecular assays (plate / dna_gel / wb_gel / crispr_qc)
  for (const assay of state.assays || []) {
    if (assay.type === 'plate_96') {
      items.push({
        id: `assay-${assay.assayId}`,
        category: 'molecular',
        kind: 'assay',
        subtab: 'plate',
        icon: 'molecular',
        assayId: assay.assayId,
        title: assay.name,
        subtitle: `孔板实验 · ${assay.assaySubtype || 'qPCR'} (${assay.rows || 8}×${assay.cols || 12})`,
        keywords: `${assay.name} 孔板 plate ${assay.assaySubtype || ''} ${assay.notes || ''}`
      });
    } else if (assay.type === 'dna_gel') {
      items.push({
        id: `assay-${assay.assayId}`,
        category: 'molecular',
        kind: 'assay',
        subtab: 'gel',
        gelCategory: 'agarose',
        icon: 'dna',
        assayId: assay.assayId,
        title: assay.name,
        subtitle: `琼脂糖电泳 (DNA · bp) · ${assay.gelPercent || 1.5}%`,
        keywords: `${assay.name} 琼脂糖 dna gel 电泳 ${assay.ladderSpec || ''} ${assay.notes || ''}`
      });
    } else if (assay.type === 'wb_gel') {
      const targetNames = (assay.targets || []).map((t) => `${t.name} ${t.kda}kDa ${t.antibody || ''}`).join(' ');
      items.push({
        id: `assay-${assay.assayId}`,
        category: 'molecular',
        kind: 'assay',
        subtab: 'gel',
        gelCategory: 'wb',
        icon: 'layers',
        assayId: assay.assayId,
        title: assay.name,
        subtitle: `Western Blot (蛋白 · kDa) · ${assay.gelType || '4-20%'} · ${(assay.targets || []).length} 个目的蛋白`,
        keywords: `${assay.name} wb western blot 蛋白 ${assay.gelType || ''} ${targetNames} ${assay.notes || ''}`
      });
    } else if (assay.type === 'crispr_qc') {
      items.push({
        id: `assay-${assay.assayId}`,
        category: 'molecular',
        kind: 'assay',
        subtab: 'crispr',
        icon: 'dna',
        assayId: assay.assayId,
        title: assay.sampleName || assay.name,
        subtitle: `CRISPR 测序质控 · ${assay.batchName || '单样本'}`,
        keywords: `${assay.name} ${assay.sampleName || ''} ${assay.batchName || ''} ${assay.calledGenotypeSummary || ''} crispr`
      });
    }
  }

  // 6. Schedules, Recipes, SOP Templates
  for (const sched of state.schedules || []) {
    items.push({
      id: `sched-${sched.scheduleId}`,
      category: 'schedule',
      kind: 'schedule',
      icon: 'today',
      scheduleId: sched.scheduleId,
      date: sched.startDate,
      title: sched.title,
      subtitle: `日程排期 · 始于 ${sched.startDate} · ${(sched.steps || []).length} 个步骤`,
      keywords: `${sched.title} ${(sched.steps || []).map((s) => s.title).join(' ')}`
    });
  }
  for (const rec of state.recipes || []) {
    items.push({
      id: `recipe-${rec.recipeId}`,
      category: 'schedule',
      kind: 'recipe',
      icon: 'flask',
      recipeId: rec.recipeId,
      title: rec.name,
      subtitle: `Buffer / 配方 · ${rec.category || '常规'} · ${rec.baseVolumeMl} mL`,
      keywords: `${rec.name} ${rec.category || ''} ${rec.storage || ''} ${(rec.components || []).map((c) => c.name).join(' ')}`
    });
  }
  for (const tpl of state.templates || []) {
    items.push({
      id: `tpl-${tpl.templateId}`,
      category: 'schedule',
      kind: 'template',
      icon: 'flask',
      templateId: tpl.templateId,
      title: tpl.name,
      subtitle: `SOP 模板 · ${tpl.category || '常规'} · ${(tpl.steps || []).length} 步`,
      keywords: `${tpl.name} ${tpl.category || ''} ${tpl.description || ''} sop`
    });
  }

  // 7. Breedings & Projects / ELN Entries
  for (const b of state.breedings || []) {
    items.push({
      id: `breeding-${b.breedingId}`,
      category: 'animals',
      kind: 'breeding',
      icon: 'gitBranch',
      breedingId: b.breedingId,
      title: `繁育笼 ${b.name}`,
      subtitle: `${b.fatherEarTag || '?'} × ${b.motherEarTag || '?'} · ${(b.litters || []).length} 胎 · ${b.status === 'retired' ? '已退役' : '繁育中'}`,
      keywords: `${b.name} ${b.strain || ''} ${b.fatherEarTag || ''} ${b.motherEarTag || ''} ${b.cageLabel || ''} 繁育 配笼 产仔`
    });
  }
  for (const proj of state.projects || []) {
    items.push({
      id: `proj-${proj.projectId}`,
      category: 'notebook',
      kind: 'project',
      icon: 'book',
      projectId: proj.projectId,
      title: `课题：${proj.name}`,
      subtitle: `${(proj.entries || []).length} 条实验记录 · ${proj.description || 'ELN 课题'}`,
      keywords: `${proj.name} ${proj.description || ''} 课题 eln`
    });
    for (const entry of proj.entries || []) {
      items.push({
        id: `eln-${proj.projectId}-${entry.entryId}`,
        category: 'notebook',
        kind: 'eln-entry',
        icon: 'fileText',
        projectId: proj.projectId,
        entryId: entry.entryId,
        title: entry.title,
        subtitle: `${proj.name} · ${entry.date} ${(entry.tags || []).slice(0, 3).join(' ')}`,
        keywords: `${proj.name} ${entry.title} ${entry.purpose || ''} ${entry.methods || ''} ${entry.results || ''} ${entry.conclusion || ''} ${(entry.tags || []).join(' ')}`
      });
    }
  }

  return items;
}

export function filterSearchItems(items, query = '', category = 'all') {
  const q = String(query || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const scoped = category && category !== 'all' ? items.filter((i) => i.category === category) : items;
  if (tokens.length === 0) return scoped.slice(0, 28);

  const scored = [];
  for (const item of scoped) {
    const titleLow = String(item.title || '').toLowerCase();
    const hay = `${titleLow} ${item.subtitle || ''} ${item.keywords || ''}`.toLowerCase();
    if (!tokens.every((tok) => hay.includes(tok))) continue;
    let score = 0;
    if (titleLow === q) score += 100;
    else if (titleLow.startsWith(q)) score += 60;
    else if (titleLow.includes(q)) score += 30;
    if (item.kind === 'action') score += 5;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 32).map((s) => s.item);
}

export function renderCommandResultsHtml(results, activeIndex = 0) {
  if (!results.length) {
    return `<div class="lab-empty-inline">未找到匹配的实验记录或快捷指令</div>`;
  }
  return results
    .map((item, idx) => {
      const isAct = idx === activeIndex;
      return `
        <button
          type="button"
          class="lab-cmd-item ${isAct ? 'is-active' : ''}"
          data-action="cmd-exec-item"
          data-cmd-index="${idx}"
          data-cmd-id="${escapeHtml(item.id)}"
        >
          <span class="lab-cmd-icon">${iconHtml(item.icon || 'search', 'w-4 h-4')}</span>
          <span class="lab-cmd-meta">
            <span class="lab-cmd-title">${escapeHtml(item.title)}</span>
            <span class="lab-cmd-sub">${escapeHtml(item.subtitle || '')}</span>
          </span>
          <span class="lab-cmd-badge">${escapeHtml(CMD_CATEGORIES.find((c) => c.id === item.category)?.label || '')}</span>
        </button>
      `;
    })
    .join('');
}

export function renderCommandPalette(state) {
  if (!state.commandPaletteOpen) return '';
  const allItems = buildSearchItems(state);
  const results = filterSearchItems(allItems, state.commandQuery || '', state.commandCategory || 'all');
  const activeIdx = Math.max(0, Math.min(results.length - 1, Number(state.commandActiveIndex || 0)));

  return `
    <div class="lab-cmd-backdrop" data-action="cmd-backdrop-close" role="dialog" aria-modal="true" aria-label="全局检索命令面板">
      <div class="lab-cmd-panel">
        <div class="lab-cmd-search-row">
          ${iconHtml('search', 'w-4 h-4')}
          <input
            type="search"
            class="lab-cmd-input"
            placeholder="搜索小鼠、冻存格、抗体、WB 蛋白、孔板、配方，或执行快捷指令…"
            value="${escapeHtml(state.commandQuery || '')}"
            data-action="cmd-search-input"
            autocomplete="off"
            autofocus
          />
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="close-command-palette">Esc</button>
        </div>

        <div class="lab-cmd-cats">
          ${CMD_CATEGORIES.map(
            (c) => `
              <button
                type="button"
                class="lab-pill ${state.commandCategory === c.id ? 'is-active' : ''}"
                data-action="cmd-set-category"
                data-category="${escapeHtml(c.id)}"
              >${escapeHtml(c.label)}</button>
            `
          ).join('')}
        </div>

        <div class="lab-cmd-results" id="lab-cmd-results">
          ${renderCommandResultsHtml(results, activeIdx)}
        </div>

        <div class="lab-cmd-footer">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 直达 · <kbd>Esc</kbd> 关闭</span>
          <span class="lab-mono">${results.length} 条结果</span>
        </div>
      </div>
    </div>
  `;
}
