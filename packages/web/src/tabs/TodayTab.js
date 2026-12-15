import { addDaysToDateString, getCageCheckStatus, toLocalDateString } from '../../../shared/src/index.js';
import { escapeHtml, formatIsoShort, formatTimeClock } from '../utils/dom.js';
import { iconHtml } from '../components/Icons.js';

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
            <p class="lab-help-text">所属排期：${escapeHtml(schedule.title)} · 计划耗时 ${step.durationMinutes} 分钟</p>
          </div>
          <button
            type="button"
            class="lab-btn lab-btn--primary lab-btn--glove"
            data-action="start-step"
            data-schedule-id="${escapeHtml(schedule.scheduleId)}"
            data-step-id="${escapeHtml(step.stepId)}"
          >
            开始此步骤计时
          </button>
        </div>
      </section>
    `;
  } else {
    activeCardHtml = `
      <section class="lab-card">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-eyebrow">当前实验台空闲</div>
            <h2 class="lab-title-md">当前排期步骤已全部完成</h2>
            <p class="lab-help-text">可前往「样本与工具库 → SOP 模板」一键套用新流程排期。</p>
          </div>
          <button type="button" class="lab-btn lab-btn--secondary" data-action="go-sop-tab">套用 SOP 模板</button>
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
    if (step.status !== 'in_progress' && step.scheduledDate !== today) continue;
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
      : `<div class="lab-empty-inline">今日暂无关联的 -80℃ 冻存出库任务</div>`;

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
      total: daySteps.length,
      done: doneCount,
      steps: daySteps
    });
  }

  const todaySteps = allSteps.filter((e) => e.step.scheduledDate === today);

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
              <h3 class="lab-title-md">今日 -80℃ 取样清单</h3>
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
            <h3 class="lab-title-md">本周实验进度条与今日待办</h3>
            <p class="lab-help-text">轻量跨天排期概览 · 支持一键勾选完成</p>
          </div>
          <span class="lab-badge lab-badge--neutral" title="Google Calendar 同步接口将在 Phase 3/后续接入">
            Google Calendar 同步占位：未配置
          </span>
        </div>

        <div class="lab-week-strip">
          ${weekDays
            .map((day) => {
              const pct = day.total > 0 ? Math.round((day.done / day.total) * 100) : 0;
              return `
                <div class="lab-week-day ${day.isToday ? 'is-today' : ''}">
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
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="lab-stack-xs" style="margin-top: 14px;">
          <div class="lab-label-sm">今日待办步骤 (${todaySteps.length})</div>
          ${
            todaySteps.length > 0
              ? todaySteps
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
                        <div class="lab-todo-actions">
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
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="lab-empty-inline">今日排期中暂无待办步骤</div>`
          }
        </div>
      </section>
    </div>
  `;
}
