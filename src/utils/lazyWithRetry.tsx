import React from 'react';

const RELOAD_GUARD_KEY = 'smart_hosto_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15000;

export function isChunkLoadError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('expected a javascript-or-wasm module script') ||
    msg.includes('strict mime type checking')
  );
}

/**
 * Safely triggers a single automatic reload when a stale deployment chunk is requested,
 * guarded by sessionStorage so it can never enter an infinite reload loop.
 */
export function triggerSafeChunkReload(): boolean {
  // Never force a hard reload when offline — it would destroy the active offline session!
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const lastReload = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    if (now - lastReload < RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    window.location.reload();
    return true;
  }
}

/**
 * Drop-in replacement for React.lazy that automatically recovers from stale
 * Vite chunk hashes after a new Firebase Hosting deployment.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      const mod = await importer();
      return mod;
    } catch (error) {
      if (isChunkLoadError(error)) {
        // Retry once after brief delay (allows Service Worker cache to resolve cleanly)
        try {
          await new Promise((r) => setTimeout(r, 250));
          return await importer();
        } catch {}
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const reloaded = triggerSafeChunkReload();
          if (reloaded) {
            return new Promise<{ default: T }>(() => {});
          }
        }
      }
      throw error;
    }
  });
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

export class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode; theme?: 'light' | 'dark' },
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: unknown): ChunkErrorBoundaryState {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: unknown) {
    if (isChunkLoadError(error)) {
      triggerSafeChunkReload();
    }
  }

  render() {
    if (this.state.hasError) {
      const isDark = this.props.theme === 'dark';
      return (
        <div className={`min-h-[60vh] flex items-center justify-center p-6 ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
          <div className={`max-w-md w-full rounded-2xl border p-6 text-center space-y-4 ${
            isDark ? 'bg-[#121622] border-white/15' : 'bg-white border-slate-200 shadow-lg'
          }`}>
            <p className="text-base font-black">
              {this.state.isChunkError
                ? 'Nouvelle version de SmartHosto disponible'
                : 'Erreur de chargement du module'}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {this.state.isChunkError
                ? 'Une mise à jour vient d’être déployée. Cliquez ci-dessous pour charger la dernière version.'
                : 'Le module n’a pas pu s’afficher correctement. Actualisez pour reprendre votre session.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer"
            >
              Actualiser maintenant
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
