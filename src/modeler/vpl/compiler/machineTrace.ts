import type { CAModel, GraphNode } from '../../../model/types';
import type { TraceOrigin, TraceOriginMap } from './traceOrigin';

/**
 * RULE TRACE AND STATE MACHINES. `stateMachines.ts` turns a machine into ordinary nodes,
 * and those are what a trace records. The user never drew them, so each one says here
 * whom it stands for, and `machineOrigins` writes that into the table that gives a
 * record its place.
 *
 * THE PATH OF A RECORD goes through the Run State Machine node as if it were a macro:
 * `[…, <the Run node>, <the owned graph's id>, …]`. The generated macro is not in it, nor
 * is the number of the node that placed the owned graph (`k14` means another graph in
 * every machine). An owned graph is placed once per machine, so its own id is enough.
 */

/** Which part of a machine a generated node is. */
export interface MachineMark {
  attributeId: string;
  /** `run`: the Run node, one per run of the machine. `from`: reads the state. `test`: an
   *  arrow is tested (`at`: the arrow). `input`: gives the value of input `name` of its
   *  formula, at its port `out`. `take`: an exit was chosen (`at`: the exit, `to`: the option it leads to).
   *  `arrive`: the state is set. `other`: nothing a user would call a step. */
  part: 'run' | 'from' | 'test' | 'input' | 'take' | 'arrive' | 'other';
  at?: string;
  name?: string;
  out?: string;
  to?: number;
}

/** Whom a generated node stands for. */
export interface MadeFor {
  /** The user's node in the same graph. For a placed macro: this node is the step of the path. */
  node?: string;
  /** The port of that node that its output is; `''`: none. */
  port?: string;
  /** Output ports whose name changed: ours → the user's. */
  ports?: Record<string, string>;
  /** Of a placed macro: the owned graph it is, or is a copy of. */
  graph?: string;
  mark?: MachineMark;
}
export type MadeNode = GraphNode & { data: { made?: MadeFor } };

const madeFor = (n: GraphNode | undefined): MadeFor | undefined => (n as MadeNode | undefined)?.data.made;

/**
 * The origin of every node of the expanded graph that belongs to a machine or stands
 * inside one. `nodes`: the graph before `expandMacros`, `flat` and `origin`: what it gave.
 */
export function machineOrigins(nodes: readonly GraphNode[], model: CAModel, flat: readonly GraphNode[], origin: TraceOriginMap | undefined): TraceOriginMap {
  const out: TraceOriginMap = new Map();
  const defs = new Map((model.macroDefs ?? []).map(d => [d.id, d.nodes]));
  const byId = new Map<readonly GraphNode[], Map<string, GraphNode>>();
  const nodeIn = (graph: readonly GraphNode[], id: string): GraphNode | undefined => {
    let index = byId.get(graph);
    if (!index) { index = new Map(graph.map(n => [n.id, n])); byId.set(graph, index); }
    return index.get(id);
  };
  const paths = new Map<string, { path: string[]; machine: boolean }>();
  const pathOf = (instances: readonly string[]): { path: string[]; machine: boolean } => {
    const key = instances.join('\n');
    let found = paths.get(key);
    if (found) return found;
    let graph = nodes, machine = false;
    const path = instances.map(id => {
      const n = nodeIn(graph, id), made = madeFor(n);
      if (made) machine = true;
      graph = defs.get(String(n?.data.config.macroDefId ?? '')) ?? [];
      return made?.graph ?? made?.node ?? id;
    });
    found = { path, machine };
    paths.set(key, found);
    return found;
  };
  for (const n of flat) {
    const o = origin?.get(n.id), made = madeFor(n);
    const { path, machine } = pathOf(o?.macroPath ?? []);
    if (!made && !machine) continue;
    const at: TraceOrigin = { nodeId: made?.node ?? o?.nodeId ?? n.id, macroPath: path };
    if (made) {
      if (made.port !== undefined) at.portId = made.port;
      if (made.ports) at.ports = made.ports;
      if (made.mark) at.machine = made.mark;
      // A node of the generated macro stands for the Run node, the last step of the path.
      if (made.node === undefined) { at.nodeId = path[path.length - 1] ?? n.id; at.macroPath = path.slice(0, -1); at.portId ??= ''; }
    }
    if (at.macroPath!.length === 0) delete at.macroPath;
    out.set(n.id, at);
  }
  return out;
}
