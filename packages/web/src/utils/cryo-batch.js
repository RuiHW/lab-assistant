/**
 * Shared pure helpers for CryoBox & CryoPhotoImport inline batch editing,
 * find/replace typo correction, and bulk tissue-type updates.
 */

export function sortCoordsNaturally(coords = []) {
  return Array.from(coords || []).sort((a, b) =>
    String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' })
  );
}

export function createCryoBatchDraft(box) {
  const rows = {};
  if (box && box.slots && typeof box.slots === 'object') {
    for (const coord of sortCoordsNaturally(Object.keys(box.slots))) {
      const s = box.slots[coord];
      if (!s) continue;
      rows[coord] = {
        coord,
        label: String(s.label || ''),
        tissueType: String(s.tissueType || ''),
        animalId: String(s.animalId || ''),
        notes: String(s.notes || ''),
        status: s.status === 'used' ? 'used' : 'stored'
      };
    }
  }
  return {
    boxId: box?.boxId || '',
    rows,
    removed: [],
    findText: '',
    replaceText: '',
    batchTissueType: '',
    dirty: false
  };
}

export function applyBatchFindReplace(
  slotsMap = {},
  { findText = '', replaceText = '', coords = null, fields = ['label'] } = {}
) {
  const needle = String(findText || '');
  if (!needle) {
    return { nextSlots: { ...(slotsMap || {}) }, replacedCount: 0 };
  }
  const replacement = String(replaceText ?? '');
  const targetSet = Array.isArray(coords) ? new Set(coords) : null;
  const fieldList = Array.isArray(fields) && fields.length > 0 ? fields : ['label'];
  const nextSlots = {};
  let replacedCount = 0;

  for (const [coord, slot] of Object.entries(slotsMap || {})) {
    if (!slot) continue;
    if (targetSet && !targetSet.has(coord)) {
      nextSlots[coord] = slot;
      continue;
    }
    let changed = false;
    const copy = { ...slot };
    for (const f of fieldList) {
      const cur = String(copy[f] ?? '');
      if (cur.includes(needle)) {
        copy[f] = cur.split(needle).join(replacement);
        changed = true;
      }
    }
    if (changed) {
      replacedCount += 1;
      if ('confidence' in copy) copy.confidence = 1;
    }
    nextSlots[coord] = copy;
  }

  return { nextSlots, replacedCount };
}

export function applyBatchTissueType(slotsMap = {}, { tissueType = '', coords = null } = {}) {
  const nextType = String(tissueType || '').trim();
  if (!nextType) {
    return { nextSlots: { ...(slotsMap || {}) }, updatedCount: 0 };
  }
  const targetSet = Array.isArray(coords) ? new Set(coords) : null;
  const nextSlots = {};
  let updatedCount = 0;

  for (const [coord, slot] of Object.entries(slotsMap || {})) {
    if (!slot) continue;
    if (targetSet && !targetSet.has(coord)) {
      nextSlots[coord] = slot;
      continue;
    }
    const curType = String(slot.tissueType || '').trim();
    if (curType !== nextType) {
      const copy = { ...slot, tissueType: nextType };
      if ('confidence' in copy) copy.confidence = 1;
      nextSlots[coord] = copy;
      updatedCount += 1;
    } else {
      nextSlots[coord] = slot;
    }
  }

  return { nextSlots, updatedCount };
}
