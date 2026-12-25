import { addDaysToDateString, toLocalDateString } from '../../../shared/src/index.js';
import { getCapacitorPlugins } from './runtime.js';

export function buildTodayWidgetSnapshot({ schedules = [], cohorts = [], breedings = [], now = new Date() } = {}) {
  const today = toLocalDateString(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');

  let activeTimer = null;
  for (const sched of schedules || []) {
    for (const step of sched.steps || []) {
      if (step.status === 'in_progress') {
        const durationMin = Math.max(1, Number(step.durationMinutes || 30));
        const startedMs = step.startedAt ? new Date(step.startedAt).getTime() : 0;
        const endsAtMs = startedMs ? startedMs + durationMin * 60 * 1000 : 0;
        activeTimer = {
          title: step.title || '',
          scheduleTitle: sched.title || '',
          durationMinutes: durationMin,
          endsAtMs
        };
        break;
      }
    }
    if (activeTimer) break;
  }

  const cages = [];
  for (const cohort of cohorts || []) {
    for (const cage of cohort.cages || []) {
      if (!cage.nextCheckAt) continue;
      const lastCheckedDate = String(cage.lastCheckedAt || '').slice(0, 10);
      const nextDate = String(cage.nextCheckAt || '').slice(0, 10);
      if (lastCheckedDate === today && nextDate > today) continue;
      cages.push({
        cageId: cage.cageId || '',
        cohortName: cohort.name || '',
        nextCheckAt: cage.nextCheckAt,
        lastCheckedAt: lastCheckedDate,
        checkPurpose: cage.checkPurpose || ''
      });
    }
  }
  const linkedScheduleIds = new Set((schedules || []).map((s) => s.scheduleId));
  for (const b of breedings || []) {
    if (b.status === 'retired') continue;
    for (const l of b.litters || []) {
      if (l.weaned) continue;
      if (l.scheduleId && linkedScheduleIds.has(l.scheduleId)) continue;
      if (l.tailSnipDate) {
        cages.push({
          cageId: b.cageLabel || b.name || '繁育笼',
          cohortName: b.name || '',
          nextCheckAt: l.tailSnipDate,
          checkPurpose: `P${b.tailSnipDays || 14} 剪尾基因型鉴定`
        });
      }
      if (l.weanDate) {
        cages.push({
          cageId: b.cageLabel || b.name || '繁育笼',
          cohortName: b.name || '',
          nextCheckAt: l.weanDate,
          checkPurpose: `P${b.weanDays || 21} 离乳分笼`
        });
      }
    }
  }
  cages.sort((a, b) => a.nextCheckAt.localeCompare(b.nextCheckAt));

  const days = {};
  const dayKeys = [];
  for (let d = -1; d <= 6; d += 1) {
    dayKeys.push(addDaysToDateString(today, d));
  }
  const daySet = new Set(dayKeys);
  for (const sched of schedules || []) {
    for (const step of sched.steps || []) {
      if (!step.scheduledDate || !daySet.has(step.scheduledDate)) continue;
      if (step.status === 'done' || step.status === 'completed') continue;
      if (!days[step.scheduledDate]) days[step.scheduledDate] = [];
      days[step.scheduledDate].push({
        title: step.title || '',
        scheduleTitle: sched.title || '',
        durationMinutes: Math.max(1, Number(step.durationMinutes || 30)),
        status: step.status || 'pending'
      });
    }
  }

  return {
    generatedDate: today,
    updatedTime: `${hh}:${mm}`,
    activeTimer,
    cages,
    days
  };
}

export async function syncAndroidTodayWidget({
  schedules = [],
  cohorts = [],
  breedings = [],
  runtime = null,
  plugins = getCapacitorPlugins(),
  now = new Date()
} = {}) {
  if (runtime?.platform !== 'capacitor' || typeof plugins?.LabAndroid?.updateTodayWidget !== 'function') {
    return false;
  }
  const snapshot = buildTodayWidgetSnapshot({ schedules, cohorts, breedings, now });
  await plugins.LabAndroid.updateTodayWidget({
    payloadJson: JSON.stringify(snapshot)
  });
  return true;
}
