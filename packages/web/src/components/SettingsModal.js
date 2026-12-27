import { DEFAULT_NOTIFICATION_PREFS } from '../platform/notifications.js';
import { deriveAndroidRedirectUri, hasPendingPkceSession } from '../platform/oauth-pkce.js';
import { getDefaultGoogleClientId, hasCustomGoogleClientId } from '../storage/google-drive.js';
import { escapeHtml, formatIsoShort } from '../utils/dom.js';
import { THEME_CATALOG, normalizeThemeId } from '../utils/themes.js';
import { VISION_PROVIDER_PRESETS, isVisionConfigured, loadVisionConfig } from '../utils/vision-ai.js';
import { renderModalShell } from './Modal.js';

export function renderSettingsModal(state) {
  const { backendInfo, driveStatus, runtime } = state;
  const activeTheme = normalizeThemeId(state.theme);
  const visionCfg = loadVisionConfig();
  const visionReady = isVisionConfigured(visionCfg);
  const builtInClientId = getDefaultGoogleClientId();
  const usingBuiltInClientId = Boolean(builtInClientId) && !hasCustomGoogleClientId();
  const privacyHref =
    typeof window !== 'undefined' &&
    (window.location?.protocol === 'http:' || window.location?.protocol === 'https:') &&
    !runtime?.isNative
      ? './privacy.html'
      : 'https://ruihw.github.io/lab-assistant/privacy.html';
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

  const driveBadgeClass = ds.authorized
    ? 'lab-badge--neutral'
    : ds.configured
      ? 'lab-badge--amber'
      : 'lab-badge--neutral';

  const driveBadgeLabel = ds.authorized
    ? ds.syncing
      ? '正在同步…'
      : '已连接 · 5s 自动防抖同步'
    : usingBuiltInClientId
      ? '内置凭据已就绪 · 点击即登'
      : ds.configured
        ? '已配置 Client ID · 待授权'
        : '未配置 Client ID · 纯本地离线';

  const oauthModeLabel =
    rt.platform === 'tauri'
      ? '桌面浏览器安全登录'
      : rt.platform === 'capacitor'
        ? state.googleClientSecret
          ? 'Android 本地安全登录'
          : 'Android Chrome 安全登录'
        : '网页安全登录';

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
        <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--lab-border);">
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
        : `<p class="lab-help-text" style="margin-top: 8px;">数据保存在当前浏览器本地存储，可配合下方备份或云盘同步迁移。</p>`;

  const conflictsHtml =
    ds.conflicts && ds.conflicts.length > 0
      ? `
        <div class="lab-tip-callout" style="margin-top: 8px;">
          <div class="lab-tip-body">
            <strong>检测到 ${ds.conflicts.length} 个云端并发冲突副本（未静默覆盖）：</strong>
            ${ds.conflicts
              .map(
                (c) =>
                  `<div class="lab-text-xs lab-mono" style="margin-top: 4px;">${escapeHtml(c.conflictFilename)} (原文件 ${escapeHtml(c.filename)} 远端于 ${escapeHtml(formatIsoShort(c.remoteModifiedTime))} 修改)</div>`
              )
              .join('')}
          </div>
        </div>
      `
      : '';

  const bodyHtml = `
    <div class="lab-stack-md">
      <section class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-label-sm">界面配色主题（共 ${THEME_CATALOG.length} 套）</div>
            <div class="lab-text-xs lab-text-muted">默认「同济蓝白」，切换后即时生效并自动记住，同步驱动所有图表深浅色。</div>
          </div>
          <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="toggle-theme">明暗快切</button>
        </div>
        <div class="lab-theme-pill-row">
          ${THEME_CATALOG.map(
            (t) => `
              <button
                type="button"
                class="lab-theme-pill ${activeTheme === t.id ? 'is-active' : ''}"
                data-action="select-theme"
                data-theme-id="${escapeHtml(t.id)}"
              >
                <span class="lab-theme-dot" style="background: ${t.swatches[2]};"></span>
                <span>${escapeHtml(t.name)}</span>
              </button>
            `
          ).join('')}
        </div>
      </section>

      <section class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-label-sm">冻存盒拍照 AI 识别配置（自填密钥 · 仅存本机）</div>
            <div class="lab-text-xs lab-text-muted">支持 Gemini / 通义千问 VL / OpenAI 兼容接口；密钥仅保存在当前设备，绝不上传云盘或导出备份。</div>
          </div>
          <span class="lab-badge lab-badge--neutral">${visionReady ? '已配置' : '未配置（离线快录可用）'}</span>
        </div>
        <form class="lab-stack-xs" style="margin-top: 8px;" data-form="save-vision-ai-config">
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
          <div class="lab-btn-row lab-wrap" style="margin-top: 4px;">
            <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存视觉识别配置</button>
            ${
              visionReady
                ? `<button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="clear-vision-ai-config">清除本机密钥</button>`
                : ''
            }
          </div>
        </form>
      </section>

      <section class="lab-inset-box">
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
      </section>

      <section class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-label-sm">系统级提醒与动物巡检闹钟</div>
            <div class="lab-text-xs lab-text-muted">实验倒计时结束提醒 · 未来 14 天每日笼位到期推送（Android 支持锁屏响铃）</div>
          </div>
          <span class="lab-badge ${permBadgeClass}">${escapeHtml(permBadgeText)}</span>
        </div>

        <form class="lab-stack-sm" style="margin-top: 8px;" data-form="save-notification-prefs">
          <div class="lab-row-inline lab-wrap" style="gap: 16px;">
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
          </div>
          <div class="lab-btn-row lab-wrap">
            <button type="submit" class="lab-btn lab-btn--primary lab-btn--sm">保存提醒设置</button>
            <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="request-notif-permission">申请通知权限</button>
            <button type="button" class="lab-btn lab-btn--ghost lab-btn--sm" data-action="send-test-notif">发送测试通知</button>
          </div>
        </form>
      </section>

      <section class="lab-inset-box">
        <div class="lab-row-between lab-wrap">
          <div>
            <div class="lab-label-sm">Google Drive 多端分片同步 (/LabAssistant)</div>
            <div class="lab-text-xs lab-text-muted">方式：${escapeHtml(oauthModeLabel)} · 最小权限 <code>drive.file</code> · 5 秒防抖</div>
          </div>
          <span class="lab-badge ${driveBadgeClass}">${escapeHtml(driveBadgeLabel)}</span>
        </div>

        ${(() => {
          const credFormHtml = `
            <form class="lab-stack-xs" style="margin-top: 8px;" data-form="save-google-client-id">
              <div class="lab-row-inline lab-wrap">
                <input
                  type="text"
                  name="clientId"
                  class="lab-input"
                  style="flex: 2; min-width: 220px;"
                  value="${escapeHtml(state.googleClientId || '')}"
                  placeholder="Google OAuth Client ID (如 xxx.apps.googleusercontent.com)"
                />
                <input
                  type="password"
                  name="clientSecret"
                  class="lab-input"
                  style="flex: 1; min-width: 170px;"
                  value="${escapeHtml(state.googleClientSecret || '')}"
                  placeholder="可选：桌面端 Client Secret (用回环可免 Scheme)"
                />
                <button type="submit" class="lab-btn lab-btn--secondary">保存 OAuth 凭据</button>
              </div>
            </form>
          `;
          const connectBtnsHtml = `
            <div class="lab-btn-row" style="margin-top: 8px;">
              ${
                !ds.authorized
                  ? `<button type="button" class="lab-btn lab-btn--primary" data-action="drive-connect" ${!ds.configured ? 'title="请先填写并保存 Client ID"' : ''}>连接并授权 Google Drive</button>`
                  : `<button type="button" class="lab-btn lab-btn--primary" data-action="drive-sync-now" ${ds.syncing ? 'disabled' : ''}>立即全量双向同步${ds.pendingCount ? ` (${ds.pendingCount} 待推)` : ''}</button>
                     <button type="button" class="lab-btn lab-btn--secondary" data-action="drive-disconnect">断开授权</button>`
              }
            </div>
          `;
          if (usingBuiltInClientId) {
            return `
              ${connectBtnsHtml}
              <details style="margin-top: 8px;">
                <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">高级：自定义 / 覆盖内置 OAuth Client ID（当前已自动内置，免填写）</summary>
                ${credFormHtml}
              </details>
            `;
          }
          return `${credFormHtml}${connectBtnsHtml}`;
        })()}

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
                return `
                  <div class="lab-text-xs lab-text-muted" style="margin-top: 8px;">
                    ${
                      build?.versionName
                        ? `APK 版本：<code>v${escapeHtml(build.versionName)} (code ${escapeHtml(String(build.versionCode || ''))})</code> · `
                        : ''
                    }内置回调协议：<code>${escapeHtml(compiledSchemes.join(', '))}</code>
                  </div>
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
                  <details style="margin-top: 8px;" ${pendingActive ? 'open' : ''}>
                    <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">
                      ${pendingActive ? '若浏览器未自动跳回，点此粘贴回调链接完成授权' : 'Android 授权失败排查 / 手动完成回调'}
                    </summary>
                    <form class="lab-stack-xs" style="margin-top: 8px;" data-form="android-oauth-manual-callback">
                      <div class="lab-row-inline lab-wrap">
                        <input
                          type="text"
                          name="callbackUrl"
                          class="lab-input lab-mono"
                          style="flex: 1; min-width: 220px;"
                          placeholder="粘贴 com.googleusercontent.apps....:/oauth2redirect?code=... 完整链接"
                        />
                        <button type="submit" class="lab-btn lab-btn--secondary lab-btn--sm">完成授权</button>
                      </div>
                      <div class="lab-text-xs lab-text-muted">推荐将手机默认浏览器设为 Chrome，并在 Google Cloud Android 客户端高级设置中勾选「Enable custom URI scheme」。</div>
                    </form>
                  </details>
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

        <details style="margin-top: 8px;">
          <summary class="lab-text-xs lab-text-sage" style="cursor: pointer; font-weight: 600;">查看 Google Cloud 三端 Client ID 配置向导 & 胶图隐私边界</summary>
          <ol class="lab-text-xs lab-text-muted" style="padding-left: 16px; margin: 8px 0 0; line-height: 1.6;">
            <li>在 Google Cloud Console 启用 <strong>Google Drive API</strong>，作用域添加 <code>https://www.googleapis.com/auth/drive.file</code>。</li>
            <li><strong>Web / PWA</strong>：创建「Web 应用」OAuth 客户端 ID；<strong>Windows / Mac 桌面直连</strong>：创建「桌面应用」OAuth 客户端（填 Client ID + Secret）或直连本地同步盘；<strong>Android APK</strong>：创建「Android」OAuth 客户端（包名 <code>com.labassistant.app</code>，并勾选 <em>Enable custom URI scheme</em>），或填写桌面端凭据走 <code>127.0.0.1</code> 回环。</li>
            <li><strong>原图与测序安全边界</strong>：胶图原始照片默认仅存本地存储；CRISPR 原始 <code>.bam</code>/<code>.fastq</code>/<code>.seq</code> 文件绝不上传云盘。</li>
          </ol>
        </details>
        <div class="lab-text-xs lab-text-muted" style="margin-top: 8px;">
          数据与最小权限说明：<a href="${escapeHtml(privacyHref)}" target="_blank" rel="noopener noreferrer" style="color: var(--lab-sage); text-decoration: none;">隐私政策 / Privacy Policy</a>
        </div>
      </section>

      ${
        rt.platform === 'capacitor'
          ? `
            <section class="lab-inset-box">
              <div class="lab-row-between lab-wrap">
                <div>
                  <div class="lab-label-sm">小米 HyperOS / Android 2×4 今日待办桌面小部件</div>
                  <div class="lab-text-xs lab-text-muted">无需打开 App，在手机桌面实时查看今日实验步骤、运行中倒计时及逾期/今日巡检笼位（支持系统深色模式，跨日零点自动离线刷新）。</div>
                </div>
                <span class="lab-badge lab-badge--neutral">2×4 卡片就绪</span>
              </div>
              <div class="lab-btn-row lab-wrap" style="margin-top: 8px;">
                <button type="button" class="lab-btn lab-btn--primary lab-btn--sm" data-action="android-pin-widget">一键添加 2×4 今日待办小部件</button>
                <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="android-open-settings">打开小米省电与自启动设置</button>
              </div>
              <div class="lab-text-xs lab-text-muted" style="margin-top: 8px; line-height: 1.5;">
                <strong>小米手机建议配置：</strong>1）桌面双指捏合 → 添加小组件 → 搜索「湿实验助手 · 今日待办 (4×2)」；2）点击上方「打开小米省电与自启动设置」，开启<strong>自启动</strong>并将<strong>省电策略</strong>设为<strong>无限制</strong>，可避免后台跳转授权或桌面定时刷新被 HyperOS 冻结。
              </div>
            </section>
          `
          : ''
      }

      <section class="lab-inset-box">
        <div class="lab-label-sm">数据备份与恢复</div>
        <div class="lab-btn-row" style="margin-top: 8px;">
          <button type="button" class="lab-btn lab-btn--primary" data-action="export-backup">导出完整 JSON 备份</button>
          <label class="lab-btn lab-btn--secondary lab-file-label">
            导入 JSON 恢复
            <input type="file" accept="application/json,.json" data-action="import-backup" class="lab-sr-only" />
          </label>
          <button type="button" class="lab-btn lab-btn--danger-soft" data-action="open-clear-all-modal">清空全部本地数据</button>
        </div>
        ${
          state.modal?.confirmClearAll
            ? `<div class="lab-inline-confirm" style="margin-top: 16px;">
                <span class="lab-text-sm"><strong>确认永久清空当前设备的全部本地数据？</strong>（不含已同步云端数据，此操作不可撤销）</span>
                <div class="lab-btn-row-tight">
                  <button type="button" class="lab-btn lab-btn--secondary lab-btn--sm" data-action="cancel-clear-all-inline">取消</button>
                  <button type="button" class="lab-btn lab-btn--danger-soft lab-btn--sm" data-action="confirm-clear-all-submit">确认全部清空</button>
                </div>
              </div>`
            : ''
        }
      </section>
    </div>
  `;

  return renderModalShell({
    title: '存储、系统提醒、Google Drive 同步与备份',
    subtitle: `${rt.label} · 存储、提醒、云盘同步与备份`,
    size: 'lg',
    bodyHtml,
    footerHtml: `<button type="button" class="lab-btn lab-btn--secondary" data-action="close-modal">完成</button>`
  });
}
