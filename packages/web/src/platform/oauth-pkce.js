import { getCapacitorPlugins, getTauriInvoke } from './runtime.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const LS_PENDING_PKCE_KEY = 'lab_google_pkce_pending';
let memoryPendingPkce = null;

function readStorage(key) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch (_e) {}
  return memoryPendingPkce;
}

function writeStorage(key, val) {
  memoryPendingPkce = val || null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (val) window.localStorage.setItem(key, val);
      else window.localStorage.removeItem(key);
    }
  } catch (_e) {}
}

export function savePendingPkceSession(session) {
  if (!session || typeof session !== 'object') return;
  writeStorage(
    LS_PENDING_PKCE_KEY,
    JSON.stringify({
      ...session,
      createdAt: session.createdAt || Date.now()
    })
  );
}

export function loadPendingPkceSession(maxAgeMs = 15 * 60 * 1000) {
  const raw = readStorage(LS_PENDING_PKCE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.state || !parsed?.codeVerifier || !parsed?.redirectUri || !parsed?.clientId) {
      return null;
    }
    if (maxAgeMs > 0 && parsed.createdAt && Date.now() - Number(parsed.createdAt) > maxAgeMs) {
      clearPendingPkceSession();
      return null;
    }
    return parsed;
  } catch (_e) {
    return null;
  }
}

export function clearPendingPkceSession() {
  writeStorage(LS_PENDING_PKCE_KEY, '');
}

export function hasPendingPkceSession() {
  return Boolean(loadPendingPkceSession());
}

export function base64UrlEncode(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput || []);
  let b64;
  if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
    b64 = Buffer.from(bytes).toString('base64');
  } else {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    b64 = btoa(binary);
  }
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateCodeVerifier(lengthBytes = 32) {
  const bytes = new Uint8Array(lengthBytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < lengthBytes; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return base64UrlEncode(bytes);
}

export async function computeCodeChallenge(verifier) {
  const enc = new TextEncoder().encode(String(verifier || ''));
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hash = await crypto.subtle.digest('SHA-256', enc);
    return base64UrlEncode(new Uint8Array(hash));
  }
  throw new Error('当前环境缺少 crypto.subtle，无法计算 PKCE 挑战值');
}

export function deriveAndroidRedirectUri(clientId, customScheme = '') {
  if (customScheme) {
    return `${customScheme.replace(/:\/+$/, '')}:/oauth2redirect`;
  }
  const clean = String(clientId || '').trim();
  const suffix = '.apps.googleusercontent.com';
  if (clean.toLowerCase().endsWith(suffix)) {
    const prefix = clean.slice(0, -suffix.length);
    return `com.googleusercontent.apps.${prefix}:/oauth2redirect`;
  }
  return 'com.labassistant.app:/oauth2redirect';
}

export function buildGoogleAuthUrl({
  clientId,
  redirectUri,
  scope,
  state,
  codeChallenge,
  prompt = 'consent'
}) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function parseOAuthCallbackUrl(rawUrl) {
  const u = new URL(String(rawUrl || '').trim());
  const error = u.searchParams.get('error');
  if (error) {
    throw new Error(u.searchParams.get('error_description') || `Google OAuth 错误: ${error}`);
  }
  return {
    code: u.searchParams.get('code') || '',
    state: u.searchParams.get('state') || ''
  };
}

export async function exchangeAuthCodeForToken({
  clientId,
  clientSecret = '',
  code,
  codeVerifier,
  redirectUri,
  fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null
}) {
  if (!fetchImpl) throw new Error('缺少 fetch 实现');
  const form = new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });
  if (clientSecret) {
    form.set('client_secret', clientSecret);
  }
  const res = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Token 交换失败 (${res.status})`);
  }
  return {
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in || 3600),
    refreshToken: data.refresh_token || null,
    scope: data.scope || ''
  };
}

export async function completePendingAndroidOAuthCallback(
  rawUrl,
  { fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null } = {}
) {
  const session = loadPendingPkceSession();
  if (!session) {
    throw new Error('未找到待完成的 Android 授权会话（或已超过 15 分钟），请重新点击「连接并授权 Google Drive」');
  }
  const parsed = parseOAuthCallbackUrl(rawUrl);
  if (!parsed.code || parsed.state !== session.state) {
    throw new Error('Android OAuth 状态校验失败或缺少授权码（state mismatch）');
  }
  clearPendingPkceSession();
  const tokenRes = await exchangeAuthCodeForToken({
    clientId: session.clientId,
    clientSecret: session.clientSecret || '',
    code: parsed.code,
    codeVerifier: session.codeVerifier,
    redirectUri: session.redirectUri,
    fetchImpl
  });
  return {
    ...tokenRes,
    clientId: session.clientId,
    clientSecret: session.clientSecret || ''
  };
}

export async function refreshGoogleAccessToken({
  clientId,
  clientSecret = '',
  refreshToken,
  fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null
}) {
  if (!fetchImpl) throw new Error('缺少 fetch 实现');
  const form = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  if (clientSecret) {
    form.set('client_secret', clientSecret);
  }
  const res = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = new Error(data.error_description || data.error || `刷新令牌失败 (${res.status})`);
    err.code = data.error || '';
    err.status = res.status;
    throw err;
  }
  return {
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in || 3600),
    refreshToken: data.refresh_token || refreshToken
  };
}

export function isGoogleTokenRevokedError(err) {
  if (!err) return false;
  if (err.code === 'invalid_grant') return true;
  return /invalid_grant|expired or revoked|revoked/i.test(String(err.message || ''));
}

export async function authorizeNativePkce({
  runtime,
  clientId,
  clientSecret = '',
  scope,
  invoke = getTauriInvoke(),
  plugins = getCapacitorPlugins(),
  fetchImpl = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null,
  customAndroidScheme = '',
  timeoutMs = 180000
}) {
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await computeCodeChallenge(codeVerifier);
  const state = generateCodeVerifier(16);

  if (runtime?.platform === 'tauri') {
    if (!invoke) throw new Error('缺少 Tauri OAuth 回环接口');
    const templateUrl = buildGoogleAuthUrl({
      clientId,
      redirectUri: '__REDIRECT_URI__',
      scope,
      state,
      codeChallenge
    });
    const callback = await invoke('run_google_oauth_loopback', { authUrlTemplate: templateUrl });
    if (!callback || callback.state !== state || !callback.code) {
      throw new Error('桌面端 OAuth 状态校验失败或未收到授权码');
    }
    return exchangeAuthCodeForToken({
      clientId,
      clientSecret,
      code: callback.code,
      codeVerifier,
      redirectUri: callback.redirectUri,
      fetchImpl
    });
  }

  if (runtime?.platform === 'capacitor') {
    const LabAndroid = plugins?.LabAndroid || null;
    const AppPlugin = plugins?.App || null;
    const BrowserPlugin = plugins?.Browser || null;

    // Mode A: Desktop OAuth Client ID + Secret via local 127.0.0.1 loopback on Android
    if (String(clientSecret || '').trim() && typeof LabAndroid?.runLoopbackOAuth === 'function') {
      const templateUrl = buildGoogleAuthUrl({
        clientId,
        redirectUri: '__REDIRECT_URI__',
        scope,
        state,
        codeChallenge
      });
      const callback = await LabAndroid.runLoopbackOAuth({ authUrlTemplate: templateUrl, timeoutMs });
      if (!callback || callback.state !== state || !callback.code) {
        throw new Error('Android 回环 OAuth 状态校验失败或未收到授权码');
      }
      return exchangeAuthCodeForToken({
        clientId,
        clientSecret: String(clientSecret).trim(),
        code: callback.code,
        codeVerifier,
        redirectUri: callback.redirectUri,
        fetchImpl
      });
    }

    // Mode B: Android OAuth Client ID (reversed client ID custom scheme)
    if (typeof LabAndroid?.openOAuthBrowser !== 'function' && (!AppPlugin?.addListener || !BrowserPlugin?.open)) {
      throw new Error('缺少 Capacitor 原生浏览器/回调插件，无法唤起授权');
    }

    const redirectUri = deriveAndroidRedirectUri(clientId, customAndroidScheme);
    const authUrl = buildGoogleAuthUrl({
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge
    });

    // Persist verifier/state BEFORE leaving the app so Xiaomi HyperOS memory kills stay recoverable
    savePendingPkceSession({
      state,
      codeVerifier,
      redirectUri,
      clientId,
      clientSecret: ''
    });

    const tokenRes = await new Promise((resolve, reject) => {
      const handles = [];
      let settled = false;
      const cleanup = () => {
        for (const h of handles) {
          try {
            h?.remove?.();
          } catch (_e) {}
        }
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Google 登录等待超时（若浏览器未自动跳回，请从浏览器地址栏复制回调链接到设置页手动完成）'));
      }, timeoutMs);

      const handleCallbackUrl = async (rawUrl) => {
        const url = String(rawUrl || '');
        if (settled || !url) return;
        if (!url.includes('oauth2redirect') && !url.includes('code=') && !url.includes('error=')) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        try {
          // NOTE: Do NOT call Browser.close() on Android (capacitor-plugins#2610 race bug reopens auth URL!)
          const res = await completePendingAndroidOAuthCallback(url, { fetchImpl });
          resolve(res);
        } catch (err) {
          reject(err);
        }
      };

      const registerTasks = [];
      if (typeof LabAndroid?.addListener === 'function') {
        registerTasks.push(
          Promise.resolve(LabAndroid.addListener('oauthCallback', (ev) => void handleCallbackUrl(ev?.url)))
        );
      }
      if (typeof AppPlugin?.addListener === 'function') {
        registerTasks.push(
          Promise.resolve(AppPlugin.addListener('appUrlOpen', (ev) => void handleCallbackUrl(ev?.url)))
        );
        registerTasks.push(
          Promise.resolve(
            AppPlugin.addListener('appStateChange', async (ev) => {
              if (!ev?.isActive || settled || typeof LabAndroid?.consumePendingOAuthUrl !== 'function') return;
              const pending = await LabAndroid.consumePendingOAuthUrl().catch(() => null);
              if (pending?.url) {
                void handleCallbackUrl(pending.url);
              }
            })
          )
        );
      }

      Promise.all(registerTasks)
        .then(async (registered) => {
          for (const h of registered) {
            if (h) handles.push(h);
          }
          if (typeof LabAndroid?.openOAuthBrowser === 'function') {
            await LabAndroid.openOAuthBrowser({ url: authUrl });
          } else {
            await BrowserPlugin.open({ url: authUrl });
          }
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        });
    });

    return tokenRes;
  }

  throw new Error('PKCE 仅用于桌面客户端 (Tauri) 与 Android 原生端');
}

