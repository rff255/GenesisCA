import { createExportWorker } from './createExportWorker';
import type { ExportJob, ExportReply } from './export/export.worker';

/** Has a worker of its own build one file. `cancel` stops it; the promise then stays open. */
export function runExport<K extends ExportJob['kind']>(job: Extract<ExportJob, { kind: K }>): { done: Promise<Extract<ExportReply, { kind: K }>>; cancel: () => void } {
  const worker = createExportWorker();
  const done = new Promise<Extract<ExportReply, { kind: K }>>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<ExportReply>) => {
      worker.terminate();
      if (e.data.kind === 'error') reject(new Error(e.data.message));
      else resolve(e.data as Extract<ExportReply, { kind: K }>);
    };
    worker.onerror = e => { worker.terminate(); reject(new Error(e.message || 'the export stopped')); };
  });
  worker.postMessage(job);
  return { done, cancel: () => worker.terminate() };
}
