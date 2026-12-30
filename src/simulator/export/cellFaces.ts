// The outside of the cells of a 3D board, as rectangles. No React, no page: the export
// worker runs it, and so does Node (scripts/test-mesh-svg-export.mjs).

/** The clip interval of the 3D view. `forward` is where the camera looks (axis 'camera'). */
export interface CellClip { axis: 'x' | 'y' | 'z' | 'camera'; lo: number; hi: number; forward: readonly [number, number, number] }

/** Is a point of the 3D view inside the clip interval? The view has Z up, the shaders in
 *  gl3d.ts make the same test. */
export function insideClip(clip: CellClip | null, x: number, y: number, z: number): boolean {
  if (!clip) return true;
  const f = clip.forward;
  const w = clip.axis === 'x' ? x : clip.axis === 'y' ? y : clip.axis === 'z' ? z : x * f[0] + y * f[1] + z * f[2];
  return w >= clip.lo && w <= clip.hi;
}

/** The color of each cell as the 3D view shows it (0 = not there). Without Alpha blend every
 *  cell is solid, however see-through its color. A cell is clipped as a whole, by its center. */
export function shownCells(colors: Uint8ClampedArray, W: number, H: number, D: number, clip: CellClip | null, seeThrough: boolean): Uint32Array {
  const out = new Uint32Array(W * H * D);
  const src = new Uint32Array(colors.buffer.slice(colors.byteOffset, colors.byteOffset + out.length * 4));
  const hx = (W - 1) / 2, hy = (H - 1) / 2, hz = (D - 1) / 2;
  for (let layer = 0, i = 0; layer < D; layer++) for (let row = 0; row < H; row++) for (let col = 0; col < W; col++, i++) {
    const c = src[i]!;
    if (!(c >>> 24)) continue;
    if (clip && !insideClip(clip, col - hx, hy - row, hz - layer)) continue;
    out[i] = seeThrough ? c : (c | 0xff000000) >>> 0;
  }
  return out;
}

/** Numbers per rectangle in `CellFaces.rects`. */
export const RECT = 7;
export interface CellFaces {
  /** axis * 2 + (1 if it looks along the axis), place along the axis, u, v, width, height, color.
   *  Axis 0 is the column, 1 the row, 2 the layer; u and v are the two axes after it. */
  rects: Uint32Array;
  count: number;
  /** Rectangles with a see-through color. */
  seeThrough: number;
}

/** The faces that can be seen from outside, neighbors of one color joined into rectangles.
 *  Between two cells there is a face only if one can look through the second one and it has
 *  another color. Gives null when there are more than `max` rectangles. */
export function cellFaces(cells: Uint32Array, W: number, H: number, D: number, max = Infinity): CellFaces | null {
  const dims = [W, H, D], stride = [1, W, W * H];
  let rects = new Uint32Array(RECT * 4096), count = 0, seeThrough = 0;
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3;
    const nu = dims[u]!, nv = dims[v]!, na = dims[ax]!, su = stride[u]!, sv = stride[v]!, sa = stride[ax]!;
    const mask = new Uint32Array(nu * nv);
    for (const dir of [-1, 1]) for (let a = 0; a < na; a++) {
      const edge = a + dir < 0 || a + dir >= na, next = dir * sa;
      let any = false;
      for (let q = 0, m = 0; q < nv; q++) for (let p = 0, i = a * sa + q * sv; p < nu; p++, m++, i += su) {
        const c = cells[i]!;
        let face = 0;
        if (c) {
          const n = edge ? 0 : cells[i + next]!;
          if (!n || (n >>> 24 < 255 && n !== c)) { face = c; any = true; }
        }
        mask[m] = face;
      }
      if (!any) continue;
      for (let q = 0, m = 0; q < nv; q++) for (let p = 0; p < nu;) {
        const c = mask[m]!;
        if (!c) { p++; m++; continue; }
        let w = 1;
        while (p + w < nu && mask[m + w] === c) w++;
        let h = 1;
        grow: for (; q + h < nv; h++) for (let k = 0; k < w; k++) if (mask[m + h * nu + k] !== c) break grow;
        for (let y = 0; y < h; y++) mask.fill(0, m + y * nu, m + y * nu + w);
        if (count >= max) return null;
        if ((count + 1) * RECT > rects.length) {
          const more = new Uint32Array(rects.length * 2);
          more.set(rects);
          rects = more;
        }
        const o = count++ * RECT;
        rects[o] = ax * 2 + (dir > 0 ? 1 : 0); rects[o + 1] = a; rects[o + 2] = p; rects[o + 3] = q;
        rects[o + 4] = w; rects[o + 5] = h; rects[o + 6] = c;
        if (c >>> 24 < 255) seeThrough++;
        p += w; m += w;
      }
    }
  }
  return { rects, count, seeThrough };
}
