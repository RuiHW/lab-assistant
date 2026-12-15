import { addDaysToDateString, getCageCheckStatus, toLocalDateString } from '../../../shared/src/index.js';
import { escapeHtml, formatIsoShort, formatTimeClock } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';
import { renderModalShell } from '../components/Modal.js';

export function computeCountdownInfo(step, nowMs = Date.now()) {
  const durationSec = Math.max(60, Number(step.durationMinutes || 30) * 60);
  if (!step.startedAt) {
    return { remainingSec: durationSec, elapsedSec: 0, overdue: false, progressPct: 0 };
  }
  const startedMs = new Date(step.startedAt).getTime();
  const elapsedSec = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  const remainingSec = durationSec - elapsedSec;
  const progressPct = Math.min(100, Math.round((elapsedSec / durationSec) * 100));
  return {
    remainingSec,
    elapsedSec,
    overdue: remainingSec < 0,
    progressPct
  };
}

export function renderTodayTab(state) {
  const today = toLocalDateString(new Date());
  const selectedDate = state.todaySelectedDate || today;
  const allSteps = [];
  for (const sched of state.schedules) {
    for (const step of sched.steps || []) {
      allSteps.push({ schedule: sched, step });
    }
  }

  // 1. Active step (first in_progress, or fallback to first pending for today)
  const activeEntry = allSteps.find((e) => e.step.status === 'in_progress') || null;
  const nextTodayPending =
    allSteps.find((e) => e.step.status === 'pending' && e.step.scheduledDate === today) ||
    allSteps.find((e) => e.step.status === 'pending') ||
    null;

  let activeCardHtml = '';
  if (activeEntry) {
    const { schedule, step } = activeEntry;
    const timer = computeCountdownInfo(step);
    const obsList = (step.observations || [])
      .map(
        (obs) => `
          <div class="lab-obs-item">
            <span class="lab-mono lab-text-muted">${escapeHtml(formatIsoShort(obs.createdAt))}</span>
            <span>${escapeHtml(obs.text)}</span>
          </div>
        `
      )
      .join('');

    const cagePills = (step.linkedCageIds || [])
      .map(
        (cid) =>
          `<button type="button" class="lab-chip lab-chip--clickable" data-action="jump-cage" data-cohort-id="${escapeHtml(step.linkedCohortId || '')}" data-cage-id="${escapeHtml(cid)}">笼位 ${escapeHtml(cid)}</button>`
      )
      .join('');

    const samplePills = (step.linkedSamples || [])
      .map(
        (s) =>
          `<button type="button" class="lab-chip lab-chip--sage lab-chip--clickable" data-action="jump-cryo" data-box-id="${escapeHtml(s.boxId)}" data-coord="${escapeHtml(s.coord)}">${escapeHtml(s.coord)} · ${escapeHtml(s.label)}</button>`
      )
      .join('');

    activeCardHtml = `
      <section class="lab-card lab-card--active-step">
        <div class="lab-card-header">
          <div>
            <div class="lab-eyebrow">
              <span class="lab-status-dot is-live"></span>
              正在进行的实验步骤 · ${escapeHtml(schedule.title)}
            </div>
            <h2 class="lab-title-lg">${escapeHtml(step.title)}</h2>
          </div>
          <div class="lab-timer-box ${timer.overdue ? 'is-overdue' : ''}">
            <span class="lab-timer-label">${timer.overdue ? '已超出预定耗时' : '预计剩余时间'}</span>
            <span
              class="lab-timer-clock lab-mono"
              data-countdown-display="true"
              data-started-at="${escapeHtml(step.startedAt)}"
              data-duration-minutes="${step.durationMinutes}"
            >${formatTimeClock(timer.remainingSec)}</span>
          </div>
        </div>

        <div class="lab-progress-track">
          <div class="lab-progress-fill ${timer.overdue ? 'is-overdue' : ''}" data-countdown-bar="true" style="width: ${timer.progressPct}%"></div>
        </div>

        ${
          cagePills || samplePills
            ? `<div class="lab-link-strip">
                <span class="lab-text-muted lab-text-xs">关联资源：</span>
                ${cagePills}
                ${samplePills}
              </div>`
            : ''
        }

        <div class="lab-btn-row">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--glove"
            data-action="restart-step-timer"
            data-schedule-id="${escapeHtml(schedule.scheduleId)}"
            data-step-id="${escapeHtml(step.stepId)}"
          >
            从现在开始（重算倒计时）
          </button>
          <button
            type="button"
            class="lab-btn lab-btn--primary lab-btn--glove"
            data-action="complete-step"
            data-schedule-id="${escapeHtml(schedule.scheduleId)}"
            data-step-id="${escapeHtml(step.stepId)}"
          >
            ${iconHtml('check', 'w-4 h-4')} 提前结束
          </button>
        </div>

        <form class="lab-obs-form" data-form="step-observation" data-schedule-id="${escapeHtml(schedule.scheduleId)}" data-step-id="${escapeHtml(step.stepId)}">
          <input
            type="text"
            name="observationText"
            class="lab-input"
            placeholder="快速记录观察（如：试剂混匀无气泡 / 室温 23℃），直接挂载到当前步骤..."
          />
          <button type="submit" class="lab-btn lab-btn--secondary lab-btn--glove">快速记录观察</button>
        </form>

        ${
          obsList
            ? `<div class="lab-obs-list">
                <div class="lab-label-sm">本步骤已挂载观察记录 (${step.observations.length})</div>
                ${obsList}
              </div>`
            : ''
        }
      </section>
    `;
  } else if (nextTodayPending) {
    const { schedule, step } = nextTodayPending;
    activeCardHtml = `
      <section class="lab-card lab-card--active-step">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-eyebrow">当前无进行中计时 · 下一待办步骤</div>
            <h2 class="lab-title-lg">${escapeHtml(step.title)}</h2>
            <p class="lab-help-text">所属排期：${escapeHtml(schedule.title)} · ${escapeHtml(step.scheduledDate)} ${escapeHtml(step.scheduledTime)} · 计划耗时 ${step.durationMinutes} 分钟</p>
          </div>
          <div class="lab-btn-row lab-wrap">
            <button
              type="button"
              class="lab-btn lab-btn--primary lab-btn--glove"
              data-action="start-step"
              data-schedule-id="${escapeHtml(schedule.scheduleId)}"
              data-step-id="${escapeHtml(step.stepId)}"
            >
              开始此步骤计时
            </button>
            <button type="button" class="lab-btn lab-btn--secondary" data-action="open-new-schedule-modal">
              ${iconHtml('plus', 'w-4 h-4')} 新建日程 / 步骤
            </button>
          </div>
        </div>
      </section>
    `;
  } else {
    activeCardHtml = `
      <section class="lab-card">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-eyebrow">${allSteps.length === 0 ? '工作台就绪' : '当前实验台空闲'}</div>
            <h2 class="lab-title-md">${allSteps.length === 0 ? '暂无实验排期与步骤' : '当前排期步骤已全部完成'}</h2>
            <p class="lab-help-text">点击「+ 新建日程 / 步骤」自建任务并启动步骤计时器，或前往「样本库 → SOP 模板」创建并套用周期流程。</p>
          </div>
          <div class="lab-btn-row lab-wrap">
            <button type="button" class="lab-btn lab-btn--primary lab-btn--glove" data-action="open-new-schedule-modal">
              ${iconHtml('plus', 'w-4 h-4')} 新建日程 / 步骤
            </button>
            <button type="button" class="lab-btn lab-btn--secondary" data-action="go-sop-tab">SOP 模板库</button>
          </div>
        </div>
      </section>
    `;
  }

  // 2. Today's Bench Checklist: (A) Due/Overdue Animal Cages, (B) Today's -80C Samples
  const dueCages = [];
  for (const cohort of state.cohorts) {
    for (const cage of cohort.cages || []) {
      const checkInfo = getCageCheckStatus(cage, today);
      const aliveCount = (cohort.animals || []).filter((a) => a.cageId === cage.cageId && a.status === 'alive').length;
      if (checkInfo.state === 'overdue' || checkInfo.state === 'today' || checkInfo.state === 'upcoming') {
        dueCages.push({ cohort, cage, checkInfo, aliveCount });
      }
    }
  }
  dueCages.sort((a, b) => a.checkInfo.daysDiff - b.checkInfo.daysDiff);

  const cageChecklistHtml =
    dueCages.length > 0
      ? dueCages
          .map(({ cohort, cage, checkInfo, aliveCount }) => {
            const badgeClass =
              checkInfo.state === 'overdue'
                ? 'lab-badge--danger'
                : checkInfo.state === 'today'
                  ? 'lab-badge--amber'
                  : 'lab-badge--sage';
            return `
              <div class="lab-checklist-row">
                <div class="lab-checklist-main">
                  <div class="lab-row-inline">
                    <span class="lab-mono lab-text-strong">${escapeHtml(cage.cageId)}</span>
                    <span class="lab-badge ${badgeClass}">${escapeHtml(checkInfo.label)}</span>
                    <span class="lab-text-xs lab-text-muted">${aliveCount} 只在笼</span>
                  </div>
                  <div class="lab-text-sm">${escapeHtml(cage.checkPurpose)}</div>
                  <div class="lab-text-xs lab-text-muted">${escapeHtml(cage.location)} · ${escapeHtml(cohort.strain)}</div>
                </div>
                <div class="lab-btn-row-tight">
                  <button
                    type="button"
                    class="lab-btn lab-btn--primary lab-btn--sm"
                    data-action="quick-check-cage"
                    data-cohort-id="${escapeHtml(cohort.cohortId)}"
                    data-cage-id="${escapeHtml(cage.cageId)}"
                  >
                    已检查
                  </button>
                  <button
                    type="button"
                    class="lab-btn lab-btn--ghost lab-btn--sm"
                    data-action="jump-cage"
                    data-cohort-id="${escapeHtml(cohort.cohortId)}"
                    data-cage-id="${escapeHtml(cage.cageId)}"
                  >
                    定位
                  </button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="lab-empty-inline">近期（2 天内）暂无待检查笼位</div>`;

  // Aggregate samples needed today or in current active step
  const boxMap = new Map(state.biobank.map((b) => [b.boxId, b]));
  const samplePullMap = new Map();
  for (const { step } of allSteps) {
    if (step.status === 'completed' || step.status === 'skipped') continue;
    if (step.status !== 'in_progress' && step.scheduledDate !== selectedDate) continue;
    for (const s of step.linkedSamples || []) {
      const key = `${s.boxId}::${s.coord}`;
      if (!samplePullMap.has(key)) {
        const box = boxMap.get(s.boxId);
        const slot = box?.slots?.[s.coord];
        samplePullMap.set(key, {
          boxId: s.boxId,
          boxName: box?.name || s.boxId,
          freezerLocation: box?.freezerLocation || '未知冰箱位置',
          coord: s.coord,
          label: slot?.label || s.label,
          tissueType: slot?.tissueType || '',
          status: slot?.status || 'stored',
          stepTitle: step.title
        });
      }
    }
  }
  const samplePulls = Array.from(samplePullMap.values());
  const groupedByBox = new Map();
  for (const item of samplePulls) {
    if (!groupedByBox.has(item.boxId)) {
      groupedByBox.set(item.boxId, {
        boxId: item.boxId,
        boxName: item.boxName,
        freezerLocation: item.freezerLocation,
        items: []
      });
    }
    groupedByBox.get(item.boxId).items.push(item);
  }

  const samplePullHtml =
    groupedByBox.size > 0
      ? Array.from(groupedByBox.values())
          .map(
            (grp) => `
              <div class="lab-pull-box">
                <div class="lab-row-between">
                  <div>
                    <div class="lab-text-strong">${escapeHtml(grp.boxName)}</div>
                    <div class="lab-text-xs lab-text-muted">${escapeHtml(grp.freezerLocation)}</div>
                  </div>
                  <span class="lab-badge lab-badge--sage">共 ${grp.items.length} 管</span>
                </div>
                <div class="lab-coord-pill-grid">
                  ${grp.items
                    .map(
                      (it) => `
                        <button
                          type="button"
                          class="lab-coord-pill"
                          data-action="jump-cryo"
                          data-box-id="${escapeHtml(it.boxId)}"
                          data-coord="${escapeHtml(it.coord)}"
                          title="点击跳转到冻存盒 ${escapeHtml(it.coord)} 格"
                        >
                          <span class="lab-mono lab-coord-pill-code">${escapeHtml(it.coord)}</span>
                          <span class="lab-coord-pill-name">${escapeHtml(it.label)}</span>
                        </button>
                      `
                    )
                    .join('')}
                </div>
              </div>
            `
          )
          .join('')
      : `<div class="lab-empty-inline">该日期暂无关联的 -80℃ 冻存出库任务</div>`;

  // 3. Weekly Progress Strip (7-day window starting yesterday)
  const yesterday = addDaysToDateString(today, -1);
  const weekDays = [];
  const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = 0; i < 7; i += 1) {
    const dStr = addDaysToDateString(yesterday, i);
    const [y, m, d] = dStr.split('-').map((n) => Number.parseInt(n, 10));
    const dt = new Date(y, m - 1, d);
    const daySteps = allSteps.filter((e) => e.step.scheduledDate === dStr);
    const doneCount = daySteps.filter((e) => e.step.status === 'completed').length;
    weekDays.push({
      date: dStr,
      shortLabel: `${m}/${d}`,
      weekday: `周${weekdayNames[dt.getDay()]}`,
      isToday: dStr === today,
      isSelected: dStr === selectedDate,
      total: daySteps.length,
      done: doneCount,
      steps: daySteps
    });
  }

  const selectedDateSteps = allSteps
    .filter((e) => e.step.scheduledDate === selectedDate)
    .sort((a, b) => (a.step.scheduledTime || '').localeCompare(b.step.scheduledTime || ''));

  const schedulesManageHtml =
    state.schedules.length > 0
      ? state.schedules
          .map((sched) => {
            const steps = sched.steps || [];
            return `
              <article class="lab-schedule-card">
                <div class="lab-row-between lab-wrap">
                  <div>
                    <div class="lab-text-strong">${escapeHtml(sched.title)}</div>
                    <div class="lab-text-xs lab-text-muted">起始 ${escapeHtml(sched.startDate)} · 共 ${steps.length} 个步骤</div>
                  </div>
                  <div class="lab-btn-row-tight">
                    <button
                      type="button"
                      class="lab-btn lab-btn--secondary lab-btn--sm"
                      data-action="open-new-schedule-modal"
                      data-schedule-id="${escapeHtml(sched.scheduleId)}"
                    >
                      ${iconHtml('plus', 'w-3 h-3')} 加步骤
                    </button>
                    <button
                      type="button"
                      class="lab-btn lab-btn--danger-soft lab-btn--sm"
                      data-action="confirm-delete"
                      data-entity-type="schedules"
                      data-entity-id="${escapeHtml(sched.scheduleId)}"
                      data-label="排期「${escapeHtml(sched.title)}」"
                    >
                      删除排期
                    </button>
                  </div>
                </div>
                <div class="lab-stack-xs" style="margin-top: 8px;">
                  ${steps
                    .map(
                      (st) => `
                        <div class="lab-row-between lab-wrap" style="padding: 6px 8px; background: var(--lab-surface); border-radius: 8px; border: 1px solid var(--lab-border);">
                          <div class="lab-row-inline lab-wrap">
                            <span class="lab-mono lab-text-xs lab-text-muted">${escapeHtml(st.scheduledDate)} ${escapeHtml(st.scheduledTime)}</span>
                            <span class="lab-text-sm lab-text-strong">${escapeHtml(st.title)}</span>
                            <span class="lab-badge lab-badge--neutral">${st.durationMinutes} min</span>
                            <span class="lab-badge ${st.status === 'completed' ? 'lab-badge--sage' : st.status === 'in_progress' ? 'lab-badge--amber' : 'lab-badge--neutral'}">
                              ${st.status === 'completed' ? '已完成' : st.status === 'in_progress' ? '进行中' : '待执行'}
                            </span>
                          </div>
                          <div class="lab-btn-row-tight">
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              data-action="open-edit-step-modal"
                              data-schedule-id="${escapeHtml(sched.scheduleId)}"
                              data-step-id="${escapeHtml(st.stepId)}"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              class="lab-btn lab-btn--ghost lab-btn--sm"
                              data-action="confirm-delete"
                              data-entity-type="schedule_step"
                              data-parent-id="${escapeHtml(sched.scheduleId)}"
                              data-entity-id="${escapeHtml(st.stepId)}"
                              data-label="步骤「${escapeHtml(st.title)}」"
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      `
                    )
                    .join('')}
                </div>
              </article>
            `;
          })
          .join('')
      : `<div class="lab-empty-inline">暂无排期记录，点击右上方「+ 新建日程 / 步骤」开始创建。</div>`;

  return `
    <div class="lab-stack-lg">
      ${activeCardHtml}

      <div class="lab-grid-2">
        <section class="lab-card">
          <div class="lab-card-subhead">
            <div>
              <h3 class="lab-title-md">今日需处理动物笼位</h3>
              <p class="lab-help-text">自动汇总已逾期、今天到期及未来 2 天巡检任务</p>
            </div>
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="switch-tab" data-tab="animals">
              全部笼位 ${iconHtml('arrowRight', 'w-3 h-3')}
            </button>
          </div>
          <div class="lab-stack-sm">${cageChecklistHtml}</div>
        </section>

        <section class="lab-card">
          <div class="lab-card-subhead">
            <div>
              <h3 class="lab-title-md">${selectedDate === today ? '今日' : escapeHtml(selectedDate)} -80℃ 取样清单</h3>
              <p class="lab-help-text">点击任意坐标直接跳转至冻存盒并高亮格子</p>
            </div>
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="switch-tab" data-tab="biobank">
              查看冻存盒 ${iconHtml('arrowRight', 'w-3 h-3')}
            </button>
          </div>
          <div class="lab-stack-sm">${samplePullHtml}</div>
        </section>
      </div>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h3 class="lab-title-md">本周实验进度条与单日待办</h3>
            <p class="lab-help-text">点击下方日期格切换查看 · 支持一键勾选完成、编辑或新建步骤</p>
          </div>
          <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-schedule-modal">
            ${iconHtml('plus', 'w-3 h-3')} 新建日程 / 步骤
          </button>
        </div>

        <div class="lab-week-strip">
          ${weekDays
            .map((day) => {
              const pct = day.total > 0 ? Math.round((day.done / day.total) * 100) : 0;
              return `
                <button
                  type="button"
                  class="lab-week-day ${day.isToday ? 'is-today' : ''} ${day.isSelected ? 'is-selected' : ''}"
                  data-action="select-today-date"
                  data-date="${escapeHtml(day.date)}"
                >
                  <div class="lab-row-between">
                    <span class="lab-week-name">${day.isToday ? '今天' : day.weekday}</span>
                    <span class="lab-mono lab-text-xs">${day.shortLabel}</span>
                  </div>
                  <div class="lab-week-bar-bg">
                    <div class="lab-week-bar-fill" style="width: ${day.total > 0 ? Math.max(pct, 12) : 0}%"></div>
                  </div>
                  <div class="lab-text-xs lab-text-muted">
                    ${day.total > 0 ? `${day.done}/${day.total} 步` : '无排期'}
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="lab-stack-xs" style="margin-top: 14px;">
          <div class="lab-label-sm">${selectedDate === today ? '今日' : escapeHtml(selectedDate)} 待办步骤 (${selectedDateSteps.length})</div>
          ${
            selectedDateSteps.length > 0
              ? selectedDateSteps
                  .map(({ schedule, step }) => {
                    const isDone = step.status === 'completed';
                    const isLive = step.status === 'in_progress';
                    return `
                      <div class="lab-todo-row ${isDone ? 'is-done' : ''}">
                        <button
                          type="button"
                          class="lab-check-circle ${isDone ? 'is-checked' : ''}"
                          data-action="toggle-step-done"
                          data-schedule-id="${escapeHtml(schedule.scheduleId)}"
                          data-step-id="${escapeHtml(step.stepId)}"
                          aria-label="切换步骤完成状态"
                        >
                          ${isDone ? iconHtml('check', 'w-3 h-3') : ''}
                        </button>
                        <div class="lab-todo-body">
                          <div class="lab-todo-title">${escapeHtml(step.title)}</div>
                          <div class="lab-text-xs lab-text-muted">
                            ${escapeHtml(step.scheduledTime)} · 预计 ${step.durationMinutes} min · ${escapeHtml(schedule.title)}
                          </div>
                        </div>
                        <div class="lab-todo-actions lab-btn-row-tight lab-wrap">
                          ${
                            isLive
                              ? `<span class="lab-badge lab-badge--sage">进行中</span>`
                              : !isDone
                                ? `<button
                                    type="button"
                                    class="lab-btn lab-btn--secondary lab-btn--sm"
                                    data-action="start-step"
                                    data-schedule-id="${escapeHtml(schedule.scheduleId)}"
                                    data-step-id="${escapeHtml(step.stepId)}"
                                  >开始计时</button>`
                                : `<span class="lab-badge lab-badge--neutral">已完成</span>`
                          }
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="open-edit-step-modal"
                            data-schedule-id="${escapeHtml(schedule.scheduleId)}"
                            data-step-id="${escapeHtml(step.stepId)}"
                          >编辑</button>
                          <button
                            type="button"
                            class="lab-btn lab-btn--ghost lab-btn--sm"
                            data-action="confirm-delete"
                            data-entity-type="schedule_step"
                            data-parent-id="${escapeHtml(schedule.scheduleId)}"
                            data-entity-id="${escapeHtml(step.stepId)}"
                            data-label="步骤「${escapeHtml(step.title)}」"
                          >删除</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="lab-empty-inline">${escapeHtml(selectedDate)} 暂无待办步骤</div>`
          }
        </div>
      </section>

      <section class="lab-card">
        <div class="lab-card-subhead lab-wrap">
          <div>
            <h3 class="lab-title-md">全部排期与步骤管理 (${state.schedules.length})</h3>
            <p class="lab-help-text">集中查看所有日期的排期计划，支持向已有排期追加步骤或删除。</p>
          </div>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="open-new-schedule-modal">
            ${iconHtml('plus', 'w-3 h-3')} 新建排期
          </button>
        </div>
        <div class="lab-stack-sm">
          ${schedulesManageHtml}
        </div>
      </section>
    </div>
  `;
}

function renderLinkedResourcesPickers(state, { linkedCohortId = '', linkedCageIds = [], linkedSamples = [] } = {}) {
  const allCages = [];
  for (const c of state.cohorts) {
    for (const cg of c.cages || []) {
      allCages.push({ cohortId: c.cohortId, cohortName: c.name, ...cg });
    }
  }
  const allSamples = [];
  for (const box of state.biobank) {
    for (const slot of Object.values(box.slots || {})) {
      if (slot.status !== 'used') {
        allSamples.push({ boxId: box.boxId, boxName: box.name, coord: slot.coord, label: slot.label });
      }
    }
  }
  const selectedSampleKeys = new Set(linkedSamples.map((s) => `${s.boxId}::${s.coord}`));

  return `
    ${
      state.cohorts.length > 0
        ? `<div class="lab-inset-box lab-stack-xs">
            <label class="lab-field">
              <span class="lab-label-sm">关联动物批次（可选）</span>
              <select name="linkedCohortId" class="lab-input lab-input--sm">
                <option value="">不关联批次</option>
                ${state.cohorts
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.cohortId)}" ${linkedCohortId === c.cohortId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            ${
              allCages.length > 0
                ? `<div>
                    <div class="lab-text-xs lab-text-muted" style="margin-bottom: 4px;">关联笼位（可多选）：</div>
                    <div class="lab-check-chip-grid">
                      ${allCages
                        .map(
                          (cg) => `
                            <label class="lab-row-inline lab-text-xs">
                              <input type="checkbox" name="linkedCageIds" value="${escapeHtml(cg.cageId)}" ${linkedCageIds.includes(cg.cageId) ? 'checked' : ''} />
                              <span>${escapeHtml(cg.cageId)} (${escapeHtml(cg.cohortName)})</span>
                            </label>
                          `
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }
          </div>`
        : ''
    }
    ${
      allSamples.length > 0
        ? `<details class="lab-inset-box">
            <summary class="lab-label-sm" style="cursor: pointer;">关联 -80℃ 冻存管（可选，已存 ${allSamples.length} 管）</summary>
            <div class="lab-check-chip-grid" style="margin-top: 8px; max-height: 140px; overflow-y: auto;">
              ${allSamples
                .map((s) => {
                  const val = `${s.boxId}::${s.coord}::${s.label}`;
                  const checked = selectedSampleKeys.has(`${s.boxId}::${s.coord}`);
                  return `
                    <label class="lab-row-inline lab-text-xs">
                      <input type="checkbox" name="linkedSampleKeys" value="${escapeHtml(val)}" ${checked ? 'checked' : ''} />
                      <span>${escapeHtml(s.boxName)} ${escapeHtml(s.coord)} · ${escapeHtml(s.label)}</span>
                    </label>
                  `;
                })
                .join('')}
            </div>
          </details>`
        : ''
    }
  `;
}

export function renderTodayModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  if (modal.type === 'new-schedule') {
    const today = toLocalDateString(new Date());
    const defaultDate = state.todaySelectedDate || today;
    const preScheduleId = modal.scheduleId || '';
    const hasSchedules = state.schedules.length > 0;
    return renderModalShell({
      title: preScheduleId ? '向现有排期添加实验步骤' : '新建实验日程 / 步骤',
      subtitle: '自建带日期、时间与倒计时的实验步骤，可关联动物笼位与冻存管',
      bodyHtml: `
        <form id="new-schedule-form" data-form="new-schedule" class="lab-stack-md">
          ${
            hasSchedules
              ? `<div class="lab-grid-2">
                  <label class="lab-field">
                    <span class="lab-label-sm">所属排期 *</span>
                    <select name="mode" class="lab-input" data-action="schedule-mode-toggle">
                      <option value="new" ${!preScheduleId ? 'selected' : ''}>新建独立排期</option>
                      <option value="existing" ${preScheduleId ? 'selected' : ''}>追加到已有排期</option>
                    </select>
                  </label>
                  <label class="lab-field">
                    <span class="lab-label-sm">选择已有排期（追加时有效）</span>
                    <select name="existingScheduleId" class="lab-input">
                      ${state.schedules
                        .map(
                          (s) =>
                            `<option value="${escapeHtml(s.scheduleId)}" ${preScheduleId === s.scheduleId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                </div>`
              : `<input type="hidden" name="mode" value="new" />`
          }

          <label class="lab-field">
            <span class="lab-label-sm">排期标题（新建时生效，留空则自动使用步骤名）</span>
            <input type="text" name="scheduleTitle" class="lab-input" placeholder="如：CRISPR sgRNA 细胞转染" />
          </label>

          <label class="lab-field">
            <span class="lab-label-sm">步骤名称 *</span>
            <input type="text" name="stepTitle" class="lab-input" placeholder="如：配置 Lipofectamine 转染复合物并孵育" required />
          </label>

          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">计划日期 *</span>
              <input type="date" name="scheduledDate" class="lab-input" value="${escapeHtml(defaultDate)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计划时间 *</span>
              <input type="time" name="scheduledTime" class="lab-input lab-mono" value="09:00" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计时时长 (分钟) *</span>
              <input type="number" name="durationMinutes" class="lab-input lab-mono" min="1" max="1440" value="30" required />
            </label>
          </div>

          ${renderLinkedResourcesPickers(state)}
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="new-schedule-form" class="lab-btn lab-btn--primary">保存并加入日程</button>
      `
    });
  }

  if (modal.type === 'edit-step') {
    const sched = state.schedules.find((s) => s.scheduleId === modal.scheduleId);
    const step = sched?.steps?.find((st) => st.stepId === modal.stepId);
    if (!sched || !step) return '';
    return renderModalShell({
      title: `编辑实验步骤 · ${sched.title}`,
      bodyHtml: `
        <form id="edit-step-form" data-form="edit-step" data-schedule-id="${escapeHtml(sched.scheduleId)}" data-step-id="${escapeHtml(step.stepId)}" class="lab-stack-md">
          <label class="lab-field">
            <span class="lab-label-sm">步骤名称 *</span>
            <input type="text" name="title" class="lab-input" value="${escapeHtml(step.title)}" required />
          </label>
          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">计划日期 *</span>
              <input type="date" name="scheduledDate" class="lab-input" value="${escapeHtml(step.scheduledDate)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计划时间 *</span>
              <input type="time" name="scheduledTime" class="lab-input lab-mono" value="${escapeHtml(step.scheduledTime || '09:00')}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计时时长 (分钟) *</span>
              <input type="number" name="durationMinutes" class="lab-input lab-mono" min="1" max="1440" value="${step.durationMinutes || 30}" required />
            </label>
          </div>
          ${renderLinkedResourcesPickers(state, {
            linkedCohortId: step.linkedCohortId || '',
            linkedCageIds: step.linkedCageIds || [],
            linkedSamples: step.linkedSamples || []
          })}
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-step-form" class="lab-btn lab-btn--primary">保存修改</button>
      `
    });
  }

  return '';
}

