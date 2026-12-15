import { addDaysToDateString, toLocalDateString } from '../../../shared/src/index.js';
import { detectRuntime, getCapacitorPlugins, getTauriInvoke } from './runtime.js';

export const NOTIFICATION_PREFS_META_KEY = 'notification_prefs_v1';

export const DEFAULT_NOTIFICATION_PREFS = {
  enabled: true,
  timerAlerts: true,
  cageAlerts: true,
  cageReminderTime: '09:00'
};

export function validateReminderTime(raw) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(raw || '').trim());
  if (!m) return '09:00';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function stableHashInt(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function computeStepTimerNotification(schedule, step, nowMs = Date.now()) {
  if (!schedule || !step || step.status !== 'in_progress' || !step.startedAt) {
    return null;
  }
  const durationMinutes = Number(step.durationMinutes || 30);
  const startedMs = Date.parse(step.startedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return null;
  }
  const fireMs = startedMs + durationMinutes * 60000;
  if (fireMs <= nowMs) {
    return null;
  }
  const id = 10000 + (stableHashInt(`${schedule.scheduleId}:${step.stepId}`) % 9000);
  return {
    id,
    channelId: 'lab-timers',
    scheduleId: schedule.scheduleId,
    stepId: step.stepId,
    title: '实验步骤倒计时结束',
    body: `${step.title}（${durationMinutes} 分钟）已到时间，请及时处理`,
    fireAt: new Date(fireMs)
  };
}

export function buildCageReminderSchedule(
  cohorts = [],
  { reminderTime = '09:00', horizonDays = 14, now = new Date() } = {}
) {
  const cleanTime = validateReminderTime(reminderTime);
  const [hh, mm] = cleanTime.split(':').map((n) => Number.parseInt(n, 10));
  const todayIso = toLocalDateString(now);
  const maxDateIso = addDaysToDateString(todayIso, horizonDays);

  const dueNowCages = [];
  const byDate = new Map();

  for (const cohort of cohorts) {
    for (const cage of cohort.cages || []) {
      const targetIso = String(cage.nextCheckAt || '').slice(0, 10);
      if (!targetIso) continue;

      const entry = {
        cohortId: cohort.cohortId,
        cohortName: cohort.name,
        cageId: cage.cageId,
        label: cage.label || cage.cageId,
        checkPurpose: cage.checkPurpose || '常规巡检',
        nextCheckAt: targetIso
      };

      if (targetIso <= todayIso) {
        dueNowCages.push(entry);
      }

      if (targetIso >= todayIso && targetIso <= maxDateIso) {
        if (!byDate.has(targetIso)) byDate.set(targetIso, []);
        byDate.get(targetIso).push(entry);
      }
    }
  }

  const sortedDates = Array.from(byDate.keys()).sort();
  const scheduled = [];
  sortedDates.forEach((dateIso, idx) => {
    const [y, m, d] = dateIso.split('-').map((n) => Number.parseInt(n, 10));
    const fireAt = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (fireAt.getTime() <= now.getTime()) return;
    const cages = byDate.get(dateIso);
    const previewNames = cages
      .slice(0, 3)
      .map((c) => `${c.cageId}（${c.checkPurpose}）`)
      .join('、');
    const suffix = cages.length > 3 ? ` 等 ${cages.length} 笼` : '';
    scheduled.push({
      id: 20001 + idx,
      channelId: 'lab-cages',
      dateIso,
      fireAt,
      cageCount: cages.length,
      title: `动物笼位巡检提醒（今日 ${cages.length} 笼）`,
      body: `待检查笼位：${previewNames}${suffix}`
    });
  });

  return {
    reminderTime: cleanTime,
    dueNowCount: dueNowCages.length,
    dueNowCages,
    scheduled
  };
}

export class NotificationManager {
  constructor({
    storageAdapter,
    runtime = detectRuntime(),
    invoke = getTauriInvoke(),
    plugins = getCapacitorPlugins()
  } = {}) {
    this.storage = storageAdapter;
    this.runtime = runtime;
    this.invoke = invoke;
    this.plugins = plugins;
    this.prefs = { ...DEFAULT_NOTIFICATION_PREFS };
    this.jsTimers = new Map();
    this.permission = 'prompt';
  }

  async loadPrefs() {
    try {
      const saved = await this.storage?.get?.('meta', NOTIFICATION_PREFS_META_KEY);
      if (saved?.value) {
        this.prefs = {
          ...DEFAULT_NOTIFICATION_PREFS,
          ...saved.value,
          cageReminderTime: validateReminderTime(saved.value.cageReminderTime)
        };
      }
    } catch (_err) {
      // Keep default prefs
    }
    return { ...this.prefs };
  }

  async savePrefs(patch = {}) {
    this.prefs = {
      ...this.prefs,
      ...patch,
      cageReminderTime: validateReminderTime(
        patch.cageReminderTime !== undefined ? patch.cageReminderTime : this.prefs.cageReminderTime
      )
    };
    await this.storage?.put?.('meta', {
      key: NOTIFICATION_PREFS_META_KEY,
      value: this.prefs
    });
    return { ...this.prefs };
  }

  async getPermissionStatus() {
    try {
      if (this.runtime.platform === 'capacitor' && this.plugins?.LocalNotifications?.checkPermissions) {
        const res = await this.plugins.LocalNotifications.checkPermissions();
        this.permission = res?.display || 'prompt';
        return this.permission;
      }
      if (this.runtime.platform === 'tauri') {
        this.permission = 'granted';
        return this.permission;
      }
      if (typeof window !== 'undefined' && 'Notification' in window) {
        this.permission = window.Notification?.permission || 'default';
        return this.permission;
      }
    } catch (_err) {
      this.permission = 'unsupported';
      return this.permission;
    }
    this.permission = 'unsupported';
    return this.permission;
  }

  async requestPermission() {
    try {
      if (this.runtime.platform === 'capacitor' && this.plugins?.LocalNotifications) {
        const ln = this.plugins.LocalNotifications;
        if (typeof ln.createChannel === 'function') {
          await ln.createChannel({
            id: 'lab-timers',
            name: '实验倒计时闹钟',
            description: '实验进行中步骤到时提醒',
            importance: 5,
            visibility: 1,
            vibration: true
          }).catch(() => {});
          await ln.createChannel({
            id: 'lab-cages',
            name: '动物笼位巡检提醒',
            description: '每日待查小鼠笼位到期通知',
            importance: 4,
            visibility: 1,
            vibration: true
          }).catch(() => {});
        }
        const res = await ln.requestPermissions();
        this.permission = res?.display || 'granted';
        return this.permission;
      }
      if (this.runtime.platform === 'tauri') {
        this.permission = 'granted';
        return this.permission;
      }
      if (typeof window !== 'undefined' && 'Notification' in window) {
        const res = await window.Notification.requestPermission();
        this.permission = res;
        return this.permission;
      }
    } catch (_err) {
      this.permission = 'denied';
    }
    return this.permission;
  }

  dispose() {
    for (const tid of this.jsTimers.values()) {
      clearTimeout(tid);
    }
    this.jsTimers.clear();
  }

  async _fireImmediate({ title, body, id = 9999, channelId = 'lab-timers' }) {
    if (this.runtime.platform === 'tauri' && this.invoke) {
      await this.invoke('send_desktop_notification', { title, body });
      return true;
    }
    if (this.runtime.platform === 'capacitor' && this.plugins?.LocalNotifications) {
      await this.plugins.LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            channelId,
            schedule: { at: new Date(Date.now() + 800), allowWhileIdle: true }
          }
        ]
      });
      return true;
    }
    try {
      if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
        new window.Notification(title, { body });
        return true;
      }
    } catch (_err) {
      // Ignore Web Notification restrictions
    }
    return false;
  }

  async sendTestNotification() {
    await this.requestPermission();
    const ok = await this._fireImmediate({
      id: 9999,
      channelId: 'lab-timers',
      title: '湿实验助手提醒测试',
      body: `系统提醒通道工作正常 · 每日笼位提醒时间 ${this.prefs.cageReminderTime}`
    });
    return {
      ok,
      permission: this.permission,
      message: ok ? '已发送系统测试通知' : '当前浏览器未授予系统通知权限或处于受限沙盒环境（原生桌面/安卓端支持锁屏提醒）'
    };
  }

  async syncAllReminders({ schedules = [], cohorts = [] } = {}, now = new Date()) {
    this.dispose();
    const pending = [];

    if (this.prefs.enabled && this.prefs.timerAlerts) {
      const nowMs = now.getTime();
      for (const sched of schedules) {
        for (const step of sched.steps || []) {
          const item = computeStepTimerNotification(sched, step, nowMs);
          if (item) pending.push(item);
        }
      }
    }

    if (this.prefs.enabled && this.prefs.cageAlerts) {
      const cagePlan = buildCageReminderSchedule(cohorts, {
        reminderTime: this.prefs.cageReminderTime,
        horizonDays: 14,
        now
      });
      pending.push(...cagePlan.scheduled);
    }

    if (this.runtime.platform === 'capacitor' && this.plugins?.LocalNotifications) {
      const ln = this.plugins.LocalNotifications;
      try {
        const cur = await ln.getPending?.();
        const existingIds = (cur?.notifications || []).map((n) => ({ id: n.id }));
        if (existingIds.length > 0 && typeof ln.cancel === 'function') {
          await ln.cancel({ notifications: existingIds });
        }
        if (pending.length > 0) {
          await ln.schedule({
            notifications: pending.map((item) => ({
              id: item.id,
              title: item.title,
              body: item.body,
              channelId: item.channelId,
              schedule: { at: item.fireAt, allowWhileIdle: true }
            }))
          });
        }
      } catch (_err) {
        // Ignore if user denied exact alarm / notification permission
      }
      return { scheduledCount: pending.length, mode: 'capacitor-native' };
    }

    // Desktop Tauri / Web: schedule foreground timers up to 24h ahead
    const nowMs = now.getTime();
    let armedCount = 0;
    for (const item of pending) {
      const delayMs = item.fireAt.getTime() - nowMs;
      if (delayMs > 0 && delayMs <= 86400000) {
        const tid = setTimeout(() => {
          this.jsTimers.delete(item.id);
          void this._fireImmediate(item);
        }, delayMs);
        this.jsTimers.set(item.id, tid);
        armedCount += 1;
      }
    }
    return { scheduledCount: armedCount, totalPlanned: pending.length, mode: this.runtime.platform };
  }
}
