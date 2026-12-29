// The PROFILE of the agents (`AgentCapabilities`): which node needs what, how the profile of an
// old or partial file is completed, and what an agent takes in memory. What the profile of a
// model IS follows from its rules: agentSettings.ts.

import type { AgentCapabilities, AgentSettingsInFile, CAModel, GraphNode, SettledModel } from './types';
import { attractionInFile, cbNum, resolveMaxBonds } from './centerBased';
import { stateMachineView } from '../modeler/vpl/compiler/stateMachines';

// ---------------------------------------------------------------------------
// Capability requirement keys — the atomic gate a node / migration references.
// ---------------------------------------------------------------------------

export type AgentCapKey =
  | 'body' | 'growth' | 'division' | 'lifespan'
  | 'bonds' | 'bondsPhysics' | 'autoBond'
  | 'sensing' | 'orientation' | 'fieldCoupling'
  | 'collision' | 'sensingOrCollision' | 'bondsOrSensing'
  | 'motionMoving' | 'motionForce'
  | 'populationBirth' | 'populationDeath';

interface CapReq {
  /** Human label used in the amber badge + the "requires X" tooltip. */
  label: string;
  /** True when the profile already satisfies this requirement. */
  satisfied: (p: AgentCapabilities) => boolean;
  /** Make it so, for `completeProfile`. */
  widen: (p: AgentCapabilities) => void;
}

const CAP_REQS: Record<AgentCapKey, CapReq> = {
  body: { label: 'Body', satisfied: p => p.body, widen: p => { p.body = true; } },
  growth: { label: 'Growth', satisfied: p => p.growth, widen: p => { p.growth = true; } },
  division: { label: 'Division', satisfied: p => p.division, widen: p => { p.division = true; } },
  lifespan: { label: 'Lifespan', satisfied: p => p.lifespan, widen: p => { p.lifespan = true; } },
  bonds: { label: 'Bonds', satisfied: p => p.bonds !== 'off', widen: p => { if (p.bonds === 'off') p.bonds = 'data'; } },
  bondsPhysics: { label: 'Bonds (Physics)', satisfied: p => p.bonds === 'physics', widen: p => { p.bonds = 'physics'; } },
  autoBond: { label: 'Auto-bond', satisfied: p => p.autoBond, widen: p => { p.autoBond = true; p.bonds = 'physics'; } },
  sensing: { label: 'Sensing', satisfied: p => p.sensing, widen: p => { p.sensing = true; } },
  orientation: { label: 'Orientation', satisfied: p => p.orientation, widen: p => { p.orientation = true; } },
  fieldCoupling: { label: 'Field coupling', satisfied: p => p.fieldCoupling, widen: p => { p.fieldCoupling = true; } },
  collision: { label: 'Collision', satisfied: p => p.collision !== 'off', widen: p => { if (p.collision === 'off') p.collision = 'soft'; } },
  sensingOrCollision: { label: 'Collision or Sensing', satisfied: p => p.sensing || p.collision !== 'off', widen: p => { p.sensing = true; } },
  // Disjunctive, like sensingOrCollision: the Neighbor Census reads EITHER the
  // bonded 1-ring OR a proximity set, chosen by a per-node `source` config the
  // type-keyed table cannot see. The config-specific mismatch (a bonded census in
  // a bonds-off model) is badged by `detectMissingConfig` instead.
  bondsOrSensing: { label: 'Bonds or Sensing', satisfied: p => p.bonds !== 'off' || p.sensing, widen: p => { if (p.bonds === 'off') p.bonds = 'data'; } },
  motionMoving: { label: 'Motion (Velocity / Force)', satisfied: p => p.motion !== 'static', widen: p => { if (p.motion === 'static') p.motion = 'force'; } },
  motionForce: { label: 'Motion = Force', satisfied: p => p.motion === 'force', widen: p => { p.motion = 'force'; } },
  populationBirth: { label: 'Population (birth)', satisfied: p => p.populationBirth, widen: p => { p.populationBirth = true; } },
  populationDeath: { label: 'Population (death)', satisfied: p => p.populationDeath, widen: p => { p.populationDeath = true; } },
};

export function capReqLabel(key: AgentCapKey): string { return CAP_REQS[key].label; }

// ---------------------------------------------------------------------------
// Node → capability requirement. The single source consumed by BOTH the palette
// gate (`isNodeAvailable` / the amber badge) AND the migration usage-widening.
// A node NOT listed here is a CORE agent node (always available when Agents is
// on — e.g. Behavior Step, Get Self Position, Get Agent Attribute-by-id,
// the array-tier plumbing) OR a universal node. Only nodes that should VANISH
// when their capability is off are listed.
//
// The net-new nodes (spawnAgent / spawnEvent / getAgentsInView / senseHemifield
// / getAge) are listed ahead of their implementation (STEP 5) — harmless until
// the node types exist.
// ---------------------------------------------------------------------------

export const AGENT_NODE_REQUIREMENT: Record<string, AgentCapKey> = {
  // event root
  divisionEvent: 'division',
  spawnEvent: 'populationBirth',
  // self / geometry reads
  getRadius: 'body',
  setAgentRadius: 'body',
  setTargetRadius: 'growth',
  getBondDegree: 'bonds',
  getCurvature: 'bonds',
  getBondedAgents: 'bonds',
  // The census reads the bonded 1-ring OR a proximity set (a per-node `source`
  // config). The table is type-keyed, so it takes the DISJUNCTION and
  // `detectMissingConfig` badges the config-specific mismatch.
  neighbourCensus: 'bondsOrSensing',
  forEachBond: 'bonds',
  formBond: 'bonds',
  breakBond: 'bonds',
  // Graph-Rewriting Automata (P4): the atomic move-an-edge verb.
  rewireBond: 'bonds',
  // Graph-Rewriting Automata (B9): hand an edge to a new partner, rewriting the
  // third party's slot IN PLACE (order-preserving, unlike Rewire).
  transferBond: 'bonds',
  // Graph-Rewriting Automata (P2): per-EDGE user state. No bonds ⇒ no edges to
  // carry it (and the store allocates zero bond-attribute bytes).
  getBondAttribute: 'bonds',
  setBondAttribute: 'bonds',
  neighbourDensity: 'sensingOrCollision',
  getVelocity: 'motionMoving',
  setVelocity: 'motionMoving',
  applyForce: 'motionForce',
  applyForceToAgent: 'motionForce',
  applyForceToAgents: 'motionForce',
  // sensing
  getNearbyAgents: 'sensing',
  getAgentsInView: 'sensing',
  senseHemifield: 'sensing',
  // structural
  divideAgent: 'division',
  killAgent: 'populationDeath',
  spawnAgent: 'populationBirth',
  // lifespan
  getAge: 'lifespan',
  // field bridge
  sampleField: 'fieldCoupling',
  fieldGradient: 'fieldCoupling',
  readCellsUnder: 'fieldCoupling',
  affectCellsUnder: 'fieldCoupling',
  secreteToField: 'fieldCoupling',
};

/** The capability a node type requires, or null when it is a core / universal
 *  node (always available on the Agents graph). */
export function agentNodeRequirement(nodeType: string): AgentCapKey | null {
  return AGENT_NODE_REQUIREMENT[nodeType] ?? null;
}

/** True when the profile permits this node type (core nodes always pass). */
export function nodeSatisfiesCapabilities(nodeType: string, profile: AgentCapabilities): boolean {
  const key = agentNodeRequirement(nodeType);
  return key === null || CAP_REQS[key].satisfied(profile);
}

/** A profile that fits together: what needs something else switches it on. For files. */
export function computeCapabilityClosure(input: AgentCapabilities): AgentCapabilities {
  const p: AgentCapabilities = { ...input };
  // Iterate to a small fixpoint (deps are shallow; two passes always converge).
  for (let i = 0; i < 3; i++) {
    // Auto-bond needs physics bonds.
    if (p.autoBond && p.bonds !== 'physics') p.bonds = 'physics';
    // Physics bonds need force motion.
    if (p.bonds === 'physics' && p.motion !== 'force') p.motion = 'force';
    // SOFT collision is a penalty FORCE ⇒ needs Body + Force motion (the integrator
    // applies it). POSITIONAL collision is a position CONSTRAINT applied after
    // integration ⇒ needs only Body (it works under any Motion — it edits xNext).
    if (p.collision === 'soft') { p.body = true; if (p.motion !== 'force') p.motion = 'force'; }
    if (p.collision === 'positional') p.body = true;
    // L1 — long-range charge is a FORCE, so it needs the force integrator. It needs
    // no Body: charge acts between CENTRES and never reads a radius. Normalise an
    // absent value (JSON that predates the field) to 'off' so a legacy profile still
    // deep-equals its preset.
    if (p.charge !== 'on') p.charge = 'off';
    if (p.charge === 'on' && p.motion !== 'force') p.motion = 'force';
    // Growth + Division need Body.
    if (p.growth) p.body = true;
    if (p.division) p.body = true;
    // Population birth needs a way to move a newborn — a static graph gets velocity
    // (the Spawn payload writes a velocity), matching the migration widening.
    if (p.populationBirth && p.motion === 'static') p.motion = 'velocity';
    // FOV heading from facing needs Orientation.
    if (p.sensingHeadingSource === 'facing') p.orientation = true;
  }
  return p;
}

/** Everything on. */
export const FULL_AGENT_PROFILE: AgentCapabilities = {
  motion: 'force', body: true, collision: 'soft', bonds: 'physics', charge: 'off',
  autoBond: true, growth: true, division: true, lifespan: true,
  populationBirth: true, populationDeath: true, sensing: true,
  sensingHeadingSource: 'velocity', orientation: false, fieldCoupling: true,
  appearance: true,
};

function scanUsedRequirements(model: CAModel): Set<AgentCapKey> {
  // Without its settings, which are not known yet: this is asked in order to know them.
  model = stateMachineView({ ...model, centerBased: undefined });
  const used = new Set<AgentCapKey>();
  const scan = (nodes: GraphNode[] | undefined) => {
    for (const n of nodes ?? []) {
      const t = n.data?.nodeType;
      if (typeof t !== 'string') continue;
      const key = agentNodeRequirement(t);
      if (key) used.add(key);
    }
  };
  scan(model.agentGraphNodes);
  // Macro internals — a Divide / Form Bond inside a macro must widen too (M7).
  // macroDefs are shared with the cell graph, but cell-only macros contain no
  // agent nodes (none map to a requirement), so scanning all of them only ever
  // widens on genuine agent-node usage.
  for (const def of model.macroDefs ?? []) scan(def.nodes);
  return used;
}

/** The profile of a file, complete and without contradictions. What the file does not say
 *  is taken from the physics flags of old files and from the nodes in the graph, which gives
 *  what such a file always ran with. */
export function completeProfile(model: CAModel, cfg: AgentSettingsInFile): AgentCapabilities {
  const attraction = attractionInFile(cfg);
  const p: AgentCapabilities = {
    motion: 'static', body: false, collision: 'off', bonds: 'off', charge: 'off',
    autoBond: false, growth: false, division: false, lifespan: false,
    populationBirth: false, populationDeath: false, sensing: false,
    sensingHeadingSource: 'velocity', orientation: false, fieldCoupling: false,
    appearance: true,
  };
  // The old "bonding physics" was collision, and springs and growth where there was something for them.
  if (attraction) {
    p.collision = 'soft'; p.body = true; p.motion = 'force';
    if (cfg.autoBond) { p.bonds = 'physics'; p.autoBond = true; }
  }
  for (const key of scanUsedRequirements(model)) CAP_REQS[key].widen(p);
  if (attraction) {
    if (p.bonds !== 'off') p.bonds = 'physics';
    if (cbNum(cfg, 'growthRate') > 0) p.growth = true;
  }
  if (p.motion !== 'static') p.body = true;
  return computeCapabilityClosure({ ...computeCapabilityClosure(p), ...cfg.agentCapabilities });
}

// --- what an agent takes in memory: an estimate for Diagnostics ------------------

export interface FootprintGroup { label: string; bytes: number; core?: boolean }
export interface AgentFootprint { bytesPerAgent: number; is3d: boolean; groups: FootprintGroup[] }

function is3dAgentModel(model: CAModel): boolean {
  return model.properties.dimension === '3d' && (model.properties.gridDepth ?? 1) > 1;
}

/** Estimate the per-agent SoA byte footprint of a profile (core + enabled groups
 *  + user agent attributes), for the model's dimension. Bound to the Properties
 *  readout so the user sees a social-graph agent shrink vs a morphogenesis one. */
export function estimateAgentFootprint(model: SettledModel): AgentFootprint {
  const is3d = is3dAgentModel(model);
  const p = model.centerBased?.agentCapabilities ?? FULL_AGENT_PROFILE;
  const maxBonds = resolveMaxBonds(model.centerBased);
  const groups: FootprintGroup[] = [];
  const F = is3d ? 8 : 0; // extra f64 per 3D-only field

  // Honest core (always). alive 1 + colors 4 + position(x,y,xNext,yNext) + velocity
  // + force + radius + lineage/epoch/bondCount. In 3D: + z,zNext,vz,forceZ.
  const coreBytes = 1 + 4 + (4 * 8) + (2 * 8) + (2 * 8) + 8 + (3 * 4) + (4 * F);
  groups.push({ label: 'Core (position · velocity · force · radius · id)', bytes: coreBytes, core: true });

  // User agent attributes — always present, part of the struct.
  let attrBytes = 0;
  for (const a of model.agentAttributes ?? []) attrBytes += attrKindBytesOf(a.type);
  if (attrBytes > 0) groups.push({ label: `Agent attributes (${(model.agentAttributes ?? []).length})`, bytes: attrBytes, core: true });

  if (p.lifespan) groups.push({ label: 'Lifespan (age)', bytes: 8 });
  if (p.growth || p.body) groups.push({ label: 'Body / Growth (target radius)', bytes: 8 });
  if (p.collision !== 'off' || p.sensing) groups.push({ label: 'Collision / Sensing (density)', bytes: 8 });
  if (p.division) groups.push({ label: 'Division (axis · request)', bytes: (2 * 8) + 8 + 1 + F });
  if (p.bonds !== 'off') {
    const store = 28 * maxBonds;
    groups.push({ label: `Bond store (× ${maxBonds})`, bytes: store });
    if (p.bonds === 'physics') groups.push({ label: 'Bond physics (form/break request)', bytes: (2 * 8) + (2 * 4) });
  }
  if (p.populationDeath) groups.push({ label: 'Population — death (kill request)', bytes: 1 });
  if (p.populationBirth) groups.push({ label: 'Population — birth (spawn request)', bytes: 1 + (2 * 8) + 8 + (2 * 8) + 1 + (2 * F) });
  if (p.appearance) groups.push({ label: 'Appearance (sprite state)', bytes: 4 + (4 * 8) });

  const bytesPerAgent = groups.reduce((s, g) => s + g.bytes, 0);
  return { bytesPerAgent, is3d, groups };
}

/** Byte width of a cell/agent attribute runtime type (mirrors the agent SoA
 *  typed-array kind in `agentEngine.ts`: bool→1, integer/tag/neighborIndex→4,
 *  float→8). Inlined so this model-layer module carries no worker-engine import. */
function attrKindBytesOf(type: string): number {
  if (type === 'bool') return 1;
  if (type === 'integer' || type === 'tag' || type === 'neighborIndex') return 4;
  return 8;
}
