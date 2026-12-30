import { DEFAULT_NOTIFICATION_PREFS } from '../platform/notifications.js';
import { deriveAndroidRedirectUri, hasPendingPkceSession } from '../platform/oauth-pkce.js';
import { getDefaultGoogleClientId, hasCustomGoogleClientId, hasCustomGoogleCredentials } from '../storage/google-drive.js';
import { escapeHtml, formatIsoShort } from '../utils/dom.js';
import { DEFAULT_SHORTCUTS, formatShortcutLabel } from '../utils/shortcuts.js';
import { THEME_CATALOG, normalizeThemeId } from '../utils/themes.js';
import { VISION_PROVIDER_PRESETS, isVisionConfigured, loadVisionConfig } from '../utils/vision-ai.js';
import { iconHtml } from './Icons.js';
import { renderModalShell } from './Modal.js';

export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: '外观与主题', icon: 'palette' },
  { id: 'shortcuts', label: '快捷键', icon: 'command' },
  { id: 'notifications', label: '提醒与通知', icon: 'today' },
  { id: 'sync', label: '云同步与存储', icon: 'upload' },
  { id: 'vision', label: 'AI 视觉识别', icon: 'camera' },
  { id: 'backup', label: '数据备份', icon: 'fileText' }
];

function isMacPlatform() {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

export function renderSettingsModal(state) {
  const { backendInfo, driveStatus, runtime } = state;
  const modal = state.modal || {};
  const isMobile = Boolean(state.isMobileViewport);
  const validSectionIds = SETTINGS_SECTIONS.map((s) => s.id);
  const activeSection = validSectionIds.includes(modal.section) ? modal.section : 'appearance';
  const activeSectionMeta = SETTINGS_SECTIONS.find((s) => s.id === activeSection) || SETTINGS_SECTIONS[0];
  const activeTheme = normalizeThemeId(state.theme);
  const visionCfg = loadVisionConfig();
  const visionReady = isVisionConfigured(visionCfg);
  const builtInClientId = getDefaultGoogleClientId();
  const usingBuiltInClientId = Boolean(builtInClientId) && !hasCustomGoogleClientId();
  const isMac = isMacPlatform();
  const ds = driveStatus || {
    configured: false,
    authorized: false,
    pendingCount: 0,
    syncing: false,
    lastSyncAt: null,
    lastError: null,
    conflicts: []
  };
  const np = { ...DEFAULT_NOTIFICATION_PREFS, ...(state.notificationPrefs || {}) };
  const rt = runtime || { platform: 'web', label: 'Web / PWA 浏览器', isNative: false, isDesktop: false, isMobile: false };

  const conflictCount = Array.isArray(ds.conflicts) ? ds.conflicts.length : 0;
  const driveBadgeClass = ds.lastError
    ? 'lab-badge--danger'
    : !ds.syncing && conflictCount > 0
      ? 'lab-badge--amber'
      : 'lab-badge--neutral';

  const driveBadgeLabel = ds.syncing
    ? '正在同步…'
    : conflictCount > 0
      ? `存在 ${conflictCount} 个冲突副本`
      : ds.authorized
        ? '已连接'
        : ds.configured
          ? '未连接'
          : '未配置';

  const permBadgeClass =
    state.notificationPermission === 'granted'
      ? 'lab-badge--neutral'
      : state.notificationPermission === 'denied'
        ? 'lab-badge--danger'
        : 'lab-badge--neutral';
  const permBadgeText =
    state.notificationPermission === 'granted'
      ? '系统通知已开启'
      : state.notificationPermission === 'denied'
        ? '通知权限被拒绝'
        : state.notificationPermission === 'unsupported'
          ? '当前浏览器受限'
          : '待申请通知权限';

  const desktopSectionHtml =
    backendInfo.backend === 'tauri-fs'
      ? `
        <div style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--lab-border);">
          <div class="lab-label-sm">本地数据目录</div>
          <div class="lab-text-xs lab-mono" style="margin-top: 4px; word-break: break-all;">
            ${escapeHtml(state.desktopDataDir || backendInfo.dataDir || '默认应用数据目录')}
          </div>
          <div class="lab-btn-row lab-wrap" style="margin-top: 8px;">
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="pick-desktop-data-dir">选择本地同步目录</button>
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="refresh-desktop-disk">重新读取磁盘数据</button>
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="copy-mcp-config">复制桌面 AI 连接配置</button>
          </div>
          ${
            state.mcpConfigSnippet
              ? `<details style="margin-top: 8px;">
                  <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">查看桌面 AI 连接配置</summary>
                  <pre class="lab-mono lab-text-xs" style="margin-top: 8px; padding: 8px; background: var(--lab-surface); border: 1px solid var(--lab-border); border-radius: 8px; overflow-x: auto;">${escapeHtml(state.mcpConfigSnippet)}</pre>
                </details>`
              : ''
          }
        </div>
      `
      : rt.platform === 'capacitor'
        ? `<p class="lab-help-text" style="margin-top: 8px;">数据自动保存在应用私有目录，清理浏览器缓存不会丢失。</p>`
        : `<p class="lab-help-text" style="margin-top: 8px;">数据保存在当前浏览器本地存储，可配合备份或云盘同步迁移。</p>`;

  const conflictsHtml =
    ds.conflicts && ds.conflicts.length > 0
      ? `
        <div class="lab-tip-callout" style="margin-top: 8px;">
          <div class="lab-tip-body">
            <strong>检测到 ${ds.conflicts.length} 个云端冲突副本（未覆盖主数据）：</strong>
            ${ds.conflicts
              .map(
                (c) =>
                  `<div class="lab-text-xs lab-mono" style="margin-top: 4px;">${escapeHtml(c.conflictFilename)} (原文件 ${escapeHtml(c.filename)} 远端于 ${escapeHtml(formatIsoShort(c.remoteModifiedTime))} 修改)</div>`
              )
              .join('')}
            <div class="lab-btn-row" style="margin-top: 8px;">
              <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="drive-archive-conflicts">全部归档至 _conflict_archive</button>
            </div>
          </div>
        </div>
      `
      : '';

  const appearancePanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-row-between lab-wrap">
        <div class="lab-label-sm">配色主题（共 ${THEME_CATALOG.length} 套）</div>
        <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="toggle-theme">明暗快切</button>
      </div>
      <div class="lab-theme-grid">
        ${THEME_CATALOG.map(
          (t) => `
            <button
              type="button"
              class="lab-theme-card ${activeTheme === t.id ? 'is-active' : ''}"
              data-action="select-theme"
              data-theme-id="${escapeHtml(t.id)}"
            >
              <div class="lab-theme-swatches" aria-hidden="true">
                ${t.swatches.map((hex) => `<span class="lab-theme-swatch" style="background: ${hex};"></span>`).join('')}
              </div>
              <div class="lab-row-between" style="width: 100%; gap: 8px;">
                <span class="lab-text-strong lab-text-sm">${escapeHtml(t.name)}</span>
                ${
                  activeTheme === t.id
                    ? `<span class="lab-badge lab-badge--sage">当前</span>`
                    : `<span class="lab-badge lab-badge--neutral">${t.scheme === 'dark' ? '深色' : '浅色'}</span>`
                }
              </div>
              <div class="lab-text-xs lab-text-muted" style="text-align: left;">${escapeHtml(t.subtitle)}</div>
            </button>
          `
        ).join('')}
      </div>
    </div>
  `;

  const shortcutsCfg = state.shortcuts || {};
  const recordingId = modal.recordingShortcutId || '';
  const shortcutsPanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-row-between lab-wrap">
        <div class="lab-label-sm">键盘快捷键（仅桌面端生效，自动存本机）</div>
        <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="shortcut-reset-all">恢复默认</button>
      </div>
      <div class="lab-shortcut-list">
        ${DEFAULT_SHORTCUTS.map((item) => {
          const entry = shortcutsCfg[item.id] || { combo: item.defaultCombo, enabled: true };
          const isRecording = recordingId === item.id;
          return `
            <div class="lab-shortcut-row ${entry.enabled ? '' : 'is-disabled'}">
              <label class="lab-row-inline" style="gap: 8px; min-width: 0; flex: 1; cursor: pointer;">
                <input
                  type="checkbox"
                  data-action="shortcut-toggle"
                  data-shortcut-id="${escapeHtml(item.id)}"
                  ${entry.enabled ? 'checked' : ''}
                />
                <span class="lab-text-sm lab-text-strong">${escapeHtml(item.label)}</span>
              </label>
              <div class="lab-row-inline" style="gap: 8px; flex-shrink: 0;">
                ${
                  isRecording
                    ? `<button type="button" class="lab-shortcut-key-btn is-recording" data-action="shortcut-cancel-record">请按下按键…</button>
                       <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="shortcut-cancel-record">取消</button>`
                    : `<button
                         type="button"
                         class="lab-shortcut-key-btn lab-mono"
                         data-action="shortcut-record"
                         data-shortcut-id="${escapeHtml(item.id)}"
                         title="点击录制新快捷键"
                       >${escapeHtml(formatShortcutLabel(entry.combo, isMac))}</button>`
                }
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  const notificationsPanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-row-between lab-wrap">
        <div class="lab-label-sm">系统级提醒与动物巡检闹钟</div>
        <span class="lab-badge ${permBadgeClass}">${escapeHtml(permBadgeText)}</span>
      </div>
      <form class="lab-stack-sm" data-form="save-notification-prefs">
        <label class="lab-row-inline lab-text-sm">
          <input type="checkbox" name="timerAlerts" ${np.timerAlerts ? 'checked' : ''} />
          <span>实验步骤倒计时结束闹钟</span>
        </label>
        <label class="lab-row-inline lab-text-sm">
          <input type="checkbox" name="cageAlerts" ${np.cageAlerts ? 'checked' : ''} />
          <span>动物笼位每日定时检查提醒</span>
        </label>
        <label class="lab-row-inline lab-text-sm">
          <span>每日提醒时间：</span>
          <input type="time" name="cageReminderTime" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(np.cageReminderTime || '09:00')}" required />
        </label>
        <div class="lab-btn-row lab-wrap" style="margin-top: 8px;">
          <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存提醒设置</button>
          <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="request-notif-permission">申请通知权限</button>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="send-test-notif">发送测试通知</button>
        </div>
      </form>
    </div>
  `;

  const showResetBuiltIn = Boolean(builtInClientId) && hasCustomGoogleCredentials();
  const credFormHtml = `
    <form class="lab-stack-xs" style="margin-top: 8px;" data-form="save-google-client-id">
      <div class="lab-row-inline lab-wrap">
        <input
          type="text"
          name="clientId"
          class="lab-input"
          style="flex: 2; min-width: 200px;"
          value="${escapeHtml(state.googleClientId || '')}"
          placeholder="Google OAuth Client ID (如 xxx.apps.googleusercontent.com)"
        />
        <input
          type="password"
          name="clientSecret"
          class="lab-input"
          style="flex: 1; min-width: 160px;"
          value="${escapeHtml(state.googleClientSecret || '')}"
          placeholder="可选：桌面端 Client Secret"
        />
        <button type="submit" class="lab-btn lab-btn--secondary">保存 OAuth 凭据</button>
        ${
          showResetBuiltIn
            ? `<button type="button" class="lab-btn lab-btn--ghost" data-action="drive-reset-credentials">恢复内置凭据</button>`
            : ''
        }
      </div>
    </form>
  `;
  const connectBtnsHtml = `
    <div class="lab-btn-row lab-wrap" style="margin-top: 8px;">
      ${
        !ds.authorized
          ? `<button type="button" class="lab-btn lab-btn--primary" data-action="drive-connect" ${!ds.configured ? 'title="请先填写并保存 Client ID"' : ''}>连接并授权 Google Drive</button>`
          : `<button type="button" class="lab-btn lab-btn--primary" data-action="drive-sync-now" ${ds.syncing ? 'disabled' : ''}>立即同步${ds.pendingCount ? ` (${ds.pendingCount} 待同步)` : ''}</button>
             <button type="button" class="lab-btn lab-btn--secondary" data-action="drive-disconnect">断开授权</button>`
      }
    </div>
  `;

  const syncPanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div class="lab-label-sm">Google Drive 同步</div>
          <span class="lab-badge ${driveBadgeClass}">${escapeHtml(driveBadgeLabel)}</span>
        </div>
        ${usingBuiltInClientId ? connectBtnsHtml : `${credFormHtml}${connectBtnsHtml}`}
        ${
          rt.platform === 'capacitor'
            ? (() => {
                const build = state.androidBuildInfo || null;
                const compiledSchemes = String(build?.oauthSchemes || 'com.labassistant.app')
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                const expectedScheme = state.googleClientId
                  ? deriveAndroidRedirectUri(state.googleClientId).split(':')[0]
                  : '';
                const schemeMismatch =
                  Boolean(state.googleClientId) &&
                  !state.googleClientSecret &&
                  expectedScheme &&
                  !compiledSchemes.includes(expectedScheme);
                const pendingActive = hasPendingPkceSession();
                if (!schemeMismatch && !pendingActive) {
                  return '';
                }
                return `
                  ${
                    schemeMismatch
                      ? `<div class="lab-tip-callout" style="margin-top: 8px;">
                          <div class="lab-tip-body">
                            <strong>检测到当前 Client ID 与 APK 内置回调协议不一致：</strong>
                            你填入的 <code>${escapeHtml(expectedScheme)}</code> 未写入本安装包，导致授权后无法自动跳回。请确认使用匹配的最新版正式签名 APK，或在上方第 2 格补填<strong>桌面端 Client Secret</strong> 走本地 <code>127.0.0.1</code> 回环授权。
                          </div>
                        </div>`
                      : ''
                  }
                  <form class="lab-stack-xs" style="margin-top: 8px;" data-form="android-oauth-manual-callback">
                    <div class="lab-row-inline lab-wrap">
                      <input
                        type="text"
                        name="callbackUrl"
                        class="lab-input lab-mono"
                        style="flex: 1; min-width: 200px;"
                        placeholder="粘贴 com.googleusercontent.apps....:/oauth2redirect?code=... 完整链接"
                      />
                      <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">完成授权</button>
                    </div>
                  </form>
                `;
              })()
            : ''
        }
        ${
          ds.lastSyncAt
            ? `<div class="lab-text-xs lab-text-muted" style="margin-top: 8px;">上次同步：${escapeHtml(formatIsoShort(ds.lastSyncAt))}</div>`
            : ''
        }
        ${
          ds.lastError
            ? `<div class="lab-text-xs lab-text-danger" style="margin-top: 8px;">同步提示：${escapeHtml(ds.lastError)}</div>`
            : ''
        }
        ${conflictsHtml}
      </div>

      <div class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-label-sm">当前运行环境：${escapeHtml(rt.label)}</div>
            <div class="lab-text-strong">${escapeHtml(backendInfo.label)}</div>
          </div>
          <span class="lab-badge ${backendInfo.persistent ? 'lab-badge--neutral' : 'lab-badge--amber'}">
            ${backendInfo.persistent ? '离线持久化已就绪' : '临时内存会话'}
          </span>
        </div>
        ${desktopSectionHtml}
      </div>

      ${
        rt.platform === 'capacitor'
          ? `
            <div class="lab-inset-box">
              <div class="lab-row-between lab-wrap">
                <div class="lab-label-sm">小米 HyperOS / Android 2×4 今日待办小部件</div>
                <span class="lab-badge lab-badge--neutral">2×4 卡片就绪</span>
              </div>
              <div class="lab-btn-row lab-wrap" style="margin-top: 8px;">
                <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="android-pin-widget">一键添加 2×4 今日待办小部件</button>
                <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="android-open-settings">打开小米省电与自启动设置</button>
              </div>
            </div>
          `
          : ''
      }
    </div>
  `;

  const visionPanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-row-between lab-wrap">
        <div class="lab-label-sm">冻存盒拍照 AI 识别（密钥仅存本机）</div>
        <span class="lab-badge lab-badge--neutral">${visionReady ? '已配置' : '未配置'}</span>
      </div>
      <form class="lab-stack-sm" data-form="save-vision-ai-config">
        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">模型服务商</span>
            <select name="provider" class="lab-input lab-input--sm" data-action="vision-provider-preset">
              ${VISION_PROVIDER_PRESETS.map(
                (p) => `<option value="${escapeHtml(p.id)}" ${visionCfg.provider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
              ).join('')}
            </select>
          </label>
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">模型名称</span>
            <input type="text" name="model" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.model)}" placeholder="gemini-2.5-flash" />
          </label>
        </div>
        <div class="lab-grid-2">
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">接口 Base URL</span>
            <input type="text" name="baseUrl" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.baseUrl)}" />
          </label>
          <label class="lab-field">
            <span class="lab-text-xs lab-text-muted">API Key（仅存本机）</span>
            <input type="password" name="apiKey" class="lab-input lab-input--sm lab-mono" value="${escapeHtml(visionCfg.apiKey)}" placeholder="填入您的视觉模型 Key" autocomplete="off" />
          </label>
        </div>
        <div class="lab-btn-row lab-wrap">
          <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存视觉识别配置</button>
          ${
            visionReady
              ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="clear-vision-ai-config">清除本机密钥</button>`
              : ''
          }
        </div>
      </form>
    </div>
  `;

  const backupPanelHtml = `
    <div class="lab-stack-md">
      <div class="lab-label-sm">数据备份与恢复</div>
      <div class="lab-btn-row lab-wrap">
        <button type="button" class="lab-btn lab-btn--primary" data-action="export-backup">导出完整 JSON 备份</button>
        <label class="lab-btn lab-btn--secondary lab-file-label">
          导入 JSON 恢复
          <input type="file" accept="application/json,.json" data-action="import-backup" class="lab-sr-only" />
        </label>
        <button type="button" class="lab-btn lab-btn--danger-soft" data-action="open-clear-all-modal">清空全部本地数据</button>
      </div>
      ${
        modal.confirmClearAll
          ? `<div class="lab-inline-confirm">
              <span class="lab-text-sm"><strong>确认永久清空当前设备的全部本地数据？</strong>（不含已同步云端数据，此操作不可撤销）</span>
              <div class="lab-btn-row-tight">
                <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cancel-clear-all-inline">取消</button>
                <button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="confirm-clear-all-submit">确认全部清空</button>
              </div>
            </div>`
          : ''
      }
    </div>
  `;

  const panels = {
    appearance: appearancePanelHtml,
    shortcuts: shortcutsPanelHtml,
    notifications: notificationsPanelHtml,
    sync: syncPanelHtml,
    vision: visionPanelHtml,
    backup: backupPanelHtml
  };
  const activePanelHtml = panels[activeSection] || appearancePanelHtml;

  const privacyHref =
    typeof window !== 'undefined' &&
    (window.location?.protocol === 'http:' || window.location?.protocol === 'https:') &&
    !state.runtime?.isNative
      ? './privacy.html'
      : 'https://ruihw.github.io/lab-assistant/privacy.html';
  const aboutFootHtml = `
    <div class="lab-settings-about-foot">
      <span>Lab Assistant</span>
      <div class="lab-settings-about-links">
        <a href="${privacyHref}" target="_blank" rel="noopener noreferrer">隐私政策</a>
        <span aria-hidden="true">·</span>
        <a href="https://github.com/RuiHW/lab-assistant" target="_blank" rel="noopener noreferrer">GitHub</a>
      </div>
    </div>
  `;

  let bodyHtml = '';
  if (isMobile) {
    if (!modal.mobileDetail) {
      bodyHtml = `
        <div class="lab-settings-mobile-list">
          ${SETTINGS_SECTIONS.map(
            (sec) => `
              <button
                type="button"
                class="lab-settings-mobile-row"
                data-action="settings-select-section"
                data-section="${escapeHtml(sec.id)}"
              >
                <span class="lab-settings-row-icon">${iconHtml(sec.icon, 'w-4 h-4')}</span>
                <span class="lab-settings-row-label">${escapeHtml(sec.label)}</span>
                <span class="lab-settings-row-arrow">${iconHtml('chevronRight', 'w-4 h-4')}</span>
              </button>
            `
          ).join('')}
          ${aboutFootHtml}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="lab-settings-mobile-detail">
          <div class="lab-settings-mobile-head">
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="settings-mobile-back">
              ${iconHtml('arrowLeft', 'w-3 h-3')}
              <span>返回设置</span>
            </button>
            <span class="lab-text-strong lab-text-base">${escapeHtml(activeSectionMeta.label)}</span>
          </div>
          <div class="lab-settings-pane">${activePanelHtml}</div>
        </div>
      `;
    }
  } else {
    bodyHtml = `
      <div class="lab-settings-shell">
        <nav class="lab-settings-nav" aria-label="设置分类">
          <div class="lab-settings-nav-items">
            ${SETTINGS_SECTIONS.map(
              (sec) => `
                <button
                  type="button"
                  class="lab-settings-nav-item ${activeSection === sec.id ? 'is-active' : ''}"
                  data-action="settings-select-section"
                  data-section="${escapeHtml(sec.id)}"
                >
                  ${iconHtml(sec.icon, 'w-4 h-4')}
                  <span>${escapeHtml(sec.label)}</span>
                </button>
              `
            ).join('')}
          </div>
          ${aboutFootHtml}
        </nav>
        <div class="lab-settings-pane">${activePanelHtml}</div>
      </div>
    `;
  }

  return renderModalShell({
    title: '设置',
    size: 'settings',
    bodyNoPadding: true,
    bodyHtml,
    footerHtml: ''
  });
}
