import type { CAModel, GraphNode } from '../model/types';
import { cellFieldAttrsOf } from '../model/attributeScope';
import { arrowOf, attributeOf } from '../model/diagramEdits';
import { elementName, idsOf, ownedGraphName } from '../model/stateMachine';
import { getNodeDef } from '../modeler/vpl/nodes/registry';
import { arrowName } from './machineText';
import { macroDefPath, resolveRecordOrigin, type TraceEntry, type TraceGraphKind, type TracePause } from './traceState';
import { approximateReason } from './traceValues';

// ---------------------------------------------------------------------------
// Model lookups — one place that knows how to find a user node in ANY graph
// ---------------------------------------------------------------------------

/** Every node list a record can resolve into: the two top-level graphs plus
 *  every macro DEF's own subgraph (a macro-scoped origin names a node inside a
 *  def, which lives in none of the top-level lists). The P3 chip's own rule. */
function allNodeLists(model: CAModel): GraphNode[][] {
  const lists: GraphNode[][] = [
    (model.graphNodes || []) as GraphNode[],
    (model.agentGraphNodes || []) as GraphNode[],
  ];
  for (const def of model.macroDefs || []) lists.push((def.nodes || []) as GraphNode[]);
  return lists;
}

export function findNode(model: CAModel, id: string): GraphNode | undefined {
  for (const nodes of allNodeLists(model)) {
    const n = nodes.find(nn => nn.id === id);
    if (n) return n;
  }
  return undefined;
}

/** A user node's display name: its own label, else the node TYPE's label (the
 *  agent spelling when the node belongs to the agent graph), else the raw id.
 *
 *  ⚠ The kind is passed IN rather than read from `getActiveGraphKind()`. The
 *  shipped `displayNodeLabel` reads that module global, and a readout must not
 *  re-word itself because the user switched sub-tabs — the P3 pause chip's own
 *  rule, applied to every label this panel prints. */
export function labelOfNode(n: GraphNode | undefined, fallbackId: string, kind: TraceGraphKind): string {
  if (!n) return fallbackId;
  const userLabel = (n.data as { label?: string } | undefined)?.label;
  if (userLabel) return userLabel;
  const def = getNodeDef((n.data as { nodeType?: string } | undefined)?.nodeType ?? '');
  if (!def) return fallbackId;
  return (kind === 'agents' && def.agentLabel) ? def.agentLabel : def.label;
}

function nodeLabel(model: CAModel, id: string, kind: TraceGraphKind): string {
  return labelOfNode(findNode(model, id), id, kind);
}

/** Resolve a LOWERED id to `{ label, macroName }`. The macro name is the DEF's,
 *  because that is the name the user sees on the editor's scope breadcrumb. */
export function resolveLabel(
  model: CAModel, loweredId: string, kind: TraceGraphKind,
): { label: string; macroName?: string; nodeId: string; portId?: string } {
  const o = resolveRecordOrigin(loweredId, kind);
  if (o.nodeId.startsWith('linked:')) return { label: 'a linked colour pass', nodeId: o.nodeId };
  const defPath = macroDefPath(o.macroPath ?? []);
  const macroName = graphName(model, defPath[defPath.length - 1]);
  return {
    label: nodeLabel(model, o.nodeId, kind),
    ...(macroName ? { macroName } : {}),
    nodeId: o.nodeId,
    ...(o.portId ? { portId: o.portId } : {}),
  };
}

/** What the user calls the graph a node is in: a macro, or a graph of a state diagram,
 *  "Stem: leave". Undefined for the rules. */
export function graphName(model: CAModel, defId: string | undefined): string | undefined {
  const def = defId === undefined ? undefined : (model.macroDefs || []).find(d => d.id === defId);
  const attr = def?.owner && attributeOf(model, def.owner.attributeId);
  return attr ? `${attr.name}, ${ownedGraphName(attr, def!.owner!)}` : def?.name;
}

/** The name of a state, group or arrow. */
export function partName(model: CAModel, attributeId: string, elementId: string): string {
  const attr = attributeOf(model, attributeId), arrow = attr?.diagram && arrowOf(attr.diagram, elementId);
  if (!attr || !idsOf(attr.diagram).some(id => id === elementId || id === arrow?.id)) return '(deleted)';
  return arrow ? arrowName(attr, arrow) : elementName(attr, elementId);
}

/** Why a breakpoint paused the run. */
export function pausedText(model: CAModel, paused: TracePause, kind: TraceGraphKind): string {
  if (paused.entered) return `paused: ${attributeOf(model, paused.entered)?.name ?? ''} is ${partName(model, paused.entered, paused.nodeId)} now`;
  const mark = resolveRecordOrigin(paused.nodeId, kind).machine;
  return `paused at ${mark?.part === 'take' ? partName(model, mark.attributeId, mark.at!) : resolveLabel(model, paused.nodeId, kind).label}`;
}

/** Why a trace may differ from what the generation really does; undefined when it does not. */
export function approximateNote(model: CAModel, entry: TraceEntry): string | undefined {
  if (!entry.approximate) return undefined;
  return approximateReason({
    // The worker's own term leads; everything below is the fallback for a
    // reply that carries none (P7b / F6).
    ...(entry.approximateReason !== undefined ? { term: entry.approximateReason } : {}),
    asyncCells: model.properties.updateMode === 'asynchronous',
    // `agentUpdateMode` defaults to ASYNC when unset (the engine's own
    // default), so an absent field is the asynchronous case, not the safe one.
    agentsAsync: model.centerBased?.agentUpdateMode !== 'sync',
    agentsWriteField: !!model.topologyMode?.agents && cellFieldAttrsOf(model).length > 0,
    usesRng: false,
    webgpu: false,
    kind: entry.graphKind,
  });
}
