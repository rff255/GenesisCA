import { useSyncExternalStore } from 'react';

/**
 * WHETHER THE PIPELINE IS ON THE SCREEN, and what is open in it. It covers the graph, which stays
 * what it was below it, so it is no kind of graph (`ActiveGraphKind`) and no scope. In memory only,
 * like the side panels: it lives through a visit to the Simulator.
 */
export interface PipelineUi {
  open: boolean;
  /** The step that is open, by its id in generationPipeline.ts; `forces` is the frame of the rounds. */
  step: string | null;
  /** The list of what the model does not use. */
  unused: boolean;
}
let ui: PipelineUi = { open: false, step: null, unused: false };
const listeners = new Set<() => void>();

export const getPipeline = (): PipelineUi => ui;
export const pipelineOpen = (): boolean => ui.open;
export function setPipeline(change: Partial<PipelineUi>): void {
  const next = { ...ui, ...change };
  if (next.open === ui.open && next.step === ui.step && next.unused === ui.unused) return;
  ui = next;
  listeners.forEach(f => f());
}
const subscribe = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const usePipeline = (): PipelineUi => useSyncExternalStore(subscribe, getPipeline);
export const usePipelineOpen = (): boolean => useSyncExternalStore(subscribe, pipelineOpen);

/** Where the page was scrolled to, and in which model (`modelVersion`). */
export const pipelinePage = { top: 0, version: 0 };
