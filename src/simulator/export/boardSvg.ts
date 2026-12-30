// A 2D board as SVG: real shapes, not a picture. No React, no page: the export worker runs
// it, and so does Node (scripts/test-mesh-svg-export.mjs). One unit is one cell.

export interface SvgAgents {
  highWater: number;
  x: Float32Array; y: Float32Array; radius: Float32Array; alive: Uint8Array; colors: Uint8ClampedArray;
  /** Pairs of agents. Empty when bonds are not shown. */
  bonds: Int32Array;
  torus: boolean;
  outlines: boolean;
  /** For each agent the number of its picture in `images` (-1 = a circle), and how it is drawn:
   *  width and height in cells, degrees clockwise. */
  sprites: { image: Int32Array; width: Float32Array; height: Float32Array; turn: Float32Array } | null;
}

export interface SvgInput {
  w: number; h: number;
  /** Pixels per cell in the picture this file stands for: sets line widths, as on the screen. */
  scale: number;
  /** The part to show, in cells. */
  view: { x: number; y: number; w: number; h: number };
  /** Where the world is repeated (infinity canvas), in worlds. [[0, 0]] is once. */
  tiles: Array<[number, number]>;
  /** Behind everything, over the world. */
  background: string | null;
  backdrop: { href: string; opacity: number } | null;
  /** The colors of the cells, if they are shown. */
  colors: Uint8ClampedArray | null;
  glyphs: { codes: Uint32Array; colors: Uint32Array } | null;
  gridlines: boolean;
  agents: SvgAgents | null;
  /** Pictures of the sprites, as data URLs. */
  images: string[];
}

export const MAX_SVG_BYTES = 50 * 1024 * 1024;
export const LARGE_SVG_BYTES = 5 * 1024 * 1024;

const hex = (c: number): string => '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join('');
/** A number with at most three decimals: a thousandth of a cell. */
const num = (v: number): string => String(Math.round(v * 1000) / 1000);
const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const opacity = (name: string, alpha: number): string => (alpha < 255 ? ` ${name}="${num(alpha / 255)}"` : '');

class TooLarge extends Error {}

/** The outline of every color between the cells x0..x1, y0..y1 (without the last ones): one path
 *  per color, holes included. Corners only, as steps from one to the next. */
export function outlines(cells: Uint32Array, w: number, x0: number, y0: number, x1: number, y1: number, skip: number | null, grow: (chars: number) => void): Map<number, string[]> {
  const at = (x: number, y: number): number => (x < x0 || y < y0 || x >= x1 || y >= y1 ? -1 : cells[y * w + x]!);
  const nw = x1 - x0, seen = new Uint8Array(nw * (y1 - y0)), by = new Map<number, string[]>();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = cells[y * w + x]!;
    if (!(c >>> 24) || c === skip || seen[(y - y0) * nw + x - x0] || at(x, y - 1) === c) continue;
    // From the upper left corner of this cell along its upper edge, the color always on the right.
    let px = x, py = y, d = 0, run = 0, s = `M${x} ${y}`;   // d: 0 right, 1 down, 2 left, 3 up
    do {
      if (d === 0) seen[(py - y0) * nw + px - x0] = 1;
      if (d === 0) px++; else if (d === 1) py++; else if (d === 2) px--; else py--;
      run++;
      const right = d === 0 ? at(px, py) : d === 1 ? at(px - 1, py) : d === 2 ? at(px - 1, py - 1) : at(px, py - 1);
      const left = d === 0 ? at(px, py - 1) : d === 1 ? at(px, py) : d === 2 ? at(px - 1, py) : at(px - 1, py - 1);
      const next = right !== c ? (d + 1) & 3 : left === c ? (d + 3) & 3 : d;
      if (next !== d) { s += (d & 1 ? 'v' : 'h') + (d >= 2 ? -run : run); run = 0; d = next; }
    } while (px !== x || py !== y || d !== 0);
    let list = by.get(c);
    if (!list) { by.set(c, list = []); grow(40); }
    list.push(s + 'z');
    grow(s.length + 1);
  }
  return by;
}

/** The most frequent color when no cell is see-through: it becomes the background, and the
 *  others lie on it. */
function groundColor(cells: Uint32Array, w: number, x0: number, y0: number, x1: number, y1: number): number | null {
  const count = new Map<number, number>();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = cells[y * w + x]!;
    if (c >>> 24 < 255 || count.size > 100_000) return null;
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  let best: number | null = null, most = 0;
  for (const [c, n] of count) if (n > most) { most = n; best = c; }
  return best;
}

/** The file in parts, or null when it would be larger than `max`. */
export function buildSvg(input: SvgInput, max = MAX_SVG_BYTES): string[] | null {
  const { w, h, scale, view, tiles } = input;
  const parts: string[] = [];
  let size = 0;
  const grow = (chars: number): void => { size += chars; if (size > max) throw new TooLarge(); };
  const put = (s: string): void => { grow(s.length); parts.push(s); };
  const once = tiles.length === 1 && tiles[0]![0] === 0 && tiles[0]![1] === 0;
  /** One layer. A repeated world has its shapes once and refers to them for the rest. */
  const layer = (id: string, more: string, fill: () => void): void => {
    if (once) { put(`<g id="${id}"${more}>\n`); fill(); put('</g>\n'); return; }
    put(`<defs><g id="${id}"${more}>\n`); fill(); put('</g></defs>\n');
    for (const [x, y] of tiles) put(`<use href="#${id}" x="${x * w}" y="${y * h}"/>\n`);
  };
  // What is outside the view is left out, unless the world is repeated.
  const x0 = once ? Math.max(0, Math.floor(view.x)) : 0, y0 = once ? Math.max(0, Math.floor(view.y)) : 0;
  const x1 = once ? Math.min(w, Math.ceil(view.x + view.w)) : w, y1 = once ? Math.min(h, Math.ceil(view.y + view.h)) : h;
  const outside = (cx: number, cy: number, r: number): boolean =>
    once && (cx + r < view.x || cy + r < view.y || cx - r > view.x + view.w || cy - r > view.y + view.h);
  try {
    put('<?xml version="1.0" encoding="UTF-8"?>\n');
    put(`<svg xmlns="http://www.w3.org/2000/svg" width="${num(view.w * scale)}" height="${num(view.h * scale)}" viewBox="${num(view.x)} ${num(view.y)} ${num(view.w)} ${num(view.h)}">\n`);
    const cells = input.colors && x1 > x0 && y1 > y0 ? new Uint32Array(input.colors.slice(0, w * h * 4).buffer) : null;
    let ground: number | null = null;
    if (cells) ground = groundColor(cells, w, x0, y0, x1, y1);
    // Under cells that hide it there is no need for the map.
    const behind = ground === null;
    if (input.background && behind) layer('background', '', () => put(`<rect width="${w}" height="${h}" fill="${attr(input.background!)}"/>\n`));
    if (input.backdrop && behind) {
      layer('map', '', () => put(`<image width="${w}" height="${h}" preserveAspectRatio="none" opacity="${num(input.backdrop!.opacity)}" href="${attr(input.backdrop!.href)}"/>\n`));
    }
    if (cells) {
      layer('cells', ' shape-rendering="crispEdges"', () => {
        if (ground !== null) put(`<path fill="${hex(ground)}" d="M${x0} ${y0}h${x1 - x0}v${y1 - y0}h${x0 - x1}z"/>\n`);
        // `outlines` has counted the shapes, so they are only added here.
        for (const [c, shapes] of outlines(cells, w, x0, y0, x1, y1, ground, grow)) {
          parts.push(`<path fill="${hex(c)}"${opacity('fill-opacity', c >>> 24)} d="`, shapes.join(''), '"/>\n');
        }
      });
    }
    const g = input.glyphs;
    if (g && x1 > x0 && y1 > y0) {
      const by = new Map<number, string[]>();
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const cp = g.codes[y * w + x]!;
        // No control characters or halves of characters: they are not allowed in the file.
        if (cp <= 32 || (cp >= 127 && cp < 160) || (cp >= 0xd800 && cp < 0xe000) || cp > 0x10ffff || (cp & 0xfffe) === 0xfffe) continue;
        const c = g.colors[y * w + x]! & 0xffffff, ch = String.fromCodePoint(cp), s = `<text x="${x + 0.5}" y="${y + 0.5}">${ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch}</text>`;
        let list = by.get(c);
        if (!list) by.set(c, list = []);
        list.push(s);
        grow(s.length);
      }
      if (by.size) layer('glyphs', ' font-family="sans-serif" font-size="0.9" text-anchor="middle" dominant-baseline="central"', () => {
        for (const [c, texts] of by) parts.push(`<g fill="${hex(c)}">`, texts.join(''), '</g>\n');
      });
    }
    if (input.gridlines) {
      const lines: string[] = [];
      for (let x = x0; x <= x1; x++) lines.push(`M${x} ${y0}v${y1 - y0}`);
      for (let y = y0; y <= y1; y++) lines.push(`M${x0} ${y}h${x1 - x0}`);
      layer('gridlines', '', () => put(`<path fill="none" stroke="#fff" stroke-opacity="0.12" stroke-width="${num(0.5 / scale)}" d="${lines.join('')}"/>\n`));
    }
    const a = input.agents;
    if (a) {
      const bonds: string[] = [];
      for (let b = 0; b < a.bonds.length; b += 2) {
        const i = a.bonds[b]!, j = a.bonds[b + 1]!, ax = a.x[i]!, ay = a.y[i]!;
        let bx = a.x[j]!, by = a.y[j]!;
        if (a.torus) {
          if (bx - ax > w / 2) bx -= w; else if (bx - ax < -w / 2) bx += w;
          if (by - ay > h / 2) by -= h; else if (by - ay < -h / 2) by += h;
        }
        if (outside((ax + bx) / 2, (ay + by) / 2, Math.max(Math.abs(ax - bx), Math.abs(ay - by)) / 2 + 1)) continue;
        const s = `M${num(ax)} ${num(ay)}L${num(bx)} ${num(by)}`;
        bonds.push(s);
        grow(s.length);
      }
      if (bonds.length) layer('bonds', '', () => {
        parts.push(`<path fill="none" stroke="#e6e6f5" stroke-opacity="0.55" stroke-width="${num(Math.max(1 / scale, 0.18))}" d="`, bonds.join(''), '"/>\n');
      });
      const used = new Set<number>(), bodies: string[] = [];
      const wide = 1.5 / scale;
      for (let i = 0; i < a.highWater; i++) {
        if (!a.alive[i]) continue;
        const x = a.x[i]!, y = a.y[i]!, o = i * 4, alpha = a.colors[o + 3]!, image = a.sprites ? a.sprites.image[i]! : -1;
        const r = Math.max(1.2 / scale, a.radius[i]!);
        if (!alpha) continue;
        let s: string;
        if (image >= 0) {
          const sw = a.sprites!.width[i]!, sh = a.sprites!.height[i]!, turn = a.sprites!.turn[i]!;
          if (outside(x, y, (sw + sh) / 2)) continue;
          if (!used.has(image)) { used.add(image); grow(input.images[image]!.length); }
          s = `<use href="#sprite${image}"${opacity('opacity', alpha)} transform="translate(${num(x)} ${num(y)})${turn % 360 ? `rotate(${num(turn)})` : ''}scale(${num(sw)} ${num(sh)})"/>\n`;
        } else {
          if (outside(x, y, r)) continue;
          const line = !a.outlines || r * scale < 2 ? ' stroke="none"' : r * 0.25 < wide ? ` stroke-width="${num(r * 0.25)}"` : '';
          s = `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" fill="${hex(a.colors[o]! | (a.colors[o + 1]! << 8) | (a.colors[o + 2]! << 16))}"${opacity('fill-opacity', alpha)}${a.outlines ? line : ''}/>\n`;
        }
        bodies.push(s);
        grow(s.length);
      }
      if (used.size) {
        parts.push('<defs>\n');
        for (const n of used) parts.push(`<image id="sprite${n}" x="-0.5" y="-0.5" width="1" height="1" preserveAspectRatio="none" style="image-rendering:optimizeSpeed;image-rendering:pixelated" href="`, attr(input.images[n]!), '"/>\n');
        parts.push('</defs>\n');
      }
      if (bodies.length) layer('agents', a.outlines ? ` stroke="#000" stroke-opacity="0.4" stroke-width="${num(wide)}"` : '', () => { parts.push(bodies.join('')); });
    }
    put('</svg>\n');
    return parts;
  } catch (e) {
    if (e instanceof TooLarge) return null;
    throw e;
  }
}
