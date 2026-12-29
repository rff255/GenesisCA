import { useSyncExternalStore } from 'react';
import { gpuHere, subscribeGpuHere, type GpuHere } from './gpuAvailability';

/** For components that show or use `resolveEngines`: its answer changes with this one. */
export function useGpuHere(): GpuHere {
  return useSyncExternalStore(subscribeGpuHere, gpuHere, gpuHere);
}
