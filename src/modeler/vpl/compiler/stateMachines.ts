import type {
  Attribute, CAModel, DiagramArrow, DiagramInput, DiagramTest, GraphEdge, GraphNode, MacroDef, MacroOwner, Variable,
} from '../../../model/types';
import { arrivalOption, arrowName, elementName, groupPath, optionsIn, ownedDef } from '../../../model/stateMachine';
import { expandMacros } from './macroExpand';
import { collapseReroutes } from './rerouteCollapse';
import { flowPathsMeet, unshareFlow } from './unshareFlow';
import { buildLogicVarMap, MAX_VISIBLE, parseLogicExpression, VISIBLE_PORT_IDS } from './expression/logicParser';

/**
 * STATE MACHINES → ORDINARY NODES. See docs/areas/state-machines.md.
 *
 * `withStateMachines` rewrites a graph BEFORE `expandMacros`: every Run State Machine
 * node becomes a Sequence that runs a generated macro (one per diagram) and then goes
 * on, every Is In State becomes a formula over the tag. No engine knows about state
 * machines, so all of them run the same rule. Nothing generated is ever saved.
 *
 * Anything that looks INSIDE a graph before it is compiled must look at
 * `stateMachineView(model)`, or it misses what a machine contains.
 *
 * What one run of a machine does (`buildMachine`):
 *   1. `from` = the state. `choice` = 0.
 *   2. Test arrows, outer groups first, each in the user's order, until one sets
 *      `choice` (the number of an exit) and `to`.
 *   3. None: run "while here", outer groups first. One: leave, the exit's action,
 *      set the state, enter.
 * A stored number that is no state (deleting a state converts no board) matches nothing in
 * 2 or 3, so the machine does nothing for that entity. Every state is therefore matched by
 * its number: never give a Switch here a default, or a group a test shorter than its list.
 * Each owned graph is placed exactly ONCE, so a check of a group is not copied into
 * every state: WebGPU has few neighbour lists, and code size stays linear.
 */

export type MachineGraphKind = 'cells' | 'agents';

export interface StateMachineResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** The model the result must be compiled with: it holds the generated macros and variables. */
  model: CAModel;
  error?: string;
}

const RUN = 'runStateMachine';
const IS_IN = 'isInState';

const KEYS = {
  cells: { nodes: 'graphNodes', edges: 'graphEdges', variables: 'variables' },
  agents: { nodes: 'agentGraphNodes', edges: 'agentGraphEdges', variables: 'agentVariables' },
} as const;

/** The events that run a rule for ONE entity, every step. */
const RUN_ROOTS: Record<MachineGraphKind, readonly string[]> = {
  cells: ['step'], agents: ['behaviourStep', 'periodicStep'],
};
/** The others, by the name the user sees. */
const OTHER_ROOTS: Readonly<Record<string, string>> = {
  initEvent: 'Init Event', gridInit: 'Grid Init Event', gridPeriodic: 'Grid Periodic Event',
  inputColor: 'an Input Mapping', outputMapping: 'an Output Mapping',
  agentInit: 'Agent Init Event', agentPeriodic: 'Population Periodic Event', divisionEvent: 'Division Event',
  agentInputMapping: 'an Input Mapping', agentOutputMapping: 'an Output Mapping',
};

/**
 * All a check may contain: nodes that only READ, flow control, and local variables.
 * An ALLOWLIST on purpose: a new node is refused until somebody decides it is safe.
 * `scripts/verify-state-machines.mjs` fails when a node that only reads is missing.
 */
export const ALLOWED_IN_CHECK: ReadonlySet<string> = new Set<string>([
  // structure and flow
  'macro', 'macroInput', 'macroOutput',
  'sequence', 'conditional', 'switch', 'loop', 'forEachInArray', 'forEachBond',
  // local variables: the only thing a check may change
  'setVariable', 'setArrayElement', 'getVariable',
  // the entity itself
  IS_IN, 'getCellAttribute', 'getCellPosition', 'getOrientation', 'getFacingOrientation', 'getFacingLabels', 'getAllFacingLabels',
  'getSelfPosition', 'getSelfHandle', 'getRadius', 'getAge', 'getBondDegree', 'getCurvature', 'neighbourDensity',
  // others
  'getNeighborsAttribute', 'getNeighborAttributeByIndex', 'getNeighborAttributeByTag', 'getNeighborIndexesByTags',
  'getNeighborsAttrByIndexes', 'getAllNeighborIndexes', 'getNeighborOrientationByIndex', 'neighborIndexFromOffset',
  'neighborIndexFromTag', 'flipNeighborIndex', 'breakDownNeighborIndex', 'filterNeighbors', 'joinNeighbors',
  'pickRandomNeighbor', 'pickNRandomNeighbors', 'interactionTableMap',
  'getNearbyAgents', 'getAgentsInView', 'senseHemifield', 'getBondedAgents', 'neighbourCensus', 'getAgentPosition',
  'getAgentOffset', 'getAgentAttribute', 'getBondAttribute', 'getAgentRadius', 'getVelocity', 'getAgentsAttribute',
  'filterAgents', 'joinAgents', 'pickRandomAgent', 'pickNRandomAgents',
  // the world and the model
  'sampleField', 'fieldGradient', 'readCellsUnder', 'getGridDimensions', 'getGeneration', 'getModelAttribute',
  'getIndicator', 'lookupInteraction',
  // computing
  'getConstant', 'getRandom', 'arithmeticOperator', 'expression', 'proportionMap', 'interpolation', 'statement',
  'logicOperator', 'logicalExpression', 'valueSwitch', 'arrayElement', 'arrayLength', 'groupCounting', 'groupStatement',
  'groupOperator', 'aggregate', 'makeVector', 'breakVector', 'vectorOp', 'getColorConstant', 'colorScale',
  'categoricalColor', 'makeColor', 'breakColor',
]);
/** Drawn in the editor, never compiled. */
const EDITOR_ONLY: ReadonlySet<string> = new Set(['commentNode', 'groupNode', 'rerouteNode']);

class MachineError extends Error {}
const fail = (text: string): never => { throw new MachineError(`State machine ${text}`); };
/** `setAttribute` → `Set Attribute`. The node registry is out of reach here: node files
 *  import compiler passes that import this one. */
const spelled = (type: string): string => type.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

const isMachineNode = (n: GraphNode): boolean => n.data?.nodeType === RUN || n.data?.nodeType === IS_IN;
const anyMachineNode = (nodes: readonly GraphNode[] | undefined): boolean => !!nodes?.some(isMachineNode);
const macroIdOf = (n: GraphNode): string => (n.data?.nodeType === 'macro' ? String(n.data.config?.macroDefId ?? '') : '');

/** Visit `nodes` and the nodes of every macro they use, each macro once. */
function walkNodes(model: CAModel, nodes: readonly GraphNode[], visit: (n: GraphNode) => void, seen = new Set<string>()): void {
  for (const n of nodes) {
    visit(n);
    const id = macroIdOf(n);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    walkNodes(model, model.macroDefs?.find(d => d.id === id)?.nodes ?? [], visit, seen);
  }
}

// ---------------------------------------------------------------------------
// Building nodes
// ---------------------------------------------------------------------------

type Config = GraphNode['data']['config'];
interface Port { node: string; port: string }
/** A piece of flow: the port that starts it. It needs no end: a Sequence goes on after it. */
type Flow = Port | null;

class Builder {
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];
  constructor(private readonly prefix: string) {}

  node(nodeType: string, config: Config = {}, id = `${this.prefix}${this.nodes.length}`): string {
    this.nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
    return id;
  }
  private readonly made = new Map<string, string>();
  /** The same node for the same settings. Only for what cannot change during the step. */
  shared(nodeType: string, config: Config = {}): string {
    const key = JSON.stringify([nodeType, config]);
    const id = this.made.get(key) ?? this.node(nodeType, config);
    this.made.set(key, id);
    return id;
  }
  private wire(cat: 'value' | 'flow', from: Port, to: Port): void {
    this.edges.push({
      id: `${this.prefix}e${this.edges.length}`, source: from.node, target: to.node,
      sourceHandle: `output_${cat}_${from.port}`, targetHandle: `input_${cat}_${to.port}`,
    });
  }
  value(from: Port, node: string, port: string): void { this.wire('value', from, { node, port }); }
  flow(node: string, port: string, to: Flow): void { if (to) this.wire('flow', { node, port }, to); }

  /** One after the other. */
  all(parts: Flow[]): Flow {
    const real = parts.filter((p): p is Port => p !== null);
    if (real.length < 2) return real[0] ?? null;
    const id = this.node('sequence', { extraCount: real.length - 2 });
    real.forEach((p, i) => this.flow(id, i === 0 ? 'first' : i === 1 ? 'then' : `then_${i}`, p));
    return { node: id, port: 'do' };
  }
  when(condition: () => Port, then: Flow, otherwise: Flow = null): Flow {
    if (!then && !otherwise) return null;
    const id = this.node('conditional');
    this.value(condition(), id, 'condition');
    this.flow(id, 'then', then);
    this.flow(id, 'else', otherwise);
    return { node: id, port: 'check' };
  }
  /** Run the flow whose key equals the variable. */
  pick(variableId: string, cases: Array<[number, Flow]>): Flow {
    const real = cases.filter(([, f]) => f !== null);
    if (real.length === 0) return null;
    const config: Config = { mode: 'value', firstMatchOnly: true, valueType: 'integer', caseCount: real.length };
    real.forEach(([key], i) => {
      config[`case_${i}_op`] = '==';
      config[`case_${i}_value`] = String(key);
      config[`_port_case_${i}_val`] = String(key);
    });
    const id = this.node('switch', config);
    this.value(this.read(variableId), id, 'value');
    real.forEach(([, f], i) => this.flow(id, `case_${i}`, f));
    return { node: id, port: 'check' };
  }
  /** A fresh reader each time: a shared one is evaluated once, before its first use. */
  read(variableId: string): Port { return { node: this.node('getVariable', { variableId }), port: 'value' }; }
  store(variableId: string, value: Port | number): Flow {
    const id = this.node('setVariable', { variableId, _port_value: typeof value === 'number' ? String(value) : '0' });
    if (typeof value !== 'number') this.value(value, id, 'value');
    return { node: id, port: 'do' };
  }
  /** A Logical Expression over `inputs`, called a, b, c, … in the text. */
  formula(expression: string, inputs: Port[], id?: string): Port {
    const node = this.node('logicalExpression', { expression, visibleCount: Math.max(1, inputs.length) }, id);
    inputs.forEach((p, i) => this.value(p, node, VISIBLE_PORT_IDS[i]!));
    return { node, port: 'result' };
  }
  macro(def: MacroDef): string { return this.node('macro', { macroDefId: def.id }); }
}

const indicatorAt = (model: CAModel, id: string): number | undefined => {
  const at = model.indicators.findIndex(i => i.id === id);
  return at >= 0 ? at : undefined;
};

/** `a` is one of `options`. */
const oneOf = (name: string, options: readonly number[]): string =>
  (options.length > 0 ? `(${options.map(o => `${name} == ${o}`).join(' OR ')})` : 'false');

// ---------------------------------------------------------------------------
// One pass over one graph
// ---------------------------------------------------------------------------

/** Rewrites the graph of one kind, and the macros it uses, in a derived model. */
class Lowering {
  private readonly defs: Map<string, MacroDef>;
  private readonly lowered = new Set<string>();
  private readonly machines = new Map<string, MacroDef>();
  private readonly variables: Variable[] = [];
  private readonly attributes: Attribute[];
  private readonly otherAttributes: Attribute[];

  constructor(private readonly model: CAModel, private readonly kind: MachineGraphKind) {
    this.defs = new Map((model.macroDefs ?? []).map(d => [d.id, d]));
    const agents = model.agentAttributes ?? [];
    this.attributes = kind === 'agents' ? agents : model.attributes.filter(a => !a.isModelAttribute);
    this.otherAttributes = kind === 'agents' ? model.attributes : [...model.attributes, ...agents];
  }

  run(): CAModel {
    const k = KEYS[this.kind];
    const nodes = this.model[k.nodes] ?? [], edges = this.model[k.edges] ?? [];
    this.rejectSelfRuns(nodes);
    this.rejectOtherRoots(nodes, edges);
    const graph = this.graph(nodes, edges);
    if (graph.nodes === nodes && this.machines.size === 0
        && (this.model.macroDefs ?? []).every(d => this.defs.get(d.id) === d)) return this.model;
    const model: CAModel = {
      ...this.model,
      [k.nodes]: graph.nodes,
      [k.edges]: graph.edges,
      [k.variables]: [...(this.model[k.variables] ?? []), ...this.variables],
      macroDefs: [...this.defs.values()],
    };
    return this.separatePaths(model);
  }

  /** Where flow wires meet, one path must not read what another one stored. */
  private separatePaths(model: CAModel): CAModel {
    const k = KEYS[this.kind];
    const nodes = model[k.nodes] ?? [], edges = model[k.edges] ?? [];
    if (![edges, ...(model.macroDefs ?? []).map(d => d.edges)].some(flowPathsMeet)) return model;
    const expanded = expandMacros(nodes, edges, model);
    if (expanded.error) return model; // the compiler reports it
    const flat = collapseReroutes(expanded.nodes, expanded.edges);
    const async = this.kind === 'cells'
      ? model.properties?.updateMode === 'asynchronous' : model.centerBased?.agentUpdateMode !== 'sync';
    const apart = unshareFlow(flat.nodes, flat.edges, async);
    return { ...model, [k.nodes]: apart.nodes, [k.edges]: apart.edges };
  }

  /** The tag a machine node names. Undefined = it names none yet: the node does nothing. */
  private tagOf(n: GraphNode): Attribute | undefined {
    const id = String(n.data.config?.attributeId ?? '');
    if (!id) return undefined;
    const attr = this.attributes.find(a => a.id === id);
    if (attr) return attr.type === 'tag' && attr.diagram ? attr : undefined;
    const other = this.otherAttributes.find(a => a.id === id);
    if (!other) return fail(`node: the attribute "${id}" is not in this model.`);
    if (other.isModelAttribute) return fail(`"${other.name}": a Model Attribute cannot be used by Run State Machine or Is In State yet.`);
    return fail(`"${other.name}" belongs to the ${this.kind === 'agents' ? 'cells' : 'agents'}, so the ${this.kind} rules cannot use it.`);
  }

  // --- what is not allowed ---------------------------------------------------

  /** The diagrams that run directly inside `nodes`, macros included. */
  private runsIn(nodes: readonly GraphNode[]): Attribute[] {
    const found = new Set<Attribute>();
    walkNodes(this.model, nodes, n => {
      const attr = n.data?.nodeType === RUN ? this.tagOf(n) : undefined;
      if (attr) found.add(attr);
    });
    return [...found];
  }

  private rejectSelfRuns(nodes: readonly GraphNode[]): void {
    const done = new Set<Attribute>();
    const visit = (attr: Attribute, path: Attribute[]): void => {
      if (path.includes(attr)) {
        const loop = [...path.slice(path.indexOf(attr)), attr].map(a => `"${a.name}"`);
        fail(loop.length === 2 ? `${loop[0]} runs itself.` : `${loop[0]} runs itself: ${loop.join(' runs ')}.`);
      }
      if (done.has(attr)) return;
      const owned = (this.model.macroDefs ?? []).filter(d => d.owner?.attributeId === attr.id).flatMap(d => d.nodes);
      for (const inner of this.runsIn(owned)) visit(inner, [...path, attr]);
      done.add(attr);
    };
    for (const attr of this.runsIn(nodes)) visit(attr, []);
  }

  /** A machine needs one current entity whose step it is. */
  private rejectOtherRoots(nodes: GraphNode[], edges: GraphEdge[]): void {
    const roots = nodes.filter(n => OTHER_ROOTS[n.data?.nodeType] !== undefined);
    if (roots.length === 0 || this.runsIn(nodes).length === 0) return;
    const expanded = expandMacros(nodes, edges, this.model);
    if (expanded.error) return; // the compiler reports it
    const flat = collapseReroutes(expanded.nodes, expanded.edges);
    const byId = new Map(flat.nodes.map(n => [n.id, n]));
    const next = new Map<string, string[]>();
    for (const e of flat.edges) {
      if (!e.sourceHandle?.startsWith('output_flow_')) continue;
      next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
    }
    for (const root of roots) {
      const seen = new Set([root.id]);
      for (const id of seen) {
        const n = byId.get(id);
        const attr = n?.data.nodeType === RUN ? this.tagOf(n) : undefined;
        if (attr) {
          const allowed = RUN_ROOTS[this.kind].map(t => (t === 'step' ? 'Generation Step' : t === 'periodicStep' ? 'Agent Periodic Step' : spelled(t))).join(' or ');
          fail(`"${attr.name}" runs under ${OTHER_ROOTS[root.data.nodeType]}. Run it under ${allowed}.`);
        }
        for (const t of next.get(id) ?? []) seen.add(t);
      }
    }
  }

  private rejectWritesInCheck(attr: Attribute, arrow: DiagramArrow, def: MacroDef): void {
    walkNodes(this.model, def.nodes, n => {
      if (EDITOR_ONLY.has(n.type) || ALLOWED_IN_CHECK.has(n.data.nodeType)) return;
      fail(`"${attr.name}", arrow ${arrowName(attr, arrow)}: its check contains ${spelled(n.data.nodeType)}. `
        + 'A check can only read, decide, and set local variables.');
    });
  }

  // --- rewriting graphs ------------------------------------------------------

  /** Rewrite the machine nodes of one graph. Same arrays when there is none. */
  private graph(nodes: GraphNode[], edges: GraphEdge[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
    for (const n of nodes) this.macro(macroIdOf(n));
    if (!anyMachineNode(nodes)) return { nodes, edges };
    const kept = nodes.filter(n => !isMachineNode(n));
    let wires = edges;
    for (const n of nodes) {
      if (!isMachineNode(n)) continue;
      const b = new Builder(`${n.id}_sm`);
      wires = n.data.nodeType === RUN ? this.runNode(b, n, wires) : wires;
      if (n.data.nodeType === IS_IN) this.isInNode(b, n);
      kept.push(...b.nodes);
      wires = [...wires, ...b.edges];
    }
    return { nodes: kept, edges: wires };
  }

  private macro(id: string): void {
    const def = id && !this.lowered.has(id) ? this.defs.get(id) : undefined;
    if (!def) return;
    this.lowered.add(id);
    const g = this.graph(def.nodes, def.edges);
    if (g.nodes !== def.nodes) this.defs.set(id, { ...def, ...g });
  }

  /** The node keeps its id and becomes a Sequence: run the machine, then go on. */
  private runNode(b: Builder, n: GraphNode, edges: GraphEdge[]): GraphEdge[] {
    const attr = this.tagOf(n);
    const next = (e: GraphEdge): boolean => e.source === n.id && e.sourceHandle === 'output_flow_next';
    const changed = (e: GraphEdge): boolean => e.source === n.id && e.sourceHandle === 'output_value_justChanged';
    const parts: Flow[] = [];
    const changedId = `sm_${this.kind}_changed_${this.variables.length}`;
    if (attr) {
      parts.push({ node: b.macro(this.machine(attr)), port: 'do' });
      if (edges.some(changed)) {
        this.variable(changedId, 'bool');
        parts.push(b.store(changedId, b.formula('a != 0', [b.read(this.names(attr).choice)])));
      }
    }
    const seq = b.node('sequence', { extraCount: Math.max(0, parts.length - 1) }, n.id);
    const port = (i: number): string => (i === 0 ? 'first' : i === 1 ? 'then' : `then_${i}`);
    parts.forEach((p, i) => b.flow(seq, port(i), p));
    return edges.map(e => {
      if (next(e)) return { ...e, sourceHandle: `output_flow_${port(parts.length)}` };
      if (!changed(e)) return e;
      const from = attr ? b.read(changedId) : b.formula('false', []);
      return { ...e, source: from.node, sourceHandle: `output_value_${from.port}` };
    });
  }

  /** The node keeps its id and becomes a formula, whose output has the same name. */
  private isInNode(b: Builder, n: GraphNode): void {
    const attr = this.tagOf(n);
    this.membership(b, attr, String(n.data.config.stateId ?? ''), n.id);
  }

  private variable(id: string, dataType: 'integer' | 'bool'): void {
    this.variables.push({ id, name: id, kind: 'scalar', dataType, initialValue: dataType === 'bool' ? 'false' : '0' });
  }

  private names(attr: Attribute): { from: string; to: string; choice: string } {
    return { from: `sm_${attr.id}_from`, to: `sm_${attr.id}_to`, choice: `sm_${attr.id}_choice` };
  }

  // --- reading ---------------------------------------------------------------

  private own(b: Builder, attributeId: string): Port {
    return { node: b.node('getCellAttribute', { attributeId }), port: 'value' };
  }

  /** The parents that must have the right value for the entity to HAVE `attr` (a
   *  sub-attribute). An entity without the tag is in no state: its machine does not run.
   *  The formula's inputs are named from the `first`-th letter on. */
  private presence(b: Builder, attr: Attribute, first: number): { text: string; inputs: Port[] } {
    const inputs: Port[] = [], parts: string[] = [];
    const seen = new Set<Attribute>();
    for (let a: Attribute | undefined = attr; a?.parentAttributeId && !seen.has(a);) {
      seen.add(a);
      const parent: Attribute | undefined = this.attributes.find(x => x.id === a!.parentAttributeId);
      if (!parent) break;
      const values = (a.parentValues ?? []).map(v => (v === 'true' ? 1 : v === 'false' ? 0 : Number(v)));
      parts.push(oneOf(VISIBLE_PORT_IDS[first + inputs.length]!, values));
      inputs.push(this.own(b, parent.id));
      a = parent;
    }
    return { text: parts.join(' AND '), inputs };
  }

  private membership(b: Builder, attr: Attribute | undefined, elementId: string, id?: string): Port {
    if (!attr || !elementId) return b.formula('false', [], id);
    const options = optionsIn(attr.diagram!, elementId)
      ?? fail(`"${attr.name}": Is In State names a state that is not in the diagram.`);
    const has = this.presence(b, attr, 1);
    return b.formula([oneOf('a', options), has.text].filter(Boolean).join(' AND '), [this.own(b, attr.id), ...has.inputs], id);
  }

  // --- formulas --------------------------------------------------------------

  private formulaCheck(b: Builder, attr: Attribute, arrow: DiagramArrow, check: Extract<DiagramArrow['check'], { kind: 'formula' }>): Port {
    const where = `"${attr.name}", arrow ${arrowName(attr, arrow)}`;
    const { inputs, expression } = check;
    if (inputs.length > MAX_VISIBLE) fail(`${where}: a formula can have ${MAX_VISIBLE} inputs at most.`);
    const config: Config = { expression, visibleCount: Math.max(1, inputs.length) };
    inputs.forEach((x, i) => { config[`_varName_${VISIBLE_PORT_IDS[i]!}`] = x.name; });
    const names = buildLogicVarMap(config, inputs.length);
    const parsed = names.errors[0] ?? (parseLogicExpression(expression, names.map) as { error?: string }).error;
    if (parsed) fail(`${where}: ${parsed}.`);
    const node = b.node('logicalExpression', config);
    inputs.forEach((x, i) => b.value(this.input(b, x, `${where}, input "${x.name}"`), node, VISIBLE_PORT_IDS[i]!));
    return { node, port: 'result' };
  }

  private input(b: Builder, x: DiagramInput, where: string): Port {
    const number = (v: string | undefined, what: string): string =>
      (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) ? v : fail(`${where}: ${what} is not a number.`));
    const scalar = (list: Attribute[], id: string | undefined): Attribute => {
      const a = list.find(y => y.id === id) ?? fail(`${where}: its attribute is missing.`);
      return a.type === 'vector' || a.type === 'color' || a.type === 'lookupTable'
        ? fail(`${where}: "${a.name}" is not a single value.`) : a;
    };
    const fixed = (t: DiagramTest): string =>
      number(t.value === 'true' ? '1' : t.value === 'false' ? '0' : t.value, 'the value to compare with');
    const tested = (p: Port, t: DiagramTest | undefined): Port => {
      if (!t) return p;
      const id = b.node('statement', { operation: t.op, compareType: 'numerical', _port_y: fixed(t) });
      b.value(p, id, 'x');
      return { node: id, port: 'result' };
    };
    const counted = (values: Port, t: DiagramTest): Port => {
      const operation = { '==': 'equals', '!=': 'notEquals', '>': 'greater', '<': 'lesser' }[t.op as string]
        ?? fail(`${where}: a count can use ==, !=, > or <.`);
      const k = b.node('getConstant', { constType: 'float', constValue: fixed(t) });
      const id = b.node('groupCounting', { operation });
      b.value(values, id, 'values');
      b.value({ node: k, port: 'value' }, id, 'compare');
      return { node: id, port: 'count' };
    };
    const only = (kind: MachineGraphKind): void => {
      if (this.kind !== kind) fail(`${where}: it counts ${kind === 'cells' ? 'neighbouring cells' : 'agents'}, which ${this.kind} cannot do.`);
    };
    switch (x.kind) {
      case 'attribute':
        return tested(this.own(b, scalar(this.attributes, x.attributeId).id), x.test);
      case 'modelAttribute': {
        const a = scalar(this.model.attributes.filter(y => y.isModelAttribute), x.attributeId);
        return tested({ node: b.node('getModelAttribute', { attributeId: a.id, isColorAttr: false }), port: 'value' }, x.test);
      }
      case 'indicator':
        // The WebGPU compile reads the position the JS compile stamped on the user's own
        // node; this one is new each time, so it carries its position from the start.
        return {
          node: b.node('getIndicator', {
            indicatorId: x.indicatorId, _indicatorIdx: indicatorAt(this.model, x.indicatorId) ?? fail(`${where}: its indicator is missing.`),
          }),
          port: 'value',
        };
      case 'random':
        return {
          node: b.node('getRandom', { randomType: 'float', _port_min: number(x.min, 'the minimum'), _port_max: number(x.max, 'the maximum') }),
          port: 'value',
        };
      case 'neighborCount': {
        only('cells');
        if (!this.model.neighborhoods.some(h => h.id === x.neighborhoodId)) fail(`${where}: its neighborhood is missing.`);
        const id = b.node('getNeighborsAttribute', { neighborhoodId: x.neighborhoodId, attributeId: scalar(this.attributes, x.attributeId).id });
        return counted({ node: id, port: 'values' }, x.test);
      }
      case 'agentCount': {
        only('agents');
        // One list for all the checks of a machine that ask for the same agents: an engine
        // has room for a few only, and nothing moves while checks are made.
        const list: Port = {
          node: x.among === 'bonded' ? b.shared('getBondedAgents')
            : b.shared('getNearbyAgents', { _port_radius: number(x.radius, 'the distance') }),
          port: 'agents',
        };
        if (!x.test) {
          const len = b.node('arrayLength');
          b.value(list, len, 'array');
          return { node: len, port: 'length' };
        }
        const id = b.node('getAgentsAttribute', { attributeId: scalar(this.attributes, x.attributeId).id });
        b.value(list, id, 'agents');
        return counted({ node: id, port: 'values' }, x.test);
      }
      case 'state': {
        const a = this.attributes.find(y => y.id === x.attributeId);
        return this.membership(b, a?.diagram ? a : fail(`${where}: its diagram is missing.`), x.stateId);
      }
    }
  }

  // --- the machine -----------------------------------------------------------

  private machine(attr: Attribute): MacroDef {
    const built = this.machines.get(attr.id);
    if (built) return built;
    const { nodes, edges } = this.buildMachine(attr);
    const def: MacroDef = {
      id: `sm_${attr.id}`, name: attr.name, nodes, edges, exposedOutputs: [],
      exposedInputs: [{ portId: 'do', label: 'DO', dataType: 'any', category: 'flow', internalNodeId: '', internalPortId: '' }],
    };
    this.machines.set(attr.id, def);
    this.defs.set(def.id, def);
    return def;
  }

  /** The owned graph for `role`, if it does anything. Macro expansion drops a wire that
   *  goes straight from a macro's input to its output, so an empty one must not be placed. */
  private action(b: Builder, attr: Attribute, role: MacroOwner['role'], elementId: string): Flow {
    const def = ownedDef(this.model, attr.id, role, elementId);
    const inputs = new Set(def?.nodes.filter(n => n.data.nodeType === 'macroInput').map(n => n.id));
    if (!def?.edges.some(e => inputs.has(e.source) && e.sourceHandle.startsWith('output_flow_'))) return null;
    this.macro(def.id);
    return { node: b.macro(def), port: 'do' };
  }

  /** A check whose exit is wired straight to its start: put a node in between, for the
   *  same reason. */
  private checkDef(def: MacroDef): MacroDef {
    this.macro(def.id);
    const now = this.defs.get(def.id)!;
    const typeOf = new Map(now.nodes.map(n => [n.id, n.data.nodeType]));
    const straight = (e: GraphEdge): boolean => e.sourceHandle.startsWith('output_flow_')
      && typeOf.get(e.source) === 'macroInput' && typeOf.get(e.target) === 'macroOutput';
    if (!now.edges.some(straight)) return now;
    const b = new Builder('sm_through');
    const edges = now.edges.flatMap(e => {
      if (!straight(e)) return [e];
      const id = b.node('sequence', { extraCount: 0 });
      return [
        { ...e, target: id, targetHandle: 'input_flow_do' },
        { ...e, id: `${e.id}_through`, source: id, sourceHandle: 'output_flow_first' },
      ];
    });
    const fixed = { ...now, nodes: [...now.nodes, ...b.nodes], edges };
    this.defs.set(def.id, fixed);
    return fixed;
  }

  private buildMachine(attr: Attribute): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const d = attr.diagram!;
    const v = this.names(attr);
    for (const id of [v.from, v.to, v.choice]) this.variable(id, 'integer');
    const b = new Builder('k');
    const count = Math.min(d.states.length, attr.tagOptions?.length ?? 0);
    const states = d.states.slice(0, count).map((s, option) => ({ ...s, option }));
    // Groups in reading order: an outer one before the ones inside it.
    const groups = d.groups.map(g => ({ id: g.id, depth: groupPath(d, g.id).length, options: optionsIn(d, g.id)! }))
      .sort((x, y) => x.depth - y.depth);
    const undecided = (): Port => b.formula('a == 0', [b.read(v.choice)]);
    const isIn = (options: readonly number[]) => (): Port => b.formula(oneOf('a', options), [b.read(v.from)]);

    // --- arrows ---
    const exits: Array<{ id: string; to: number }> = [];
    const take = (arrow: DiagramArrow, i: number): Flow => {
      const x = arrow.exits[i]!;
      const to = arrivalOption(d, x.to);
      if (to === undefined) {
        return fail(d.groups.some(g => g.id === x.to)
          ? `"${attr.name}", arrow ${arrowName(attr, arrow)}: the group "${elementName(attr, x.to)}" has no states.`
          : `"${attr.name}", arrow ${arrowName(attr, arrow)}: it leads to a state that is not in the diagram.`);
      }
      const known = exits.findIndex(y => y.id === x.id);
      const n = known >= 0 ? known : exits.push({ id: x.id, to }) - 1;
      return b.all([b.store(v.choice, n + 1), b.store(v.to, to)]);
    };
    const test = (arrow: DiagramArrow): Flow => {
      if (arrow.exits.length === 0) return null;
      const { check } = arrow;
      if (check.kind !== 'graph' && arrow.exits.length > 1) {
        fail(`"${attr.name}", arrow ${arrowName(attr, arrow)}: only a check made as a graph can choose between several exits.`);
      }
      if (check.kind === 'always') return take(arrow, 0);
      if (check.kind === 'formula') return b.when(() => this.formulaCheck(b, attr, arrow, check), take(arrow, 0));
      const saved = ownedDef(this.model, attr.id, 'check', arrow.id)
        ?? fail(`"${attr.name}", arrow ${arrowName(attr, arrow)}: its check is missing.`);
      this.rejectWritesInCheck(attr, arrow, saved);
      const at = b.macro(this.checkDef(saved));
      const answers: Flow[] = [];
      arrow.exits.forEach((x, i) => {
        const port = saved.exposedOutputs.find(p => p.portId === x.id);
        if (port?.category === 'flow') b.flow(at, x.id, b.when(undecided, take(arrow, i)));
        if (port?.category === 'value') {
          answers.push(b.when(undecided, b.when(() => ({ node: at, port: x.id }), take(arrow, i))));
        }
      });
      return b.all([{ node: at, port: 'do' }, ...answers]);
    };
    /** The arrows out of one element. `first`: nothing was tested before them. */
    const arrowsFrom = (id: string, first: boolean): Flow => b.all(d.arrows.filter(a => a.from === id && a.exits.length > 0)
      .map((a, i) => { const f = test(a); return first && i === 0 ? f : b.when(undecided, f); }));
    const groupsWithArrows = groups.filter(g => d.arrows.some(a => a.from === g.id));
    for (const a of d.arrows) {
      if (!states.some(s => s.id === a.from) && !groups.some(g => g.id === a.from)) {
        fail(`"${attr.name}", arrow ${arrowName(attr, a)}: it starts at a state that is not in the diagram.`);
      }
    }
    const decide = b.all([
      ...groupsWithArrows.map((g, i) => b.when(isIn(g.options), arrowsFrom(g.id, i === 0))),
      b.pick(v.from, states.map(s => [s.option, arrowsFrom(s.id, groupsWithArrows.length === 0)])),
    ]);

    // --- no arrow: "while here" ---
    const stay = b.all([
      ...groups.map(g => b.when(isIn(g.options), this.action(b, attr, 'while', g.id))),
      b.pick(v.from, states.map(s => [s.option, this.action(b, attr, 'while', s.id)])),
    ]);

    // --- an arrow: leave inside out, act, set the state, enter outside in ---
    const crossing = (options: readonly number[], outOf: string, into: string) => (): Port =>
      b.formula(`${oneOf('a', options)} AND NOT ${oneOf('b', options)}`, [b.read(outOf), b.read(into)]);
    const go = (): Flow => {
      const set = b.node('setAttribute', { attributeId: attr.id });
      b.value(b.read(v.to), set, 'value');
      return b.all([
        b.pick(v.from, states.map(s => [s.option, this.action(b, attr, 'leave', s.id)])),
        ...[...groups].reverse().map(g => b.when(crossing(g.options, v.from, v.to), this.action(b, attr, 'leave', g.id))),
        b.pick(v.choice, exits.map((x, i) => [i + 1, this.action(b, attr, 'action', x.id)])),
        { node: set, port: 'do' },
        ...groups.map(g => b.when(crossing(g.options, v.to, v.from), this.action(b, attr, 'enter', g.id))),
        b.pick(v.to, states.map(s => [s.option, this.action(b, attr, 'enter', s.id)])),
      ]);
    };

    const turn = b.all([
      b.store(v.from, this.own(b, attr.id)),
      decide,
      exits.length > 0 ? b.when(undecided, stay, go()) : stay,
    ]);
    const has = this.presence(b, attr, 0);
    const body = b.all([
      b.store(v.choice, 0),
      has.text ? b.when(() => b.formula(has.text, has.inputs), turn) : turn,
    ]);
    const input = b.node('macroInput', { macroDefId: `sm_${attr.id}` });
    b.flow(input, 'do', body);
    return { nodes: b.nodes, edges: b.edges };
  }
}

// ---------------------------------------------------------------------------
// The two ways in
// ---------------------------------------------------------------------------

function lower(model: CAModel, kind: MachineGraphKind): { model: CAModel; error?: string } {
  if (!anyMachineNode(model[KEYS[kind].nodes]) && !model.macroDefs?.some(d => anyMachineNode(d.nodes))) return { model };
  try {
    return { model: new Lowering(model, kind).run() };
  } catch (e) {
    if (e instanceof MachineError) return { model, error: e.message };
    throw e;
  }
}

/** For a compile front-end: the graph to compile, BEFORE `expandMacros`, and the model
 *  to compile it with. The inputs themselves when there is no state machine. */
export function withStateMachines(
  nodes: GraphNode[], edges: GraphEdge[], model: CAModel, kind: MachineGraphKind,
): StateMachineResult {
  const k = KEYS[kind];
  const given = model[k.nodes] === nodes && model[k.edges] === edges ? model : { ...model, [k.nodes]: nodes, [k.edges]: edges };
  const own = lower(given, kind);
  if (own.error) return { nodes, edges, model, error: own.error };
  if (own.model === given) return { nodes, edges, model };
  // The passes and layouts ask the model about BOTH graphs.
  const both = lower(own.model, kind === 'cells' ? 'agents' : 'cells').model;
  return { nodes: both[k.nodes] ?? [], edges: both[k.edges] ?? [], model: both };
}

const views = new WeakMap<CAModel, { parts: unknown[]; view: CAModel }>();
const partsOf = (m: CAModel): unknown[] => [m.graphNodes, m.graphEdges, m.agentGraphNodes, m.agentGraphEdges, m.macroDefs, m.attributes, m.agentAttributes];

/** The model as the compilers see it, for everything that scans graphs without
 *  compiling them. The model itself when it has no state machine; a graph whose
 *  machine is refused is left as it is (compiling it reports why). */
export function stateMachineView<T extends object | null | undefined>(model: T): T {
  if (!model) return model;
  const m = model as unknown as CAModel; // some callers type the model by the few fields they read
  const parts = partsOf(m);
  const known = views.get(m);
  if (known && known.parts.every((p, i) => p === parts[i])) return known.view as unknown as T;
  const view = lower(lower(m, 'cells').model, 'agents').model;
  views.set(m, { parts, view });
  return view as unknown as T;
}
