import type { CAModel, DiagramArrow, DiagramInput, GraphEdge, GraphNode, MacroDef, MacroOwner, StateDiagram } from './types';
import { nodesRunBy } from '../modeler/vpl/compiler/divisionUse';
import { expandMacros } from '../modeler/vpl/compiler/macroExpand';
import { OTHER_EVENTS, WHOLE_MODEL_ROOTS } from '../modeler/vpl/compiler/modelAttrWrites';
import { collapseReroutes } from '../modeler/vpl/compiler/rerouteCollapse';

/**
 * WHAT THE AGENTS' RULES RUN: every node that some event runs, and where the user finds it.
 * How far agents look (searchRadii.ts) and what the settings of the agents follow from
 * (agentSettings.ts) are both read here, so the two can never see different rules.
 *
 * It reads the DIAGRAMS of state machines as they are drawn, not the nodes they become: a
 * diagram with one error becomes no nodes at all, and the answer must not jump while
 * somebody is in the middle of an edit. A macro is opened for each use, so what is given to
 * it from outside is known for each. What no event runs does not count.
 */

/** Where a node stands. */
export interface RulePlace {
  /** Whose rules, if not the agents'. A diagram knows it itself. */
  rules?: 'cells';
  /** The tag whose diagram it belongs to. */
  diagram?: string;
  /** The arrow whose formula it is. What a formula reads has no node. */
  arrow?: string;
  /** The graphs to open, from the outside in: macros, and a check or an action of the diagram. */
  graphs: string[];
  node?: string;
}

/** When something runs: in every generation or for every picture; at the start, now and then
 *  or when painting; at a division. In this order: what also runs `often` counts as that. */
const WHEN = ['often', 'sometimes', 'divided'] as const;
type When = typeof WHEN[number];
const OFTEN: ReadonlySet<string> = new Set(['behaviourStep', 'agentOutputMapping']);

export interface RunningNode {
  /** The type of the node. What a formula counts has the type of the node that would count it. */
  type: string;
  config: Readonly<Record<string, unknown>>;
  when: When;
  place: RulePlace;
  /** The input of a formula that it is. */
  formula?: DiagramInput;
  /** What is wired into an input (`input_value_radius`). */
  from: (input: string) => { node?: GraphNode; output: string } | undefined;
  /** Does the output (`output_value_myAge`) go to something that runs? */
  feeds: (output: string) => boolean;
}

/** A graph with its macros opened, and where the user finds each node of it. */
function opened(model: CAModel, given: GraphNode[], wires: GraphEdge[], at: RulePlace) {
  const open = expandMacros(given, wires, model);
  const { nodes, edges } = collapseReroutes(open.nodes, open.edges);
  const placeOf = (id: string): RulePlace => {
    const origin = open.origin?.get(id), graphs = [...at.graphs];
    let list: readonly GraphNode[] = given;
    for (const instance of origin?.macroPath ?? []) {
      const def = model.macroDefs?.find(d => d.id === list.find(n => n.id === instance)?.data.config?.macroDefId);
      if (!def) break;
      graphs.push(def.id);
      list = def.nodes;
    }
    return { ...at, graphs, node: origin?.nodeId ?? id };
  };
  return { nodes, edges, placeOf };
}

const diagramOf = (model: CAModel, attributeId: string): StateDiagram | undefined =>
  (model.agentAttributes?.find(a => a.id === attributeId) ?? model.attributes.find(a => a.id === attributeId && a.isModelAttribute))?.diagram;

/** The graphs of a diagram that run: under a Division Event only those under "when divided". A
 *  graph whose state, arrow or exit is gone does not count. */
function graphsOf(model: CAModel, attributeId: string, d: StateDiagram, divided: boolean): MacroDef[] {
  const owns = ({ role, elementId }: MacroOwner): boolean => (role === 'divided') === divided && (
    role === 'check' ? d.arrows.some(a => a.id === elementId && a.check.kind === 'graph')
      : role === 'action' ? d.arrows.some(a => a.exits.some(x => x.id === elementId))
        : d.states.some(s => s.id === elementId) || d.groups.some(g => g.id === elementId));
  return (model.macroDefs ?? []).filter(def => def.owner?.attributeId === attributeId && owns(def.owner));
}
const DIAGRAM_START = (type: string): boolean => type === 'macroInput' || type === 'macroOutput';

function scan(model: CAModel): RunningNode[] {
  const found: RunningNode[] = [];
  const done = new Set<string>();

  /** `starts`: does this type of node start something, and when? */
  const graph = (
    given: GraphNode[], wires: GraphEdge[], starts: (type: string) => When | undefined, at: RulePlace,
  ): void => {
    const { nodes, edges, placeOf } = opened(model, given, wires, at);
    const byId = new Map(nodes.map(n => [n.id, n]));
    const runs = WHEN.map(when => ({ when, all: nodesRunBy(nodes.filter(r => starts(r.data?.nodeType) === when), nodes, edges) }));
    const running = new Set(runs.flatMap(r => r.all.map(n => n.id)));
    for (const { when, all } of runs) {
      for (const n of all) {
        const type = n.data?.nodeType, config = n.data?.config ?? {};
        if (type === 'runStateMachine') machine(String(config.attributeId ?? ''), when);
        const place = placeOf(n.id), key = `${JSON.stringify(place)} ${n.id}`;
        if (done.has(key)) continue; // under two events
        done.add(key);
        found.push({
          type, config, when, place,
          from: input => {
            const wire = edges.find(e => e.target === n.id && e.targetHandle === input);
            return wire && { node: byId.get(wire.source), output: wire.sourceHandle };
          },
          feeds: output => edges.some(e => e.source === n.id && e.sourceHandle === output && running.has(e.target)),
        });
      }
    }
  };

  /** Under a Division Event a machine only does what is under "when divided". */
  const machine = (attributeId: string, when: When): void => {
    const key = `${attributeId} ${when}`, divided = when === 'divided';
    if (done.has(key)) return; // also a diagram that runs itself, which is an error
    done.add(key);
    const d = diagramOf(model, attributeId);
    if (!d) return;
    if (!divided) d.arrows.forEach(a => { if (a.exits.length > 0) formula(a, attributeId, when); });
    for (const def of graphsOf(model, attributeId, d, divided)) {
      graph(def.nodes, def.edges, type => (DIAGRAM_START(type) ? when : undefined), { diagram: attributeId, graphs: [def.id] });
    }
  };
  const formula = ({ id, check }: DiagramArrow, diagram: string, when: When): void => {
    const key = `${diagram} ${id}`;
    if (check.kind !== 'formula' || done.has(key)) return;
    done.add(key);
    for (const x of check.inputs) {
      if (x.kind !== 'agentCount') continue;
      found.push({
        type: x.among === 'nearby' ? 'getNearbyAgents' : 'getBondedAgents', config: {}, when, place: { diagram, arrow: id, graphs: [] },
        formula: x, from: () => undefined, feeds: () => true,
      });
    }
  };

  graph(model.agentGraphNodes ?? [], model.agentGraphEdges ?? [],
    type => (type === 'divisionEvent' ? 'divided' : OFTEN.has(type) ? 'often' : OTHER_EVENTS.has(type) || WHOLE_MODEL_ROOTS.has(type) ? 'sometimes' : undefined), { graphs: [] });
  return found;
}

const scans = new WeakMap<GraphNode[], { of: unknown[]; list: RunningNode[] }>();
const NONE: GraphNode[] = [];

/** Everything that the agents' rules run, also while the model has no agents. Kept by what it
 *  is read from, as the same rules come in many copies of a model. */
export function runningNodes(model: CAModel): RunningNode[] {
  const nodes = model.agentGraphNodes ?? NONE, known = scans.get(nodes);
  const of = [model.agentGraphEdges, model.macroDefs, model.agentAttributes, model.attributes];
  if (known && known.of.every((x, i) => x === of[i])) return known.list;
  const list = scan(model);
  scans.set(nodes, { of, list });
  return list;
}

// --- the events ------------------------------------------------------------------

/** An event node of the rules. */
export interface RuleEvent {
  rules: 'cells' | 'agents';
  type: string;
  config: Readonly<Record<string, unknown>>;
  place: RulePlace;
  /** Nothing is connected to it, so it runs nothing. */
  empty: boolean;
  /** The tags whose diagrams it runs, also from inside other diagrams. */
  diagrams: string[];
}

/** Every event in the graph of the cells or of the agents, with the diagrams it runs. They are
 *  read as drawn here too: a diagram with an error does not vanish. */
export function ruleEvents(model: CAModel, rules: 'cells' | 'agents'): RuleEvent[] {
  const [given, wires] = rules === 'cells' ? [model.graphNodes, model.graphEdges] : [model.agentGraphNodes, model.agentGraphEdges];
  const { nodes, edges, placeOf } = opened(model, given ?? NONE, wires ?? [], { ...(rules === 'cells' && { rules }), graphs: [] });
  const runBy = (starts: GraphNode[], all: GraphNode[], wired: GraphEdge[]): string[] =>
    nodesRunBy(starts, all, wired).filter(n => n.data?.nodeType === 'runStateMachine').map(n => String(n.data.config?.attributeId ?? ''));
  return nodes.filter(n => OTHER_EVENTS.has(n.data?.nodeType) || WHOLE_MODEL_ROOTS.has(n.data?.nodeType)).map(event => {
    const type = event.data.nodeType, found = new Set<string>();
    const follow = (ids: string[]): void => ids.forEach(id => {
      const d = found.has(id) ? undefined : diagramOf(model, id);
      if (!d) return;
      found.add(id);
      for (const def of graphsOf(model, id, d, type === 'divisionEvent')) {
        const inside = opened(model, def.nodes, def.edges, { diagram: id, graphs: [def.id] });
        follow(runBy(inside.nodes.filter(n => DIAGRAM_START(n.data?.nodeType)), inside.nodes, inside.edges));
      }
    });
    follow(runBy([event], nodes, edges));
    return {
      rules, type, config: event.data.config ?? {}, place: placeOf(event.id), diagrams: [...found],
      empty: !edges.some(e => e.source === event.id && e.sourceHandle?.startsWith('output_flow_')),
    };
  });
}
