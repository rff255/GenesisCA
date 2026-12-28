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

let available = true;
const listeners = new Set<() => void>();

export function gpuAvailable(): boolean { return available; }

export function setGpuAvailable(v: boolean): void {
  if (v === available) return;
  available = v;
  for (const f of [...listeners]) f();
}

export function subscribeGpuAvailable(f: () => void): () => void {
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
