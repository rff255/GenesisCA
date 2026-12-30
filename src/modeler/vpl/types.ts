import type { CAModel } from '../../model/types';
import type { ActiveGraphKind } from './graphState';

/** Data types that flow through value ports.
 *
 *  `neighborIndex` is a packed `i32` carrying `((dr + 128) << 8) | ((dc + 128) & 0xFF)` —
 *  an offset relative to the current cell, with 8-bit signed components. It is distinct
 *  from `integer` to prevent the silent index-kind hazards (cell-idx vs coord-idx vs
 *  list-position) that previously surfaced as wrong-cell lookups at runtime. */
/** `vector` is a 2D/3D vector value, carried as a JS `[x, y, z]` array (z = 0 in
 *  a 2D model). `color` is an RGBA value carried as `[r, g, b, a]`. Both are
 *  bundled composite types (the Unreal/Blender Make/Break pattern) so the graph
 *  passes a whole vector/colour on one wire instead of per-component scalars.
 *  Built with Make Vector / Make Color, taken apart with Break Vector / Break
 *  Colour, and combined with Vector Op. JS compile target only — a model that
 *  uses them on the grid clamps to the Debug/Reference (JS) engine (the agent
 *  WASM/WebGPU targets clamp to JS too). */
export type PortDataType = 'bool' | 'integer' | 'float' | 'neighborIndex' | 'vector' | 'color' | 'any';

/** Port direction */
export type PortKind = 'input' | 'output';

/** Port category — value carries data, flow carries execution order */
export type PortCategory = 'value' | 'flow';

/** Definition of a port on a node */
export interface PortDef {
  id: string;
  label: string;
  kind: PortKind;
  category: PortCategory;
  dataType?: PortDataType;  // only for value ports
  isArray?: boolean;        // true for array-typed value ports (e.g., neighbor values)
  /** Dual-mode relay flag — a scalar-typed port (`isArray` false) that may ALSO
   *  carry an array shape depending on its wiring. Only `valueSwitch`'s
   *  ifValue/elseValue/result use this: when both branches relay arrays the
   *  result is an array (the compilers handle this via `producesArray` /
   *  `sourceYieldsArray`). Consumed ONLY by the connection-suggestion layer
   *  (`portsCompatible` in GraphEditor) so the compatible-nodes menu / panel-drag
   *  offer such ports in array contexts too. Has no effect on `isValidConnection`
   *  (which already permits the wiring) or on any compiler. */
  arrayCapable?: boolean;
  /** Dual-mode relay flag for the COMPOSITE types — the `arrayCapable` sibling.
   *  A scalar-typed (`any`) port that may ALSO carry a `vector` / `color` shape
   *  depending on its wiring. Only `valueSwitch`'s ifValue/elseValue/result use
   *  it: when BOTH branches carry the same composite, the result IS that
   *  composite. Unlike `arrayCapable` this one IS load-bearing beyond discovery —
   *  `isValidConnection` consults it to permit the wire, and `expandComposites`
   *  lowers such a relay into one scalar `valueSwitch` per component (so every
   *  target emits it through the verified scalar path). See compositeRelay.ts. */
  compositeCapable?: boolean;
  /** Inline widget type for unconnected input ports (Unreal Blueprint style) */
  inlineWidget?: 'number' | 'bool' | 'color' | 'tag' | 'glyph';
  /** Default value for inline widget when port is unconnected */
  defaultValue?: string;
}

/** Configuration stored per-node-instance in the graph */
export interface NodeConfig {
  [key: string]: string | number | boolean;
}

/** Which AGENT root a compile is emitting into. Absent on cell roots AND on the
 *  agent OUTPUT MAPPING root (whose ABI is the plain `loop` kind). */
export type AgentCompileRoot = 'init' | 'behaviour' | 'division' | 'input' | 'spawner';

/**
 * Does this root carry a CURRENT agent — i.e. is `idx` in scope, along with the
 * `highWater` / `_alive` loop-control block a strict live-agent guard needs?
 *
 * FALSE for the two once-per-gesture SETUP kinds (`init`, `spawner`), whose ABI
 * has neither. A by-id emitter must take its RANGE-only arm there, and an
 * UNWIRED (self-targeting) emitter must degrade to a no-op rather than emit a
 * reference to an `idx` that does not exist — the documented init-event footgun,
 * which the spawner kind inherits by construction.
 *
 * `undefined` (a cell root or the agent OM) answers TRUE: both loop over cells /
 * agents, so `idx` is in scope.
 */
export function agentRootHasSelf(agentRoot?: AgentCompileRoot): boolean {
  return agentRoot !== 'init' && agentRoot !== 'spawner';
}

/**
 * Does a by-id write in this root need the RELAXED (range-only) guard?
 *
 * TRUE wherever Create Agent can STAGE a slot the graph then configures by
 * handle — the agent is `alive = 0` until Add Agent To World, so a strict
 * `_alive[id]` guard would silently drop every write that configures a newborn.
 * That is `init` + `behaviour` (unified spawning) and now BOTH input-mapping
 * kinds (an Editor brush may spawn around the agent it painted; a Spawner brush
 * is nothing but spawning).
 *
 * FALSE for `division` and for the agent OM (`undefined`), which never spawn —
 * so their emitted guard is byte-identical to before the input kinds existed.
 */
export function agentRootRelaxesGuard(agentRoot?: AgentCompileRoot): boolean {
  return agentRoot === 'init' || agentRoot === 'behaviour'
    || agentRoot === 'input' || agentRoot === 'spawner';
}

/** Compile-time helpers that wrap raw `r_<attrId>[idx]` / `w_<attrId>[idx]`
 *  access with sub-attribute parent-check guards when the attribute is a
 *  sub-attribute. Regular attributes pass through unchanged. Nodes that emit
 *  attribute reads should call these instead of inlining the buffer access. */
export interface CompileContext {
  /** Read expression for an attribute at the given cell index expression.
   *  Regular attribute → `r_<id>[<idxExpr>]`. Sub-attribute → ternary that
   *  returns `undefinedValue` when the parent's value at `<idxExpr>` is not in
   *  the configured `parentValues` set. */
  readAttrExpr(attrId: string, idxExpr: string, opts?: { fromWriteBuffer?: boolean }): string;
  /** Expression that evaluates true when the parent's value at `<idxExpr>` is
   *  in the configured `parentValues` set. Returns null when the attribute is
   *  not a sub-attribute. Used by iteration nodes (FilterNeighbors,
   *  GetNeighborsAttribute) to short-circuit non-matching cells. */
  parentMatchesExpr(attrId: string, idxExpr: string, opts?: { fromWriteBuffer?: boolean }): string | null;
  /** Returns the configured `defaultValue` for an attribute as a JS literal
   *  string (e.g., '0' for tag index 0, '1.5' for float). Falls back to a
   *  type-appropriate zero. */
  defaultValueLiteral(attrId: string): string;
  /** 3D Grid CA: true when the model is a 3D volume (dimension==='3d' && depth>1).
   *  NI-codec nodes use it to pick the 3-axis pack/unpack + the `_layer`/`WH`
   *  cell-resolution. Absent/false → the 2D 16-bit codec (byte-identical). */
  is3d?: boolean;
  /** "Skip Isolated Empty Cells" (inline-neighbour mode): true when the sparse
   *  feature is on, so the `nIdx_<nbr>` param carries the COMPACT packed
   *  per-slot offset table (length nSz — packNI/packNI3 values) instead of the
   *  huge `total × nSz` per-cell index table. Neighbour-reading node emitters
   *  decode each slot inline via `niCellExprStmts` (same torus/constant
   *  semantics). Absent/false → the classic table read (byte-identical). */
  inlineNbr?: boolean;
  /** Generic Agent Platform: which agent root the current compile is emitting
   *  (`'init'` = the once-per-reset Agent Init Event, `'behaviour'` = behaviourStep,
   *  `'division'` = divisionEvent, `'input'` = an EDITOR-kind Agent Input Mapping
   *  [per painted agent], `'spawner'` = a SPAWNER-kind one [once per brush
   *  application, NO self]). Used by the by-id setters (a wired Set Attribute, …)
   *  to relax the live-agent guard in the init context (a freshly Created agent is
   *  STAGED — alive=0 — until Add Agent To World commits it). Absent on cell roots
   *  AND on the agent OUTPUT MAPPING root. Read it through the two predicates
   *  below, never by comparing literals — that is what kept the eight by-id
   *  setters in step when the two input kinds were added. */
  agentRoot?: AgentCompileRoot;
  /** Generic Agent Platform: true when the current root belongs to the AGENTS
   *  graph (behaviourStep / divisionEvent / agentInit / agentOutputMapping), i.e.
   *  the emitted code runs in a per-agent function whose ABI carries the agent
   *  SoA + the `_field*` world dims — NOT the per-cell `W`/`H`/`D` step params.
   *  Distinct from `agentRoot`, which is undefined on the agent OUTPUT MAPPING
   *  root (it only tags the three roots whose live-agent guard differs). Used by
   *  the universal nodes that read the same thing from a different ABI on the two
   *  graphs (Get Grid Dimensions). Absent/false on cell roots. */
  agentGraph?: boolean;
  /** C9 / STEP 4 — which OPTIONAL per-agent SoA field groups this model allocates
   *  (`resolveAgentFieldGates(model)`). A gated-OFF group's ABI params are DROPPED,
   *  so an emitter that would read one MUST emit the typed default (0) instead of a
   *  dangling identifier — THE SAFETY CATCH. Writes need no guard: a dropped field
   *  is a zero-length typed array and `a[i] = v` on one is a silent no-op.
   *  Absent ⇒ everything allocated (the pre-C9 emit, byte-for-byte). */
  agentGates?: import('../../model/agentFieldGating').AgentFieldGates;
  /** Graph-Rewriting Automata (P2): the model's BOND attributes (per-EDGE state),
   *  in `bondAttrsOf(model)` order, each with its default already encoded to the
   *  NUMBER the ragged region stores. Get/Set Bond Attribute + Form Bond read it to
   *  (a) confirm the attribute still exists — an unresolved one emits its literal
   *  default instead of referencing an undefined `_bondAttr_<id>` param — and
   *  (b) know the default to fall back to when the agents are not bonded.
   *  Empty/absent on cell roots and on any model with no bond attributes. */
  bondAttrs?: ReadonlyArray<{ id: string; type: string; defaultValue: number }>;
  /** P4 — the per-agent STRUCTURAL REQUEST QUEUE stride (`D + 1`, the overflow
   *  bucket included) that Form / Break / Rewire Bond bake into their slot
   *  addressing (`idx * bondReqSlots + c`). The SAME number the agent store's
   *  request arrays are shaped by (`bondReqSlotsForModel`). Absent ⇒ 1 (the pre-P4
   *  single-slot shape, which every model without a queue verb keeps). */
  bondReqSlots?: number;
  /** This behavior moves agents AND searches for them, so every search looks further by the
   *  largest move so far (`_moved`, compiler/agentHashWalk.ts). Absent in every other model
   *  and under every other root: those search in bins of where the agents are now, or look at
   *  every agent. */
  tracksMoves?: boolean;
  /** This root makes agents AND reads agents by id, so the bound of such a read follows Create
   *  Agent (`_bornEnd`, compiler/newbornReads.ts). Absent everywhere else: the bound is `highWater`. */
  readsNewborns?: boolean;
}

/** Capability requirements for a node type. A node whose requirements aren't
 *  met by the current model is:
 *    - hidden from the palette and Add-Node menu (so users don't add nodes
 *      that won't work),
 *    - flagged with an amber `!` badge if already in the graph (so loading a
 *      `.gcaproj` that doesn't satisfy a requirement still surfaces the issue),
 *    - rejected by the compilers (defence-in-depth — runtime never silently
 *      misbehaves on a requirement violation).
 *
 *  Requirements are additive: a node satisfies the gate iff ALL flags hold for
 *  the current model. Adding a new capability flag means adding a check in
 *  `detectCapabilityRequirements` in `nodes/nodeValidation.ts`. */
export interface NodeRequirements {
  /** Requires `model.properties.updateMode === 'asynchronous'`. */
  async?: boolean;
  /** Requires `model.variegatedCells?.enabled === true`. */
  variegated?: boolean;
  /** 3D Grid CA: requires a 2D lattice (`dimension !== '3d'`). Generic 2D-only
   *  capability gate — a node carrying it is hidden from the palette / add-node
   *  menu in 3D models and badged if present. **Currently no node sets this**:
   *  the `neighborIndex` family was un-gated once the 3-axis (dr, dc, dl) codec
   *  landed on all three targets (it now packs three 10-bit fields in 3D). The
   *  flag is kept as infrastructure for any future genuinely-2D-only node. */
  lattice2d?: boolean;
  /** Bond-Graph Agents: an AGENT-world node (behaviourStep, GetSelfPosition,
   *  DivideAgent, FormBond, AffectCellsUnder, …). Available only when the model
   *  has `topologyMode.agents` enabled AND the user is editing the Agents rule
   *  graph (the active sub-tab is `'agents'`). Hidden everywhere else. */
  bondGraph?: boolean;
  /** Bond-Graph Agents: a LATTICE-world node (grid / neighbourhood reads, the
   *  classic CA set) that has no meaning in an agent rule graph. Hidden when the
   *  user is editing the Agents rule graph (active sub-tab `'agents'`). A node
   *  with neither `bondGraph` nor `lattice` is available in both graphs (e.g.
   *  arithmetic, Get Constant — pure value plumbing). */
  lattice?: boolean;
  /** Overseer: an EXPERIMENT-orchestration node (Run Generations, Reset Board,
   *  Collect Sample, …). Available only when `model.overseerConfig?.enabled`
   *  AND the user is editing the Overseer graph (active sub-tab `'overseer'`).
   *  Hidden everywhere else — with the feature off, no sign of these nodes
   *  exists anywhere in the UI. */
  overseer?: boolean;
}

/** Definition of a node type */
export interface NodeTypeDef {
  type: string;
  label: string;
  /** Optional alternate display label shown when the node sits in the AGENTS
   *  graph (active sub-tab `'agents'`). Lets a UNIVERSAL node read naturally in
   *  both contexts — e.g. `getCellAttribute` shows "Get Cell Attribute" on the
   *  Cells graph and "Get Self Attribute" on the Agents graph (it reads the
   *  current agent's own attribute there). Display-only: the node `type` /
   *  compile path are unchanged. Consumed by CaNode + the palette + the add-node
   *  menu via `displayNodeLabel(def)`. */
  agentLabel?: string;
  category: 'event' | 'data' | 'logic' | 'aggregation' | 'flow' | 'output' | 'color';
  color: string;
  /** Short one-sentence tooltip for the Add-Node menu and explorer. */
  description?: string;
  /** Optional alternate `description` shown in the AGENTS graph (pairs with
   *  `agentLabel`). Display-only. */
  agentDescription?: string;
  /** Per-node capability gating (async-only, variegated-only, ...). See
   *  `NodeRequirements`. Undefined = available in any model. */
  requirements?: NodeRequirements;
  ports: PortDef[];
  /** Optional: ids of STATIC ports that carry no meaning under the current
   *  config and should be HIDDEN in the editor (e.g. Math's `y` for the unary
   *  `sqrt`/`abs` ops, Update Indicator's `value` for `toggle`/`next`/`previous`).
   *  Applied as a final filter by BOTH CaNode's render path AND
   *  `effectivePorts.getEffectivePorts`, so the rule lives once on the node def
   *  instead of being duplicated (and risking drift) across both. Hiding is
   *  UI-only — the compilers ignore the dead port anyway, and any pre-existing
   *  edge into it simply goes unread. Nodes that ADD or transform ports per
   *  config (switch/sequence/expression) keep that logic inline; this hook is
   *  only for removing static ports.
   *
   *  `graph` is which rule graph the node is being rendered in (the editor's
   *  active sub-tab). It exists for the UNIVERSAL nodes whose port set differs
   *  between the Cells and Agents graphs — currently only `setAttribute`, whose
   *  optional `agentId` ("write ANOTHER agent by id") is meaningless on a cell
   *  grid, so the port is hidden there. Both consumers (CaNode's render path and
   *  `effectivePorts.getEffectivePorts`) pass `getActiveGraphKind()`; a caller
   *  that omits it gets `'cells'`, i.e. the conservative smaller port set. NB the
   *  COMPILERS never call this hook — they gate on `CompileContext.agentGraph`,
   *  so a hand-edited cell graph carrying an agent-only edge still emits the
   *  cell form. */
  hiddenPorts?: (config: NodeConfig, model?: CAModel, graph?: ActiveGraphKind) => string[];
  defaultConfig: NodeConfig;
  /** Emit JS code for this node. Returns code string.
   *  `boundary` is the model's boundary treatment ('torus' | 'constant'),
   *  needed by NI access emitters to inline the right cell-index expression.
   *  `ctx` provides sub-attribute-aware read helpers; nodes that emit attribute
   *  reads MUST call ctx.readAttrExpr instead of inlining `r_<id>[idx]` so the
   *  parent-check guard is applied when the attribute is a sub-attribute.
   *  Other nodes may ignore both. */
  compile: (
    nodeId: string,
    config: NodeConfig,
    inputVars: Record<string, string>,
    boundary?: 'torus' | 'constant',
    ctx?: CompileContext,
  ) => string;
}

/** Handle ID encoding: combine port kind, category, and port id */
export function handleId(port: Pick<PortDef, 'id' | 'kind' | 'category'>): string {
  return `${port.kind}_${port.category}_${port.id}`;
}

/** Parse a React Flow handle ID back to its parts */
export function parseHandleId(id: string): { kind: PortKind; category: PortCategory; portId: string } | null {
  const match = id.match(/^(input|output)_(value|flow)_(.+)$/);
  if (!match) return null;
  return {
    kind: match[1] as PortKind,
    category: match[2] as PortCategory,
    portId: match[3]!,
  };
}
