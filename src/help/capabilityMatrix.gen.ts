// =============================================================================
// AUTO-GENERATED — DO NOT EDIT BY HAND.
//
// Produced by `node scripts/gen-capability-docs.mjs` from the tables the engine
// actually enforces with (what the Palette offers, the node registry, the two
// agent supported-type sets, the WebGPU grid gate, and the capacity constants).
// Run `node scripts/gen-capability-docs.mjs --check` to fail on staleness.
//
// Editing this file is pointless: the next regeneration overwrites it, and the
// --check gate will flag whatever you wrote. Change the SOURCE table instead.
// =============================================================================

/** One agent node's per-target support + the settings that hide it. */
export interface CapabilityNodeRow {
  type: string;
  label: string;
  category: string;
  /** Settings made by hand that keep the node out of the Palette ("Motion: Static, Velocity"),
   *  or empty: nothing does. */
  hiddenBy: string;
  /** Raw membership in each target's supported-type set. */
  wasm: boolean;
  webgpu: boolean;
  /** An event ROOT. The agent gates inspect the behaviour-reachable cone, which
   *  never contains a root, so set membership does not decide anything for it. */
  entryPoint: boolean;
  /** Rewritten into supported primitives BEFORE any target compiles, so it runs
   *  everywhere regardless of set membership. */
  lowered: boolean;
  /** Runs on the CPU on EVERY target by design (division event / agent init /
   *  the spawn pair) — absent from a supported set for a reason, not a gap. */
  cpuRoot: boolean;
  /** What to SHOW per target: 'yes' (in the set) | 'exempt' (runs anyway, for
   *  one of the three reasons above) | 'no' (a genuine gap — the node clamps
   *  that layer to a CPU engine). */
  wasmStatus: 'yes' | 'exempt' | 'no';
  webgpuStatus: 'yes' | 'exempt' | 'no';
}

/** A node the WebGPU CA-GRID engine rejects, and why. `condition` is empty when
 *  the node is rejected in every configuration. */
export interface GridRejectRow {
  type: string;
  label: string;
  condition: string;
  reason: string;
}

/** A resource bound. Class C limits are always stated WITH their number. */
export interface CapacityLimit {
  key: string;
  label: string;
  value: number;
  note: string;
}

export const AGENT_NODE_MATRIX: CapabilityNodeRow[] = [
  {
    "type": "addAgentToWorld",
    "label": "Add To World",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": true,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "affectCellsUnder",
    "label": "Affect Cells Under (CA Grid)",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "agentInit",
    "label": "Agent Init Event",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": true,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "agentInputMapping",
    "label": "Agent Input Mapping (C→A)",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "agentOutputMapping",
    "label": "Agent Output Mapping (A→C)",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": true,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "exempt",
    "webgpuStatus": "yes"
  },
  {
    "type": "agentPeriodic",
    "label": "Population Periodic Event",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": true,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "applyForce",
    "label": "Apply Force",
    "category": "output",
    "hiddenBy": "Motion: Static, Velocity",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "applyForceToAgent",
    "label": "Apply Force (by ID)",
    "category": "output",
    "hiddenBy": "Motion: Static, Velocity",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "applyForceToAgents",
    "label": "Apply Force To Agents",
    "category": "output",
    "hiddenBy": "Motion: Static, Velocity",
    "wasm": false,
    "webgpu": false,
    "entryPoint": false,
    "lowered": true,
    "cpuRoot": false,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "behaviourStep",
    "label": "Behavior Step",
    "category": "event",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "breakBond",
    "label": "Break Bond",
    "category": "output",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "createAgent",
    "label": "Create Agent",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": true,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "divideAgent",
    "label": "Divide Self",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "divisionEvent",
    "label": "Division Event",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": true,
    "lowered": false,
    "cpuRoot": true,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "fieldGradient",
    "label": "Field Gradient (CA Grid)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "filterAgents",
    "label": "Filter Agents",
    "category": "aggregation",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "forEachBond",
    "label": "For Each Bond",
    "category": "flow",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "formBond",
    "label": "Form Bond",
    "category": "output",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAge",
    "label": "Get Age",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentAttribute",
    "label": "Get Attribute (by ID)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentOffset",
    "label": "Get Offset (by ID)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentPosition",
    "label": "Get Position (by ID)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentRadius",
    "label": "Get Radius (by ID)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentsAttribute",
    "label": "Get Agents Attribute",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getAgentsInView",
    "label": "Get Agents In View",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getBondAttribute",
    "label": "Get Bond Attribute",
    "category": "data",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getBondDegree",
    "label": "Get Bond Degree",
    "category": "data",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getBondedAgents",
    "label": "Get Bonded Agents",
    "category": "data",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getCurvature",
    "label": "Get Curvature",
    "category": "data",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getNearbyAgents",
    "label": "Get Nearby Agents",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getRadius",
    "label": "Get Radius",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getSelfHandle",
    "label": "Get Self Handle",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getSelfPosition",
    "label": "Get Position",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "getVelocity",
    "label": "Get Velocity",
    "category": "data",
    "hiddenBy": "Motion: Static",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "joinAgents",
    "label": "Join Agents",
    "category": "aggregation",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "killAgent",
    "label": "Kill Agent",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "neighbourCensus",
    "label": "Neighbor Census",
    "category": "aggregation",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": false,
    "lowered": true,
    "cpuRoot": false,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "neighbourDensity",
    "label": "Neighbor Density",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "periodicStep",
    "label": "Agent Periodic Step",
    "category": "event",
    "hiddenBy": "",
    "wasm": false,
    "webgpu": false,
    "entryPoint": true,
    "lowered": true,
    "cpuRoot": false,
    "wasmStatus": "exempt",
    "webgpuStatus": "exempt"
  },
  {
    "type": "pickNRandomAgents",
    "label": "Pick N Random Agents",
    "category": "aggregation",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "pickRandomAgent",
    "label": "Pick Random Agent",
    "category": "aggregation",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "readCellsUnder",
    "label": "Read Cells Under (CA Grid)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "rewireBond",
    "label": "Rewire Bond",
    "category": "output",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "sampleField",
    "label": "Sample Field (CA Grid)",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "secreteToField",
    "label": "Secrete To Field (CA Grid)",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "senseHemifield",
    "label": "Sense Hemifield",
    "category": "data",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setAgentPosition",
    "label": "Set Position (by ID)",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setAgentRadius",
    "label": "Set Radius (by ID)",
    "category": "output",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setAgentSprite",
    "label": "Set Sprite",
    "category": "color",
    "hiddenBy": "",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setBondAttribute",
    "label": "Set Bond Attribute",
    "category": "output",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setTargetRadius",
    "label": "Set Target Radius",
    "category": "output",
    "hiddenBy": "Growth: Off",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "setVelocity",
    "label": "Set Velocity",
    "category": "output",
    "hiddenBy": "Motion: Static",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  },
  {
    "type": "transferBond",
    "label": "Transfer Bond",
    "category": "output",
    "hiddenBy": "Bonds: None",
    "wasm": true,
    "webgpu": true,
    "entryPoint": false,
    "lowered": false,
    "cpuRoot": false,
    "wasmStatus": "yes",
    "webgpuStatus": "yes"
  }
];

export const WEBGPU_GRID_REJECTS: GridRejectRow[] = [
  {
    "type": "moveSelfToNeighbor",
    "label": "Transfer Cell Attributes to Neighbor",
    "condition": "",
    "reason": "Transfer Cell Attributes to Neighbor requires asynchronous update mode — WebGPU is sync-only. Switch to WebAssembly / Debug target, or remove this node."
  },
  {
    "type": "setFacingOrientation",
    "label": "Set Facing Orientation",
    "condition": "",
    "reason": "Set Facing Orientation requires asynchronous update mode — WebGPU is sync-only. Switch to WebAssembly / Debug target, or remove this node."
  },
  {
    "type": "setNeighborOrientationByIndex",
    "label": "Set Neighbor Orientation By Index",
    "condition": "",
    "reason": "Set Neighbor Orientation By Index requires asynchronous update mode — WebGPU is sync-only. Switch to WebAssembly / Debug target, or remove this node."
  },
  {
    "type": "updateIndicator",
    "label": "Update Indicator",
    "condition": "operation = next / previous",
    "reason": "WebGPU runs cells in parallel; cyclic tag advancement (next/previous) from multiple cells produces an undefined result. Use Set Indicator with an explicit value, or switch target."
  },
  {
    "type": "updateIndicator",
    "label": "Update Indicator",
    "condition": "operation = toggle",
    "reason": "WebGPU runs cells in parallel; toggling a shared indicator from multiple cells per generation produces an undefined result. Use `or` (becomes true and stays true) or `and` for the inverse pattern, or switch target."
  }
];

export const CAPACITY_LIMITS: CapacityLimit[] = [
  {
    "key": "AGENT_NEARBY_SCRATCH_SLOTS",
    "label": "Proximity-query scratch slots (WebAssembly agents)",
    "value": 4,
    "note": "Get Nearby Agents / Get Agents In View results that one agent needs at the same time: those in different branches share a slot. Above this the agent loop runs on JavaScript — a capacity clamp, never a wrong result."
  },
  {
    "key": "AGENT_WEBGPU_NEARBY_SLOTS",
    "label": "Array-producer slots (WebGPU agents)",
    "value": 6,
    "note": "Arrays that one agent needs at the same time: those in different branches share a slot. A Neighbor Census emits two, so roughly three census nodes fit side by side. Above this the agent loop falls back to a CPU engine."
  },
  {
    "key": "AGENT_GPU_ARRAY_CAP",
    "label": "Members per array (WebGPU agents)",
    "value": 2048,
    "note": "WGSL zero-initializes per-thread arrays, so these scratch buffers are capped rather than sized by Max Agents. When an agent finds more, that generation is computed again in JavaScript, and the agents stay there until the next Reset."
  },
  {
    "key": "BOND_REQUEST_DEPTH_DEFAULT",
    "label": "Bond requests per agent per generation (default)",
    "value": 8,
    "note": "Set by Bond Requests / Agent / Step. Requests past the depth are rejected WHOLE — never half-applied — and a notice tells you to raise it."
  },
  {
    "key": "BOND_REQUEST_DEPTH_MAX",
    "label": "Bond requests per agent per generation (maximum)",
    "value": 64,
    "note": "The upper clamp on that setting."
  },
  {
    "key": "MAX_LAYOUT_ITERATIONS",
    "label": "Layout (solver relaxation) iterations",
    "value": 32,
    "note": "How many times the force integrator runs per generation. 1 = the historical engine exactly."
  },
  {
    "key": "AGENT_HASH_BIN_CAP",
    "label": "Spatial-hash bins",
    "value": 65536,
    "note": "The neighbor hash coarsens its bin edge rather than exceeding this, so per-generation cost tracks the agent population, not the world size."
  },
  {
    "key": "MAX_LOOKUP_AXES",
    "label": "Lookup Table axes",
    "value": 6,
    "note": "A table may be keyed by up to this many axes."
  },
  {
    "key": "MAX_LOOKUP_TABLE_ENTRIES",
    "label": "Lookup Table entries",
    "value": 1048576,
    "note": "The product of every axis length."
  },
  {
    "key": "MAX_INT_RANGE_SPAN",
    "label": "Integer-range axis span",
    "value": 4096,
    "note": "The widest integer range a single table axis may cover."
  }
];

/** Node counts, so prose never hard-codes a number that can rot. */
export const NODE_COUNTS = {
  "registry": 158,
  "hiddenMacro": 3,
  "selectable": 155,
  "agent": 53,
  "overseer": 20,
  "agentOnWasm": 45,
  "agentOnWebgpu": 46,
  "agentCpuRoots": 5,
  "agentLowered": 3,
  "agentGapsWasm": 0,
  "agentGapsWebgpu": 0
} as const;
