import { useSyncExternalStore } from 'react';

/**
 * Where the open state diagram meets the right side panel. The panel belongs to ModelerView,
 * its content to the diagram editor, which draws it into `body` (a portal): so the content
 * keeps the diagram's context, and the panel is the same one that holds Explorer and Palette.
 */
interface Dock {
  /** A diagram is on the canvas: the panel offers Diagram in the place of Palette. */
  open: boolean;
  /** What the panel is about, for its title bar. */
  title: string;
  /** The body of the side panel while its Diagram tab is shown. */
  body: HTMLElement | null;
}

let current: Dock = { open: false, title: '', body: null };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const get = (): Dock => current;

export function setDock(change: Partial<Dock>): void {
  if ((Object.keys(change) as Array<keyof Dock>).every(k => current[k] === change[k])) return;
  current = { ...current, ...change };
  listeners.forEach(fn => fn());
}
export const setDockBody = (body: HTMLElement | null): void => setDock({ body });
export const useDock = (): Dock => useSyncExternalStore(subscribe, get);
export const dockBody = (): HTMLElement | null => current.body;

/** Show the Diagram tab, for what can only be done there. */
export const SHOW_DIAGRAM_PANEL_EVENT = 'genesis-show-diagram-panel';
export const showDiagramPanel = (): void => { window.dispatchEvent(new Event(SHOW_DIAGRAM_PANEL_EVENT)); };
