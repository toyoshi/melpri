import { useState, useEffect } from 'react';
import type { ManifoldToplevel } from 'manifold-3d';

let cachedModule: ManifoldToplevel | null = null;
let initPromise: Promise<ManifoldToplevel> | null = null;

async function initManifold(): Promise<ManifoldToplevel> {
  if (cachedModule) return cachedModule;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const Module = (await import('manifold-3d')).default;
    const wasm = await import('manifold-3d/manifold.wasm?url');

    const mod = await Module({
      locateFile: () => wasm.default,
    });
    mod.setup();
    cachedModule = mod;
    return mod;
  })();

  return initPromise;
}

export function useManifold() {
  const [manifold, setManifold] = useState<ManifoldToplevel | null>(
    cachedModule
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!cachedModule);

  useEffect(() => {
    if (cachedModule) {
      setManifold(cachedModule);
      setLoading(false);
      return;
    }

    initManifold()
      .then((mod) => {
        setManifold(mod);
        setLoading(false);
      })
      .catch((err) => {
        console.error('Manifold init failed:', err);
        setError(err.message || 'Failed to initialize Manifold WASM');
        setLoading(false);
      });
  }, []);

  return { manifold, loading, error };
}
