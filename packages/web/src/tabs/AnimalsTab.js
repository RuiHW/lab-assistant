import { getCageCheckStatus, planEndpointHarvest, toLocalDateString } from '../../../shared/src/index.js';
import { escapeHtml, formatIsoShort } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';
import { renderModalShell } from '../components/Modal.js';
import { renderModuleHub, renderSubpageBar } from '../components/ModuleHub.js';
import { renderBreedingModal, renderBreedingWorkbench } from '../components/BreedingWorkbench.js';
import { renderBatchWeightModal, renderWeightTracker } from '../components/WeightTracker.js';

function genotypeBadgeClass(genotype) {
  if (!genotype || genotype === '待鉴定') return 'lab-badge--neutral';
  if (genotype === 'WT') return 'lab-badge--sage';
  if (genotype === 'Het') return 'lab-badge--amber';
  if (genotype === 'KO') return 'lab-badge--info';
  return 'lab-badge--neutral';
}

export function readAnimalDetailDraft(rootEl) {
  const form = rootEl?.querySelector?.('#edit-animal-form');
  if (!form) return null;
  const el = form.elements;
  return {
    earTag: String(el.earTag?.value ?? ''),
    sex: String(el.sex?.value ?? 'M'),
    cageId: String(el.cageId?.value ?? ''),
    group: String(el.group?.value ?? ''),
    genotype: String(el.genotype?.value ?? ''),
    status: String(el.status?.value ?? 'alive'),
    notes: String(el.notes?.value ?? '')
  };
}

export function renderAnimalsTab(state) {
  const today = toLocalDateString(new Date());

  // Compute global cage & animal stats
  let totalCages = 0;
  let totalAliveMice = 0;
  let dueNowCages = 0;
  let upcomingCages = 0;

  for (const cohort of state.cohorts) {
    totalCages += (cohort.cages || []).length;
    totalAliveMice += (cohort.animals || []).filter((a) => a.status === 'alive').length;
    for (const cage of cohort.cages || []) {
      const status = getCageCheckStatus(cage, today);
      if (status.state === 'overdue' || status.state === 'today') dueNowCages += 1;
      else if (status.state === 'upcoming') upcomingCages += 1;
    }
  }

  const filteredCohorts = state.cohorts.filter(
    (c) => state.selectedCohortFilter === 'all' || c.cohortId === state.selectedCohortFilter
  );

  const cohortsHtml = filteredCohorts
    .map((cohort) => {
      const cages = (cohort.cages || []).filter((cage) => {
        if (state.animalFilter !== 'due') return true;
        const st = getCageCheckStatus(cage, today);
        return st.state === 'overdue' || st.state === 'today' || st.state === 'upcoming';
      });

      const cagesHtml =
        cages.length > 0
          ? cages
              .map((cage) => {
                const checkStatus = getCageCheckStatus(cage, today);
                const cageAnimals = (cohort.animals || []).filter((a) => a.cageId === cage.cageId);
                const aliveCount = cageAnimals.filter((a) => a.status === 'alive').length;
                const isHighlighted = state.highlightedCageId === cage.cageId;
                const isExpanded = Boolean((state.expandedCageIds || {})[cage.cageId] || isHighlighted);

                const showAlertBadge = checkStatus.state === 'overdue' || checkStatus.state === 'today';
                const badgeClass =
                  checkStatus.state === 'overdue'
                    ? 'lab-badge--danger'
                    : checkStatus.state === 'today'
                      ? 'lab-badge--amber'
                      : 'lab-badge--neutral';

                const rawLabel = String(cage.label || '').trim();
                const cleanLabel = rawLabel.startsWith(cage.cageId)
                  ? rawLabel.slice(cage.cageId.length).replace(/^[\s·\-:]+/, '').trim()
                  : rawLabel;

                const inlineMouseStripHtml =
                  cageAnimals.length > 0
                    ? `<div class="lab-mouse-strip" aria-label="${escapeHtml(cage.cageId)} 笼内小鼠">
                        ${cageAnimals
                          .map(
                            (animal) => `
                              <button
                                type="button"
                                class="lab-mouse-chip lab-mouse-chip--inline ${animal.status !== 'alive' ? 'is-inactive' : ''}"
                                data-action="open-animal-detail"
                                data-cohort-id="${escapeHtml(cohort.cohortId)}"
                                data-animal-id="${escapeHtml(animal.animalId)}"
                              >
                                <span class="lab-mono lab-text-strong">${escapeHtml(animal.animalId)}</span>
                                <span class="lab-mouse-chip-sep">·</span>
                                <span class="lab-mouse-chip-geno ${animal.genotype === 'KO' ? 'is-ko' : animal.genotype === 'Het' ? 'is-het' : animal.genotype === 'WT' ? 'is-wt' : ''}">${escapeHtml(animal.genotype || '待鉴定')}</span>
                                <span class="lab-text-xs lab-text-muted">${escapeHtml(animal.earTag)} ${escapeHtml(animal.sex)}</span>
                              </button>
                            `
                          )
                          .join('')}
                      </div>`
                    : '';

                const expandedDrawerHtml = isExpanded
                  ? `<div class="lab-cage-detail-drawer">
                      <div class="lab-cage-detail-meta">
                        <div class="lab-row-inline lab-wrap" style="gap: 16px;">
                          <span class="lab-text-xs lab-text-muted">目的：<strong class="lab-text-body">${escapeHtml(cage.checkPurpose || '常规巡检')}</strong></span>
                          <span class="lab-text-xs lab-text-muted lab-mono">周期：每 ${cage.checkIntervalDays} 天</span>
                          <span class="lab-text-xs lab-text-muted lab-mono">上次：${cage.lastCheckedAt ? escapeHtml(cage.lastCheckedAt) : '暂无'}${cage.checkHistory?.[0]?.note ? ` · ${escapeHtml(cage.checkHistory[0].note)}` : ''}</span>
                        </div>
                        <div class="lab-btn-row-tight lab-wrap">
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="open-edit-cage-check-modal"
                            data-cohort-id="${escapeHtml(cohort.cohortId)}"
                            data-cage-id="${escapeHtml(cage.cageId)}"
                          >调整计划</button>
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="open-cage-history-modal"
                            data-cohort-id="${escapeHtml(cohort.cohortId)}"
                            data-cage-id="${escapeHtml(cage.cageId)}"
                          >巡检记录 (${(cage.checkHistory || []).length})</button>
                          <button
                            type="button"
                            class="lab-btn lab-btn--secondary lab-btn--sm"
                            data-action="open-add-animal-modal"
                            data-cohort-id="${escapeHtml(cohort.cohortId)}"
                            data-cage-id="${escapeHtml(cage.cageId)}"
                          >${iconHtml('plus', 'w-3 h-3')} 新增小鼠</button>
                        </div>
                      </div>
                      ${
                        cageAnimals.length > 0
                          ? `<div class="lab-table-wrap">
                              <table class="lab-table lab-cage-mouse-table">
                                <thead>
                                  <tr>
                                    <th>编号</th>
                                    <th>耳标</th>
                                    <th>性别</th>
                                    <th>基因型</th>
                                    <th>分组</th>
                                    <th>状态</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  ${cageAnimals
                                    .map(
                                      (animal) => `
                                        <tr
                                          class="lab-table-row-clickable ${animal.status !== 'alive' ? 'is-inactive' : ''}"
                                          data-action="open-animal-detail"
                                          data-cohort-id="${escapeHtml(cohort.cohortId)}"
                                          data-animal-id="${escapeHtml(animal.animalId)}"
                                        >
                                          <td><span class="lab-mono lab-text-strong">${escapeHtml(animal.animalId)}</span></td>
                                          <td class="lab-mono">${escapeHtml(animal.earTag)}</td>
                                          <td>${escapeHtml(animal.sex)}</td>
                                          <td><span class="lab-badge ${genotypeBadgeClass(animal.genotype)}">${escapeHtml(animal.genotype || '待鉴定')}</span></td>
                                          <td>${escapeHtml(animal.group || '默认')}</td>
                                          <td class="lab-text-xs ${animal.status !== 'alive' ? 'lab-text-amber' : 'lab-text-muted'}">${animal.status === 'alive' ? '在笼' : animal.status === 'harvested' ? '已取材入库' : escapeHtml(animal.status)}</td>
                                        </tr>
                                      `
                                    )
                                    .join('')}
                                </tbody>
                              </table>
                            </div>`
                          : `<div class="lab-empty-inline">该笼位暂无小鼠记录</div>`
                      }
                    </div>`
                  : inlineMouseStripHtml;

                return `
                  <article class="lab-cage-card ${isHighlighted ? 'is-highlighted' : ''} ${isExpanded ? 'is-expanded' : ''}" id="cage-${escapeHtml(cage.cageId)}">
                    <div class="lab-cage-row">
                      <button
                        type="button"
                        class="lab-cage-row-main"
                        data-action="toggle-cage-expand"
                        data-cage-id="${escapeHtml(cage.cageId)}"
                        aria-expanded="${isExpanded ? 'true' : 'false'}"
                      >
                        <span class="lab-cage-chevron">${iconHtml(isExpanded ? 'chevronDown' : 'chevronRight', 'w-4 h-4')}</span>
                        <span class="lab-cage-id lab-mono">${escapeHtml(cage.cageId)}</span>
                        <span class="lab-cage-row-info">
                          <span class="lab-text-strong lab-cage-label">${escapeHtml(cleanLabel || cage.group || '常规笼位')}</span>
                          <span class="lab-text-xs lab-text-muted lab-cage-meta">${escapeHtml(cage.location || '未填位置')} · ${escapeHtml(cage.group || '默认')} · ${aliveCount}/${cageAnimals.length} 只${cage.checkPurpose ? ` · ${escapeHtml(cage.checkPurpose)}` : ''}</span>
                        </span>
                        <span class="lab-cage-row-status">
                          ${
                            showAlertBadge
                              ? `<span class="lab-badge ${badgeClass}">${escapeHtml(checkStatus.label)}</span>`
                              : `<span class="lab-text-xs lab-text-muted lab-mono">下次 ${escapeHtml(cage.nextCheckAt)}</span>`
                          }
                        </span>
                      </button>

                      <div class="lab-cage-row-actions">
                        <button
                          type="button"
                          class="lab-btn ${showAlertBadge ? 'lab-btn--primary' : 'lab-btn--secondary'} lab-btn--sm"
                          data-action="open-complete-check-modal"
                          data-cohort-id="${escapeHtml(cohort.cohortId)}"
                          data-cage-id="${escapeHtml(cage.cageId)}"
                        >
                          ${iconHtml('check', 'w-3 h-3')} 检查
                        </button>
                        <button
                          type="button"
                          class="lab-btn lab-btn--ghost lab-btn--sm"
                          data-action="open-batch-weight-modal"
                          data-cohort-id="${escapeHtml(cohort.cohortId)}"
                          data-cage-id="${escapeHtml(cage.cageId)}"
                        >称重</button>
                        <button
                          type="button"
                          class="lab-btn lab-btn--ghost lab-btn--sm"
                          data-action="open-edit-cage-modal"
                          data-cohort-id="${escapeHtml(cohort.cohortId)}"
                          data-cage-id="${escapeHtml(cage.cageId)}"
                        >编辑</button>
                        <button
                          type="button"
                          class="lab-btn lab-btn--ghost lab-btn--sm"
                          data-action="confirm-delete"
                          data-entity-type="cages"
                          data-parent-id="${escapeHtml(cohort.cohortId)}"
                          data-entity-id="${escapeHtml(cage.cageId)}"
                          data-label="笼位「${escapeHtml(cage.cageId)}」"
                        >删除</button>
                      </div>
                    </div>
                    ${expandedDrawerHtml}
                  </article>
                `;
              })
              .join('')
          : `<div class="lab-empty-inline">该筛选条件下暂无笼位</div>`;

      return `
        <section class="lab-cohort-section">
          <div class="lab-cohort-header lab-wrap">
            <div class="lab-row-inline lab-wrap" style="gap: 8px;">
              <h2 class="lab-cohort-title">${escapeHtml(cohort.name)}</h2>
              <span class="lab-badge lab-badge--neutral">${escapeHtml(cohort.strain)}</span>
              <span class="lab-text-xs lab-text-muted lab-mono">${escapeHtml(cohort.modelingMethod)} · ${escapeHtml(cohort.startDate)}</span>
              ${cohort.notes ? `<span class="lab-text-xs lab-text-muted">· ${escapeHtml(cohort.notes)}</span>` : ''}
            </div>
            <div class="lab-btn-row-tight lab-wrap">
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="open-add-cage-modal"
                data-cohort-id="${escapeHtml(cohort.cohortId)}"
              >
                ${iconHtml('plus', 'w-3 h-3')} 新增笼位
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--ghost lab-btn--sm"
                data-action="open-edit-cohort-modal"
                data-cohort-id="${escapeHtml(cohort.cohortId)}"
              >
                编辑批次
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--danger-soft lab-btn--sm"
                data-action="confirm-delete"
                data-entity-type="cohorts"
                data-entity-id="${escapeHtml(cohort.cohortId)}"
                data-label="动物批次「${escapeHtml(cohort.name)}」"
              >
                删除批次
              </button>
            </div>
          </div>

          <div class="lab-cohort-list">${cagesHtml}</div>
        </section>
      `;
    })
    .join('');

  const isMobile = Boolean(state.isMobileViewport);
  const rawSubTab = state.animalsSubTab || (isMobile ? 'hub' : 'cohorts');
  if (isMobile && !['cohorts', 'breeding', 'weights'].includes(rawSubTab)) {
    return `<div class="lab-page-pad">${renderModuleHub({
      actionName: 'set-animals-subtab',
      items: [
        {
          id: 'cohorts',
          icon: 'animals',
          label: '实验批次与笼位',
          alert: dueNowCages > 0 ? `${dueNowCages} 笼待查` : ''
        },
        {
          id: 'breeding',
          icon: 'gitBranch',
          label: '繁育配笼与产仔'
        },
        {
          id: 'weights',
          icon: 'activity',
          label: '体重曲线'
        }
      ]
    })}</div>`;
  }

  const activeSubTab = ['cohorts', 'breeding', 'weights'].includes(rawSubTab) ? rawSubTab : 'cohorts';
  const subTitles = {
    cohorts: `实验批次与笼位 (${totalCages})`,
    breeding: `繁育配笼与产仔 (${(state.breedings || []).length})`,
    weights: '体重曲线'
  };
  const navHeaderHtml = isMobile
    ? renderSubpageBar({
        backLabel: '返回动物',
        title: subTitles[activeSubTab],
        actionName: 'set-animals-subtab'
      })
    : `
      <div class="lab-subtabs">
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'cohorts' ? 'is-active' : ''}"
          data-action="set-animals-subtab"
          data-subtab="cohorts"
        >
          实验批次与笼位 (${totalCages})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'breeding' ? 'is-active' : ''}"
          data-action="set-animals-subtab"
          data-subtab="breeding"
        >
          繁育配笼与产仔 (${(state.breedings || []).length})
        </button>
        <button
          type="button"
          class="lab-subtab ${activeSubTab === 'weights' ? 'is-active' : ''}"
          data-action="set-animals-subtab"
          data-subtab="weights"
        >
          体重曲线
        </button>
      </div>
    `;

  if (activeSubTab === 'breeding') {
    return `<div class="lab-tab-frame">${navHeaderHtml}<div class="lab-page-pad">${renderBreedingWorkbench(state)}</div></div>`;
  }
  if (activeSubTab === 'weights') {
    return `<div class="lab-tab-frame">${navHeaderHtml}<div class="lab-page-pad">${renderWeightTracker(state)}</div></div>`;
  }

  return `
    <div class="lab-tab-frame">
      ${navHeaderHtml}
      <section class="lab-summary-bar" aria-label="动物笼位汇总与筛选">
        <div class="lab-summary-bar-left lab-wrap">
          <div class="lab-stat-inline">
            <span class="lab-stat-item"><span class="lab-text-muted">笼位</span> <strong class="lab-mono">${totalCages}</strong></span>
            <span class="lab-stat-sep" aria-hidden="true">·</span>
            <span class="lab-stat-item"><span class="lab-text-muted">在笼</span> <strong class="lab-mono">${totalAliveMice}</strong> <span class="lab-text-muted">只</span></span>
            <span class="lab-stat-sep" aria-hidden="true">·</span>
            <span class="lab-stat-item">
              ${dueNowCages > 0 ? `<span class="lab-badge lab-badge--amber lab-mono">待查 ${dueNowCages} 笼</span>` : `<span class="lab-text-muted">待查</span> <strong class="lab-mono">0</strong>`}
            </span>
            ${upcomingCages > 0 ? `<span class="lab-stat-sep" aria-hidden="true">·</span><span class="lab-stat-item"><span class="lab-text-muted">明天</span> <strong class="lab-mono">${upcomingCages}</strong></span>` : ''}
          </div>
          <div class="lab-pill-group lab-pill-group--segmented">
            <button
              type="button"
              class="lab-pill ${state.animalFilter === 'all' ? 'is-active' : ''}"
              data-action="set-animal-filter"
              data-filter="all"
            >
              全部笼位 (${totalCages})
            </button>
            <button
              type="button"
              class="lab-pill ${state.animalFilter === 'due' ? 'is-active' : ''}"
              data-action="set-animal-filter"
              data-filter="due"
            >
              近期/需查 (${dueNowCages + upcomingCages})
            </button>
          </div>
          <select class="lab-select lab-select--compact" data-action="set-cohort-filter" aria-label="按批次筛选">
            <option value="all" ${state.selectedCohortFilter === 'all' ? 'selected' : ''}>所有动物批次</option>
            ${state.cohorts
              .map(
                (c) =>
                  `<option value="${escapeHtml(c.cohortId)}" ${state.selectedCohortFilter === c.cohortId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="lab-btn-row-tight lab-wrap">
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-new-cohort-modal">
            ${iconHtml('plus', 'w-3 h-3')} 新建批次/笼位
          </button>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-harvest-modal">
            一键终点取材入库
          </button>
        </div>
      </section>

      <div class="lab-page-pad lab-stack-lg">
        ${cohortsHtml || '<div class="lab-empty-inline">暂无动物批次</div>'}
      </div>
    </div>
  `;
}

export function renderAnimalsModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  const breedingModal = renderBreedingModal(state);
  if (breedingModal) return breedingModal;
  const weightModal = renderBatchWeightModal(state);
  if (weightModal) return weightModal;

  if (modal.type === 'complete-check') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId);
    const cage = cohort?.cages.find((cg) => cg.cageId === modal.cageId);
    if (!cohort || !cage) return '';
    return renderModalShell({
      title: `完成检查 · ${cage.cageId}`,
      subtitle: `${cage.label} · 每 ${cage.checkIntervalDays} 天周期`,
      bodyHtml: `
        <form id="complete-check-form" data-form="complete-cage-check" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-cage-id="${escapeHtml(cage.cageId)}" class="lab-stack-md">
          <div class="lab-inset-box">
            <div class="lab-text-sm">检查目的：<strong>${escapeHtml(cage.checkPurpose)}</strong></div>
            <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">确认后将记录本次检查时间，并自动将下次检查日期顺延 ${cage.checkIntervalDays} 天。</div>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">本次检查备注（可选）</span>
            <input type="text" name="note" class="lab-input" placeholder="如：精神良好、垫料已更换、饮水充足" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="complete-check-form" class="lab-btn lab-btn--primary lab-btn--glove">确认已检查</button>
      `
    });
  }

  if (modal.type === 'edit-cage' || modal.type === 'edit-cage-check') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId);
    const cage = cohort?.cages.find((cg) => cg.cageId === modal.cageId);
    if (!cohort || !cage) return '';
    return renderModalShell({
      title: `编辑笼位与巡检计划 · ${cage.cageId}`,
      subtitle: `${cohort.name} · 修改笼位号将自动同步更新笼内小鼠与关联日程`,
      bodyHtml: `
        <form id="edit-cage-form" data-form="edit-cage" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-cage-id="${escapeHtml(cage.cageId)}" class="lab-stack-md">
          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">基本信息</div>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">笼位编号 (笼位号) *</span>
                <input type="text" name="cageId" class="lab-input lab-mono" value="${escapeHtml(cage.cageId)}" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">笼位名称 / 标签 *</span>
                <input type="text" name="label" class="lab-input" value="${escapeHtml(cage.label)}" required />
              </label>
            </div>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">饲养位置</span>
                <input type="text" name="location" class="lab-input" value="${escapeHtml(cage.location || '')}" />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">分组标签</span>
                <input type="text" name="group" class="lab-input" value="${escapeHtml(cage.group || '')}" />
              </label>
            </div>
          </div>

          <div class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">巡检计划</div>
            <div class="lab-grid-2">
              <label class="lab-field">
                <span class="lab-label-sm">下次检查日期 *</span>
                <input type="date" name="nextCheckAt" class="lab-input lab-mono" value="${escapeHtml((cage.nextCheckAt || '').slice(0, 10))}" required />
              </label>
              <label class="lab-field">
                <span class="lab-label-sm">循环检查周期（天） *</span>
                <input type="number" name="checkIntervalDays" class="lab-input lab-mono" min="1" max="90" value="${cage.checkIntervalDays ?? 3}" required />
              </label>
            </div>
            <label class="lab-field">
              <span class="lab-label-sm">检查目的 / 关注重点 *</span>
              <input type="text" name="checkPurpose" class="lab-input" value="${escapeHtml(cage.checkPurpose || '常规巡检')}" required />
            </label>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-cage-form" class="lab-btn lab-btn--primary">保存笼位与计划</button>
      `
    });
  }

  if (modal.type === 'cage-history') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId);
    const cage = cohort?.cages.find((cg) => cg.cageId === modal.cageId);
    if (!cohort || !cage) return '';
    const historyHtml =
      (cage.checkHistory || []).length > 0
        ? cage.checkHistory
            .map(
              (h) => `
                <div class="lab-obs-item">
                  <span class="lab-mono lab-text-muted">${escapeHtml(formatIsoShort(h.checkedAt))}</span>
                  <span>${escapeHtml(h.note)}</span>
                </div>
              `
            )
            .join('')
        : '<div class="lab-empty-inline">暂无历史检查记录</div>';
    return renderModalShell({
      title: `巡检历史 · ${cage.cageId}`,
      subtitle: `${cage.label} · 下次检查 ${cage.nextCheckAt}`,
      bodyHtml: `<div class="lab-stack-sm">${historyHtml}</div>`,
      footerHtml: `<button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">关闭</button>`
    });
  }

  if (modal.type === 'new-cohort') {
    const today = toLocalDateString(new Date());
    return renderModalShell({
      title: '新建动物批次与首个笼位',
      subtitle: '只需填写笼位数量与检查时间，即可纳入提醒清单',
      bodyHtml: `
        <form id="new-cohort-form" data-form="new-cohort" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">批次名称 *</span>
              <input type="text" name="name" class="lab-input" placeholder="如：C57 药物筛选队列 #02" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">品系 *</span>
              <input type="text" name="strain" class="lab-input" value="C57BL/6J" required />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">造模方式 / 实验目的 *</span>
            <input type="text" name="modelingMethod" class="lab-input" placeholder="如：野生型繁育观察 / HFD 喂养" required />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">首个笼位编号 *</span>
              <input type="text" name="cageId" class="lab-input" placeholder="如：C2-A" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">饲养位置</span>
              <input type="text" name="cageLocation" class="lab-input" value="SPF 动物房 · B区" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">笼内小鼠数</span>
              <input type="number" name="animalCount" class="lab-input" min="1" max="12" value="4" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">分组标签</span>
              <input type="text" name="group" class="lab-input" value="Control" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">下次检查日期</span>
              <input type="date" name="nextCheckAt" class="lab-input" value="${today}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">循环周期（天）</span>
              <input type="number" name="checkIntervalDays" class="lab-input" min="1" max="60" value="3" required />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">检查内容</span>
            <input type="text" name="checkPurpose" class="lab-input" value="常规体况与垫料饮水巡检" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-cohort-form" class="lab-btn lab-btn--primary">创建批次与笼位</button>
      `
    });
  }

  if (modal.type === 'add-cage') {
    const today = toLocalDateString(new Date());
    return renderModalShell({
      title: '向批次添加新笼位',
      bodyHtml: `
        <form id="add-cage-form" data-form="add-cage" data-cohort-id="${escapeHtml(modal.cohortId)}" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">笼位编号 *</span>
              <input type="text" name="cageId" class="lab-input" placeholder="如：C1-D" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">笼内小鼠数量</span>
              <input type="number" name="animalCount" class="lab-input" min="0" max="12" value="4" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">饲养位置</span>
              <input type="text" name="cageLocation" class="lab-input" value="SPF 动物房 · B区" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">分组标签</span>
              <input type="text" name="group" class="lab-input" value="Experiment" />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">下次检查日期</span>
              <input type="date" name="nextCheckAt" class="lab-input" value="${today}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">检查周期（天）</span>
              <input type="number" name="checkIntervalDays" class="lab-input" min="1" max="60" value="3" required />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">检查目的</span>
            <input type="text" name="checkPurpose" class="lab-input" value="常规体况与耳标巡检" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="add-cage-form" class="lab-btn lab-btn--primary">添加笼位</button>
      `
    });
  }

  if (modal.type === 'add-animal') {
    return renderModalShell({
      title: `向笼位 ${modal.cageId} 添加小鼠`,
      bodyHtml: `
        <form id="add-animal-form" data-form="add-animal" data-cohort-id="${escapeHtml(modal.cohortId)}" data-cage-id="${escapeHtml(modal.cageId)}" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">小鼠编号 *</span>
              <input type="text" name="animalId" class="lab-input" placeholder="如：M-13" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">耳标号 *</span>
              <input type="text" name="earTag" class="lab-input" placeholder="如：13" required />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">性别</span>
              <select name="sex" class="lab-input">
                <option value="M">M (雄)</option>
                <option value="F">F (雌)</option>
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">分组</span>
              <input type="text" name="group" class="lab-input" value="Control" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">初始基因型</span>
            <input type="text" name="genotype" class="lab-input" value="待鉴定" />
          </label>
          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" placeholder="可选" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="add-animal-form" class="lab-btn lab-btn--primary">添加小鼠</button>
      `
    });
  }

  if (modal.type === 'edit-cohort') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId);
    if (!cohort) return '';
    return renderModalShell({
      title: `编辑动物批次 · ${cohort.name}`,
      bodyHtml: `
        <form id="edit-cohort-form" data-form="edit-cohort" data-cohort-id="${escapeHtml(cohort.cohortId)}" class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">批次名称 *</span>
              <input type="text" name="name" class="lab-input" value="${escapeHtml(cohort.name)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">品系 *</span>
              <input type="text" name="strain" class="lab-input" value="${escapeHtml(cohort.strain)}" required />
            </label>
          </div>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">造模方式 / 实验目的 *</span>
              <input type="text" name="modelingMethod" class="lab-input" value="${escapeHtml(cohort.modelingMethod)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">起始日期</span>
              <input type="date" name="startDate" class="lab-input" value="${escapeHtml(cohort.startDate || '')}" />
            </label>
          </div>
          <label class="lab-field">
            <span class="lab-label-sm">备注</span>
            <input type="text" name="notes" class="lab-input" value="${escapeHtml(cohort.notes || '')}" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-cohort-form" class="lab-btn lab-btn--primary">保存修改</button>
      `
    });
  }

  if (modal.type === 'animal-detail') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId);
    const animal = cohort?.animals.find((a) => a.animalId === modal.animalId);
    if (!cohort || !animal) return '';
    const draft = modal.draft || {};
    const draftEarTag = draft.earTag ?? animal.earTag;
    const draftSex = draft.sex ?? animal.sex;
    const draftCageId = draft.cageId ?? animal.cageId;
    const draftGroup = draft.group ?? (animal.group || '');
    const draftGenotype = draft.genotype ?? (animal.genotype || '待鉴定');
    const draftStatus = draft.status ?? animal.status;
    const draftNotes = draft.notes ?? (animal.notes || '');

    const linkedSamples = [];
    for (const box of state.biobank) {
      for (const slot of Object.values(box.slots || {})) {
        if (slot.animalId === animal.animalId) {
          linkedSamples.push({ box, slot });
        }
      }
    }

    const linkedWells = [];
    for (const assay of state.assays) {
      if (assay.type === 'plate_96') {
        const coords = Object.values(assay.wells || {})
          .filter((w) => w.animalId === animal.animalId)
          .map((w) => w.coord);
        if (coords.length > 0) linkedWells.push({ assay, coords });
      }
    }

    return renderModalShell({
      title: `小鼠溯源档案 · ${animal.animalId}`,
      subtitle: `${cohort.name} · 笼位 ${animal.cageId} · 耳标 ${animal.earTag}`,
      bodyHtml: `
        <div class="lab-stack-md">
          <form id="edit-animal-form" data-form="edit-animal" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-animal-id="${escapeHtml(animal.animalId)}" class="lab-inset-box lab-stack-sm">
            <div class="lab-label-sm">编辑小鼠信息</div>
            <div class="lab-grid-3">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">耳标号 *</span>
                <input type="text" name="earTag" class="lab-input lab-input--sm" value="${escapeHtml(draftEarTag)}" required />
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">性别</span>
                <select name="sex" class="lab-input lab-input--sm">
                  <option value="M" ${draftSex === 'M' ? 'selected' : ''}>M (雄)</option>
                  <option value="F" ${draftSex === 'F' ? 'selected' : ''}>F (雌)</option>
                </select>
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">所在笼位</span>
                <select name="cageId" class="lab-input lab-input--sm">
                  ${(cohort.cages || [])
                    .map(
                      (cg) =>
                        `<option value="${escapeHtml(cg.cageId)}" ${draftCageId === cg.cageId ? 'selected' : ''}>${escapeHtml(cg.cageId)}</option>`
                    )
                    .join('')}
                </select>
              </label>
            </div>
            <div class="lab-grid-3">
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">分组</span>
                <input type="text" name="group" class="lab-input lab-input--sm" value="${escapeHtml(draftGroup)}" />
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">基因型</span>
                <input type="text" name="genotype" class="lab-input lab-input--sm" value="${escapeHtml(draftGenotype)}" />
              </label>
              <label class="lab-field">
                <span class="lab-text-xs lab-text-muted">状态</span>
                <select name="status" class="lab-input lab-input--sm">
                  <option value="alive" ${draftStatus === 'alive' ? 'selected' : ''}>在笼 (alive)</option>
                  <option value="harvested" ${draftStatus === 'harvested' ? 'selected' : ''}>已取材 (harvested)</option>
                  <option value="euthanized" ${draftStatus === 'euthanized' ? 'selected' : ''}>安乐死 (euthanized)</option>
                  <option value="dead" ${draftStatus === 'dead' ? 'selected' : ''}>自然死亡 (dead)</option>
                </select>
              </label>
            </div>
            <label class="lab-field">
              <span class="lab-text-xs lab-text-muted">备注</span>
              <input type="text" name="notes" class="lab-input lab-input--sm" value="${escapeHtml(draftNotes)}" />
            </label>
          </form>

          <div class="lab-inset-box lab-stack-xs">
            <div class="lab-label-sm">家系溯源与体重记录 (${(animal.weights || []).length} 条)</div>
            <div class="lab-text-xs lab-text-muted">
              出生日期：${escapeHtml(animal.dob || '未填')}
              · 父本：${escapeHtml(animal.fatherId || '-')}
              · 母本：${escapeHtml(animal.motherId || '-')}
              ${animal.breedingId ? `· <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="eln-jump-breeding" data-breeding-id="${escapeHtml(animal.breedingId)}">查看来源繁育笼</button>` : ''}
            </div>
            ${
              (animal.weights || []).length > 0
                ? `<div class="lab-pill-group">${(animal.weights || [])
                    .map(
                      (w, idx) =>
                        `<span class="lab-chip lab-mono">${escapeHtml(w.date)} · ${w.grams} g <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" style="padding: 0 4px;" data-action="animal-delete-weight" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-animal-id="${escapeHtml(animal.animalId)}" data-weight-index="${idx}" title="删除">×</button></span>`
                    )
                    .join('')}</div>`
                : '<div class="lab-text-xs lab-text-muted">尚无体重记录</div>'
            }
            <form data-form="animal-add-weight" data-cohort-id="${escapeHtml(cohort.cohortId)}" data-animal-id="${escapeHtml(animal.animalId)}" class="lab-row-inline lab-wrap" style="margin-top: 4px;">
              <input type="date" name="date" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(toLocalDateString(new Date()))}" required />
              <input type="number" name="grams" class="lab-input lab-input--sm lab-mono" style="width: 100px;" step="0.01" min="0.1" max="200" placeholder="体重 g" required />
              <input type="text" name="note" class="lab-input lab-input--sm" style="width: 110px;" placeholder="备注" />
              <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">记体重</button>
            </form>
          </div>

          <div class="lab-inset-box">
            <div class="lab-label-sm">关联 -80℃ 冻存样本 (${linkedSamples.length})</div>
            <div class="lab-coord-pill-grid" style="margin-top: 8px;">
              ${
                linkedSamples.length > 0
                  ? linkedSamples
                      .map(
                        ({ box, slot }) => `
                          <button type="button" class="lab-coord-pill" data-action="jump-cryo" data-box-id="${escapeHtml(box.boxId)}" data-coord="${escapeHtml(slot.coord)}">
                            <span class="lab-mono lab-coord-pill-code">${escapeHtml(slot.coord)}</span>
                            <span class="lab-coord-pill-name">${escapeHtml(box.name)} · ${escapeHtml(slot.tissueType)}</span>
                          </button>
                        `
                      )
                      .join('')
                  : '<span class="lab-text-xs lab-text-muted">尚无冻存样本关联</span>'
              }
            </div>
          </div>

          <div class="lab-inset-box">
            <div class="lab-label-sm">关联分子孔板 (${linkedWells.length})</div>
            <div class="lab-stack-xs" style="margin-top: 8px;">
              ${
                linkedWells.length > 0
                  ? linkedWells
                      .map(
                        ({ assay, coords }) => `
                          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm lab-row-clickable" style="justify-content: space-between;" data-action="jump-assay" data-assay-id="${escapeHtml(assay.assayId)}" data-subtab="plate">
                            <span>${escapeHtml(assay.name)}：孔位 ${escapeHtml(coords.join(', '))}</span>
                            <span aria-hidden="true">›</span>
                          </button>
                        `
                      )
                      .join('')
                  : '<span class="lab-text-xs lab-text-muted">尚无孔板加样关联</span>'
              }
            </div>
          </div>
        </div>
      `,
      footerHtml: modal.confirmDeleteInline
        ? `<div class="lab-inline-confirm">
            <span class="lab-text-sm">确定删除${escapeHtml(modal.confirmDeleteInline.label)}吗？删除后无法恢复。</span>
            <div class="lab-btn-row-tight">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cancel-inline-delete">取消</button>
              <button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="confirm-delete-submit">确认删除</button>
            </div>
          </div>`
        : `
          <button
            type="button"
            class="lab-btn lab-btn--danger-soft"
            data-action="confirm-delete"
            data-entity-type="animals"
            data-parent-id="${escapeHtml(cohort.cohortId)}"
            data-entity-id="${escapeHtml(animal.animalId)}"
            data-label="小鼠「${escapeHtml(animal.animalId)}」"
          >删除小鼠</button>
          <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">关闭</button>
          <button type="submit" form="edit-animal-form" class="lab-btn lab-btn--primary">保存修改</button>
        `
    });
  }

  if (modal.type === 'endpoint-harvest') {
    const cohort = state.cohorts.find((c) => c.cohortId === modal.cohortId) || state.cohorts[0];
    const box = state.biobank.find((b) => b.boxId === modal.boxId) || state.biobank[0];
    const selectedAnimalIds = modal.animalIds || [];
    const selectedTissues = modal.tissues || ['血清', '肝脏'];
    const allTissueOptions = Array.from(new Set(['血清', '肝脏', '肾脏', '脾脏', '心脏', '脑', ...selectedTissues]));

    let previewHtml = '';
    if (cohort && box) {
      const selectedAnimals = cohort.animals.filter((a) => selectedAnimalIds.includes(a.animalId));
      if (selectedAnimals.length === 0 || selectedTissues.length === 0) {
        previewHtml = '<div class="lab-text-xs lab-text-muted">请勾选至少 1 只小鼠和 1 种组织以预览自动分配坐标</div>';
      } else {
        const plan = planEndpointHarvest(box, selectedAnimals, selectedTissues, toLocalDateString(new Date()));
        if (!plan.ok) {
          previewHtml = `<div class="lab-text-xs lab-text-danger">${escapeHtml(plan.errors.join('；'))}</div>`;
        } else {
          previewHtml = `
            <div class="lab-text-xs lab-text-strong" style="margin-bottom: 8px;">将自动按行顺序填入以下 ${plan.entries.length} 个空位：</div>
            <div class="lab-coord-pill-grid">
              ${plan.entries
                .slice(0, 16)
                .map((e) => `<span class="lab-chip lab-chip--sage lab-mono">${escapeHtml(e.coord)} · ${escapeHtml(e.label)}</span>`)
                .join('')}
              ${plan.entries.length > 16 ? `<span class="lab-chip">… 还有 ${plan.entries.length - 16} 管</span>` : ''}
            </div>
          `;
        }
      }
    }

    return renderModalShell({
      title: '一键终点取材批量入库',
      subtitle: '多选小鼠与组织类型，自动顺序填入目标 -80℃ 冻存盒空位',
      size: 'lg',
      bodyHtml: `
        <div class="lab-stack-md">
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">1. 来源动物批次</span>
              <select class="lab-input" data-action="harvest-change-cohort">
                ${state.cohorts
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.cohortId)}" ${cohort?.cohortId === c.cohortId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">2. 目标 -80℃ 冻存盒</span>
              <select class="lab-input" data-action="harvest-change-box">
                ${state.biobank
                  .map(
                    (b) =>
                      `<option value="${escapeHtml(b.boxId)}" ${box?.boxId === b.boxId ? 'selected' : ''}>${escapeHtml(b.name)} (${escapeHtml(b.specLabel)})</option>`
                  )
                  .join('')}
              </select>
            </label>
          </div>

          <div class="lab-inset-box">
            <div class="lab-row-between" style="margin-bottom: 8px;">
              <span class="lab-label-sm">3. 选择取材小鼠（已选 ${selectedAnimalIds.length} 只）</span>
              <div class="lab-btn-row-tight">
                ${(cohort?.cages || [])
                  .map(
                    (cg) =>
                      `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="harvest-select-cage" data-cage-id="${escapeHtml(cg.cageId)}">全选 ${escapeHtml(cg.cageId)}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="lab-check-chip-grid">
              ${(cohort?.animals || [])
                .map((a) => {
                  const active = selectedAnimalIds.includes(a.animalId);
                  return `
                    <button
                      type="button"
                      class="lab-select-chip ${active ? 'is-selected' : ''}"
                      data-action="harvest-toggle-animal"
                      data-animal-id="${escapeHtml(a.animalId)}"
                    >
                      <span class="lab-mono">${escapeHtml(a.animalId)}</span>
                      <span class="lab-text-xs">${escapeHtml(a.cageId)} · ${escapeHtml(a.group)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>

          <div class="lab-inset-box">
            <div class="lab-label-sm" style="margin-bottom: 8px;">4. 选择组织类型（已选 ${selectedTissues.length} 种）</div>
            <div class="lab-check-chip-grid">
              ${allTissueOptions
                .map((t) => {
                  const active = selectedTissues.includes(t);
                  return `
                    <button
                      type="button"
                      class="lab-select-chip ${active ? 'is-selected' : ''}"
                      data-action="harvest-toggle-tissue"
                      data-tissue="${escapeHtml(t)}"
                    >${escapeHtml(t)}</button>
                  `;
                })
                .join('')}
            </div>
            <form class="lab-row-inline" style="margin-top: 8px;" data-form="harvest-add-custom-tissue">
              <input type="text" name="customTissue" class="lab-input lab-input--sm" placeholder="自定义其他组织（如：脾脏 / 棕色脂肪）" />
              <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">添加组织</button>
            </form>
          </div>

          <div class="lab-inset-box lab-inset-box--sage">
            ${previewHtml}
          </div>

          <label class="lab-row-inline">
            <input type="checkbox" data-action="harvest-toggle-mark" ${modal.markHarvested !== false ? 'checked' : ''} />
            <span class="lab-text-sm">入库后同步将所选小鼠状态更新为「已取材 (harvested)」</span>
          </label>
        </div>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="button" class="lab-btn lab-btn--primary lab-btn--glove" data-action="harvest-submit">确认批量入库</button>
      `
    });
  }

  return '';
}
