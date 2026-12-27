// STATE MACHINES OF THE WHOLE MODEL ON A REAL GRAPHICS CARD. Runs INSIDE the app (WebGPU is
// not in Node):
//
//   1. node scripts/verify-model-machines.mjs --write <dir>, and serve <dir> over HTTP
//      with `Access-Control-Allow-Origin: *`
//   2. in a dev-server page, whose worker is exposed as window.__simWorker:
//        (await import('/scripts/model-machine-gpu-page.mjs')).run('<url>', ['model-machines-A-0-26.json', …])
//      It returns at once; read window.__mm until `done`. A last argument 'wasm' or 'js' runs
//      the same thing on that engine, to tell a fault of the card from one of this file.
//
// Every model goes through the app's own File > Load. Its script runs twice, in batches (which
// may keep everything on the card) and one generation at a time. A model whose engine was not
// the one asked for, before or after, is a FAILURE.
import { ask, load } from './state-machine-gpu-page.mjs';
import { follow } from './model-machine-follow.mjs';

const moment = () => new Promise(done => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); done(); }; c.port2.postMessage(0); });

async function check({ spec, model: written }, engine) {
  const model = structuredClone(written);
  model.properties.name = `mm ${Math.random()}`;
  // The card has no asynchronous cells: there the agents run on it and the cells beside it.
  const grid = engine === 'webgpu' && !spec.sync ? 'wasm' : engine;
  Object.assign(model.properties, { engine: grid, useWasm: grid === 'wasm', useWebGPU: grid === 'webgpu' });
  if (spec.agents) model.centerBased.agentTarget = engine;
  const worker = await load(model, spec.agents, engine);
  const said = [];
  const listen = e => said.push(e.data);
  worker.addEventListener('message', listen);
  const running = async () => {
    const { engine: now } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
    const right = (!spec.cells || now.grid === grid) && (!spec.agents || now.agentEngineActive === engine);
    return right && !now.fallbackEvents.length ? '' : `the engine is ${JSON.stringify([now.grid, now.agentEngineActive, now.fallbackEvents])}`;
  };
  const port = {
    send: message => worker.postMessage(message), near: true, patience: 200, wait: moment,
    latest: (type, reqId) => said.findLast(m => m.type === type && (reqId === undefined || m.reqId === reqId)),
    state: () => ask(worker, { type: 'getState' }, 'state'),
  };
  try {
    for (let t = 0; await running(); t++) { if (t > 300) return running(); await new Promise(r => setTimeout(r, 50)); }
    // Cells and agents together are drawn on the card, and the colours stay there unless
    // someone records.
    worker.postMessage({ type: 'setRecording', enabled: true, needColors: true });
    let stops = 0, generations = 0;
    for (const batches of [true, false]) {
      const r = await follow(spec, model, port, batches);
      if (r.bad) return `${batches ? 'in batches' : 'one by one'}, ${r.bad}`;
      stops += r.stops;
      generations += r.world.generation;
    }
    const errors = said.filter(m => m.type === 'error').map(m => m.message);
    return errors.length ? `the engine said ${JSON.stringify(errors)}` : (await running()) || { stops, generations };
  } finally { worker.removeEventListener('message', listen); }
}

export function run(url, files, keep = () => true, engine = 'webgpu') {
  const began = performance.now();
  const out = window.__mm = { done: false, seconds: 0, passed: {}, generations: 0, stops: 0, failed: [] };
  (async () => {
    for (const file of files) {
      for (const entry of await (await fetch(`${url}/${file}`)).json()) {
        const { spec } = entry;
        if ((engine === 'webgpu' && !spec.agents && !spec.sync) || !keep(entry)) continue;
        const kind = entry.label.replace(/^A |, random.*$/g, '');
        let r;
        try { r = await check(entry, engine); } catch (e) { r = `threw: ${e?.message ?? e}`; }
        if (typeof r === 'string') out.failed.push(`${entry.label} — ${r}`);
        else { out.passed[kind] = (out.passed[kind] ?? 0) + 1; out.generations += r.generations; out.stops += r.stops; }
        out.seconds = Math.round((performance.now() - began) / 1000);
      }
    }
    out.done = true;
  })().catch(e => { out.failed.push(String(e)); out.done = true; });
}
