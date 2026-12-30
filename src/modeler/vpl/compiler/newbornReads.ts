import type { GraphEdge, GraphNode } from '../../../model/types';

// THE NODES THAT READ AN AGENT BY ITS ID, AND THE NEWBORN. One rule, written for JavaScript (here
// and in the five nodes), WebAssembly (`emitReadIdGuard`, agentWasm/compile.ts) and WebGPU
// (`emitReadIdGuarded`, agentWebgpu/compile.ts). Change one, change all three.
//
// Such a node gives 0 for an id that is no agent. The bound is `highWater`, how far places were
// in use when the step began, and a newborn in a NEW place lies at or beyond it. So a rule that makes
// agents and reads by id keeps its own bound: it begins at `highWater`, and each Create Agent moves
// it behind the newborn. An id beyond that was given to nobody yet, and the answer stays 0.
//
// `maxAgents`, the guard of the nodes that WRITE by id, is too wide for a read: a place that nobody
// had holds the default values of the attributes, or what was there before Clear.
//
// Every other rule compiles without a trace of this. The nodes that ask `_alive` keep `highWater`:
// a newborn is not in the world before the step is over, in either kind of place.

/** Node type → its inputs that take an id. Without a wire they mean the agent itself, or no one. */
const READS_BY_ID: Readonly<Record<string, readonly string[]>> = {
  getAgentAttribute: ['agentId'],
  getAgentPosition: ['agentId', 'refId'],
  getAgentRadius: ['agentId'],
  getVelocity: ['agentId'],
  getAgentOffset: ['agentId'],
};

/** Do these nodes, all that run under one root of the flat graph, make agents AND read agents by id?
 *  (The nodes import this file, so it imports nothing but types.) */
export function readsNewborns(run: readonly GraphNode[], edges: readonly GraphEdge[]): boolean {
  if (!run.some(n => n.data.nodeType === 'createAgent')) return false;
  const wires = new Set(edges.map(e => `${e.target} ${e.targetHandle}`));
  return run.some(n => READS_BY_ID[n.data.nodeType]?.some(port => wires.has(`${n.id} input_value_${port}`)));
}

/** JavaScript: the bound of a read by id. */
export const readBound = (ctx?: { readsNewborns?: boolean }): string => ctx?.readsNewborns ? '_bornEnd' : 'highWater';
/** JavaScript: the bound at the top of the function, before the loop over the agents. */
export const BORN_END_DECL = '  let _bornEnd = highWater;';
/** JavaScript: after Create Agent. -1 (no room) moves nothing, nor does a used place. */
export const noteBornJs = (handle: string): string => ` if (${handle} >= _bornEnd) _bornEnd = ${handle} + 1;`;
