import { IndexedDbStorageAdapter } from '../storage/adapter.js';
import { CapacitorFsStorageAdapter } from './capacitor-storage.js';
import { detectRuntime, getCapacitorPlugins, getTauriInvoke } from './runtime.js';
import { TauriFsStorageAdapter } from './tauri-storage.js';

export function createPlatformStorageAdapter({ win = typeof window !== 'undefined' ? window : null } = {}) {
  const runtime = detectRuntime(win);
  if (runtime.platform === 'tauri') {
    const invoke = getTauriInvoke(win);
    if (invoke) {
      return {
        runtime,
        adapter: new TauriFsStorageAdapter({ invoke })
      };
    }
  }
  if (runtime.platform === 'capacitor') {
    const plugins = getCapacitorPlugins(win);
    if (plugins?.Filesystem) {
      return {
        runtime,
        adapter: new CapacitorFsStorageAdapter({ plugins })
      };
    }
  }
  return {
    runtime,
    adapter: new IndexedDbStorageAdapter()
  };
}

export async function requestPersistentWebStorage(nav = typeof navigator !== 'undefined' ? navigator : null) {
  try {
    if (nav?.storage?.persist) {
      return await nav.storage.persist();
    }
  } catch (_err) {
    // Ignore in restricted/sandboxed origins
  }
  return false;
}
