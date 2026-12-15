export const MIN_GRID_ROWS = 1;
export const MAX_GRID_ROWS = 16;
export const MIN_GRID_COLS = 1;
export const MAX_GRID_COLS = 24;

/**
 * Validate custom or preset grid dimensions.
 * Bounds: 1..16 rows (A..P) x 1..24 cols (1..24).
 */
export function validateGridDimensions(rows, cols) {
  const errors = [];
  if (!Number.isInteger(rows) || rows < MIN_GRID_ROWS || rows > MAX_GRID_ROWS) {
    errors.push(`行数 rows 必须为 ${MIN_GRID_ROWS} 到 ${MAX_GRID_ROWS} 之间的整数`);
  }
  if (!Number.isInteger(cols) || cols < MIN_GRID_COLS || cols > MAX_GRID_COLS) {
    errors.push(`列数 cols 必须为 ${MIN_GRID_COLS} 到 ${MAX_GRID_COLS} 之间的整数`);
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: { rows, cols }, errors: [] };
}

/**
 * 0 -> 'A', 1 -> 'B', ..., 15 -> 'P'
 */
export function rowIndexToLabel(rowIndex) {
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= MAX_GRID_ROWS) {
    throw new RangeError(`rowIndex out of range: ${rowIndex}`);
  }
  return String.fromCharCode(65 + rowIndex);
}

/**
 * 'A' -> 0, ..., 'P' -> 15
 */
export function rowLabelToIndex(label) {
  if (typeof label !== 'string' || !/^[A-Za-z]$/.test(label)) {
    throw new RangeError(`Invalid row label: ${label}`);
  }
  const idx = label.toUpperCase().charCodeAt(0) - 65;
  if (idx < 0 || idx >= MAX_GRID_ROWS) {
    throw new RangeError(`Row label out of range (A-P): ${label}`);
  }
  return idx;
}

/**
 * Format 0-based row and col into coordinate like 'A1', 'H12'.
 */
export function formatCoord(rowIndex, colIndex) {
  if (!Number.isInteger(colIndex) || colIndex < 0 || colIndex >= MAX_GRID_COLS) {
    throw new RangeError(`colIndex out of range: ${colIndex}`);
  }
  return `${rowIndexToLabel(rowIndex)}${colIndex + 1}`;
}

/**
 * Parse coordinate like 'A1' or 'P24' into { row, col, rowLabel, colNumber, coord }.
 */
export function parseCoord(coord) {
  if (typeof coord !== 'string') return null;
  const trimmed = coord.trim().toUpperCase();
  const match = /^([A-P])(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const row = match[1].charCodeAt(0) - 65;
  const colNumber = Number.parseInt(match[2], 10);
  if (colNumber < 1 || colNumber > MAX_GRID_COLS) return null;
  return {
    row,
    col: colNumber - 1,
    rowLabel: match[1],
    colNumber,
    coord: `${match[1]}${colNumber}`
  };
}

/**
 * Generate all coordinates in row-major order (A1, A2, ..., B1, ...).
 */
export function generateCoords(rows, cols) {
  const check = validateGridDimensions(rows, cols);
  if (!check.ok) {
    throw new RangeError(check.errors.join('; '));
  }
  const coords = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      coords.push(formatCoord(r, c));
    }
  }
  return coords;
}

/**
 * Find up to `count` sequential empty coordinates in row-major order.
 * Slots with status === 'used' are treated as reusable/available unless occupiedMap blocks them?
 * Wait: a slot in a box is occupied if occupiedMap[coord] exists and status !== 'used' (or any truthy entry if simple map).
 */
export function isSlotOccupied(slotEntry) {
  if (!slotEntry) return false;
  if (typeof slotEntry === 'object' && slotEntry.status === 'used') {
    return false;
  }
  return true;
}

export function findEmptyCoords(rows, cols, occupiedMap = {}, count = 1) {
  const check = validateGridDimensions(rows, cols);
  if (!check.ok) {
    return { ok: false, coords: [], availableCount: 0, errors: check.errors };
  }
  const all = generateCoords(rows, cols);
  const empty = all.filter((coord) => !isSlotOccupied(occupiedMap[coord]));
  if (!Number.isInteger(count) || count < 0) {
    return { ok: false, coords: [], availableCount: empty.length, errors: ['count 必须为非负整数'] };
  }
  if (empty.length < count) {
    return {
      ok: false,
      coords: empty,
      availableCount: empty.length,
      errors: [`空位不足：需要 ${count} 个空位，当前仅剩 ${empty.length} 个`]
    };
  }
  return {
    ok: true,
    coords: empty.slice(0, count),
    availableCount: empty.length,
    errors: []
  };
}

export const PLATE_PRESETS = [
  { id: 'plate_96', label: '96 孔板 (8×12)', rows: 8, cols: 12 },
  { id: 'plate_24', label: '24 孔板 (4×6)', rows: 4, cols: 6 },
  { id: 'plate_48', label: '48 孔板 (6×8)', rows: 6, cols: 8 },
  { id: 'plate_384', label: '384 孔板 (16×24)', rows: 16, cols: 24 }
];

export const CRYOBOX_PRESETS = [
  { id: 'box_9x9', label: '81 格冻存盒 (9×9)', rows: 9, cols: 9 },
  { id: 'box_10x10', label: '100 格冻存盒 (10×10)', rows: 10, cols: 10 },
  { id: 'box_5x5', label: '25 格小盒 (5×5)', rows: 5, cols: 5 }
];
