import { useSyncExternalStore } from 'react';
import { gpuAvailable, subscribeGpuAvailable } from './gpuAvailability';

/** For components that show or use `resolveEngines`: its answer changes with this one. */
export function useGpuAvailable(): boolean {
  return useSyncExternalStore(subscribeGpuAvailable, gpuAvailable, gpuAvailable);
}
