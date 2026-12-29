// Small models whose rules look for agents, for verify-search-radii.mjs and verify-app-search-row.mjs.

/** Nodes and wires. A search `near(radius)` takes a number or a source [node, output]. */
export function graph(name = 'n') {
  const nodes = [], edges = [];
  const wire = (kind, [from, out], to, into) => { edges.push({ id: `${name}e${edges.length}`, source: from, sourceHandle: `output_${kind}_${out}`, target: to, targetHandle: `input_${kind}_${into}` }); };
  const node = (nodeType, config = {}, inputs = {}) => {
    const id = `${name}${nodes.length}`, set = { ...config };
    nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config: set } });
    for (const [port, x] of Object.entries(inputs)) if (Array.isArray(x)) wire('value', x, id, port); else set[`_port_${port}`] = String(x);
    return id;
  };
  /** Set `n` to how many are there, after `at`. */
  const use = (at, list) => { const id = node('setAttribute', { attributeId: 'n' }, { value: [node('arrayLength', {}, { array: list }), 'length'] }); wire('flow', at, id, 'do'); return id; };
  const near = radius => [node('getNearbyAgents', {}, radius === undefined ? {} : { radius }), 'agents'];
  return { nodes, edges, node, wire, use, near };
}
export const attribute = (id, type, defaultValue = '0', more = {}) => ({ id, name: id, type, defaultValue, isModelAttribute: false, ...more });
export const ofModel = (id, type, value) => attribute(id, type, value, { isModelAttribute: true });
export function modelOf(draw, more = {}) {
  const g = graph();
  draw(g);
  return {
    schemaVersion: 2, properties: { name: 'm', topology: '2d-grid', boundaryTreatment: 'torus', updateMode: 'synchronous', gridWidth: 60, gridHeight: 45, gridDepth: 1, dimension: '2d' },
    topologyMode: { gridCells: false, agents: true }, centerBased: { enabled: true, maxAgents: 100, maxBonds: 0, agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'off', sensing: true, division: true } },
    attributes: [], agentAttributes: [attribute('n', 'integer')], bondAttributes: [], neighborhoods: [], mappings: [], agentMappings: [], indicators: [], variables: [], agentVariables: [], sprites: [],
    graphNodes: [], graphEdges: [], overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [], agentGraphNodes: g.nodes, agentGraphEdges: g.edges, ...more,
  };
}
export const STEP = 'behaviourStep', TWELVE = [ofModel('far', 'float', '12.5')];
/** One search under the step, its radius from `from(g)`. */
export const one = (from, more) => modelOf(g => g.use([g.node(STEP), 'do'], g.near(from(g))), more);
/** A macro whose radius comes from outside, and optionally a macro inside it that searches. */
export function macro(id, body) {
  const g = graph(id), start = g.node('macroInput', { macroDefId: id }), end = g.node('macroOutput', { macroDefId: id });
  g.wire('flow', [body(g, start), 'next'], end, 'next');
  const port = (portId, kind, dataType, inner, label = portId) => ({ portId, label, kind, category: kind, dataType, internalNodeId: inner, internalPortId: portId });
  return { id, name: id, nodes: g.nodes, edges: g.edges, exposedInputs: [port('do', 'flow', 'any', start), port('radius', 'value', 'float', start)].map(p => ({ ...p, category: p.kind })), exposedOutputs: [port('next', 'flow', 'any', end)] };
}
/** A number for a macro, which has no fields to type in. */
export const typed = (g, n) => [g.node('getConstant', { constType: 'float', constValue: String(n) }), 'value'];
/** Run a macro after `at`. */
export const use = (g, at, id, radius) => { const m = g.node('macro', { macroDefId: id }, { radius }); g.wire('flow', at, m, 'do'); return m; };
export const LOOKS = macro('looks', (g, start) => g.use([start, 'do'], g.near([start, 'radius'])));
/** Two states and an arrow; `defs`: graphs of the diagram by role. */
export function machine({ inputs, broken, defs = {} }) {
  const arrow = { id: 'arrow', from: 'a', check: inputs ? { kind: 'formula', expression: 'x > 1', inputs } : { kind: 'graph' }, exits: [{ id: 'exit', to: 'b' }] };
  const diagram = { states: ['a', 'b'].map((id, k) => ({ id, x: k, y: 0 })), groups: [], arrows: broken ? [arrow, { ...arrow, id: 'lost', exits: [{ id: 'lostExit', to: 'b' }], check: { kind: 'formula', expression: 'y >', inputs: [] } }] : [arrow] };
  const at = { check: 'arrow', action: 'exit', enter: 'b', while: 'a', leave: 'a', divided: 'a' };
  const macroDefs = Object.entries(defs).map(([role, radius]) => {
    const g = graph(role), start = g.node('macroInput', {}), end = role === 'check' && g.node('macroOutput', {});
    const last = g.use([start, 'do'], g.near(radius));
    if (end) g.wire('flow', [last, 'next'], end, 'exit');
    return { id: `d_${role}`, name: '', nodes: g.nodes, edges: g.edges, exposedInputs: [], exposedOutputs: [], owner: { attributeId: 'state', role, elementId: at[role] } };
  });
  return { macroDefs, agentAttributes: [attribute('n', 'integer'), attribute('state', 'tag', '0', { tagOptions: ['a', 'b'], diagram })] };
}
export const RUN = root => g => g.wire('flow', [g.node(root), 'do'], g.node('runStateMachine', { attributeId: 'state' }), 'do');
export const NEAR = radius => ({ name: 'x', kind: 'agentCount', among: 'nearby', radius });
