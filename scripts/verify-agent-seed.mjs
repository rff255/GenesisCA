// THE SEED REACHES THE AGENTS ON WEBGPU.
//
// WHY THIS EXISTS: there every agent has a row of random numbers of its own, and it began at a constant.
// `setRngSeed` did not reach it, so all repeats of an experiment had the same random numbers, and its
// statistics came from one run counted many times. And after Reset the first steps ran in JavaScript for
// as long as the engine on the card took to be built again, so a run also depended on the speed of the computer.
//
// The REAL worker and the REAL Overseer, with the card in memory (run-model.mjs). Building an engine takes
// 40 ms here, as on a card it takes a while too. Each control changes the source in memory and must be caught.
//
//   node scripts/verify-agent-seed.mjs [--part checks|controls]    (without: both)
import { attribute, modelOf } from './search-models.mjs';
import { birthsAndDeaths, create, when } from './used-places-models.mjs';
import { load, start } from './run-model.mjs';

const WORKER = 'src/simulator/engine/sim.worker.ts', CARD = 'src/simulator/engine/agentWebgpuRuntime.ts';

/** Every agent keeps the number it drew, and all numbers so far: `drawn` and `sum`. `more`: other rules after it. */
const draws = (more = () => {}) => g => {
  const both = g.node('sequence'), number = [g.node('getRandom', { randomType: 'float' }, { min: 0, max: 1 }), 'value'];
  g.wire('flow', [g.node('behaviourStep'), 'do'], both, 'do');
  const keep = g.node('setAttribute', { attributeId: 'drawn' }, { value: number });
  const add = g.node('setAttribute', { attributeId: 'sum' }, { value: [g.node('arithmeticOperator', { operation: '+' }, { x: [g.node('getAgentAttribute', { attributeId: 'sum' }), 'value'], y: number }), 'result'] });
  g.wire('flow', [both, 'first'], keep, 'do'); g.wire('flow', [keep, 'next'], add, 'do');
  more(g, [both, 'then']);
};
const KEPT = { agentAttributes: [attribute('drawn', 'float'), attribute('sum', 'float')] };
const agents = more => ({ enabled: true, maxAgents: 40, seedCount: 12, seedPattern: 'compact', defaultRadius: 0.5, choices: {}, ...more });
/** Many generations in one go on the card. */
const resident = () => modelOf(draws(), { ...KEPT, centerBased: agents() });
/** One by one, because agents come and go. */
const oneByOne = () => modelOf(draws((g, at) => {
  const chance = p => [g.node('getRandom', { randomType: 'bool' }, { probability: p }), 'value'], both = g.node('sequence');
  g.wire('flow', at, both, 'do');
  create(g, when(g, [both, 'first'], chance(0.2)));
  g.wire('flow', when(g, [both, 'then'], chance(0.15)), g.node('killAgent'), 'do');
}), { ...KEPT, centerBased: agents() });
/** In 3D, over cells on the card that draw too. */
const overCells = () => {
  const m = modelOf(draws(), { ...KEPT, centerBased: agents(), attributes: [attribute('cell', 'float')], topologyMode: { gridCells: true, agents: true } }), c = modelOf(g => {
    g.wire('flow', [g.node('step'), 'do'], g.node('setAttribute', { attributeId: 'cell' }, { value: [g.node('getRandom', { randomType: 'float' }, { min: 0, max: 1 }), 'value'] }), 'do');
  });
  Object.assign(m.properties, { dimension: '3d', gridWidth: 8, gridHeight: 8, gridDepth: 8 });
  return Object.assign(m, { graphNodes: c.agentGraphNodes, graphEdges: c.agentGraphEdges });
};
const MODELS = { 'many at once': resident, 'one by one': oneByOne, 'in 3D over cells': overCells };

const text = s => JSON.stringify([s.generation, ...['alive', 'x', 'y', 'drawn', 'sum'].map(k => [...s[k]])]);
const pause = ms => new Promise(done => setTimeout(done, ms));
const SLOW = 15;
/** The card, from now on slow in building an engine: this long for each of its parts. */
async function slowCard() {
  const device = await (await navigator.gpu.requestAdapter()).requestDevice(), build = device.createComputePipelineAsync;
  device.createComputePipelineAsync = async x => { await pause(SLOW); return build(x); };
  return device;
}
/** How many generations the agents ran on the card. */
const onCard = device => device.passes['agent-behaviour-pass'] ?? 0;

/** A real experiment: three runs of `GENS` generations. What the agents are at the end of each. */
const GENS = 12;
async function experiment(M, it, seedPolicy) {
  const runs = [], listeners = new Set(), { worker } = M, say = worker.postMessage;
  worker.postMessage = data => { say(data); for (const l of [...listeners]) l({ data }); };
  const page = { postMessage: data => setTimeout(() => worker.onmessage({ data })), addEventListener: (_, l) => listeners.add(l), removeEventListener: (_, l) => listeners.delete(l) };
  try {
    await new Promise((done, failed) => {
      new M.OverseerRuntime({
        getWorker: () => page, getActiveViewer: () => '', evalEndConditions: () => null, modelAttrsSnapshot: () => ({}), restoreBoardAfterReset: async () => false,
        stopRecording: async () => { runs.push(text(await it.state())); }, seedPolicy, baseSeed: 100, onUpdate() {},
        onFinished: (outcome, message) => (outcome === 'completed' ? done() : failed(new Error(message))),
      }).start(`for (let r = 0; r < 3; r++) { await O.reset(); await O.run(${GENS}); await O.stopRecording(); }`);
    });
  } finally { worker.postMessage = say; }
  return runs;
}

const CASES = {};
for (const [name, model] of Object.entries(MODELS)) CASES[name] = async (M, device, same, differ) => {
  delete device.passes['agent-pos-commit'];
  const it = await start(M, model(), 'webgpu');
  const run = async seed => { await it.reset(seed); await it.step(GENS); return text(await it.state()); };
  const one = await run(1), two = await run(2);
  differ('runs with the seeds 1 and 2', one, two);
  same('the seed 1 again', await run(1), one);
  // Every agent has numbers of its own, and new ones in each generation.
  await it.reset(1); await it.step(1);
  const drawn = async () => { const s = await it.state(); return [...s.drawn].filter((x, i) => s.alive[i] && x !== 0); };   // 0: it was born just now
  const first = await drawn(), count = new Set(first).size;
  await it.step(1);
  const second = await drawn();
  same('agents that drew', first.length >= 8, true);
  same('different numbers among the agents', count, first.length);
  same('numbers that come again in the next generation', first.filter(x => second.includes(x)).length, 0);
  // An experiment, with each run on the card from its first generation.
  const inOneGo = () => (device.passes['agent-pos-commit'] ?? 0) > 0;
  same('many generations in one go', inOneGo(), name === 'many at once');
  const before = onCard(device), runs = await experiment(M, it, 'sequential');
  same('generations of an experiment on the card', onCard(device) - before, 3 * GENS);
  same('different runs in an experiment', new Set(runs).size, 3);
  same('the experiment again', await experiment(M, it, 'sequential'), runs);
  same('different runs with a fixed seed', new Set(await experiment(M, it, 'fixed')).size, 1);
};
CASES['a plain Reset'] = async (M, device, same, differ) => {
  const it = await start(M, resident(), 'webgpu');
  const plain = async () => { it.tell({ type: 'reset', activeViewer: '', reqId: -1 }); await it.step(5); return text(await it.state()); };
  it.tell({ type: 'setRngSeed', seed: 9 });
  const a = await plain(), b = await plain();
  differ('two starts without a new seed', a, b);
  it.tell({ type: 'setRngSeed', seed: 9 });
  same('both starts after the same seed', [await plain(), await plain()], [a, b]);
};
CASES['a seed at any moment'] = async (M, device, same, differ) => {
  const it = await start(M, resident(), 'webgpu');
  const seed = n => it.tell({ type: 'setRngSeed', seed: n });
  // In the middle of a run: only what comes later changes.
  const middle = async n => { await it.reset(1); await it.step(3); seed(n); await it.step(3); return text(await it.state()); };
  const five = await middle(5);
  same('a seed in the middle, again', await middle(5), five);
  differ('another seed in the middle', await middle(6), five);
  // While the engine is being built, and after.
  const early = async wait => { it.tell({ type: 'reset', activeViewer: '', reqId: -1 }); if (wait) await pause(12 * SLOW); seed(5); await it.step(3); return text(await it.state()); };
  same('a seed before the engine is there', await early(false), await early(true));
  // While generations are running, and after.
  const during = async wait => { await it.reset(1); if (wait) await it.step(20); else it.tell({ type: 'step', count: 20, activeViewer: '', reqId: -1 }); seed(5); await it.step(3); return text(await it.state()); };
  same('a seed while generations run', await during(false), await during(true));
};

CASES['a seed while only the card has the agents'] = async (M, device, same) => {
  const it = await start(M, resident(), 'webgpu');
  const run = async free => {
    await it.reset(1);
    if (free) {
      it.tell({ type: 'attachAgentCanvas', canvas: device.canvasOf() });
      for (let t = 0; !M.said.some(m => m.type === 'agentRenderStatus' && m.active); t++) { if (t > 200) throw new Error('no canvas'); await pause(5); }
      it.tell({ type: 'setAgentUiSync', on: false });
    }
    await it.step(5); it.tell({ type: 'setRngSeed', seed: 5 }); await it.step(5);
    return text(await it.state());
  };
  same('a seed in the middle', await run(true), await run(false));
};
CASES['an engine that cannot be built'] = async (M, device, same) => {
  const it = await start(M, resident(), 'webgpu'), build = device.createComputePipelineAsync;
  device.createComputePipelineAsync = async () => { await pause(SLOW); throw new Error('no'); };
  try {
    same('an experiment goes on without the card', (await experiment(M, it, 'sequential')).map(run => JSON.parse(run)[0]), [GENS, GENS, GENS]);
  } finally { device.createComputePipelineAsync = build; }
};

async function suite(edits, only) {
  const M = await load(edits, "export { OverseerRuntime } from './src/simulator/engine/overseerRuntime.ts';"), device = await slowCard(), bad = [];
  let passed = 0;
  const short = x => JSON.stringify(x).slice(0, 160);
  for (const [name, run] of Object.entries(CASES)) {
    if (only && !only.includes(name)) continue;
    const say = (what, ok, more) => { if (ok) passed++; else bad.push(`${name}: ${what}${more}`); };
    try {
      await run(M, device, (what, got, want) => say(what, JSON.stringify(got) === JSON.stringify(want), `: ${short(got)}, want ${short(want)}`), (what, a, b) => say(what, a !== b, ' are the same'));
    } catch (e) { bad.push(`${name}: ${e.message}`); }
  }
  return { passed, bad };
}

const part = process.argv.includes('--part') && process.argv[process.argv.indexOf('--part') + 1];
const { passed, bad } = part === 'controls' ? { passed: 0, bad: [] } : await suite([]);
for (const b of bad) console.log(`✗ ${b}`);
let failed = bad.length;
/** [what, file, from, to, the cases that must then fail] */
const CONTROLS = [
  ['every engine begins at a constant', WORKER, 'seedAgentRng(rt, agentCardSeed);', 'seedAgentRng(rt, 0x1234abcd);', ['many at once', 'one by one', 'a plain Reset']],
  ['the seed does not reach a running engine', WORKER, '      if (agentWebgpuRuntime) seedAgentRng(agentWebgpuRuntime, agentCardSeed);\n', '', ['a seed at any moment']],
  ['the seed of when the building began', WORKER, '  agentWebgpuBuild = (async () => {\n', '  const begun = agentCardSeed;\n  agentWebgpuBuild = (async () => {\n', ['a seed at any moment'], ['seedAgentRng(rt, agentCardSeed);', 'seedAgentRng(rt, begun);']],
  ['every start has the same numbers', WORKER, '  agentCardSeed = xorshift32(agentCardSeed);\n', '', ['a plain Reset']],
  ['an experiment does not wait for the engine', WORKER, 'msg.reqId !== undefined && agentWebgpuBuild)', 'false && agentWebgpuBuild)', ['many at once']],
  ['a seed brings the old agents back', WORKER, "msg.type === 'reset' || msg.type === 'importImage'", "msg.type === 'reset' || msg.type === 'setRngSeed' || msg.type === 'importImage'", ['a seed while only the card has the agents']],
  ['all agents have the same numbers', CARD, 'Math.imul(i, 2654435761)', '0', ['many at once']],
  ['an experiment gives up without the card', 'overseerRuntime.ts', ' && !msg.goesOn', '', ['an engine that cannot be built']],
];
if (part !== 'checks') for (const [what, file, from, to, cases, more] of CONTROLS) {
  const r = await suite([{ file, from, to }, ...(more ? [{ file, from: more[0], to: more[1] }] : [])], cases), missed = cases.filter(c => !r.bad.some(b => b.startsWith(`${c}:`)));
  if (missed.length) { failed++; console.log(`✗ control "${what}" not caught by: ${missed.join(', ')}`); }
}
console.log(`${passed} checks passed, ${bad.length} failed${part === 'checks' ? '' : `, ${CONTROLS.length} controls run`}`);
process.exit(failed ? 1 : 0);
