// Nodes that are about ONE cell or ONE agent, so an event that runs once for the whole
// model has nothing to give them. A leaf file: node validation and the compilers read it.

/** Agent nodes that READ agent state — INVALID in the Agent Init Event, which runs
 *  ONCE per Reset (there is no "current agent" and no live population to scan) and
 *  is for SPAWNING + configuring NEW agents by handle (Create Agent → Set Agent
 *  Position/Radius/Attribute → Add Agent To World). Two ways such a node breaks the
 *  init closure:
 *    • SELF readers emit the per-agent loop variable `idx` (e.g. `_agentX[idx]`);
 *      `idx` doesn't exist in the non-looping init function.
 *    • BY-ID readers emit a range guard `… < highWater` (and array readers also
 *      `_alive[id]`). Per [agentAbi.ts](agentAbi.ts) `deriveAgentAbi`,
 *      `highWater` + `_alive` are in the loop/division ABI ONLY — NOT init — so the
 *      compiled init closure references an undefined `highWater`/`_alive`.
 *  Either way `runAgentInit` throws a cryptic `[agents] init … failed: <sym> is not
 *  defined` and the whole init aborts (no agents spawn) — the footgun this badge
 *  preempts. So EVERY agent-SoA reader is unconditionally init-invalid (wiring makes
 *  no difference: a wired by-id read still emits `< highWater`).
 *
 *  NOT here (genuinely valid in init): the by-id SETTERS — a WIRED `setAttribute`
 *  (see AGENT_SELF_ONLY_WHEN_UNWIRED) / `setAgentPosition` / `setAgentRadius` /
 *  `setAgentSprite` relax their range guard to
 *  `_agentMaxAgents` (which IS in the init ABI) under the init/behaviour root; and the array ops that touch NO init-absent symbol
 *  (`joinAgents` / `pickRandomAgent` / `pickNRandomAgents` — they only index their
 *  input id array + `_rs`, so they run fine over a Local-Variable handle array). */
export const AGENT_SELF_ONLY_TYPES = new Set<string>([
  // self identity / geometry readers (emit bare `idx`)
  'getSelfPosition', 'getSelfHandle', 'getRadius', 'getAge', 'getBondDegree',
  'neighbourDensity', 'getCurvature',
  // self-centred neighbour access + the self bond loop
  'getNearbyAgents', 'getAgentsInView', 'senseHemifield', 'getBondedAgents', 'forEachBond', 'neighbourCensus',
  // by-id readers — WIRED they emit `< highWater` (getAgentOffset also
  // `_agentX[idx]`); array readers (getAgentsAttribute/filterAgents) also
  // `_alive[id]`. None is in the init ABI. UNWIRED, the three optional-id
  // readers (getAgentAttribute / getAgentPosition / getAgentRadius) mean SELF,
  // i.e. `idx` — equally absent there. So they are init-invalid EITHER WAY and
  // stay unconditional here; their emitters additionally degrade to the typed
  // default in a selfless root, so a stale placement is inert rather than fatal.
  'getAgentOffset', 'getAgentPosition', 'getVelocity', 'getAgentRadius',
  'getAgentAttribute', 'getAgentsAttribute', 'filterAgents',
  // P2 bond attributes — both scan the SELF bond list (`idx * maxBonds`,
  // `_agentBondCount[idx]`), neither of which is in the init ABI.
  'getBondAttribute', 'setBondAttribute',
  // self writers. `setVelocity` is CONDITIONAL — see AGENT_SELF_ONLY_WHEN_UNWIRED.
  // `killAgent` is unconditional even though it now takes an optional id: its
  // `_killRequest` buffer is loop-only in the ABI, so neither wiring works in init.
  // The four bond verbs are unconditional for the same reason — the structural
  // REQUEST QUEUE (`_bondBreakReq` / `_bondFormReq`) is loop-only, so a Form or
  // Break Bond with its `agentA` WIRED is just as init-invalid as an unwired one.
  // The two by-id forces have no force to write to there, so their code is left out.
  'applyForceToAgent', 'applyForceToAgents',
  'setVelocity', 'applyForce', 'setTargetRadius', 'divideAgent', 'formBond', 'breakBond', 'rewireBond', 'transferBond', 'killAgent',
  // field bridge (sampled/deposited at the SELF position)
  'sampleField', 'fieldGradient', 'readCellsUnder', 'affectCellsUnder', 'secreteToField',
  // universal self-attribute nodes (on the agent SoA at idx) — valid in the
  // Behavior Step, invalid in the Init Event. `setAttribute` is CONDITIONAL —
  // see AGENT_SELF_ONLY_WHEN_UNWIRED (wired, it is a by-id setter).
  'getCellAttribute', 'updateAttribute', 'isInState', 'runStateMachine', 'setCellLooks',
]);

/** Optional-id nodes whose init-validity depends on WIRING: unwired they write the
 *  per-agent loop variable `idx` (init-invalid), wired they take the by-id setter's
 *  `_agentMaxAgents` guard, which IS in the init ABI — so seeding a newborn's
 *  velocity on its Create Agent handle is legitimate. Value = the id port to test.
 *  (Kill Agent is NOT here: its `_killRequest` buffer is loop-only either way.) */
export const AGENT_SELF_ONLY_WHEN_UNWIRED: Record<string, string> = {
  setAttribute: 'agentId',
  setVelocity: 'agentId',
  setTargetRadius: 'agentId',
};

/** Self-only nodes that are not when they name a Model Attribute. In the Cells graph they are
 *  not in the list below at all, so whoever asks that one asks this one too. */
export const WHOLE_MODEL_WHEN_NAMED: ReadonlySet<string> = new Set(['isInState', 'runStateMachine', 'setAttribute']);

/** The same for the Cells graph: nodes about "this cell". A Grid Init Event and a Grid
 *  Periodic Event run once, for no cell, and their functions have no cell number to use.
 *  `scripts/verify-model-machines.mjs` runs every node there and fails when this list has
 *  one too few or one too many. */
export const CELL_SELF_ONLY_TYPES: ReadonlySet<string> = new Set<string>([
  'getCellAttribute', 'updateAttribute', 'getCellPosition',
  'getOrientation', 'getFacingOrientation', 'getFacingLabels', 'getAllFacingLabels', 'getNeighborOrientationByIndex',
  'getNeighborsAttribute', 'getNeighborAttributeByIndex', 'getNeighborAttributeByTag', 'getNeighborsAttrByIndexes',
  'filterNeighbors',
  'setNeighborhoodAttribute', 'setNeighborAttributeByIndex', 'setOrientation', 'setFacingOrientation',
  'setNeighborOrientationByIndex', 'moveSelfToNeighbor', 'markCellUpdated', 'setCellLooks',
]);
