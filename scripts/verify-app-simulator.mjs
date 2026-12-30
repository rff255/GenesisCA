// The Simulator in the REAL app, in a browser without a window and WITHOUT a graphics card:
// what a person sees where Node cannot look.
//
//   - a computer without WebGPU: Auto and an explicit WebGPU run on another engine, say what is
//     true, and the board moves; the worker's "no card", "the card is gone" and "the grid is too
//     large" are believed;
//   - a list that is full on the card: what is said, and until when;
//   - Live, while a formula is half typed: the last good rule goes on, on the same engine;
//   - an agent that is gone while another one has its place, and so its number: the inspector, Follow
//     and a later click on the new one;
//   - leaving the Simulator with "Fuse agents into blobs" on;
//   - the speed while an experiment sets the board back;
//   - how fast a recording plays ("Playback FPS"), also when the encoder leaves pictures out.
//
// Each check has its control: the same run on sources with the fix taken out must fail it.
// The same with a real card: verify-app-card.mjs.
//
//   node scripts/verify-app-simulator.mjs            (both runs, side by side, about a minute)
//   node scripts/verify-app-simulator.mjs --run      (without the controls)
//   … --only "recording speed"                       (one check, and its control)
import { fork } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attribute, modelOf } from './search-models.mjs';

const SELF = fileURLToPath(import.meta.url), ROOT = resolve(dirname(SELF), '..');

const at = process.argv.indexOf('--only'), ONLY = at > 0 ? process.argv[at + 1] : null;

/** What the control takes out, and the checks that must then fail. */
const WITHOUT = [
  ['src/simulator/SimulatorView.tsx', 'if (parentW < 1 || parentH < 1)', 'if (parentW < 0)', ['blobs']],
  ['src/simulator/SimulatorView.tsx', 'gen >= lastGenForGps.current ? gen - lastGenForGps.current : gen', 'gen - lastGenForGps.current', ['speed']],
  ['src/model/gpuAvailability.ts', 'set(v, gridFits); }', '}', ['auto cells', 'explicit cells', 'explicit agents', 'auto agents', 'worker has no card', 'card lost', 'card back']],
  ['src/simulator/SimulatorView.tsx', 'setGridFitsGpu(tooLargeGrid.current !== gridKey(w, h, d3));', '', ['grid too large']],
  ['src/modeler/vpl/compiler/formulas.ts', 'if (issue) return', 'if (issue && !issue) return', ['half a formula']],
  ['src/simulator/SimulatorView.tsx', 'noteLostAgentsRef.current(before);', '', ['another agent']],
  ['src/simulator/SimulatorView.tsx', "recordSpeed === 'target' ? recordTargetFps : null;\n", 'null;\n', ['recording speed']],
  ['src/simulator/SimulatorView.tsx', "runtimeFallbackNow.current.delete(String(msg.message));", '', ['a list is full']],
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
          code = code.replaceAll('\r\n', '\n');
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
    if (ONLY && name !== ONLY) return;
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
        w.onmessage = e => { if (e.data?.type !== 'gpuGone') return on(e); window.__gone++; on({ data: as === 'too large' ? { type: 'gridTooLarge' } : { ...e.data, lost: as === 'lost' } }); };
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

  await check('grid too large', async () => {
    // The same grid starts again without the card, and another size is tried on it again.
    await load('Game Of Life', 'webgpu');
    await fooled('too large');
    await settled(2);
    const [n, said, size] = [await started(), await notice(), () => app.eval(() => [...document.querySelectorAll('span')].find(s => /^\d+×\d+$/.test(s.textContent) && !s.children.length)?.textContent)];
    if (n !== 2) return `${n} new workers, not 2 (the card, then without it)`;
    if (!/too large for WebGPU.*WebAssembly/.test(said)) return `the notice says "${said}"`;
    const moved = await runs('WASM⚠');
    if (moved) return moved;
    await app.eval(() => { const w = [...document.querySelectorAll('input')].find(i => i.value === '300'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(w, '120'); w.dispatchEvent(new Event('input', { bubbles: true })); });
    await app.click('Resize');
    await settled(4);
    const again = await started();
    return again !== 4 ? `${again} new workers after the resize, not 4` : await size() !== '120×300' ? `the size is ${await size()}, not 120×300` : await runs('WASM⚠');
  });

  await check('a list is full', async () => {
    // What the worker says then. WebAssembly is offered to a model that it can run, and the mark goes when the card is tried again.
    const say = data => app.eval(data => window.__simWorker.onmessage({ data }), data), text = 'An agent found more than 2,048 others.', offer = ' For more speed, choose WebAssembly in Properties.';
    const full = { type: 'error', message: text, fallback: true, listFull: true, gen: 1 };
    await load('Boids - Flocking', 'wasm', 'wasm');
    await say(full);
    await app.sleep(100);
    const [said, marked] = [await notice(), await chip()];
    await say({ type: 'fallbackOver', message: text });
    await app.sleep(100);
    const after = await chip();
    // Five lists at the same time are one too many for WebAssembly.
    const m = await model('Boids - Flocking', 'wasm', 'js'), step = m.agentGraphNodes.find(n => n.data.nodeType === 'behaviourStep'), node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
    const lists = [1, 2, 3, 4, 5].map(i => node(`q${i}`, 'getNearbyAgents', { _port_radius: String(i) })), wire = (from, to, i) => ({ id: `w${from}${to}`, source: from, target: to, sourceHandle: 'output_value_agents', targetHandle: `input_value_${i}` });
    const joins = [1, 2, 3, 4].map(i => node(`j${i}`, 'joinAgents')), ends = joins.map((j, k) => ({ ...wire(k ? `j${k}` : 'q1', j.id, 'a'), ...(k && { sourceHandle: 'output_value_result' }) }));
    m.agentGraphNodes = [step, ...lists, ...joins, node('s', 'setVelocity')];
    m.agentGraphEdges = [...ends, ...joins.map((j, k) => wire(`q${k + 2}`, j.id, 'b')), { id: 'f', source: step.id, target: 's', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }, { ...wire('j4', 's', 'vx'), sourceHandle: 'output_value_count' }];
    m.agentMappings = [];
    await app.load(m, { asIs: true });
    await app.mode('Simulator');
    await say(full);
    await app.sleep(100);
    const without = await notice();
    return !said.includes(text + offer) ? `the notice says "${said}"` : !/ → JS⚠$/.test(marked) ? `the label does not say JavaScript: "${marked}"` : /JS|⚠/.test(after) ? `the mark stays: "${after}"`
      : !without.includes(text) || without.includes(offer) ? `for a model that WebAssembly cannot run: "${without}"` : '';
  });
  await check('another agent', async () => {
    // Two agents, and no room for more. The one in the middle dies, and the other makes a new one there: both in one picture.
    const m = modelOf(g => {
      const when = (at, a, x) => { const n = g.node('conditional', {}, { condition: [g.node('statement', { operation: '==' }, { x: a, y: x }), 'result'] }); g.wire('flow', at, n, 'check'); return [n, 'then']; };
      const make = (at, x, who) => { const n = g.node('createAgent', {}, { x, y: 22, radius: 3 }), w = g.node('setAttribute', { attributeId: 'n' }, { value: who, agentId: [n, 'handle'] }), add = g.node('addAgentToWorld', {}, { handle: [n, 'handle'] }); g.wire('flow', at, n, 'do'); g.wire('flow', [n, 'next'], w, 'do'); g.wire('flow', [w, 'next'], add, 'do'); return [add, 'next']; };
      make(make([g.node('agentInit'), 'do'], 30, 1), 8, 2);
      const both = g.node('sequence'), who = () => [g.node('getAgentAttribute', { attributeId: 'n' }), 'value'], now = () => [g.node('getGeneration'), 'value'];
      g.wire('flow', [g.node('behaviourStep'), 'do'], both, 'do');
      g.wire('flow', when(when([both, 'first'], now(), 0), who(), 1), g.node('killAgent'), 'do');
      make(when(when([both, 'then'], now(), 1), who(), 2), 30, 7);
    }, { agentAttributes: [attribute('n', 'integer')], centerBased: { enabled: true, maxAgents: 2, seedCount: 0, seedPattern: 'none', defaultRadius: 3, choices: {}, agentTarget: 'js' } });
    Object.assign(m.properties, { engine: 'js', useWasm: false, useWebGPU: false });
    await app.load(m, { asIs: true });
    await app.mode('Simulator');
    const middle = () => app.eval(() => { const c = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return { x: c.x + c.width / 2, y: c.y + c.height / 2, w: 0, h: 0 }; });
    const inspect = async () => { await app.click(await middle(), { modifiers: 8 }); await app.sleep(400); };
    const card = () => app.eval(() => [...document.querySelectorAll('[class*=popover]')].find(e => /Agent/.test(e.textContent))?.innerText.replace(/\s+/g, ' ') ?? 'no card');
    const say = async message => { await app.eval(m => { window.__simWorker.postMessage(m); }, message); await app.sleep(500); };
    await inspect();
    const alive = await card();
    if (/no longer|no card|Loading/.test(alive)) return `at the start: ${alive}`;
    await app.click('Follow this agent with the camera');
    await say({ type: 'step', count: 3, activeViewer: '' });
    const gone = await card(), follows = await app.eval(() => !!document.querySelector('[title^="Following this agent"]'));
    await inspect();
    const other = await card();
    return !/no longer exists/.test(gone) ? `another agent has its number, and the inspector says: ${gone}` : follows ? 'Follow goes on with another agent' : /no longer|no card|Loading/.test(other) || !/7/.test(other) ? `a click on the new one: ${other}` : '';
  });
  await check('half a formula', async () => {
    // Game of Life, with "alive" from a formula: 1 while it is right.
    const rule = expression => app.eval(async expression => {
      const m = await (await fetch('/models/Game%20Of%20Life.gcaproj')).json();
      Object.assign(m.properties, { engine: 'wasm', useWasm: true, useWebGPU: false });
      m.graphNodes = [m.graphNodes.find(n => n.data.nodeType === 'step'),
        { id: 'f', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'expression', config: { expression, visibleCount: 2 } } },
        { id: 's', type: 'caNode', position: { x: 300, y: 0 }, data: { nodeType: 'setAttribute', config: { attributeId: 'alive' } } }];
      m.graphEdges = [{ id: 'e1', source: m.graphNodes[0].id, target: 's', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }, { id: 'e2', source: 'f', target: 's', sourceHandle: 'output_value_result', targetHandle: 'input_value_value' }];
      return m;
    }, expression);
    await app.load(await rule('1 + 0'), { asIs: true });
    await app.mode('Live');
    await app.sleep(800);
    const alive = () => app.eval(() => new Promise(done => {
      const w = window.__simWorker, on = e => { if (e.data?.type !== 'state') return; w.removeEventListener('message', on); const a = new Uint8Array(e.data.attributes.alive.buffer); done(a.reduce((n, x) => n + x, 0) / a.length); };
      w.addEventListener('message', on); w.postMessage({ type: 'getState' });
    }));
    const step = () => app.eval(() => { window.__simWorker.postMessage({ type: 'step', count: 1, activeViewer: '' }); });
    const type = async text => {
      await app.eval(t => {
        const i = [...document.querySelectorAll('.react-flow__node[data-id=f] input, .react-flow__node[data-id=f] textarea')].find(x => x.value.includes('1'));
        if (!i) throw new Error('no field for the formula');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, t); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      }, text);
      await app.sleep(900);
    };
    await app.click('Edit expression', { root: 'css:.react-flow__node[data-id=f]' });
    await type('1 +');
    const [warned, engine] = [await notice(), await chip()];
    await step();
    const during = await alive();
    await type('1 - 1');
    await step();
    const after = await alive(), then = await chip();
    return during !== 1 ? `with half a formula ${during} of the cells live, not all` : /failed/.test(warned) ? `the notice says "${warned}"` : engine !== 'WASM' || then !== 'WASM' ? `the chip says "${engine}", then "${then}"` : after !== 0 ? `the finished formula does not run: ${after}` : '';
  });
  await check('blobs', async () => {
    await load('Morphogenesis - Growing Tissue', 'wasm', 'wasm');
    await app.click('Fuse agents into blobs');
    await app.eval(() => document.activeElement?.blur());
    await app.key('Enter');
    const steps = n => app.eval(n => new Promise((done, no) => {
      const w = window.__simWorker, on = e => { if (e.data?.type === 'stepped' && --n <= 0) { w.removeEventListener('message', on); done(); } };
      setTimeout(() => no(new Error('the simulation does not run')), 15000);
      w.addEventListener('message', on);
    }), n);
    await steps(3);
    await app.mode('Modeler');
    // The run pauses there. A step that was under way still arrives and is drawn; by itself
    // that is a matter of luck, so one is sent.
    const late = steps(1);
    await app.eval(() => { window.__simWorker.postMessage({ type: 'step', count: 1, activeViewer: '' }); });
    await late;
    await app.sleep(500);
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

  await check('recording speed', async () => {
    await load('Game Of Life', 'wasm');
    const pick = async label => {
      // Locked until the recording before it is put away, so the pointer comes again until the setting is there.
      for (let i = 0; i < 20; i++) {
        await app.move({ x: 300, y: 300 });
        await app.move('css:button[title^="Capture settings"]');
        await app.sleep(150);
        if (await app.eval(l => { const b = [...document.querySelectorAll('[class*=captureSegBtn]')].find(b => b.textContent.startsWith(l)); b?.click(); return !!b; }, label)) return app.sleep(100);
      }
      throw new Error(`no setting "${label}"`);
    };
    const fps = async n => { await app.move('css:button[title^="Display frame rate"]'); await app.sleep(200); await app.eval(n => { const i = document.querySelector('[class*=speedPopup] input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, String(n)); i.dispatchEvent(new Event('input', { bubbles: true })); }, n); await app.sleep(150); };
    /** Records what `what` does: how long the file lasts, how long it took, and how many generations. */
    const take = async what => {
      await app.move({ x: 300, y: 300 });
      await app.click('css:button[title^="Record "]');
      const [g0, t0] = [await app.generation(), Date.now()];
      await what();
      const took = (Date.now() - t0) / 1000;
      await app.click('css:button[title^="Stop "]');
      const lasts = await app.until(() => { const v = document.querySelector('[data-capture-review] video'); return v && v.readyState > 0 && Number.isFinite(v.duration) && v.duration; });
      const gens = await app.generation() - g0;
      await app.key('Escape');
      return { lasts, took, gens };
    };
    const slowly = async () => { for (let i = 0; i < 11; i++) { await app.steps(1, 0); await app.sleep(150); } };
    await pick('WebM');
    await fps(20);
    await pick('Current');
    const as = await take(slowly);
    await pick('Target');
    const to = await take(slowly);
    if (process.env.TELL) console.error(as, to);
    if (as.lasts < 1.5) return `"Current": ${as.lasts} s for a run of ${as.took} s`;
    if (Math.abs(to.lasts - 0.5) > 0.06) return `"Target": 11 pictures at 20 FPS last ${to.lasts} s, not 0.5`;
    // Faster than this computer can: every generation has its place in the file, also one the encoder refused.
    await fps(120);
    const run = await take(async () => { await app.eval(() => document.activeElement?.blur()); await app.key('Enter'); await app.sleep(2500); await app.key('Enter'); await app.sleep(300); });
    if (process.env.TELL) console.error(run);
    if (Math.abs(run.lasts - (run.gens - 1) / 120) > 0.1) return `"Target" while it plays: ${run.gens} generations at 120 FPS last ${run.lasts} s`;
    return '';
  });

  await app.stop();
  await server.close();
  if (ONLY && !(ONLY in results)) { console.error(`there is no check "${ONLY}"`); process.exit(1); }
  if (process.send) await new Promise(r => process.send(results, r));
  process.exit(Object.values(results).some(r => r !== 'ok') ? 1 : 0);
}

let opened = () => {};
const run = how => new Promise(done => {
  const p = fork(SELF, ONLY ? [how, '--only', ONLY] : [how], { stdio: ['ignore', how === '--run' ? 'inherit' : 'ignore', 'inherit', 'ipc'] });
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
  for (const [file, from, , names] of WITHOUT) for (const n of names) if ((!ONLY || n === ONLY) && broken[n] === 'ok') { console.log(`✗ CONTROL: "${n}" passes without the fix (${file}: ${from})`); bad = badControls = 1; }
  for (const n of ALWAYS) if (!ONLY && broken[n] !== 'ok') { console.log(`✗ CONTROL: "${n}" fails there too: ${broken[n]}`); bad = badControls = 1; }
  if (!badControls) console.log('✓ the controls fail as they should');
}
process.exit(bad);
