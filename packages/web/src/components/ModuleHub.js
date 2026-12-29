import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

/**
 * Full-card entry hub replacing horizontal subtab strips on Animals, Molecular, and Biobank.
 */
export function renderModuleHub({ actionName, items = [], cols = 0 }) {
  const gridClass = cols === 2 ? 'lab-hub-grid lab-hub-grid--2' : 'lab-hub-grid';
  return `
    <div class="${gridClass}">
      ${items
        .map(
          (item) => `
            <button
              type="button"
              class="lab-hub-card"
              data-action="${escapeHtml(actionName)}"
              data-subtab="${escapeHtml(item.id)}"
            >
              <span class="lab-hub-icon">${iconHtml(item.icon, 'w-5 h-5')}</span>
              <span class="lab-hub-title">${escapeHtml(item.label)}</span>
              ${
                item.alert
                  ? `<span class="lab-badge lab-badge--amber">${escapeHtml(item.alert)}</span>`
                  : ''
              }
              <span class="lab-hub-arrow">${iconHtml('chevronRight', 'w-4 h-4')}</span>
            </button>
          `
        )
        .join('')}
    </div>
  `;
}

/**
 * Subpage header bar with back-to-hub navigation button and current module title.
 */
export function renderSubpageBar({ backLabel, title, actionName, extraHtml = '', showEscHint = true }) {
  return `
    <div class="lab-subpage-bar">
      <div class="lab-row-inline lab-wrap" style="gap: 8px; min-width: 0;">
        <button
          type="button"
          class="lab-btn lab-btn--secondary lab-btn--sm"
          data-action="${escapeHtml(actionName)}"
          data-subtab="hub"
          title="${escapeHtml(backLabel)}${showEscHint ? ' (Esc)' : ''}"
        >
          ${iconHtml('arrowLeft', 'w-3 h-3')}
          <span>${escapeHtml(backLabel)}</span>
          ${showEscHint ? '<kbd class="lab-kbd-hint">Esc</kbd>' : ''}
        </button>
        <h2 class="lab-subpage-title">${escapeHtml(title)}</h2>
      </div>
      ${extraHtml ? `<div class="lab-row-inline lab-wrap" style="gap: 8px;">${extraHtml}</div>` : ''}
    </div>
  `;
}
