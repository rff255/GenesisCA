/**
 * The rule graphs of the Help. `scripts/check-help.mjs` compares every node, setting and port
 * in here with the catalogue, so an example cannot show something that does not exist.
 */
import { EMPTY_MODEL } from '../model/defaultModel';
import type { Attribute, CAModel, GraphEdge, GraphNode, MacroDef } from '../model/types';
import { getEffectivePorts } from '../modeler/vpl/effectivePorts';
import type { ActiveGraphKind } from '../modeler/vpl/graphState';
import type { NodeConfig } from '../modeler/vpl/types';
import { getNodeDef } from '../modeler/vpl/nodes/registry';

export interface Example {
  kind: ActiveGraphKind;
  model: CAModel;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Before it is measured: about what it will be, so that the page does not jump. */
  height: number;
}

type Place = [x: number, y: number, type: string, config?: NodeConfig];

/**
 * `nodes`: a short name → place, type and settings (the rest of the settings are the defaults).
 * `wires`: `'a.port > b.port'`, separated by commas or new lines.
 */
function example(p: {
  kind?: ActiveGraphKind; height: number; model?: Partial<CAModel>; nodes: Record<string, Place>; wires: string;
}): Example {
  const model: CAModel = { ...EMPTY_MODEL, ...p.model };
  const nodes = Object.entries(p.nodes).map(([id, [x, y, nodeType, config]]): GraphNode => ({
    id, type: 'caNode', position: { x, y }, data: { nodeType, config: { ...getNodeDef(nodeType)?.defaultConfig, ...config } },
  }));
  const port = (end: string, kind: 'input' | 'output'): { node: string; handle: string } => {
    const [node = '', id = ''] = end.trim().split('.');
    const data = nodes.find(n => n.id === node)?.data;
    const found = data && getEffectivePorts(data.nodeType, data.config, model)[kind === 'input' ? 'inputs' : 'outputs'].find(q => q.id === id);
    if (!found) throw new Error(`Help example: no ${kind} "${id}" on "${node}"`);
    return { node, handle: `${kind}_${found.category}_${id}` };
  };
  const edges = p.wires.split(/[,\n]/).filter(w => w.trim()).map((w, i): GraphEdge => {
    const [a = '', b = ''] = w.split('>');
    const from = port(a, 'output'), to = port(b, 'input');
    return { id: `e${i}`, source: from.node, sourceHandle: from.handle, target: to.node, targetHandle: to.handle };
  });
  return { kind: p.kind ?? 'cells', model, nodes, edges, height: p.height };
}

const attribute = (a: Partial<Attribute> & Pick<Attribute, 'id' | 'name' | 'type'>): Attribute =>
  ({ description: '', isModelAttribute: false, defaultValue: '', ...a });

export type { MacroDef };
export { attribute, example };
