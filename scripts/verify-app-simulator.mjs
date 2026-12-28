// The Simulator in the REAL app, in a browser without a window and WITHOUT a graphics card:
// what a person sees where Node cannot look.
//
//   - a computer without WebGPU: Auto and an explicit WebGPU run on another engine, say what is
//     true, and the board moves; the worker's "no card" and "the card is gone" are believed;
//   - leaving the Simulator with "Fuse agents into blobs" on;
//   - the speed while an experiment sets the board back.
//
// Each check has its control: the same run on sources with the fix taken out must fail it.
//
//   node scripts/verify-app-simulator.mjs            (both runs, side by side, about a minute)
//   node scripts/verify-app-simulator.mjs --run      (without the controls)
import { fork } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url), ROOT = resolve(dirname(SELF), '..');

/** What the control takes out, and the checks that must then fail. */
const WITHOUT = [
  ['src/simulator/SimulatorView.tsx', 'if (parentW < 1 || parentH < 1)', 'if (parentW < 0)', ['blobs']],
  ['src/simulator/SimulatorView.tsx', 'gen >= lastGenForGps.current ? gen - lastGenForGps.current : gen', 'gen - lastGenForGps.current', ['speed']],
  ['src/model/gpuAvailability.ts', 'if (v === available) return;', 'return;', ['auto cells', 'explicit cells', 'explicit agents', 'auto agents', 'worker has no card', 'card lost', 'card back']],
];
const ALWAYS = ['explicit, but not possible'];   // had been right before, too

if (process.argv[2] === '--run' || process.argv[2] === '--broken') {
  const broken = process.argv[2] === '--broken';
  const { createServer } = await import('vite');
  const { startApp } = await import('./help/app.mjs');
  const server = await createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'),
    server: { port: broken ? 51811 : 51801, strictPort: false, hmr: false, watch: null },
    plugins: broken ? [{
      name: 'without', enforce: 'pre',
      transform(code, id) {
        const mine = WITHOUT.filter(([file]) => id.split('?')[0].replaceAll('\\', '/').endsWith(file));
        for (const [file, from, to] of mine) {
          if (!code.includes(from)) throw new Error(`the control no longer finds "${from}" in ${file}`);
          code = code.replace(from, to);
        }
        return mine.length ? code : null;
      },
    }] : [],
  });
  await server.listen();
  const app = await startApp(server.resolvedUrls.local[0]);
  const results = {};
  const check = async (name, fn) => {
    app.errors.length = 0;
    let bad;
    try { bad = await fn(); } catch (e) { bad = String(e.message ?? e); }
    if (!bad && app.errors.length) bad = `uncaught: ${app.errors[0].slice(0, 160)}`;
    results[name] = bad || 'ok';
    if (!broken) console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
  };
  const model = (name, engine, agents, more = {}) => app.eval(async (name, engine, agents, more) => {
    const m = await (await fetch(`/models/${encodeURIComponent(name)}.gcaproj`)).json();
    Object.assign(m.properties, { engine, useWebGPU: engine === 'webgpu', useWasm: engine === 'wasm' }, more);
    if (agents) m.centerBased.agentTarget = agents;
    return m;
  }, name, engine, agents, more);
  const load = async (...a) => { await app.load(await model(...a), { asIs: true }); await app.mode('Simulator'); };
  const chip = () => app.eval(() => [...document.querySelectorAll('span')].find(s => s.textContent.startsWith('⚙ ') && !s.children.length)?.textContent.slice(2));
  const red = () => app.eval(() => document.querySelector('[class*=errorBanner]')?.textContent ?? '');
  const notice = () => app.eval(() => document.querySelector('[data-notice-severity]')?.textContent ?? '');
  /** The simulation moves by a step, on `engine`, without a red message. */
  const runs = async (engine, mayBeRed = /^$/) => {
    await app.steps(2, 0);
    await app.sleep(150);
    const [c, r] = [await chip(), await red()];
    return !mayBeRed.test(r) ? `red message: ${r}` : c !== engine ? `the chip says "${c}", not "${engine}"` : '';
  };
  const store = '/src/model/gpuAvailability.ts';

  await app.open().catch(() => app.open());   // the first time, Vite prepares every file
  process.send?.('open');
  await check('auto cells', async () => {
    await load('Game Of Life', 'auto');
    const said = await notice();
    return await runs('WASM') || (said && `Auto works, but there is a notice: ${said}`);
  });
  await check('explicit cells', async () => {
    await load('Game Of Life', 'webgpu');
    const said = await notice();
    return await runs('WASM⚠') || (!/WebGPU is not available.*WebAssembly/.test(said) && `the notice says "${said}"`);
  });
  await check('explicit, but not possible', async () => {
    await load('Game Of Life', 'webgpu', null, { updateMode: 'asynchronous' });
    return runs('JS⚠', /^Asynchronous is the SEQUENTIAL/);   // says which rule WebGPU cannot run
  });
  await check('auto agents', async () => {
    await load('Boids - Flocking', 'wasm', 'auto', { reproducibility: 'statistical' });
    return await runs('agents WASM');
  });
  await check('explicit agents', async () => {
    await load('Boids - Flocking', 'wasm', 'webgpu', { reproducibility: 'statistical' });
    return await runs('agents WASM⚠');
  });

  // The page believes that there is a card, and only the worker learns that there is none.
  // `as`: what the worker's answer is turned into on its way.
  const fooled = (as, later = 0) => app.eval(async (store, as, later) => {
    const M = await import(store);
    Object.defineProperty(Navigator.prototype, 'gpu', { configurable: true, get: () => ({ requestAdapter: async () => ({}) }) });
    let real = window.__simWorker;
    window.__gone = 0; window.__started = 0;
    const now = performance.now.bind(performance);
    if (later) performance.now = () => now() + (window.__gone ? later : 0);
    Object.defineProperty(window, '__simWorker', {
      configurable: true, get: () => real,
      set(w) {
        real = w; window.__started++;
        const on = w.onmessage;
        w.onmessage = e => { if (e.data?.type !== 'gpuGone') return on(e); window.__gone++; on({ data: { ...e.data, lost: as === 'lost' } }); };
      },
    });
    M.setGpuAvailable(true);
  }, store, as, later);
  const settled = async starts => { for (let i = 0; i < 100 && await app.eval(() => window.__started) < starts; i++) await app.sleep(50); await app.sleep(1500); };   // the new worker also gets the saved board
  const started = () => app.eval(() => window.__started);

  await check('worker has no card', async () => {
    await load('Game Of Life', 'auto');
    await app.mode('Live');   // where a new start is otherwise asked for first
    await fooled('none');
    await settled(2);
    await app.mode('Simulator');   // in Live the key for a step belongs to the half with the pointer
    const n = await started();
    return n !== 2 ? `${n} new workers, not 2 (one for the card, one without)` : await runs('WASM');
  });
  await check('card lost', async () => {
    await load('Game Of Life', 'auto');
    await fooled('lost');
    await settled(2);
    const [n, said] = [await started(), await notice()];
    return n !== 2 ? `${n} new workers, not 2` : !/stopped working.*without it, from generation 0/.test(said) ? `the notice says "${said}"` : await runs('WASM');
  });
  await check('card back', async () => {
    // Lost after a while, and there again: started on the card. Lost at once a second time: without it.
    await load('Game Of Life', 'auto');
    await fooled('lost', 60_000);
    await settled(3);
    const n = await started();
    return n !== 3 ? `${n} new workers, not 3 (the card, the card again, without it)` : await runs('WASM');
  });

  await check('blobs', async () => {
    await load('Morphogenesis - Growing Tissue', 'wasm', 'wasm');
    await app.click('Fuse agents into blobs');
    await app.eval(() => document.activeElement?.blur());
    await app.key('Enter');
    await app.sleep(500);
    await app.mode('Modeler');
    await app.sleep(800);
  });
  await check('speed', async () => {
    await app.load('GoL Replicate Statistics');
    await app.mode('Simulator');
    await app.eval(() => {
      window.__speeds = [];
      new MutationObserver(() => { const s = [...document.querySelectorAll('span')].find(e => / g\/s$/.test(e.textContent) && !e.children.length)?.textContent; if (s && window.__speeds.at(-1) !== s) window.__speeds.push(s); })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await app.click('Overseer Experiments');
    await app.click('▶ Run Experiment');
    // The speed is told once a second, so a busy computer needs longer until a run begins between two of them.
    let seen = [];
    for (let i = 0; i < 25 && !seen.some(s => s.startsWith('-')); i++) { await app.sleep(1000); seen = await app.eval(() => window.__speeds); }
    if (process.env.TELL) console.error(seen.join(', '));
    return seen.some(s => s.startsWith('-')) ? `it said ${seen.join(', ')}` : seen.every(s => s === '0 g/s') ? 'nothing was computed' : '';
  });

  await app.stop();
  await server.close();
  if (process.send) await new Promise(r => process.send(results, r));
  process.exit(Object.values(results).some(r => r !== 'ok') ? 1 : 0);
}

let opened = () => {};
const run = how => new Promise(done => {
  const p = fork(SELF, [how], { stdio: ['ignore', how === '--run' ? 'inherit' : 'ignore', 'inherit', 'ipc'] });
  let results = null;
  p.on('message', m => { if (m === 'open') opened(); else results = m; });
  p.on('exit', () => { opened(); done(results); });
});
const isOpen = new Promise(r => { opened = r; });
const first = run('--run');
await isOpen;   // the two starts at once are too much for a small computer
const [now, broken] = await Promise.all([first, run('--broken')]);
let badControls = 0;
let bad = !now || Object.values(now).some(r => r !== 'ok') ? 1 : 0;
if (!broken) { console.log('✗ the control did not come to its end'); bad = 1; }
else {
  for (const [file, from, , names] of WITHOUT) for (const n of names) if (broken[n] === 'ok') { console.log(`✗ CONTROL: "${n}" passes without the fix (${file}: ${from})`); bad = badControls = 1; }
  for (const n of ALWAYS) if (broken[n] !== 'ok') { console.log(`✗ CONTROL: "${n}" fails there too: ${broken[n]}`); bad = badControls = 1; }
  if (!badControls) console.log('✓ the controls fail as they should');
}
process.exit(bad);
