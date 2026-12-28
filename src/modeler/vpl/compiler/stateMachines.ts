import type {
  Attribute, CAModel, DiagramArrow, DiagramInput, DiagramTest, GraphEdge, GraphNode, MacroDef, MacroOwner, Variable,
} from '../../../model/types';
import { rulesOf } from '../../../model/diagramEdits';
import { arrivalOption, arrowName, elementName, groupPath, HOOK_NAMES, optionsIn, ownedDef } from '../../../model/stateMachine';
import { expandMacros } from './macroExpand';
import { collapseReroutes } from './rerouteCollapse';
import { attrValueLiteralJS, isSubAttribute, subAttrInfo, type AttrOwner } from './subAttribute';
import { expandVectorAttributes } from './vectorAttr';
import { NEEDS_THE_STEP } from './agentAbi';
import { categoryIndicators, readCategoriesFrom } from './categorySlots';
import { indicatorReadBlocker } from '../../../model/indicatorCategory';
import { AGENT_SELF_ONLY_TYPES, AGENT_SELF_ONLY_WHEN_UNWIRED, CELL_SELF_ONLY_TYPES } from './needsOne';
import type { MachineMark, MadeFor, MadeNode } from './machineTrace';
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
 * Attributes that belong to states (sub-attributes of the tag): those only the NEW state
 * owns get their default before "leave", so whatever the arrow gives them stays; those
 * only the OLD state owned get theirs before the state changes.
 *
 * A tag among the MODEL Attributes can have a diagram too. It is the same machine, for the
 * one value the whole model has, so it runs where a rule runs once: under a Grid Periodic
 * Event or a Population Periodic Event. Both graphs share its generated macro and variables.
 *
 * Under the Division Event a run is something else (`buildDivided`): no arrow is tested,
 * the "when divided" actions run, outer groups first, once per daughter.
 *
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
/** Holds the daughter number for "when divided", wherever the machine is run from. */
const DAUGHTER = 'sm_agents_daughter';
const IS_IN = 'isInState';
/** The ids of the nodes that clear, at the start of an agent's step, what it does not have. */
const OWN_START = 'sm_own';

export const KEYS = {
  cells: { nodes: 'graphNodes', edges: 'graphEdges', variables: 'variables' },
  agents: { nodes: 'agentGraphNodes', edges: 'agentGraphEdges', variables: 'agentVariables' },
} as const;

/** The events that run a rule for ONE entity, every step. */
export const RUN_ROOTS: Record<MachineGraphKind, readonly string[]> = {
  cells: ['step'], agents: ['behaviourStep', 'periodicStep'],
};
/** The event that runs a rule once for the whole model, for the diagram of a Model Attribute. */
export const WHOLE_ROOT: Record<MachineGraphKind, string> = { cells: 'gridPeriodic', agents: 'agentPeriodic' };
/** The others, by the name the user sees. */
const OTHER_ROOTS: Readonly<Record<string, string>> = {
  initEvent: 'Init Event', gridInit: 'Grid Init Event', gridPeriodic: 'Grid Periodic Event',
  inputColor: 'an Input Mapping', outputMapping: 'an Output Mapping',
  agentInit: 'Agent Init Event', agentPeriodic: 'Population Periodic Event',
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

class MachineError extends Error {
  constructor(text: string, readonly at?: string, readonly short = text) { super(`State machine ${text}`); }
}
const fail = (text: string): never => { throw new MachineError(text); };
/** Something is wrong at one arrow, exit, state or group: the message names it. */
const failAt = (attr: Attribute, elementId: string, text: string): never => {
  const d = attr.diagram!, arrow = d.arrows.find(a => a.id === elementId || a.exits.some(x => x.id === elementId));
  const what = arrow ? `arrow ${arrowName(attr, arrow)}`
    : `${d.groups.some(g => g.id === elementId) ? 'group' : 'state'} "${elementName(attr, elementId)}"`;
  throw new MachineError(`"${attr.name}", ${what}: ${text}`, elementId, text);
};

/** What the editor shows beside a diagram. `at`: the id of the state, group, arrow or
 *  exit it is about; without one it is about the diagram. */
export interface MachineProblem { at?: string; text: string; warning?: boolean }
/** `setAttribute` → `Set Attribute`. The node registry is out of reach here: node files
 *  import compiler passes that import this one. */
const spelled = (type: string): string => type.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

const isMachineNode = (n: GraphNode): boolean => n.data?.nodeType === RUN || n.data?.nodeType === IS_IN;
const anyMachineNode = (nodes: readonly GraphNode[] | undefined): boolean => !!nodes?.some(isMachineNode);
/** What an event starts with stands for the event. */
const atRoot = (node: string): MadeFor => ({ node, port: '', mark: { attributeId: '', part: 'other' } });
const macroIdOf = (n: GraphNode): string => (n.data?.nodeType === 'macro' ? String(n.data.config?.macroDefId ?? '') : '');

/** Visit `nodes` and the nodes of every macro they use, each macro once. */
export function walkNodes(model: CAModel, nodes: readonly GraphNode[], visit: (n: GraphNode) => void, seen = new Set<string>()): void {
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
  readonly nodes: MadeNode[] = [];
  readonly edges: GraphEdge[] = [];
  /** `made`: whom the nodes stand for, so Rule Trace can name it. No compiler reads it. */
  constructor(private readonly prefix: string, private made?: MadeFor) {}

  node(nodeType: string, config: Config = {}, id = `${this.prefix}${this.nodes.length}`): string {
    this.nodes.push({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config, ...(this.made ? { made: this.made } : {}) } });
    return id;
  }
  /** What `build` makes is this part of the machine. */
  as<T>(mark: Partial<MachineMark>, build: () => T): T {
    const before = this.made;
    if (before?.mark) this.made = { ...before, mark: { ...before.mark, ...mark } };
    try { return build(); } finally { this.made = before; }
  }
  /** The same for a node that is there already. */
  mark(id: string, change: MadeFor): void {
    const { data } = this.nodes.find(n => n.id === id)!;
    data.made = { ...data.made, ...change };
  }
  /** `shared` makes one node per key. */
  private readonly known = new Map<string, string>();
  /** The same node for the same settings. Only for what cannot change during the step. */
  shared(nodeType: string, config: Config = {}): string {
    const key = JSON.stringify([nodeType, config]);
    const id = this.known.get(key) ?? this.node(nodeType, config);
    this.known.set(key, id);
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
  /** `graph`: the graph of the user this one is, or is a copy of. */
  macro(def: MacroDef, graph?: string): string {
    const id = this.node('macro', { macroDefId: def.id });
    if (graph) this.mark(id, { graph });
    return id;
  }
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

  /** `found`: go on after a problem and collect them all, for the editor. */
  constructor(private readonly model: CAModel, private readonly kind: MachineGraphKind, private readonly found?: Array<MachineProblem & { attr?: Attribute }>) {
    this.defs = new Map((model.macroDefs ?? []).map(d => [d.id, d]));
    const agents = model.agentAttributes ?? [];
    this.attributes = kind === 'agents' ? agents : model.attributes.filter(a => !a.isModelAttribute);
    this.otherAttributes = kind === 'agents' ? model.attributes : [...model.attributes, ...agents];
  }

  run(): CAModel {
    const k = KEYS[this.kind];
    const nodes = this.model[k.nodes] ?? [], edges = this.model[k.edges] ?? [];
    this.rejectSelfRuns(nodes);
    const divided = this.runsUnderDivision(nodes, edges);
    let graph = this.graph(divided.size > 0 ? nodes.map(n => (divided.has(n.id) ? this.dividedNode(n) : n)) : nodes, edges);
    if (this.kind === 'agents') graph = this.clearAtStart(this.passDaughter(graph));
    if (graph.nodes === nodes && this.machines.size === 0
        && (this.model.macroDefs ?? []).every(d => this.defs.get(d.id) === d)) return this.model;
    const added = (to: MachineGraphKind): Variable[] => {
      const own = this.model[KEYS[to].variables] ?? [];
      return [...own, ...this.variables.filter(v => !own.some(o => o.id === v.id))];
    };
    // The macro of a Model Attribute's machine serves both graphs, so both need its variables.
    const shared = [...this.machines.keys()].some(id => this.model.attributes.some(a => a.isModelAttribute && id === `sm_${a.id}`));
    return {
      ...this.model,
      ...(shared ? { variables: added('cells'), agentVariables: added('agents') } : {}),
      [k.nodes]: graph.nodes,
      [k.edges]: graph.edges,
      [k.variables]: added(this.kind),
      macroDefs: [...this.defs.values()],
    };
  }

  private guard<T>(attr: Attribute, at: string | undefined, fn: () => T, otherwise: T): T {
    if (!this.found) return fn();
    try { return fn(); } catch (e) {
      if (!(e instanceof MachineError)) throw e;
      this.found.push({ attr, at: e.at ?? at, text: e.short });
      return otherwise;
    }
  }

  /** All that would stop the rule of this diagram. */
  collect(attr: Attribute): MachineProblem[] {
    const k = KEYS[this.kind], nodes = this.model[k.nodes] ?? [];
    this.guard(attr, undefined, () => this.rejectSelfRuns([this.runner(attr)]), undefined);
    if (this.found!.length > 0) return this.found!; // building it would not end
    this.guard(attr, undefined, () => this.runsUnderDivision(nodes, this.model[k.edges] ?? []), new Set());
    for (const divided of [false, true]) this.guard(attr, undefined, () => { this.machine(attr, divided); }, undefined);
    return this.found!.filter(x => x.attr === attr);
  }
  private runner(attr: Attribute): GraphNode {
    return { id: 'run', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: RUN, config: { attributeId: attr.id } } };
  }

  /** The formula of an arrow as nodes a user can go on with. */
  formulaNodes(attr: Attribute, arrow: DiagramArrow, prefix: string): { nodes: GraphNode[]; edges: GraphEdge[]; answer: Port } | undefined {
    const b = new Builder(prefix);
    if (arrow.check.kind !== 'formula') return undefined;
    const answer = this.formulaCheck(b, attr, arrow, arrow.check, true);
    // In columns from left to right, each node left of the ones that read it.
    const column = new Map([[answer.node, 0]]);
    for (const id of column.keys()) for (const e of b.edges) if (e.target === id) { column.delete(e.source); column.set(e.source, column.get(id)! + 1); }
    const last = Math.max(...column.values()), rows = new Map<number, number>();
    const nodes = b.nodes.map(n => {
      const c = column.get(n.id)!, row = rows.get(c) ?? 0;
      rows.set(c, row + 1);
      return { ...n, position: { x: 260 * (last - c), y: 140 + 150 * row } };
    });
    return { nodes, edges: b.edges, answer };
  }

  /** The tag a machine node names, a Model Attribute's in either graph. Undefined = it names none yet: the node does nothing. */
  private tagOf(n: GraphNode): Attribute | undefined {
    const id = String(n.data.config?.attributeId ?? '');
    if (!id) return undefined;
    const attr = this.attributes.find(a => a.id === id);
    if (attr) return attr.type === 'tag' && attr.diagram ? attr : undefined;
    const other = this.otherAttributes.find(a => a.id === id);
    if (!other) return fail(`node: the attribute "${id}" is not in this model.`);
    if (other.isModelAttribute) return other.type === 'tag' && other.diagram ? other : undefined;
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
      for (const inner of this.runsIn(owned)) {
        if (!!inner.isModelAttribute !== !!attr.isModelAttribute) {
          const whole = inner.isModelAttribute ? inner : attr;
          fail(`"${attr.name}" runs "${inner.name}". The diagram of "${whole.name}" runs once for the whole model and the other one for every ${this.kind === 'agents' ? 'agent' : 'cell'}, so neither can run the other.`);
        }
        visit(inner, [...path, attr]);
      }
      done.add(attr);
    };
    for (const attr of this.runsIn(nodes)) visit(attr, []);
  }

  /** A machine needs one current entity whose step it is, or a daughter of a division.
   *  Returns the nodes of `nodes` (machine nodes, or macros that hold them) that run
   *  under the Division Event. */
  private runsUnderDivision(nodes: GraphNode[], edges: GraphEdge[]): Set<string> {
    const divided = new Set<string>(), stepped = new Set<string>();
    const isRoot = (t: string): boolean => t === 'divisionEvent' || OTHER_ROOTS[t] !== undefined;
    const runs = this.runsIn(nodes);
    if (runs.length === 0 || !(nodes.some(n => isRoot(n.data?.nodeType)) || runs.some(a => a.isModelAttribute))) return divided;
    const expanded = expandMacros(nodes, edges, this.model);
    if (expanded.error) return divided; // the compiler reports it
    const flat = collapseReroutes(expanded.nodes, expanded.edges);
    const byId = new Map(flat.nodes.map(n => [n.id, n]));
    const next = new Map<string, string[]>();
    for (const e of flat.edges) {
      if (!e.sourceHandle?.startsWith('output_flow_')) continue;
      next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
    }
    const allowed = RUN_ROOTS[this.kind].map(t => (t === 'step' ? 'Generation Step' : t === 'periodicStep' ? 'Agent Periodic Step' : spelled(t))).join(' or ');
    for (const root of flat.nodes) {
      const type = root.data?.nodeType;
      if (!isRoot(type) && !RUN_ROOTS[this.kind].includes(type)) continue;
      const seen = new Set([root.id]);
      for (const id of seen) {
        const n = byId.get(id);
        const attr = n?.data.nodeType === RUN ? this.tagOf(n) : undefined;
        if (attr?.isModelAttribute) {
          if (type !== WHOLE_ROOT[this.kind]) {
            fail(`"${attr.name}" is one value for the whole model, so its diagram cannot run under ${OTHER_ROOTS[type] ?? spelled(type === 'step' ? 'generationStep' : type === 'periodicStep' ? 'agentPeriodicStep' : type)}. Run it under a ${OTHER_ROOTS[WHOLE_ROOT[this.kind]]}.`);
          }
        } else if (attr) {
          if (OTHER_ROOTS[type]) fail(`"${attr.name}" runs under ${OTHER_ROOTS[type]}. Run it under ${allowed}.`);
          const placed = expanded.origin?.get(id)?.macroPath?.[0] ?? id;
          (type === 'divisionEvent' ? divided : stepped).add(placed);
          if (divided.has(placed) && stepped.has(placed)) {
            fail(`"${attr.name}" runs under Division Event and under ${allowed} from the same place. Give each event its own Run State Machine.`);
          }
        }
        for (const t of next.get(id) ?? []) seen.add(t);
      }
    }
    return divided;
  }

  private rejectWritesInCheck(attr: Attribute, arrow: DiagramArrow, def: MacroDef): void {
    walkNodes(this.model, def.nodes, n => {
      if (EDITOR_ONLY.has(n.type) || ALLOWED_IN_CHECK.has(n.data.nodeType)) return;
      failAt(attr, arrow.id, `its check contains ${spelled(n.data.nodeType)}. A check can only read, decide, and set local variables.`);
    });
  }

  /** What a diagram of the whole model does runs for no cell and no agent. */
  private rejectNeedsOne(attr: Attribute, elementId: string, what: string, def: MacroDef): void {
    if (!attr.isModelAttribute) return;
    const agents = this.kind === 'agents', types = agents ? AGENT_SELF_ONLY_TYPES : CELL_SELF_ONLY_TYPES;
    const edges = [def, ...(this.model.macroDefs ?? [])].flatMap(d => d.edges);
    walkNodes(this.model, def.nodes, n => {
      const type = n.data?.nodeType, target = String(n.data?.config?.attributeId ?? '');
      if (isMachineNode(n) ? !this.attributes.some(a => a.id === target)
        : type === 'setAttribute' ? this.model.attributes.some(a => a.id === target && a.isModelAttribute) : !types.has(type)) return;
      const idPort = agents ? AGENT_SELF_ONLY_WHEN_UNWIRED[type] : undefined;
      if (idPort && edges.some(e => e.target === n.id && e.targetHandle === `input_value_${idPort}`)) return;
      failAt(attr, elementId, `its ${what} contains ${spelled(type)}, which needs one ${agents ? 'agent' : 'cell'}. `
        + 'This diagram runs once for the whole model.');
    });
  }

  private rejectWhenDivided(attr: Attribute, elementId: string, def: MacroDef): void {
    walkNodes(this.model, def.nodes, n => {
      const type = n.data?.nodeType;
      if (!NEEDS_THE_STEP.division.has(type)) return;
      failAt(attr, elementId, `its "when divided" action contains ${spelled(type)}, which does not work right after a division. `
        + 'Use it in another action.');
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
      const b = new Builder(`${n.id}_sm`, { node: n.id, port: '', mark: { attributeId: String(n.data.config?.attributeId ?? ''), part: 'other' } });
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

  /** The same node, marked: its machine runs "when divided". A macro gets a copy of its
   *  own, for the step may use the same one. */
  private dividedNode(n: GraphNode): GraphNode {
    const config = n.data.nodeType === RUN ? { ...n.data.config, _divided: true }
      : { ...n.data.config, macroDefId: this.dividedDef(macroIdOf(n)) };
    return { ...n, data: { ...n.data, config } };
  }
  private dividedDef(id: string): string {
    const def = this.defs.get(id);
    if (!def || this.runsIn(def.nodes).length === 0) return id;
    const copy = `${id}_divided`;
    if (!this.defs.has(copy)) {
      this.defs.set(copy, def); // its own place first: a macro may hold itself, which the compiler reports
      this.defs.set(copy, { ...def, id: copy, nodes: def.nodes.map(n => (n.data.nodeType === RUN || macroIdOf(n) ? this.dividedNode(n) : n)) });
    }
    return copy;
  }

  /** Run `first` when the event `rootId` starts, before what the user wired to it. */
  private atStart(graph: { nodes: GraphNode[]; edges: GraphEdge[] }, rootId: string, b: Builder, first: Flow): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const isDo = (e: GraphEdge): boolean => e.source === rootId && e.sourceHandle === 'output_flow_do';
    const seq = b.node('sequence', { extraCount: 0 });
    b.flow(seq, 'first', first);
    const edges = graph.edges.map(e => (isDo(e) ? { ...e, source: seq, sourceHandle: 'output_flow_then' } : e));
    b.flow(rootId, 'do', { node: seq, port: 'do' });
    return { nodes: [...graph.nodes, ...b.nodes], edges: [...edges, ...b.edges] };
  }

  private passDaughter(graph: { nodes: GraphNode[]; edges: GraphEdge[] }): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const root = graph.nodes.find(n => n.data?.nodeType === 'divisionEvent');
    if (!root || !this.variables.some(v => v.id === DAUGHTER)) return graph;
    const b = new Builder('sm_daughter', atRoot(root.id));
    return this.atStart(graph, root.id, b, b.store(DAUGHTER, { node: root.id, port: 'daughterIndex' }));
  }

  /** An agent can be put into another state from outside its own arrows: by another agent,
   *  the brush, the Division Event. So its step starts by giving the attributes it does
   *  not have their default. The cells' engine does the same for a cell: in its copy from
   *  one generation to the next, or before an asynchronous step. */
  private clearAtStart(graph: { nodes: GraphNode[]; edges: GraphEdge[] }): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const byOwners = new Map<string, Attribute[]>();
    for (const a of this.attributes) {
      if (this.ownersOf(a).length === 0) continue;
      const key = JSON.stringify(this.ownersOf(a).map(o => [o.parent.id, o.values]));
      byOwners.set(key, [...(byOwners.get(key) ?? []), a]);
    }
    // Already there: this graph was lowered before. Scans hand on what they got from
    // `stateMachineView`, and a second start under the same ids would ruin the graph.
    if (graph.nodes.some(n => n.id === `${OWN_START}0`)) return graph;
    let { nodes } = graph;
    let root = nodes.find(n => n.data?.nodeType === 'behaviourStep');
    if (byOwners.size === 0 || (!root && !nodes.some(n => n.data?.nodeType === 'periodicStep'))) return graph;
    if (!root) {
      // Without one, `expandPeriodicSteps` would add it, after this.
      root = { id: 'sm_own_step', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'behaviourStep', config: {}, made: atRoot('sm_own_step') } } as MadeNode;
      nodes = [...nodes, root];
    }
    const b = new Builder(OWN_START, atRoot(root.id));
    const clear = b.all([...byOwners.values()].map(list => b.when(() => {
      const has = this.presence(b, list[0]!, 0);
      return b.formula(has.text, has.inputs);
    }, null, b.all(list.map(a => this.toDefault(b, a))))));
    return this.atStart({ nodes, edges: graph.edges }, root.id, b, clear);
  }

  /** The node keeps its id and becomes a Sequence: run the machine, then go on. */
  private runNode(b: Builder, n: GraphNode, edges: GraphEdge[]): GraphEdge[] {
    const attr = this.tagOf(n);
    const next = (e: GraphEdge): boolean => e.source === n.id && e.sourceHandle === 'output_flow_next';
    const changed = (e: GraphEdge): boolean => e.source === n.id && e.sourceHandle === 'output_value_justChanged';
    const parts: Flow[] = [];
    const changedId = `sm_${this.kind}_changed_${this.variables.length}`;
    const divided = n.data.config._divided === true;
    if (attr && divided) parts.push({ node: b.macro(this.machine(attr, true)), port: 'do' });
    else if (attr) {
      parts.push({ node: b.macro(this.machine(attr)), port: 'do' });
      if (edges.some(changed)) {
        this.variable(changedId, 'bool');
        parts.push(b.store(changedId, b.formula('a != 0', [b.read(this.names(attr).choice)])));
      }
    }
    const seq = b.node('sequence', { extraCount: Math.max(0, parts.length - 1) }, n.id);
    const port = (i: number): string => (i === 0 ? 'first' : i === 1 ? 'then' : `then_${i}`);
    b.mark(seq, { port: undefined, mark: { attributeId: attr?.id ?? '', part: 'run' }, ports: { ...Object.fromEntries(parts.map((_, i) => [port(i), ''])), [port(parts.length)]: 'next' } });
    parts.forEach((p, i) => b.flow(seq, port(i), p));
    return edges.map(e => {
      if (next(e)) return { ...e, sourceHandle: `output_flow_${port(parts.length)}` };
      if (!changed(e)) return e;
      const from = attr && !divided ? b.read(changedId) : b.formula('false', []);
      b.mark(from.node, { port: 'justChanged' });
      return { ...e, source: from.node, sourceHandle: `output_value_${from.port}` };
    });
  }

  /** The node keeps its id and becomes a formula, whose output has the same name. */
  private isInNode(b: Builder, n: GraphNode): void {
    const attr = this.tagOf(n);
    this.membership(b, attr, String(n.data.config.stateId ?? ''), n.id);
    delete b.nodes.find(x => x.id === n.id)!.data.made; // this one IS the user's node
  }

  private variable(id: string, dataType: 'integer' | 'bool'): void {
    if (this.variables.some(v => v.id === id)) return;
    this.variables.push({ id, name: id, kind: 'scalar', dataType, initialValue: dataType === 'bool' ? 'false' : '0' });
  }

  private names(attr: Attribute): { from: string; to: string; choice: string } {
    return { from: `sm_${attr.id}_from`, to: `sm_${attr.id}_to`, choice: `sm_${attr.id}_choice` };
  }

  // --- reading ---------------------------------------------------------------

  private own(b: Builder, attributeId: string): Port {
    if (this.model.attributes.some(a => a.id === attributeId && a.isModelAttribute)) {
      return { node: b.node('getModelAttribute', { attributeId, isColorAttr: false }), port: 'value' };
    }
    return { node: b.node('getCellAttribute', { attributeId }), port: 'value' };
  }

  private ownersOf(attr: Attribute): AttrOwner[] {
    return subAttrInfo(attr, { attributes: this.attributes })?.owners ?? [];
  }

  /** The parents that must have the right value for the entity to HAVE `attr` (a
   *  sub-attribute). An entity without the tag is in no state: its machine does not run.
   *  The formula's inputs are named from the `first`-th letter on. */
  private presence(b: Builder, attr: Attribute, first: number): { text: string; inputs: Port[] } {
    const owners = this.ownersOf(attr);
    if (first + owners.length > MAX_VISIBLE) fail(`"${attr.name}": it belongs to states of states more than ${MAX_VISIBLE - 1} levels deep.`);
    return {
      text: owners.map((o, i) => oneOf(VISIBLE_PORT_IDS[first + i]!, o.values)).join(' AND '),
      inputs: owners.map(o => this.own(b, o.parent.id)),
    };
  }

  /** Give the current entity's `attr` its default value. */
  private toDefault(b: Builder, attr: Attribute): Flow {
    const set = b.node('setAttribute', { attributeId: attr.id, _port_value: attrValueLiteralJS(attr, attr.defaultValue) });
    if (attr.type === 'vector') {
      const parts = expandVectorAttributes([attr]).map((a, i) => [`_port_${'xyz'[i]!}`, a.defaultValue]);
      b.value({ node: b.node('makeVector', Object.fromEntries(parts)), port: 'vector' }, set, 'value');
    }
    return { node: set, port: 'do' };
  }

  /** The attributes that belong to states of `tag`, directly or through one that does, as
   *  lists that the same states own. */
  private ownedBy(tag: Attribute): Array<{ options: number[]; attributes: Attribute[] }> {
    const lists = new Map<string, { options: number[]; attributes: Attribute[] }>();
    for (const a of this.attributes) {
      const link = this.ownersOf(a).find(o => o.parent === tag);
      if (!link) continue;
      const key = [...link.values].sort((x, y) => x - y).join();
      const list = lists.get(key) ?? { options: link.values, attributes: [] };
      list.attributes.push(a);
      lists.set(key, list);
    }
    return [...lists.values()];
  }

  private membership(b: Builder, attr: Attribute | undefined, elementId: string, id?: string): Port {
    if (!attr || !elementId) return b.formula('false', [], id);
    const options = optionsIn(attr.diagram!, elementId)
      ?? fail(`"${attr.name}": Is In State names a state that is not in the diagram.`);
    const has = this.presence(b, attr, 1);
    return b.formula([oneOf('a', options), has.text].filter(Boolean).join(' AND '), [this.own(b, attr.id), ...has.inputs], id);
  }

  // --- formulas --------------------------------------------------------------

  /** `readable`: as a user would build it, not for the engines only. */
  private formulaCheck(b: Builder, attr: Attribute, arrow: DiagramArrow, check: Extract<DiagramArrow['check'], { kind: 'formula' }>, readable = false): Port {
    const no = (text: string): never => failAt(attr, arrow.id, text);
    const { inputs, expression } = check;
    if (inputs.length > MAX_VISIBLE) no(`a formula can have ${MAX_VISIBLE} inputs at most.`);
    const parsed = formulaProblem(check);
    if (parsed) no(parsed);
    const config: Config = { expression, visibleCount: Math.max(1, inputs.length) };
    inputs.forEach((x, i) => { config[`_varName_${VISIBLE_PORT_IDS[i]!}`] = x.name; });
    const node = b.node('logicalExpression', config);
    if (attr.isModelAttribute && inputs.some(x => x.kind === 'attribute' || x.kind === 'neighborCount' || x.kind === 'agentCount'
      || (x.kind === 'state' && this.attributes.some(a => a.id === x.attributeId)))) {
      no(`it asks about one ${this.kind === 'agents' ? 'agent' : 'cell'}. This diagram runs once for the whole model, so use an indicator.`);
    }
    inputs.forEach((x, i) => {
      const from = this.input(b, x, text => no(`input "${x.name}": ${text}`), readable);
      if (!readable) b.mark(from.node, { mark: { attributeId: attr.id, part: 'input', at: arrow.id, name: x.name, out: from.port } });
      b.value(from, node, VISIBLE_PORT_IDS[i]!);
    });
    return { node, port: 'result' };
  }

  private input(b: Builder, x: DiagramInput, no: (text: string) => never, readable: boolean): Port {
    const number = (v: string | undefined, what: string): string =>
      (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) ? v : no(`${what} is not a number.`));
    const scalar = (list: Attribute[], id: string | undefined): Attribute => {
      const a = list.find(y => y.id === id) ?? no('its attribute is missing.');
      return a.type === 'vector' || a.type === 'color' || a.type === 'lookupTable'
        ? no(`"${a.name}" is not a single value.`) : a;
    };
    const fixed = (t: DiagramTest): string =>
      number(t.value === 'true' ? '1' : t.value === 'false' ? '0' : t.value, 'the value to compare with');
    const option = (a: Attribute, t: DiagramTest): void => {
      if (a.type === 'tag' && a.tagOptions?.[Number(fixed(t))] === undefined) no(`"${a.name}" has no such value any more.`);
    };
    const tested = (p: Port, a: Attribute, t: DiagramTest | undefined): Port => {
      if (!t) return p;
      option(a, t);
      const asTag = readable && a.type === 'tag';
      const id = b.node('statement', { operation: t.op, compareType: asTag ? 'tag' : 'numerical', ...(asTag ? { tagAttributeId: a.id } : {}), _port_y: fixed(t) });
      b.value(p, id, 'x');
      return { node: id, port: 'result' };
    };
    const counted = (values: Port, a: Attribute, t: DiagramTest): Port => {
      option(a, t);
      const operation = { '==': 'equals', '!=': 'notEquals', '>': 'greater', '<': 'lesser', '>=': 'greaterEqual', '<=': 'lesserEqual' }[t.op];
      const k = b.node('getConstant', readable && a.type === 'tag'
        ? { constType: 'tag', tagAttributeId: a.id, constValue: fixed(t) } : { constType: 'float', constValue: fixed(t) });
      const id = b.node('groupCounting', { operation });
      b.value(values, id, 'values');
      b.value({ node: k, port: 'value' }, id, 'compare');
      return { node: id, port: 'count' };
    };
    const only = (kind: MachineGraphKind): void => {
      if (this.kind !== kind) no(`it counts ${kind === 'cells' ? 'neighbouring cells' : 'agents'}, which ${this.kind} cannot do.`);
    };
    switch (x.kind) {
      case 'attribute': {
        const a = scalar(this.attributes, x.attributeId);
        return tested(this.own(b, a.id), a, x.test);
      }
      case 'modelAttribute': {
        const a = scalar(this.model.attributes.filter(y => y.isModelAttribute), x.attributeId);
        return tested({ node: b.node('getModelAttribute', { attributeId: a.id, isColorAttr: false }), port: 'value' }, a, x.test);
      }
      case 'indicator': {
        const ind = this.model.indicators.find(i => i.id === x.indicatorId);
        const blocker = ind && indicatorReadBlocker(ind, x.category, this.model);
        if (blocker) no(`"${ind.name}" ${blocker}.`);
        // The WebGPU compile reads the position the JS compile stamped on the user's own
        // node; this one is new each time, so it carries its position from the start.
        const _indicatorIdx = indicatorAt(this.model, x.indicatorId) ?? no('its indicator is missing.');
        return {
          node: b.node('getIndicator', { indicatorId: x.indicatorId, ...(readable ? {} : { _indicatorIdx }), ...(x.category ? { category: x.category } : {}) }),
          port: 'value',
        };
      }
      case 'generation':
        return { node: b.node('getGeneration'), port: 'value' };
      case 'random':
        return {
          node: b.node('getRandom', { randomType: 'float', _port_min: number(x.min, 'the minimum'), _port_max: number(x.max, 'the maximum') }),
          port: 'value',
        };
      case 'neighborCount': {
        only('cells');
        if (!this.model.neighborhoods.some(h => h.id === x.neighborhoodId)) no('its neighborhood is missing.');
        const a = scalar(this.attributes, x.attributeId);
        const id = b.node('getNeighborsAttribute', { neighborhoodId: x.neighborhoodId, attributeId: a.id });
        return counted({ node: id, port: 'values' }, a, x.test);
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
        const a = scalar(this.attributes, x.attributeId);
        const id = b.node('getAgentsAttribute', { attributeId: a.id });
        b.value(list, id, 'agents');
        return counted({ node: id, port: 'values' }, a, x.test);
      }
      case 'state': {
        const a = this.attributes.find(y => y.id === x.attributeId)
          ?? this.model.attributes.find(y => y.id === x.attributeId && y.isModelAttribute);
        const tag = a?.diagram ? a : no('its diagram is missing.');
        if (!optionsIn(tag.diagram!, x.stateId)) no(`choose a state of "${tag.name}".`);
        return readable ? { node: b.node(IS_IN, { attributeId: tag.id, stateId: x.stateId }), port: 'result' } : this.membership(b, tag, x.stateId);
      }
    }
  }

  // --- the machine -----------------------------------------------------------

  /** `divided`: what runs under the Division Event instead. */
  private machine(attr: Attribute, divided = false): MacroDef {
    const id = `sm_${attr.id}${divided ? '_divided' : ''}`;
    // A Model Attribute's was made already when the other graph runs it as well.
    const built = this.machines.get(id) ?? (attr.isModelAttribute ? this.defs.get(id) : undefined);
    if (built) return built;
    const { nodes, edges } = divided ? this.buildDivided(attr, id) : this.buildMachine(attr, id);
    const def: MacroDef = {
      id, name: attr.name, nodes, edges, exposedOutputs: [],
      exposedInputs: [{ portId: 'do', label: 'DO', dataType: 'any', category: 'flow', internalNodeId: '', internalPortId: '' }],
    };
    this.machines.set(id, def);
    this.defs.set(def.id, def);
    return def;
  }

  /** The owned graph for `role`, if it does anything. */
  private action(b: Builder, attr: Attribute, role: MacroOwner['role'], elementId: string): Flow {
    return this.guard(attr, elementId, () => this.actionOf(b, attr, role, elementId), null);
  }
  private actionOf(b: Builder, attr: Attribute, role: MacroOwner['role'], elementId: string): Flow {
    const def = ownedDef(this.model, attr.id, role, elementId);
    const inputs = new Set(def?.nodes.filter(n => n.data.nodeType === 'macroInput').map(n => n.id));
    if (!def?.edges.some(e => inputs.has(e.source) && e.sourceHandle.startsWith('output_flow_'))) return null;
    if (role !== 'divided') {
      this.rejectNeedsOne(attr, elementId, role === 'action' || role === 'check' ? role : `"${HOOK_NAMES[role]}" action`, def);
      this.macro(def.id);
      return { node: b.macro(def, def.id), port: 'do' };
    }
    this.rejectWhenDivided(attr, elementId, def);
    const id = this.dividedDef(def.id);
    this.macro(id);
    const at = b.macro(this.defs.get(id)!, def.id);
    if (def.exposedInputs.some(p => p.portId === 'daughterIndex')) {
      this.variable(DAUGHTER, 'integer');
      b.value(b.read(DAUGHTER), at, 'daughterIndex');
    }
    return { node: at, port: 'do' };
  }

  /** States with their number, and groups in reading order: an outer one before the ones
   *  inside it. */
  private places(attr: Attribute): { states: Array<{ id: string; option: number }>; groups: Array<{ id: string; options: number[] }> } {
    const d = attr.diagram!;
    const count = Math.min(d.states.length, attr.tagOptions?.length ?? 0);
    const depth = (id: string): number => groupPath(d, id).length;
    return {
      states: d.states.slice(0, count).map((s, option) => ({ id: s.id, option })),
      groups: [...d.groups].sort((x, y) => depth(x.id) - depth(y.id)).map(g => ({ id: g.id, options: optionsIn(d, g.id)! })),
    };
  }

  /** The body of a generated macro: `turn`, for an entity that has the tag. */
  private onlyWithTag(b: Builder, attr: Attribute, id: string, before: Flow, turn: Flow): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const has = this.presence(b, attr, 0);
    const body = b.all([before, has.text ? b.when(() => b.formula(has.text, has.inputs), turn) : turn]);
    const input = b.node('macroInput', { macroDefId: id });
    b.flow(input, 'do', body);
    return { nodes: b.nodes, edges: b.edges };
  }

  private buildDivided(attr: Attribute, id: string): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const { from } = this.names(attr);
    this.variable(from, 'integer');
    const b = new Builder('k', { mark: { attributeId: attr.id, part: 'other' } });
    const { states, groups } = this.places(attr);
    return this.onlyWithTag(b, attr, id, null, b.all([
      b.as({ part: 'from' }, () => b.store(from, this.own(b, attr.id))),
      ...groups.map(g => b.when(() => b.formula(oneOf('a', g.options), [b.read(from)]), this.action(b, attr, 'divided', g.id))),
      b.pick(from, states.map(s => [s.option, this.action(b, attr, 'divided', s.id)])),
    ]));
  }

  private buildMachine(attr: Attribute, id: string): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const d = attr.diagram!;
    const v = this.names(attr);
    for (const name of [v.from, v.to, v.choice]) this.variable(name, 'integer');
    const b = new Builder('k', { mark: { attributeId: attr.id, part: 'other' } });
    const { states, groups } = this.places(attr);
    const undecided = (): Port => b.formula('a == 0', [b.read(v.choice)]);
    const isIn = (options: readonly number[]) => (): Port => b.formula(oneOf('a', options), [b.read(v.from)]);

    // --- arrows ---
    const exits: Array<{ id: string; to: number }> = [];
    const take = (arrow: DiagramArrow, i: number): Flow => {
      const x = arrow.exits[i]!;
      const to = arrivalOption(d, x.to);
      if (to === undefined) {
        return failAt(attr, arrow.id, d.groups.some(g => g.id === x.to)
          ? `the group "${elementName(attr, x.to)}" has no states.` : 'it leads to a state that is not in the diagram.');
      }
      const known = exits.findIndex(y => y.id === x.id);
      const n = known >= 0 ? known : exits.push({ id: x.id, to }) - 1;
      return b.as({ part: 'take', at: x.id, to }, () => b.all([b.store(v.choice, n + 1), b.store(v.to, to)]));
    };
    const test = (arrow: DiagramArrow): Flow => {
      if (arrow.exits.length === 0) return null;
      const { check } = arrow;
      if (check.kind !== 'graph' && arrow.exits.length > 1) {
        failAt(attr, arrow.id, 'only a check made as a graph can choose between several exits.');
      }
      if (check.kind === 'always') return take(arrow, 0);
      if (check.kind === 'formula') return b.when(() => this.formulaCheck(b, attr, arrow, check), take(arrow, 0));
      const saved = ownedDef(this.model, attr.id, 'check', arrow.id)
        ?? failAt(attr, arrow.id, 'its check is missing.');
      this.rejectWritesInCheck(attr, arrow, saved);
      const ends = new Set(saved.nodes.filter(n => n.data.nodeType === 'macroOutput').map(n => n.id));
      if (!saved.edges.some(e => ends.has(e.target))) {
        failAt(attr, arrow.id, arrow.exits.length > 1 ? 'nothing leads to its exits, so it never fires.' : 'nothing leads to its exit, so it never fires.');
      }
      this.rejectNeedsOne(attr, arrow.id, 'check', saved);
      this.macro(saved.id);
      const at = b.macro(this.defs.get(saved.id)!, saved.id);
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
      .map((a, i) => { const f = this.guard(attr, a.id, () => b.as({ part: 'test', at: a.id }, () => test(a)), null); return first && i === 0 ? f : b.when(undecided, f); }));
    const groupsWithArrows = groups.filter(g => d.arrows.some(a => a.from === g.id));
    for (const a of d.arrows) {
      if (!states.some(s => s.id === a.from) && !groups.some(g => g.id === a.from)) {
        this.guard(attr, a.id, () => failAt(attr, a.id, 'it starts at a state that is not in the diagram.'), undefined);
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
    const owned = this.ownedBy(attr);
    const cleared = (outOf: string, into: string): Flow[] => owned.map(x =>
      b.when(crossing(x.options, outOf, into), b.all(x.attributes.map(a => this.toDefault(b, a)))));
    const go = (): Flow => {
      const set = b.as({ part: 'arrive' }, () => b.node('setAttribute', { attributeId: attr.id }));
      b.value(b.read(v.to), set, 'value');
      return b.all([
        ...cleared(v.to, v.from), // what only the new state has
        b.pick(v.from, states.map(s => [s.option, this.action(b, attr, 'leave', s.id)])),
        ...[...groups].reverse().map(g => b.when(crossing(g.options, v.from, v.to), this.action(b, attr, 'leave', g.id))),
        b.pick(v.choice, exits.map((x, i) => [i + 1, this.action(b, attr, 'action', x.id)])),
        ...cleared(v.from, v.to), // what only the old state had
        { node: set, port: 'do' },
        ...groups.map(g => b.when(crossing(g.options, v.to, v.from), this.action(b, attr, 'enter', g.id))),
        b.pick(v.to, states.map(s => [s.option, this.action(b, attr, 'enter', s.id)])),
      ]);
    };

    const turn = b.all([
      b.as({ part: 'from' }, () => b.store(v.from, this.own(b, attr.id))),
      decide,
      exits.length > 0 ? b.when(undecided, stay, go()) : stay,
    ]);
    return this.onlyWithTag(b, attr, id, b.store(v.choice, 0), turn);
  }
}

// ---------------------------------------------------------------------------
// The two ways in
// ---------------------------------------------------------------------------

/** Why the text cannot be read as a formula of these inputs; undefined when it can. */
export function formulaProblem({ inputs, expression }: Pick<Extract<DiagramArrow['check'], { kind: 'formula' }>, 'inputs' | 'expression'>): string | undefined {
  if (!expression.trim()) return 'it has no condition yet.';
  const config: Config = Object.fromEntries(inputs.slice(0, MAX_VISIBLE).map((x, i) => [`_varName_${VISIBLE_PORT_IDS[i]!}`, x.name]));
  const names = buildLogicVarMap(config, Math.min(inputs.length, MAX_VISIBLE));
  const error = names.errors[0] ?? (parseLogicExpression(expression, names.map) as { error?: string }).error;
  const unknown = /^Unknown variable "(.*?)"/.exec(error ?? '')?.[1];
  return unknown ? `there is no input called "${unknown}".` : error && `${error.replace(/"([^"]*)" on port \w+/, '"$1"')}.`;
}

const loweringFor = (model: CAModel, attrId: string, found?: MachineProblem[], kind: MachineGraphKind = rulesOf(model, attrId)): { lowering: Lowering; attr: Attribute } | undefined => {
  const agents = model.agentAttributes?.find(a => a.id === attrId), attr = agents ?? model.attributes.find(a => a.id === attrId);
  return attr?.diagram ? { attr, lowering: new Lowering(model, kind, found) } : undefined;
};

/** Everything that would stop the rule of one diagram, each with the element it is about:
 *  the lowering itself, asked to go on after a problem. */
export function machineErrors(model: CAModel, attrId: string): MachineProblem[] {
  const m = loweringFor(model, attrId, []);
  if (!m) return [];
  const loop = ownershipLoop(model.agentAttributes?.includes(m.attr) ? model.agentAttributes : model.attributes);
  if (loop) return [{ text: loop }];
  const own = m.lowering.collect(m.attr);
  // Both graphs may run a diagram of the model, and what works in one may not in the other.
  const other = m.attr.isModelAttribute && rulesOf(model, attrId) === 'cells' && model.agentGraphNodes?.some(n => n.data?.nodeType === RUN && n.data.config?.attributeId === attrId);
  return other ? [...own, ...loweringFor(model, attrId, [], 'agents')!.lowering.collect(m.attr).filter(p => !own.some(x => x.at === p.at && x.text === p.text))] : own;
}

/** The formula of an arrow, or `always`, as nodes that give the same answer. `error`: it
 *  cannot be read. */
export function formulaAsGraph(model: CAModel, attrId: string, arrowId: string, prefix: string): { nodes: GraphNode[]; edges: GraphEdge[]; answer?: Port; error?: string } {
  const m = loweringFor(model, attrId), arrow = m?.attr.diagram!.arrows.find(a => a.id === arrowId);
  const nothing = { nodes: [], edges: [] };
  if (arrow?.check.kind === 'always') {
    const node = { id: `${prefix}_always`, type: 'caNode', position: { x: 260, y: 0 }, data: { nodeType: 'getConstant', config: { constType: 'bool', constValue: 'true' } } };
    return { nodes: [node], edges: [], answer: { node: node.id, port: 'value' } };
  }
  if (!m || arrow?.check.kind !== 'formula' || (!arrow.check.expression.trim() && arrow.check.inputs.length === 0)) return nothing;
  try {
    return m.lowering.formulaNodes(m.attr, arrow, prefix) ?? nothing;
  } catch (e) {
    if (e instanceof MachineError) return { ...nothing, error: e.short };
    throw e;
  }
}

/** "A" only where "B" has a value, and "B" only where "A" has one: nothing has either. */
function ownershipLoop(attributes: readonly Attribute[]): string | undefined {
  for (const start of attributes) {
    const path: Attribute[] = [];
    for (let a: Attribute | undefined = start; isSubAttribute(a);) {
      path.push(a);
      const id: string = a.parentAttributeId;
      a = attributes.find(x => x.id === id);
      if (a === start) return `The attribute ${[...path, start].map(x => `"${x.name}"`).join(' belongs to ')}. Remove one of these.`;
      if (a && path.includes(a)) break; // found when `start` is one of the loop
    }
  }
  return undefined;
}

function lower(model: CAModel, kind: MachineGraphKind): { model: CAModel; error?: string } {
  const attributes = (kind === 'agents' ? model.agentAttributes : model.attributes) ?? [];
  const loop = ownershipLoop(attributes);
  if (loop) return { model, error: loop };
  if (!anyMachineNode(model[KEYS[kind].nodes]) && !model.macroDefs?.some(d => anyMachineNode(d.nodes))
      && !(kind === 'agents' && attributes.some(isSubAttribute))) return { model };
  try {
    return { model: new Lowering(model, kind).run() };
  } catch (e) {
    if (e instanceof MachineError) return { model, error: e.message };
    throw e;
  }
}

/** For a compile front-end: the graph to compile, BEFORE `expandMacros`, and the model
 *  to compile it with. The inputs themselves when there is no state machine, or when they
 *  are lowered already. */
export function withStateMachines(
  nodes: GraphNode[], edges: GraphEdge[], model: CAModel, kind: MachineGraphKind,
): StateMachineResult {
  const k = KEYS[kind];
  const given = model[k.nodes] === nodes && model[k.edges] === edges ? model : { ...model, [k.nodes]: nodes, [k.edges]: edges };
  const own = lower(given, kind);
  if (own.error) return { nodes, edges, model, error: own.error };
  // The passes and layouts ask the model about BOTH graphs.
  const both = own.model === given ? given : lower(own.model, kind === 'cells' ? 'agents' : 'cells').model;
  const done = readCategoriesFrom(stateMachineView(given).indicators ?? [], both);
  if (done === given) return { nodes, edges, model };
  return { nodes: done[k.nodes] ?? [], edges: done[k.edges] ?? [], model: done };
}

const views = new WeakMap<CAModel, { parts: unknown[]; view: CAModel }>();
const partsOf = (m: CAModel): unknown[] => [m.graphNodes, m.graphEdges, m.agentGraphNodes, m.agentGraphEdges, m.macroDefs, m.attributes, m.agentAttributes, m.indicators];

/** The model as the compilers see it, for everything that scans graphs without
 *  compiling them. The model itself when it has no state machine; a graph whose
 *  machine is refused is left as it is (compiling it reports why). */
export function stateMachineView<T extends object | null | undefined>(model: T): T {
  if (!model) return model;
  const m = model as unknown as CAModel; // some callers type the model by the few fields they read
  const parts = partsOf(m);
  const known = views.get(m);
  if (known && known.parts.every((p, i) => p === parts[i])) return known.view as unknown as T;
  const lowered = lower(lower(m, 'cells').model, 'agents').model;
  const view = readCategoriesFrom(categoryIndicators(lowered), lowered);
  views.set(m, { parts, view });
  return view as unknown as T;
}
