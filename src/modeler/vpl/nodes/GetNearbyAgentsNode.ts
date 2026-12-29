import type { NodeTypeDef } from '../types';
import { hashWalkJs } from '../compiler/agentHashWalk';

/** Get Nearby Agents — the array of OTHER agents within `radius` of this agent
 *  (Bond-Graph Agents). The agent analogue of Get All Neighbor Indexes: it
 *  outputs a list of agent ids you iterate with For Each In Array, then read
 *  each via Get Agent Position / Get Agent Attribute / Get Agent Radius, form/
 *  break bonds to, apply forces from (flocking), etc. Queried against the
 *  engine's per-step uniform spatial hash (O(N)). Right for every radius, also one
 *  calculated per agent: the walk goes as far as the radius (agentHashWalk.ts).
 *  Per-agent (never hoisted). */
export const GetNearbyAgentsNode: NodeTypeDef = {
  type: 'getNearbyAgents',
  label: 'Get Nearby Agents',
  description: 'Outputs the list of other agents within a radius — iterate with For Each In Array to read/bond/steer.',
  category: 'data',
  color: '#5e35b1',
  requirements: { bondGraph: true },
  ports: [
    { id: 'radius', label: 'Radius', kind: 'input', category: 'value', dataType: 'float', inlineWidget: 'number', defaultValue: '5' },
    { id: 'agents', label: 'Agents', kind: 'output', category: 'value', dataType: 'integer', isArray: true },
  ],
  defaultConfig: {},
  compile: (nodeId, _config, inputs, _boundary, ctx) => {
    const r = inputs['radius'] || '5';
    const V = `_v${nodeId}`;
    if (ctx?.is3d) {
      // 3D: include the Z axis in the distance test (+ torus fold against _fieldD)
      // and query the 3D spatial hash with the 3D bin index
      // (nbz*NBinsY+nby)*NBinsX+nbx, matching the worker's hash layout + the
      // (3D-aware) WASM emitter. The 2D path below was silently wrong in 3D
      // (XY-only distance + 2D bin index). `_agentZ`/`_fieldD`/`_hashNBinsZ`/
      // `_hashBinSizeZ` ride the agent-loop signature only in 3D.
      const test3 = (jExpr: string) =>
        `{const __j=${jExpr}; if(__j!==idx&&_alive[__j]){let __dx=_agentX[__j]-__xi,__dy=_agentY[__j]-__yi,__dz=_agentZ[__j]-__zi; if(__tor){if(__dx>__hW)__dx-=__W;else if(__dx<-__hW)__dx+=__W;if(__dy>__hH)__dy-=__H;else if(__dy<-__hH)__dy+=__H;if(__dz>__hD)__dz-=__D;else if(__dz<-__hD)__dz+=__D;} if(__dx*__dx+__dy*__dy+__dz*__dz<=__r2)${V}.push(__j);}}`;
      return `const ${V}=[];{const __qr=${r},__r2=__qr*__qr,__xi=_agentX[idx],__yi=_agentY[idx],__zi=_agentZ[idx],__W=_fieldW,__H=_fieldH,__D=_fieldD,__hW=__W/2,__hH=__H/2,__hD=__D/2,__tor=_fieldBoundaryTorus;`
        + hashWalkJs(true, !!ctx?.tracksMoves, test3) + '}\n';
    }
    // 2D path (unchanged). Inlined twice (hash path + all-pairs fallback) to avoid a per-agent closure.
    const test = (jExpr: string) =>
      `{const __j=${jExpr}; if(__j!==idx&&_alive[__j]){let __dx=_agentX[__j]-__xi,__dy=_agentY[__j]-__yi; if(__tor){if(__dx>__hW)__dx-=__W;else if(__dx<-__hW)__dx+=__W;if(__dy>__hH)__dy-=__H;else if(__dy<-__hH)__dy+=__H;} if(__dx*__dx+__dy*__dy<=__r2)${V}.push(__j);}}`;
    return `const ${V}=[];{const __qr=${r},__r2=__qr*__qr,__xi=_agentX[idx],__yi=_agentY[idx],__W=_fieldW,__H=_fieldH,__hW=__W/2,__hH=__H/2,__tor=_fieldBoundaryTorus;`
      + hashWalkJs(false, !!ctx?.tracksMoves, test) + '}\n';
  },
};
