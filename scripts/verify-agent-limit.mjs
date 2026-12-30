// A WORLD THAT IS FULL IS TOLD ONCE, AND THE PLACE OF AN AGENT THAT IS GONE IS USED AGAIN.
//
// WHY THIS EXISTS: the tooltip of "Max agents" promises a message. Create Agent in a Behavior Step stopped
// without a word on JS and WASM, too many agents at the start on every engine, and a division, or the
// graphics card, said it again in each generation. Now the worker says each thing once for each
// start of the world, the same on every engine. Hand work gets an answer every time.
//
// Every way to make agents runs in the REAL worker on JS, WASM and WebGPU (run-model.mjs), 100 generations
// long: what is said, that Reset says it again, and that nothing is said while there is room.
//
// USED PLACES: Create Agent never took the place of an agent that was gone, so a world with births and
// deaths died out. Now it does, once every place was used, and nothing else may change by it: each world
// here runs twice, with room for just so many agents and with much more, and must have the same agents in
// every generation. In the narrow one the newborns lie BETWEEN the others, ahead of the loop. So this also
// says that a newborn does nothing in the step it is born in, that no old bond means it, and the rest.
//
// WHAT A RULE ASKS A NEWBORN: the `handle` is a number only after Create Agent has run, and what is computed
// from it was placed above that line: "Cannot access '_v…_handle' before initialization" on JS. On WASM and
// WebGPU the handle was lost in a branch when its place came from the number of a loop. Every kind of node
// that can take the handle, under every root that can make agents. And with room for more: a newborn in a
// new place lies beyond the agents of this step, and every node that reads by id said 0.
//
// WHAT AN EVENT WRITES: with "Agent Update Mode" Synchronous, a Set Attribute in a periodic event or under a
// Spawner brush was lost: it went into the numbers of the next step, which begins by filling them anew.
//
// Each control changes the source in memory and must be caught.
//
//   node scripts/verify-agent-limit.mjs [--part told|places|asks|writes|controls]    (without: all of it)
import { attribute, modelOf } from './search-models.mjs';
import { ANSWERS, alike, asksNewborn, birthsAndDeaths, chance, create, family, people, when, world } from './used-places-models.mjs';
import { load, start } from './run-model.mjs';

const WORKER = 'src/simulator/engine/sim.worker.ts';
const FULL = n => `There is room for ${n} agents, and all of it is used. No new agents are made while it is full.`;

const divide = (g, at, config = {}) => g.wire('flow', at, g.node('divideAgent', config), 'do');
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
  'births and deaths': [world(g => birthsAndDeaths(g, 0.4, 0.2), { max: 60, seeds: 20 }), [FULL(60)]],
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

// ---- USED PLACES ----

/** An event makes two in every second generation, and nobody gets older than six. A brush does the same by hand. */
function byEvents({ max, brush }) {
  const m = modelOf(g => {
    const root = brush ? g.node('agentInputMapping', { mappingId: 'b' }) : g.node('agentPeriodic', { period: 2, phase: 0 });
    let at = [root, 'do'];
    for (const x of [4, 9]) {
      const made = g.node('createAgent', {}, { x, y: 5, radius: 0.5 }), add = g.node('addAgentToWorld', {}, { handle: [made, 'handle'] });
      g.wire('flow', at, made, 'do'); g.wire('flow', [made, 'next'], add, 'do'); at = [add, 'next'];
    }
    const older = g.node('setAttribute', { attributeId: 'n' }, { value: [g.node('arithmeticOperator', { operation: '+' }, { x: [g.node('getAgentAttribute', { attributeId: 'n' }), 'value'], y: 1 }), 'result'] });
    g.wire('flow', [g.node('behaviourStep'), 'do'], older, 'do');
    g.wire('flow', when(g, [older, 'next'], [g.node('statement', { operation: '>=' }, { x: [g.node('getAgentAttribute', { attributeId: 'n' }), 'value'], y: 6 }), 'result']), g.node('killAgent'), 'do');
  }, { centerBased: { enabled: true, maxAgents: max, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, choices: {} } });
  if (brush) m.agentMappings = [{ id: 'b', name: 'b', isAttributeToColor: false, brushKind: 'spawner', parameters: [{ key: 'p', name: 'p', type: 'float' }] }];
  return m;
}

const count = s => s.alive.reduce((a, b) => a + b, 0);
/** [the model, given its room; how many fit exactly; generations]. */
const TWINS = {
  'a family': [max => family({ max }), 4, 14],
  'a family that settles in rounds, 3D, sync': [max => family({ max, d3: true, sync: true, rounds: 3 }), 4, 14],
  'a family on a field': [max => family({ max, field: true, sync: true }), 4, 14],
  'a family that asks the newborn, sync': [max => family({ max, sync: true, asks: true }), 4, 14],
  'an event': [max => byEvents({ max }), 6, 20],
  'a brush': [max => byEvents({ max, brush: true }), 6, 20],
};
async function places(edits, only) {
  const M = await load(edits, "\nexport { traceCodesFromCompile } from './src/simulator/engine/traceProtocol.ts'; export { HeldAgents } from './src/simulator/heldAgents.ts';"), bad = [];
  let passed = 0;
  const check = (what, ok, seen = '') => { if (ok) passed++; else bad.push(`${what}${seen && `: ${JSON.stringify(seen)}`}`); };
  const wanted = name => !only || only.includes(name);
  for (const [name, [make, room, generations]] of Object.entries(TWINS)) {
    const seen = {};
    for (const engine of ENGINES) {
      if (!wanted(`${name}, ${engine}`)) continue;
      const near = engine === 'webgpu' ? 1e-4 : 1e-12, label = `${name}, ${engine}`;
      try {
        const runs = [];
        for (const max of [room, 50]) {
          const it = await start(M, make(max), engine), lines = [];
          for (let g = 0; g < generations; g++) {
            if (name === 'a brush' && g % 2 === 0) it.tell({ type: 'spawnAgentsBrush', mappingId: 'b', points: [{ x: 5, y: 5 }], radius: 1, values: [0], activeViewer: '' });
            await it.step(1);
            lines.push({ ...await it.state() });
          }
          runs.push({ lines, told: it.notes().map(m => m.message) });
        }
        const [narrow, wide] = runs, k = narrow.lines.findIndex((s, g) => !alike(people(s), people(wide.lines[g]), near));
        check(`${label}: the same agents in each generation`, k < 0, k >= 0 && [k + 1, people(narrow.lines[k]), people(wide.lines[k])]);
        check(`${label}: places were used again`, narrow.lines.at(-1).alive.length === room && wide.lines.at(-1).alive.length > room, [narrow.lines.at(-1).alive.length, wide.lines.at(-1).alive.length]);
        check(`${label}: nothing is said`, narrow.told.length + wide.told.length === 0, narrow.told);
        if (name.startsWith('a family')) check(`${label}: the stop event stops`, narrow.lines.at(-1).generation === generations, narrow.lines.at(-1).generation);
        seen[engine] = narrow.lines;
      } catch (e) { bad.push(`${label}: ${e.message}`); }
    }
    const whole = s => JSON.stringify(Object.entries(s).filter(([k]) => k !== 'maxBonds').map(([k, v]) => [k, ArrayBuffer.isView(v) ? [...v] : v]));
    if (seen.js && seen.wasm) check(`${name}, wasm: bit for bit as JavaScript`, seen.js.every((s, g) => whole(s) === whole(seen.wasm[g])));
    if (seen.js && seen.webgpu) check(`${name}, webgpu: as JavaScript`, seen.js.every((s, g) => alike(people(s), people(seen.webgpu[g]), 1e-3)));
  }
  // Rule Trace: agent 1 dies and another one gets its place, both before the next trace.
  if (wanted('the traced agent')) try {
    const lost = async more => {
      const it = await start(M, family({ max: 4 }), 'js');
      const codes = M.traceCodesFromCompile(null, M.compileAgentGraph(it.model.agentGraphNodes, it.model.agentGraphEdges, it.model, 0, { trace: true }));
      await it.step(1);
      it.tell({ type: 'setTrace', target: { kind: 'agent', id: 1 }, codes, breakpoints: [], everyGen: false });
      await more(it);
      await new Promise(done => setTimeout(done, 50));
      return M.said.filter(m => m.type === 'traceTargetLost').map(m => m.reason);
    };
    const reborn = await lost(it => { it.tell({ type: 'killAgents', ids: [1], activeViewer: '' }); it.tell({ type: 'seedAgents', agents: [{ x: 30, y: 30 }], activeViewer: '' }); }), again = await lost(it => it.reset());
    // A board where that place had been used before is another world, too.
    const loaded = await lost(async it => {
      await it.step(5);   // 2 died, 5 has its place
      it.tell({ type: 'getState' });
      let board;
      for (let t = 0; !(board = M.said.findLast(m => m.type === 'state')) && t < 500; t++) await new Promise(done => setTimeout(done, 2));
      await it.reset();
      it.tell({ type: 'setTrace', target: { kind: 'agent', id: 1 }, breakpoints: [], everyGen: false });
      M.said.length = 0;
      it.tell({ ...board, type: 'loadState', activeViewer: '' });
      await it.step(1);
      if (new Int32Array(board.agents.epoch)[1] !== 1) throw new Error('the board has no used place');
    });
    check('the traced agent: after a loaded board as well', loaded.length === 0, loaded);
    const held = new M.HeldAgents(), at = world => (...epoch) => ({ epoch: Int32Array.from(epoch), world }), [a, b] = [at(1), at(2)], who = [{ holder: 'x', id: 1 }];
    const told = [[a(), a(0, 0)], [a(0, 0), a(0, 1)], [a(0, 1), a(0, 1)], [a(0, 1), b(0, 2)], [b(0, 2), b(0, 3)]].map(([before, now]) => [held.see(who, before, now).length, held.isGone('x')].join());
    check('the inspected agent: gone is said once, and another world begins anew', told.join(' ') === '0,false 1,true 0,true 0,false 1,true', told);
    check('the traced agent: another one with its id is not it', `${reborn}` === 'the traced agent (#1) is no longer alive', reborn);
    check('the traced agent: after Reset the id means the agent there', again.length === 0, again);
  } catch (e) { bad.push(`the traced agent: ${e.message}`); }
  // The world of the report: 100 agents, births and deaths with the same chance, 1,000 generations.
  const born = (max, birth, seeds) => world(g => birthsAndDeaths(g, birth, 0.1), { max, seeds });
  for (const engine of ENGINES) {
    if (!wanted(`1,000 generations, ${engine}`)) continue;
    try {
      const history = async (model, seed) => { const it = await start(M, model, engine, seed), out = []; for (let k = 0; k < 20; k++) { await it.step(50); out.push(count(await it.state())); } return { out, places: (await it.state()).alive.length, told: it.notes().length }; };
      // As many die as are born, so their number wanders, and with most seeds they die out in the end. These two are lucky ones.
      const narrow = await history(born(500, 0.1, 100), engine === 'webgpu' ? 3 : 12);
      check(`1,000 generations, ${engine}: agents live on`, narrow.places === 500 && Math.min(...narrow.out) >= 80 && narrow.told === 0, narrow);
      // One stream of random numbers for all: with the same number of agents each generation goes the same way.
      if (engine !== 'webgpu') { const wide = await history(born(20000, 0.1, 100), 12); check(`1,000 generations, ${engine}: as many as with endless room`, `${wide.out}` === `${narrow.out}`, [wide.out, narrow.out]); }
      const full = await history(born(150, 0.3, 100), 3);
      check(`1,000 generations, ${engine}: a full world stays nearly full`, Math.min(...full.out) >= 120 && full.told === 1, full);
    } catch (e) { bad.push(`1,000 generations, ${engine}: ${e.message}`); }
  }
  return { passed, bad };
}

// ---- WHAT A RULE ASKS A NEWBORN ----

/** The two newborns that were asked, made at 20 and 30, both moved by 1; the one with the default 7 of `n`. */
const FIRST = { shared: 20, again: 20, default: 7, moved: 21, grown: 1, speed: 3, offset: 21, formula: 1, largest: 0, chosen: 4, list: 1, found: 1, beside: 23, between: 2, nobody: 0 };
const SECOND = { ...FIRST, shared: 30, again: 30, moved: 31, offset: 31, beside: 33 };
/** [the model; the engines]. The code of an event is JavaScript on every engine. */
const ASKED = {
  'Behavior Step, 3D, sync': [{ sync: true, d3: true }, ENGINES],
  'Behavior Step, async': [{}, ENGINES],
  'Behavior Step, new places, 3D, sync': [{ sync: true, d3: true, max: 40 }, ENGINES],
  'Behavior Step, new places, async': [{ max: 40 }, ENGINES],
  'Editor brush, new places': [{ root: 'agentInputMapping', editor: true, max: 40 }, ['js']],
  'Agent Init Event': [{ root: 'agentInit', sync: true }, ['js']],
  'Population Periodic Event': [{ root: 'agentPeriodic', sync: true }, ['js']],
  'Spawner brush': [{ root: 'agentInputMapping', sync: true }, ['js']],
};
async function asks(edits, only) {
  const M = await load(edits), bad = [];
  let passed = 0;
  for (const [name, [options, engines]] of Object.entries(ASKED)) for (const engine of engines) {
    if (only && !only.includes(`${name}, ${engine}`)) continue;
    try {
      const it = await start(M, asksNewborn(options), engine);
      await it.step(2);
      if (options.editor) it.tell({ type: 'paintAgentsColor', mappingId: 'b', ids: [0], values: [0], activeViewer: '' });
      else if (options.root === 'agentInputMapping') it.tell({ type: 'spawnAgentsBrush', mappingId: 'b', points: [{ x: 5, y: 5 }], radius: 1, values: [0], activeViewer: '' });
      await it.step(1);
      const s = await it.state(), ids = [...s.alive.keys()].filter(i => s.alive[i]);
      const [got, want] = options.root && !options.editor ? [ids.map(i => [s.x[i], s.radius[i]]).filter(([x]) => x > 18), [[25, 0.75], [35, 0.75], [50, 0.5], [50, 0.5]]]
        : [ids.filter(i => s.who[i] === 9).map(i => ANSWERS.map(id => s[id][i])), [FIRST, SECOND].map(a => ANSWERS.map(id => a[id]))];
      got.sort((a, b) => a[0] - b[0]);
      if (JSON.stringify(got) === JSON.stringify(want)) passed++; else bad.push(`${name}, ${engine}: ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    } catch (e) { bad.push(`${name}, ${engine}: ${e.message}`); }
  }
  return { passed, bad };
}

// ---- WHAT AN EVENT WRITES ----

/** An event gives numbers to agent 0, which is there from the start, and to the one it makes. The step counts
 *  in `n`, so with two sets of numbers they change places between the two times the event runs. */
function writer(root, mode) {
  const brush = root === 'agentInputMapping', m = modelOf(g => {
    const then = (at, type, inputs, config) => { const id = g.node(type, config, inputs); g.wire('flow', at, id, 'do'); return [id, 'next']; };
    const give = (at, agentId) => [['whole', 9], ['part', 2.5], ['yes', 1]].reduce((from, [attributeId, value]) => then(from, 'setAttribute', { value, agentId }, { attributeId }), at);
    const made = then([g.node(root, brush ? { mappingId: 'b' } : { period: 2, phase: 1 }), 'do'], 'createAgent', { x: 5, y: 5, radius: 0.5 }), handle = [made[0], 'handle'];
    give(then(give(made, handle), 'addAgentToWorld', { handle }), [g.node('getConstant', { constType: 'integer', constValue: '0' }), 'value']);
    then([g.node('behaviourStep'), 'do'], 'setAttribute', { value: [g.node('arithmeticOperator', { operation: '+' }, { x: [g.node('getAgentAttribute', { attributeId: 'n' }), 'value'], y: 1 }), 'result'] }, { attributeId: 'n' });
  }, {
    agentAttributes: [attribute('n', 'integer'), attribute('whole', 'integer', '3'), attribute('part', 'float', '0.5'), attribute('yes', 'bool', 'false')],
    centerBased: { enabled: true, maxAgents: 10, seedCount: 2, seedPattern: 'compact', defaultRadius: 0.5, agentUpdateMode: mode, choices: {} },
  });
  if (brush) m.agentMappings = [{ id: 'b', name: 'b', isAttributeToColor: false, brushKind: 'spawner', parameters: [{ key: 'p', name: 'p', type: 'float' }] }];
  return m;
}
const SET = [9, 2.5, 1], NOT_SET = [3, 0.5, 0];
async function writes(edits, only) {
  const M = await load(edits), bad = [];
  let passed = 0;
  for (const [name, root] of [['Agent Init Event', 'agentInit'], ['Population Periodic Event', 'agentPeriodic'], ['Spawner brush', 'agentInputMapping']]) for (const mode of ['sync', 'async']) for (const engine of ENGINES) {
    const label = `${name}, ${mode}, ${engine}`, once = root === 'agentInit';
    if (only && !only.includes(label)) continue;
    try {
      const it = await start(M, writer(root, mode), engine);
      const see = async (when, want) => { const s = await it.state(), got = [...s.alive.keys()].map(i => [s.whole[i], s.part[i], s.yes[i]]); if (JSON.stringify(got) === JSON.stringify(want)) passed++; else bad.push(`${label}: ${when}: ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
      const paint = () => { if (root === 'agentInputMapping') it.tell({ type: 'spawnAgentsBrush', mappingId: 'b', points: [{ x: 5, y: 5 }], radius: 1, values: [0], activeViewer: '' }); };
      await it.step(1); paint();
      if (root !== 'agentPeriodic') await see('before the next step', [SET, NOT_SET, SET]);
      await it.step(2); paint();
      await see('after it', [SET, NOT_SET, SET, ...(root === 'agentInputMapping' ? [SET] : [])]);
      await it.step(2);
      await see('the second time', [SET, NOT_SET, SET, ...(once ? [] : [SET])]);
    } catch (e) { bad.push(`${label}: ${e.message}`); }
  }
  return { passed, bad };
}

const part = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
let failed = 0, passed = 0;
for (const [name, run] of [['told', suite], ['places', places], ['asks', asks], ['writes', writes]]) if (!part || part === name) {
  const r = await run([]);
  for (const b of r.bad) console.log(`✗ ${b}`);
  failed += r.bad.length; passed += r.passed;
}
/** [what, from, to, the cases that must then fail] */
const ENGINE = 'src/simulator/engine/agentEngine.ts', CARD = 'src/simulator/engine/agentWebgpuRuntime.ts', SHADER = 'src/modeler/vpl/compiler/agentWebgpu/compile.ts', MODULE = 'src/modeler/vpl/compiler/agentWasm/compile.ts', HAZARD = 'src/modeler/vpl/compiler/asyncWriteHazard.ts', NEWBORN = 'src/modeler/vpl/compiler/newbornReads.ts';
const PLACED = 'const hazards = asksNewborn(nodeMap, inputToSources);', MADE_ONCE = "if (volatileSet.has(node.id) || node.data.nodeType === 'createAgent') continue;";
const CONTROLS = [
  [suite, 'Create Agent stops without a word', ENGINE, '{ none = true; return -1; }', 'return -1;', ['Create Agent in the behavior, js', 'Create Agent in the behavior, wasm', 'Create Agent in a periodic event, webgpu']],
  [suite, 'the worker forgets what it said', WORKER, '  toldFull.add(message);\n', '', ['a division, js', 'Create Agent in the behavior, webgpu']],
  [suite, 'a start does not forget it', WORKER, '  toldFull.clear(); births.refused();\n', '', ['the start, js', 'a division, wasm']],
  [suite, 'the card is not asked', WORKER, 'if (rb.spawnOverflow) tellFull(', 'if (false) tellFull(', ['Create Agent in the behavior, webgpu']],
  [suite, 'too little room for bonds counts as too little for agents', WORKER, 'if (newId === -2) noBonds = true;', 'if (newId === -2) noRoom = true;', ['bonds without room, js']],
  [places, 'Rule Trace goes by the id alone', WORKER, '  return s.epoch[id] === traceAgentEpoch;\n', '  return true;\n', ['the traced agent']],
  [places, 'a loaded board is the same world', ENGINE, '  store.world = nextWorld();\n', '', ['the traced agent']],
  [places, 'the places of agents that are gone stay empty', ENGINE, 'if (used && s.freeTop === 0) {', 'if (used) {', ['a family, js', 'an event, wasm', 'a brush, js', '1,000 generations, wasm']],
  [places, 'a newborn in a used place acts at once', ENGINE, 'if (usedPlaces.has(id)) waiting.push(id); else s.alive[id] = 1;', 's.alive[id] = 1;', ['a family, js', 'a family that settles in rounds, 3D, sync, wasm', '1,000 generations, js']],
  [places, 'a newborn in a used place never arrives', WORKER, '  births.arrive();\n', '', ['a family, js', 'a family, wasm']],
  [places, 'the card: a newborn in a used place acts at once', SHADER, 'atomicStore(&spawnCursor[${SPAWN_FREE_AT}u + control.maxAgents + u32(${hn})], 1u); }', 'agentAlive[u32(${hn})] = 1u; atomicStore(&spawnCursor[${SPAWN_FREE_AT}u + control.maxAgents + u32(${hn})], 1u); }', ['a family, webgpu']],
  [places, 'the card is told of no free place', CARD, 'u[1] = s.freeTop;', 'u[1] = 0;', ['a family, webgpu', '1,000 generations, webgpu']],
  [places, 'the card: the marks are not read', CARD, 'if (marks![k] === 1) takeIn(k);', 'if (false) takeIn(k);', ['a family, webgpu', '1,000 generations, webgpu']],
  [places, 'the card: a newborn keeps the numbers of the one before', SHADER, "if (ctx.layout.syncAttrs) ctx.lines.push(`    ${attrAt(ctx, attr, at, 'read')} = ${wgslFloatLit(def)};`);", '', ['a family that asks the newborn, sync, webgpu']],
  [places, 'what asks a newborn is computed above Create Agent', HAZARD, PLACED, 'const hazards = new Set<string>();', ['a family that asks the newborn, sync, js']],
  [asks, 'the same under every root', HAZARD, PLACED, 'const hazards = new Set<string>();', ['Behavior Step, 3D, sync, js', 'Behavior Step, 3D, sync, wasm', 'Behavior Step, 3D, sync, webgpu', 'Behavior Step, async, js', 'Agent Init Event, js', 'Population Periodic Event, js', 'Spawner brush, js']],
  [asks, 'WASM loses the handle in a branch', MODULE, MADE_ONCE, 'if (volatileSet.has(node.id)) continue;', ['Behavior Step, async, wasm']],
  [asks, 'WebGPU loses the handle in a branch', SHADER, MADE_ONCE, 'if (volatileSet.has(node.id)) continue;', ['Behavior Step, async, webgpu']],
  [writes, 'an event writes into the next step', 'src/modeler/vpl/compiler/agentAbi.ts', "kind === 'loop' ? s => s.attrWrite[id]", "kind === 'loop' || setupKind ? s => s.attrWrite[id]", ['Agent Init Event', 'Population Periodic Event', 'Spawner brush'].flatMap(name => ENGINES.map(engine => `${name}, sync, ${engine}`))],
  [asks, 'a read by id ends where the step began', NEWBORN, "if (!run.some(n => n.data.nodeType === 'createAgent')) return false;", 'return false;',
    ['Behavior Step, new places, 3D, sync, js', 'Behavior Step, new places, 3D, sync, wasm', 'Behavior Step, new places, 3D, sync, webgpu', 'Behavior Step, new places, async, js', 'Behavior Step, new places, async, wasm', 'Behavior Step, new places, async, webgpu', 'Editor brush, new places, js']],
  [asks, 'a read by id goes as far as there is room, JS', NEWBORN, "let _bornEnd = highWater;", 'let _bornEnd = _agentMaxAgents;', ['Behavior Step, new places, async, js']],
  [asks, 'the same on WASM', MODULE, 'em.localGet(P_highWater); em.localSet(ctx.bornEndLocal);', 'em.i32Const(agentLayout.maxAgents); em.localSet(ctx.bornEndLocal);', ['Behavior Step, new places, async, wasm']],
];
if (!part || part === 'controls') for (const [run, what, file, from, to, cases] of CONTROLS) {
  const r = await run([{ file, from, to }], cases), caught = cases.filter(c => r.bad.some(b => b.startsWith(`${c}:`)));
  if (caught.length === cases.length) console.log(`✓ control: ${what}`);
  else { failed++; console.log(`✗ control: ${what}: not caught by ${cases.filter(c => !caught.includes(c)).join('; ')}`); }
}
console.log(failed ? `\n${failed} PROBLEM(S), ${passed} checks passed` : `\nAGENT LIMIT ✓  ${passed} checks passed`);
process.exit(failed ? 1 : 0);
