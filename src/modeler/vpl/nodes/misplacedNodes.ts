import type { CAModel, GraphEdge, GraphNode } from '../../../model/types';
import { inputBrushKindForNode } from '../../../model/inputMappingParams';
import { NEEDS_THE_STEP } from '../compiler/agentAbi';
import { nodesRunBy } from '../compiler/divisionUse';
import { expandMacros } from '../compiler/macroExpand';
import { expandMultiAttrs } from '../compiler/multiAttrExpand';
import { AGENT_SELF_ONLY_TYPES, AGENT_SELF_ONLY_WHEN_UNWIRED, CELL_SELF_ONLY_TYPES, WHOLE_MODEL_WHEN_NAMED } from '../compiler/needsOne';
import { collapseReroutes } from '../compiler/rerouteCollapse';
import { getNodeDef } from './registry';

// NODES UNDER AN EVENT THAT CANNOT RUN THEM. The function of an event has only what the event
// can give: a Grid Init Event has no cell, an Agent Init Event has no agents yet, and so on.
// A node that asks for more would fail in the worker with a bare "idx is not defined".
//
// ONE answer for both who ask: the editor marks the nodes (`misplacedIssues`), and the compiler
// leaves the function out and says the same (`misplacedNodes`, on its flat graph).

/** These run every node of their graph. */
const RUNS_ALL: ReadonlySet<string> = new Set(['step', 'behaviourStep', 'periodicStep', 'agentOutputMapping']);

export interface Misplaced { id: string; root: string; why: string }

const CREATE = 'which runs once and only creates agents: Create Agent, then Set Agent Position / Radius / Attribute, then Add Agent To World.';

/** Why `n` cannot run under `root`, for after the node's name. */
function whyNotUnder(root: GraphNode, n: GraphNode, model: CAModel, wired: (id: string, port: string) => boolean): string {
  const type = n.data.nodeType, at = root.data.nodeType;
  if (WHOLE_MODEL_WHEN_NAMED.has(type)) {
    const { attributeId } = n.data.config;
    // None chosen yet: another mark says so. One value of the whole model: needs no cell or agent.
    if (!attributeId || model.attributes.some(a => a.id === attributeId && a.isModelAttribute)) return '';
  }
  const spawner = at === 'agentInputMapping' && inputBrushKindForNode(at, root.data.config, model) === 'spawner';
  if (at === 'agentInit' || at === 'agentPeriodic' || spawner) {
    if (!AGENT_SELF_ONLY_TYPES.has(type) && !(type in AGENT_SELF_ONLY_WHEN_UNWIRED)) return '';
    const port = spawner && type === 'killAgent' ? 'agentId' : AGENT_SELF_ONLY_WHEN_UNWIRED[type];
    if (port && wired(n.id, port)) return '';
    return at === 'agentInit' ? `in the Agent Init Event, ${CREATE}`
      : at === 'agentPeriodic' ? `in a Population Periodic Event, ${CREATE} For a rule that runs for every agent, use an Agent Periodic Step.`
        : `in an Input Mapping with a Spawner brush, ${CREATE} To change the agents under the brush, choose the Editor brush for this mapping.`;
  }
  switch (at) {
    case 'gridInit': case 'gridPeriodic':
      if (!CELL_SELF_ONLY_TYPES.has(type) && !WHOLE_MODEL_WHEN_NAMED.has(type)) return '';
      return `in the ${getNodeDef(at)!.label}, which runs once for the whole grid, not for each cell. Use Set Cell (at Position) here, `
        + `or put it under the ${at === 'gridInit' ? 'Init Event' : 'Generation Step'}, which runs for every cell.`;
    case 'initEvent': case 'inputColor': case 'outputMapping':
      return type === 'markCellUpdated' ? 'here. It tells a running generation to leave a cell out, so use it in the Generation Step.' : '';
    case 'divisionEvent':
      return NEEDS_THE_STEP.division.has(type) ? 'right after a division. Use it in the Behaviour Step.' : '';
    case 'agentInputMapping':
      return NEEDS_THE_STEP.input.has(type) ? 'in an Input Mapping. Use it in the Behaviour Step.' : '';
  }
  return '';
}

/** Every misplaced node of a graph without macros. */
export function misplacedNodes(nodes: GraphNode[], edges: GraphEdge[], model: CAModel): Misplaced[] {
  const wires = new Set(edges.map(e => `${e.target} ${e.targetHandle}`));
  const wired = (id: string, port: string): boolean => wires.has(`${id} input_value_${port}`);
  return nodes.filter(n => getNodeDef(n.data.nodeType)?.category === 'event' && !RUNS_ALL.has(n.data.nodeType)).flatMap(root => nodesRunBy([root], nodes, edges).flatMap(n => {
    const why = whyNotUnder(root, n, model, wired);
    return why ? [{ id: n.id, root: root.id, why: `"${getNodeDef(n.data.nodeType)?.label}" does not work ${why}` }] : [];
  }));
}

/** Does the code of an event ask for an agent that the event does not have? Some misplaced
 *  nodes only do nothing there (Get Agent Position without a wired Agent gives 0): they are
 *  marked, and the function still runs. */
export function failsWithoutAgent(code: string): boolean {
  const body = code.indexOf('{'), given: string[] = code.slice(0, body).match(/\w+/g) ?? [];
  return (code.slice(body).match(/\b(?:idx|colorIdx|highWater|_alive|_killRequest)\b/g) ?? []).some(name => !given.includes(name));
}

type Issues = Map<string, Set<string>>;
const last: Partial<Record<'cells' | 'agents', { of: unknown[]; issues: Issues }>> = {};

/** The marks of a node on the canvas of `kind`, or in the macro `openMacro` that is open there.
 *  A macro is marked for a node inside it. */
export function misplacedIssues(nodeId: string, model: CAModel, kind: 'cells' | 'agents', openMacro = ''): string[] {
  const canvas = (kind === 'cells' ? model.graphNodes : model.agentGraphNodes) ?? [], wires = (kind === 'cells' ? model.graphEdges : model.agentGraphEdges) ?? [];
  const of = [canvas, wires, model.macroDefs, model.attributes, model.agentMappings];
  if (!last[kind] || of.some((part, k) => part !== last[kind]!.of[k])) {
    const flat = expandMacros(canvas, wires, model);
    const direct = collapseReroutes(flat.nodes, flat.edges);
    const single = expandMultiAttrs(direct.nodes, direct.edges, model);
    const issues: Issues = new Map();
    for (const { id, why } of misplacedNodes(single.nodes, single.edges, model)) {
      const placed = single.origin?.get(id)?.nodeId ?? id, from = flat.origin?.get(placed);
      let shownIn = '', level: GraphNode[] | undefined = canvas; // the canvas, then the macro of each step inwards
      for (const step of from ? [...from.macroPath ?? [], from.nodeId] : [placed]) {
        const key = `${shownIn}/${step}`;
        issues.set(key, (issues.get(key) ?? new Set()).add(why));
        shownIn = String(level?.find(n => n.id === step)?.data.config.macroDefId ?? '');
        level = model.macroDefs?.find(d => d.id === shownIn)?.nodes;
      }
    }
    last[kind] = { of, issues };
  }
  return [...last[kind]!.issues.get(`${openMacro}/${nodeId}`) ?? []];
}
