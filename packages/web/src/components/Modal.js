import { escapeHtml } from '../utils/dom.js';
import { iconHtml } from './Icons.js';

export function renderModalShell({ title, subtitle = '', bodyHtml, footerHtml = '', size = 'md' }) {
  const widthClass = size === 'lg' ? 'lab-modal-lg' : size === 'sm' ? 'lab-modal-sm' : '';
  return `
    <div class="lab-modal-backdrop">
      <div class="lab-modal ${widthClass}" role="dialog" aria-modal="true" data-modal-dialog="true">
        <div class="lab-modal-header">
          <div>
            <h3 class="lab-modal-title">${escapeHtml(title)}</h3>
            ${subtitle ? `<p class="lab-modal-subtitle">${escapeHtml(subtitle)}</p>` : ''}
          </div>
          <button type="button" class="lab-icon-btn" data-action="close-modal" aria-label="关闭弹窗">
            ${iconHtml('close', 'w-5 h-5')}
          </button>
        </div>
        <div class="lab-modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="lab-modal-footer">${footerHtml}</div>` : ''}
      </div>
    </div>
  `;
}
