// Export mesh (.glb) and Save SVG: what is in the files, by value.
//
// The files are read back here by a small reader of its own (GLB) and drawn by librsvg (SVG),
// and compared with the board they were made from. Each check has a control: the same check on
// a source with one line broken must fail.
//
//   node scripts/test-mesh-svg-export.mjs
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What a control breaks, and the check that must then fail. */
const BROKEN = [
  ['cellFaces.ts', "if (!n || (n >>> 24 < 255 && n !== c))", 'if (!n || n !== c)', 'cells: exactly the outside'],
  ['cellFaces.ts', 'mask[m + h * nu + k] !== c', '!mask[m + h * nu + k]', 'cells: exactly the outside'],
  ['glb.ts', 'b + (front ? 1 : 2); indices', 'b + (front ? 2 : 1); indices', 'cells: closed, looking outward'],
  ['glb.ts', 'D / 2 - at[2]!', 'at[2]! - D / 2', 'cells: place and direction'],
  ['cellFaces.ts', 'hy - row', 'row - hy', 'cells: clip interval'],
  ['cellFaces.ts', 'seeThrough ? c :', 'c ? c :', 'cells: solid without Alpha blend'],
  ['cellFaces.ts', 'n >>> 24 < 255 && ', '', 'cells: see-through'],
  ['glb.ts', "alphaMode: 'BLEND'", "alphaMode: 'OPAQUE'", 'cells: see-through'],
  ['glb.ts', 'translation: [col - hx, hz - layer, row - hy]', 'translation: [col, hz - layer, row - hy]', 'cells: separate objects'],
  ['glb.ts', "result.cells > MAX_CELL_OBJECTS ? 'many cells'", "result.cells < 0 ? 'many cells'", 'cells: too many to be separate'],
  ['glb.ts', '!!a.alive[i] &&', '', 'agents: one object each'],
  ['glb.ts', 'at[p % 3]! + r *', 'at[p % 3]! + 1 *', 'agents: one mesh with many colors'],
  ['glb.ts', 'a.torus && span', 'span[k]! < 0 && span', 'bonds: short way on a torus'],
  ['glb.ts', 'Math.floor(maxBytes / BYTES_PER_RECT)', 'Infinity', 'mesh: too large'],
  ['glb.ts', '* 257', '* 256', 'cells: exactly the outside'],
  ['boardSvg.ts', "d & 1 ? 'v'", "d & 2 ? 'v'", 'svg: every cell'],
  ['boardSvg.ts', "opacity('fill-opacity', c >>> 24)", "''", 'svg: see-through cells'],
  ['boardSvg.ts', 'x="${x * w}"', 'x="0"', 'svg: repeated world'],
  ['boardSvg.ts', 'Math.max(0, Math.floor(view.x))', '0', 'svg: only what the view shows'],
  ['boardSvg.ts', 'if (a.torus)', 'if (!a)', 'svg: agents and bonds'],
  ['boardSvg.ts', "ch === '<' ? '&lt;'", "ch === '<' ? '<'", 'svg: glyphs'],
  ['boardSvg.ts', 'if (size > max)', 'if (size < 0)', 'svg: too large'],
  ['boardSvg.ts', 'if (input.backdrop && behind)', 'if (input.backdrop)', 'svg: map and sprites'],
];

async function sources(broken) {
  let used = !broken;
  const { outputFiles } = await build({
    stdin: { contents: "export * from './src/simulator/export/glb'; export * from './src/simulator/export/boardSvg'; export * from './src/simulator/export/cellFaces';", resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', write: false, logLevel: 'error',
    plugins: [{ name: 'broken', setup(b) {
      b.onLoad({ filter: /simulator[\\/]export[\\/].*\.ts$/ }, ({ path }) => {
        let contents = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
        if (broken && path.endsWith(broken[0])) {
          if (!contents.includes(broken[1])) throw new Error(`the control no longer finds "${broken[1]}" in ${broken[0]}`);
          contents = contents.replace(broken[1], broken[2]);
          used = true;
        }
        return { contents, loader: 'ts' };
      });
    } }],
  });
  if (!used) throw new Error(`no such file: ${broken[0]}`);
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
}

// --- reading a GLB ---
function readGlb(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), u = o => v.getUint32(o, true);
  if (u(0) !== 0x46546c67 || u(4) !== 2 || u(8) !== bytes.length) throw new Error('not a GLB of this length');
  const jl = u(12), g = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl))), bin = 28 + jl;
  if (jl % 4 || u(20 + jl) !== bytes.length - bin || g.buffers[0].byteLength !== bytes.length - bin) throw new Error('the parts have wrong lengths');
  const array = n => {
    const a = g.accessors[n], w = g.bufferViews[a.bufferView], size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type] * a.count, T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
    if (w.byteLength !== size * T.BYTES_PER_ELEMENT || w.byteOffset % 4) throw new Error('an array does not fit its view');
    const at = bin + w.byteOffset, out = new T(bytes.slice(at, at + w.byteLength).buffer);
    if (a.min) for (let i = 0; i < out.length; i++) if (out[i] < a.min[i % 3] || out[i] > a.max[i % 3]) throw new Error('min or max is wrong');
    return out;
  };
  const primitives = m => g.meshes[m].primitives.map(p => ({
    pos: array(p.attributes.POSITION), nor: p.attributes.NORMAL !== undefined && array(p.attributes.NORMAL), col: p.attributes.COLOR_0 !== undefined && array(p.attributes.COLOR_0),
    idx: array(p.indices), mat: g.materials[p.material],
  }));
  return { g, primitives, node: name => g.nodes.find(n => n.name === name) };
}
const srgb = l => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
const volume = p => { let v = 0; for (let i = 0; i < p.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => p.pos.slice(p.idx[i + k] * 3, p.idx[i + k] * 3 + 3)); v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); } return v / 6; };

// --- boards ---
const random = seed => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rgba = (r, g, b, a = 255) => (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
const PAL = [rgba(224, 32, 32), rgba(64, 192, 32), rgba(32, 128, 224), rgba(128, 128, 128)];
function board(n, fill, seed = 5, pal = PAL) { const r = random(seed); return Uint32Array.from({ length: n }, () => (r() < fill ? pal[Math.floor(r() * pal.length) % pal.length] : 0)); }
const bytes = c => new Uint8ClampedArray(c.slice().buffer);
const cellsOnly = (c, W, H, D, more = {}) => ({ W, H, D, colors: bytes(c), agents: null, clip: null, seeThrough: false, separateCells: false, ...more });
const crowd = (list, more = {}) => ({
  highWater: list.length, x: Float32Array.from(list, a => a.x), y: Float32Array.from(list, a => a.y), z: Float32Array.from(list, a => a.z ?? 0), radius: Float32Array.from(list, a => a.r ?? 1),
  alive: Uint8Array.from(list, a => (a.dead ? 0 : 1)), colors: bytes(Uint32Array.from(list, a => a.c ?? PAL[0])), bonds: new Int32Array(0), torus: false, ...more,
});
/** The faces of a mesh of cells, one per cell side: "axis place u v direction" → color. */
function facesOf(prims, W, H, D) {
  const out = new Map();
  for (const p of prims) for (let q = 0; q < p.pos.length / 12; q++) {
    const pts = [0, 1, 2, 3].map(k => { const o = (q * 4 + k) * 3; return [p.pos[o] + W / 2, p.pos[o + 2] + H / 2, D / 2 - p.pos[o + 1]]; });
    const lo = [0, 1, 2].map(k => Math.min(...pts.map(x => x[k]))), hi = [0, 1, 2].map(k => Math.max(...pts.map(x => x[k])));
    const ax = [0, 1, 2].find(k => lo[k] === hi[k]), u = (ax + 1) % 3, v = (ax + 2) % 3;
    // Which way it looks, from the order of its corners. (column, row, layer) is mirrored to the file.
    const [a, b, c] = [0, 1, 2].map(k => { const o = p.idx[q * 6 + k] * 3; return [p.pos[o], p.pos[o + 1], p.pos[o + 2]]; });
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const dir = Math.sign(ax === 0 ? n[0] : ax === 1 ? n[2] : -n[1]);
    const co = p.col.slice(q * 16, q * 16 + 4), color = rgba(srgb(co[0] / 65535), srgb(co[1] / 65535), srgb(co[2] / 65535), co[3] / 257);
    for (let i = lo[u]; i < hi[u]; i++) for (let j = lo[v]; j < hi[v]; j++) { const key = `${ax} ${lo[ax]} ${i} ${j} ${dir}`; if (out.has(key)) throw new Error(`twice the same face: ${key}`); out.set(key, color); }
  }
  return out;
}
function outside(c, W, H, D, rule = (a, b) => !b) {
  const out = new Map(), dims = [W, H, D], at = p => (p.some((v, k) => v < 0 || v >= dims[k]) ? 0 : c[p[2] * W * H + p[1] * W + p[0]]);
  for (let z = 0; z < D; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = [x, y, z], a = at(p);
    if (a) for (let ax = 0; ax < 3; ax++) for (const d of [-1, 1]) { const q = [...p]; q[ax] += d; if (rule(a, at(q))) out.set(`${ax} ${p[ax] + (d > 0 ? 1 : 0)} ${p[(ax + 1) % 3]} ${p[(ax + 2) % 3]} ${d}`, a); }
  }
  return out;
}
const same = (a, b) => (a.size !== b.size ? `${a.size} faces, not ${b.size}` : [...b].map(([k, v]) => (a.get(k) === v ? '' : `face ${k}: ${a.get(k)?.toString(16)}, not ${v.toString(16)}`)).find(Boolean) ?? '');
const near = (a, b, e = 1e-4) => a.length === b.length && [...a].every((v, i) => Math.abs(v - b[i]) < e);

// --- drawing an SVG ---
const svgText = parts => parts.join('');
async function drawn(svg, w, h, k) {
  const { data, info } = await sharp(Buffer.from(svg)).resize(w * k, h * k, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return (x, y) => [...data.subarray((Math.floor(y * k) * info.width + Math.floor(x * k)) * 4, (Math.floor(y * k) * info.width + Math.floor(x * k)) * 4 + 4)];
}
const flat = (c, w, h, more = {}) => ({ w, h, scale: 8, view: { x: 0, y: 0, w, h }, tiles: [[0, 0]], background: null, backdrop: null, colors: c && bytes(c), glyphs: null, gridlines: false, agents: null, images: [], ...more });
const parts = c => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24];
/** Every cell of the view has its color (`want(col, row)`), looked at in the middle. */
async function eachCell(svg, w, h, want) {
  const at = await drawn(svg, w, h, 8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const got = at(x + 0.5, y + 0.5), c = want(x, y);
    if (c ? parts(c).some((v, i) => Math.abs(v - got[i]) > 2) : got[3]) return `cell ${x},${y}: ${got}, not ${parts(c)}`;
  }
  return '';
}

const CHECKS = {
  'cells: exactly the outside': M => {
    const [W, H, D] = [9, 7, 5], c = board(W * H * D, 0.6), f = readGlb(M.buildMesh(cellsOnly(c, W, H, D)).bytes);
    return same(facesOf(f.primitives(0), W, H, D), outside(c, W, H, D));
  },
  'cells: closed, looking outward': M => {
    const [W, H, D] = [9, 7, 5], c = board(W * H * D, 0.6), r = M.buildMesh(cellsOnly(c, W, H, D)), v = volume(readGlb(r.bytes).primitives(0)[0]), n = c.filter(Boolean).length;
    return Math.abs(v - n) > 1e-3 || r.cells !== n ? `volume ${v}, ${r.cells} cells, not ${n}` : '';
  },
  'cells: place and direction': M => {
    // Column 4 of 5, row 0 of 4, layer 0 of 3: right, at the back, on top.
    const c = new Uint32Array(60); c[4] = PAL[0];
    const p = readGlb(M.buildMesh(cellsOnly(c, 5, 4, 3)).bytes).primitives(0)[0].pos, lo = [0, 1, 2].map(k => Math.min(...p.filter((_, i) => i % 3 === k)));
    return near(lo, [1.5, 0.5, -2]) ? '' : `it begins at ${lo}`;
  },
  'cells: clip interval': M => {
    const [W, H, D] = [9, 7, 5], c = board(W * H * D, 1);
    const count = clip => { const r = M.buildMesh(cellsOnly(c, W, H, D, { clip: { forward: [0, 0, -1], ...clip } })), v = volume(readGlb(r.bytes).primitives(0)[0]); return Math.abs(v - r.cells) < 1e-3 ? r : { cells: `open: ${v}` }; };
    const x = count({ axis: 'x', lo: -1, hi: 1 }).cells, cam = count({ axis: 'camera', lo: 0.5, hi: 9 }).cells;
    // The upper part along Y is the first rows: those with a high Y.
    const y = readGlb(count({ axis: 'y', lo: 2.5, hi: 9 }).bytes).primitives(0)[0].pos.filter((_, i) => i % 3 === 2);
    return x !== 3 * H * D ? `x: ${x}` : cam !== W * H * 2 ? `camera: ${cam}` : Math.max(...y) !== -H / 2 + 1 ? `y: rows up to ${Math.max(...y) + H / 2}` : '';
  },
  'cells: solid without Alpha blend': M => {
    const c = Uint32Array.of(rgba(10, 20, 30, 90), rgba(200, 20, 30, 90)), f = readGlb(M.buildMesh(cellsOnly(c, 2, 1, 1)).bytes), p = f.primitives(0);
    return p.length !== 1 || p[0].mat.alphaMode ? 'not one solid part' : same(facesOf(p, 2, 1, 1), outside(c.map(v => v | 0xff000000), 2, 1, 1));
  },
  'cells: see-through': M => {
    // solid, clear, the same clear color, solid: one looks through the clear ones at the solid ones.
    const s = PAL[0], t = rgba(10, 200, 30, 90), c = Uint32Array.of(s, t, t, s, PAL[1]);
    const f = readGlb(M.buildMesh(cellsOnly(c, 5, 1, 1, { seeThrough: true })).bytes), p = f.primitives(0);
    if (p.length !== 2 || p[0].mat.alphaMode || p[1].mat.alphaMode !== 'BLEND') return 'not a solid and a see-through part';
    return same(facesOf(p, 5, 1, 1), outside(c, 5, 1, 1, (a, b) => !b || (b >>> 24 < 255 && a !== b)));
  },
  'cells: separate objects': M => {
    const [W, H, D] = [4, 3, 3], c = board(W * H * D, 1), f = readGlb(M.buildMesh(cellsOnly(c, W, H, D, { separateCells: true })).bytes);
    const kids = f.node('Cells').children.map(i => f.g.nodes[i]);
    if (kids.length !== 36 || f.g.meshes.length !== 4) return `${kids.length} objects, ${f.g.meshes.length} meshes`;
    if (Math.abs(volume(f.primitives(kids[0].mesh)[0]) - 1) > 1e-6) return 'a cell is not a cube of one unit';
    const last = f.node('Cell 3 1 2'), q = f.primitives(last.mesh)[0].mat.pbrMetallicRoughness.baseColorFactor;
    if (!near(last.translation, [1.5, -1, 0])) return `cell 3 1 2 is at ${last.translation}`;
    return rgba(srgb(q[0]), srgb(q[1]), srgb(q[2])) === c[2 * 12 + 4 + 3] ? '' : 'it has another color';
  },
  'cells: too many to be separate': M => {
    const a = M.buildMesh(cellsOnly(board(28 * 28 * 28, 1), 28, 28, 28, { separateCells: true })), many = Uint32Array.from({ length: 300 }, (_, i) => rgba(i & 255, i >> 8, 0));
    const b = M.buildMesh(cellsOnly(many, 300, 1, 1, { separateCells: true })), c = M.buildMesh(cellsOnly(board(27, 1), 3, 3, 3));
    return a.noSeparateCells !== 'many cells' || b.noSeparateCells !== 'many colors' || c.noSeparateCells !== null ? `${a.noSeparateCells}, ${b.noSeparateCells}, ${c.noSeparateCells}`
      : readGlb(a.bytes).g.nodes.length !== 1 ? 'it did not become one mesh' : '';
  },
  'agents: one object each': M => {
    const agents = crowd([{ x: 1, y: 2, z: 3, r: 2 }, { x: 5, y: 5, dead: true }, { x: 9, y: 0, z: 0, r: 0.5, c: PAL[1] }, { x: 4, y: 4, z: 4, r: 1 }]);
    const clip = { axis: 'x', lo: -9, hi: 3, forward: [0, 0, 1] };
    const f = readGlb(M.buildMesh({ W: 11, H: 11, D: 5, colors: null, agents, clip: null, seeThrough: false, separateCells: false }).bytes), kids = f.node('Agents').children.map(i => f.g.nodes[i]);
    if (kids.length !== 3 || f.g.meshes.length !== 2) return `${kids.length} objects, ${f.g.meshes.length} meshes`;
    if (!near(kids[0].translation, [-4, -1, -3]) || !near(kids[0].scale, [2, 2, 2])) return `agent 0: ${JSON.stringify(kids[0])}`;
    const s = f.primitives(kids[0].mesh)[0];
    for (let i = 0; i < s.pos.length; i += 3) if (Math.abs(Math.hypot(s.pos[i], s.pos[i + 1], s.pos[i + 2]) - 1) > 1e-5) return 'not a sphere of radius 1';
    if (volume(s) < 4.1 || volume(s) > 4.19) return `the sphere has a volume of ${volume(s)}`;
    const cut = M.buildMesh({ W: 11, H: 11, D: 5, colors: null, agents, clip, seeThrough: false, separateCells: false });
    return cut.agents === 2 ? '' : `the clip interval leaves ${cut.agents} agents, not 2`;
  },
  'agents: one mesh with many colors': M => {
    const list = Array.from({ length: 300 }, (_, i) => ({ x: i, y: 0, z: 1, r: 0.25 + i / 1000, c: rgba(i & 255, i >> 8, 7) }));
    const r = M.buildMesh({ W: 300, H: 1, D: 3, colors: null, agents: crowd(list), clip: null, seeThrough: false, separateCells: false }), f = readGlb(r.bytes);
    if (r.agentObjects || f.g.nodes.length !== 1) return 'not one mesh';
    const p = f.primitives(0)[0], n = p.pos.length / 900;
    for (const i of [0, 7, 299]) for (let k = 0; k < n; k++) {
      const o = (i * n + k) * 3, d = Math.hypot(p.pos[o] - (i - 149.5), p.pos[o + 1], p.pos[o + 2]), q = p.col.slice((i * n + k) * 4, (i * n + k) * 4 + 3);
      if (Math.abs(d - list[i].r) > 1e-4) return `agent ${i} has a radius of ${d}`;
      if (rgba(...[...q].map(v => srgb(v / 65535))) !== list[i].c) return `agent ${i} has another color`;
    }
    const w = list.reduce((s, a) => s + 4 / 3 * Math.PI * a.r ** 3, 0), v = volume(p);
    return v > w * 0.9 && v < w ? '' : `volume ${v} of ${w}`;
  },
  'bonds: short way on a torus': M => {
    const agents = crowd([{ x: 1, y: 5, z: 5 }, { x: 19, y: 5, z: 5 }, { x: 10, y: 5, z: 5 }, { x: 10, y: 10, z: 5 }], { bonds: Int32Array.of(0, 1, 2, 3), torus: true });
    const r = M.buildMesh({ W: 20, H: 20, D: 20, colors: null, agents, clip: null, seeThrough: false, separateCells: false }), f = readGlb(r.bytes), p = f.primitives(f.node('Bonds').mesh)[0], half = p.pos.length / 2;
    const span = (a, k) => { const v = a.filter((_, i) => i % 3 === k); return Math.max(...v) - Math.min(...v); }, one = span(p.pos.slice(0, half), 0), two = span(p.pos.slice(half), 2);
    if (r.bonds !== 2 || volume(p) <= 0) return `${r.bonds} bonds, volume ${volume(p)}`;
    return one < 1 && Math.abs(two - 3.2) < 0.01 ? '' : `lengths ${one} and ${two}`;
  },
  'mesh: too large': M => {
    const c = board(1000, 0.5), all = M.buildMesh(cellsOnly(c, 10, 10, 10)), none = M.buildMesh(cellsOnly(c, 10, 10, 10), 20_000), empty = M.buildMesh(cellsOnly(new Uint32Array(8), 2, 2, 2));
    const agents = crowd(Array.from({ length: 300 }, (_, i) => ({ x: i, y: 0, c: rgba(i & 255, i >> 8, 7) }))), crowded = M.buildMesh({ W: 300, H: 1, D: 3, colors: null, agents, clip: null, seeThrough: false, separateCells: false }, 20_000);
    return !all.bytes || none.bytes || none.size < 20_000 || crowded.bytes || empty.bytes || empty.size ? `${all.size}, ${none.size}, ${crowded.size}, ${empty.size}` : '';
  },

  'svg: every cell': async M => {
    // Two colors and nothing between: holes, corners that touch, islands. Then five with empty cells.
    const a = board(40 * 30, 1, 3, PAL.slice(0, 2)), b = board(40 * 30, 0.7, 9);
    return await eachCell(svgText(M.buildSvg(flat(a, 40, 30))), 40, 30, (x, y) => a[y * 40 + x]) || eachCell(svgText(M.buildSvg(flat(b, 40, 30))), 40, 30, (x, y) => b[y * 40 + x]);
  },
  'svg: see-through cells': async M => { const c = board(20 * 20, 0.8, 4, [rgba(200, 10, 90, 120), PAL[1]]); return eachCell(svgText(M.buildSvg(flat(c, 20, 20))), 20, 20, (x, y) => c[y * 20 + x]); },
  'svg: repeated world': async M => {
    const c = board(6 * 5, 1), svg = svgText(M.buildSvg(flat(c, 6, 5, { view: { x: -3, y: -2, w: 12, h: 9 }, tiles: [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] })));
    return eachCell(svg, 12, 9, (x, y) => c[((y - 2 + 5) % 5) * 6 + ((x - 3 + 6) % 6)]);
  },
  'svg: only what the view shows': async M => {
    const c = board(60 * 60, 1), svg = svgText(M.buildSvg(flat(c, 60, 60, { view: { x: 20, y: 30, w: 10, h: 8 } }))), all = svgText(M.buildSvg(flat(c, 60, 60)));
    return svg.length > all.length / 20 ? `${svg.length} characters of ${all.length}` : eachCell(svg, 10, 8, (x, y) => c[(y + 30) * 60 + x + 20]);
  },
  'svg: agents and bonds': async M => {
    const agents = { ...crowd([{ x: 2, y: 10, r: 1 }, { x: 18, y: 10, r: 1.5, c: PAL[1] }, { x: 10, y: 4, r: 2, c: PAL[2] }, { x: 10, y: 16, dead: true }], { bonds: Int32Array.of(0, 1), torus: true }), outlines: true, sprites: null };
    const svg = svgText(M.buildSvg(flat(null, 20, 20, { agents }))), at = await drawn(svg, 20, 20, 8);
    const near3 = (p, c) => parts(c).every((v, i) => Math.abs(v - p[i]) < 3);
    if (!near3(at(2, 10), PAL[0]) || !near3(at(18, 11), PAL[1]) || !near3(at(10, 5.5), PAL[2])) return 'a circle is missing';
    if (at(10, 6.3)[3] || at(10, 16)[3] || at(10, 10)[3]) return 'there is something where nothing should be';
    return at(0.5, 10)[3] > 100 && (svg.match(/<circle/g).length === 3) ? '' : 'no bond across the edge';
  },
  'svg: glyphs': async M => {
    const codes = new Uint32Array(16), colors = new Uint32Array(16).fill(rgba(255, 0, 0));
    codes.set([0x3c, 0x26, 0x2588, 0x1f600, 7, 0xd800]);
    const svg = svgText(M.buildSvg(flat(board(16, 1), 4, 4, { glyphs: { codes, colors } }))), texts = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)">([^<]*)</g)].map(m => m[3]);
    if (texts.join('|') !== '&lt;|&amp;|█|😀') return texts.join('|');
    const at = await drawn(svg, 4, 4, 32);
    return at(2.5, 0.5)[0] > 250 && at(2.5, 0.5)[1] < 5 ? '' : `the block has the color ${at(2.5, 0.5)}`;
  },
  'svg: map and sprites': async M => {
    const png = c => sharp({ create: { width: 2, height: 1, channels: 4, background: c } }).png().toBuffer().then(b => `data:image/png;base64,${b.toString('base64')}`);
    const map = { href: await png('#0000ff'), opacity: 1 }, images = [await png('#00ff00')], half = Uint32Array.from({ length: 100 }, (_, i) => (i % 10 < 5 ? PAL[0] : 0));
    const agents = { ...crowd([{ x: 7, y: 5 }, { x: 2, y: 2 }, { x: 7, y: 8 }]), outlines: false, sprites: { image: Int32Array.of(0, -1, 0), width: Float32Array.of(4, 0, 4), height: Float32Array.of(1, 0, 1), turn: Float32Array.of(90, 0, 0) } };
    const svg = svgText(M.buildSvg(flat(half, 10, 10, { backdrop: map, images, agents }))), at = await drawn(svg, 10, 10, 8);
    if (svg.split(images[0]).length !== 2) return 'the picture of the sprites is not there exactly once';
    if (at(9.5, 1)[2] < 250 || at(1, 9)[0] < 200) return 'the map is not behind the cells';
    if (at(7, 6.5)[1] < 250 || at(8.5, 5)[1] > 5 || at(8.5, 8)[1] < 250) return 'a sprite has another place, size or turn';
    return svgText(M.buildSvg(flat(board(100, 1), 10, 10, { backdrop: map }))).includes('<image') ? 'a map that nobody sees is in the file' : '';
  },
  'svg: too large': M => (M.buildSvg(flat(board(900, 1), 30, 30), 5000) || !M.buildSvg(flat(board(900, 1), 30, 30), 100_000) ? 'the limit is not kept' : ''),
};

let failed = 0;
const run = async (M, name) => { try { return await CHECKS[name](M); } catch (e) { return `it stopped: ${e.message.split('\n')[0]}`; } };
const M = await sources();
for (const name of Object.keys(CHECKS)) {
  const bad = await run(M, name);
  if (bad) failed++;
  console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
}
const held = await Promise.all(BROKEN.map(async b => ((await run(await sources(b), b[3])) ? 0 : (console.log(`✗ control: "${b[3]}" does not notice ${b[0]}: ${b[2] || '(nothing)'}`), 1))));
const unnoticed = held.reduce((a, b) => a + b, 0);
if (!unnoticed) console.log(`✓ all ${BROKEN.length} controls fail as they should`);
const without = Object.keys(CHECKS).filter(n => !BROKEN.some(b => b[3] === n));
if (without.length) { console.log(`✗ without a control: ${without.join(', ')}`); failed++; }
process.exitCode = failed + unnoticed ? 1 : 0;
