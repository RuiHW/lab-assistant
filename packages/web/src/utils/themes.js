export const DEFAULT_THEME_ID = 'tongji-light';

export const THEME_CATALOG = [
  {
    id: 'tongji-light',
    name: '同济蓝白',
    subtitle: '实验室白瓷 · 中性冷灰侧栏 · 克制同济钴蓝',
    scheme: 'light',
    metaColor: '#164E87',
    swatches: ['#FFFFFF', '#F6F7F9', '#164E87', '#1A1A1A']
  },
  {
    id: 'tongji-dark',
    name: '午夜同济深蓝',
    subtitle: '深海蓝黑 · 暗室看荧光胶/WB 护眼',
    scheme: 'dark',
    metaColor: '#0C1219',
    swatches: ['#0C1219', '#101822', '#64A2DD', '#E8EEF5']
  },
  {
    id: 'light',
    name: '静谧鼠尾草',
    subtitle: '暖白纸感 · 鼠尾草绿经典配色',
    scheme: 'light',
    metaColor: '#386650',
    swatches: ['#F6F6F2', '#FFFFFF', '#386650', '#181B19']
  },
  {
    id: 'dark',
    name: '护眼暗绿',
    subtitle: '墨灰绿暗色 · 低眩光夜间实验',
    scheme: 'dark',
    metaColor: '#141816',
    swatches: ['#141816', '#1D2320', '#67A989', '#E6EDE8']
  },
  {
    id: 'mono-paper',
    name: '极简石墨黑白',
    subtitle: '纯白学术纸感 · 墨黑高对比强调',
    scheme: 'light',
    metaColor: '#18181B',
    swatches: ['#FFFFFF', '#F5F5F6', '#18181B', '#52525B']
  },
  {
    id: 'academic-violet',
    name: '清雅科研紫',
    subtitle: '柔和雾白 · 靛紫点缀清晰利落',
    scheme: 'light',
    metaColor: '#5B46A8',
    swatches: ['#F6F5FB', '#FFFFFF', '#5B46A8', '#3B2E7A']
  },
  {
    id: 'warm-sepia',
    name: '暖杏护眼纸',
    subtitle: '低蓝光米黄纸底 · 久看数据不刺眼',
    scheme: 'light',
    metaColor: '#7A5632',
    swatches: ['#F7F1E5', '#FCF9F2', '#7A5632', '#4F6B4E']
  }
];

const THEME_MAP = new Map(THEME_CATALOG.map((t) => [t.id, t]));

export function normalizeThemeId(id) {
  const key = String(id || '').trim();
  return THEME_MAP.has(key) ? key : DEFAULT_THEME_ID;
}

export function getThemeMeta(id) {
  return THEME_MAP.get(normalizeThemeId(id)) || THEME_CATALOG[0];
}

export function isDarkTheme(id) {
  return getThemeMeta(id).scheme === 'dark';
}

export function getToggledThemeId(currentId) {
  const norm = normalizeThemeId(currentId);
  if (norm === 'tongji-light') return 'tongji-dark';
  if (norm === 'tongji-dark') return 'tongji-light';
  if (norm === 'light') return 'dark';
  if (norm === 'dark') return 'light';
  return isDarkTheme(norm) ? 'tongji-light' : 'tongji-dark';
}
