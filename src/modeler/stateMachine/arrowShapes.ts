import type { DiagramArrow, StateDiagram } from '../../model/types';
import { centerOf, contains, GROUP_BAR, overlaps, rectOf, STATE_H, STATE_W, type Rect } from '../../model/diagramGeometry';

/** Where every arrow of a diagram is drawn. Pure: positions in, shapes out. */

export interface Point { x: number; y: number }

export interface ArrowShape {
  arrow: DiagramArrow;
  /** Only with several exits: from the start to the diamond, where the ways part. */
  trunk?: string;
  diamond?: Point;
  ways: Array<{ exitId: string; path: string; head: string; end: Point }>;
  start: Point;
  /** Centre of the label, and of the number that says when the arrow is tested. */
  label: Point;
  order: Point;
}

/** A curve with one control point. */
interface Curve { a: Point; c: Point; b: Point }

const line = (a: Point, b: Point): Curve => ({ a, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b });
const at = ({ a, c, b }: Curve, t: number): Point => {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
};
const path = ({ a, c, b }: Curve): string => `M ${r(a.x)} ${r(a.y)} Q ${r(c.x)} ${r(c.y)} ${r(b.x)} ${r(b.y)}`;
const r = (v: number): number => Math.round(v * 10) / 10;
const unit = (from: Point, to: Point): Point => {
  const x = to.x - from.x, y = to.y - from.y, l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
};
const boxAt = (p: Point, half: number): Rect => ({ x: p.x - half, y: p.y - half, w: 2 * half, h: 2 * half });
const grown = (b: Rect, by: number): Rect => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });

/** The point of the outline of `box` on the way from its inside to `to`, or, when `to` is
 *  inside as well (an arrow between a group and something in it), the nearest one. */
function onOutline(box: Rect, from: Point, to: Point): Point {
  if (contains(box, to)) {
    const sides = [
      { d: to.x - box.x, p: { x: box.x, y: to.y } }, { d: box.x + box.w - to.x, p: { x: box.x + box.w, y: to.y } },
      { d: to.y - box.y, p: { x: to.x, y: box.y } }, { d: box.y + box.h - to.y, p: { x: to.x, y: box.y + box.h } },
    ];
    return sides.reduce((x, y) => (y.d < x.d ? y : x)).p;
  }
  const dx = to.x - from.x, dy = to.y - from.y;
  const tx = dx > 0 ? (box.x + box.w - from.x) / dx : dx < 0 ? (box.x - from.x) / dx : Infinity;
  const ty = dy > 0 ? (box.y + box.h - from.y) / dy : dy < 0 ? (box.y - from.y) / dy : Infinity;
  const t = Math.max(0, Math.min(tx, ty));
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** From one box to another, passing `bow` beside the straight way. */
function between(from: Rect, to: Rect, bow: number): Curve {
  const p = centerOf(from), q = centerOf(to), way = unit(p, q), n = { x: -way.y, y: way.x };
  const side = Math.sign(bow) * Math.min(Math.abs(bow), 12);
  const off = (o: Point, by: number): Point => ({ x: o.x + n.x * by, y: o.y + n.y * by });
  const c = off({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, 2 * bow - side);
  const a = onOutline(from, off(p, side), contains(from, q) ? q : c);
  const b = onOutline(to, off(q, side), contains(to, p) ? p : c);
  return bow === 0 || contains(from, q) || contains(to, p) ? line(a, b) : { a, c, b };
}

/** Round one corner of the box (`side`: 1 or -1 to the right and down) and back in; each further
 *  one there is larger. */
function loop(box: Rect, side: Point, nth: number): { path: string; start: Point; end: Point; from: Point; label: Point; order: Point; around: Rect } {
  const s = 42 + 24 * nth, corner = { x: side.x > 0 ? box.x + box.w : box.x, y: side.y > 0 ? box.y + box.h : box.y };
  const start = { x: corner.x - side.x * (34 + 8 * nth), y: corner.y }, end = { x: corner.x, y: corner.y - side.y * 14 };
  const c1 = { x: start.x, y: start.y + side.y * s }, c2 = { x: end.x + side.x * s, y: end.y + side.y * 6 };
  const third = (k: 'x' | 'y'): number => (8 * start[k] + 12 * c1[k] + 6 * c2[k] + end[k]) / 27; // a third of the way round
  const reach = s * 0.45;
  return {
    path: `M ${r(start.x)} ${r(start.y)} C ${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(end.x)} ${r(end.y)}`,
    start, end, from: c2, order: { x: third('x'), y: third('y') }, label: { x: corner.x, y: corner.y + side.y * (reach + 20) },
    around: { x: Math.min(start.x, corner.x + side.x * reach), y: Math.min(end.y, corner.y + side.y * reach), w: 34 + 8 * nth + reach, h: 14 + reach },
  };
}
const CORNERS: readonly Point[] = [{ x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: -1 }, { x: -1, y: 1 }];

function head(from: Point, to: Point): string {
  const d = unit(from, to), n = { x: -d.y, y: d.x }, back = { x: to.x - d.x * 9, y: to.y - d.y * 9 };
  return [to, { x: back.x + n.x * 4.5, y: back.y + n.y * 4.5 }, { x: back.x - n.x * 4.5, y: back.y - n.y * 4.5 }].map(p => `${r(p.x)},${r(p.y)}`).join(' ');
}

const BOWS = [0, 22, -22, 44, -44, 70, -70, 100, -100, 140, -140];

/** `labels`: the text beside each arrow, by its id. */
export function arrowShapes(d: StateDiagram, labels: ReadonlyMap<string, string>): ArrowShape[] {
  const boxes = new Map(d.states.map(s => [s.id, { x: s.x, y: s.y, w: STATE_W, h: STATE_H }]));
  const bars = d.groups.map(g => ({ x: g.x, y: g.y, w: g.w, h: GROUP_BAR }));

  // Two arrows between the same two places pass on different sides.
  const pair = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`);
  const together = new Map<string, number>();
  for (const { from, exits } of d.arrows) if (exits.length === 1) together.set(pair(from, exits[0]!.to), (together.get(pair(from, exits[0]!.to)) ?? 0) + 1);
  const taken = new Map<string, number[]>();

  const diamonds = new Map<string, Rect>(); // by arrow
  /** The straightest way that touches no other state or diamond and is not another arrow's. */
  const way = (from: Rect, to: Rect, fromId: string, toId: string, alone: boolean): Curve => {
    const key = pair(fromId, toId), sign = fromId < toId ? 1 : -1, used = taken.get(key) ?? [];
    let best: { cost: number; bow: number; curve: Curve } | undefined;
    for (const bow of BOWS) {
      if (bow === 0 && !alone) continue;
      const curve = between(from, to, bow);
      let hits = 0;
      for (const [id, box] of [...boxes, ...diamonds]) {
        if (id === fromId || id === toId) continue;
        for (let i = 1; i < 20; i++) if (contains(grown(box, 4), at(curve, i / 20))) { hits++; break; }
      }
      const cost = (used.some(u => Math.abs(u - bow * sign) < 20) ? 1000 : 0) + 80 * hits + Math.abs(bow);
      if (!best || cost < best.cost) best = { cost, bow, curve };
    }
    taken.set(key, [...used, best!.bow * sign]);
    return best!.curve;
  };

  const shapes: ArrowShape[] = [];
  const placed: Rect[] = [];
  /** Labels come last, when every line is known: where each may be, best place first. */
  const waiting: Array<{ shape: ArrowShape; places: Point[] }> = [];
  const lines: Array<{ id: string; at: Point }> = [];
  const drawn = (id: string, c: Curve): void => { for (let i = 1; i < 24; i++) lines.push({ id, at: at(c, i / 24) }); };
  const add = (shape: Omit<ArrowShape, 'label'>, places: Point[]): void => {
    const s = { ...shape, label: places[0]! };
    shapes.push(s);
    waiting.push({ shape: s, places });
  };
  const labelBox = (id: string, p: Point): Rect => {
    const w = 6.4 * (labels.get(id)?.length ?? 0) + 12;
    return { x: p.x - w / 2, y: p.y - 9, w, h: 18 };
  };
  /** The first of these places where the label covers the least. */
  const freePlace = (id: string, places: Point[]): Point => {
    const blocked = [...boxes.values(), ...bars, ...placed];
    const covers = (p: Point): number => {
      const box = labelBox(id, p);
      return 10 * blocked.filter(b => overlaps(b, box)).length + lines.filter(l => l.id !== id && contains(box, l.at)).length;
    };
    let best = places[0]!, least = covers(best);
    for (const p of places) {
      if (least === 0) break;
      const n = covers(p);
      if (n < least) { best = p; least = n; }
    }
    placed.push(labelBox(id, best));
    return best;
  };
  const along = (c: Curve): Point[] => [0, 14, -14, 32, -32].flatMap(by => [0.5, 0.4, 0.6, 0.3, 0.7].map(t => {
    const p = at(c, t), w = unit(at(c, t - 0.05), at(c, t + 0.05));
    return { x: p.x - w.y * by, y: p.y + w.x * by };
  }));

  /** Arrows to where they start come after the others: they take the corner that is most free. */
  const selves: Array<{ arrow: DiagramArrow; exitId: string; box: Rect }> = [];
  // Those with several exits first: the others go around their diamonds.
  for (const arrow of [...d.arrows].sort((x, y) => Number(y.exits.length > 1) - Number(x.exits.length > 1))) {
    const from = rectOf(d, arrow.from);
    if (!from) continue;
    const to = arrow.exits.flatMap(x => { const box = rectOf(d, x.to); return box ? [{ id: x.id, to: x.to, box }] : []; });
    if (to.length === 0) continue;

    if (to.length === 1 && to[0]!.to === arrow.from) { selves.push({ arrow, exitId: to[0]!.id, box: from }); continue; }
    if (to.length === 1) {
      const c = way(from, to[0]!.box, arrow.from, to[0]!.to, together.get(pair(arrow.from, to[0]!.to)) === 1);
      const order = at(c, Math.min(0.4, 15 / Math.max(1, Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y))));
      placed.push(boxAt(order, 8));
      drawn(arrow.id, c);
      add({ arrow, ways: [{ exitId: to[0]!.id, path: path(c), head: head(c.c, c.b), end: c.b }], start: c.a, order }, along(c));
      continue;
    }
    // Several exits: a diamond on the way to the middle of them.
    const middle = { x: to.reduce((s, x) => s + centerOf(x.box).x, 0) / to.length, y: to.reduce((s, x) => s + centerOf(x.box).y, 0) / to.length };
    const center = centerOf(from), inside = contains(from, middle), edge = inside ? { x: from.x + from.w, y: center.y } : onOutline(from, center, middle);
    const dir = inside ? { x: 1, y: 0 } : unit(center, middle);
    const spots = [54, 74, 96].flatMap(far => [0, 30, -30, 60, -60].map(by => ({ x: edge.x + dir.x * far - dir.y * by, y: edge.y + dir.y * far + dir.x * by })));
    const diamond = spots.find(p => ![...boxes.values(), ...placed].some(b => overlaps(grown(b, 6), boxAt(p, 9)))) ?? spots[0]!;
    placed.push(boxAt(diamond, 9));
    diamonds.set(arrow.id, boxAt(diamond, 9));
    const c = between(from, boxAt(diamond, 7), 0);
    const order = at(c, Math.min(0.4, 15 / Math.max(1, Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y))));
    const ways = to.map(x => {
      const w = way(boxAt(diamond, 7), x.box, arrow.id, x.to, x.to !== arrow.from);
      drawn(arrow.id, w);
      return { exitId: x.id, path: path(w), head: head(w.c, w.b), end: w.b };
    });
    add({ arrow, trunk: path(c), diamond, ways, start: c.a, order },
      [18, -18, 32, -32].flatMap(y => [0, 30, -30].map(x => ({ x: diamond.x + x, y: diamond.y - y }))));
  }
  const loops = new Map<string, number>();
  for (const { arrow, exitId, box } of selves) {
    const inTheWay = [...[...boxes].flatMap(([id, x]) => (id === arrow.from ? [] : [x])), ...bars, ...placed];
    const [best] = CORNERS.map((side, i) => {
      const key = `${arrow.from} ${i}`, nth = loops.get(key) ?? 0, l = loop(box, side, nth);
      return { key, nth, l, cost: 30 * nth + 10 * inTheWay.filter(x => overlaps(x, l.around)).length + lines.filter(x => contains(l.around, x.at)).length };
    }).sort((x, y) => x.cost - y.cost);
    const { key, nth, l } = best!;
    loops.set(key, nth + 1);
    placed.push(boxAt(l.order, 8));
    add({ arrow, ways: [{ exitId, path: l.path, head: head(l.from, l.end), end: l.end }], start: l.start, order: l.order },
      [l.label, { x: l.label.x + 40, y: l.label.y }, { x: l.label.x - 40, y: l.label.y }, { x: l.label.x, y: l.label.y + Math.sign(l.label.y - box.y - box.h / 2) * 16 }]);
  }
  for (const { shape, places } of waiting) shape.label = freePlace(shape.arrow.id, places);
  return shapes.sort((x, y) => d.arrows.indexOf(x.arrow) - d.arrows.indexOf(y.arrow));
}
