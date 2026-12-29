import {
  addDaysToDateString,
  getCageCheckStatus,
  toLocalDateString
} from './calculations.js';
import { computeLitterMilestones } from './breeding-weight.js';

const WEEKDAY_NAMES_ZH = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function parseLocalYmd(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || '').trim());
  if (!m) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  return new Date(y, mo - 1, d);
}

/**
 * Shift a YYYY-MM-DD local date by deltaMonths, clamping day-of-month safely (e.g. Jan 31 + 1m -> Feb 28/29).
 */
export function shiftMonthDate(dateStr, deltaMonths = 0) {
  const base = parseLocalYmd(dateStr);
  const targetDay = base.getDate();
  const targetFirst = new Date(base.getFullYear(), base.getMonth() + Number(deltaMonths || 0), 1);
  const lastDayOfTarget = new Date(targetFirst.getFullYear(), targetFirst.getMonth() + 1, 0).getDate();
  const clamped = new Date(
    targetFirst.getFullYear(),
    targetFirst.getMonth(),
    Math.min(targetDay, lastDayOfTarget)
  );
  return toLocalDateString(clamped);
}

/**
 * Return the Monday (ISO week start) YYYY-MM-DD for the given local date.
 */
export function getWeekStartDate(dateStr) {
  const dt = parseLocalYmd(dateStr);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDaysToDateString(toLocalDateString(dt), offset);
}

/**
 * Build a Monday-to-Sunday aligned month calendar grid (35 or 42 cells).
 */
export function buildMonthCalendarDays(anchorDateStr) {
  const anchor = parseLocalYmd(anchorDateStr);
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstStr = toLocalDateString(new Date(year, month, 1));
  const lastDay = new Date(year, month + 1, 0).getDate();
  const gridStart = getWeekStartDate(firstStr);
  const firstDow = new Date(year, month, 1).getDay();
  const leading = firstDow === 0 ? 6 : firstDow - 1;
  const totalCells = leading + lastDay > 35 ? 42 : 35;

  const days = [];
  for (let i = 0; i < totalCells; i += 1) {
    const date = addDaysToDateString(gridStart, i);
    const dt = parseLocalYmd(date);
    const col = i % 7;
    days.push({
      date,
      dayNum: dt.getDate(),
      month: dt.getMonth() + 1,
      year: dt.getFullYear(),
      inCurrentMonth: dt.getMonth() === month && dt.getFullYear() === year,
      isWeekend: col >= 5,
      weekday: WEEKDAY_NAMES_ZH[col]
    });
  }
  return days;
}

/**
 * Build a Monday-to-Sunday 7-day week array around anchorDateStr.
 */
export function buildWeekCalendarDays(anchorDateStr) {
  const weekStart = getWeekStartDate(anchorDateStr);
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const date = addDaysToDateString(weekStart, i);
    const dt = parseLocalYmd(date);
    days.push({
      date,
      dayNum: dt.getDate(),
      month: dt.getMonth() + 1,
      year: dt.getFullYear(),
      shortLabel: `${dt.getMonth() + 1}/${dt.getDate()}`,
      isWeekend: i >= 5,
      weekday: WEEKDAY_NAMES_ZH[i]
    });
  }
  return days;
}

/**
 * Determine whether a schedule has passed its archive threshold.
 */
export function isScheduleExpired(sched, today = toLocalDateString(new Date())) {
  if (!sched || typeof sched !== 'object') return false;
  if (sched.archived) return true;
  if (sched.autoArchiveDisabled) return false;
  const todayStr = String(today || '').slice(0, 10);
  const endDate = sched.endDate ? String(sched.endDate).slice(0, 10) : '';
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return todayStr > endDate;
  }
  const steps = Array.isArray(sched.steps) ? sched.steps : [];
  if (steps.length === 0) return false;
  const allDone = steps.every((s) => s && (s.status === 'completed' || s.status === 'skipped'));
  if (!allDone) return false;
  let maxDate = '';
  for (const s of steps) {
    const d = String(s?.scheduledDate || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > maxDate) maxDate = d;
  }
  return Boolean(maxDate && maxDate < todayStr);
}

/**
 * Determine whether a schedule should display in the archived state.
 */
export function computeScheduleDisplayArchived(sched, today = toLocalDateString(new Date())) {
  return Boolean(sched?.archived || isScheduleExpired(sched, today));
}

/**
 * Lay out multi-day schedule span bars overlapping a 7-day Monday-to-Sunday week row.
 */
export function layoutWeekSpanBars(weekDays = [], schedules = [], today = toLocalDateString(new Date())) {
  if (!Array.isArray(weekDays) || weekDays.length === 0) {
    return { tracks: [], maxTracks: 0 };
  }
  const weekStart = String(weekDays[0]?.date || '').slice(0, 10);
  const weekEnd = String(weekDays[weekDays.length - 1]?.date || '').slice(0, 10);
  if (!weekStart || !weekEnd) return { tracks: [], maxTracks: 0 };

  const colByDate = new Map();
  weekDays.forEach((d, idx) => {
    colByDate.set(String(d.date || '').slice(0, 10), idx);
  });

  const bars = [];
  for (const sched of schedules || []) {
    if (!sched) continue;
    const startDate = String(sched.startDate || '').slice(0, 10);
    const endDate = sched.endDate ? String(sched.endDate).slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) continue;
    if (endDate < startDate) continue;
    if (endDate < weekStart || startDate > weekEnd) continue;

    const clampedStart = startDate < weekStart ? weekStart : startDate;
    const clampedEnd = endDate > weekEnd ? weekEnd : endDate;
    const startCol = colByDate.get(clampedStart);
    const endCol = colByDate.get(clampedEnd);
    if (startCol === undefined || endCol === undefined || endCol < startCol) continue;

    bars.push({
      scheduleId: sched.scheduleId,
      title: sched.title || '未命名排期',
      startDate,
      endDate,
      startCol,
      endCol,
      span: endCol - startCol + 1,
      continuesBefore: startDate < weekStart,
      continuesAfter: endDate > weekEnd,
      color: /^#[0-9A-Fa-f]{3,8}$/.test(String(sched.color || '').trim()) ? sched.color : '#1E5A94',
      archived: computeScheduleDisplayArchived(sched, today)
    });
  }

  bars.sort((a, b) => {
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    if (a.span !== b.span) return b.span - a.span;
    return String(a.title).localeCompare(String(b.title), 'zh-CN');
  });

  const tracks = [];
  for (const bar of bars) {
    let placed = false;
    for (const track of tracks) {
      const last = track[track.length - 1];
      if (last.endCol < bar.startCol) {
        track.push(bar);
        placed = true;
        break;
      }
    }
    if (!placed) {
      tracks.push([bar]);
    }
  }

  return { tracks, maxTracks: tracks.length };
}

/**
 * Aggregate schedule steps, animal cage checks, and breeding P14/P21 milestones keyed by YYYY-MM-DD.
 */
export function collectCalendarEvents({
  schedules = [],
  cohorts = [],
  breedings = [],
  today = toLocalDateString(new Date())
} = {}) {
  const byDate = {};
  const push = (date, ev) => {
    const d = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push(ev);
  };

  for (const sched of schedules || []) {
    const scheduleArchived = computeScheduleDisplayArchived(sched, today);
    const scheduleColor = sched.color || '#1E5A94';
    for (const step of sched.steps || []) {
      push(step.scheduledDate, {
        kind: 'step',
        date: String(step.scheduledDate || '').slice(0, 10),
        time: step.scheduledTime || '09:00',
        title: step.title || '未命名步骤',
        subtitle: sched.title || '',
        scheduleId: sched.scheduleId,
        stepId: step.stepId,
        durationMinutes: step.durationMinutes || 30,
        status: step.status || 'pending',
        scheduleArchived,
        scheduleColor
      });
    }
  }

  for (const cohort of cohorts || []) {
    for (const cage of cohort.cages || []) {
      const checkDate = String(cage.nextCheckAt || '').slice(0, 10);
      if (!checkDate) continue;
      const checkInfo = getCageCheckStatus(cage, today);
      const aliveCount = (cohort.animals || []).filter(
        (a) => a.cageId === cage.cageId && a.status === 'alive'
      ).length;
      push(checkDate, {
        kind: 'cage_check',
        date: checkDate,
        time: '全天',
        title: `巡检 ${cage.cageId}`,
        subtitle: cage.checkPurpose || '常规巡检',
        cohortId: cohort.cohortId,
        cohortName: cohort.name || '',
        cageId: cage.cageId,
        cageLocation: cage.location || '',
        checkState: checkInfo.state,
        checkLabel: checkInfo.label,
        aliveCount
      });
    }
  }

  for (const breeding of breedings || []) {
    for (const litter of breeding.litters || []) {
      const m = computeLitterMilestones(litter, breeding, today);
      if (m.tailSnipDate) {
        push(m.tailSnipDate, {
          kind: 'breeding_milestone',
          milestoneType: 'tail_snip',
          date: m.tailSnipDate,
          time: `P${m.tailSnipDays}`,
          title: `${breeding.name} · P${m.tailSnipDays} 剪尾`,
          subtitle: `DOB ${litter.dob} · 存活 ${litter.aliveCount ?? 0} 只`,
          breedingId: breeding.breedingId,
          litterId: litter.litterId,
          state: m.tailState,
          weaned: Boolean(litter.weaned),
          dob: litter.dob || '',
          aliveCount: litter.aliveCount ?? 0
        });
      }
      if (m.weanDate) {
        push(m.weanDate, {
          kind: 'breeding_milestone',
          milestoneType: 'wean',
          date: m.weanDate,
          time: `P${m.weanDays}`,
          title: `${breeding.name} · P${m.weanDays} 离乳`,
          subtitle: `DOB ${litter.dob} · 存活 ${litter.aliveCount ?? 0} 只`,
          breedingId: breeding.breedingId,
          litterId: litter.litterId,
          state: m.weanState,
          weaned: Boolean(litter.weaned),
          dob: litter.dob || '',
          aliveCount: litter.aliveCount ?? 0
        });
      }
    }
  }

  const kindOrder = { step: 0, cage_check: 1, breeding_milestone: 2 };
  for (const date of Object.keys(byDate)) {
    byDate[date].sort((a, b) => {
      const ko = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
      if (ko !== 0) return ko;
      return String(a.time || '').localeCompare(String(b.time || ''));
    });
  }

  return byDate;
}
