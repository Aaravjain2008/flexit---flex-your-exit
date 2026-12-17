(() => {
  'use strict';

  async function createTaskWithFallback(createFn, wasmBuffer, baseOptions, extraOptions) {
    const VisionLib = globalThis.Vision;
    const SavedModuleFactory = globalThis.__flexitSavedModuleFactory || globalThis.ModuleFactory;
    if (SavedModuleFactory && !globalThis.__flexitSavedModuleFactory) {
      globalThis.__flexitSavedModuleFactory = SavedModuleFactory;
    }

    if (!VisionLib || typeof SavedModuleFactory !== 'function') {
      throw new Error('MediaPipe bundle or ModuleFactory not loaded');
    }

    const emptyFileset = { wasmLoaderPath: '', wasmBinaryPath: '' };

    for (const delegate of ['GPU', 'CPU']) {
      try {
        globalThis.ModuleFactory = SavedModuleFactory;
        // This loader ignores Module.wasmBinary and would fetch a relative URL
        // (Meet answers with HTML), so instantiate from our buffer ourselves.
        let wasmError;
        const wasmFailed = new Promise((_, reject) => { wasmError = reject; });
        globalThis.Module = {
          instantiateWasm(imports, onSuccess) {
            WebAssembly.instantiate(wasmBuffer, imports)
              .then((r) => onSuccess(r.instance, r.module))
              .catch(wasmError);
            return {};
          },
        };
        const instance = await Promise.race([
          wasmFailed,
          createFn(emptyFileset, {
            baseOptions: {
              ...baseOptions,
              delegate,
            },
            ...extraOptions,
          }),
        ]);
        return { instance, delegate };
      } catch (err) {
        if (delegate === 'CPU') throw err;
        console.warn('[Flexit] GPU delegate failed, falling back to CPU:', err);
      }
    }
    throw new Error('Unable to initialize MediaPipe task');
  }

  globalThis.FlexitMediaPipe = {
    createTaskWithFallback,
  };
})();
