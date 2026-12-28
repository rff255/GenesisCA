import type { DiagramGroup, StateDiagram } from './types';

/** Where things are on a state diagram. Every position is absolute, also inside a group. */

/** A state's box has one size, so that all geometry follows from its corner. */
export const STATE_W = 150;
export const STATE_H = 40;
/** The title bar of a group, which is also what it is dragged by. */
export const GROUP_BAR = 26;
const PAD = 22;
export const GROUP_MIN = { w: 200, h: 120 };
export const COMMENT_SIZE = { w: 220, h: 80 };
export const COMMENT_MIN = { w: 120, h: 50 };

export interface Rect { x: number; y: number; w: number; h: number }

export const centerOf = (r: Rect): { x: number; y: number } => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export const contains = (r: Rect, p: { x: number; y: number }): boolean => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
export const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function rectOf(d: StateDiagram, elementId: string): Rect | undefined {
  const s = d.states.find(x => x.id === elementId);
  return s ? { x: s.x, y: s.y, w: STATE_W, h: STATE_H } : d.groups.find(g => g.id === elementId) ?? d.comments?.find(c => c.id === elementId);
}

/** The comments whose middle lies in a group: they move along with it. */
export function commentsIn(d: StateDiagram, groupId: string): string[] {
  const g = d.groups.find(x => x.id === groupId);
  return g ? (d.comments ?? []).filter(c => contains(g, centerOf(c))).map(c => c.id) : [];
}

/** The states and groups directly inside a group (or directly on the canvas). */
export function childrenOf(d: StateDiagram, groupId: string | undefined): string[] {
  return [...d.groups.filter(g => g.parentId === groupId), ...d.states.filter(s => s.groupId === groupId)].map(x => x.id);
}

/** All that is inside a group, at any depth. */
export function insideOf(d: StateDiagram, groupId: string): Set<string> {
  const found = new Set<string>();
  const visit = (id: string): void => {
    for (const c of childrenOf(d, id)) if (!found.has(c)) { found.add(c); visit(c); }
  };
  visit(groupId);
  return found;
}

/** The smallest room a group needs for what is in it. */
export function roomNeeded(d: StateDiagram, groupId: string): Rect | undefined {
  const rects = childrenOf(d, groupId).map(id => rectOf(d, id)!);
  if (rects.length === 0) return undefined;
  const x = Math.min(...rects.map(r => r.x)) - PAD, y = Math.min(...rects.map(r => r.y)) - PAD - GROUP_BAR;
  return { x, y, w: Math.max(...rects.map(r => r.x + r.w)) + PAD - x, h: Math.max(...rects.map(r => r.y + r.h)) + PAD - y };
}

/** Grow the groups that are too small for their content, inner ones first. Never shrinks one. */
export function fitGroups(d: StateDiagram): StateDiagram {
  let out = d;
  const done = new Set<string>();
  const fit = (g: DiagramGroup): void => {
    if (done.has(g.id)) return;
    done.add(g.id);
    for (const inner of d.groups) if (inner.parentId === g.id) fit(inner);
    const need = roomNeeded(out, g.id);
    if (!need) return;
    const x = Math.min(g.x, need.x), y = Math.min(g.y, need.y);
    const w = Math.max(g.x + g.w, need.x + need.w) - x, h = Math.max(g.y + g.h, need.y + need.h) - y;
    if (x === g.x && y === g.y && w === g.w && h === g.h) return;
    out = { ...out, groups: out.groups.map(o => (o.id === g.id ? { ...o, x, y, w, h } : o)) };
  };
  for (const g of d.groups) fit(g);
  return out;
}

/** The innermost group at a point, leaving out `not` and what is inside it. */
export function groupAt(d: StateDiagram, p: { x: number; y: number }, not?: ReadonlySet<string>): string | undefined {
  const depth = (g: DiagramGroup): number => { let n = 0; for (let x: DiagramGroup | undefined = g; x && n <= d.groups.length; n++) x = d.groups.find(o => o.id === x!.parentId); return n; };
  return d.groups.filter(g => !not?.has(g.id) && contains(g, p)).sort((a, b) => depth(b) - depth(a))[0]?.id;
}

/** The state at a point, or else the innermost group. */
export function elementAt(d: StateDiagram, p: { x: number; y: number }): string | undefined {
  return d.states.find(s => contains({ x: s.x, y: s.y, w: STATE_W, h: STATE_H }, p))?.id ?? groupAt(d, p);
}

/** Room for one more box as near as possible to a point, to its right and below it, outside
 *  every other box. */
export function freeSpot(d: Pick<StateDiagram, 'states' | 'groups' | 'comments'>, near: { x: number; y: number }, size: { w: number; h: number } = { w: STATE_W, h: STATE_H }, inGroup?: string): { x: number; y: number } {
  const taken: Rect[] = [
    ...d.states.map(s => ({ x: s.x, y: s.y, w: STATE_W, h: STATE_H })),
    ...d.groups.filter(g => g.id !== inGroup && !aroundGroup(d, inGroup).has(g.id)),
    ...(d.comments ?? []),
  ];
  const free = (x: number, y: number): boolean => !taken.some(r => overlaps(r, { x: x - 12, y: y - 12, w: size.w + 24, h: size.h + 24 }));
  let best = near, distance = Infinity;
  for (let row = 0; row < 200; row++) for (let col = 0; col < 5; col++) {
    const dx = col * (size.w + 40), dy = row * (size.h + 36), far = Math.hypot(dx, dy);
    if (far < distance && free(near.x + dx, near.y + dy)) { best = { x: near.x + dx, y: near.y + dy }; distance = far; }
  }
  return best;
}
function aroundGroup(d: Pick<StateDiagram, 'groups'>, id: string | undefined): Set<string> {
  const out = new Set<string>();
  for (let g = d.groups.find(x => x.id === id); g?.parentId && !out.has(g.parentId);) { out.add(g.parentId); g = d.groups.find(x => x.id === g!.parentId); }
  return out;
}
