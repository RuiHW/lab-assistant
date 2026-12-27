import { formatCoord, rowIndexToLabel } from '../../../shared/src/index.js';
import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

/**
 * Reusable dimension-agnostic grid component (supports 96-well, 384-well, 9x9, 10x10, and custom rows x cols).
 */
export function renderLabGrid({
  gridId = 'lab-grid',
  rows,
  cols,
  mode = 'plate', // 'plate' | 'bench-check' | 'biobank' | 'qpcr-q3'
  itemsByCoord = {},
  groupsById = {},
  targetsByName = {},
  samplesByName = {},
  refGenesSet = null,
  interactiveHeaders = false,
  selectedCoords = [],
  highlightedCoords = [],
  dimUnmatched = false,
  matchedCoords = null,
  benchGroupFilter = 'all'
}) {
  const selectedSet = new Set(selectedCoords || []);
  const highlightedSet = new Set(highlightedCoords || []);
  const matchedSet = matchedCoords ? new Set(matchedCoords) : null;
  const refSet = refGenesSet instanceof Set ? refGenesSet : new Set(Array.isArray(refGenesSet) ? refGenesSet : []);

  const isDense = cols > 12 || rows > 10;
  const densityClass =
    mode === 'bench-check'
      ? 'lab-grid--bench'
      : mode === 'qpcr-q3'
        ? isDense
          ? 'lab-grid--q3 lab-grid--dense'
          : 'lab-grid--q3'
        : isDense
          ? 'lab-grid--dense'
          : mode === 'biobank'
            ? 'lab-grid--biobank'
            : 'lab-grid--plate';

  let colHeaders = interactiveHeaders
    ? `<button type="button" class="lab-grid-corner lab-grid-hdr-btn" data-action="q3-select-all-wells" title="全选所有孔位">全</button>`
    : '<div class="lab-grid-corner"></div>';
  for (let c = 0; c < cols; c += 1) {
    colHeaders += interactiveHeaders
      ? `<button type="button" class="lab-grid-colhead lab-grid-hdr-btn" data-action="q3-select-col" data-col="${c}" title="选中第 ${c + 1} 列（Shift 扩展 / Ctrl 增减）">${c + 1}</button>`
      : `<div class="lab-grid-colhead">${c + 1}</div>`;
  }

  let bodyRows = '';
  for (let r = 0; r < rows; r += 1) {
    const rowLabel = rowIndexToLabel(r);
    let cells = interactiveHeaders
      ? `<button type="button" class="lab-grid-rowhead lab-grid-hdr-btn" data-action="q3-select-row" data-row="${r}" title="选中 ${rowLabel} 行（Shift 扩展 / Ctrl 增减）">${rowLabel}</button>`
      : `<div class="lab-grid-rowhead">${rowLabel}</div>`;
    for (let c = 0; c < cols; c += 1) {
      const coord = formatCoord(r, c);
      const item = itemsByCoord[coord] || null;
      const isSelected = selectedSet.has(coord);
      const isHighlighted = highlightedSet.has(coord);

      if (mode === 'qpcr-q3') {
        const gene = String(item?.gene || '').trim();
        const sampleName = String(item?.sampleName || '').trim();
        const rawTask = String(item?.task || 'U').toUpperCase();
        const task = rawTask === 'N' || rawTask === 'S' ? rawTask : 'U';
        const hasQty = task === 'S' && item?.quantity !== null && item?.quantity !== undefined && Number.isFinite(Number(item.quantity));
        const isOccupied = Boolean(item && (gene || sampleName || item.label || task !== 'U' || item.ct != null || item.undetermined));
        const isChecked = Boolean(item && item.checked);
        const targetDef = gene ? targetsByName[gene] : null;
        const sampleDef = sampleName ? samplesByName[sampleName] : null;
        const grp = item && item.groupId ? groupsById[item.groupId] : null;
        const targetColor = targetDef?.color || grp?.color || (gene ? '#1E5A94' : '');
        const sampleColor = sampleDef?.color || (task === 'N' ? '#78756E' : sampleName ? '#4A6E8A' : '');
        const isRef = Boolean(gene && (targetDef?.isRef || refSet.has(gene)));
        const cellAccent = targetColor || sampleColor || (isOccupied ? '#1E5A94' : '');
        const classes = [
          'lab-cell',
          'lab-cell--q3',
          isOccupied ? 'is-occupied' : 'is-empty',
          isOccupied ? `is-task-${task.toLowerCase()}` : '',
          isChecked ? 'is-checked' : '',
          isSelected ? 'is-selected' : '',
          isHighlighted ? 'is-highlighted' : ''
        ]
          .filter(Boolean)
          .join(' ');
        const styleAttr = cellAccent ? `style="--cell-accent: ${escapeHtml(cellAccent)};"` : '';
        const titleParts = [coord];
        if (isOccupied) {
          titleParts.push(`Task:${task}${hasQty ? ` (${item.quantity})` : ''}`);
          if (gene) titleParts.push(`${gene}${isRef ? ' [内参]' : ''}`);
          if (sampleName) titleParts.push(sampleName);
          if (item.ct != null) titleParts.push(`Ct ${item.ct}`);
        } else {
          titleParts.push('(空孔)');
        }

        cells += `
          <button
            type="button"
            class="${classes}"
            data-grid-id="${escapeHtml(gridId)}"
            data-coord="${coord}"
            data-row="${r}"
            data-col="${c}"
            ${styleAttr}
            title="${escapeHtml(titleParts.join(' · '))}"
          >
            <span class="lab-q3-cell-top">
              <span class="lab-cell-coord">${coord}</span>
              ${isOccupied ? `<span class="lab-q3-task-pill is-${task.toLowerCase()}">${task}</span>` : ''}
            </span>
            ${
              gene
                ? `<span class="lab-q3-cell-line"><span class="lab-q3-mini-dot" style="background: ${escapeHtml(targetColor)};"></span><span class="lab-q3-cell-txt">${escapeHtml(gene)}${isRef ? '·参' : ''}</span></span>`
                : ''
            }
            ${
              sampleName
                ? `<span class="lab-q3-cell-line"><span class="lab-q3-mini-dot" style="background: ${escapeHtml(sampleColor)};"></span><span class="lab-q3-cell-txt">${escapeHtml(sampleName)}</span></span>`
                : ''
            }
            ${hasQty ? `<span class="lab-q3-cell-qty lab-mono">Q:${escapeHtml(String(item.quantity))}</span>` : ''}
            ${isChecked ? `<span class="lab-cell-check">${iconHtml('check', 'w-3 h-3')}</span>` : ''}
          </button>
        `;
      } else if (mode === 'plate' || mode === 'bench-check') {
        const group = item && item.groupId ? groupsById[item.groupId] : null;
        const color = group?.color || (item ? '#3F6F58' : '');
        const isOccupied = Boolean(item && (item.label || item.groupId || item.sampleId || item.animalId || item.gene));
        const isChecked = Boolean(item && item.checked);

        let isFilteredOut = false;
        if (mode === 'bench-check' && benchGroupFilter !== 'all') {
          isFilteredOut = !item || item.groupId !== benchGroupFilter;
        }

        const classes = [
          'lab-cell',
          'lab-cell--plate',
          isOccupied ? 'is-occupied' : 'is-empty',
          isChecked ? 'is-checked' : '',
          isSelected ? 'is-selected' : '',
          isHighlighted ? 'is-highlighted' : '',
          isFilteredOut ? 'is-dimmed' : ''
        ]
          .filter(Boolean)
          .join(' ');

        const dotStyle = color ? `style="--cell-accent: ${escapeHtml(color)};"` : '';
        const mainText = item?.gene ? (item.sampleName || item.label || '') : (item?.label || '');
        const subText = item?.gene ? String(item.gene) : '';

        cells += `
          <button
            type="button"
            class="${classes}"
            data-grid-id="${escapeHtml(gridId)}"
            data-coord="${coord}"
            ${dotStyle}
            title="${coord}${item?.label ? ' · ' + escapeHtml(item.label) : ' (空孔)'}${item?.ct != null ? ' · Ct ' + escapeHtml(String(item.ct)) : ''}"
          >
            <span class="lab-cell-coord">${coord}</span>
            ${isChecked ? `<span class="lab-cell-check">${iconHtml('check', 'w-3 h-3')}</span>` : ''}
            ${color ? `<span class="lab-cell-dot"></span>` : ''}
            <span class="lab-cell-label">${escapeHtml(mainText) || (isOccupied ? '已设' : '')}</span>
            ${subText ? `<span class="lab-cell-sub">${escapeHtml(subText)}</span>` : ''}
          </button>
        `;
      } else {
        // biobank mode
        const isUsed = Boolean(item && item.status === 'used');
        const isStored = Boolean(item && item.status !== 'used');
        const isMatch = matchedSet ? matchedSet.has(coord) : false;
        const shouldDim = dimUnmatched && (!item || !isMatch);
        const color = item?.color || '#3F6F58';

        const classes = [
          'lab-cell',
          'lab-cell--cryo',
          isStored ? 'is-stored' : isUsed ? 'is-used' : 'is-empty',
          isSelected ? 'is-selected' : '',
          isHighlighted || isMatch ? 'is-highlighted' : '',
          shouldDim ? 'is-dimmed' : ''
        ]
          .filter(Boolean)
          .join(' ');

        const styleAttr = item ? `style="--cell-accent: ${escapeHtml(color)};"` : '';
        const titleStr = item
          ? `${coord} · ${escapeHtml(item.label)} (${isUsed ? '已用完' : escapeHtml(item.harvestDate || '')})`
          : `${coord} (空槽位)`;

        cells += `
          <button
            type="button"
            class="${classes}"
            data-grid-id="${escapeHtml(gridId)}"
            data-coord="${coord}"
            ${styleAttr}
            title="${titleStr}"
          >
            <span class="lab-cell-coord">${coord}</span>
            ${
              item
                ? `<span class="lab-cell-dot"></span>
                   <span class="lab-cell-label">${escapeHtml(item.animalId || item.label)}</span>
                   <span class="lab-cell-sub">${isUsed ? '已用完' : escapeHtml(item.tissueType)}</span>`
                : `<span class="lab-cell-empty-mark">+</span>`
            }
          </button>
        `;
      }
    }
    bodyRows += `<div class="lab-grid-row" style="--grid-cols: ${cols};">${cells}</div>`;
  }

  return `
    <div class="lab-grid-scroll">
      <div class="lab-grid ${densityClass}" style="--grid-cols: ${cols};" data-grid-container="${escapeHtml(gridId)}">
        <div class="lab-grid-row lab-grid-header" style="--grid-cols: ${cols};">${colHeaders}</div>
        ${bodyRows}
      </div>
    </div>
  `;
}
