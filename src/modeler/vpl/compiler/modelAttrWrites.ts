import type { Attribute, CAModel, GraphEdge, GraphNode } from '../../../model/types';

/**
 * WRITING A MODEL ATTRIBUTE FROM A RULE. One value is shared by all cells and agents, so
 * only what runs ONCE for the whole model may change it: the Grid Periodic Event, the
 * Population Periodic Event, and a state machine of a Model Attribute, which runs there.
 * Both events are one JS function in the worker on every engine, so no engine needs an
 * emitter for this: `sim.worker.ts` hands the new values to WASM memory and the graphics
 * card after the event. See docs/areas/state-machines.md, "Whole-model machines".
 *
 * Every front-end calls `markModelAttrWrites` after macros and attribute slots are
 * expanded: each node then has one attribute and runs exactly where its wires say.
 */

/** The events that run once for the whole model. */
export const WHOLE_MODEL_ROOTS: ReadonlySet<string> = new Set(['gridPeriodic', 'agentPeriodic']);
/** All the others: they run for each cell or agent, or set up a new board. */
export const OTHER_EVENTS: ReadonlySet<string> = new Set([
  'step', 'initEvent', 'gridInit', 'inputColor', 'outputMapping',
  'behaviourStep', 'periodicStep', 'agentInit', 'divisionEvent', 'agentInputMapping', 'agentOutputMapping',
]);

export const ONLY_IN_PERIODIC_EVENTS =
  'can only be set where a rule runs once for the whole model: under a Grid Periodic Event or a Population Periodic Event, '
  + 'or in a state diagram of a Model Attribute';

/** Why no rule can set `attr`, wherever the node is. */
export function modelAttrWriteBlocker(attr: Attribute): string | null {
  if (attr.type === 'lookupTable') return 'is a Lookup Table, which a rule cannot set';
  if (attr.type === 'color') return 'is a colour, which a rule cannot set';
  return null;
}

const targetsOf = (model: Pick<CAModel, 'attributes'>): Map<string, Attribute> =>
  new Map(model.attributes.filter(a => a.isModelAttribute).map(a => [a.id, a]));
const targetOf = (n: GraphNode, targets: ReadonlyMap<string, Attribute>): Attribute | undefined =>
  (n.data.nodeType === 'setAttribute' ? targets.get(String(n.data.config.attributeId ?? '')) : undefined);

/** Each Set Attribute on a model attribute that cannot run where its wires put it, and why
 *  (for after the attribute's name). Also asked by the editor, for the badge. */
export function misplacedModelAttrWrites(
  nodes: GraphNode[], edges: readonly GraphEdge[], model: Pick<CAModel, 'attributes'>,
): Array<{ id: string; attr: Attribute; why: string }> {
  const targets = targetsOf(model);
  if (targets.size === 0 || !nodes.some(n => targetOf(n, targets))) return [];
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (!e.sourceHandle?.startsWith('output_flow_')) continue;
    const to = next.get(e.source);
    if (to) to.push(e.target); else next.set(e.source, [e.target]);
  }
  const elsewhere = new Set(nodes.filter(n => OTHER_EVENTS.has(n.data.nodeType)).map(n => n.id));
  for (const id of elsewhere) for (const to of next.get(id) ?? []) elsewhere.add(to);
  return nodes.flatMap(n => {
    const attr = targetOf(n, targets);
    const why = !attr ? null : elsewhere.has(n.id) ? ONLY_IN_PERIODIC_EVENTS
      : edges.some(e => e.target === n.id && e.targetHandle === 'input_value_agentId')
        ? 'is one value for the whole model, so nothing can be wired to Agent' : null;
    return attr && why ? [{ id: n.id, attr, why }] : [];
  });
}

/** Give each Set Attribute on a model attribute what its emitter needs (`_whole`), or say
 *  why it cannot run. The same array when there is none. */
export function markModelAttrWrites(
  nodes: GraphNode[], edges: readonly GraphEdge[], model: CAModel,
): { nodes: GraphNode[]; error?: string } {
  const targets = targetsOf(model);
  const written = nodes.flatMap(n => targetOf(n, targets) ?? []);
  if (written.length === 0) return { nodes };
  const wrong = (attr: Attribute, why: string): { nodes: GraphNode[]; error: string } =>
    ({ nodes, error: `Set Attribute: the Model Attribute "${attr.name}" ${why}.` });
  for (const attr of written) {
    const blocker = modelAttrWriteBlocker(attr);
    if (blocker) return wrong(attr, blocker);
  }
  const misplaced = misplacedModelAttrWrites(nodes, edges, model)[0];
  if (misplaced) return wrong(misplaced.attr, misplaced.why);
  return {
    nodes: nodes.map(n => {
      const attr = targetOf(n, targets);
      return attr ? { ...n, data: { ...n.data, config: { ...n.data.config, ...wholeConfig(attr) } } } : n;
    }),
  };
}

function wholeConfig(attr: Attribute): GraphNode['data']['config'] {
  const number = attr.type === 'integer' || attr.type === 'float';
  const lowest = attr.min ?? 0, highest = attr.max ?? (attr.type === 'integer' ? 100 : 1);
  return { _whole: attr.type, ...(number && attr.hasBounds ? { _min: lowest, _max: highest } : {}) };
}

/** The statement Set Attribute emits for a model attribute: the value as the engines hold
 *  it, kept within the attribute's bounds as its slider is. */
export function modelAttrWriteJS(config: GraphNode['data']['config'], value: string): string {
  const typed = config._whole === 'bool' ? `((${value}) ? 1 : 0)` : config._whole === 'float' ? `(${value})` : `((${value}) | 0)`;
  const kept = config._min === undefined ? typed : `Math.min(${Number(config._max)}, Math.max(${Number(config._min)}, ${typed}))`;
  return `modelAttrs[${JSON.stringify(config.attributeId)}] = ${kept};\n`;
}
