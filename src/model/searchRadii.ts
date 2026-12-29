import type { CAModel, CenterBasedConfig, DiagramArrow, GraphEdge, GraphNode, MacroOwner } from './types';
import { CENTER_BASED_DEFAULTS, cbNum } from './centerBased';
import { AGENT_SEARCH_TYPES } from '../modeler/vpl/compiler/agentHashWalk';
import { densityRadiusActive } from '../modeler/vpl/compiler/densityExpand';
import { nodesRunBy } from '../modeler/vpl/compiler/divisionUse';
import { expandMacros } from '../modeler/vpl/compiler/macroExpand';
import { OTHER_EVENTS, WHOLE_MODEL_ROOTS } from '../modeler/vpl/compiler/modelAttrWrites';
import { multiAttrSlotIndices, slotAttrKey, slotPortId } from '../modeler/vpl/compiler/multiAttrExpand';
import { collapseReroutes } from '../modeler/vpl/compiler/rerouteCollapse';

/**
 * HOW FAR THE RULES OF A MODEL LOOK FOR AGENTS: every search that runs, with its radius if
 * that is known before the run, and where the user finds it. The size of the bins, the row
 * in Properties and the drawn vision all ask here.
 *
 * It reads the DIAGRAMS of state machines as they are drawn, not the nodes they become: a
 * diagram with one error becomes no nodes at all, and the answer must not jump while
 * somebody is in the middle of an edit. A macro is opened for each use, so a radius that is
 * given to it from outside is known for each. What no event runs does not count.
 */

/** Where a search stands. */
export interface SearchPlace {
  /** The tag whose diagram it belongs to. */
  diagram?: string;
  /** The arrow whose formula it is. A search in a formula has no node. */
  arrow?: string;
  /** The graphs to open, from the outside in: macros, and a check or an action of the diagram. */
  graphs: string[];
  node?: string;
}

export interface AgentSearch {
  nodeType: string;
  /** Undefined: calculated while running. */
  radius?: number;
  /** The model attribute the radius is read from. `radius` is then its value in the file,
   *  and a slider or a rule can change it during a run. */
  attributeId?: string;
  /** It runs in every generation (or for every picture): not only at the start, now and then,
   *  when painting, or at a division. */
  often: boolean;
  /** The half angle of Get Agents In View and Sense Hemifield, and other settings of the node. */
  config: Readonly<Record<string, unknown>>;
  place: SearchPlace;
}

const RADIUS = 'input_value_radius';

/** What starts a search. In this order: one that also runs `often` counts as that. */
const WHEN = ['often', 'sometimes', 'divided'] as const;
type When = typeof WHEN[number];
const OFTEN: ReadonlySet<string> = new Set(['behaviourStep', 'agentOutputMapping']);

function findSearches(model: CAModel): AgentSearch[] {
  if (!model.topologyMode?.agents) return [];
  const found: AgentSearch[] = [];
  const done = new Set<string>();

  /** `starts`: does this type of node start something, and when? */
  const graph = (
    given: GraphNode[], wires: GraphEdge[], starts: (type: string) => When | undefined, at: SearchPlace,
  ): void => {
    const open = expandMacros(given, wires, model);
    const { nodes, edges } = collapseReroutes(open.nodes, open.edges);
    const byId = new Map(nodes.map(n => [n.id, n]));

    const placeOf = (id: string): SearchPlace => {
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
    const radiusOf = (n: GraphNode): Pick<AgentSearch, 'radius' | 'attributeId'> => {
      const wire = edges.find(e => e.target === n.id && e.targetHandle === RADIUS), from = wire && byId.get(wire.source);
      if (!from) return known(n.data.config?._port_radius, 5);
      const config = from.data.config ?? {};
      if (from.data.nodeType === 'getConstant') {
        const { constType, constValue } = config;
        return known(constType === 'bool' ? Number(constValue === 'true') : constType === 'float' ? constValue : parseInt(String(constValue), 10), 0);
      }
      if (from.data.nodeType !== 'getModelAttribute') return {};
      const slot = multiAttrSlotIndices(config).find(i => wire.sourceHandle === `output_value_${slotPortId(i)}`);
      const id = String((slot === undefined ? config.attributeId : config[slotAttrKey(slot)]) ?? '');
      const attr = model.attributes.find(a => a.id === id && a.isModelAttribute);
      return attr?.type === 'integer' || attr?.type === 'float' ? { ...known(attr.defaultValue, 0), attributeId: id } : {};
    };

    for (const when of WHEN) {
      for (const n of nodesRunBy(nodes.filter(r => starts(r.data?.nodeType) === when), nodes, edges)) {
        const type = n.data?.nodeType, config = n.data?.config ?? {};
        if (type === 'runStateMachine') machine(String(config.attributeId ?? ''), when);
        if (!AGENT_SEARCH_TYPES.has(type) && !(type === 'neighbourCensus' && config.source === 'nearby')
          && !(type === 'neighbourDensity' && densityRadiusActive(n.id, config, edges))) continue;
        const place = placeOf(n.id), key = `${JSON.stringify(place)} ${n.id}`;
        if (done.has(key)) continue; // under two events
        done.add(key);
        found.push({ nodeType: type, ...radiusOf(n), often: when === 'often', config, place });
      }
    }
  };

  /** Under a Division Event a machine only does what is under "when divided". */
  const machine = (attributeId: string, when: When): void => {
    const key = `${attributeId} ${when}`, divided = when === 'divided';
    if (done.has(key)) return; // also a diagram that runs itself, which is an error
    done.add(key);
    const attr = model.agentAttributes?.find(a => a.id === attributeId) ?? model.attributes.find(a => a.id === attributeId && a.isModelAttribute);
    const d = attr?.diagram;
    if (!d) return;
    if (!divided) d.arrows.forEach(a => { if (a.exits.length > 0) formula(a, attributeId, when); });
    const owns = ({ role, elementId }: MacroOwner): boolean => (role === 'divided') === divided && (
      role === 'check' ? d.arrows.some(a => a.id === elementId && a.check.kind === 'graph')
        : role === 'action' ? d.arrows.some(a => a.exits.some(x => x.id === elementId))
          : d.states.some(s => s.id === elementId) || d.groups.some(g => g.id === elementId));
    for (const def of model.macroDefs ?? []) {
      if (def.owner?.attributeId !== attributeId || !owns(def.owner)) continue;
      graph(def.nodes, def.edges,
        type => (type === 'macroInput' || type === 'macroOutput' ? when : undefined), { diagram: attributeId, graphs: [def.id] });
    }
  };
  const formula = ({ id, check }: DiagramArrow, diagram: string, when: When): void => {
    const key = `${diagram} ${id}`;
    if (check.kind !== 'formula' || done.has(key)) return;
    done.add(key);
    for (const x of check.inputs) {
      if (x.kind !== 'agentCount' || x.among !== 'nearby' || !x.radius?.trim() || !Number.isFinite(Number(x.radius))) continue;
      found.push({ nodeType: 'getNearbyAgents', radius: Math.abs(Number(x.radius)), often: when === 'often', config: {}, place: { diagram, arrow: id, graphs: [] } });
    }
  };

  graph(model.agentGraphNodes ?? [], model.agentGraphEdges ?? [],
    type => (type === 'divisionEvent' ? 'divided' : OFTEN.has(type) ? 'often' : OTHER_EVENTS.has(type) || WHOLE_MODEL_ROOTS.has(type) ? 'sometimes' : undefined), { graphs: [] });
  return found;
}

/** A number as the compilers read it. */
function known(value: unknown, otherwise: number): { radius: number } {
  const n = parseFloat(String(value));
  return { radius: Math.abs(Number.isFinite(n) ? n : otherwise) };
}

const searches = new WeakMap<CAModel, AgentSearch[]>();

/** Every search for agents that the rules of the model run. */
export function agentSearches(model: CAModel): AgentSearch[] {
  let list = searches.get(model);
  if (!list) searches.set(model, list = findSearches(model));
  return list;
}

/** The search that looks furthest, of those whose radius is known. */
export function furthestSearch(model: CAModel): AgentSearch | undefined {
  return agentSearches(model).reduce<AgentSearch | undefined>(
    (far, s) => (s.radius !== undefined && s.radius > (far?.radius ?? -1) ? s : far), undefined);
}

/** What the size of the bins is made for: the largest radius that is known, and the usual
 *  size when all are calculated while running. 0: nothing searches. */
export function searchReach(model: CAModel): number {
  return furthestSearch(model)?.radius ?? (agentSearches(model).length > 0 ? CENTER_BASED_DEFAULTS.neighbourQueryRadius : 0);
}

/** What the bins are made for: the reach of the rules, or the number of an old file. */
export const binReach = (model: CAModel): number =>
  (model.centerBased?.searchBins === 'auto' ? searchReach(model) : cbNum(model.centerBased, 'neighbourQueryRadius'));

/** The settings as they are written into a file. An app from before `searchBins` only finds
 *  what is within the number, so it gets the reach of the rules; this one never reads it. */
export function centerBasedForFile(model: CAModel): CenterBasedConfig | undefined {
  const cfg = model.centerBased;
  return cfg?.searchBins !== 'auto' ? cfg : { ...cfg, neighbourQueryRadius: searchReach(model) || CENTER_BASED_DEFAULTS.neighbourQueryRadius };
}
