export function getTauriInvoke(win = typeof window !== 'undefined' ? window : null) {
  try {
    if (!win) return null;
    if (typeof win.__TAURI__?.core?.invoke === 'function') {
      return win.__TAURI__.core.invoke.bind(win.__TAURI__.core);
    }
    if (typeof win.__TAURI_INTERNALS__?.invoke === 'function') {
      return win.__TAURI_INTERNALS__.invoke.bind(win.__TAURI_INTERNALS__);
    }
  } catch (_err) {
    // Ignore restricted window access
  }
  return null;
}

export function getCapacitorPlugins(win = typeof window !== 'undefined' ? window : null) {
  try {
    return win?.Capacitor?.Plugins || null;
  } catch (_err) {
    return null;
  }
}

export function detectRuntime(win = typeof window !== 'undefined' ? window : null) {
  try {
    if (win && (getTauriInvoke(win) || win.__TAURI__ || win.__TAURI_INTERNALS__)) {
      return {
        platform: 'tauri',
        label: '桌面客户端 (Win / Mac)',
        isNative: true,
        isDesktop: true,
        isMobile: false
      };
    }
    if (win && (win.Capacitor?.isNativePlatform?.() || win.Capacitor?.Plugins?.Filesystem)) {
      return {
        platform: 'capacitor',
        label: 'Android 原生应用',
        isNative: true,
        isDesktop: false,
        isMobile: true
      };
    }
  } catch (_err) {
    // Fallback to web
  }
  return {
    platform: 'web',
    label: 'Web / PWA 浏览器',
    isNative: false,
    isDesktop: false,
    isMobile: false
  };
}

export function bytesToBase64(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput || []);
  if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x2000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64Str) {
  const clean = String(base64Str || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
