// A WORLD THAT IS FULL IS TOLD ONCE.
//
// WHY THIS EXISTS: the tooltip of "Max agents" promises a message. Create Agent in a Behavior Step stopped
// without a word on JS and WASM, too many agents at the start on every engine, and a division, or the
// graphics card, said it again in each generation. Now the worker says each thing once for each
// start of the world, the same on every engine. Hand work gets an answer every time.
//
// Every way to make agents runs in the REAL worker on JS, WASM and WebGPU (run-model.mjs), 100 generations
// long: what is said, that Reset says it again, and that nothing is said while there is room.
// Each control changes the source in memory and must be caught.
//
//   node scripts/verify-agent-limit.mjs
import { graph, modelOf } from './search-models.mjs';
import { load, start } from './run-model.mjs';

const WORKER = 'src/simulator/engine/sim.worker.ts';
const FULL = n => `There is room for ${n} agents, and all of it is used. No new agents are made while it is full.`;
const GONE = n => `All ${n} places for agents were used, also by agents that are gone now. Create Agent takes a new place each time, so it makes no more agents until a Reset.`;

/** `draw(g)` draws the rules; there is room for `max` agents, and `seeds` at the start. */
function world(draw, { max = 20, seeds = 4, d3 = false, ...set } = {}) {
  const m = modelOf(draw, { centerBased: { enabled: true, maxAgents: max, seedCount: seeds, seedPattern: seeds ? 'compact' : 'none', defaultRadius: 0.5, choices: {}, ...set } });
  if (d3) Object.assign(m.properties, { dimension: '3d', gridDepth: 12 });
  return m;
}
const create = (g, at) => { const made = g.node('createAgent', {}, { x: 5, y: 5, radius: 0.5 }), add = g.node('addAgentToWorld', {}, { handle: [made, 'handle'] }); g.wire('flow', at, made, 'do'); g.wire('flow', [made, 'next'], add, 'do'); };
const divide = (g, at, config = {}) => g.wire('flow', at, g.node('divideAgent', config), 'do');
/** Only in this generation, or with this chance. */
const when = (g, at, condition) => { const id = g.node('conditional', {}, { condition }); g.wire('flow', at, id, 'check'); return [id, 'then']; };
const chance = (g, probability) => [g.node('getRandom', { randomType: 'bool', probability: String(probability) }), 'value'];
const behavior = then => g => then(g, [g.node('behaviourStep'), 'do']);
const CASES = {
  'Create Agent in the behavior': [world(behavior(create)), [FULL(20)]],
  'the same in 3D': [world(behavior(create), { d3: true }), [FULL(20)]],
  'Create Agent in a periodic event': [world(g => create(g, [g.node('agentPeriodic', { period: 5, phase: 0 }), 'do']), { max: 6 }), [FULL(6)]],
  'a division': [world(behavior(divide)), [FULL(20)]],
  'a division in 3D': [world(behavior(divide), { d3: true }), [FULL(20)]],
  'the Agent Init Event': [world(g => { const loop = g.node('loop', {}, { count: 30 }); g.wire('flow', [g.node('agentInit'), 'do'], loop, 'do'); create(g, [loop, 'body']); }, { seeds: 0 }), [FULL(20)]],
  'the start': [world(behavior(() => {}), { seeds: 1500, max: 1200 }), ['Seed count is 1,500, and there is room for 1,200 agents. The rest is left out.']],
  'room is left': [world(g => { const at = [g.node('behaviourStep'), 'do']; create(g, when(g, at, [g.node('statement', { operation: '==' }, { x: [g.node('getGeneration'), 'value'], y: 3 }), 'result'])); }), []],
  'agents that are gone': [world(g => { const step = [g.node('behaviourStep'), 'do'], both = g.node('sequence'); g.wire('flow', step, both, 'do'); create(g, when(g, [both, 'first'], chance(g, 0.3))); g.wire('flow', when(g, [both, 'then'], chance(g, 0.3)), g.node('killAgent'), 'do'); }, { max: 60, seeds: 20 }), [GONE(60)]],
  'bonds without room': [world(behavior((g, at) => divide(g, at, { daughterBond: 'always' })), { max: 200, seeds: 1, maxBonds: 1, choices: { bonds: true } }), ['There is room for 1 bond at each agent. An agent whose division needs more does not divide.'], 'maxBonds'],
  'more bonds in a step than fit': [world(behavior((g, at) => { for (const targetAgent of [0, 1]) { const form = g.node('formBond', {}, { targetAgent }); g.wire('flow', at, form, 'do'); at = [form, 'next']; } }), { maxBonds: 4, bondRequestDepth: 1, choices: { bonds: true } }), ['The bonds of an agent can change once in one step, and its rule asked for more. The rest is left out.'], 'bondRequestDepth'],
};

const ENGINES = ['js', 'wasm', 'webgpu'];
async function suite(edits, only) {
  const M = await load(edits), bad = [];
  let passed = 0;
  for (const [name, [model, want, setting = 'maxAgents']] of Object.entries(CASES)) for (const engine of ENGINES) {
    if (only && !only.includes(`${name}, ${engine}`)) continue;
    const check = (what, got, wanted) => { if (JSON.stringify(got) === JSON.stringify(wanted)) passed++; else bad.push(`${name}, ${engine}: ${what}: ${JSON.stringify(got)}, want ${JSON.stringify(wanted)}`); };
    try {
      const it = await start(M, model, engine), said = () => it.notes().map(m => m.message);
      await it.step(100);
      const notes = it.notes();
      check('said in 100 generations', notes.map(m => m.message), want);
      check('with a way to the setting', notes.every(m => m.setting === setting && !m.byHand), true);
      await it.step(30);
      check('said later', said(), []);
      await it.reset();
      await it.step(100);
      check('said after Reset', said(), want);
      if (name === 'a division') {
        const { alive } = await it.state();
        check('agents', alive.filter(Boolean).length, 20);
        const by = agents => it.tell({ type: 'seedAgents', agents, activeViewer: '' });
        by([{ x: 1, y: 1 }]); by([{ x: 1, y: 1 }, { x: 2, y: 2 }]);
        check('the brush, each time', it.notes().map(m => [m.byHand, m.message.replace(/^.*used\. /, '')]), [[true, '1 agent was not added.'], [true, '2 agents were not added.']]);
        it.tell({ type: 'clearAgents', activeViewer: '' });
        by(Array.from({ length: 20 }, (_, i) => ({ x: i, y: 3 })));
        await it.step(3);
        check('after all were cleared', said(), want);
      }
    } catch (e) { bad.push(`${name}, ${engine}: ${e.message}`); }
  }
  return { passed, bad };
}

const { passed, bad } = await suite([]);
for (const b of bad) console.log(`✗ ${b}`);
let failed = bad.length;
/** [what, from, to, the cases that must then fail] */
const CONTROLS = [
  ['Create Agent stops without a word', '{ createRefused = true; return -1; }', 'return -1;', ['Create Agent in the behavior, js', 'Create Agent in the behavior, wasm', 'Create Agent in a periodic event, webgpu']],
  ['the worker forgets what it said', '  toldFull.add(message);\n', '', ['a division, js', 'Create Agent in the behavior, webgpu']],
  ['a start does not forget it', '  toldFull.clear(); createRefused = false;\n', '', ['the start, js', 'a division, wasm']],
  ['the card is not asked', 'if (rb.spawnOverflow) tellFull(', 'if (false) tellFull(', ['Create Agent in the behavior, webgpu']],
  ['too little room for bonds counts as too little for agents', 'if (newId === -2) noBonds = true;', 'if (newId === -2) noRoom = true;', ['bonds without room, js']],
];
for (const [what, from, to, cases] of CONTROLS) {
  const r = await suite([{ file: WORKER, from, to }], cases), caught = cases.filter(c => r.bad.some(b => b.startsWith(c)));
  if (caught.length === cases.length) console.log(`✓ control: ${what}`);
  else { failed++; console.log(`✗ control: ${what}: not caught by ${cases.filter(c => !caught.includes(c)).join('; ')}`); }
}
console.log(failed ? `\n${failed} PROBLEM(S), ${passed} checks passed` : `\nAGENT LIMIT ✓  ${passed} checks passed`);
process.exit(failed ? 1 : 0);
