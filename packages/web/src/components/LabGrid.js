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
  mode = 'plate', // 'plate' | 'bench-check' | 'biobank'
  itemsByCoord = {},
  groupsById = {},
  selectedCoords = [],
  highlightedCoords = [],
  dimUnmatched = false,
  matchedCoords = null,
  benchGroupFilter = 'all'
}) {
  const selectedSet = new Set(selectedCoords || []);
  const highlightedSet = new Set(highlightedCoords || []);
  const matchedSet = matchedCoords ? new Set(matchedCoords) : null;

  const isDense = cols > 12 || rows > 10;
  const densityClass =
    mode === 'bench-check'
      ? 'lab-grid--bench'
      : isDense
        ? 'lab-grid--dense'
        : mode === 'biobank'
          ? 'lab-grid--biobank'
          : 'lab-grid--plate';

  let colHeaders = '<div class="lab-grid-corner"></div>';
  for (let c = 0; c < cols; c += 1) {
    colHeaders += `<div class="lab-grid-colhead">${c + 1}</div>`;
  }

  let bodyRows = '';
  for (let r = 0; r < rows; r += 1) {
    const rowLabel = rowIndexToLabel(r);
    let cells = `<div class="lab-grid-rowhead">${rowLabel}</div>`;
    for (let c = 0; c < cols; c += 1) {
      const coord = formatCoord(r, c);
      const item = itemsByCoord[coord] || null;
      const isSelected = selectedSet.has(coord);
      const isHighlighted = highlightedSet.has(coord);

      if (mode === 'plate' || mode === 'bench-check') {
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
