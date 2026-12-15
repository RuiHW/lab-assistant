import { getCapacitorPlugins, getTauriInvoke } from './runtime.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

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
  const u = new URL(rawUrl);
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
    throw new Error(data.error_description || data.error || `刷新令牌失败 (${res.status})`);
  }
  return {
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in || 3600),
    refreshToken: data.refresh_token || refreshToken
  };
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
    const AppPlugin = plugins?.App;
    const BrowserPlugin = plugins?.Browser;
    if (!AppPlugin?.addListener || !BrowserPlugin?.open) {
      throw new Error('缺少 Capacitor App / Browser 插件，无法唤起原生登录');
    }
    const redirectUri = deriveAndroidRedirectUri(clientId, customAndroidScheme);
    const authUrl = buildGoogleAuthUrl({
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge
    });

    const callback = await new Promise((resolve, reject) => {
      let handle = null;
      const timer = setTimeout(() => {
        try {
          handle?.remove?.();
        } catch (_e) {}
        reject(new Error('Google 登录超时，请重试'));
      }, timeoutMs);

      Promise.resolve(
        AppPlugin.addListener('appUrlOpen', (event) => {
          try {
            const url = event?.url || '';
            if (!url.includes('oauth2redirect')) return;
            const parsed = parseOAuthCallbackUrl(url);
            clearTimeout(timer);
            handle?.remove?.();
            try {
              BrowserPlugin.close?.();
            } catch (_e) {}
            resolve(parsed);
          } catch (err) {
            clearTimeout(timer);
            handle?.remove?.();
            reject(err);
          }
        })
      ).then((listenerHandle) => {
        handle = listenerHandle;
        void BrowserPlugin.open({ url: authUrl });
      }).catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    if (callback.state !== state || !callback.code) {
      throw new Error('Android OAuth 状态校验失败');
    }

    return exchangeAuthCodeForToken({
      clientId,
      clientSecret: '',
      code: callback.code,
      codeVerifier,
      redirectUri,
      fetchImpl
    });
  }

  throw new Error('PKCE 仅用于桌面客户端 (Tauri) 与 Android 原生端');
}
