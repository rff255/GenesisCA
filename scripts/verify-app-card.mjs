// The Simulator in the REAL app with the REAL graphics card, in a browser without a window.
// ⚠ It uses the card: ask before running it while somebody works or plays on this computer.
//
//   - the cells (2D and 3D) and the agents run on it, and the cells do exactly what they do
//     without it;
//   - agents that are gone and newborns in their places, as without the card, and births and
//     deaths for 1,000 generations; and what a rule asks a newborn;
//   - the runs of an experiment with agents, started by its button, are different runs and all on the card;
//   - a grid that does not fit starts again without the card, and a smaller one with it;
//   - the card stops in the middle of a run: the process of this browser that talks to it is
//     really ended. The model starts again on the card, and the second time without it;
//   - agents are on the screen before the first step, after loading and after Reset, also when
//     the worker is slow to draw them (every check runs with such a worker). With a control.
//
//   node scripts/verify-app-card.mjs [--only="part of a name"]     (about two minutes)
//     --cpu   WebGPU of the browser, but computed on the CPU: the real compiler of the shaders, without
//             the card. Slow; for the checks with few agents.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';
import { ANSWERS, alike, asksNewborn, birthsAndDeaths, family, people, world } from './used-places-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 'Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)';
const VIEW = "    case 'setAgentCamera': {";
const server = await createServer({
  root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'),
  server: { port: 51821, strictPort: false, hmr: false, watch: null },
  plugins: [{
    // A card with 2 MB in one buffer, so that a grid of an ordinary size does not fit.
    name: 'small-card', enforce: 'pre',
    transform(code, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('src/simulator/engine/webgpuRuntime.ts')) return null;
      if (!code.includes(LIMIT)) throw new Error('the limit of the card is somewhere else now');
      return code.replace(LIMIT, '2097152');
    },
  }, {
    // A worker that is slow to draw another view, as on a busy computer.
    name: 'slow-worker', enforce: 'pre',
    transform(code, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('src/simulator/engine/sim.worker.ts')) return null;
      if (!code.includes(VIEW)) throw new Error('the view of the agents arrives somewhere else now');
      return code.replace(VIEW, () => `${VIEW} if (!(msg as any).late) { setTimeout(() => self.onmessage!({ data: { ...msg, late: true } } as any), 250); break; }`);
    },
  }],
});
await server.listen();
const app = await startApp(server.resolvedUrls.local[0], { card: process.argv.includes('--cpu') ? 'cpu' : true });
let failed = 0;
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7) ?? '';
const check = async (name, fn) => {
  if (!name.includes(only)) return;
  app.errors.length = 0;
  let bad;
  try { bad = await fn(); } catch (e) { bad = String(e.message ?? e); }
  if (!bad && app.errors.length) bad = `uncaught: ${app.errors[0].slice(0, 200)}`;
  if (bad) failed++;
  console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
};
const load = async (name, engine, agents) => {
  await app.load(await app.eval(async (name, engine, agents) => {
    const m = await (await fetch(`/models/${encodeURIComponent(name)}.gcaproj`)).json();
    Object.assign(m.properties, { engine, useWebGPU: engine === 'webgpu', useWasm: engine === 'wasm' }, agents && { reproducibility: 'statistical' });
    if (agents) m.centerBased.agentTarget = agents;
    return m;
  }, name, engine, agents), { asIs: true });
  await app.mode('Simulator');
};
const text = re => app.eval(re => [...document.querySelectorAll('span')].find(s => new RegExp(re).test(s.textContent) && !s.children.length)?.textContent ?? '', re);
const chip = async () => (await text('^⚙ ')).slice(2);
const red = () => app.eval(() => document.querySelector('[class*=errorBanner]')?.textContent ?? '');
const notice = () => app.eval(() => document.querySelector('[data-notice-severity]')?.textContent ?? '');
/** The simulation itself says that the card is ready. Until then a step does not count. */
const onCard = () => app.until(() => new Promise(done => {
  const w = window.__simWorker, on = e => { if (e.data?.type !== 'diagnostics') return; w.removeEventListener('message', on); const { grid, agentEngineActive } = e.data.engine; done((grid ?? agentEngineActive) === 'webgpu' || agentEngineActive === 'webgpu'); };
  setTimeout(() => done(false), 1000);
  w.addEventListener('message', on);
  w.postMessage({ type: 'getDiagnostics' });
}));
/** What the cells hold, and where the agents are, asked from the simulation itself. */
const state = () => app.eval(() => new Promise((done, no) => {
  const w = window.__simWorker, on = e => {
    if (e.data?.type !== 'state') return;
    w.removeEventListener('message', on);
    window.__last = { attributes: e.data.attributes, modelAttrs: e.data.modelAttrs, indicators: e.data.indicators, linkedAccumulators: e.data.linkedAccumulators, colors: e.data.colors, width: e.data.width, height: e.data.height, depth: e.data.depth };
    const sum = b => { let h = 2166136261, n = 0; for (const x of new Uint8Array(b)) { h = Math.imul(h ^ x, 16777619) >>> 0; if (x) n++; } return `${h.toString(36)}/${n}`; };
    const buffers = o => Object.entries(o ?? {}).flatMap(([k, v]) => v instanceof ArrayBuffer ? [[k, sum(v)]] : ArrayBuffer.isView(v) ? [[k, sum(v.buffer)]] : []);
    done({ generation: e.data.generation, cells: Object.entries(e.data.attributes).map(([k, v]) => `${k} ${sum(v.buffer)}`).join(), agents: buffers(e.data.agents).map(x => x.join(' ')).join() });
  };
  setTimeout(() => no(new Error('the simulation did not answer')), 8000);
  w.addEventListener('message', on);
  w.postMessage({ type: 'getState' });
}));

await app.open().catch(() => app.open());
console.log(`card: ${await app.eval(async () => { const a = await navigator.gpu?.requestAdapter(); return a ? `${a.info.vendor} ${a.info.architecture}${a.info.isFallbackAdapter ? ' (computed on the CPU!)' : ''}` : 'NONE'; })}`);

for (const name of ['Game Of Life', 'Life3D']) await check(`${name}: the same cells as without the card`, async () => {
  const seen = [];
  for (const engine of ['wasm', 'webgpu']) {
    await load(name, engine);
    if (engine === 'webgpu') await onCard();
    // A random start is another one each time, so the card gets the board of the first.
    if (engine === 'webgpu') {
      await app.eval(() => window.__simWorker.postMessage({ type: 'loadState', ...window.__board, activeViewer: '' }));
      await app.sleep(500);
    }
    const before = await state();
    if (engine === 'wasm') await app.eval(() => { window.__board = window.__last; });
    await app.steps(20, 0);
    const after = await state();
    if (before.cells === after.cells) return `nothing moves on ${engine}`;
    if (await red()) return `red message on ${engine}: ${await red()}`;
    seen.push(`${before.cells} → ${after.cells} at ${after.generation}`);
  }
  return seen[0] === seen[1] ? '' : seen.join(' BUT ON THE CARD ');
});
await check('Boids - Flocking: the agents move', async () => {
  await load('Boids - Flocking', 'wasm', 'webgpu');
  await onCard();
  const before = await state();
  await app.steps(20, 0);
  const after = await state();
  return before.agents === after.agents ? 'they stand still' : (await red()) || (/⚠|✗/.test(await chip()) ? `the chip says "${await chip()}"` : '');
});
/** The agents, as `people` reads them. */
const agents = () => app.eval(decimals => new Promise((done, no) => {
  const w = window.__simWorker, on = e => {
    if (e.data?.type !== 'state') return;
    w.removeEventListener('message', on);
    const a = e.data.agents, n = a.highWater, f = b => [...new Float64Array(b)].slice(0, n), i = b => [...new Int32Array(b)];
    done({ generation: e.data.generation, alive: [...new Uint8Array(a.alive)].slice(0, n), x: f(a.x), y: f(a.y), vx: f(a.vx), vy: f(a.vy), radius: f(a.radius), bondCount: i(a.bondCount), bondPartner: i(a.bondPartner), maxBonds: a.maxBonds,
      ...Object.fromEntries(Object.entries(a.attrs).map(([id, x]) => [id, decimals.includes(id) ? f(x.buffer) : i(x.buffer).slice(0, n)])) });
  };
  setTimeout(() => no(new Error('the simulation did not answer')), 8000);
  w.addEventListener('message', on);
  w.postMessage({ type: 'getState' });
}), ['felt', ...ANSWERS]);
/** A model of used-places-models.mjs on this engine. */
const open = async (m, engine) => {
  Object.assign(m.properties, { engine: engine === 'webgpu' ? 'webgpu' : 'js', useWasm: false, useWebGPU: engine === 'webgpu', reproducibility: 'statistical' });
  m.centerBased.agentTarget = engine;
  await app.load(m, { asIs: true });
  await app.mode('Simulator');
  if (engine === 'webgpu') await onCard();
};
for (const [name, more] of [['', {}], [', 3D, sync, in rounds', { d3: true, sync: true, rounds: 3 }], [', on a field', { field: true, sync: true }]]) await check(`the place of an agent that is gone${name}: as without the card`, async () => {
  const seen = [];
  for (const engine of ['js', 'webgpu']) {
    await open(family({ max: 4, ...more }), engine);
    const generations = [];
    for (let g = 0; g < 12; g++) { await app.steps(1, 0); generations.push(people(await agents())); }
    if (await red() || await notice()) return `on ${engine}: ${await red()} ${await notice()}`;
    seen.push(generations);
  }
  const k = seen[0].findIndex((s, g) => !alike(s, seen[1][g], 1e-3));
  return k < 0 ? '' : `generation ${k + 1}: ${JSON.stringify(seen[1][k])}, without the card ${JSON.stringify(seen[0][k])}`;
});
for (const [name, options] of [['', {}], [', 3D, sync', { d3: true, sync: true }]]) await check(`what a rule asks a newborn${name}: as without the card`, async () => {
  const seen = [];
  for (const engine of ['js', 'webgpu']) {
    await open(asksNewborn(options), engine);
    await app.steps(3, 0);
    const s = await agents();
    if (await red() || await notice()) return `on ${engine}: ${await red()} ${await notice()}`;
    seen.push([...s.alive.keys()].filter(i => s.alive[i] && s.who[i] === 9).map(i => ANSWERS.map(id => s[id][i])).sort((a, b) => a[0] - b[0]));
  }
  if (process.argv.includes('--tell')) console.log(JSON.stringify(seen));
  return seen[0].length === 2 && alike(...seen, 1e-4) ? '' : `${JSON.stringify(seen[1])}, without the card ${JSON.stringify(seen[0])}`;
});
await check('births and deaths go on for 1,000 generations', async () => {
  // Made three times as often as they die, so that the end is not a matter of luck: nearly full, always.
  await open(world(g => birthsAndDeaths(g, 0.3, 0.1), { max: 300, seeds: 100 }), 'webgpu');
  const seen = [];
  for (let k = 0; k < 10; k++) { await app.skip(100); const s = await agents(); seen.push([s.generation, s.alive.reduce((a, b) => a + b, 0), s.alive.length]); }
  return seen.at(-1)[0] < 1000 ? `it stood still at generation ${seen.at(-1)[0]}` : seen.some(([, n, places]) => n < 240 || n > 300 || places > 300) ? JSON.stringify(seen) : await red();
});
await check('an experiment with agents', async () => {
  await app.load(await app.eval(async () => {
    const m = await (await fetch('/models/Graph%20Metrics%20-%20Growth%20Sweep.gcaproj')).json();
    m.centerBased.agentTarget = 'webgpu'; m.properties.reproducibility = 'statistical';
    for (const { data: { nodeType, config } } of m.overseerGraphNodes) { if (nodeType === 'loop') config._port_count = '5'; if (nodeType === 'ovSweepValues') config.list = '101, 202'; }
    return m;
  }), { asIs: true });
  await app.mode('Simulator');
  await onCard();
  await app.click('Overseer Experiments');
  await app.eval(() => { window.__runs = []; window.__simWorker.addEventListener('message', ({ data: d }) => { if (d.type === 'stepped' && d.reqId && d.generation === 40) window.__runs.push(`${d.indicators.nodes}/${d.indicators.edges}/${d.indicators.maxDeg}`); }); });
  await app.click('▶ Run Experiment');
  const ended = await (async () => { for (let t = 0; t < 240; t++) { if (await app.eval(() => /Experiment (completed|error|aborted)/.test(document.body.textContent))) return true; await app.sleep(250); } return false; })();
  const runs = await app.eval(() => window.__runs), x = (await agents()).x;
  // The card has numbers of 32 bits. Only newborns of the last division have others.
  const onIt = x.filter(v => Math.fround(v) === v).length / x.length;
  if (process.argv.includes('--tell')) console.log(runs.join(' '), onIt);
  return !ended || runs.length !== 7 ? `${runs.length} runs of 7` : new Set(runs.slice(0, 5)).size < 4 ? `runs with other seeds are the same: ${runs}` : onIt < 0.5 ? `only ${Math.round(100 * onIt)} % of the agents were moved by the card` : (await red()) || (await notice());
});
/** How much of the picture of the simulation is not empty, in hundredths. */
const lit = () => app.eval(() => Math.max(...[...document.querySelectorAll('canvas')].map(c => {
  const area = c.width * c.height, ctx = c.isConnected && area > 100_000 && c.getContext('2d');
  if (!ctx) return 0;
  const p = ctx.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 0 && p[i] + p[i + 1] + p[i + 2] > 60) n++;
  return Math.round(100 * n / area);
})));
/** The same once there is something, which can take a while: the first start builds the shaders. */
const drawn = async brief => {
  for (let i = 0; i < (brief ? 10 : 40); i++) { const n = await lit(); if (n > 0) return n; await app.sleep(250); }
  return 0;
};
// On the card, over a field that it draws too, and on WebAssembly, where the card only draws.
const beforeStep = async deaf => {
  const seen = [];
  await app.eval(deaf => {
    window.__get ??= Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get;
    Object.defineProperty(MessageEvent.prototype, 'data', { configurable: true, get() { const d = window.__get.call(this); return deaf && d?.type === 'agentPicture' ? {} : d; } });
  }, deaf);
  for (const [what, name, cells, agents] of [['the card', 'Particle Life', 'wasm', 'webgpu'], ['a field', 'Chemotaxis - Aggregation', 'webgpu', 'webgpu'], ['WebAssembly', 'Particle Life', 'wasm', 'wasm']]) {
    await load(name, cells, agents);
    seen.push([`${what}, loaded`, await drawn(deaf)]);
    if (deaf) continue;   // what a Reset shows then depends on what else redraws the page
    await app.click('css:button[title^="Reset"]');
    await app.sleep(1000);
    seen.push([`${what}, after Reset`, await drawn()]);
  }
  return seen;
};
await check('agents are there before the first step, with a slow worker', async () => {
  const seen = await beforeStep(false), without = await beforeStep(true);
  await app.eval(() => { Object.defineProperty(MessageEvent.prototype, 'data', { configurable: true, get: window.__get }); });
  if (seen.some(([, n]) => n < 1)) return JSON.stringify(seen);
  return without.every(([, n]) => n < 1) ? '' : `control: a page that does not hear of the picture shows it all the same (${JSON.stringify(without)}, else ${JSON.stringify(seen)})`;
});
const resize = async w => {
  await app.eval(w => { const i = [...document.querySelectorAll('span')].find(s => s.textContent === 'W' && s.nextElementSibling).parentElement.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, w); i.dispatchEvent(new Event('input', { bubbles: true })); }, String(w));
  await app.click('Resize');
  await app.sleep(1500);
};
await check('a grid that does not fit', async () => {
  await load('Game Of Life', 'auto');
  await onCard();
  await resize(2000);   // 2000 x 300 cells of 4 bytes
  await app.steps(2, 0);
  await app.sleep(200);
  const large = [await text('^\\d+×\\d+$'), await chip(), await red()].join(' | ');
  await resize(200);
  await onCard();
  await app.steps(2, 0);
  const small = [await text('^\\d+×\\d+$'), await chip(), await red()].join(' | ');
  return large !== '2000×300 | WASM | ' ? `the large one: ${large}` : small !== '200×300 | WebGPU | ' ? `the small one: ${small}` : '';
});
await check('the card stops, and is there again', async () => {
  await load('Game Of Life', 'auto');
  await onCard();
  await app.steps(5, 0);
  await app.eval(() => { const now = performance.now.bind(performance); performance.now = () => now() + 60_000; });   // as if it ran for a minute
  await app.crashGpu();
  await app.sleep(2500);
  const said = await notice();
  await app.steps(3, 0);
  await app.sleep(200);
  const now = [await chip(), await red()].join(' | ');
  return !/graphics card stopped working.*started again, from generation 0/.test(said) ? `the notice says "${said}", the chip ${now}` : now !== 'WebGPU | ' ? now : (await state()).generation !== 3 ? 'it did not start again' : '';
});
await check('the card stops right after a start', async () => {
  await load('Game Of Life', 'auto');
  await onCard();
  await app.crashGpu();
  await app.sleep(2500);
  const said = await notice();
  await app.steps(3, 0);
  await app.sleep(200);
  const now = [await chip(), await red()].join(' | ');
  return !/started again without it, from generation 0/.test(said) ? `the notice says "${said}", the chip ${now}` : now !== 'WASM | ' ? now : '';
});

await app.stop();
await server.close();
process.exit(failed ? 1 : 0);
