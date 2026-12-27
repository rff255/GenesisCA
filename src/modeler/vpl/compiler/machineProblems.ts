import type { Attribute, CAModel, DiagramArrow, GraphNode, MacroDef } from '../../../model/types';
import { arrivalOption, groupPath, ownedDef } from '../../../model/stateMachine';
import { attributeOf, isThere, siblingsOf, subjectOf } from '../../../model/diagramEdits';
import { expandMacros } from './macroExpand';
import { collapseReroutes } from './rerouteCollapse';
import { KEYS, machineErrors, RUN_ROOTS, walkNodes, WHOLE_ROOT, type MachineProblem } from './stateMachines';

/**
 * All that is worth telling the user about a state diagram: what stops its rule, which
 * only the lowering knows (`machineErrors`), and what is allowed but surely not meant.
 */
export function machineProblems(model: CAModel, attrId: string): MachineProblem[] {
  const attr = attributeOf(model, attrId);
  return attr?.diagram ? [...machineErrors(model, attrId), ...warnings(model, attr)] : [];
}

// ---------------------------------------------------------------------------
// Which events run a diagram, and how often
// ---------------------------------------------------------------------------

interface Flow { nodes: Map<string, GraphNode>; next: Map<string, Map<string, string[]>> }

function flowOf(model: CAModel, nodes: MacroDef['nodes'], edges: MacroDef['edges']): Flow {
  const expanded = expandMacros(nodes, edges, model);
  const flat = expanded.error ? { nodes, edges } : collapseReroutes(expanded.nodes, expanded.edges);
  const next: Flow['next'] = new Map();
  for (const e of flat.edges) {
    if (!e.sourceHandle?.startsWith('output_flow_')) continue;
    const ports = next.get(e.source) ?? new Map<string, string[]>();
    const port = e.sourceHandle.slice('output_flow_'.length);
    ports.set(port, [...(ports.get(port) ?? []), e.target]);
    next.set(e.source, ports);
  }
  return { nodes: new Map(flat.nodes.map(n => [n.id, n])), next };
}

/** How often one step, or one division, runs the diagram of `attr`: the most any single
 *  path does, counted up to 2. */
export function runsOf(model: CAModel, attr: Attribute): { step: number; divided: number } {
  const subject = subjectOf(model, attr.id);
  if (subject === 'model') {
    // Either graph can run it. Events of different generations are not counted together.
    return { step: Math.max(...(['cells', 'agents'] as const).map(kind => runsUnder(model, attr, kind, [WHOLE_ROOT[kind]]).step)), divided: 0 };
  }
  const kind = subject === 'agent' ? 'agents' : 'cells';
  return runsUnder(model, attr, kind, RUN_ROOTS[kind]);
}

function runsUnder(model: CAModel, attr: Attribute, kind: 'cells' | 'agents', roots: readonly string[]): { step: number; divided: number } {
  const k = KEYS[kind], main = flowOf(model, model[k.nodes] ?? [], model[k.edges] ?? []);
  const inner = new Map<string, Flow>();

  const along = (flow: Flow, from: string, divided: boolean, inside: readonly string[]): number => {
    const known = new Map<string, number>();
    const visit = (id: string): number => {
      const done = known.get(id);
      if (done !== undefined) return done;
      known.set(id, 0); // a loop of wires is the compiler's to refuse
      const n = flow.nodes.get(id), type = n?.data.nodeType;
      let own = 0;
      if (type === 'runStateMachine') {
        const tag = String(n!.data.config.attributeId ?? '');
        own = tag === attr.id ? 1 : inside.includes(tag) ? 0 : within(tag, divided, [...inside, tag]);
      }
      const ports = [...(flow.next.get(id) ?? [])].map(([port, to]) => ({ port, runs: to.reduce((sum, t) => sum + visit(t), 0) }));
      const after = ports.find(p => p.port === 'next')?.runs ?? 0;
      const branches = ports.filter(p => p.port !== 'next').map(p => p.runs);
      const oneOf = type === 'conditional' || (type === 'switch' && n!.data.config.firstMatchOnly !== false);
      const again = type === 'loop' || type === 'forEachInArray' || type === 'forEachBond' ? 2 : 1;
      const total = Math.min(2, own + after + again * (oneOf ? Math.max(0, ...branches) : branches.reduce((a, b) => a + b, 0)));
      known.set(id, total);
      return total;
    };
    return visit(from);
  };
  /** What the actions of another diagram run. */
  const within = (tag: string, divided: boolean, inside: readonly string[]): number =>
    Math.max(0, ...(model.macroDefs ?? []).filter(d => d.owner?.attributeId === tag && (d.owner.role === 'divided') === divided).map(d => {
      const flow = inner.get(d.id) ?? flowOf(model, d.nodes, d.edges);
      inner.set(d.id, flow);
      const start = d.nodes.find(n => n.data.nodeType === 'macroInput');
      return start ? along(flow, start.id, divided, inside) : 0;
    }));
  const under = (from: readonly string[], divided: boolean): number =>
    Math.max(0, ...[...main.nodes.values()].filter(n => from.includes(n.data.nodeType)).map(n => along(main, n.id, divided, [])));
  return { step: under(roots, false), divided: kind === 'agents' ? under(['divisionEvent'], true) : 0 };
}

export const hasWhenDivided = (model: CAModel, attrId: string): boolean =>
  !!model.macroDefs?.some(d => d.owner?.attributeId === attrId && d.owner.role === 'divided' && d.edges.length > 0);

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

function warnings(model: CAModel, attr: Attribute): MachineProblem[] {
  const d = attr.diagram!, one = subjectOf(model, attr.id);
  const out: MachineProblem[] = [];
  const warn = (text: string, at?: string): void => { out.push({ text, at, warning: true }); };

  const runs = runsOf(model, attr);
  if (runs.step === 0) warn('no node runs this diagram, so nothing happens yet.');
  if (runs.step > 1) warn(`it can run more than once in the same step, so ${one === 'model' ? 'the model' : one === 'agent' ? 'an agent' : 'a cell'} can pass through several states at once.`);
  if (hasWhenDivided(model, attr.id) && runs.divided === 0) warn('no node under Division Event runs this diagram, so “when divided” never happens.');

  const reached = new Set(d.arrows.flatMap(a => a.exits.map(x => arrivalOption(d, x.to))));
  d.states.forEach((s, i) => {
    if (!reached.has(i) && i !== (Number(attr.defaultValue) || 0)) warn(`no arrow leads here, and ${one === 'model' ? 'the model does not start here' : `no new ${one} starts here`}.`, s.id);
  });

  // Behind an arrow that always fires, in every state it leaves.
  const tested = d.states.map(s => [...groupPath(d, s.groupId).map(g => g.id), s.id].flatMap(id => d.arrows.filter(a => a.from === id)));
  for (const a of d.arrows) {
    const lists = tested.filter(l => l.includes(a));
    if (lists.length > 0 && lists.every(l => l.slice(0, l.indexOf(a)).some(x => x.check.kind === 'always'))) {
      warn('it is never tested, because an earlier arrow always fires.', a.id);
    }
  }

  // Attributes that are not there where a rule uses them.
  const list = siblingsOf(model, attr.id);
  const missing = (owner: NonNullable<MacroDef['owner']>, ids: Iterable<string>): void => {
    for (const id of new Set(ids)) {
      const a = list.find(x => x.id === id);
      if (a && !isThere(list, attr, owner, a)) warn(`it uses “${a.name}”, which ${owner.role === 'check' || owner.role === 'action' ? 'is not there on this arrow' : `not every ${one} here has`}.`, owner.elementId);
    }
  };
  for (const def of model.macroDefs ?? []) if (def.owner?.attributeId === attr.id) missing(def.owner, ownAttributesIn(def));
  for (const a of d.arrows) {
    if (a.check.kind !== 'formula') continue;
    missing({ attributeId: attr.id, elementId: a.id, role: 'check' }, a.check.inputs.flatMap(x => (x.kind === 'attribute' ? [x.attributeId] : [])));
  }

  const skip = model.properties.skipIsolatedEmpty;
  const empty = one === 'cell' && skip?.enabled && skip.emptyAttributeId === attr.id ? d.states[Number(skip.emptyValue)] : undefined;
  if (empty) {
    const places = [empty.id, ...groupPath(d, empty.groupId).map(g => g.id)];
    const why = 'Cells in it are skipped while all cells around them are empty (“Skip Isolated Empty Cells”)';
    if (places.some(id => ownedDef(model, attr.id, 'while', id)?.edges.length)) warn(`“while here” does not run for all of them. ${why}.`, empty.id);
    for (const a of d.arrows) if (places.includes(a.from) && !looksAround(model, attr, a)) warn(`it can fire without a neighbour, but not everywhere. ${why}.`, a.id);
  }
  return out;
}

/** Does a node read or write an attribute of the cell or agent the rule runs for? With an
 *  agent wired in it is about that agent, whose state nobody knows here. */
export const isAboutSelf = (nodeType: string, agentWired: boolean): boolean =>
  nodeType === 'getCellAttribute' || nodeType === 'updateAttribute' || ((nodeType === 'setAttribute' || nodeType === 'getAgentAttribute') && !agentWired);

/** Attributes of the entity itself that nodes read or write, extra slots included. */
function* ownAttributesIn({ nodes, edges }: Pick<MacroDef, 'nodes' | 'edges'>): Generator<string> {
  for (const { id, data: { nodeType, config } } of nodes) {
    if (!isAboutSelf(nodeType, edges.some(e => e.target === id && e.targetHandle === 'input_value_agentId'))) continue;
    for (const [key, v] of Object.entries(config)) if (key === 'attributeId' || /^attr_\d+$/.test(key)) yield String(v);
  }
}

function looksAround(model: CAModel, attr: Attribute, arrow: DiagramArrow): boolean {
  if (arrow.check.kind === 'formula') return arrow.check.inputs.some(x => x.kind === 'neighborCount');
  const def = arrow.check.kind === 'graph' ? ownedDef(model, attr.id, 'check', arrow.id) : undefined;
  let found = false;
  walkNodes(model, def?.nodes ?? [], n => { found ||= /neighbor/i.test(n.data.nodeType); });
  return found;
}
