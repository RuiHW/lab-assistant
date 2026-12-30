import {
  SCHEDULE_COLORS,
  buildMonthCalendarDays,
  buildWeekCalendarDays,
  collectCalendarEvents,
  computeScheduleDisplayArchived,
  getCageCheckStatus,
  layoutWeekSpanBars,
  toLocalDateString
} from '../../../shared/src/index.js';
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
  const activeSchedules = [];
  const archivedSchedules = [];
  const allSteps = [];
  const activeSteps = [];
  for (const sched of state.schedules) {
    const isArch = computeScheduleDisplayArchived(sched, today);
    if (isArch) archivedSchedules.push(sched);
    else activeSchedules.push(sched);
    for (const step of sched.steps || []) {
      const entry = { schedule: sched, step, isArchived: isArch };
      allSteps.push(entry);
      if (!isArch) activeSteps.push(entry);
    }
  }

  // 1. Active step (first in_progress, or fallback to first pending from active schedules)
  const activeEntry = activeSteps.find((e) => e.step.status === 'in_progress') || null;
  const nextTodayPending =
    activeSteps.find((e) => e.step.status === 'pending' && e.step.scheduledDate === today) ||
    activeSteps.find((e) => e.step.status === 'pending') ||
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
        <div class="lab-card-header lab-active-step-top">
          <div class="lab-active-step-title">
            <div class="lab-eyebrow">
              <span class="lab-status-dot is-live"></span>
              正在进行 · ${escapeHtml(schedule.title)}
            </div>
            <h2 class="lab-title-lg">${escapeHtml(step.title)}</h2>
          </div>
          <div class="lab-active-step-right">
            <div class="lab-timer-box ${timer.overdue ? 'is-overdue' : ''}">
              <span class="lab-timer-label">${timer.overdue ? '已超时' : '剩余'}</span>
              <span
                class="lab-timer-clock lab-mono"
                data-countdown-display="true"
                data-started-at="${escapeHtml(step.startedAt)}"
                data-duration-minutes="${step.durationMinutes}"
              >${formatTimeClock(timer.remainingSec)}</span>
            </div>
            <div class="lab-btn-row-tight lab-wrap">
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="restart-step-timer"
                data-schedule-id="${escapeHtml(schedule.scheduleId)}"
                data-step-id="${escapeHtml(step.stepId)}"
              >
                重新计时
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--primary lab-btn--sm"
                data-action="complete-step"
                data-schedule-id="${escapeHtml(schedule.scheduleId)}"
                data-step-id="${escapeHtml(step.stepId)}"
              >
                ${iconHtml('check', 'w-4 h-4')} 标记完成
              </button>
            </div>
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

        <form class="lab-obs-form" data-form="step-observation" data-schedule-id="${escapeHtml(schedule.scheduleId)}" data-step-id="${escapeHtml(step.stepId)}">
          <input
            type="text"
            name="observationText"
            class="lab-input lab-input--sm"
            placeholder="快速记录观察（如：试剂混匀无气泡 / 室温 23℃）..."
          />
          <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">快速记录观察</button>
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
            <h2 class="lab-title-md">${allSteps.length === 0 ? '暂无实验排期与步骤' : '当前排期步骤已全部完成'}</h2>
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

  // 2. Today's Bench Checklist: (A) Due/Overdue Animal Cages, (B) Today's Samples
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
                  : 'lab-badge--neutral';
            return `
              <div class="lab-checklist-row">
                <div class="lab-checklist-main">
                  <div class="lab-row-inline lab-wrap">
                    <span class="lab-mono lab-text-strong lab-nowrap">${escapeHtml(cage.cageId)}</span>
                    <span class="lab-badge ${badgeClass}">${escapeHtml(checkInfo.label)}</span>
                    <span class="lab-text-xs lab-text-muted lab-nowrap">${aliveCount} 只在笼</span>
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
                    查看笼位
                  </button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="lab-empty-inline">今明两天暂无待检查笼位</div>`;

  // Aggregate samples needed today or in current active step
  const boxMap = new Map(state.biobank.map((b) => [b.boxId, b]));
  const samplePullMap = new Map();
  for (const { step } of activeSteps) {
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
                  <span class="lab-badge lab-badge--neutral">共 ${grp.items.length} 管</span>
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
      : `<div class="lab-empty-inline">该日期暂无待取样本</div>`;

  // 3. Unified Calendar View (Month / Week) aggregating steps, cage checks, and breeding P14/P21 milestones
  const calMode = state.todayCalendarMode === 'week' ? 'week' : 'month';
  const calFilter = ['all', 'step', 'cage_check', 'breeding_milestone'].includes(state.todayCalendarFilter)
    ? state.todayCalendarFilter
    : 'all';
  const calCursor = state.todayCalendarCursor || selectedDate || today;
  const rawEventsByDate = collectCalendarEvents({
    schedules: state.schedules || [],
    cohorts: state.cohorts || [],
    breedings: state.breedings || [],
    today
  });
  const filterEvents = (list) =>
    calFilter === 'all' ? list || [] : (list || []).filter((e) => e.kind === calFilter);

  const monthDays = buildMonthCalendarDays(calCursor);
  const weekDays = buildWeekCalendarDays(calCursor);
  const [cursorY, cursorM] = calCursor.split('-').map((n) => Number.parseInt(n, 10));
  const calTitle =
    calMode === 'week'
      ? `${weekDays[0].shortLabel} – ${weekDays[6].shortLabel}`
      : `${cursorY} 年 ${cursorM} 月`;

  const stepLookup = new Map();
  for (const e of allSteps) {
    stepLookup.set(`${e.schedule.scheduleId}::${e.step.stepId}`, e);
  }

  const weekdayHeaderLabels = ['一', '二', '三', '四', '五', '六', '日'];
  const eventKindClass = (ev) => {
    if (ev.kind === 'cage_check') return 'is-cage';
    if (ev.kind === 'breeding_milestone') return 'is-breeding';
    if (ev.scheduleArchived) return 'is-archived';
    return ev.status === 'completed' ? 'is-step-done' : 'is-step';
  };

  const getWeekSpanLayout = (daysSlice) => {
    if (calFilter !== 'all' && calFilter !== 'step') return { tracks: [], maxTracks: 0 };
    return layoutWeekSpanBars(daysSlice, state.schedules || [], today);
  };

  const renderSpanLayer = (spanLayout) => {
    const { tracks, maxTracks } = spanLayout;
    if (maxTracks === 0) return '';
    return `
      <div class="lab-cal-span-layer">
        ${tracks
          .map(
            (track) => `
              <div class="lab-cal-span-track">
                ${track
                  .map((bar) => {
                    const cls = [
                      'lab-cal-span-bar',
                      bar.archived ? 'is-archived' : '',
                      bar.continuesBefore ? 'is-cont-left' : '',
                      bar.continuesAfter ? 'is-cont-right' : ''
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return `<button
                      type="button"
                      class="${cls}"
                      style="grid-column: ${bar.startCol + 1} / span ${bar.span}; --span-color: ${escapeHtml(bar.color)};"
                      data-action="open-edit-schedule-modal"
                      data-schedule-id="${escapeHtml(bar.scheduleId)}"
                      title="${escapeHtml(bar.title)}（${escapeHtml(bar.startDate)} ~ ${escapeHtml(bar.endDate)}${bar.archived ? ' · 已归档' : ''}）"
                    >${escapeHtml(bar.title)}</button>`;
                  })
                  .join('')}
              </div>
            `
          )
          .join('')}
      </div>
    `;
  };

  const monthWeeks = [];
  for (let i = 0; i < monthDays.length; i += 7) {
    monthWeeks.push(monthDays.slice(i, i + 7));
  }

  const monthGridHtml = `
    <div class="lab-cal-weekdays">
      ${weekdayHeaderLabels.map((w, i) => `<div class="lab-cal-weekday ${i >= 5 ? 'is-weekend' : ''}">${w}</div>`).join('')}
    </div>
    <div class="lab-cal-month-rows">
      ${monthWeeks
        .map((wkDays) => {
          const spanLayout = getWeekSpanLayout(wkDays);
          return `
            <div class="lab-cal-week-row" style="--span-tracks: ${spanLayout.maxTracks};">
              <div class="lab-cal-week-cells">
                ${wkDays
                  .map((day) => {
                    const dayEvs = filterEvents(rawEventsByDate[day.date]);
                    const isToday = day.date === today;
                    const isSel = day.date === selectedDate;
                    const hasStep = dayEvs.some((e) => e.kind === 'step');
                    const hasCage = dayEvs.some((e) => e.kind === 'cage_check');
                    const hasBreed = dayEvs.some((e) => e.kind === 'breeding_milestone');
                    return `
                      <button
                        type="button"
                        class="lab-cal-day ${day.inCurrentMonth ? '' : 'is-outside'} ${isToday ? 'is-today' : ''} ${isSel ? 'is-selected' : ''}"
                        data-action="select-today-date"
                        data-date="${escapeHtml(day.date)}"
                        aria-label="${escapeHtml(day.date)}（${dayEvs.length} 项）"
                      >
                        <span class="lab-cal-day-num lab-mono">${day.dayNum}</span>
                        <div class="lab-cal-pills">
                          ${dayEvs
                            .slice(0, 2)
                            .map((ev) => `<span class="lab-cal-pill ${eventKindClass(ev)}">${escapeHtml(ev.title)}</span>`)
                            .join('')}
                          ${dayEvs.length > 2 ? `<span class="lab-cal-more lab-mono">+${dayEvs.length - 2}</span>` : ''}
                        </div>
                        <div class="lab-cal-dots" aria-hidden="true">
                          ${hasStep ? `<span class="lab-cal-dot is-step"></span>` : ''}
                          ${hasCage ? `<span class="lab-cal-dot is-cage"></span>` : ''}
                          ${hasBreed ? `<span class="lab-cal-dot is-breeding"></span>` : ''}
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
              ${renderSpanLayer(spanLayout)}
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  const weekSpanLayout = getWeekSpanLayout(weekDays);
  const weekGridHtml = `
    <div class="lab-cal-week-block">
      ${renderSpanLayer(weekSpanLayout)}
      <div class="lab-cal-week-grid">
        ${weekDays
          .map((day) => {
            const dayEvs = filterEvents(rawEventsByDate[day.date]);
            const isToday = day.date === today;
            const isSel = day.date === selectedDate;
            return `
              <button
                type="button"
                class="lab-cal-week-card ${isToday ? 'is-today' : ''} ${isSel ? 'is-selected' : ''}"
                data-action="select-today-date"
                data-date="${escapeHtml(day.date)}"
              >
                <div class="lab-row-between" style="width: 100%;">
                  <span class="lab-cal-week-name">${isToday ? '今天' : escapeHtml(day.weekday)}</span>
                  <span class="lab-mono lab-text-xs lab-text-muted">${escapeHtml(day.shortLabel)}</span>
                </div>
                <div class="lab-cal-week-list">
                  ${
                    dayEvs.length > 0
                      ? dayEvs
                          .slice(0, 3)
                          .map((ev) => `<span class="lab-cal-pill ${eventKindClass(ev)}">${escapeHtml(ev.title)}</span>`)
                          .join('') +
                        (dayEvs.length > 3 ? `<span class="lab-cal-more lab-mono">+${dayEvs.length - 3}</span>` : '')
                      : `<span class="lab-text-xs lab-text-muted">空闲</span>`
                  }
                </div>
                <div class="lab-cal-week-count lab-mono lab-text-xs lab-text-muted">${dayEvs.length > 0 ? `${dayEvs.length} 项` : '无排期'}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>
  `;

  const selectedDateAllEvents = rawEventsByDate[selectedDate] || [];
  const selectedDateEvents = filterEvents(selectedDateAllEvents);
  const selectedDateRangeSchedules =
    calFilter === 'all' || calFilter === 'step'
      ? (state.schedules || []).filter(
          (s) => s && s.endDate && s.startDate <= selectedDate && selectedDate <= s.endDate
        )
      : [];

  const renderAgendaItem = (ev) => {
    if (ev.kind === 'step') {
      const entry = stepLookup.get(`${ev.scheduleId}::${ev.stepId}`);
      const schedule = entry?.schedule;
      const step = entry?.step;
      if (!schedule || !step) return '';
      const isDone = step.status === 'completed';
      const isLive = step.status === 'in_progress';
      return `
        <div class="lab-todo-row lab-cal-agenda-item is-step ${isDone ? 'is-done' : ''}">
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
              ${escapeHtml(step.scheduledTime)} · ${step.durationMinutes} min · ${escapeHtml(schedule.title)}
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
    }

    if (ev.kind === 'cage_check') {
      const badgeClass =
        ev.checkState === 'overdue'
          ? 'lab-badge--danger'
          : ev.checkState === 'today'
            ? 'lab-badge--amber'
            : 'lab-badge--neutral';
      return `
        <div class="lab-cal-agenda-item is-cage">
          <div class="lab-todo-body">
            <div class="lab-row-inline lab-wrap">
              <span class="lab-badge ${badgeClass}">笼位巡检</span>
              <span class="lab-mono lab-text-strong">${escapeHtml(ev.cageId)}</span>
              <span class="lab-text-xs lab-text-muted">${escapeHtml(ev.checkLabel)} · ${ev.aliveCount} 只</span>
            </div>
            <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">${escapeHtml(ev.subtitle)}${ev.cageLocation ? ` · ${escapeHtml(ev.cageLocation)}` : ''}</div>
          </div>
          <div class="lab-btn-row-tight lab-wrap">
            <button
              type="button"
              class="lab-btn lab-btn--primary lab-btn--sm"
              data-action="quick-check-cage"
              data-cohort-id="${escapeHtml(ev.cohortId)}"
              data-cage-id="${escapeHtml(ev.cageId)}"
            >已检查</button>
            <button
              type="button"
              class="lab-btn lab-btn--ghost lab-btn--sm"
              data-action="jump-cage"
              data-cohort-id="${escapeHtml(ev.cohortId)}"
              data-cage-id="${escapeHtml(ev.cageId)}"
            >查看笼位</button>
          </div>
        </div>
      `;
    }

    const badgeClass =
      ev.state === 'overdue'
        ? 'lab-badge--danger'
        : ev.state === 'today'
          ? 'lab-badge--amber'
          : 'lab-badge--neutral';
    if (ev.weaned) {
      return `
        <button
          type="button"
          class="lab-cal-agenda-item lab-row-clickable is-breeding"
          data-action="eln-jump-breeding"
          data-breeding-id="${escapeHtml(ev.breedingId)}"
        >
          <div class="lab-todo-body">
            <div class="lab-row-inline lab-wrap">
              <span class="lab-badge ${badgeClass}">繁育 ${escapeHtml(ev.time)}</span>
              <span class="lab-text-strong lab-text-sm">${escapeHtml(ev.title)}</span>
            </div>
            <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">${escapeHtml(ev.subtitle)} · 已离乳建档</div>
          </div>
          <span class="lab-text-xs lab-text-muted">查看繁育笼 ›</span>
        </button>
      `;
    }
    return `
      <div class="lab-cal-agenda-item is-breeding">
        <div class="lab-todo-body">
          <div class="lab-row-inline lab-wrap">
            <span class="lab-badge ${badgeClass}">繁育 ${escapeHtml(ev.time)}</span>
            <span class="lab-text-strong lab-text-sm">${escapeHtml(ev.title)}</span>
          </div>
          <div class="lab-text-xs lab-text-muted" style="margin-top: 4px;">${escapeHtml(ev.subtitle)}</div>
        </div>
        <div class="lab-btn-row-tight lab-wrap">
          <button
            type="button"
            class="lab-btn lab-btn--secondary lab-btn--sm"
            data-action="open-wean-litter-modal"
            data-breeding-id="${escapeHtml(ev.breedingId)}"
            data-litter-id="${escapeHtml(ev.litterId)}"
          >去离乳</button>
          <button
            type="button"
            class="lab-btn lab-btn--ghost lab-btn--sm"
            data-action="eln-jump-breeding"
            data-breeding-id="${escapeHtml(ev.breedingId)}"
          >查看繁育笼</button>
        </div>
      </div>
    `;
  };

  const renderScheduleCard = (sched, isArchived) => {
    const steps = sched.steps || [];
    const colorHex = sched.color || '#1E5A94';
    const rangeText = sched.endDate ? `${sched.startDate} ~ ${sched.endDate}` : `起始 ${sched.startDate}`;
    return `
      <article class="lab-schedule-card ${isArchived ? 'is-archived' : ''}">
        <div class="lab-row-between lab-wrap">
          <div class="lab-row-inline lab-wrap" style="gap: 8px;">
            <span class="lab-cal-dot" style="background: ${escapeHtml(isArchived ? '#8C929C' : colorHex)}; width: 10px; height: 10px;"></span>
            <div>
              <div class="lab-row-inline lab-wrap" style="gap: 8px;">
                <span class="lab-text-strong">${escapeHtml(sched.title)}</span>
                ${isArchived ? `<span class="lab-badge lab-badge--neutral">已归档</span>` : ''}
              </div>
              <div class="lab-text-xs lab-text-muted lab-mono">${escapeHtml(rangeText)} · 共 ${steps.length} 个步骤</div>
            </div>
          </div>
          <div class="lab-btn-row-tight lab-wrap">
            <button
              type="button"
              class="lab-btn lab-btn--ghost lab-btn--sm"
              data-action="open-edit-schedule-modal"
              data-schedule-id="${escapeHtml(sched.scheduleId)}"
            >
              编辑排期
            </button>
            <button
              type="button"
              class="lab-btn lab-btn--secondary lab-btn--sm"
              data-action="toggle-schedule-archived"
              data-schedule-id="${escapeHtml(sched.scheduleId)}"
              data-archived="${isArchived ? 'false' : 'true'}"
            >
              ${isArchived ? '恢复' : '归档'}
            </button>
            <button
              type="button"
              class="lab-btn lab-btn--secondary lab-btn--sm"
              data-action="open-new-schedule-modal"
              data-schedule-id="${escapeHtml(sched.scheduleId)}"
            >
              ${iconHtml('plus', 'w-3 h-3')} 添加步骤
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
        ${
          steps.length > 0
            ? `<div class="lab-stack-xs" style="margin-top: 8px;">
                ${steps
                  .map(
                    (st) => `
                      <div class="lab-row-between lab-wrap" style="padding: 8px; background: var(--lab-surface); border-radius: 8px; border: 1px solid var(--lab-border);">
                        <div class="lab-row-inline lab-wrap">
                          <span class="lab-mono lab-text-xs lab-text-muted">${escapeHtml(st.scheduledDate)} ${escapeHtml(st.scheduledTime)}</span>
                          <span class="lab-text-sm lab-text-strong">${escapeHtml(st.title)}</span>
                          <span class="lab-badge lab-badge--neutral">${st.durationMinutes} min</span>
                          <span class="lab-badge ${st.status === 'in_progress' ? 'lab-badge--amber' : 'lab-badge--neutral'}">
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
              </div>`
            : `<div class="lab-text-xs lab-text-muted" style="margin-top: 8px;">纯跨日区间排期（暂无细分步骤）</div>`
        }
      </article>
    `;
  };

  const activeSchedulesManageHtml =
    activeSchedules.length > 0
      ? activeSchedules.map((sched) => renderScheduleCard(sched, false)).join('')
      : `<div class="lab-empty-inline">暂无进行中的排期</div>`;

  const archivedSchedulesManageHtml =
    archivedSchedules.length > 0
      ? `<div class="lab-archived-schedules">
          <button
            type="button"
            class="lab-collapsible-trigger"
            data-action="toggle-today-archived-schedules"
            aria-expanded="${state.todayArchivedSchedulesExpanded ? 'true' : 'false'}"
            style="margin-bottom: ${state.todayArchivedSchedulesExpanded ? '8px' : '0'};"
          >
            <span class="lab-row-inline" style="gap: 8px;">
              <span class="lab-collapsible-chevron">${iconHtml(state.todayArchivedSchedulesExpanded ? 'chevronDown' : 'chevronRight', 'w-4 h-4')}</span>
              <span class="lab-label-sm">已归档排期 (${archivedSchedules.length})</span>
            </span>
            <span class="lab-text-xs lab-text-muted">${state.todayArchivedSchedulesExpanded ? '收起' : '展开'}</span>
          </button>
          ${
            state.todayArchivedSchedulesExpanded
              ? `<div class="lab-stack-sm">${archivedSchedules.map((sched) => renderScheduleCard(sched, true)).join('')}</div>`
              : ''
          }
        </div>`
      : '';

  return `
    <div class="lab-stack-lg">
      ${activeCardHtml}

      ${
        groupedByBox.size > 0
          ? `<div class="lab-grid-2">
              <section class="lab-card">
                <div class="lab-card-subhead">
                  <div>
                    <h3 class="lab-title-md">今日需处理动物笼位</h3>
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
                    <h3 class="lab-title-md">${selectedDate === today ? '今日' : escapeHtml(selectedDate)} 取样清单</h3>
                  </div>
                  <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="switch-tab" data-tab="biobank">
                    查看冻存盒 ${iconHtml('arrowRight', 'w-3 h-3')}
                  </button>
                </div>
                <div class="lab-stack-sm">${samplePullHtml}</div>
              </section>
            </div>`
          : `<div class="lab-stack-sm">
              <section class="lab-card">
                <div class="lab-card-subhead">
                  <div>
                    <h3 class="lab-title-md">今日需处理动物笼位</h3>
                  </div>
                  <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="switch-tab" data-tab="animals">
                    全部笼位 ${iconHtml('arrowRight', 'w-3 h-3')}
                  </button>
                </div>
                <div class="lab-stack-sm">${cageChecklistHtml}</div>
              </section>

              <section class="lab-card lab-card--slim">
                <div class="lab-row-between lab-wrap">
                  <div class="lab-row-inline lab-wrap">
                    <h3 class="lab-title-sm">${selectedDate === today ? '今日' : escapeHtml(selectedDate)} 取样清单</h3>
                    <span class="lab-text-xs lab-text-muted">该日期暂无待取样本</span>
                  </div>
                  <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="switch-tab" data-tab="biobank">
                    查看冻存盒 ${iconHtml('arrowRight', 'w-3 h-3')}
                  </button>
                </div>
              </section>
            </div>`
      }

      <section class="lab-card">
        <div class="lab-cal-toolbar">
          <div class="lab-row-inline lab-wrap">
            <h3 class="lab-title-md lab-mono" style="min-width: 112px;">${escapeHtml(calTitle)}</h3>
            <div class="lab-btn-row-tight">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="today-cal-nav" data-dir="prev" aria-label="上一周期">‹</button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="today-cal-nav" data-dir="today">今天</button>
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="today-cal-nav" data-dir="next" aria-label="下一周期">›</button>
            </div>
          </div>

          <div class="lab-row-inline lab-wrap">
            <div class="lab-pill-group lab-pill-group--segmented" role="tablist" aria-label="日历视图切换">
              <button type="button" class="lab-pill ${calMode === 'month' ? 'is-active' : ''}" data-action="today-cal-mode" data-mode="month">月视图</button>
              <button type="button" class="lab-pill ${calMode === 'week' ? 'is-active' : ''}" data-action="today-cal-mode" data-mode="week">周视图</button>
            </div>
            <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="open-new-schedule-modal" data-date="${escapeHtml(selectedDate)}">
              ${iconHtml('plus', 'w-3 h-3')} 新建日程
            </button>
          </div>
        </div>

        <div class="lab-cal-filters">
          <button type="button" class="lab-pill ${calFilter === 'all' ? 'is-active' : ''}" data-action="today-cal-filter" data-filter="all">全部</button>
          <button type="button" class="lab-pill ${calFilter === 'step' ? 'is-active' : ''}" data-action="today-cal-filter" data-filter="step"><span class="lab-cal-dot is-step"></span> 实验步骤</button>
          <button type="button" class="lab-pill ${calFilter === 'cage_check' ? 'is-active' : ''}" data-action="today-cal-filter" data-filter="cage_check"><span class="lab-cal-dot is-cage"></span> 笼位巡检</button>
          <button type="button" class="lab-pill ${calFilter === 'breeding_milestone' ? 'is-active' : ''}" data-action="today-cal-filter" data-filter="breeding_milestone"><span class="lab-cal-dot is-breeding"></span> 繁育 P14/P21</button>
        </div>

        <div class="lab-cal-layout">
          <div class="lab-cal-main">
            ${calMode === 'week' ? weekGridHtml : monthGridHtml}
          </div>

          <aside class="lab-cal-agenda">
            <div class="lab-row-between lab-wrap" style="margin-bottom: 8px;">
              <div>
                <div class="lab-label-sm lab-mono">${selectedDate === today ? `今天 · ${escapeHtml(selectedDate)}` : escapeHtml(selectedDate)}</div>
                <div class="lab-text-xs lab-text-muted">当日汇总 ${selectedDateEvents.length} 项${calFilter !== 'all' && selectedDateAllEvents.length > selectedDateEvents.length ? `（已筛选，共 ${selectedDateAllEvents.length} 项）` : ''}</div>
              </div>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="open-new-schedule-modal"
                data-date="${escapeHtml(selectedDate)}"
              >
                ${iconHtml('plus', 'w-3 h-3')} 当日新建步骤
              </button>
            </div>
            <div class="lab-stack-xs">
              ${
                selectedDateRangeSchedules.length > 0
                  ? selectedDateRangeSchedules
                      .map((sched) => {
                        const isArch = computeScheduleDisplayArchived(sched, today);
                        const colorHex = isArch ? '#8C929C' : (sched.color || '#1E5A94');
                        return `
                          <button
                            type="button"
                            class="lab-cal-agenda-item lab-row-clickable is-span ${isArch ? 'is-archived' : ''}"
                            data-action="open-edit-schedule-modal"
                            data-schedule-id="${escapeHtml(sched.scheduleId)}"
                          >
                            <div class="lab-todo-body">
                              <div class="lab-row-inline lab-wrap" style="gap: 8px;">
                                <span class="lab-cal-dot" style="background: ${escapeHtml(colorHex)}; width: 8px; height: 8px;"></span>
                                <span class="lab-text-strong lab-text-sm">${escapeHtml(sched.title)}</span>
                                ${isArch ? `<span class="lab-badge lab-badge--neutral">已归档</span>` : ''}
                              </div>
                              <div class="lab-text-xs lab-text-muted lab-mono" style="margin-top: 4px;">${escapeHtml(sched.startDate)} ~ ${escapeHtml(sched.endDate)}</div>
                            </div>
                            <span class="lab-text-xs lab-text-muted">编辑排期 ›</span>
                          </button>
                        `;
                      })
                      .join('')
                  : ''
              }
              ${
                selectedDateEvents.length > 0
                  ? selectedDateEvents.map(renderAgendaItem).join('')
                  : selectedDateRangeSchedules.length === 0
                    ? `<div class="lab-empty-inline">${escapeHtml(selectedDate)} 暂无${calFilter === 'all' ? '日程、巡检或繁育节点' : '该分类事项'}</div>`
                    : ''
              }
            </div>
          </aside>
        </div>
      </section>

      <section class="lab-card lab-collapsible-card ${state.todaySchedulesExpanded ? 'is-expanded' : ''}">
        <button
          type="button"
          class="lab-collapsible-trigger"
          data-action="toggle-today-schedules"
          aria-expanded="${state.todaySchedulesExpanded ? 'true' : 'false'}"
          style="margin-bottom: ${state.todaySchedulesExpanded ? '16px' : '0'};"
        >
          <span class="lab-row-inline" style="gap: 8px;">
            <span class="lab-collapsible-chevron">${iconHtml(state.todaySchedulesExpanded ? 'chevronDown' : 'chevronRight', 'w-4 h-4')}</span>
            <span class="lab-title-md">全部排期与步骤管理 (${activeSchedules.length} 进行中${archivedSchedules.length > 0 ? ` · ${archivedSchedules.length} 已归档` : ''})</span>
          </span>
          <span class="lab-text-xs lab-text-muted">${state.todaySchedulesExpanded ? '收起' : '展开'}</span>
        </button>
        ${
          state.todaySchedulesExpanded
            ? `<div class="lab-stack-md">${activeSchedulesManageHtml}${archivedSchedulesManageHtml}</div>`
            : ''
        }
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

function renderColorSwatchPicker(selectedHex = '#1E5A94') {
  const norm = String(selectedHex || '#1E5A94').toUpperCase();
  return `
    <div class="lab-field">
      <span class="lab-label-sm">排期色调</span>
      <div class="lab-color-swatch-row" role="radiogroup" aria-label="排期色调">
        ${SCHEDULE_COLORS.map((c, idx) => {
          const checked = c.hex.toUpperCase() === norm || (!SCHEDULE_COLORS.some((x) => x.hex.toUpperCase() === norm) && idx === 0);
          return `
            <label class="lab-color-swatch-opt" title="${escapeHtml(c.label)}">
              <input type="radio" name="color" value="${escapeHtml(c.hex)}" ${checked ? 'checked' : ''} />
              <span class="lab-color-swatch-dot" style="background: ${escapeHtml(c.hex)};"></span>
              <span class="lab-text-sm">${escapeHtml(c.label)}</span>
            </label>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export function renderTodayModal(state) {
  const modal = state.modal;
  if (!modal) return '';

  if (modal.type === 'new-schedule') {
    const today = toLocalDateString(new Date());
    const defaultDate = modal.defaultDate || state.todaySelectedDate || today;
    const defaultEndDate = modal.defaultEndDate || '';
    const preScheduleId = modal.scheduleId || '';
    const hasSchedules = state.schedules.length > 0;
    return renderModalShell({
      title: preScheduleId ? '向现有排期添加实验步骤' : '新建实验排期 / 步骤',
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
            <span class="lab-label-sm">排期标题（新建时生效，留空则使用步骤名）</span>
            <input type="text" name="scheduleTitle" class="lab-input" placeholder="如：CRISPR sgRNA 细胞转染" />
          </label>

          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">排期开始日期</span>
              <input type="date" name="startDate" class="lab-input" value="${escapeHtml(defaultDate)}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">排期结束日期（可选，整天跨日）</span>
              <input type="date" name="endDate" class="lab-input" value="${escapeHtml(defaultEndDate)}" />
            </label>
          </div>

          ${renderColorSwatchPicker(modal.color || '#1E5A94')}

          <label class="lab-field">
            <span class="lab-label-sm">步骤名称（新建纯跨日排期时可留空）</span>
            <input type="text" name="stepTitle" class="lab-input" placeholder="如：配置 Lipofectamine 转染复合物并孵育" />
          </label>

          <div class="lab-grid-3">
            <label class="lab-field">
              <span class="lab-label-sm">步骤计划日期</span>
              <input type="date" name="scheduledDate" class="lab-input" value="${escapeHtml(defaultDate)}" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计划时间</span>
              <input type="time" name="scheduledTime" class="lab-input lab-mono" value="09:00" />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">计时时长 (分钟)</span>
              <input type="number" name="durationMinutes" class="lab-input lab-mono" min="1" max="1440" value="30" />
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

  if (modal.type === 'edit-schedule') {
    const sched = state.schedules.find((s) => s.scheduleId === modal.scheduleId);
    if (!sched) return '';
    const today = toLocalDateString(new Date());
    const isArch = computeScheduleDisplayArchived(sched, today);
    return renderModalShell({
      title: `编辑排期 · ${sched.title}`,
      bodyHtml: `
        <form id="edit-schedule-form" data-form="edit-schedule" data-schedule-id="${escapeHtml(sched.scheduleId)}" class="lab-stack-md">
          <label class="lab-field">
            <span class="lab-label-sm">排期标题 *</span>
            <input type="text" name="title" class="lab-input" value="${escapeHtml(sched.title)}" required />
          </label>
          <div class="lab-grid-2">
            <label class="lab-field">
              <span class="lab-label-sm">开始日期 *</span>
              <input type="date" name="startDate" class="lab-input" value="${escapeHtml(sched.startDate)}" required />
            </label>
            <label class="lab-field">
              <span class="lab-label-sm">结束日期（可选，留空为单日）</span>
              <input type="date" name="endDate" class="lab-input" value="${escapeHtml(sched.endDate || '')}" />
            </label>
          </div>
          ${renderColorSwatchPicker(sched.color || '#1E5A94')}
          <div class="lab-row-between lab-wrap" style="padding-top: 8px; border-top: 1px solid var(--lab-border);">
            <div class="lab-btn-row-tight lab-wrap">
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="open-new-schedule-modal"
                data-schedule-id="${escapeHtml(sched.scheduleId)}"
                data-date="${escapeHtml(sched.startDate)}"
              >
                ${iconHtml('plus', 'w-3 h-3')} 添加步骤
              </button>
              <button
                type="button"
                class="lab-btn lab-btn--secondary lab-btn--sm"
                data-action="toggle-schedule-archived"
                data-schedule-id="${escapeHtml(sched.scheduleId)}"
                data-archived="${isArch ? 'false' : 'true'}"
              >
                ${isArch ? '恢复进行中' : '归档此排期'}
              </button>
            </div>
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
        </form>
      `,
      footerHtml: `
        <button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">取消</button>
        <button type="submit" form="edit-schedule-form" class="lab-btn lab-btn--primary">保存修改</button>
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

