/**
 * Customizable keyboard shortcuts persisted strictly in localStorage.
 * Zero dependencies; named exports only for the ESM bundler.
 */

export const SHORTCUT_STORAGE_KEY = 'lab_shortcuts_v1';

export const DEFAULT_SHORTCUTS = [
  { id: 'open_search', label: '全局搜索', defaultCombo: 'Mod+K', allowInInput: true },
  { id: 'navigate_back', label: '返回上一级 / 关闭弹窗', defaultCombo: 'Escape', allowInInput: true },
  { id: 'new_schedule', label: '新建日程 / 排期', defaultCombo: 'N', allowInInput: false },
  { id: 'open_settings', label: '打开设置', defaultCombo: 'Mod+,', allowInInput: true },
  { id: 'tab_today', label: '切换到「今天」', defaultCombo: 'Alt+1', allowInInput: false },
  { id: 'tab_animals', label: '切换到「动物」', defaultCombo: 'Alt+2', allowInInput: false },
  { id: 'tab_molecular', label: '切换到「分子」', defaultCombo: 'Alt+3', allowInInput: false },
  { id: 'tab_biobank', label: '切换到「样本库」', defaultCombo: 'Alt+4', allowInInput: false },
  { id: 'tab_notebook', label: '切换到「记录」', defaultCombo: 'Alt+5', allowInInput: false }
];

const BARE_MODIFIERS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'Dead', 'Process', 'Unidentified']);

export function getDefaultShortcutsMap() {
  const map = {};
  for (const item of DEFAULT_SHORTCUTS) {
    map[item.id] = { combo: item.defaultCombo, enabled: true };
  }
  return map;
}

export function loadShortcuts() {
  const base = getDefaultShortcutsMap();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SHORTCUT_STORAGE_KEY) : null;
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    for (const item of DEFAULT_SHORTCUTS) {
      const saved = parsed[item.id];
      if (!saved || typeof saved !== 'object') continue;
      base[item.id] = {
        combo: typeof saved.combo === 'string' && saved.combo.trim() ? saved.combo.trim() : item.defaultCombo,
        enabled: saved.enabled !== false
      };
    }
  } catch (_err) {
    return base;
  }
  return base;
}

export function saveShortcuts(cfg = {}) {
  const normalized = getDefaultShortcutsMap();
  for (const item of DEFAULT_SHORTCUTS) {
    const entry = cfg?.[item.id];
    if (!entry || typeof entry !== 'object') continue;
    normalized[item.id] = {
      combo: typeof entry.combo === 'string' && entry.combo.trim() ? entry.combo.trim() : item.defaultCombo,
      enabled: entry.enabled !== false
    };
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch (_err) {
    // ignore storage quota / sandbox restrictions
  }
  return normalized;
}

export function resetShortcuts() {
  const defaults = getDefaultShortcutsMap();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SHORTCUT_STORAGE_KEY);
    }
  } catch (_err) {
    // ignore
  }
  return defaults;
}

function resolveMainKey(event) {
  const code = String(event?.code || '');
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (code === 'Comma') return ',';
  if (code === 'Period') return '.';
  if (code === 'Slash') return '/';
  if (code === 'Backslash') return '\\';
  if (code === 'Minus') return '-';
  if (code === 'Equal') return '=';
  if (code === 'Semicolon') return ';';
  if (code === 'BracketLeft') return '[';
  if (code === 'BracketRight') return ']';
  if (code === 'Space') return 'Space';

  const key = String(event?.key || '');
  if (!key || BARE_MODIFIERS.has(key)) return '';
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function eventToShortcutCombo(event) {
  if (!event || BARE_MODIFIERS.has(String(event.key || ''))) return '';
  const mainKey = resolveMainKey(event);
  if (!mainKey) return '';
  const parts = [];
  if (event.metaKey || event.ctrlKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(mainKey);
  return parts.join('+');
}

export function matchesShortcut(event, entry) {
  if (!entry || !entry.enabled || !entry.combo) return false;
  const pressed = eventToShortcutCombo(event);
  return Boolean(pressed && pressed === entry.combo);
}

export function findShortcutConflict(cfg = {}, actionId, combo) {
  const target = String(combo || '').trim();
  if (!target) return null;
  for (const item of DEFAULT_SHORTCUTS) {
    if (item.id === actionId) continue;
    const entry = cfg?.[item.id];
    if (entry && entry.enabled !== false && entry.combo === target) {
      return item;
    }
  }
  return null;
}

export function formatShortcutLabel(combo, isMac = false) {
  const raw = String(combo || '').trim();
  if (!raw) return '未设置';
  const tokens = raw.split('+').filter(Boolean);
  const out = tokens.map((tok) => {
    if (tok === 'Mod') return isMac ? '⌘' : 'Ctrl';
    if (tok === 'Alt') return isMac ? '⌥' : 'Alt';
    if (tok === 'Shift') return isMac ? '⇧' : 'Shift';
    if (tok === 'Escape') return 'Esc';
    return tok;
  });
  return isMac ? out.join('') : out.join('+');
}
