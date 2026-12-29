// Is there a graphics card for WebGPU on THIS computer, in this browser?
//
// The other half of "can this model run on WebGPU?": the gates in nodeValidation.ts and the
// agents' compiler answer for the RULE, this one for the machine. `resolveEngines` asks both.
//
// The engines run in a worker, and its device is what counts (sharedGpuDevice.ts). It asks for
// the adapter with the same function as the question at the start of the app, and if it gets no
// device it says so, and that ends up here too.
//
// Without an answer (a script in Node, the first moments of the app) the machine counts as able.

/** What this computer can run on WebGPU: everything, only agents (the grid needs more of the
 *  card than there is), or nothing. For what goes into a file, ask with 'all'. */
export type GpuHere = 'all' | 'agents' | 'none';

let available = true, gridFits = true;
const listeners = new Set<() => void>();

export function gpuHere(): GpuHere { return !available ? 'none' : gridFits ? 'all' : 'agents'; }

function set(card: boolean, fits: boolean): void {
  const before = gpuHere();
  available = card; gridFits = fits;
  if (gpuHere() !== before) for (const f of [...listeners]) f();
}
export function setGpuAvailable(v: boolean): void { set(v, gridFits); }

/** Only trying shows it, so the worker says when the grid that it was given does not fit. It
 *  holds for this grid of this model: the page says so again for the next one. */
export function setGridFitsGpu(v: boolean): void { set(available, v); }

export function subscribeGpuHere(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** The adapter of this page or worker, or null. */
export async function requestGpuAdapter(): Promise<GPUAdapter | null> {
  const gpu = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return null;
  try { return await gpu.requestAdapter(); } catch { return null; }
}

/** Asks this computer. At the start of the app, and again after a card was lost. */
export async function probeGpu(): Promise<boolean> {
  // Without the interface at all the answer is there at once, before the first model starts.
  if (typeof navigator !== 'undefined' && !('gpu' in navigator && navigator.gpu)) { setGpuAvailable(false); return false; }
  const ok = (await requestGpuAdapter()) !== null;
  setGpuAvailable(ok);
  return ok;
}
