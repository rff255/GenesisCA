import { useSyncExternalStore } from 'react';

/**
 * How many are in each state of the diagram on screen: asked for by the diagram editor,
 * answered by the simulation (engine/stateCounts.ts). Only one diagram is on screen at a
 * time, so there is one question.
 */
export interface StateCountsNow {
  attributeId: string;
  generation: number;
  /** Per option of the tag. */
  counts: number[];
  /** In no state: without the tag, or with a value that is no option. */
  none: number;
}

let wanted: string | null = null;
let now: StateCountsNow | null = null;
/** Set by the simulator: tells its worker what is wanted. */
let ask: ((attributeId: string | null) => void) | null = null;
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach(fn => fn());

export const wantedStateCounts = (): string | null => wanted;
export function setStateCountsAsker(fn: typeof ask): void { ask = fn; }

export function wantStateCounts(attributeId: string | null): void {
  if (wanted === attributeId) return;
  wanted = attributeId;
  now = null;
  ask?.(wanted);
  tell();
}

export function setStateCounts(next: StateCountsNow): void {
  if (next.attributeId !== wanted) return;
  now = next;
  tell();
}

/** The Counts box of the diagram, kept between visits. */
const KEY = 'genesisca_state_counts';
let on = ((): boolean => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } })();
export function setCountsOn(next: boolean): void {
  on = next;
  try { localStorage.setItem(KEY, next ? 'on' : 'off'); } catch { /* it just will not be remembered */ }
  tell();
}

/** The model attributes as they are in the run, for the diagram of a machine of the whole model. */
let modelValues: Readonly<Record<string, number>> = {};
export function setModelValues(next: Readonly<Record<string, number>>): void { modelValues = next; tell(); }

const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useStateCounts = (): StateCountsNow | null => useSyncExternalStore(subscribe, () => now);
export const useModelValue = (attributeId: string | undefined): number | undefined => useSyncExternalStore(subscribe, () => (attributeId === undefined ? undefined : modelValues[attributeId]));
export const useCountsOn = (): boolean => useSyncExternalStore(subscribe, () => on);
