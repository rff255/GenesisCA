// The 3D view as a binary glTF file (.glb): what Blender and most other 3D programs open.
// No React, no page: the export worker runs it, and so does Node.
//
// Coordinates: the 3D view has Z up, with the column to the right, the row toward the viewer
// and layer 0 on top. glTF has Y up and programs with Z up (Blender) turn it back, so a point
// (x, y, z) of the view is written as (x, z, -y). One cell is one unit.
import { cellFaces, insideClip, shownCells, RECT, type CellClip } from './cellFaces';

export interface MeshAgents {
  highWater: number;
  x: Float32Array; y: Float32Array; z: Float32Array;
  radius: Float32Array; alive: Uint8Array; colors: Uint8ClampedArray;
  /** Pairs of agents. Empty when bonds are not shown. */
  bonds: Int32Array;
  torus: boolean;
}

export interface MeshInput {
  W: number; H: number; D: number;
  /** The colors of the cells, if they are shown. */
  colors: Uint8ClampedArray | null;
  agents: MeshAgents | null;
  clip: CellClip | null;
  /** Alpha blend of the 3D view. */
  seeThrough: boolean;
  /** One object per cell instead of one mesh. */
  separateCells: boolean;
}

export interface MeshResult {
  /** null when there is nothing to write or the file would be too large. */
  bytes: Uint8Array | null;
  /** The size of the file. When it is too large, what it would be at least. */
  size: number;
  cells: number;
  agents: number;
  bonds: number;
  /** Agents are objects of their own (else one mesh). */
  agentObjects: boolean;
  /** Why the cells cannot be separate objects. */
  noSeparateCells: 'many cells' | 'many colors' | null;
}

export const MAX_MESH_BYTES = 400 * 1024 * 1024;
export const LARGE_MESH_BYTES = 200 * 1024 * 1024;
/** Blender takes 13 s for 20,000 objects and over a minute for 60,000. */
export const MAX_CELL_OBJECTS = 20_000;
export const MAX_AGENT_OBJECTS = 10_000;
/** Each color of separate objects is a material, and those are slow in large numbers. */
export const MAX_OBJECT_COLORS = 256;
/** One mesh for all agents gets fewer triangles per sphere, so that it stays under this. */
const AGENT_MESH_BYTES = 40 * 1024 * 1024;
const BYTES_PER_RECT = 4 * (12 + 8) + 6 * 4;
const BOND_COLOR = 0xfff5e6e6;   // gl3d.ts draws bonds in (.90, .90, .96)
const BOND_SIDES = 6;

/** sRGB 0..255 to linear 0..1, as glTF wants colors. */
export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const LINEAR16 = Uint16Array.from(LINEAR, v => Math.round(v * 65535));

/** Writes the color of one point: linear, 16 bits per part. */
function putColor(out: Uint16Array, o: number, c: number): void {
  out[o] = LINEAR16[c & 255]!; out[o + 1] = LINEAR16[(c >>> 8) & 255]!; out[o + 2] = LINEAR16[(c >>> 16) & 255]!; out[o + 3] = (c >>> 24) * 257;
}

interface Shape { positions: Float32Array; normals?: Float32Array; indices: Uint32Array }

const SPHERES: Shape[] = [];
/** A sphere of radius 1: an icosahedron whose triangles are split `level` times. */
export function sphere(level: number): Shape {
  if (SPHERES[level]) return SPHERES[level]!;
  const t = (1 + Math.sqrt(5)) / 2, l = Math.sqrt(1 + t * t);
  const points = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
    .map(p => p.map(v => v / l));
  let tris = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]] as Array<[number, number, number]>;
  for (let s = 0; s < level; s++) {
    const between = new Map<number, number>();
    const mid = (a: number, b: number): number => {
      const key = Math.min(a, b) * 65536 + Math.max(a, b);
      let at = between.get(key);
      if (at === undefined) {
        const p = points[a]!.map((v, i) => v + points[b]![i]!), len = Math.sqrt(p[0]! ** 2 + p[1]! ** 2 + p[2]! ** 2);
        at = points.push(p.map(v => v / len)) - 1;
        between.set(key, at);
      }
      return at;
    };
    tris = tris.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]] as typeof tris; });
  }
  const positions = new Float32Array(points.flat());
  return SPHERES[level] = { positions, normals: positions, indices: new Uint32Array(tris.flat()) };
}

/** A cube of one unit around the origin, with flat sides. */
function cube(): Shape {
  const p: number[] = [], n: number[] = [], t: number[] = [];
  for (let ax = 0; ax < 3; ax++) for (const d of [-1, 1]) {
    const b = p.length / 3;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const at = [0, 0, 0], no = [0, 0, 0];
      at[ax] = d / 2; at[(ax + 1) % 3] = u / 2; at[(ax + 2) % 3] = v / 2; no[ax] = d;
      p.push(...at); n.push(...no);
    }
    t.push(...(d > 0 ? [b, b + 1, b + 2, b, b + 2, b + 3] : [b, b + 2, b + 1, b, b + 3, b + 2]));
  }
  return { positions: new Float32Array(p), normals: new Float32Array(n), indices: new Uint32Array(t) };
}

/** Collects the parts of the file. */
class Glb {
  readonly nodes: Array<Record<string, unknown>> = [];
  readonly roots: number[] = [];
  private readonly chunks: Uint8Array[] = [];
  private readonly views: unknown[] = [];
  private readonly accessors: unknown[] = [];
  private readonly meshes: unknown[] = [];
  private readonly materials: unknown[] = [];
  private readonly written = new Map<ArrayBufferView, number>();
  private length = 0;

  private add(a: Float32Array | Uint16Array | Uint32Array, type: 'SCALAR' | 'VEC3' | 'VEC4', bounds = false): number {
    const had = this.written.get(a);
    if (had !== undefined) return had;
    const more: Record<string, unknown> = {};
    if (bounds) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < a.length; i++) { const k = i % 3, v = a[i]!; if (v < min[k]!) min[k] = v; if (v > max[k]!) max[k] = v; }
      Object.assign(more, { min, max });
    }
    if (a instanceof Uint16Array) more.normalized = true;
    this.views.push({ buffer: 0, byteOffset: this.length, byteLength: a.byteLength, target: type === 'SCALAR' ? 34963 : 34962 });
    this.chunks.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    this.length += a.byteLength;   // always a multiple of 4: floats, 32-bit indices, 4 x 16 bits
    this.accessors.push({
      bufferView: this.views.length - 1, componentType: a instanceof Float32Array ? 5126 : a instanceof Uint16Array ? 5123 : 5125,
      count: a.length / (type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4), type, ...more,
    });
    this.written.set(a, this.accessors.length - 1);
    return this.accessors.length - 1;
  }

  /** `color`: the one color of this material. Without it the points carry the colors. */
  material(name: string, seeThrough: boolean, color?: number): number {
    const factor = color === undefined ? [1, 1, 1, 1] : [LINEAR[color & 255]!, LINEAR[(color >>> 8) & 255]!, LINEAR[(color >>> 16) & 255]!, (color >>> 24) / 255];
    return this.materials.push({
      name, pbrMetallicRoughness: { baseColorFactor: factor, metallicFactor: 0, roughnessFactor: 0.7 },
      ...(seeThrough ? { alphaMode: 'BLEND' } : {}),
    }) - 1;
  }

  mesh(name: string, parts: Array<Shape & { colors?: Uint16Array; material: number }>): number {
    return this.meshes.push({
      name,
      primitives: parts.map(p => ({
        attributes: {
          POSITION: this.add(p.positions, 'VEC3', true),
          ...(p.normals ? { NORMAL: p.normals === p.positions ? this.add(p.positions, 'VEC3', true) : this.add(p.normals, 'VEC3') } : {}),
          ...(p.colors ? { COLOR_0: this.add(p.colors, 'VEC4') } : {}),
        },
        indices: this.add(p.indices, 'SCALAR'), material: p.material,
      })),
    }) - 1;
  }

  /** An object. With `parent` it hangs under that one. */
  node(node: Record<string, unknown>, parent?: number): number {
    const at = this.nodes.push(node) - 1;
    if (parent === undefined) this.roots.push(at);
    else ((this.nodes[parent]!.children ??= []) as number[]).push(at);
    return at;
  }

  bytes(): Uint8Array {
    const json = new TextEncoder().encode(JSON.stringify({
      asset: { version: '2.0', generator: 'GenesisCA' }, scene: 0, scenes: [{ nodes: this.roots }],
      nodes: this.nodes, meshes: this.meshes, materials: this.materials, accessors: this.accessors, bufferViews: this.views,
      buffers: [{ byteLength: this.length }],
    }));
    const jsonLength = Math.ceil(json.length / 4) * 4, out = new Uint8Array(28 + jsonLength + this.length), head = new DataView(out.buffer);
    [0x46546c67, 2, out.length, jsonLength, 0x4e4f534a].forEach((v, i) => head.setUint32(i * 4, v, true));
    out.fill(32, 20, 20 + jsonLength);
    out.set(json, 20);
    head.setUint32(20 + jsonLength, this.length, true);
    head.setUint32(24 + jsonLength, 0x004e4942, true);
    let at = 28 + jsonLength;
    for (const c of this.chunks) { out.set(c, at); at += c.length; }
    return out;
  }
}

/** The different colors, or null when there are more than an object each can carry. */
function fewColors(colorAt: (k: number) => number, count: number): number[] | null {
  const seen = new Set<number>();
  for (let k = 0; k < count; k++) { const c = colorAt(k); if (c) seen.add(c); if (seen.size > MAX_OBJECT_COLORS) return null; }
  return [...seen];
}
const hex = (c: number): string => '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join('') + (c >>> 24 < 255 ? (c >>> 24).toString(16).padStart(2, '0') : '');

export function buildMesh(input: MeshInput, maxBytes = MAX_MESH_BYTES): MeshResult {
  const { W, H, D, clip, seeThrough } = input;
  const hx = (W - 1) / 2, hy = (H - 1) / 2, hz = (D - 1) / 2;
  const glb = new Glb();
  const result: MeshResult = { bytes: null, size: 0, cells: 0, agents: 0, bonds: 0, agentObjects: true, noSeparateCells: null };
  const tooLarge = (size: number): MeshResult => ({ ...result, size });
  /** The bytes of the arrays so far. */
  let size = 0;

  // --- cells ---
  if (input.colors) {
    const cells = shownCells(input.colors, W, H, D, clip, seeThrough);
    for (let i = 0; i < cells.length; i++) if (cells[i]) result.cells++;
    const colors = result.cells <= MAX_CELL_OBJECTS ? fewColors(i => cells[i]!, cells.length) : null;
    if (!colors) result.noSeparateCells = result.cells > MAX_CELL_OBJECTS ? 'many cells' : 'many colors';
    if (result.cells && input.separateCells && colors) {
      const shape = cube(), parent = glb.node({ name: 'Cells' });
      const meshOf = new Map(colors.map(c => [c, glb.mesh(`Cell ${hex(c)}`, [{ ...shape, material: glb.material(`Cell ${hex(c)}`, c >>> 24 < 255, c) }])]));
      for (let layer = 0, i = 0; layer < D; layer++) for (let row = 0; row < H; row++) for (let col = 0; col < W; col++, i++) {
        const c = cells[i]!;
        if (c) glb.node({ name: `Cell ${col} ${row} ${layer}`, mesh: meshOf.get(c)!, translation: [col - hx, hz - layer, row - hy] }, parent);
      }
    } else if (result.cells) {
      const faces = cellFaces(cells, W, H, D, Math.floor(maxBytes / BYTES_PER_RECT));
      if (!faces) return tooLarge(maxBytes);
      size += faces.count * BYTES_PER_RECT;
      const part = (clear: boolean, count: number) => {
        const positions = new Float32Array(count * 12), colors16 = new Uint16Array(count * 16), indices = new Uint32Array(count * 6), at = [0, 0, 0];
        for (let k = 0, n = 0; k < faces.count; k++) {
          const o = k * RECT, r = faces.rects, c = r[o + 6]!;
          if ((c >>> 24 < 255) !== clear) continue;
          const ax = r[o]! >> 1, front = r[o]! & 1, u = (ax + 1) % 3, v = (ax + 2) % 3;
          for (let p = 0; p < 4; p++) {
            at[ax] = r[o + 1]! + front; at[u] = r[o + 2]! + (p === 1 || p === 2 ? r[o + 4]! : 0); at[v] = r[o + 3]! + (p >= 2 ? r[o + 5]! : 0);
            const q = (n * 4 + p) * 3;
            positions[q] = at[0]! - W / 2; positions[q + 1] = D / 2 - at[2]!; positions[q + 2] = at[1]! - H / 2;
            putColor(colors16, (n * 4 + p) * 4, c);
          }
          // (column, layer down, row) is a turned space, not a mirrored one, so the corners keep their order.
          const b = n * 4, t = n * 6;
          indices[t] = b; indices[t + 1] = b + (front ? 1 : 2); indices[t + 2] = b + (front ? 2 : 1);
          indices[t + 3] = b; indices[t + 4] = b + (front ? 2 : 3); indices[t + 5] = b + (front ? 3 : 2);
          n++;
        }
        return { positions, colors: colors16, indices, material: glb.material(clear ? 'Cells, see-through' : 'Cells', clear) };
      };
      const solid = faces.count - faces.seeThrough;
      glb.node({ name: 'Cells', mesh: glb.mesh('Cells', [...(solid ? [part(false, solid)] : []), ...(faces.seeThrough ? [part(true, faces.seeThrough)] : [])]) });
    }
  }

  // --- agents ---
  const a = input.agents;
  if (a) {
    const zOf = (i: number): number => (a.z.length ? a.z[i]! : 0);
    const c32 = new Uint32Array(a.colors.slice(0, a.highWater * 4).buffer);
    const colorOf = (i: number): number => (seeThrough ? c32[i]! : (c32[i]! | 0xff000000) >>> 0);
    const shown = (i: number): boolean => !!a.alive[i] && a.radius[i]! > 0 && !!(colorOf(i) >>> 24)
      && insideClip(clip, a.x[i]! - hx, hy - a.y[i]!, hz - zOf(i));
    const ids: number[] = [];
    for (let i = 0; i < a.highWater; i++) if (shown(i)) ids.push(i);
    result.agents = ids.length;
    const place = (i: number): [number, number, number] => [a.x[i]! - hx, hz - zOf(i), a.y[i]! - hy];
    const colors = ids.length <= MAX_AGENT_OBJECTS ? fewColors(k => colorOf(ids[k]!), ids.length) : null;
    result.agentObjects = !!colors;
    if (ids.length && colors) {
      const shape = sphere(ids.length <= 1000 ? 3 : 2), parent = glb.node({ name: 'Agents' });
      const meshOf = new Map(colors.map(c => [c, glb.mesh(`Agent ${hex(c)}`, [{ ...shape, material: glb.material(`Agent ${hex(c)}`, c >>> 24 < 255, c) }])]));
      for (const i of ids) { const r = a.radius[i]!; glb.node({ name: `Agent ${i}`, mesh: meshOf.get(colorOf(i))!, translation: place(i), scale: [r, r, r] }, parent); }
    } else if (ids.length) {
      const bytesAt = (level: number): number => { const s = sphere(level); return ids.length * (s.positions.length / 3 * (12 + 12 + 8) + s.indices.length * 4); };
      let level = 3;
      while (level > 0 && bytesAt(level) > AGENT_MESH_BYTES) level--;
      size += bytesAt(level);
      if (size > maxBytes) return tooLarge(size);
      const s = sphere(level), points = s.positions.length / 3;
      const part = (clear: boolean) => {
        const mine = ids.filter(i => (colorOf(i) >>> 24 < 255) === clear);
        if (!mine.length) return [];
        const positions = new Float32Array(mine.length * points * 3), normals = new Float32Array(positions.length);
        const colors16 = new Uint16Array(mine.length * points * 4), indices = new Uint32Array(mine.length * s.indices.length);
        mine.forEach((i, n) => {
          const at = place(i), r = a.radius[i]!, c = colorOf(i);
          for (let p = 0, o = n * points * 3; p < points * 3; p++, o++) { positions[o] = at[p % 3]! + r * s.positions[p]!; normals[o] = s.positions[p]!; }
          for (let p = 0; p < points; p++) putColor(colors16, (n * points + p) * 4, c);
          for (let t = 0; t < s.indices.length; t++) indices[n * s.indices.length + t] = s.indices[t]! + n * points;
        });
        return [{ positions, normals, colors: colors16, indices, material: glb.material(clear ? 'Agents, see-through' : 'Agents', clear) }];
      };
      glb.node({ name: 'Agents', mesh: glb.mesh('Agents', [...part(false), ...part(true)]) });
    }

    // --- bonds: thin tubes from surface to surface, on a torus the short way ---
    const ends: Array<[number, number]> = [];
    for (let b = 0; b < a.bonds.length; b += 2) if (shown(a.bonds[b]!) && shown(a.bonds[b + 1]!)) ends.push([a.bonds[b]!, a.bonds[b + 1]!]);
    if (ends.length) {
      size += ends.length * (BOND_SIDES * 2 * 24 + BOND_SIDES * 6 * 4);
      if (size > maxBytes) return tooLarge(size);
      const positions = new Float32Array(ends.length * BOND_SIDES * 6), normals = new Float32Array(positions.length), indices = new Uint32Array(ends.length * BOND_SIDES * 6);
      // glTF axes: column, layer, row.
      const span = [W, D, H];
      let n = 0;
      for (const [i, j] of ends) {
        const from = place(i), way = place(j).map((v, k) => {
          let d = v - from[k]!;
          if (a.torus && span[k]! > 1) { if (d > span[k]! / 2) d -= span[k]!; else if (d < -span[k]! / 2) d += span[k]!; }
          return d;
        });
        const len = Math.sqrt(way[0]! ** 2 + way[1]! ** 2 + way[2]! ** 2);
        if (len < 1e-6) continue;
        const [x, y, z] = way.map(v => v / len) as [number, number, number];
        // A little inside the spheres, so that no gap can be seen at their flat triangles.
        const start = Math.min(a.radius[i]! * 0.9, len * 0.45), end = len - Math.min(a.radius[j]! * 0.9, len * 0.45);
        const r = 0.2 * Math.min(a.radius[i]!, a.radius[j]!);
        // Two directions across the tube.
        const [ex, ey, ez] = Math.abs(y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        let ux = y * ez! - z * ey!, uy = z * ex! - x * ez!, uz = x * ey! - y * ex!;
        const ul = Math.sqrt(ux * ux + uy * uy + uz * uz); ux /= ul; uy /= ul; uz /= ul;
        const vx = y * uz - z * uy, vy = z * ux - x * uz, vz = x * uy - y * ux;
        const first = n * BOND_SIDES * 2;
        for (let s = 0; s < BOND_SIDES; s++) {
          const w = s * 2 * Math.PI / BOND_SIDES, c = Math.cos(w), q = Math.sin(w), nx = ux * c + vx * q, ny = uy * c + vy * q, nz = uz * c + vz * q;
          for (let e = 0; e < 2; e++) {
            const o = (first + s * 2 + e) * 3, t = e ? end : start;
            positions[o] = from[0] + x * t + nx * r; positions[o + 1] = from[1] + y * t + ny * r; positions[o + 2] = from[2] + z * t + nz * r;
            normals[o] = nx; normals[o + 1] = ny; normals[o + 2] = nz;
          }
          const p = first + s * 2, p2 = first + ((s + 1) % BOND_SIDES) * 2, t = (n * BOND_SIDES + s) * 6;
          indices[t] = p; indices[t + 1] = p2; indices[t + 2] = p2 + 1; indices[t + 3] = p; indices[t + 4] = p2 + 1; indices[t + 5] = p + 1;
        }
        n++;
      }
      result.bonds = n;
      if (n) glb.node({
        name: 'Bonds',
        mesh: glb.mesh('Bonds', [{ positions: positions.slice(0, n * BOND_SIDES * 6), normals: normals.slice(0, n * BOND_SIDES * 6), indices: indices.slice(0, n * BOND_SIDES * 6), material: glb.material('Bonds', false, BOND_COLOR) }]),
      });
    }
  }
  if (!glb.nodes.length) return result;
  result.bytes = glb.bytes();
  result.size = result.bytes.length;
  return result;
}
