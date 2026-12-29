// AGENTS FIND EVERY NEIGHBOR ON A REAL GRAPHICS CARD. A small check: five models of at most 300 agents, a few
// generations each. Runs INSIDE the app, because WebGPU is not in Node. ASK whether the card is free first.
//
//   1. node scripts/verify-neighbor-search.mjs --write public/neighbor-search.json     (remove the file afterwards)
//   2. in a page of the dev server, whose worker is exposed as window.__simWorker:
//        (await import('/scripts/neighbor-search-gpu-page.mjs')).run()
//      It returns at once; read window.__near until `done`. An argument 'js' or 'wasm' runs the same on that
//      engine, to tell a fault of the card from one of this file.
//
// Every model goes through File > Load. Each agent looks around with a radius of its own, and what it finds is
// compared with a plain loop made in Node. The agents do not move, so later generations must find the same.
import { ask, load } from './state-machine-gpu-page.mjs';

export function run(engine = 'webgpu', url = '/neighbor-search.json') {
  const out = window.__near = { engine, passed: [], failed: [], agentsLeftOut: 0, error: null, done: false };
  let req = 9e6;
  (async () => {
    for (const { name, model, agents, only, wants } of await (await fetch(url)).json()) {
      model.properties.name = name;
      model.centerBased.agentTarget = engine;
      const worker = await load(model, true, engine), said = [];
      const listen = e => { if (e.data.type === 'error' || /falling back/i.test(e.data.message ?? '')) said.push(e.data.message); };
      worker.addEventListener('message', listen);
      worker.postMessage({ type: 'seedAgents', agents: agents.map(({ x, y, z }) => ({ x, y, z, radius: 0.5 })), activeViewer: '' });
      agents.forEach((a, i) => worker.postMessage({ type: 'paintAgents', ids: [i], sets: ['r', 'w'].map(attrId => ({ attrId, value: a[attrId] })), torus: false, activeViewer: '' }));
      const bad = [];
      for (const count of [1, 3]) {
        await ask(worker, { type: 'step', count, activeViewer: '', reqId: ++req }, 'stepped', req);
        const { attrs } = (await ask(worker, { type: 'getState' }, 'state')).agents;
        const got = Object.fromEntries(only.map(id => [id, new Int32Array(attrs[id].buffer ?? attrs[id])]));
        wants.forEach((want, i) => { if (want) for (const id of only) if (got[id][i] !== want[id]) bad.push(`agent ${i}, radius ${agents[i].r}: ${id} = ${got[id][i]}, want ${want[id]}`); });
      }
      const { engine: now } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
      if (now.agentEngineActive !== engine) said.push(`the run ended on ${now.agentEngineActive}`);
      worker.removeEventListener('message', listen);
      out.agentsLeftOut += wants.filter(w => !w).length;
      if (bad.length + said.length === 0) out.passed.push(name); else out.failed.push({ name, wrong: bad.length, first: bad.slice(0, 3), said });
    }
  })().catch(e => { out.error = String(e); }).finally(() => { out.done = true; });
}
