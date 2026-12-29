import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

export function renderModalShell({
  title,
  subtitle: _subtitle = '',
  bodyHtml,
  footerHtml = '',
  size = 'md',
  bodyNoPadding = false
}) {
  const widthClass =
    size === 'settings'
      ? 'lab-modal-settings'
      : size === 'lg'
        ? 'lab-modal-lg'
        : size === 'sm'
          ? 'lab-modal-sm'
          : '';
  const bodyClass = bodyNoPadding ? 'lab-modal-body lab-modal-body--flush' : 'lab-modal-body';
  return `
    <div class="lab-modal-backdrop">
      <div class="lab-modal ${widthClass}" role="dialog" aria-modal="true" data-modal-dialog="true">
        <div class="lab-modal-header">
          <div>
            <h3 class="lab-modal-title">${escapeHtml(title)}</h3>
          </div>
          <button type="button" class="lab-icon-btn" data-action="close-modal" aria-label="关闭弹窗">
            ${iconHtml('close', 'w-5 h-5')}
          </button>
        </div>
        <div class="${bodyClass}">${bodyHtml}</div>
        ${footerHtml ? `<div class="lab-modal-footer">${footerHtml}</div>` : ''}
      </div>
    </div>
  `;
}
