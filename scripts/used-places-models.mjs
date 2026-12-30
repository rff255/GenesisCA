// Worlds where agents come and go, for verify-agent-limit.mjs and, on a real card, verify-app-card.mjs.
import { attribute, modelOf } from './search-models.mjs';

/** `draw(g)` draws the rules; there is room for `max` agents, and `seeds` at the start. */
export function world(draw, { max = 20, seeds = 4, d3 = false, ...set } = {}) {
  const m = modelOf(draw, { centerBased: { enabled: true, maxAgents: max, seedCount: seeds, seedPattern: seeds ? 'compact' : 'none', defaultRadius: 0.5, choices: {}, ...set } });
  if (d3) Object.assign(m.properties, { dimension: '3d', gridDepth: 12 });
  return m;
}
export const create = (g, at) => { const made = g.node('createAgent', {}, { x: 5, y: 5, radius: 0.5 }), add = g.node('addAgentToWorld', {}, { handle: [made, 'handle'] }); g.wire('flow', at, made, 'do'); g.wire('flow', [made, 'next'], add, 'do'); };
/** Only in this generation, or with this chance. */
export const when = (g, at, condition) => { const id = g.node('conditional', {}, { condition }); g.wire('flow', at, id, 'check'); return [id, 'then']; };
export const chance = (g, probability) => [g.node('getRandom', { randomType: 'bool' }, { probability }), 'value'];
export const birthsAndDeaths = (g, birth, death) => { const step = [g.node('behaviourStep'), 'do'], both = g.node('sequence'); g.wire('flow', step, both, 'do'); create(g, when(g, [both, 'first'], chance(g, birth))); g.wire('flow', when(g, [both, 'then'], chance(g, death)), g.node('killAgent'), 'do'); };

/** (Nobody grows here: a radius that changes within the loop makes the order of the places count.)
 *  Four agents in a row, `who` 1 to 4, from the Agent Init Event. Then: 1 and 3 bind to 2. 2 dies, with its
 *  bonds. 1 makes 5 in its place, puts it somewhere else, gives it numbers and binds to it. 4 dies, and 5
 *  divides. When 5 is old enough it stops the run. Everybody counts its steps and who is near. */
export function family({ max, d3 = false, sync = false, field = false, rounds = 1, asks = false, first = 'agentInit', motion = {} }) {
  const m = modelOf(g => {
    const sum = (x, y) => [g.node('arithmeticOperator', { operation: '+' }, { x, y }), 'result'];
    const is = (x, y) => [g.node('statement', { operation: '==' }, { x, y }), 'result'];
    const mine = id => [g.node('getAgentAttribute', { attributeId: id }), 'value'];
    const set = (at, id, value, agent) => { const n = g.node('setAttribute', { attributeId: id }, { value, ...(agent && { agentId: agent }) }); g.wire('flow', at, n, 'do'); return [n, 'next']; };
    const then = (at, type, inputs = {}, config = {}) => { const n = g.node(type, config, inputs); g.wire('flow', at, n, 'do'); return [n, 'next']; };
    let at = [g.node(first), 'do'];
    for (const who of [1, 2, 3, 4]) {
      const made = g.node('createAgent', {}, { x: 10 + who * 1.2, y: 10, z: 5, radius: 0.7 });
      g.wire('flow', at, made, 'do');
      at = then(set([made, 'next'], 'who', who, [made, 'handle']), 'addAgentToWorld', { handle: [made, 'handle'] });
    }
    const step = g.node('behaviourStep'), all = g.node('sequence', { extraCount: 8 }), arm = k => [all, ['first', 'then', 'then_2', 'then_3', 'then_4', 'then_5', 'then_6', 'then_7', 'then_8'][k]];
    g.wire('flow', [step, 'do'], all, 'do');
    const at_ = (k, who, generation) => when(g, when(g, arm(k), is([g.node('getGeneration'), 'value'], generation)), is(mine('who'), who));
    set(arm(0), 'n', sum(mine('n'), 1));
    g.use(set(arm(1), 'seen', 0), g.near(3));
    const second = [g.node('getConstant', { constType: 'integer', constValue: '1' }), 'value'];
    then(at_(2, 1, 0), 'formBond', { targetAgent: second, restLength: 1.2, stiffness: 0.4 });
    then(at_(3, 3, 0), 'formBond', { targetAgent: second, restLength: 1.2, stiffness: 0.4 });
    then(at_(4, 2, 1), 'killAgent');
    const made = g.node('createAgent', {}, { x: 20, y: 20, z: 5, radius: 0.5 }), child = [made, 'handle'];
    g.wire('flow', at_(5, 1, 3), made, 'do');
    let next = set(set([made, 'next'], 'who', 5, child), 'n', asks ? sum([g.node('getAgentAttribute', { attributeId: 'n' }, { agentId: child }), 'value'], 100) : 100, child);
    next = then(next, 'setAgentPosition', { agentId: child, x: 12, y: 11, z: 5 });
    next = then(next, 'setAgentRadius', { agentId: child, radius: 0.6 });
    next = then(next, 'addAgentToWorld', { handle: child });
    then(next, 'formBond', { targetAgent: child, restLength: 1, stiffness: 0.3 });
    then(at_(6, 4, 5), 'killAgent');
    then(at_(7, 5, 7), 'divideAgent');
    const last = arm(8), both = g.node('sequence');
    g.wire('flow', last, both, 'do');
    then(when(g, [both, 'first'], is(mine('n'), 108)), 'stopEvent', {}, { message: 'old' });
    if (field) {
      // Never both in one generation: who feels what another left in the same one depends on the order.
      const turn = k => when(g, k ? [parts, 'then'] : [parts, 'first'], is([g.node('arithmeticOperator', { operation: '%' }, { x: [g.node('getGeneration'), 'value'], y: 2 }), 'result'], k)), parts = g.node('sequence');
      g.wire('flow', [both, 'then'], parts, 'do');
      then(turn(0), 'affectCellsUnder', { value: 1, radius: 0.45 }, { attributeId: 'f', op: 'add' });
      set(turn(1), 'felt', [g.node('sampleField', { attributeId: 'f' }), 'value']);
    }
  }, {
    agentAttributes: [attribute('n', 'integer'), attribute('seen', 'integer'), attribute('who', 'integer'), attribute('felt', 'float')],
    centerBased: { enabled: true, maxAgents: max, maxBonds: 4, seedCount: 0, seedPattern: 'none', defaultRadius: 0.7, agentUpdateMode: sync ? 'sync' : 'async', layoutIterations: rounds, momentum: 0.5, growthRate: 0, choices: { collision: 'soft', springs: true, bonds: true, attraction: true }, ...motion },
  });
  // `use` counts into `n`; here the count goes into `seen`.
  for (const n of m.agentGraphNodes) if (n.data.nodeType === 'setAttribute' && m.agentGraphEdges.some(e => e.target === n.id && m.agentGraphNodes.find(x => x.id === e.source)?.data.nodeType === 'arrayLength')) n.data.config.attributeId = 'seen';
  if (d3) Object.assign(m.properties, { dimension: '3d', gridDepth: 12 });
  if (field) { m.topologyMode.gridCells = true; m.attributes = [attribute('f', 'float', '0', { agentAccess: 'readWrite' })]; m.graphNodes = [{ id: 's', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'step', config: {} } }]; }
  return m;
}
/** A rule under `root` makes two agents in a loop and asks each newborn for all that a node can tell of
 *  it, before and after it changed it. Four of the six agents at the start die first: with room for 6 the
 *  newborns lie in used places, with more room in new ones. `nobody` asks for an id that was given to no one.
 *  An `editor` brush runs the same rule on the agents it paints. A root that runs once for all has no node
 *  that reads an agent: there the place, the size and whether to go on are computed from the `handle`. */
export const ANSWERS = ['shared', 'again', 'default', 'moved', 'grown', 'speed', 'offset', 'formula', 'largest', 'chosen', 'list', 'found', 'beside', 'between', 'nobody'];
export function asksNewborn({ root = 'behaviourStep', sync = false, d3 = false, max = 6, editor = false }) {
  const self = root === 'behaviourStep' || editor, brush = root === 'agentInputMapping';
  const m = modelOf(g => {
    const of = (type, output, inputs = {}, config = {}) => [g.node(type, config, inputs), output];
    const math = (x, operation, y) => of('arithmeticOperator', 'result', { x, y }, { operation }), is = (x, operation, y) => of('statement', 'result', { x, y }, { operation });
    const then = (at, type, inputs, config) => { const n = g.node(type, config, inputs); g.wire('flow', at, n, 'do'); return [n, 'next']; };
    const make = (at, inputs) => { const made = then(at, 'createAgent', { y: 21, z: 5, radius: 0.5, ...inputs }); return [made, [made[0], 'handle']]; };
    const start = [g.node('agentInit'), 'do'], step = g.node('sequence');
    g.wire('flow', [g.node('behaviourStep'), 'do'], step, 'do');
    if (root !== 'agentInit') {
      let at = start, h;
      for (let who = 1; who <= 6; who++) { [at, h] = make(at, { x: who * 3 }); at = then(then(at, 'setAttribute', { value: who, agentId: h }, { attributeId: 'who' }), 'addAgentToWorld', { handle: h }); }
      const who = of('getAgentAttribute', 'value', {}, { attributeId: 'who' });
      then(when(g, when(g, [step, 'first'], is([g.node('getGeneration'), 'value'], '==', 0)), of('logicOperator', 'result', { a: is(who, '>', 1), b: is(who, '<', 6) }, { operation: 'AND' })), 'killAgent', {});
    }
    const from = self && !editor ? when(g, when(g, [step, 'then'], is([g.node('getGeneration'), 'value'], '==', 2)), is(of('getAgentAttribute', 'value', {}, { attributeId: 'who' }), '==', 1))
      : root === 'agentInit' ? start : [g.node(root, brush ? { mappingId: 'b' } : { period: 100, phase: 2 }), 'do'];
    const loop = g.node('loop', {}, { count: 2 });
    g.wire('flow', from, loop, 'do');
    let [at, h] = make([loop, 'body'], { x: math(20, '+', math([loop, 'index'], '*', 10)) });
    at = when(g, at, is(h, '>=', 0));
    const zero = () => math(h, '-', h), formula = () => math(of('expression', 'result', { a: h }, { expression: 'a*2+1', visibleCount: 1 }), '-', math(h, '*', 2));
    if (self) {
      const x = () => of('getAgentPosition', 'x', { agentId: h }), size = () => of('getAgentRadius', 'value', { agentId: h }), far = () => math(size(), '*', 100);
      const answer = (id, value) => { at = then(at, 'setAttribute', { value, agentId: h }, { attributeId: id }); };
      // One node, used in a branch and again after the newborn was moved: it is read once.
      const shared = x(), branch = g.node('conditional', {}, { condition: is(size(), '>', 0) });
      g.wire('flow', at, branch, 'check');
      at = [branch, 'then']; answer('shared', shared); at = [branch, 'next'];
      answer('default', of('getAgentAttribute', 'value', { agentId: h }, { attributeId: 'n' }));
      at = then(at, 'setAgentPosition', { agentId: h, x: math(x(), '+', 1), y: 21, z: 5 });
      answer('again', shared); answer('moved', x());
      at = then(at, 'setAgentRadius', { agentId: h, radius: math(size(), '*', 2) });
      answer('grown', size());
      at = then(at, 'setVelocity', { agentId: h, vx: 3, vy: 0 });
      answer('speed', of('getVelocity', 'vx', { agentId: h }));
      answer('offset', math(of('getAgentOffset', 'dx', { agentId: h }), '+', of('getSelfPosition', 'x')));
      answer('formula', formula());
      answer('largest', math(of('aggregate', 'result', { values: h }, { operation: 'max' }), '-', h));
      answer('chosen', of('valueSwitch', 'result', { condition: is(h, '>=', 0), ifValue: math(zero(), '+', 4), elseValue: 1 }));
      const near = () => of('getNearbyAgents', 'agents', { radius: far() });
      answer('list', of('arrayLength', 'length', { array: of('valueSwitch', 'result', { condition: is(h, '>=', 0), ifValue: near(), elseValue: of('getBondedAgents', 'agents') }) }));
      answer('found', of('arrayLength', 'length', { array: of('senseHemifield', 'leftAgents', { radius: far(), headingX: 1, headingY: 0 }, { halfAngle: '90', headingSource: 'wired' }) }));
      at = then(at, 'setAttribute', { value: 9, agentId: h }, { attributeId: 'who' });
      const [next, second] = make(at, { x: math(x(), '+', 2) });
      at = next; answer('beside', of('getAgentPosition', 'x', { agentId: second }));
      answer('between', of('getAgentPosition', 'x', { agentId: second, refId: h }, { mode: 'relative' }));
      answer('nobody', of('getAgentAttribute', 'value', { agentId: math(h, '+', 20) }, { attributeId: 'n' }));
      at = then(at, 'addAgentToWorld', { handle: second });
    } else {
      at = then(at, 'setAgentPosition', { agentId: h, x: math(formula(), '+', math(math([loop, 'index'], '*', 10), '+', 24)), y: 21, z: 5 });
      at = then(at, 'setAgentRadius', { agentId: h, radius: of('valueSwitch', 'result', { condition: is(h, '>=', 0), ifValue: 0.75, elseValue: 0.1 }) });
      const [next, second] = make(at, { x: math(zero(), '+', 50) });
      at = then(next, 'addAgentToWorld', { handle: second });
    }
    then(at, 'addAgentToWorld', { handle: h });
  }, {
    agentAttributes: [attribute('n', 'integer', '7'), attribute('who', 'integer'), ...ANSWERS.map(id => attribute(id, 'float', '-5'))],
    centerBased: { enabled: true, maxAgents: max, seedCount: 0, seedPattern: 'none', defaultRadius: 0.5, agentUpdateMode: sync ? 'sync' : 'async', choices: {} },
  });
  if (brush) m.agentMappings = [{ id: 'b', name: 'b', isAttributeToColor: false, brushKind: editor ? 'editor' : 'spawner', parameters: [{ key: 'p', name: 'p', type: 'float' }] }];
  if (d3) Object.assign(m.properties, { dimension: '3d', gridDepth: 12 });
  return m;
}
/** The agents without their ids: one line of numbers for each, bonds as the `who` at the other end. */
export function people(s) {
  const all = [];
  s.alive.forEach((alive, i) => {
    if (!alive) return;
    const ends = Array.from({ length: s.bondCount[i] }, (_, k) => s.who?.[s.bondPartner[i * s.maxBonds + k]] ?? 0).sort();
    all.push([s.who?.[i] ?? 0, s.n[i], s.x[i], s.y[i], s.vx[i], s.vy[i], s.radius[i], s.seen?.[i] ?? 0, s.felt?.[i] ?? 0, ends.length, ...ends]);
  });
  return all.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}
export const alike = (a, b, near) => a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((x, k) => Math.abs(x - b[i][k]) <= near));
