// The export worker inside the one HTML file of the standalone viewer (see createSimWorker.inline.ts).
import ExportWorker from './export/export.worker?worker&inline';

export function createExportWorker(): Worker {
  return new ExportWorker();
}
