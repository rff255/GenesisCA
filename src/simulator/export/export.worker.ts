// Builds one file (mesh or SVG) beside the page, which stays usable. One worker per file.
import { buildMesh, type MeshInput, type MeshResult } from './glb';
import { buildSvg, type SvgInput } from './boardSvg';

export type ExportJob = { kind: 'mesh'; input: MeshInput } | { kind: 'svg'; input: SvgInput };
export type ExportReply =
  | { kind: 'mesh'; result: Omit<MeshResult, 'bytes'>; blob: Blob | null }
  | { kind: 'svg'; blob: Blob | null }
  | { kind: 'error'; message: string };

const reply = (r: ExportReply): void => self.postMessage(r);

self.onmessage = (e: MessageEvent<ExportJob>) => {
  const job = e.data;
  try {
    if (job.kind === 'mesh') {
      const { bytes, ...result } = buildMesh(job.input);
      reply({ kind: 'mesh', result, blob: bytes && new Blob([bytes as BlobPart], { type: 'model/gltf-binary' }) });
    } else {
      const parts = buildSvg(job.input);
      reply({ kind: 'svg', blob: parts && new Blob(parts, { type: 'image/svg+xml' }) });
    }
  } catch (err) {
    reply({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
