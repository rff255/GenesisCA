// Save SVG and Export mesh in the REAL app: pressed in their menus while the simulation runs, on
// every engine. The file must be the board that the worker holds at that moment, which with WebGPU
// is not what the page has. The files themselves are looked at in test-mesh-svg-export.mjs.
//
//   node scripts/verify-app-export.mjs               (JavaScript and WebAssembly, about a minute)
//   node scripts/verify-app-export.mjs --card        (WebGPU, with the real card)
//   node scripts/verify-app-export.mjs --card --old  (the control: without reading the card, must fail.
//                     Only the cells: the agents of these models are read after every generation anyway)
//   node scripts/verify-app-export.mjs --small       (what is said when a file is large or too large)
//     --only="part of a name"   --keep=folder   (writes the files and pictures of the dialogs there)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = n => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? '';
const CARD = process.argv.includes('--card'), OLD = process.argv.includes('--old'), SMALL = process.argv.includes('--small'), only = arg('only'), keep = arg('keep');
const READS = ['if (webgpuRuntime && gridColorsMirrorStale()) await readbackColors(webgpuRuntime, colors);\n          await ensureAgentStoreFresh();\n          const cells'];
const server = await createServer({
  root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'),
  server: { port: SMALL ? 51871 : OLD ? 51861 : CARD ? 51851 : 51841, strictPort: false, hmr: false, watch: null },
  plugins: SMALL ? [{
    // The same limits for small files: an SVG is large from 1 KB and too large from 20 KB, a mesh too large from 20 KB.
    name: 'small', enforce: 'pre',
    transform(code, id) {
      if (!/simulator\/export\/(glb|boardSvg)\.ts$/.test(id.split('?')[0].replaceAll('\\', '/'))) return null;
      const out = code.replace(/export const (MAX_MESH_BYTES|MAX_SVG_BYTES) = [^;]+;/, 'export const $1 = 20000;').replace(/export const LARGE_SVG_BYTES = [^;]+;/, 'export const LARGE_SVG_BYTES = 1000;');
      if (out === code) throw new Error('the limits are somewhere else now');
      return out;
    },
  }] : OLD ? [{
    name: 'old', enforce: 'pre',
    transform(code, id) {
      if (id.split('?')[0].endsWith('/SimulatorView.tsx')) return code.replace(': agentSphere3DActiveRef.current ? agentSphereCanvasRef.current : null;', ': null;');
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('src/simulator/engine/sim.worker.ts')) return null;
      code = code.replaceAll('\r\n', '\n');
      for (const r of READS) { if (!code.includes(r)) throw new Error('the control no longer finds where the card is read'); code = code.replace(r, 'const cells'); }
      return code;
    },
  }] : [],
});
await server.listen();
const app = await startApp(server.resolvedUrls.local[0], { card: CARD });
await app.open();
if (keep) mkdirSync(keep, { recursive: true });
let failed = 0;
const check = async (name, fn) => {
  if (!name.includes(only)) return;
  app.errors.length = 0;
  let bad;
  try { bad = await fn(name); } catch (e) { bad = String(e.message ?? e); }
  if (!bad && app.errors.length) bad = `uncaught: ${app.errors[0].slice(0, 200)}`;
  if (bad) failed++;
  console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
};
const load = async (name, engine, change) => {
  const m = await app.eval(async (name, engine) => {
    const m = await (await fetch(`/models/${encodeURIComponent(name)}.gcaproj`)).json();
    Object.assign(m.properties, { engine, useWebGPU: engine === 'webgpu', useWasm: engine === 'wasm' });
    if (m.centerBased) m.centerBased.agentTarget = engine;
    return m;
  }, name, engine);
  change?.(m);
  await app.load(m, { asIs: true });
  await app.mode('Simulator');
  await app.sleep(500);   // the card is still busy with the shaders
  await app.steps(2, 0);
};
const chip = () => app.eval(() => [...document.querySelectorAll('span')].find(s => s.textContent.startsWith('⚙ ') && !s.children.length)?.textContent.slice(2));
const dialog = () => app.until(() => {
  const d = document.querySelector('[data-capture-review]'), b = d && [...d.querySelectorAll('button')].pop();
  return b && !b.disabled && d.querySelector('img')?.complete ? d.innerText : '';
});
/** What the worker holds. The dialog has paused the run, so it is the moment of the file. */
const state = () => app.eval(() => new Promise(done => {
  const w = window.__simWorker;
  const got = e => {
    if (e.data?.type !== 'state') return;
    w.removeEventListener('message', got);
    const s = e.data, a = s.agents, list = (T, b) => [...new T(b)];
    done({
      generation: s.generation, w: s.width, h: s.height, d: s.depth,
      cells: s.attributes.alive ? list(Uint8Array, s.attributes.alive.buffer) : null,
      agents: a && { alive: list(Uint8Array, a.alive), x: list(Float64Array, a.x), y: list(Float64Array, a.y), z: a.z && list(Float64Array, a.z), r: list(Float64Array, a.radius), rgba: list(Uint8Array, a.colors) },
    });
  };
  w.addEventListener('message', got);
  w.postMessage({ type: 'getState' });
}));
/** Presses an entry of a menu while the simulation runs, and then the last button of the dialog. */
async function exported(name, menu, entry, inDialog, wait = 20) {
  await app.click('css:canvas', { dx: -300, dy: -200 }).catch(() => {});
  await app.eval(() => {
    document.activeElement?.blur();
    if (!window.__made) { window.__made = []; const old = URL.createObjectURL; URL.createObjectURL = b => { window.__made.push(b); return old.call(URL, b); }; HTMLAnchorElement.prototype.click = function () { window.__name = this.download; }; }
  });
  const before = await app.generation();
  await app.click('css:button[title^="Play"]');
  for (let i = 0; (await app.generation()) < before + wait; i++) { if (i > 200) throw new Error('it does not run'); await app.sleep(25); }
  await app.move(`css:button[title^="${menu}"]`);
  await app.sleep(150);
  await app.click(entry);
  let text = await dialog();
  if (inDialog) { await inDialog(); text = await dialog(); }
  const s = await state();
  if (keep) await picture(join(keep, `${name}.dialog.png`));
  await app.eval(() => { const b = [...document.querySelectorAll('[data-capture-review] button')].pop(); window.__made.length = 0; b.click(); });
  await app.until(() => !document.querySelector('[data-capture-review]'));
  const file = Buffer.from(await app.eval(async () => {
    const u = new Uint8Array(await window.__made.pop().arrayBuffer());
    let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode(...u.subarray(i, i + 32768));
    return btoa(t);
  }), 'base64'), filename = await app.eval(() => window.__name);
  if (keep) writeFileSync(join(keep, `${name}.${filename.split('.').pop()}`), file);
  await app.sleep(300);
  const runs = await app.generation();
  await app.sleep(500);
  if ((await app.generation()) === runs) throw new Error('the run did not go on after the dialog');
  await app.click('css:button[title^="Pause"]');
  if (!filename.endsWith('.png') && !filename.includes(`_gen${s.generation}.`)) throw new Error(`the file is called ${filename}, the worker is at generation ${s.generation}`);
  return { file, s, text };
}
const picture = async file => { const { data, w, h } = (await app.shot({ x: 0, y: 0, w: app.width, h: 800 })).nocturne; await sharp(data, { raw: { width: w, height: h, channels: data.length / w / h } }).png().toFile(file); };
const svg = (name, inDialog) => exported(name, 'Screenshot PNG', 'Save SVG…', inDialog);
const mesh = (name, inDialog, wait) => exported(name, 'Export State', 'Export mesh (.glb)…', inDialog, wait);
const json = file => JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());

/** The agents in the file and in the worker: [x, y, z?, radius, r, g, b] each. The card has 32 bits. */
function sameAgents(got, s, z) {
  const want = s.agents.alive.map((v, i) => (v ? [s.agents.x[i], s.agents.y[i], ...(z ? [s.agents.z[i]] : []), s.agents.r[i], ...s.agents.rgba.slice(i * 4, i * 4 + 3)] : null)).filter(Boolean);
  if (got.length !== want.length || !want.length) return `${got.length} agents, not ${want.length}`;
  const i = want.findIndex((a, i) => a.some((v, k) => Math.abs(v - got[i][k]) > (k < a.length - 3 ? 0.002 : 0.5)));
  return i < 0 ? '' : `agent ${i} is at ${got[i]}, not ${want[i]}`;
}
const on = async (engine, bad) => { const c = await chip(); const want = { js: 'JS', wasm: 'WASM', webgpu: 'WebGPU' }[engine]; return c?.includes(want) ? bad : `it runs on ${c}`; };

// The dialog shows the 3D view, also when the worker has drawn the agents itself.
const PICTURE = `(async () => { const i = document.querySelector('[data-capture-review] img'), c = document.createElement('canvas'); await i.decode();
  c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
  const d = x.getImageData(c.width / 4, 0, c.width / 2, c.height / 2).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k] > 200) n++; return n / d.length * 4; })()`;

if (SMALL) {
  /** Opens a dialog and reads it: its words, and its buttons (those that cannot be pressed in brackets). */
  const said = async (menu, entry) => {
    await app.move(`css:button[title^="${menu}"]`);
    await app.sleep(150);
    await app.click(entry);
    await app.until(() => !!document.querySelector('[data-capture-review]'));
    await app.sleep(700);
    return app.eval(() => { const d = document.querySelector('[data-capture-review]'); return `${d.innerText.replace(/\s+/g, ' ')} # ${[...d.querySelectorAll('button')].map(b => (b.disabled ? `(${b.textContent})` : b.textContent)).join(' | ')}`; });
  };
  await check('a large SVG: the PNG is offered', async () => {
    await load('Game Of Life', 'wasm');
    const t = await said('Screenshot PNG', 'Save SVG…');
    if (!/This SVG has .* the PNG of the same picture .* KB/.test(t) || !t.includes('Save PNG instead… | Save…')) return t;
    await app.eval(() => { HTMLAnchorElement.prototype.click = function () { window.__name = this.download; }; });
    await app.click('Save PNG instead…');
    const name = await app.until(() => window.__name);
    return /^game_of_life_gen\d+\.png$/.test(name) ? '' : `it saves ${name}`;
  });
  await check('an SVG that is too large: the PNG in its place', async () => {
    await load('Boids - Flocking', 'wasm');
    const t = await said('Screenshot PNG', 'Save SVG…');
    await app.key('Escape');
    return /Format ?PNG.*none was made/.test(t) && !(await app.has('css:[data-capture-review]')) ? '' : t;
  });
  await check('a mesh that is too large: a clip interval is advised', async () => {
    await load('Life3D', 'wasm');
    const t = await said('Export State', 'Export mesh (.glb)…');
    await app.key('Escape');
    return /too much for one file.*clip interval/.test(t) && t.endsWith('(Export…)') ? '' : t;
  });
}

for (const engine of SMALL ? [] : CARD ? ['webgpu'] : ['js', 'wasm']) {
  await check(`cells as SVG, ${engine}`, async name => {
    await load('Game Of Life', engine);
    const { file, s } = await svg(name);
    const { data, info } = await sharp(file, { unlimited: true }).resize(s.w * 4, s.h * 4, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = i => { const o = ((Math.floor(i / s.w) * 4 + 2) * info.width + (i % s.w) * 4 + 2) * info.channels; return `${data[o]},${data[o + 1]},${data[o + 2]}`; };
    const colors = [0, 1].map(v => new Set(s.cells.map((c, i) => (c === v ? at(i) : null)).filter(Boolean)));
    return on(engine, colors[0].size === 1 && colors[1].size === 1 && [...colors[0]][0] !== [...colors[1]][0] ? '' : `dead cells: ${[...colors[0]]}, living cells: ${[...colors[1]]}`);
  });
  if (!OLD) await check(`agents as SVG, ${engine}`, async name => {
    await load(CARD ? 'Particle Life' : 'Morphogenesis - Growing Tissue', engine);
    const { file, s } = await svg(name);
    const got = [...file.toString().matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="#(..)(..)(..)"/g)].map(m => [...m.slice(1, 4).map(Number), ...m.slice(4).map(h => parseInt(h, 16))]);
    return on(engine, sameAgents(got, { ...s, agents: { ...s.agents, r: s.agents.r.map(r => Math.max(r, 1.2 / (Math.min(2048, Math.max(720, s.w, s.h)) / Math.max(s.w, s.h)))) } }));
  });
  await check(`cells as a mesh, ${engine}`, async name => {
    await load('Life3D', engine);
    const { file, s } = await mesh(name, () => app.click('Separate cells'), 4);   // few generations: it often dies out
    const got = json(file).nodes.filter(n => /^Cell \d/.test(n.name)).map(n => { const [c, r, l] = n.name.split(' ').slice(1).map(Number); return (l * s.h + r) * s.w + c; });
    const want = s.cells.flatMap((v, i) => (v ? [i] : []));
    return on(engine, want.length && got.join() === want.join() ? '' : `${got.length} cells, not the ${want.length} of the worker`);
  });
  if (!OLD) await check(`agents as a mesh, ${engine}`, async name => {
    await load(CARD ? 'Particle Life 3D' : 'Morphogenesis - 3D Tissue', engine);
    let seen;
    const { file, s } = await mesh(name, async () => { seen = await app.eval(PICTURE); });
    if (CARD && seen < 0.005) return `the picture is empty (${seen})`;
    const g = json(file), srgb = l => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
    const color = n => g.materials[g.meshes[n.mesh].primitives[0].material].pbrMetallicRoughness.baseColorFactor.slice(0, 3).map(srgb);
    const got = g.nodes.filter(n => /^Agent \d/.test(n.name)).map(n => [n.translation[0] + (s.w - 1) / 2, n.translation[2] + (s.h - 1) / 2, (s.d - 1) / 2 - n.translation[1], n.scale[0], ...color(n)]);
    return on(engine, sameAgents(got, s, true));
  });
}
if (CARD) await check('a PNG of a 3D model has its agents, webgpu', async name => {
  await load('Particle Life 3D', 'webgpu');
  let seen;
  await exported(name, 'Screenshot PNG', 'Save PNG…', async () => { seen = await app.eval(PICTURE); });
  return seen < 0.005 ? `it is empty (${seen})` : '';
});
if (!CARD && !SMALL) await check('the entries: SVG in 2D, mesh in 3D', async () => {
  const entries = async menu => { await app.move(`css:button[title^="${menu}"]`); await app.sleep(150); return app.eval(() => [...document.querySelectorAll('[class*=shotMenuItem]')].map(b => b.textContent).join(' | ')); };
  const all = async () => `${await entries('Screenshot PNG')} / ${await entries('Export State')}`;
  await load('Life3D', 'wasm');
  const three = await all();
  await load('Game Of Life', 'wasm');
  const two = await all();
  return three.includes('SVG') || !three.includes('mesh') || !two.includes('SVG') || two.includes('mesh') ? `3D: ${three}; 2D: ${two}` : '';
});
await app.stop();
process.exit(failed ? 1 : 0);   // without server.close(), which would write into dist/
