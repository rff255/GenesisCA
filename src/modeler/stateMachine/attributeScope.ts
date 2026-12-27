import { useSyncExternalStore } from 'react';

/** Pickers inside a check or an action list only the attributes its state has, until the
 *  user asks for all. Remembered while the app is open. */
let showAll = false;
const listeners = new Set<() => void>();
export function setShowAllAttributes(on: boolean): void {
  showAll = on;
  listeners.forEach(fn => fn());
}
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useShowAllAttributes = (): boolean => useSyncExternalStore(subscribe, () => showAll);
