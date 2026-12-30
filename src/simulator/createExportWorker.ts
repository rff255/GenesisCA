// The worker that writes a mesh or an SVG. The standalone viewer build swaps this file for
// `createExportWorker.inline.ts`, as it does with `createSimWorker` (see vite.config.ts).
export function createExportWorker(): Worker {
  return new Worker(new URL('./export/export.worker.ts', import.meta.url), { type: 'module' });
}
