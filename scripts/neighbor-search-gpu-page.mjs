// AGENTS THAT LOOK FOR OTHERS, ON A REAL GRAPHICS CARD: all that a card in memory cannot say, in one sitting of a few
// minutes. Runs INSIDE the app, because WebGPU is not in Node. ASK whether the card is free first. One tab.
//
//   1. node scripts/verify-neighbor-search.mjs --write public/neighbor-search.json     (remove both files afterwards)
//      node scripts/verify-full-lists.mjs --write public/full-lists.json
//   2. in a page of the dev server, in the Simulator, with the tab in front (its worker is window.__simWorker):
//        (await import('/scripts/neighbor-search-gpu-page.mjs')).run()
//      It returns at once; read window.__near until `done`. `run({ engine: 'js' })` or 'wasm' runs the first two parts on
//      that engine, to tell a fault of the card from one of this file. `run({ parts: ['cost'] })` runs only that part.
//
//   search -- five models of at most 300 agents: each looks around with a radius of its own, and what it finds is compared
//             with a plain loop made in Node.
//   lists  -- eight models of 2,049 to 5,120 agents, in which a list fills or just not: found, places and engine as in Node.
//   cost   -- Particle Life as it is included (2,000 agents, 200 generations asked for at once), the same generations three times with the numbers read back after every
//             batch, as the app does, and three times without, in turn. In milliseconds per generation.
//
// Every model goes through File > Load. At the first word of a card that is lost, all stops: `stopped` says where.
import { ask, load } from './state-machine-gpu-page.mjs';

let req = 9e6;
const step = (worker, count, activeViewer = '') => { const reqId = ++req; return ask(worker, { type: 'step', count, activeViewer, reqId }, 'stepped', reqId); };
const state = worker => ask(worker, { type: 'getState' }, 'state');
const engineOf = async worker => (await ask(worker, { type: 'getDiagnostics' }, 'diagnostics')).engine.agentEngineActive;
const pause = ms => new Promise(done => setTimeout(done, ms));

const PARTS = {
  async search(out, on, engine) {
    for (const { name, model, agents, only, wants } of await (await fetch('/neighbor-search.json')).json()) {
      model.centerBased.agentTarget = engine;
      const { worker, said } = await on(name, model, engine), bad = [];
      worker.postMessage({ type: 'seedAgents', agents: agents.map(({ x, y, z }) => ({ x, y, z, radius: 0.5 })), activeViewer: '' });
      agents.forEach((a, i) => worker.postMessage({ type: 'paintAgents', ids: [i], sets: ['r', 'w'].map(attrId => ({ attrId, value: a[attrId] })), torus: false, activeViewer: '' }));
      // The agents do not move, so later generations must find the same.
      for (const count of [1, 3]) {
        await step(worker, count);
        const { attrs } = (await state(worker)).agents, got = Object.fromEntries(only.map(id => [id, new Int32Array(attrs[id].buffer ?? attrs[id])]));
        wants.forEach((want, i) => { if (want) for (const id of only) if (got[id][i] !== want[id]) bad.push(`agent ${i}, radius ${agents[i].r}: ${id} = ${got[id][i]}, want ${want[id]}`); });
      }
      if (await engineOf(worker) !== engine) said.push(`the run ended on ${await engineOf(worker)}`);
      out.agentsLeftOut += wants.filter(w => !w).length;
      out.tell(`search: ${name}`, [...bad, ...said]);
    }
  },

  async lists(out, on, engine) {
    for (const { name, model, counts, wants, full } of await (await fetch('/full-lists.json')).json()) {
      model.centerBased.agentTarget = engine;
      const { worker, said } = await on(name, model, engine), bad = [], reqId = ++req;
      await ask(worker, { type: 'reset', activeViewer: 'look', reqId }, 'stepped', reqId);
      for (let t = 0; await engineOf(worker) !== engine; t++) { if (t > 200) throw new Error('no engine after Reset'); await pause(50); }
      said.length = 0;
      for (const [k, n] of counts.entries()) {
        await step(worker, n, 'look');
        const { agents } = await state(worker), want = wants[k], whole = id => new Int32Array(agents.attrs[id].buffer), [x, y] = [new Float64Array(agents.x), new Float64Array(agents.y)];
        for (const id of ['gens', 'found']) if (whole(id)[0] !== want[id]) bad.push(`after ${n}: ${id} = ${whole(id)[0]}, want ${want[id]}`);
        const i = want.x.findIndex((v, j) => v !== x[j] || want.y[j] !== y[j]);
        if (i >= 0) bad.push(`after ${n}: agent ${i} is at ${x[i]}, ${y[i]}, want ${want.x[i]}, ${want.y[i]}`);
      }
      const now = await engineOf(worker), fell = said.filter(m => /more than 2,048 others/.test(m));
      const falls = full && engine === 'webgpu';
      if (now !== (falls ? 'js' : engine) || fell.length !== (falls ? 1 : 0)) bad.push(`it runs on ${now} and said it ${fell.length} times`);
      out.tell(`lists: ${name}`, [...bad, ...said.filter(m => !fell.includes(m))]);
    }
  },

  async cost(out, on, engine, generations) {
    const model = await (await fetch('/models/Particle%20Life.gcaproj')).json(), post = Worker.prototype.postMessage;
    model.centerBased.agentTarget = engine;
    const ms = { 'read back': [], 'not read back': [] };
    out.cost = { ms };
    try {
      for (let round = 0; round < 3; round++) for (const how of round % 2 ? ['not read back', 'read back'] : ['read back', 'not read back']) {
        // Without: the worker is told that no list can fill. The shader and its flag stay as they are, so the reading is all that differs.
        Worker.prototype.postMessage = function (m, ...more) { if (how === 'not read back' && m?.agentWebgpuUsage) m.agentWebgpuUsage = { ...m.agentWebgpuUsage, listsCanFill: false }; return post.call(this, m, ...more); };
        const { worker, said } = await on(`Particle Life, ${how}`, model, engine);
        worker.postMessage({ type: 'setRngSeed', seed: 7 });
        const reqId = ++req;
        await ask(worker, { type: 'reset', activeViewer: '', reqId }, 'stepped', reqId);
        // Reset makes the engine anew, and the page then gives it the canvas again.
        for (let t = 0; ; t++) {
          const { engine: e, directRender } = await ask(worker, { type: 'getDiagnostics' }, 'diagnostics');
          if (e.agentEngineActive === engine && (engine !== 'webgpu' || directRender.mode === 'agents')) break;
          if (t > 200) throw new Error(`after Reset: ${e.agentEngineActive}, drawn by ${directRender.mode}. Is the tab in front?`);
          await pause(50);
        }
        await pause(500);
        const run = async count => {   // the last word is a state, so the card has done all of it
          worker.postMessage({ type: 'setAgentUiSync', on: false });
          const began = performance.now();
          await step(worker, count);
          const { agentStoreStale } = await ask(worker, { type: '__graphIndicatorStats' }, '__graphIndicatorStats');
          await state(worker);
          return { each: (performance.now() - began) / count, left: agentStoreStale };
        };
        await run(Math.ceil(generations / 5));
        const { each, left } = await run(generations), bad = [...said];
        if (left !== (how === 'not read back')) bad.push(`the numbers ${left ? 'stayed on the card' : 'were read back'}: this measures something else`);
        ms[how].push(Math.round(each * 100) / 100);
        out.tell(`cost: ${how}, round ${round + 1}`, bad);
      }
    } finally { Worker.prototype.postMessage = post; }
    const middle = list => [...list].sort((a, b) => a - b)[1], [one, other] = [middle(ms['read back']), middle(ms['not read back'])];
    out.cost.more = `${Math.round((one / other - 1) * 100)} % more time with the reading`;
  },
};

export function run({ engine = 'webgpu', parts = engine === 'webgpu' ? Object.keys(PARTS) : ['search', 'lists'], generations = 200 } = {}) {
  const out = window.__near = { engine, now: '', passed: [], failed: [], agentsLeftOut: 0, seconds: 0, stopped: null, error: null, done: false }, began = performance.now();
  Object.defineProperty(out, 'tell', { value: (name, bad) => { if (bad.length) out.failed.push({ name, wrong: bad.length, first: bad.slice(0, 3) }); else out.passed.push(name); } });
  let lost = null;
  const gone = new Promise((_, no) => { lost = no; });
  gone.catch(() => {});
  /** Loads a model and listens to its worker, whose first word of a lost card ends all. */
  const on = async (name, model, want) => {
    out.now = name; out.seconds = Math.round((performance.now() - began) / 1000);
    model.properties.name = name;
    const worker = await Promise.race([load(model, true, want), gone]), said = [];
    worker.addEventListener('message', ({ data: m }) => {
      if (m.type === 'gpuGone' || /device (was |is )?lost/i.test(m.message ?? '')) { out.stopped = name; lost(new Error(`the card was lost during "${name}"`)); }
      if (m.type === 'error' || /falling back/i.test(m.message ?? '')) said.push(m.message);
    });
    return { worker, said };
  };
  const all = async () => { for (const part of parts) await PARTS[part](out, on, engine, generations); };
  Promise.race([all(), gone]).catch(e => { out.error = String(e); }).finally(() => { out.seconds = Math.round((performance.now() - began) / 1000); out.done = true; });
}
