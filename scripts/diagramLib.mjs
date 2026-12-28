// WRITING STATE DIAGRAMS FROM A SCRIPT: the parts that the scripts share which build a
// model with state machines (gen-organism.mjs, gen-kelp-war-machine.mjs).
//
// A diagram is plain data on a tag attribute, and every action and every drawn check is a
// macro that names its place in the diagram (src/model/types.ts, "State diagrams").
// `diagramOf` writes both from one description in which states go by their names. Ids are
// made from names and counters, never from chance: a script writes the same file twice.
//
// `tidy` places the nodes of all graphs with the app's own Organize.
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const idOf = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '_');

/** A graph under construction. A port is written [node id, port id]. */
export function graph(prefix) {
  let count = 0;
  const nodes = [], edges = [];
  const wire = (cat, from, to) => edges.push({ id: `${prefix}_e${count++}`, source: from[0], target: to[0], sourceHandle: `output_${cat}_${from[1]}`, targetHandle: `input_${cat}_${to[1]}` });
  const g = {
    nodes, edges,
    node(nodeType, config = {}, label) {
      const id = `${prefix}_n${count++}`;
      nodes.push({ id, type: 'caNode', position: { x: count * 40, y: count * 30 }, data: { nodeType, config, ...(label ? { label } : {}) } });
      return id;
    },
    /** A comment to the right of a node, once `tidy` has placed that node. */
    comment(text, besideNode) {
      const width = 300, height = 24 + 19 * Math.ceil(text.length / 40);
      nodes.push({ id: `${prefix}_c${count++}`, type: 'commentNode', position: besideNode, data: { text, width, height } });
    },
    value: (from, node, port) => wire('value', from, [node, port]),
    flow: (from, node, port) => wire('flow', from, [node, port]),
    /** A node that gives a value, with its wired inputs: `{ x: [node, port] }`. */
    get(nodeType, out, config = {}, inputs = {}, label) {
      const id = g.node(nodeType, config, label);
      for (const [port, from] of Object.entries(inputs)) g.value(from, id, port);
      return [id, out];
    },
    /** A node that does something, put after `from`. Returns the port to go on from. */
    then(from, nodeType, config = {}, inputs = {}, { into = 'do', out = 'next', label } = {}) {
      const id = g.node(nodeType, config, label);
      g.flow(from, id, into);
      for (const [port, value] of Object.entries(inputs)) g.value(value, id, port);
      return [id, out];
    },
  };
  return g;
}

const flowPort = (portId, label, node) => ({ portId, label, dataType: 'any', category: 'flow', internalNodeId: node, internalPortId: portId });

/**
 * description: {
 *   states: { Name: { at: [x, y], in?: group, enter?, while?, leave?, divided? } },   in the order of the tag's options
 *   groups?: { Name: { box: [x, y, w, h], in?: group, start?: state, enter?, while?, leave?, divided? } },
 *   arrows: [{ from, to, when, do? } | { from, exits: [{ to, do? }], when }],
 *   comments?: [{ text, box: [x, y, w, h], color? }],
 *   colorsOf?: the id of the view whose colours the states get,
 * }
 * An action is (g, from) => {}: it adds nodes to graph `g` after port `from`. `divided` gets
 * the port of the daughter's number as its third argument.
 * `when`: 'always' | { formula, inputs: { name: input } } | (g, from, exit) => {}, a drawn
 * check that wires a flow into `exit('state it goes to')`.
 */
export function diagramOf(attributeId, tagName, { states, groups = {}, arrows, comments = [], colorsOf }) {
  const macroDefs = [];
  const elementId = name => (states[name] ? `${attributeId}_s_${idOf(name)}` : groups[name] ? `${attributeId}_g_${idOf(name)}` : (() => { throw new Error(`"${tagName}" has no state or group "${name}"`); })());
  const own = (role, element, name, fill, exits = []) => {
    const id = `${element}_${role}`;
    const g = graph(id);
    const start = g.node('macroInput', { macroDefId: id }), end = exits.length > 0 ? g.node('macroOutput', { macroDefId: id }) : null;
    const daughter = role === 'divided' ? [{ portId: 'daughterIndex', label: 'Daughter', dataType: 'integer', category: 'value', internalNodeId: start, internalPortId: 'daughterIndex' }] : [];
    if (end) fill(g, [start, 'do'], (from, to) => g.flow(from, end, exits.find(x => x.name === to).id));
    else fill(g, [start, 'do'], [start, 'daughterIndex']);
    macroDefs.push({
      id, name, nodes: g.nodes, edges: g.edges, exposedInputs: [flowPort('do', 'DO', start), ...daughter],
      exposedOutputs: exits.map(x => flowPort(x.id, x.name, end)), owner: { attributeId, elementId: element, role },
    });
  };
  const ROLES = { enter: 'enter', while: 'while here', leave: 'leave', divided: 'when divided' };
  for (const [name, x] of [...Object.entries(groups), ...Object.entries(states)]) {
    for (const role in ROLES) if (x[role]) own(role, elementId(name), `${tagName}: ${name}, ${ROLES[role]}`, x[role]);
  }
  const diagram = {
    states: Object.entries(states).map(([name, s]) => ({ id: elementId(name), x: s.at[0], y: s.at[1], ...(s.in ? { groupId: elementId(s.in) } : {}), ...(s.color ? { color: s.color } : {}) })),
    groups: Object.entries(groups).map(([name, x]) => ({
      id: elementId(name), name, x: x.box[0], y: x.box[1], w: x.box[2], h: x.box[3],
      ...(x.in ? { parentId: elementId(x.in) } : {}), ...(x.start ? { initialStateId: elementId(x.start) } : {}),
    })),
    arrows: arrows.map((a, i) => {
      const id = `${attributeId}_a${i}`;
      const exits = (a.exits ?? [{ to: a.to, do: a.do }]).map((x, k) => {
        const exit = { id: `${id}_x${k}`, to: elementId(x.to) };
        if (x.do) own('action', exit.id, `${tagName}: ${a.from} → ${x.to}`, x.do);
        return { ...exit, name: x.to };
      });
      let check = a.when;
      if (typeof check === 'function') {
        own('check', id, `${tagName}: ${a.from} → ${exits.map(x => x.name).join(' / ')}, check`, check, exits);
        check = { kind: 'graph' };
      } else if (check === 'always') check = { kind: 'always' };
      else check = { kind: 'formula', expression: check.formula, inputs: Object.entries(check.inputs).map(([name, x]) => ({ name, ...x })) };
      return { id, from: elementId(a.from), check, exits: exits.map(({ id: x, to }) => ({ id: x, to })) };
    }),
    ...(comments.length > 0 ? { comments: comments.map(({ text, box: [x, y, w, h], color }, i) => ({ id: `${attributeId}_c${i}`, text, x, y, w, h, ...(color ? { color } : {}) })) } : {}),
    ...(colorsOf ? { colorsOf } : {}),
  };
  return { tagOptions: Object.keys(states), diagram, macroDefs, elementId };
}

/** Place the nodes of every graph of `model` (macros too) with the app's own Organize. */
export async function tidy(model) {
  const dir = mkdtempSync(join(tmpdir(), 'gca-tidy-'));
  try {
    const outfile = join(dir, 'layout.mjs');
    await build({
      stdin: { contents: `
        export { computeAutoLayout, STYLE_PADDING } from './src/modeler/vpl/autoLayout.ts';
        export { portYOffsets } from './src/modeler/vpl/nodeGeometry.ts';
        export { setActiveGraphKind } from './src/modeler/vpl/graphState.ts';`, resolveDir: ROOT, loader: 'ts' },
      bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    });
    const { computeAutoLayout, STYLE_PADDING, portYOffsets, setActiveGraphKind } = await import(pathToFileURL(outfile).href);
    const agents = model.topologyMode?.agents === true;
    const place = (nodes, edges, kind) => {
      const live = nodes.filter(n => n.type !== 'commentNode');
      setActiveGraphKind(kind);
      const boxes = live.map(n => {
        const wired = new Set(edges.flatMap(e => [...(e.source === n.id ? [e.sourceHandle] : []), ...(e.target === n.id ? [e.targetHandle] : [])]));
        const portY = portYOffsets(n.data.nodeType, n.data.config, model, { label: !!n.data.label, connectedHandles: wired });
        // A saved file does not know how tall a node is drawn: the header, its lowest port, and room for its settings.
        return { id: n.id, kind: 'node', x: n.position.x, y: n.position.y, w: 210, h: Math.max(90, 70 + Math.max(0, ...Object.values(portY))), portY };
      });
      const { positions } = computeAutoLayout(boxes, edges, { style: 'compact', ...STYLE_PADDING.compact, grid: 20, anchor: { x: 0, y: 0 }, groupPad: 24, commentPad: 16 });
      for (const n of live) n.position = positions[n.id];
      for (const c of nodes) if (typeof c.position === 'string') c.position = { x: positions[c.position].x + 280, y: positions[c.position].y };
    };
    place(model.graphNodes, model.graphEdges, 'cells');
    place(model.agentGraphNodes ?? [], model.agentGraphEdges ?? [], 'agents');
    for (const d of model.macroDefs) place(d.nodes, d.edges, agents ? 'agents' : 'cells');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
