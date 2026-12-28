/**
 * What a rule stores fits the type of its place, alike on every engine.
 *
 * YES OR NO is Yes when it is not 0. The stores of the engines differ: a Uint8Array and the bytes of WASM cut 0.5 and 256 to
 * 0, the shaders ask "not 0". So a value that a rule stores as Binary (an attribute, a
 * variable, an indicator, an attribute of a bond) and that may be something other than 0 or
 * 1 goes through a Logic node (`value OR No`) first. One shared rewrite before the
 * compilers, so there is nothing for each of them to emit. A value known to be 0 or 1 is
 * left alone, and with it the code of every model that stores nothing else.
 *
 * A WHOLE NUMBER is cut (2.7 is 2, -2.7 is -2). Attributes and lists do that by themselves;
 * for a variable and an indicator, which are plain numbers on some engines, the node gets
 * the mark `_cut` and each compiler cuts there.
 */
import type { Attribute, CAModel, GraphEdge, GraphNode } from '../../../model/types';
import { agentAttrsOf, bondAttrsOf, cellAttrsOf } from '../../../model/attributeScope';
import { bondAttrPortId } from '../bondAttrPorts';
import { getNodeDef } from '../nodes/registry';
import type { TraceOriginMap } from './traceOrigin';

type Config = GraphNode['data']['config'];
/** The attributes a node of this graph names, by the table it takes them from. */
interface Binaries { own: Set<string>; field: Set<string>; bond: Set<string>; variables: Set<string>; lists: Set<string>; indicators: Set<string>; model: Set<string> }

/** Nodes that store their `value` in an attribute of the cells or agents of this graph. */
const STORES_OWN = new Set(['setAttribute', 'setCellAtPosition', 'setNeighborhoodAttribute', 'setNeighborAttributeByIndex']);
const FORMS_BOND = new Set(['formBond', 'rewireBond']);
const IN = 'input_value_', OUT = 'output_value_';

const binaryIds = (list: readonly { id: string; type?: string; dataType?: string }[]): Set<string> =>
  new Set(list.filter(a => (a.type ?? a.dataType) === 'bool').map(a => a.id));

function binariesOf(model: CAModel, side: 'cells' | 'agents'): Binaries {
  const variables = (side === 'cells' ? model.variables : model.agentVariables) ?? [];
  const cells: Attribute[] = cellAttrsOf(model);
  return {
    own: binaryIds(side === 'cells' ? cells : agentAttrsOf(model)),
    field: side === 'cells' ? new Set() : binaryIds(cells),
    bond: side === 'cells' ? new Set() : binaryIds(bondAttrsOf(model)),
    variables: binaryIds(variables.filter(v => v.kind !== 'array')),
    lists: binaryIds(variables.filter(v => v.kind === 'array')),
    indicators: binaryIds((model.indicators ?? []).filter(d => d.kind === 'standalone')),
    model: binaryIds(model.attributes.filter(a => a.isModelAttribute)),
  };
}

/** The ports of a node whose value ends up in something Binary. */
function storedAsBinary(type: string, config: Config, b: Binaries): string[] {
  const attr = String(config.attributeId ?? '');
  if (STORES_OWN.has(type)) return config._whole === undefined && b.own.has(attr) ? ['value'] : [];
  if (type === 'setVariable') return b.variables.has(String(config.variableId)) ? ['value'] : [];
  if (type === 'setArrayElement') return b.lists.has(String(config.variableId)) ? ['value'] : [];
  if (type === 'setIndicator') return b.indicators.has(String(config.indicatorId)) ? ['value'] : [];
  if (type === 'setBondAttribute') return b.bond.has(attr) ? ['value'] : [];
  if (type === 'affectCellsUnder') return ['set', 'max', 'min'].includes(String(config.op)) && b.field.has(attr) ? ['value'] : [];
  if (FORMS_BOND.has(type)) return [...b.bond].map(bondAttrPortId);
  return [];
}

/** Nodes that store their `value` in a variable or an indicator, and where they name it. */
const STORES_NUMBER: Record<string, string> = { setVariable: 'variableId', setArrayElement: 'variableId', setIndicator: 'indicatorId', updateIndicator: 'indicatorId' };

/** The variables of this graph and the indicators that hold whole numbers. */
function wholeIn(model: CAModel, side: 'cells' | 'agents'): Set<string> {
  const written = (model.indicators ?? []).filter(d => d.kind === 'standalone');
  return new Set([...((side === 'cells' ? model.variables : model.agentVariables) ?? []), ...written].filter(x => x.dataType === 'integer' || x.dataType === 'tag').map(x => x.id));
}

export function fitStoredKinds(
  nodes: GraphNode[], edges: GraphEdge[], model: CAModel, side: 'cells' | 'agents',
): { nodes: GraphNode[]; edges: GraphEdge[]; origin?: TraceOriginMap } {
  const b = binariesOf(model, side), whole = wholeIn(model, side);
  if (Object.values(b).every((ids: Set<string>) => ids.size === 0) && whole.size === 0) return { nodes, edges };

  const byId = new Map(nodes.map(n => [n.id, n]));
  const wire = new Map<string, GraphEdge>();
  for (const e of edges) if (e.targetHandle.startsWith(IN)) wire.set(`${e.target}:${e.targetHandle.slice(IN.length)}`, e);

  /** Does this output only ever give 0 or 1? */
  const zeroOrOne = (nodeId: string, port: string, seen: ReadonlySet<string>): boolean => {
    const n = byId.get(nodeId);
    if (!n || seen.has(nodeId)) return false;
    const type = n.data.nodeType, config = n.data.config ?? {}, attr = String(config.attributeId ?? '');
    if (getNodeDef(type)?.ports.some(p => p.kind === 'output' && p.id === port && p.dataType === 'bool')) return true;
    switch (type) {
      case 'getConstant': return config.constType === 'bool' || ['0', '1'].includes(String(config.constValue));
      case 'getRandom': return config.randomType === 'bool';
      case 'getCellAttribute': case 'getAgentAttribute': case 'getNeighborAttributeByIndex': return b.own.has(attr);
      case 'getModelAttribute': return b.model.has(attr);
      case 'getBondAttribute': return b.bond.has(attr);
      case 'getVariable': return b.variables.has(String(config.variableId));
      case 'getIndicator': return b.indicators.has(String(config.indicatorId));
      case 'valueSwitch': {
        const within = new Set(seen).add(nodeId);
        return ['ifValue', 'elseValue'].every(p => {
          const from = wire.get(`${nodeId}:${p}`);
          return from ? zeroOrOne(from.source, from.sourceHandle.slice(OUT.length), within) : isZeroOrOne(config[`_port_${p}`]);
        });
      }
      default: return false;
    }
  };

  const origin: TraceOriginMap = new Map(), added: GraphNode[] = [], moved = new Map<GraphEdge, string>(), typed = new Map<string, Config>();
  for (const n of nodes) {
    const config = n.data.config ?? {};
    if (whole.has(String(config[STORES_NUMBER[n.data.nodeType] ?? ''])) && (wire.has(`${n.id}:value`) || !Number.isInteger(Number(config._port_value ?? 0)))) {
      typed.set(n.id, { ...config, _cut: true });
    }
    for (const port of storedAsBinary(n.data.nodeType, config, b)) {
      const from = wire.get(`${n.id}:${port}`);
      if (!from) {
        const key = `_port_${port}`, written = config[key];
        if (!isZeroOrOne(written)) typed.set(n.id, { ...(typed.get(n.id) ?? config), [key]: '1' });
      } else if (!zeroOrOne(from.source, from.sourceHandle.slice(OUT.length), new Set())) {
        const id = `${n.id}__yes_${port}`;
        added.push({ id, type: 'caNode', position: n.position, data: { nodeType: 'logicOperator', config: { operation: 'OR' } } });
        origin.set(id, { nodeId: n.id });
        moved.set(from, id);
      }
    }
  }
  if (added.length + typed.size === 0) return { nodes, edges };
  return {
    nodes: [...nodes.map(n => (typed.has(n.id) ? { ...n, data: { ...n.data, config: typed.get(n.id)! } } : n)), ...added],
    edges: edges.flatMap(e => {
      const id = moved.get(e);
      return id === undefined ? [e] : [
        { ...e, target: id, targetHandle: `${IN}a` },
        { id: `${id}__e`, source: id, sourceHandle: `${OUT}result`, target: e.target, targetHandle: e.targetHandle },
      ];
    }),
    origin,
  };
}

/** A value written into the node itself: a number other than 0 and 1 is the only odd one. */
function isZeroOrOne(written: Config[string] | undefined): boolean {
  const number = Number(written ?? 0);
  return written === '' || !Number.isFinite(number) || number === 0 || number === 1;
}
