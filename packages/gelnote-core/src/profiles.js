export const DEFAULT_MARKER_PROFILES = [
  {
    id: 'profile-tiangen-marker-i',
    name: '天根 Marker I',
    displayName: 'Marker I',
    bands: [600, 500, 400, 300, 200, 100],
    labelSide: 'right',
    note: '来源：Marker I_TianGen.png'
  },
  {
    id: 'profile-tiangen-marker-ii',
    name: '天根 Marker II',
    displayName: 'Marker II',
    bands: [1200, 900, 700, 500, 300, 100],
    labelSide: 'right',
    note: '来源：Marker II_TianGen.png'
  },
  {
    id: 'profile-tiangen-marker-iii',
    name: '天根 Marker III',
    displayName: 'Marker III',
    bands: [4500, 3000, 2000, 1200, 800, 500, 200],
    labelSide: 'right',
    note: '来源：Marker III_TianGen.png'
  },
  {
    id: 'profile-tiangen-marker-iv',
    name: '天根 Marker IV',
    displayName: 'Marker IV',
    bands: [7000, 5500, 3500, 2000, 1000, 500],
    labelSide: 'right',
    note: '来源：Marker IV_TianGen.png'
  },
  {
    id: 'profile-vazyme-dl2000-plus',
    name: 'Vazyme DL2000 Plus',
    displayName: 'DL2000 Plus',
    bands: [2000, 1500, 1000, 750, 500, 250, 100],
    labelSide: 'right',
    note: '来源：DL_Vazyme.png'
  },
  {
    id: 'profile-vazyme-dl5000',
    name: 'Vazyme DL5000',
    displayName: 'DL5000',
    bands: [5000, 3000, 2000, 1500, 1000, 750, 500, 250, 100],
    labelSide: 'right',
    note: '来源：DL_Vazyme.png'
  },
  {
    id: 'profile-vazyme-dl15000',
    name: 'Vazyme DL15000',
    displayName: 'DL15000',
    bands: [15000, 10000, 7500, 5000, 2500, 1000, 250],
    labelSide: 'right',
    note: '来源：DL_Vazyme.png'
  },
  {
    id: 'profile-vazyme-100bp',
    name: 'Vazyme 100 bp Ladder',
    displayName: '100 bp Ladder',
    bands: [1500, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
    labelSide: 'right',
    note: '来源：DL_Vazyme.png'
  },
  {
    id: 'profile-neb-1kb',
    name: 'NEB 1 kb DNA Ladder',
    displayName: '1 kb DNA Ladder',
    bands: [10000, 8000, 6000, 5000, 4000, 3000, 2000, 1000],
    labelSide: 'right',
    note: '来源：1 kb DNA Ladder_NEB.jpg'
  },
  {
    id: 'profile-tiangen-1kb-plus',
    name: '天根 1 kb Plus',
    displayName: '1 kb Plus',
    bands: [10000, 8000, 5000, 2000, 1600, 1000, 700, 500, 400, 300, 200, 100],
    labelSide: 'right',
    note: '来源：1 kb Plus_TianGen.png'
  },
  {
    id: 'profile-standard-dl2000',
    name: 'DL2000 DNA Marker (Takara/通用)',
    displayName: 'DL2000',
    bands: [2000, 1000, 750, 500, 250, 100],
    labelSide: 'right',
    note: '标准 6 条带 DL2000 DNA Marker'
  },
  {
    id: 'profile-standard-dl1000',
    name: 'DL1000 DNA Marker',
    displayName: 'DL1000',
    bands: [1000, 700, 500, 400, 300, 200, 100],
    labelSide: 'right',
    note: '常用 7 条带 DL1000 DNA Marker'
  },
  {
    id: 'profile-50bp-ladder',
    name: '50 bp DNA Ladder',
    displayName: '50 bp Ladder',
    bands: [500, 400, 300, 250, 200, 150, 100, 50],
    labelSide: 'right',
    note: '小片段 PCR / CRISPR 筛查常用'
  },
  {
    id: 'profile-dl10000',
    name: 'DL10000 DNA Marker',
    displayName: 'DL10000',
    bands: [10000, 7000, 4000, 2000, 1000, 500, 250],
    labelSide: 'right',
    note: '大片段克隆 / 长片段 PCR 常用'
  }
];

export const DEFAULT_PROTEIN_MARKER_PROFILES = [
  {
    id: 'protein-pageruler-plus-250',
    name: 'PageRuler Plus (10–250 kDa)',
    displayName: '10–250 kDa',
    category: 'protein',
    unit: 'kDa',
    bands: [250, 130, 100, 70, 55, 40, 35, 25, 15, 10],
    redBands: [70, 25],
    greenBands: [],
    note: '三色预染宽范围蛋白 Marker（70 / 25 kDa 红带）'
  },
  {
    id: 'protein-pageruler-180',
    name: 'PageRuler (10–180 kDa)',
    displayName: '10–180 kDa',
    category: 'protein',
    unit: 'kDa',
    bands: [180, 130, 100, 70, 55, 40, 35, 25, 15, 10],
    redBands: [70],
    greenBands: [],
    note: '常用三色预染蛋白 Marker（70 kDa 红带）'
  },
  {
    id: 'protein-vazyme-180',
    name: 'Vazyme 三色 Marker (10–180 kDa)',
    displayName: 'Vazyme 180',
    category: 'protein',
    unit: 'kDa',
    bands: [180, 130, 95, 72, 55, 43, 34, 26, 17, 10],
    redBands: [72, 26],
    greenBands: [],
    note: '诺唯赞三色预染蛋白 Marker（72 / 26 kDa 红带）'
  },
  {
    id: 'protein-rainbow-150',
    name: '彩虹蛋白 Marker (15–150 kDa)',
    displayName: '15–150 kDa',
    category: 'protein',
    unit: 'kDa',
    bands: [150, 100, 75, 50, 37, 25, 20, 15],
    redBands: [50, 25],
    greenBands: [],
    note: '彩虹预染蛋白 Marker（50 / 25 kDa 红带）'
  }
];

function escapeCsv(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

export function profilesToCsv(profiles) {
  return [
    'name,displayName,bands,labelSide,note',
    ...profiles.map((p) =>
      [
        escapeCsv(p.name),
        escapeCsv(p.displayName || p.name),
        escapeCsv((p.bands || []).join(';')),
        escapeCsv(p.labelSide === 'left' ? 'left' : 'right'),
        escapeCsv(p.note || '')
      ].join(',')
    )
  ].join('\n');
}

function parseCsvLine(line) {
  const values = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      values.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
}

export function parseProfilesCsv(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]).map((v) => v.trim().toLowerCase());
  const nameIdx = header.indexOf('name');
  const dispIdx = header.indexOf('displayname');
  const bandsIdx = header.indexOf('bands');
  if (nameIdx < 0 || bandsIdx < 0) {
    throw new Error('CSV 需要包含 name 和 bands 两列');
  }
  const sideIdx = header.indexOf('labelside');
  const noteIdx = header.indexOf('note');
  const out = [];
  for (let i = 1; i < lines.length; i += 1) {
    const vals = parseCsvLine(lines[i]);
    const name = vals[nameIdx]?.trim();
    const bands = vals[bandsIdx]
      ?.split(/[;|,\s]+/)
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (!name || !bands?.length) continue;
    out.push({
      id: `profile-csv-${i}-${Date.now().toString(36)}`,
      name,
      displayName: (dispIdx >= 0 ? vals[dispIdx]?.trim() : '') || name,
      bands,
      labelSide: sideIdx >= 0 && vals[sideIdx]?.trim() === 'left' ? 'left' : 'right',
      note: noteIdx >= 0 ? vals[noteIdx]?.trim() || '' : ''
    });
  }
  return out;
}

/**
 * Parse a user-entered list of DNA band sizes (bp), deduplicating and sorting descending.
 */
export function parseMarkerBandsInput(rawText) {
  const tokens = String(rawText || '')
    .split(/[,，;\s\n\r/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const nums = [];
  for (const t of tokens) {
    const clean = t.replace(/bp$/i, '').trim();
    const n = Number(clean);
    if (Number.isFinite(n) && n > 0) {
      nums.push(Math.round(n));
    }
  }
  return Array.from(new Set(nums)).sort((a, b) => b - a);
}

/**
 * Validate and build a custom DNA Marker profile suitable for persistence and GelNote detection.
 */
export function createCustomMarkerProfile({
  id = '',
  name = '',
  displayName = '',
  bands = [],
  labelSide = 'right',
  note = ''
} = {}) {
  const cleanName = String(name || '').trim();
  const parsedBands = Array.isArray(bands)
    ? Array.from(new Set(bands.map((v) => Math.round(Number(v))).filter((v) => Number.isFinite(v) && v > 0))).sort((a, b) => b - a)
    : parseMarkerBandsInput(bands);

  const errors = [];
  if (!cleanName) errors.push('请输入自定义 Marker 型号名称');
  if (parsedBands.length < 2) errors.push('至少需要输入 2 条有效的正整数条带 (bp)');
  if (errors.length > 0) {
    return { ok: false, profile: null, errors };
  }

  const profileId =
    String(id || '').trim() ||
    `profile-custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    ok: true,
    errors: [],
    profile: {
      id: profileId,
      name: cleanName,
      displayName: String(displayName || '').trim() || cleanName,
      bands: parsedBands,
      labelSide: labelSide === 'left' ? 'left' : 'right',
      note: String(note || '').trim() || '自定义 DNA Marker',
      custom: true
    }
  };
}

