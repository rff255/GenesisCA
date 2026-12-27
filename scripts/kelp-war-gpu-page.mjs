// KELP WAR ON A REAL GRAPHICS CARD: the shipped rule and the machine, cell by cell.
// Runs INSIDE the app, because WebGPU is not in Node:
//
//   1. node scripts/verify-kelp-war-machine.mjs --write <dir>, and serve <dir> over HTTP
//      with `Access-Control-Allow-Origin: *`
//   2. in a dev-server page, whose worker is exposed as window.__simWorker:
//        (await import('/scripts/kelp-war-gpu-page.mjs')).run('<url>')
//      It returns at once; read window.__kelp until `done`. A second argument 'js' or
//      'wasm' runs the same on that engine.
//
// Both start from the shipped board and the same seed. The board is read back and compared
// after every generation. On the card each cell has its own row of random numbers, which
// the seed starts, so equal boards also mean that both drew the same numbers.
import { ask, load } from './state-machine-gpu-page.mjs';

const SEED = 20260526;

async function boards(model, engine, generations, each) {
  Object.assign(model.properties, { engine, useWasm: engine === 'wasm', useWebGPU: engine === 'webgpu' });
  const worker = await load(model, false, engine), state = model.attributes.find(a => a.name === 'State').id;
  const saved = Int32Array.from(new Int32Array(Uint8Array.from(atob(model.simulationState.attributes[state].data), c => c.charCodeAt(0)).buffer));
  const read = async () => {
    const { attributes } = await ask(worker, { type: 'getState' }, 'state');
    return new Int32Array(attributes[state].buffer ?? attributes[state]);
  };
  // The app puts the saved board in place shortly after the engine is up.
  for (let t = 0; differences(await read(), saved) > 0; t++) if (t > 200) throw new Error('the shipped start did not appear');
  worker.postMessage({ type: 'setRngSeed', seed: SEED });
  for (let g = 1; g <= generations; g++) {
    await ask(worker, { type: 'step', count: 1, activeViewer: model.mappings.find(m => m.isAttributeToColor).id, reqId: 5e6 + g }, 'stepped', 5e6 + g);
    each(g, await read());
  }
  const { engine: now } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
  if (now.grid !== engine) throw new Error(`the run ended on ${now.grid}`);
}
const differences = (a, b) => { let n = Math.abs(a.length - b.length); for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) n++; return n; };

export function run(url, engine = 'webgpu', generations = 1000) {
  const out = window.__kelp = { engine, generation: 0, compared: 0, firstDifference: null, changedAtTheEnd: 0, error: null, done: false };
  (async () => {
    const [shipped, machine] = await Promise.all(['kelp-shipped.json', 'kelp-machine.json'].map(async f => (await fetch(`${url}/${f}`)).json()));
    const want = [];
    await boards(shipped, engine, generations, (g, board) => { want[g] = board; out.generation = g; });
    out.changedAtTheEnd = differences(want[generations], want[generations - 1]);
    await boards(machine, engine, generations, (g, board) => {
      const n = differences(board, want[g]);
      if (n > 0) out.firstDifference ??= { generation: g, cells: n };
      out.compared = g;
    });
  })().catch(e => { out.error = String(e); }).finally(() => { out.done = true; });
}
