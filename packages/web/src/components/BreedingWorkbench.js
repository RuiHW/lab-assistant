import {
  computeLitterGenotypeStats,
  computeLitterMilestones,
  toLocalDateString
} from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';
import { renderModalShell } from './Modal.js';

function milestoneBadge(label, dateStr, state) {
  const cls =
    state === 'done'
      ? 'lab-badge--sage'
      : state === 'overdue'
        ? 'lab-badge--danger'
        : state === 'today'
          ? 'lab-badge--amber'
          : 'lab-badge--info';
  const suffix = state === 'done' ? '（已完成）' : state === 'overdue' ? '（逾期）' : state === 'today' ? '（今天）' : '';
  return `<span class="lab-badge ${cls} lab-mono">${escapeHtml(label)} ${escapeHtml(dateStr)}${suffix}</span>`;
}

function ratioBarColor(label) {
  if (label === 'WT') return 'var(--lab-sage)';
  if (label === 'Het') return 'var(--lab-amber)';
  if (label === 'KO') return '#4F6296';
  return 'var(--lab-border-strong)';
}

export function renderBreedingWorkbench(state) {
  const today = toLocalDateString(new Date());
  const breedings = state.breedings || [];
  const activeCount = breedings.filter((b) => b.status !== 'retired').length;
  const totalLitters = breedings.reduce((acc, b) => acc + (b.litters || []).length, 0);
  const dueLitters = breedings.reduce((acc, b) => {
    return (
      acc +
      (b.litters || []).filter((l) => {
        if (l.weaned) return false;
        const m = computeLitterMilestones(l, b, today);
        return m.tailState === 'overdue' || m.tailState === 'today' || m.weanState === 'overdue' || m.weanState === 'today';
      }).length
    );
  }, 0);

  return `
    <div class="lab-stack-lg">
      <section class="lab-stat-strip">
        <div class="lab-stat-card">
          <div class="lab-stat-label">在配繁育笼</div>
          <div class="lab-stat-value lab-mono">${activeCount}</div>
        </div>
        <div class="lab-stat-card">
          <div class="lab-stat-label">累计登记胎数</div>
          <div class="lab-stat-value lab-mono">${totalLitters}</div>
        </div>
        <div class="lab-stat-card ${dueLitters > 0 ? 'is-alert' : ''}">
          <div class="lab-stat-label">待剪尾/离乳预警</div>
          <div class="lab-stat-value lab-mono ${dueLitters > 0 ? 'lab-text-danger' : 'lab-text-sage'}">${dueLitters}</div>
        </div>
        <div class="lab-stat-card">
          <div class="lab-stat-label">总配笼记录</div>
          <div class="lab-stat-value lab-mono">${breedings.length}</div>
        </div>
      </section>

      <section class="lab-toolbar">
        <div class="lab-text-sm lab-text-muted">登记公母配笼与产仔 DOB，自动计算 P14 剪尾 / P21 离乳提醒并同步到「今天」及小米桌面小组件。</div>
        <button type="button" class="lab-btn lab-btn--primary" data-action="open-new-breeding-modal">
          ${iconHtml('plus', 'w-4 h-4')} 新建繁育配笼
        </button>
      </section>

      ${
        breedings.length === 0
          ? `
            <section class="lab-card">
              <div class="lab-empty-inline">尚无繁育配笼记录。点击右上角「新建繁育配笼」开始追踪产仔与离乳分笼。</div>
            </section>
          `
          : `
            <div class="lab-stack-md">
              ${breedings
                .map((b) => {
                  const isHi = state.highlightedBreedingId === b.breedingId;
                  const targetCohort = (state.cohorts || []).find((c) => c.cohortId === b.cohortId);
                  return `
                    <article class="lab-card lab-stack-md ${isHi ? 'is-highlighted' : ''}" id="breeding-${escapeHtml(b.breedingId)}">
                      <div class="lab-row-between lab-wrap">
                        <div>
                          <div class="lab-row-inline lab-wrap">
                            <span class="lab-title-md">${escapeHtml(b.name)}</span>
                            <span class="lab-badge ${b.status === 'retired' ? 'lab-badge--neutral' : 'lab-badge--sage'}">${b.status === 'retired' ? '已退役' : '繁育中'}</span>
                            ${b.strain ? `<span class="lab-badge lab-badge--neutral">${escapeHtml(b.strain)}</span>` : ''}
                          </div>
                          <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">
                            父本：<strong>${escapeHtml(b.fatherEarTag || '-')}</strong> (${escapeHtml(b.fatherGenotype || '未知')})
                            × 母本：<strong>${escapeHtml(b.motherEarTag || '-')}</strong> (${escapeHtml(b.motherGenotype || '未知')})
                            ${b.cageLabel ? ` · 笼位 ${escapeHtml(b.cageLabel)}` : ''}
                            ${b.pairedDate ? ` · 合笼 ${escapeHtml(b.pairedDate)}` : ''}
                            ${targetCohort ? ` · 归入批次「${escapeHtml(targetCohort.name)}」` : ''}
                            · 默认 P${b.tailSnipDays || 14} 剪尾 / P${b.weanDays || 21} 离乳
                          </div>
                        </div>
                        <div class="lab-btn-row-tight lab-wrap">
                          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-add-litter-modal" data-breeding-id="${escapeHtml(b.breedingId)}">
                            ${iconHtml('plus', 'w-4 h-4')} 登记产仔
                          </button>
                          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-edit-breeding-modal" data-breeding-id="${escapeHtml(b.breedingId)}">编辑</button>
                          <button
                            type="button"
                            class="lab-btn lab-btn--danger-soft lab-btn--sm"
                            data-action="confirm-delete"
                            data-entity-type="breedings"
                            data-entity-id="${escapeHtml(b.breedingId)}"
                            data-label="繁育配笼「${escapeHtml(b.name)}」"
                          >删除</button>
                        </div>
                      </div>

                      ${
                        (b.litters || []).length === 0
                          ? `<div class="lab-inset-box lab-text-xs lab-text-muted">尚无产仔记录，产仔后点击「登记产仔」即可自动生成 P${b.tailSnipDays || 14}/P${b.weanDays || 21} 日程。</div>`
                          : `
                            <div class="lab-stack-sm">
                              ${(b.litters || [])
                                .map((l) => {
                                  const m = computeLitterMilestones(l, b, today);
                                  const stats = computeLitterGenotypeStats(l, state.cohorts || []);
                                  return `
                                    <div class="lab-inset-box lab-litter-card lab-stack-xs">
                                      <div class="lab-row-between lab-wrap">
                                        <div class="lab-row-inline lab-wrap">
                                          <span class="lab-mono lab-text-strong">DOB ${escapeHtml(l.dob)}</span>
                                          <span class="lab-badge lab-badge--neutral lab-mono">P${m.ageDays}</span>
                                          <span class="lab-text-xs lab-text-muted">出生 ${l.bornCount} / 存活 ${l.aliveCount}${l.weaned ? `（已离乳 ${l.maleCount}♂ ${l.femaleCount}♀）` : ''}</span>
                                        </div>
                                        <div class="lab-btn-row-tight lab-wrap">
                                          ${milestoneBadge(`P${m.tailSnipDays}剪尾`, m.tailSnipDate, m.tailState)}
                                          ${milestoneBadge(`P${m.weanDays}离乳`, m.weanDate, m.weanState)}
                                          ${
                                            !l.weaned
                                              ? `<button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-wean-litter-modal" data-breeding-id="${escapeHtml(b.breedingId)}" data-litter-id="${escapeHtml(l.litterId)}">一键离乳分笼</button>`
                                              : `<span class="lab-badge lab-badge--sage">已离乳建档</span>`
                                          }
                                          <button
                                            type="button"
                                            class="lab-btn lab-btn--ghost lab-btn--sm"
                                            data-action="confirm-delete"
                                            data-entity-type="breeding-litter"
                                            data-parent-id="${escapeHtml(b.breedingId)}"
                                            data-entity-id="${escapeHtml(l.litterId)}"
                                            data-label="DOB ${escapeHtml(l.dob)} 产仔记录"
                                          >删</button>
                                        </div>
                                      </div>

                                      ${
                                        stats.total > 0
                                          ? `
                                            <div class="lab-stack-xs" style="margin-top: 4px;">
                                              <div class="lab-ratio-bar">
                                                ${stats.items
                                                  .map(
                                                    (it) =>
                                                      `<span class="lab-ratio-seg" style="width: ${it.pct}%; background: ${ratioBarColor(it.label)};" title="${escapeHtml(it.label)}: ${it.count} (${it.pct}%)"></span>`
                                                  )
                                                  .join('')}
                                              </div>
                                              <div class="lab-text-xs lab-mono lab-text-muted">
                                                同窝基因型 (n=${stats.total})：${stats.items.map((it) => `${escapeHtml(it.label)} ${it.count}只 (${it.pct}%)`).join(' · ')}
                                              </div>
                                            </div>
                                          `
                                          : ''
                                      }
                                      ${l.notes ? `<div class="lab-text-xs lab-text-muted">备注：${escapeHtml(l.notes)}</div>` : ''}
                                    </div>
                                  `;
                                })
                                .join('')}
                            </div>
                          `
                      }
                    </article>
                  `;
                })
                .join('')}
            </div>
          `
      }
    </div>
  `;
}

export function renderBreedingModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  if (modal.type === 'new-breeding' || modal.type === 'edit-breeding') {
    const isEdit = modal.type === 'edit-breeding';
    const existing = isEdit ? (state.breedings || []).find((b) => b.breedingId === modal.breedingId) : null;
    if (isEdit && !existing) return '';
    return renderModalShell({
      title: isEdit ? '编辑繁育配笼' : '新建繁育配笼',
      subtitle: '可自定义剪尾 (默认 P14) 与离乳 (默认 P21) 提醒天数',
      bodyHtml: `
        <form id="breeding-form" data-form="${isEdit ? 'edit-breeding' : 'new-breeding'}" data-breeding-id="${escapeHtml(existing?.breedingId || '')}" class="lab-stack-sm">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">配笼名称 *</span>
              <input type="text" name="name" class="lab-input" required placeholder="例如：B6-Het×Het-01" value="${escapeHtml(existing?.name || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">品系</span>
              <input type="text" name="strain" class="lab-input" placeholder="例如：C57BL/6J" value="${escapeHtml(existing?.strain || '')}" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">父本耳标号 (♂)</span>
              <input type="text" name="fatherEarTag" class="lab-input" placeholder="如：M-101" value="${escapeHtml(existing?.fatherEarTag || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">父本基因型</span>
              <input type="text" name="fatherGenotype" class="lab-input" placeholder="如：Het / KO / WT" value="${escapeHtml(existing?.fatherGenotype || '')}" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">母本耳标号 (♀)</span>
              <input type="text" name="motherEarTag" class="lab-input" placeholder="如：F-202" value="${escapeHtml(existing?.motherEarTag || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">母本基因型</span>
              <input type="text" name="motherGenotype" class="lab-input" placeholder="如：Het / WT" value="${escapeHtml(existing?.motherGenotype || '')}" />
            </label>
          </div>
          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">笼位编号/位置</span>
              <input type="text" name="cageLabel" class="lab-input" placeholder="如：IVC-A03" value="${escapeHtml(existing?.cageLabel || '')}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">合笼日期</span>
              <input type="date" name="pairedDate" class="lab-input lab-mono" value="${escapeHtml(existing?.pairedDate || toLocalDateString(new Date()))}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">离乳默认归入批次</span>
              <select name="cohortId" class="lab-select">
                <option value="">（离乳时选择）</option>
                ${(state.cohorts || [])
                  .map((c) => `<option value="${escapeHtml(c.cohortId)}" ${existing?.cohortId === c.cohortId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
                  .join('')}
              </select>
            </label>
          </div>
          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">剪尾天数 (P?)</span>
              <input type="number" name="tailSnipDays" class="lab-input lab-mono" min="1" max="60" value="${existing?.tailSnipDays ?? 14}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">离乳天数 (P?)</span>
              <input type="number" name="weanDays" class="lab-input lab-mono" min="1" max="90" value="${existing?.weanDays ?? 21}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">状态</span>
              <select name="status" class="lab-select">
                <option value="active" ${existing?.status !== 'retired' ? 'selected' : ''}>繁育中</option>
                <option value="retired" ${existing?.status === 'retired' ? 'selected' : ''}>已退役</option>
              </select>
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" value="${escapeHtml(existing?.notes || '')}" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="breeding-form" class="lab-btn lab-btn--primary">${isEdit ? '保存修改' : '创建配笼'}</button>
      `
    });
  }

  if (modal.type === 'add-litter') {
    const b = (state.breedings || []).find((x) => x.breedingId === modal.breedingId);
    if (!b) return '';
    return renderModalShell({
      title: `登记产仔 · ${b.name}`,
      subtitle: `将基于出生日期 (DOB) 自动计算 P${b.tailSnipDays || 14} 剪尾与 P${b.weanDays || 21} 离乳日期`,
      size: 'sm',
      bodyHtml: `
        <form id="add-litter-form" data-form="add-litter" data-breeding-id="${escapeHtml(b.breedingId)}" class="lab-stack-sm">
          <label class="lab-field">
            <span class="lab-label-sm">出生日期 (DOB) *</span>
            <input type="date" name="dob" class="lab-input lab-mono" required value="${escapeHtml(toLocalDateString(new Date()))}" />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">出生仔鼠数</span>
              <input type="number" name="bornCount" class="lab-input lab-mono" min="0" value="6" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">当前存活数</span>
              <input type="number" name="aliveCount" class="lab-input lab-mono" min="0" value="6" />
            </label>
          </div>
          <label class="lab-row-inline" style="cursor: pointer;">
            <input type="checkbox" name="autoCreateSchedule" checked />
            <span class="lab-text-sm">自动生成 P${b.tailSnipDays || 14} 剪尾与 P${b.weanDays || 21} 离乳日程（同步至「今天」与桌面小组件）</span>
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" placeholder="可选：如第 2 胎" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="add-litter-form" class="lab-btn lab-btn--primary">确认登记</button>
      `
    });
  }

  if (modal.type === 'wean-litter') {
    const b = (state.breedings || []).find((x) => x.breedingId === modal.breedingId);
    const l = b?.litters?.find((x) => x.litterId === modal.litterId);
    if (!b || !l) return '';
    const defaultM = Math.ceil((l.aliveCount || 0) / 2);
    const defaultF = Math.max(0, (l.aliveCount || 0) - defaultM);
    const cohorts = state.cohorts || [];
    return renderModalShell({
      title: `一键离乳建档分笼 · ${b.name}`,
      subtitle: `DOB ${l.dob} · 自动为幼鼠写入父母本与同窝家系溯源信息`,
      bodyHtml: `
        ${
          cohorts.length === 0
            ? `<div class="lab-tip-callout"><div class="lab-tip-body">当前尚无动物批次，请先在「实验批次与笼位」中新建一个批次后再执行离乳建档。</div></div>`
            : `
              <form id="wean-litter-form" data-form="wean-litter" data-breeding-id="${escapeHtml(b.breedingId)}" data-litter-id="${escapeHtml(l.litterId)}" class="lab-stack-sm">
                <label class="lab-field">
                  <span class="lab-label-sm">归入目标动物批次 *</span>
                  <select name="targetCohortId" class="lab-select" required>
                    ${cohorts
                      .map((c) => `<option value="${escapeHtml(c.cohortId)}" ${b.cohortId === c.cohortId ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.strain)})</option>`)
                      .join('')}
                  </select>
                </label>
                <div class="lab-grid-3">
                  <label class="lab-field">
                    <span class="lab-label-sm">公鼠数量 (♂)</span>
                    <input type="number" name="maleCount" class="lab-input lab-mono" min="0" value="${defaultM}" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">母鼠数量 (♀)</span>
                    <input type="number" name="femaleCount" class="lab-input lab-mono" min="0" value="${defaultF}" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">耳标前缀</span>
                    <input type="text" name="earTagPrefix" class="lab-input" value="${escapeHtml(`${b.name}-${l.dob.slice(5).replace('-', '')}`)}" />
                  </label>
                </div>
                <div class="lab-grid-2">
                  <label class="lab-field">
                    <span class="lab-label-sm">雄鼠笼位 ID（留空自动生成）</span>
                    <input type="text" name="maleCageId" class="lab-input" placeholder="如：M-C1" />
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">雌鼠笼位 ID（留空自动生成）</span>
                    <input type="text" name="femaleCageId" class="lab-input" placeholder="如：F-C1" />
                  </label>
                </div>
              </form>
            `
        }
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        ${cohorts.length > 0 ? `<button type="submit" form="wean-litter-form" class="lab-btn lab-btn--primary">确认离乳建档</button>` : ''}
      `
    });
  }

  return '';
}
