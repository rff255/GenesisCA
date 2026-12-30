# GenesisCA — Node Reference

This document catalogues every node in the GenesisCA Visual Programming Language (VPL),
describes the port type system, and flags redundancies or gaps. It is a working reference
to inform future consolidation — it does **not** describe any committed refactoring.

**Scope:** 158 registry node types across 7 categories (event, flow, data, logic, aggregation,
output, color) — 3 hidden from the Add Node menu (`macro` / `macroInput` / `macroOutput`), leaving **155 selectable** (53 of them agent nodes).

**The newest nodes are the two GLOBAL PERIODIC ROOTS** — **Grid Periodic Event**
[`gridPeriodic`] on the Cells graph and **Population Periodic Event** [`agentPeriodic`] on the
Agents graph. Each runs its chain **ONCE GLOBALLY** (not per cell, not per agent, no `self`) on
generations where `generation % Period === Phase` — the periodic counterpart to the Grid Init
Event and the Agent Init Event, for adding substrate, spawning a wave of agents, sweeping a
population, or reading an indicator and firing a Stop Event. They land at the TOP of the
generation, before the agent step and before the cell step. Both compile to ONE JS function the
worker executes on EVERY compile target (the Grid Init Event architecture), so no WASM/WebGPU
emit and no capability gate changed. **The pre-existing `periodicStep` was RENAMED to
`Agent Periodic Step`** in the same pass — it keeps its type id, but its old unqualified name
read as global when it is emphatically PER AGENT, which is the confusion these roots resolve.

The change before them was not a node but a BRUSH KIND: an AGENT Colour→Attribute mapping declares
`brushKind: 'editor' | 'spawner'`** (absent ⇒ `editor`, the historical behaviour, no migration).
An **Editor** brush runs the graph once PER AGENT the footprint covers, with that agent as `self`
(and may now also spawn agents around them / remove them — the `input` ABI carries the
`_agentCreate` / `_agentAddToWorld` closures + the `_killRequest` lane, drained IMMEDIATELY by the
paint handler). A **Spawner** brush runs it ONCE PER BRUSH APPLICATION with NO `self`: its root
gains **`Brush X` / `Brush Y` / `Brush Radius`** value outputs (plus `Brush Z` in 3D, appended to
the trailing 3D block so 2D stays a strict prefix) and it creates the agents itself. The two shapes
are the `input` and `spawner` kinds of the shared agent ABI descriptor; `spawner` is structurally
the Agent Init Event's signature plus the brush block. Kind is resolved ONLY through
`inputBrushKindOf` (`src/model/inputMappingParams.ts`), and a spawner→editor flip DESTROYS the
brush ports, so their wires are dropped by the same drop-never-repoint cascade a deleted parameter
follows.

**The change before it was also a port shape: the two input-mapping roots (`inputColor`,
`agentInputMapping`) have DYNAMIC value outputs** — one port per PARAMETER its Colour→Attribute
mapping declares (`Mapping.parameters`), three for a `color` parameter. A mapping that declares
none resolves to the historical `R` / `G` / `B` integer outputs, byte-identically, which is why
every shipped model's emitted code is unchanged. The single source of truth is
[`src/model/inputMappingParams.ts`](../src/model/inputMappingParams.ts) (`inputParamsOf` →
a flat CHANNEL list that IS the port list, the compiled ABI argument list and the paint payload,
in declared order); the ports are built by `buildInputParamPorts`, consumed by BOTH
`effectivePorts` and `CaNode`. An edge leaving a port the parameters no longer declare is DROPPED
by the reducer's cascade and, in a hand-edited file, named by `detectDanglingRefs`.

The newest CHANGE adds **no node at all**: the **Division Event** grew a `Sibling` output (the
OTHER daughter's id) and the four bond verbs became valid inside it, so a daughter can be
configured by id and BONDED TO A THIRD PARTY in the generation it is born — the one edge the
agent tier could not express (the partition only redistributes the mother's existing bonds, and
the A–B policy only adds the daughter–daughter edge). Both ride the `division` ABI as **gated,
trailing** blocks and the requests are applied by a SECOND structural drain, so a model that uses
neither is byte-identical. The newest NODE is still **Agent Input Mapping (C→A)**
[`agentInputMapping`] — the agent twin of the lattice `inputColor` root and the mirror image of
`agentOutputMapping`. It roots a SINGLE-agent graph the simulator's agent brush (Paint mode) runs
once per painted agent, with its mapping's parameters on its value outputs; its mapping is the C→A half of
`model.agentMappings` (the same `isAttributeToColor` discriminator the cell mappings use). Like the
agent colour pass and the Division Event it is compiled to ONE JS function run on the CPU for every
agent target — it is EVENT tempo (a user gesture), not step-hot, so there is nothing to gain from a
WASM/WebGPU emit. The pair before it was **Transfer Bond**
[`transferBond`] — hand this agent's bond with one partner over to a new partner, rewriting the
PARTNER's bond slot **IN PLACE**. Rewire Bond moves the same edge but is break+form at the
REQUESTER, and a break compacts by swapping the list's last entry into the freed slot, so it
SCRAMBLES the third party's adjacency order; Transfer overwrites the slot where it stands. Slot
order is not cosmetic for a graph automaton — a cubic triangle split keeps slot 0 and hands
slots 1 and 2 to its daughters — so it propagates into every later split. The bond KEEPS its
rest length, stiffness and attributes (it is the same edge re-pointed), which is why the node has
no value ports beyond the two ids. Encoding-wise it is the mirror image of the *between* encoding
(a paired Form Bond): the op kind rides the sign of the FORM lane instead of the break lane, so it
costs no new field and moves no baked offset. The previous pair was the **rule cadence**
one: **Get Generation** [`getGeneration`] — the current generation number, UNIVERSAL (cells
AND agents) — and **Agent Periodic Step** [`periodicStep`], an agent event root whose chain runs, FOR
EVERY AGENT, only every Nth generation. Cadence is *model semantics*, so it lives in the rule
graph rather than as an engine knob; Agent Periodic Step is lowered to
`Get Generation → Math(%) → Compare → If/Then`
before any target compiles, so it costs zero per-target emit. The **Graph-Rewriting Automata** milestone is COMPLETE at these
counts: its final phase shipped the two flagship samples (`Cubic GRA`, `SDCA — Couplers and
Decouplers`) and added **no new node types** — the verbs below are the whole rewriting
vocabulary. (**Form Bond** names BOTH ends: its optional `Agent A` port defaults to
THIS agent when unwired, and wiring it lowers the op to the *between* encoding — so ONE node covers
both "bond me to X" and "bond X to Y". A separate **Form Bond Between** node shipped that encoding
first and was **RETIRED** into this port once it became redundant; a legacy `.gcaproj` is rewritten
on load by `src/model/formBondBetweenMigration.ts` (`agentB` → `Target`) and emits byte-identical
code. The two-id form exists because the cubic **triangle split** needs the edge joining two agents
the rule CREATED THIS GENERATION: neither is `self`, and neither runs its own behaviour until the
next generation, so without it the split has to span two generations and the intermediate state
violates the very invariant the rule preserves. The request rides the REQUESTING agent's own queue
carrying both ids as PAYLOAD, so no thread writes another thread's rows and WebGPU still needs no
atomics;
**Rewire Bond** [`rewireBond`] — atomically MOVE one of
this agent's bonds from one partner to another, the verb graph-rewriting automata name; the
intermediate half-rewired state never exists, and nothing at all is applied if the move cannot
complete. It arrived with the per-agent structural-request QUEUE, which also lets Form / Break
Bond issue SEVERAL ops in one step (the earlier one-request-per-step limit made every
degree-preserving rewrite inexpressible); **Get / Set Bond Attribute** [`getBondAttribute` /
`setBondAttribute`] are the newest — per-EDGE user state read/written by PARTNER ID; a bond is
one object stored at both endpoints, so Set Bond Attribute writes BOTH slots [invariant I2] and
a directed quantity is expressed by STORING an owner/direction value, never by writing the two
sides differently. Form Bond seeds a new bond's values through one input port per bond
attribute. ALL THREE agent targets (JS↔WASM bit-parity; on WebGPU the bond store's slot
stride widens by one word per attribute and is promoted to read_write — with the one caveat that
BOTH endpoints writing the same bond in ONE step is order-undefined there);
**Neighbor Census** [`neighbourCensus`] — the
neighbour-state multiset as one node with one labelled port per state value, the input a
homogeneous GRAPH rule reads; lowered before compile so it costs no per-target emit;
**Apply Force To Agent** [`applyForceToAgent`] + **Apply Force To
Agents** [`applyForceToAgents`, the array-broadcast sibling, lowered to For Each → the single
node] add a force vector to ANOTHER agent (or every agent in an id array) by id,
the commutative cross-agent counterpart to Apply Force [race-free in both agent update modes];
**Get Grid Dimensions** [`getGridDimensions`] —
a UNIVERSAL node exposing the world's Width / Height / Depth (+ optional Center X/Y/Z = ⌊size/2⌋) on BOTH graphs;
the **Grid Init Event** [`gridInit`] + **Set Cell (at Position)**
[`setCellAtPosition`] added the global procedural-seeding pair; the milestone on what agents can do added **Get Age** + the two
sensing nodes **Get Agents In View** [the directional vision cone] + **Sense Hemifield** [the
Braitenberg L/R split of that cone]; the **Overseer** milestone added the **20
experiment-orchestration nodes** [incl. **Randomize Table** — re-roll a Lookup Table's values
from a seed for rule-space search] — see the dedicated section at the end of this document).
Indicator
nodes live within the `data` (readers) and `output` (writers) categories rather than a
category of their own. The variegated-cells, local-variable, and Bond-Graph-Agent nodes
appear in the editor only when their respective model feature is enabled (the 53 agent
nodes — §3.8 — only in a Bond-Graph-Agents model, and only on its Agents sub-tab. Nothing has
to be switched on for one of them: using it switches it on. Only Motion, Bonds or Growth that
somebody **set by hand** in Properties → Agents hides the nodes that could do nothing then; the
20 Overseer nodes only in a model with the Overseer enabled, and only on its Overseer
sub-tab).

**Composite value types (`vector` / `color`):** Make Vector / Break Vector / Vector
Op and Make Color / Break Color (the Unreal/Blender Make-Break pattern) bundle X/Y/Z
or R/G/B/A onto one wire (the Z component appears only in a 3D model). They are
**editor sugar** — a shared pre-compile pass (`expandComposites`) lowers them to plain
scalar `arithmeticOperator`/`getConstant` nodes before any target compiles, so vectors
run **natively on all three targets** (JS / WASM / WebGPU), on the grid AND agents (no
JS-only clamp). Apply Force has an optional "Vector input" mode that takes a force
vector directly (also lowered to its fx/fy/fz components).

On the **Agents** sub-tab the universal Get / Set / Update Attribute nodes display as
**Get / Set / Update Self Attribute** (via `NodeTypeDef.agentLabel` / `displayNodeLabel`) —
they read/write the agent's own attribute. The same mechanism de-noises the agent-only
catalogue there (display-only; the canonical `label` in the tables below and the node
`type` ids are unchanged): the redundant "Agent" qualifier is dropped from self / by-id
operations — *Get Self Position* → **Get Position**, *Get/Set Agent Position / Radius /
Attribute / Offset* → **Get/Set … (by ID)**, *Apply Force To Agent* → **Apply Force (by
ID)**, *Add Agent To World* → **Add To World**, *Set Agent Sprite* → **Set Sprite**,
*Divide Agent* → **Divide Self** — the five field-bridge nodes gain an explicit
**(CA Grid)** suffix (they are the only agent nodes that touch the lattice), and *Set
Cell Looks* displays as **Set Agent Looks** (its glyph UI is hidden on the Agents graph —
glyphs are a render no-op for agents). Set-of-agents nodes (Get Nearby Agents, Filter
Agents, …) keep "Agents": there the word names the data, not the context.

**Editor-only constructs** (not counted above, no computation): comments, groups, and
**reroute points**. A reroute is a movable relay dot placed on a wire (Blender / Unreal
blueprint style) to bend connections and fan one output out to many consumers; it always
relays an *output* (one input, many outputs), can be chained, and is stripped before
compilation by `collapseReroutes` ([rerouteCollapse.ts](../src/modeler/vpl/compiler/rerouteCollapse.ts)) so `A → reroute → B`
compiles identically to `A → B` on all three targets.

---

## 1. Overview

A GenesisCA model's per-generation behaviour is defined by a **graph of nodes connected
by edges**. The graph is compiled (once, at edit time) into a JavaScript function that
runs over every cell every generation.

Every node has:

- a **category** (colour-coded in the Modeler),
- zero or more **input ports** and zero or more **output ports**,
- an optional **configuration object** (dropdowns, inline widgets) whose values are
  stored on the node instance.

Ports come in two **kinds** and two **categories**:

| Port category | Visual | Meaning |
|---|---|---|
| `flow` | green, animated dashed line | Execution order — analogous to an event or continuation |
| `value` | blue, solid line | Carries data (numbers, binary values, tags, arrays of those) |

Event nodes (`step`, `initEvent`, `inputColor`, `outputMapping`) are the **entry points** —
each one is a root the compiler starts from. A flow chain from an event determines what runs,
and in what order, for the corresponding phase (per-cell initialization on Reset / main
generation / paint / color pass).

Value nodes compute their output based on their inputs. They are evaluated on demand
by downstream consumers.

---

## 2. Port Type System

The first column is the INTERNAL type id (what `PortDef.dataType` / `Attribute.type`
store and what `.gcaproj` files serialize). The UI shows friendlier names for two of
them: `bool` renders as **Binary** and `float` as **Decimal** everywhere the user reads
a type name (see `typeDisplayName` in `src/model/typeLabels.ts`).

| Data type | UI name | Semantics | Scalar | Array | Inline widget |
|---|---|---|---|---|---|
| `bool` | Binary | 0 / 1 (stored in `Uint8Array`) | yes | yes | `bool` (dropdown) |
| `integer` | Integer | whole number (stored in `Int32Array` for attrs; plain JS number elsewhere) | yes | yes | `number` |
| `float` | Decimal | decimal (`Float64Array` for attrs) | yes | yes | `number` |
| `tag` | Tag | index into a named-values list (`Int32Array`) | yes | yes | `tag` (dropdown) |
| `neighborIndex` | NeighborIndex | slot index into a neighborhood (`Int32Array`); typed-distinct from `integer` to catch the silent index-kind hazards in §7 | yes | yes | `number` |
| `vector` | Vector | a 2D/3D direction bundled on one wire (composite PORT type) **and** a stored **attribute / Local-Variable** type; both are lowered to scalar `float` components before compile (see below) | yes | — | — |
| `color-r/g/b` | Color | 3 integer channels — emitted as separate ports (a composite `color` port type also exists — see below) | yes | — | `color` (on triples) |
| `any` | — | type-agnostic; most ports use this | yes | depends on `isArray` | varies |

**Notable non-obvious rules**

- The compiler does not verify data-type matches when connecting value ports, **except**
  for `neighborIndex` ports: a NeighborIndex port may only connect to another
  NeighborIndex port or to an `any`-typed port. Other type mismatches (bool ↔ int,
  int ↔ float, etc.) are still allowed for back-compat. Connections are also blocked
  by **category** (flow↔flow, value↔value) and structural checks (cycles,
  self-connection, duplicate targets unless the input has `isArray: true`).
- Wiring a non-NI integer source (e.g. `groupCounting.Positions`,
  `groupOperator.Position`, `getRandom.Value`) into a NeighborIndex port surfaces an
  amber warning badge on the target node — see §7 for the index-kind hazards this
  prevents.
- A port with `isArray: true` expects an array; some aggregation inputs (`aggregate.Values`)
  additionally accept **multiple simultaneous connections** on the same port, producing
  an array from the individual scalars upstream.
- Per-channel color transport (three separate `integer` ports `r`, `g`, `b`) remains the
  runtime norm, but composite **`vector` / `color` PORT types** now exist as editor sugar
  (Make/Break Vector, Make/Break Color, Vector Op) — lowered to scalars by
  `expandComposites` before any target compiles. See the composite-types note in §1 and
  the nodes in §3.4 / §3.7.
- **`vector` is ALSO a stored attribute + Local-Variable type** (a per-cell / per-agent
  direction — flow field, facing, accumulated force). It has no dedicated nodes: the
  ordinary read/write nodes flip their `value` port to `vector` when the picked attribute/
  variable is a vector (Set drops its inline number widget), so a vector attr/var wires
  straight to Make / Break Vector / Vector Op. `lowerVectorAttrs`
  (`src/modeler/vpl/compiler/vectorAttr.ts`) rewrites them into per-component Make/Break
  over scalar-float component attributes before any target compiles — so storage runs
  natively on JS / WASM / WebGPU with no new per-target emit. **Lowered** (can read/write a
  vector): **Get/Set (Self) Attribute**, **Get/Set Variable**, **Get Neighbor Attr By
  Index / By Tag**, **Set Neighbor Attr By Index**, **Set Neighborhood Attribute**,
  **Get Agent Attribute** (by id), and **Transfer Cell Attributes to Neighbor**
  (config-slot expansion). **Not lowered** (no single-vector shape — badged in the modeler,
  use a scalar node + Break Vector): array-of-neighbours reads (Get Neighbors Attribute /
  By Indexes / Get Agents Attribute), Filter Neighbors, and Update Attribute.
- **Multi-attribute slots** — the five accessor nodes (**Get/Set (Self) Attribute**,
  **Get Model Attribute**, the by-id **Get Agent Attribute**) take a dynamic number of
  attribute slots (`extraCount` + per-slot `attr_N` config; ports `value_N`, indexed from 2 —
  slot 1 is the legacy `attributeId`/`value`, so old files are untouched). Gets expose one
  output per slot; Sets take one input per slot (written in slot order) with type-adaptive
  inline widgets. `expandMultiAttrs` (`src/modeler/vpl/compiler/multiAttrExpand.ts`) rewrites
  every multi-slot node into single-slot primitives before any target compiles — so slots run
  on JS / WASM / WebGPU, cell + agent graphs, 2D + 3D, and compose with vector attributes
  (a vector in a slot lowers via `lowerVectorAttrs` like the primary).
- Unconnected input ports fall back to an inline widget value when one is defined; if no
  inline widget is defined and the port is unconnected, the compiler uses a type-
  appropriate default (`0`, `false`, or an empty array).

**Handle ID format** (used only in serialization): `${kind}_${category}_${portId}`
— e.g. `input_value_values`, `output_flow_body`. See
[src/modeler/vpl/types.ts](../src/modeler/vpl/types.ts).

---

## 3. Full Node Catalogue

Grouped by category. `I` = input port, `O` = output port, `(arr)` = array port.

### 3.1 Events — `event` (entry points)

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 1 | `step` | Generation Step | Main per-cell update for each generation. | `O: DO` (flow) | Singleton — one per graph |
| 2 | `initEvent` | Init Event | Runs once per cell on simulator **Reset** (after defaults are applied, before the first colour pass). | `O: DO` (flow), `O: x` `O: y` `O: maxX` `O: maxY` (int); 3D models also expose `O: z` `O: maxZ` (int) | Singleton. Useful for procedural initial state (gradients, deterministic noise, random orientations). Not triggered by Load State. `z`/`maxZ` are hidden in 2D models |
| 3 | `inputColor` | Input Mapping (C→A) | Triggered by painting on the simulator canvas (and by image import, once per cell). | `O: DO` (flow) + **DYNAMIC**: one value output per parameter its mapping declares (a `color` parameter → three integer channels `<key>_r/_g/_b`). A mapping declaring none resolves to the legacy `O: R` `O: G` `O: B` (int). | Requires `mappingId` |
| 4 | `outputMapping` | Output Mapping (A→C) | Computes cell colour for a viewer. | `O: DO` (flow) | Requires `mappingId`; runs once/frame after all steps |
| 5 | `stopEvent` | Stop Event | Terminates the simulation run with a user-defined message when its flow input fires. | `I: DO` (flow) | Text widget on body holds the message; first triggered stop in a step wins; WASM emitter mirrors the JS emit via `i32.store` at `layout.stopFlagOffset` |

### 3.2 Flow Control — `flow`

**Pass-through chaining (`next` port).** Every flow-input node except Sequence and Macro
carries a pass-through flow output (port id `next`): action nodes label it **NEXT** (their
only output) and control nodes label it **DONE** (the "Completed" continuation). On BOTH it
renders as the FIRST output port — top-right, aligned with the node's flow input — so a
chain of nodes keeps a horizontal through-line instead of drifting downward; a control
node's branch outputs (THEN/ELSE/BODY/CASE_N/DEFAULT) hang below DONE. Targets run
immediately after the node — after the whole construct for control nodes — at the same
scope, before the parent port's next sibling target (depth-first). Chaining `A.NEXT → B`
compiles byte-identically to fanning both out of the parent port, on all three targets; it
exists purely to keep graphs readable without Sequence nodes. See
[IMPACT_MAP_FLOW_PASSTHROUGH.md](IMPACT_MAP_FLOW_PASSTHROUGH.md).

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 6 | `conditional` | If / Then / Else | Branch on a binary condition. | `I: CHECK` (flow) `I: IF` (bool) / `O: DONE` `O: THEN` `O: ELSE` (flow) | DONE is the FIRST output (top); runs after the if/else completes (either branch, or none) |
| 6b | `assertActiveViewer` | Assert Active Output Mapping | Run a branch ONLY while the chosen Attribute→Color mapping is the viewer the simulator is currently showing — so visualization-only work costs nothing when its viewer is off screen. | `I: DO` (flow) / `O: DONE` `O: IF ACTIVE` (flow); config `mappingId` (A→C mappings only) | **Conditional minus the ELSE**, deliberately: `IF ACTIVE` is a real BRANCH port, so sink analysis SINKS the values only it consumes INSIDE the guard (a transparent `next`-style guard would leave the work above it and save nothing). `DONE` keeps its universal meaning and runs unconditionally. The test is always "is this mapping the simulator's ACTIVE viewer", on every entry point. Emits the SAME comparison Set Cell Looks uses — JS `_isV_<safeId>`, WASM's per-step `viewerLocals` i32, WGSL `control.activeViewer` — so the two can never disagree. **Lattice-only** (`LATTICE_ONLY_TYPES`): the WebGPU AGENT shader carries no activeViewer, so shipping it on the Agents graph would be a partial target set. An unset / C→A / no-branch config DROPS the branch on every target; an unknown id is a named error from the shared dangling-reference gate |
| 7 | `sequence` | Sequence | Execute two flows in order. | `I: DO` / `O: FIRST` `O: THEN` (flow) | No DONE — its last THEN is the continuation |
| 8 | `loop` | Loop | Repeat flow N times (or over a From..To range). | `I: DO` (flow) `I: COUNT` (int) `I: FROM`/`I: TO` (int, range mode) / `O: DONE` `O: BODY` (flow) `O: INDEX` (int) | DONE is the FIRST output (top); runs after all iterations. INDEX = the iteration counter, only valid inside the BODY chain (all targets: cells, agents, overseer). `config.mode`: `count` (default — INDEX 0..N-1) or `range` (INDEX runs FROM..TO **inclusive**, ascending; FROM > TO runs zero times; hiddenPorts swaps Count ↔ From/To) |
| 9 | `forEachInArray` | For Each In Array | Iterates a typed array, exposing the per-iteration `Element` and its 0-based `Index`. Body action nodes can consume either directly; body value nodes that depend on `Element`/`Index` (e.g. `Math.add(element, 1) → setIndicator`, or `arrayElement(otherArr, index)`) emit inline inside the loop block on all three targets. | `I: DO` (flow) `I: Array` (any[]) / `O: DONE` (flow) `O: BODY` (flow) `O: Element` (any) `O: Index` (int) | DONE is the FIRST output (top). Full JS / WASM / WebGPU lockstep. An unwired Array skips body AND DONE |
| 10 | `switch` | Switch | Multi-way branch (by value or conditions). | `I: CHECK` (flow) `I: VALUE` (optional) / `O: DONE` + dynamic `O: CASE_N` + `O: DEFAULT` | 2 modes: `conditions` (per-case bool inputs) or `value` (compare to cases). Value-mode types: Integer / Decimal / Tag / **Neighbor Index** (NI cases are wired, equality-only). Optional `firstMatchOnly`. DONE is the FIRST output (top), re-hoisted above the dynamic CASE_N ports; runs after the matched case(s) |
| 11 | `macro` | Macro | Reusable sub-graph. | dynamic — ports from `MacroDef.exposedInputs/Outputs` | Requires `macroDefId`; compiler inlines the subgraph. No auto pass-through (expose a flow output explicitly) |

### 3.3 Data readers — `data`

> **3D Grid CA note:** the whole **`neighborIndex` node family** — `getNeighborAttributeByIndex`, `setNeighborAttributeByIndex`, `neighborIndexFromOffset`/`FromTag`, `flip`/`breakDownNeighborIndex`, `getAllNeighborIndexes`, `getNeighborIndexesByTags`, `getNeighborsAttrByIndexes`, `filterNeighbors`, `joinNeighbors`, `pick[N]RandomNeighbor` — works in **both 2D and 3D**. The packed NI codec is dimension-aware: 2D packs two 16-bit offsets `(dr, dc)`; 3D packs three 10-bit offsets `(dr, dc, dl)` (±511 per axis). `neighborIndexFromOffset` and `breakDownNeighborIndex` expose a third `dl` (layer) port that appears only in 3D models. (These nodes were 2D-only before the 3-axis codec landed on all three compile targets.)

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 12 | `getCellAttribute` | Get Cell Attribute | Read current cell's attribute. Extra attribute slots (`extraCount` + `attr_N`) read several attributes through per-slot `value_N` outputs. | `O: Value` (any) + `O: value_N` per extra slot | Requires `attributeId` (+ each slot's `attr_N`). Multi-slot nodes expand to single-slot primitives pre-compile (`multiAttrExpand.ts`) |
| 12a | `getCellPosition` | Get Cell Position | Outputs the current cell's grid coordinates — a controlled, own-cell-only break of locality (spatial gradients, region rules, coordinate-aware Output Mappings). | `O: Row` (int) `O: Col` (int) `O: Layer` (int, 3D only) | Multi-output; `Layer` hidden in 2D. No config. `NEVER_INVARIANT` (per-cell). Works in every event. |
| 12c | `getGeneration` | Get Generation | Outputs the current generation number, **0-based**: the first step after a Reset is 0. **UNIVERSAL** — cells AND agents read ONE shared counter, so both layers see the same number within a generation. Compose it for cadence (`Get Generation → Math (%) → Compare (==) → If/Then`), for time-varying colour, or for anything that should change with the clock. | `O: Generation` (int) | Pinned semantics: an **Init event reads 0** (Reset zeroes the counter before running it); a **Division Event reads the generation the division happened in**; an **Output Mapping reads the generation about to be computed** (it runs after the increment). Pure + input-free ⇒ loop-invariant and CSE-eligible. Threading costs nothing on a model that omits it — the param / struct field / WASM load simply are not emitted |
| 12b | `getGridDimensions` | Get Grid Dimensions *(shown as **Get World Dimensions** on the Agents tab)* | Outputs the SIZE of the world — Width, Height and (3D) Depth — so a rule can be written independently of the grid size (centre-relative seeding, normalised coordinates, distance from an edge). The **"Output center"** checkbox additionally exposes the grid CENTRE — `Center X` = ⌊Width/2⌋, `Center Y` = ⌊Height/2⌋ (+ `Center Z` = ⌊Depth/2⌋ in 3D) — so "seed/measure from the middle" needs no hand-wired ÷2 arithmetic. **UNIVERSAL**: works on the Cells graph (the lattice grid size) AND the Agents graph (the agent world size — the agent world IS the cell grid, 1:1), in every event on both. | `O: Width` (int) `O: Height` (int) `O: Depth` (int, 3D only) `O: Center X` (int) `O: Center Y` (int) `O: Center Z` (int, 3D only) | Multi-output; `Depth`/`Center Z` hidden in 2D; the centre ports hidden unless the `withCenter` checkbox is on (UI declutter only — every target still emits them, so a wire survives unticking it). Pure + input-free ⇒ loop-invariant (hoisted out of the per-cell/per-agent loop) and CSE-eligible (two instances merge). Values are always LIVE — a simulator Resize recompiles with the real dims; nothing is baked into the model file. |
| 13 | `getModelAttribute` | Get Model Attribute | Read global model-level attribute. Extra attribute slots read several model attributes (a color attribute in a slot exposes `r/g/b/a_N`). | `O: Value` OR `O: R/G/B/A` (if attr is a color) + per-slot outputs | Requires model-level `attributeId` (+ each slot's `attr_N`). A colour attr always exposes A (it always occupies four slots) |
| 14 | `getNeighborsAttribute` | Get Neighbors Attribute | Read attr of **every** neighbor → array. | `O: Values` (arr) | Requires `neighborhoodId` + `attributeId`; allocates a scratch array per cell |
| 15 | `getNeighborAttributeByIndex` | Get Neighbor Attr By Index | Read **one** neighbor by index. | `I: INDEX` (NI) / `O: Value` | Requires `neighborhoodId` + `attributeId`; read-only so sync-safe. Index port retyped to `neighborIndex`. |
| 16 | `getNeighborAttributeByTag` | Get Neighbor Attr By Tag | Read **one** neighbor by neighborhood-tag name. | `O: Value` | Requires tag in the neighborhood's `tags` map |
| 17 | `getNeighborIndexesByTags` | Get Neighbor Indexes By Tags | Return neighborhood indices matching a set of tag names. | `O: Indexes` (NI arr) | Dynamic config rows per tag |
| 18 | `getNeighborsAttrByIndexes` | Get Neighbors Attr By Indexes | Read attr values for a given NeighborIndex array. | `I: INDEXES` (NI arr) / `O: Values` (arr) | Pair with `filterNeighbors`, `getNeighborIndexesByTags`, or `joinNeighbors` |
| 19 | `getAllNeighborIndexes` | Get All Neighbor Indexes | Returns the full NI[] of a neighborhood — every slot, [0..nbrSize-1]. Bootstrap for filterNeighbors / forEachInArray chains without needing tags. | `O: Indexes` (NI[]) | Compile-time-resolved |
| 20 | `neighborIndexFromOffset` | Neighbor Index (from Offset) | Build a NI pointing at the (dRow, dCol) slot of the chosen neighborhood. Compile-time-resolved. | `O: Value` (NI) | Returns -1 if the offset is not in the neighborhood |
| 21 | `neighborIndexFromTag` | Neighbor Index (from Tag) | Build a NI pointing at the slot tagged with the given name. Compile-time-resolved. | `O: Value` (NI) | Same shape as fromOffset but resolves by tag name |
| 22 | `flipNeighborIndex` | Flip Neighbor Index | Mirror a NI horizontally / vertically / both. Compile-time precomputed lookup table. | `I: Index` (NI) / `O: Value` (NI) | Returns -1 when the flipped offset isn't in the configured neighborhood |
| 23 | `breakDownNeighborIndex` | Break Down Neighbor Index | Unpacks a NeighborIndex into its `(dRow, dCol)` offset components. | `I: Index` (NI) / `O: dr` `O: dc` (int) | Inverse of `neighborIndexFromOffset`; useful for direction-aware movement logic |
| 24 | `arrayElement` | Get Array Element | Returns `arr[position]` with bounds check; out-of-range yields a safe default (-1 for NI / integer, 0 for decimal, false for binary). The read counterpart of Set Array Element. | `I: Array` `I: Position` (int) / `O: Value` | Bridges Position outputs of group* nodes back to NIs via a parallel array |
| 25 | `arrayLength` | Array Length | Returns the number of elements in an array. | `I: Array` / `O: Length` (int) | |
| 26 | `getConstant` | Get Constant | Emit fixed binary / integer / decimal / tag / orientation / face label. | `O: Value` | `constType` + `constValue` config; `faceLabel` only listed when Variegated Cells is enabled (emits the compile-time integer index of the chosen label, with implicit `none`=0) |
| 27 | `getRandom` | Get Random | Random binary / integer / decimal (uniform, normal or exponential) / orientation, one option picked uniformly from a wired Options array, a random **vector** of a given length and angular spread, or a random **color**. | `I: P` (float, Binary), `I: Min` `I: Max` (float, inline, Integer + uniform Decimal), `I: Mean` `I: Std Dev` (float, inline, normal/exponential Decimal), `I: Options` (any, isArray) `I: Fallback` (any, inline) (Options), `I: Norm` `I: Angle°` `I: Dir X` `I: Dir Y` `I: Span°` (float, inline, Vector) / `O: Value`; Vector mode instead exposes `O: X` `O: Y` (float) + `O: Vector` (vector); Color mode instead exposes `O: R` `O: G` `O: B` (int) + `O: Color` (color) | **Every parameter is a PORT**, so Min/Max/Mean/σ/Norm/Angle/Span can be driven by a wire. Draw counts (identical on every target): normal = **2** stream advances (Box-Muller, fixed count — never a rejection loop), **color = 3** (one uniform draw per channel, in the order R, G, B), everything else = **1**. Vector: the direction is uniform within ±Span°/2 of a reference — a compass **Angle°** (0° = north = −y, 90° = east = +x, matching the sprite heading convention) or a wired **Dir X/Y**; a zero wired direction falls back to north. Planar (XY) in 3D models too. Color: each channel is `floor(u * 256) & 255`, a uniform integer in 0..255; **no alpha is drawn** (a random opacity is almost never wanted), so the composite `Color` port carries a literal 255. Both composite outputs (`Vector`, `Color`) lower (via `expandComposites`) to this node's OWN component ports, so wiring one costs no extra draw however many consumers it has. Legacy `config.min`/`config.max` are migrated onto the ports on load |
| 28 | `getVariable` | Get Variable | Read a Local Variable's current value (scalar) or its underlying typed array (array variables — consumers iterate like any array source). | `O: Value` (any / **vector**) | Requires `variableId`; output shape (scalar vs array) derived from the variable's `kind`. A **vector**-typed scalar variable retypes `Value` to a composite `vector` port (`vectorPortDims`) and lowers to a Make Vector over its components. Per-cell scratch, reset to `initialValue` each cell |
| 29 | `getOrientation` | Get Orientation | Read the current cell's orientation (0–3 = 0/90/180/270° CW). | `O: Orientation` (int) | **Variegated Cells only** |
| 30 | `getFacingOrientation` | Get Facing Orientation | Read the orientation of the neighbour touching this cell in a fixed direction (N/E/S/W/diagonals). Does not use a neighborhood. | `O: Orientation` (int) | **Variegated Cells only**; `directionTag` config; honours boundary treatment |
| 31 | `getNeighborOrientationByIndex` | Get Neighbor Orientation By Index | Read the orientation of one neighbour by NeighborIndex. | `I: Index` (NI) / `O: Orientation` (int) | **Variegated Cells only**; read-only so works in sync + async |
| 32 | `getFacingLabels` | Get Facing Labels | Resolve the two face labels touching at a 1-step encounter in a fixed direction — accounts for both cells' orientations and face patterns. | `O: My Face` `O: Their Face` (int) | **Variegated Cells only**; `directionTag` config; no neighborhood. Pair with `lookupInteraction` |
| 33 | `getAllFacingLabels` | Get All Facing Labels | Two parallel arrays of face labels at each 1-step encounter — 8 slots (Moore N/NE/E/SE/S/SW/W/NW) or 4 slots (cardinal N/E/S/W) when `cardinalsOnly` is checked. | `O: My Faces` `O: Their Faces` (int arr) | **Variegated Cells only**. Pair with `aggregate`/`interactionTableMap` for energy sums or `forEachInArray` for per-direction logic |
| 34 | `interactionTableMap` | Table Map | Vectorised `lookupInteraction`: indexes a Lookup Table model attribute by two parallel index arrays (rows + cols) → decimal array. | `I: Rows` `I: Cols` (int arr) / `O: Values` (float arr) | Works with or without Variegated Cells; pair with `aggregate.product` for `P_break = ∏ P_B`. Multi-axis tables supported only when they have exactly **2 axes** |
| 35 | `getIndicator` | Get Indicator | Read an indicator whose value is a single number: standalone, linked **Total**, or a scalar **graph** metric. One that counts each value (frequency of a tag, Binary or Integer; degree histogram) gives how many have ONE value, chosen in a second list. Decimal frequencies and spatial ones are offered but disabled. | `O: Value` (any) | Requires `indicatorId`, and `category` where there is a second list. A computed one is measured at the start of each generation, from the board as it stands |

### 3.4 Logic & Math — `logic`

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 36 | `arithmeticOperator` | Math | `+ − × ÷ % sqrt pow abs negate floor ceil round max min mean exp log sin cos tan tanh` (`log` = natural log; `round` = `floor(x + 0.5)` on every target — never banker's rounding; `negate` = unary minus, an IEEE sign flip that is bit-identical across targets incl. `-0`/NaN and needs no host import). | `I: X` `I: Y` (num, `Y` hidden on unary ops) / `O: Result` | Unary ops (`sqrt abs negate floor ceil round exp log sin cos tan tanh`) read only `X` |
| 37 | `expression` | Math Expression | Type a math formula instead of wiring many Math nodes — collapses an equation-heavy chain into one node. Operators `+ − × ÷ % ^`, functions `sqrt abs floor ceil round min max pow mod exp log sin cos tan tanh` (`log` = natural log), constants `pi` `e`. Variables come from the input ports. | dynamic `I: a…h` (1–8 ports, **2 by default**, each renamable — the name editors + the port-count stepper sit behind the collapsed-by-default `▸ Inputs` row) / `O: Result` | Parses to a shared AST; JS / WASM / WebGPU lockstep. The node body renders that same AST as typeset maths (stacked fractions, superscripts, radicals, `\|x\|`, upright `mod`) with parentheses re-derived from precedence. Scalar-only — no array/neighbour reductions. Transcendentals use `Math.*` (JS) / native intrinsics (WGSL) / imported host funcs (WASM, alongside `pow`) |
| 38 | `proportionMap` | Proportion Map | Linear remap `X ∈ [inMin..inMax] → [outMin..outMax]`. | `I: X`, `I: inMin`, `I: inMax`, `I: outMin`, `I: outMax` / `O: Result` | |
| 39 | `interpolation` | Interpolate | `T ∈ [0,1] → [Min..Max]`. | `I: T`, `I: Min`, `I: Max` / `O: Result` | |
| 40 | `statement` | Compare | `== != > < >= <=` on two scalars, or `Between` / `Not Between` (range check with configurable low/high sides). A `compareType` selector (Numerical / Bool / Tag / Neighbor Index) swaps the inline operand widgets; non-numerical types are equality-only (==/!=). Tag mode adds a tag-attribute picker (à la Get Constant). | `I: X` `I: Y` `I: Y₂` (between-family only) / `O: Result` (bool) | Name collision risk with `groupStatement` |
| 41 | `logicOperator` | Logic | `AND OR XOR NOT` on binary values. | `I: A` `I: B` (hidden for NOT) / `O: Result` (bool) | |
| 125 | `logicalExpression` | Logical Expression | Type a boolean formula instead of wiring a chain of Compare + Logic nodes — what Math Expression is to Math. Operators `NOT AND XOR OR` (or `! && ^ \|\|`), the comparisons `< <= > >= == !=` (`=` is `==`), calculations on either side of a comparison (`+ - * / %` and the functions of Math Expression: `blue > red + waste`), parentheses, numbers, literals `true`/`false` (or `1`/`0`). Precedence `calculation > CMP > NOT > AND > XOR > OR`, so `NOT n > 2` is `NOT (n > 2)`; boolean binary operators are left-associative, comparisons do NOT chain (`a < b < c` is an error naming the `AND` rewrite); operator words and literals are case-insensitive. A variable is dual-role — bare it is truthy-tested, in a comparison it is its raw number. `^` is XOR, so a power is `pow(x, 2)`. | dynamic `I: a…h` (**`any`** — the same operand typing Compare uses, so numeric sources are offered; 1–8 ports, **2 by default**, each renamable — same collapsed-by-default `▸ Inputs` row as Math Expression; the inline widget stays bool) / `O: Result` (bool) | Parses to its OWN small AST (the boundary with Math Expression's grammar is the RESULT — this one answers yes or no, that one a number; calculations share Math Expression's tree and emitters); JS / WASM / WebGPU lockstep on both the cell and agent loops, plus the Overseer driver. The node body renders that AST with `¬ ∧ ⊕ ∨` + `< ≤ > ≥ = ≠` and parentheses re-derived from precedence. Boolean reads are truthy-tested (`≠ 0`) and the result is the project's numeric bool 1/0 — identical to `logicOperator`; comparisons reproduce `statement` (Compare) exactly, f64 on the CPU targets and f32 on the GPU ones, with exact `==` / `!=` |
| 42 | `valueSwitch` | Value Switch | `condition ? ifValue : elseValue`. Pure value, no flow port. **Dual-mode:** scalar selector, array relay, OR composite relay. | `I: Condition` (any) `I: If` (any) `I: Else` (any) / `O: Result` (any) | All inputs optional (inline defaults: condition=false, if=1, else=0). Both branches always evaluate — for short-circuit use flow `conditional` instead. **Array relay:** when BOTH `If` and `Else` are wired to array producers (e.g. two `filterNeighbors`), `Result` is the selected array (feed it to `pickRandomNeighbor` / `arrayElement` / `aggregate` / …). All three targets — JS relays the reference, WASM selects the scratch offset/len (zero-copy), WebGPU copies the chosen branch. **Composite relay:** when BOTH `If` and `Else` carry the SAME composite (`vector` or `color`), `Result` is that composite — wire it into Break Vector / Vector Op / a `vector` attribute's Set Attribute / Apply Force. Lowered by `expandComposites` into one SCALAR Value Switch PER COMPONENT (sharing the one condition), so every target emits it through the verified scalar path with no per-target composite code. Both branches must agree: one composite + one number has no per-component meaning, so the editor refuses to create it and the compiler reports it by name. |
| 43 | `lookupInteraction` | Table Lookup | Index a Lookup Table model attribute by a row + column index — or by **one index per axis** for a multi-axis (N-D) table (from face labels, tag reads, or neighbour counts) → decimal. | `I: Row` `I: Col` (int, inline) OR `I: Axis 0..5` (multi-axis) / `O: Value` (float) | Works with or without Variegated Cells; axes-mode ports slice per the table; loop-invariant when all indices are |
| 108 | `makeVector` | Make Vector | Bundle X / Y / Z scalars into a single `vector` value (the Unreal Make Vector / Blender Combine XYZ). | `I: X` `I: Y` `I: Z` (float, inline) / `O: Vector` (vector) | `Z` hidden in 2D (z = 0). Lowered to scalars by `expandComposites` → runs on all 3 targets |
| 109 | `breakVector` | Break Vector | Split a `vector` back into its X / Y / Z scalar components (Unreal Break Vector / Blender Separate XYZ). | `I: Vector` (vector) / `O: X` `O: Y` `O: Z` (float) | Multi-output; `Z` hidden in 2D. Lowered to scalars (all targets) |
| 110 | `vectorOp` | Vector Op | Vectorial math on `vector` values: Add / Subtract / Scale (×scalar) / Dot / Cross / Length / Normalize / Distance / Negate / Lerp / **Rotate (2D)** / **Rotate Around Axis (3D)**. Operates on the bundled [x, y, z] so you never touch the components. | `I: A` `I: B` `I: Axis` (vector) `I: Scalar` `I: T` `I: Angle°` (float, inline) / `O: Vector` (vector) `O: Value` (float) | Multi-output; ports shown per op (`hiddenPorts`). Vector-returning ops → `Vector`; Dot / Length / Distance → `Value`. **Angles are in DEGREES**; + rotates from +X toward +Y = clockwise on screen (rows grow downward). **Rotate** spins the XY plane about Z and passes Z through (so it works in 2D and 3D); **Rotate Around Axis** is Rodrigues about an arbitrary axis, offered only in a 3D model (a zero axis normalises to 0 via the ÷0→0 guard, degenerating to `v·cosθ`). Lowered to `arithmeticOperator` trees (deg→rad × then sin/cos) → all 3 targets |

### 3.5 Aggregation — `aggregation`

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 44 | `groupCounting` | Count Matching | Count array values matching a comparison vs X (`==`, `!=`, `>`, `<`, `>=`, `<=`), or falling inside/outside an interval (`Between` / `Not Between`). | `I: Values` (arr) `I: Compare` `I: Compare High` (between-family only) / `O: Count` (int) `O: Positions` (int arr) | "Positions" output: list-positions into the input array — NOT NeighborIndex coord-handles (see §7) |
| 45 | `groupStatement` | Group Assert | Assertion across array (all/none/any, greater/lesser). | `I: Values` (arr) `I: X` (opt) / `O: Result` (bool) `O: Positions` (int arr) | "Positions" output: same caveat as `groupCounting` |
| 46 | `groupOperator` | Group Reduce | `Sum Product Min Max Mean AND OR Median Random WeightedRandom` on an array. | `I: Values` (arr) / `O: Result` `O: Position` (int, for min/max/random/weightedRandom) | "Position" output: list-position into input array, NOT a NeighborIndex. `min` / `max` of an empty list → 0 at Position −1. `weightedRandom` treats the array as weights → `Result` = picked weight, `Position` = picked index (empty/zero-sum → index −1). Always advances the RNG. `random` runs on all three targets, cells and agents (WebGPU draws from its per-cell or per-agent stream, so it picks another index by design) |
| 47 | `aggregate` | Aggregate | Combine **multiple connections** into one value. | `I: Values` (arr, multi-connect) / `O: Result` | Unlike `groupOperator` which takes an array, this takes N scalar edges; a list among them gives all its elements. Min / max of nothing is ±infinity (WebGPU: ±3.4e38). Same ops incl. `Median` — now runs on all three GRID targets (WebGPU grid uses a per-thread WGSL insertion-sort) |
| 48 | `filterNeighbors` | Filter Neighbors | Keep NeighborIndex entries where the attribute passes a comparison. | `I: INDEXES` (NI arr) `I: Compare` / `O: Result` (NI arr) `O: Count` (int) | Configurable neighborhood + attribute + op |
| 48a | `filterNeighbors` (implicit-all) | — | When the `Indexes` input is unconnected, filterNeighbors iterates every slot of the configured neighborhood instead of an empty input. Saves the `getAllNeighborIndexes` bootstrap node in the common case. | (no port-shape change) | Wave A.5 enhancement |
| 49 | `joinNeighbors` | Join Neighbors | `Intersection (AND) / Union (OR)` of two NeighborIndex arrays. | `I: A` `I: B` (NI arr) / `O: Result` (NI arr) `O: Count` (int) | `Count` mirrors `filterNeighbors` so downstream nodes don't need a separate `arrayLength`; both ops use the multi-output `_v<id>_result`/`_v<id>_count` convention |
| 50 | `pickRandomNeighbor` | Pick Random Neighbor | Pick one element at random from a NeighborIndex array. Returns -1 on empty input. | `I: Indexes` (NI arr) / `O: Value` (NI) | Replaces the broken `groupOperator(random)` pattern; uses the same xorshift32 stream as `getRandom` |
| 51 | `pickNRandomNeighbors` | Pick N Random Neighbors | Pick `N` distinct elements at random from a NeighborIndex array (without replacement, partial Fisher-Yates). | `I: Indexes` (NI arr) `I: N` (int) / `O: Picked` (NI arr) | Returns at most `min(N, input.length)` entries |

### 3.6 Output (writers) — `output`

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 52 | `setVariable` | Set Variable | Assign a value to a scalar Local Variable. | `I: DO` (flow) `I: Value` (any / **vector**) / — | Requires `variableId`; rejects array variables (use Set Array Element). A **vector**-typed scalar variable retypes `Value` to a composite `vector` port (the inline number widget drops) and lowers to a Break Vector + one component write per axis |
| 53 | `setArrayElement` | Set Array Element | Write `variable[index] = value` into an array Local Variable. | `I: DO` (flow) `I: Index` (int) `I: Value` / — | Requires `variableId`; out-of-range writes silently skip (bounds-checked on all 3 targets) |
| 54 | `setAttribute` | Set Attribute | Write a value to an attribute of the current CELL — or, on the AGENTS graph, of an agent. Under a Grid or Population Periodic Event, and in the diagram of a Model Attribute, it can set a MODEL attribute (not a colour or a table); anywhere else that is refused, since every cell would write the one value. A value outside the attribute's bounds is cut off to them. The optional `Agent` input is the standard targeting convention, widened to SCALAR-OR-ARRAY: **empty = the current agent**, a scalar id = that agent (signalling a neighbour, or configuring a Create Agent handle), an id **ARRAY** (Get Nearby / Bonded / Filter Agents…) = EVERY agent in it. Extra attribute slots write several attributes in slot order, each with its own `value_N` input + type-adaptive inline widget; a wired `Agent` FANS OUT to every slot, so one node can set N attributes on a whole group. | `I: DO` (flow) `I: Agent` (int, **arrayCapable**, Agents graph only) `I: Value` + `I: value_N` per extra slot / `O: NEXT` (flow) | Multi-slot expands to a linear single-set flow splice pre-compile. The `Agent` port is hidden on the Cells graph (`hiddenPorts`, graph-aware); its scalar-vs-array shape is a COMPILE-time decision (the shared `isAgentIdArraySource`), never a runtime test. **A WIRED id is a cross-agent OVERWRITE**: rejected in SYNCHRONOUS agent mode and by the WebGPU agent gate unless it comes from a Create Agent handle — such a model runs on JS/WASM. A scalar id takes the relaxed range-only guard (it may be a staged spawn handle); each id of an ARRAY keeps the strict live-agent guard. Absorbed the retired `setAgentAttribute` ("Set Attribute (by ID)") and `setAgentsAttribute` ("Set Agents Attribute"); legacy files are migrated on load |
| 55 | `updateAttribute` | Update Attribute | In-place modify current cell's attribute. | `I: DO` (flow) `I: Value` (hidden on unary ops) / — | Ops: `+` `-` `max` `min` `toggle` `or` `and` `next` `previous` |
| 56 | `setNeighborhoodAttribute` | Set Neighborhood Attribute | Write to **every** neighbor's attribute. | `I: DO` `I: Value` / — | **Async-only**; sync would be corrupted by copy pass |
| 57 | `setNeighborAttributeByIndex` | Set Neighbor Attr By Index | Write to one neighbor by index. Array index input loops and writes to every listed neighbor. | `I: DO` `I: INDEX` `I: Value` / — | **Async-only** |
| 58 | `markCellUpdated` | Mark Cell Updated | Mark a neighbor cell as already-updated for the rest of this generation, so the async scheduler skips it on subsequent visits. Array index input marks each listed neighbor. | `I: DO` `I: INDEX` (NI scalar or NI[]) / — | **Async-only**. Enables single-step movement guarantees (gas particles, chemistry CA): a cell that moves state into a neighbor marks the recipient so it doesn't take a turn the same step. Flag is per-step transient (cleared at top of each step). |
| 59 | `setOrientation` | Set Orientation | Write the current cell's orientation (0–3). | `I: DO` (flow) `I: Value` (int) / — | **Variegated Cells only**; works in sync + async |
| 60 | `setFacingOrientation` | Set Facing Orientation | Write the orientation of the neighbour touching this cell in a fixed direction. | `I: DO` (flow) `I: Value` (int) / — | **Async-only + Variegated Cells**; `directionTag` config |
| 61 | `setNeighborOrientationByIndex` | Set Neighbor Orientation By Index | Write the orientation of one neighbour by NeighborIndex. | `I: DO` (flow) `I: INDEX` (NI) `I: Value` (int) / — | **Async-only + Variegated Cells** |
| 62 | `moveSelfToNeighbor` | Transfer Cell Attributes to Neighbor | Copy/move/swap the current values of chosen cell attributes (and optionally orientation) between this cell and a target neighbour. Operation: Copy&nbsp;To / Copy&nbsp;From / Swap; for the copy operations the source cell is left untouched or reset to defaults. | `I: DO` (flow) `I: Target NI` (NI) / — | **Async-only** (chemistry move-into-empty idiom = Copy To + Defaults); `variegated` required only when `includeOrientation`. Values are read from the write buffer at the node's flow position, so they reflect this step's earlier writes (post-update) |
| 63 | `setIndicator` | Set Indicator | Assign value to an indicator. | `I: DO` `I: Value` / — | An integer or tag indicator cuts a decimal (2.7 → 2); Binary is Yes when not 0 |
| 64 | `updateIndicator` | Update Indicator | In-place modify an indicator. | `I: DO` `I: Value` (hidden on unary ops) / — | Ops same as `updateAttribute`; an integer indicator cuts EACH added number, not the sum; `toggle`/`next`/`previous` rejected on WebGPU (order-dependent) |

### 3.7 Colour — `color`

| # | Type | Label | Description | Ports | Notes |
|---|---|---|---|---|---|
| 65 | `setCellLooks` | Set Cell Looks | Sets a cell's appearance for the named output mapping: a flat color (plain mode), or — with **Use glyph** — an overlaid Unicode glyph + glyph color, plus an optional cell **background** color and an optional **glyph color when zoomed out** fallback. Merges the former Set Color Viewer + Set Cell Glyph. | `I: DO` (flow) `I: R` `I: G` `I: B` `I: A` (cell color + alpha) `I: Glyph` (codepoint, inline picker) `I: Glyph R` `I: Glyph G` `I: Glyph B` / — | Used in `outputMapping`/Step chains. Target a mapping, or **Current Simulator Selected** (`mappingId = '__current__'`) to write whichever viewer is active (no `activeViewer` guard, all three targets). `hiddenPorts` hides the glyph ports in plain mode and the cell-color ports (incl. `A`) when glyph mode has no background. `A` (alpha) defaults to 255 (opaque, byte-identical) — author sub-255 for translucency / 3D voxel culling. Glyph drawn above ~6 px/cell |
| 66 | `getColorConstant` | Color Constant | Emit a fixed RGB(A) colour. | `O: R` `O: G` `O: B` `O: A` (int) | The `A` output appears only once a non-opaque alpha is set (absent alpha = opaque = the pre-alpha 3-port shape) |
| 67 | `colorScale` | Color Scale | Map `T` to an RGB(A) color via N colour stops with a selectable curve (linear / smoothstep / easeInQuad / easeOutQuad / exponential / logarithmic). One-click palette presets (Viridis, Magma, Plasma, Inferno, Rainbow, Heat, Cool→Warm, Cividis, Grayscale) load a full stop set. Replaces the legacy `colorInterpolation` node. | `I: T` (float) / `O: R` `O: G` `O: B` `O: A` (int) | Min 2 stops; `t` outside the stop range clamps to nearest endpoint. Alpha interpolates on the SAME curve as R/G/B; the `A` output appears only once a stop declares a non-opaque alpha |
| 68 | `categoricalColor` | Categorical Color | Map an integer `Index` to a flat RGB(A) color from an N-entry palette (no blending). Index `i` selects entry `i`; out-of-range indices use the default color. | `I: Index` (int) / `O: R` `O: G` `O: B` `O: A` (int) | Discrete lookup (cf. `colorScale` which interpolates). Used by Linked Output Mappings for tag attributes. The `A` output appears once any entry (or the out-of-range default) declares a non-opaque alpha |
| 111 | `makeColor` | Make Color | Bundle R / G / B / A channels into a single `color` value (the Unreal Make Color / Blender Combine Color). | `I: R` `I: G` `I: B` `I: A` (float, inline; A defaults 255) / `O: Color` (color) | Lowered to scalars by `expandComposites` → runs on all 3 targets |
| 112 | `breakColor` | Break Color | Split a `color` back into its R / G / B / A channels (Unreal Break Color / Blender Separate Color). | `I: Color` (color) / `O: R` `O: G` `O: B` `O: A` (float) | Multi-output. Lowered to scalars (all targets) |

### 3.8 Bond-Graph Agents — `agent` family

> **Bond-Graph Agents note:** these 53 nodes form a second, off-lattice rule world.
> They carry `requirements: { bondGraph: true }`, so they appear in the editor **only** in
> a model with the **Bond-Graph Agents** topology enabled, and **only on its Agents
> sub-tab** (`isNodeAvailable` keys on the active graph kind). Conversely the lattice-bound
> nodes — the cell event roots, the whole `neighborIndex` family, the neighbourhood writers,
> `getCellPosition`, `moveSelfToNeighbor`, and the variegated orientation/facing nodes — are
> in `LATTICE_ONLY_TYPES` and hidden on the Agents tab.
> Universal nodes (arithmetic, conditionals, `getCellAttribute`/`setAttribute` over the
> shared attributes — displayed as **Get/Set/Update Self Attribute** on the Agents tab —
> `getRandom`, `setCellLooks`, `getGridDimensions` — displayed as **Get World Dimensions**
> there, since the agent world IS the cell grid — …) appear in **both** graphs. The agent behaviour loop has its
> own **Compile Target radio (JS / WebAssembly / WebGPU)**, independent of the grid's: the
> **WASM** agent target covers the FULL agent catalogue with JS bit-parity (the only clamp is
> a getNearbyAgents scratch-slot budget); the **WebGPU** agent target covers the full catalogue
> minus the genuine fundamentals (`updateIndicator` toggle/next/previous,
> a write into another agent, and an array-producer slot budget). **3D agents
> simulate on all three targets** (the `Z` ports appear in a 3D model); 3D agent RENDERING is
> instanced spheres + bond tubes in the WebGL viewport.
> The agent loop variable is `idx` (Decision D-IDX), so attribute reads/writes land
> on the agent Structure-of-Arrays with no node change. The category column below is the
> node's real `category` (so it colour-codes like its lattice siblings).

| # | Type | Label | Category | Description | Ports | Notes |
|---|---|---|---|---|---|---|
| 69 | `behaviourStep` | Behavior Step | `event` | The per-agent update entry point — the agent analogue of `step`. The compiler loops `idx < highWater` over the agent SoA (skipping dead slots) and runs the DO flow once per live agent each generation. | `O: DO` (flow), `O: X` `O: Y` (float), `O: Radius` `O: Area` (float), `O: Bond Degree` `O: Age` (int); 3D exposes `O: Z` and `O: Volume` (float) | Singleton (one per Agents graph). Value-outs resolve via the `_v<id>_<port>` convention. The `Type` output was removed — agents have no built-in type. `Z` + `Volume` hidden in 2D. **`Area` is the agent's extent in the model's own dimension** — the disc area πr² in 2D, the sphere's SURFACE area 4πr² in 3D; `Volume` is the enclosed (4/3)πr³. The 2D expression is unchanged, so every 2D model's emit is byte-identical; the JS and WASM emitters mirror each other's operand ORDER (f64 multiplication is not associative). `Volume` is the one value-out that is USAGE-GATED on JS (emitted only when wired), so an unwired port cannot move a byte of any existing model's emitted code; WASM/WGSL are per-port emitters and gated by construction |
| 69b | `periodicStep` | Agent Periodic Step | `event` | A **PER-AGENT** entry point — its DO chain runs FOR EVERY LIVE AGENT, but only on generations where `generation % Period === Phase`. (The GLOBAL once-per-firing counterpart is **Population Periodic Event**; the type id is unchanged, only the label — the old unqualified "Periodic Step" read as global.) **Several are allowed per graph** — that is the point: two at Period 2, phases 0 and 1, alternate state updates and rewrites (gating the state update and the rewrite on the SAME tick is what makes a periodic automaton faithful); three at 1 / 5 / 50 give a fast, a medium and a slow clock in one model. Coexists with a plain Behavior Step, whose chain keeps running every generation. | `O: DO` (flow), `O: Step Index` (int = ⌊generation / Period⌋) | **NOT a singleton.** Lowered before compile (`periodicExpand.ts`) into `Get Generation → Math(%) → Compare(==) → If/Then` hung off ONE synthesized-or-reused `behaviourStep`, sequenced so the unconditional chain runs first — so all three targets work by construction with zero per-target emit. `Period` clamps to ≥ 1, `Phase` folds into [0, Period). `Step Index` is synthesized only when consumed |
| 70 | `divisionEvent` | Division Event | `event` | Runs once per daughter right after a division, so daughters can be given different attribute values (asymmetric inheritance). Both daughters start with the mother's attributes; `Set Attribute` here overwrites them. **It runs AFTER the split has committed** — both daughters exist, both are alive, both ids are known — which is why it is also where a daughter's BONDS are authored (D4). | `O: DO` (flow), `O: Daughter #` (int), `O: Sibling` (int), `O: Axis X` `O: Axis Y` (float), `O: Area` (float); 3D exposes `O: Axis Z` and `O: Volume` (float) | Singleton. `Daughter #` 0 = reused mother slot, 1 = new slot; `Axis X/Y` = the engine's chosen division axis. **`Sibling` (D3)** = the OTHER daughter's agent id, so ONE invocation can configure BOTH daughters by id (their strict alive guard is satisfied here) or bond them together; **usage-gated** — the trailing ABI scalar and its alias are emitted only when the port is wired, so a model that ignores it is byte-identical. `Area` is the dimension's own extent — πr² disc in 2D, 4πr² sphere surface in 3D (see Behavior Step); `Volume` = (4/3)πr³, 3D-only + usage-gated. The event CANNOT see the Behavior Step's Local Variables (per-step scratch, gone by the structural phase) — carry context in an AGENT ATTRIBUTE written just before Divide Agent; both daughters inherit it verbatim. Nearby agents can be asked for: both daughters are found. Forces, Divide, Create / Add To World and Kill do not work here, and the compiler says so |
| 71 | `getSelfPosition` | Get Self Position | `data` | The agent's own continuous position in the world frame — a controlled own-state read (the agent analogue of `getCellPosition`). | `O: X` `O: Y` (float); 3D adds `O: Z` | Multi-output; reads engine buffers `_agentX`/`_agentY` at `idx`. `Z` hidden in 2D |
| 72 | `getRadius` | Get Radius | `data` | The agent's current radius (engine-owned; grown via Set Target Radius). | `O: Radius` (float) | `getCellAttribute` cannot target it (engine buffer, the N4 guardrail) |
| 73 | `getBondDegree` | Get Bond Degree | `data` | The number of **live** bonds the agent currently has. First-class engine reduction — NOT an Average over the ragged bond list. | `O: Degree` (int) | Reads `_agentBondCount[idx]` |
| 74 | `neighbourDensity` | Neighbor Density | `data` | How many **other** agents are nearby (local crowding). First-class — distinct from bond degree (a free agent has density but no bonds). **Radius unwired / 0** = the engine's interaction cutoff `interactionRange × (r_i + r_j)` (relative, free, one generation stale); **Radius wired or > 0** = a fresh count at that absolute distance. | `I: Radius` (float, inline, 0 = engine range) · `O: Density` (int) | Unwired: reads `_agentDensity[idx]`. Active Radius: LOWERED before compile to `Get Nearby Agents(radius) → Array Length` (`densityExpand.ts`) — zero per-target emit; costs one agent-array-producer slot |
| 75 | `sampleField` | Sample Field | `data` | Bilinearly read a **cell attribute (the morphogen field)** at the agent's continuous position — cell-centered sampling. The closed-feedback gather. | `O: Value` (float) | Requires `attributeId`; reads the cell read buffer `_field_<attr>` after the cell step |
| 76 | `fieldGradient` | Field Gradient | `data` | The `(∂x, ∂y)` spatial gradient of a cell attribute at the agent's position (central differences of the bilinear field). For chemotaxis / gradient-aligned division. | `O: ∂x` `O: ∂y` (float) | Requires `attributeId`; multi-output. Wire into Divide Agent's axis to cleave up/down a gradient |
| 77 | `readCellsUnder` | Read Cells Under | `data` | Aggregate a cell attribute (mean / sum / max / min) over the cells within a radius under the agent — the disc sibling of Sample Field's point read. | `I: Radius` (float, inline) / `O: Value` (float) | Requires `attributeId` + `reduce` config |
| 78 | `setTargetRadius` | Set Target Radius | `output` | Set the radius an agent grows toward; the engine ramps the actual radius each step (at the model's growth rate). A grown agent is what divides. **Agent empty = self, else that agent by id** — Set Agent Radius sets the CURRENT radius, this sets the GROWTH TARGET. | `I: DO` `I: Agent` (integer, optional) `I: Target` (float, inline) / `O: NEXT` (flow) | Writes `_agentTargetRadius[id]`. A WIRED id is a cross-agent OVERWRITE ⇒ rejected in Synchronous agent mode + by the WebGPU agent gate (non-spawn) |
| 79 | `formBond` | Form Bond | `output` | Request a (symmetric) bond between **two agents** — applied in the post-step structural phase. No-op if already bonded, an endpoint is dead, or either list is full. | `I: DO` `I: Agent A (self)` (int, **optional** — unwired ⇒ THIS agent) `I: Target` (int) `I: Rest Length` `I: Stiffness` (float, inline) + **one input per BOND ATTRIBUTE** (labelled with its name, type-adaptive inline widget) / `O: NEXT` (flow) | NOT async-only. Rest Length 0 = contact distance; Stiffness 0 = the model's λ. Auto-bond forms bonds by distance with no node. The bond-attribute inputs seed the new bond's INITIAL values (both slots — I2); absent ⇒ each attribute's default, and a model with no bond attributes emits byte-identical code. **P4: requests are QUEUED** — an agent may form SEVERAL bonds in one step (depth in Properties → Bond-Graph Agents; ops past it are rejected whole with a notice). **Agent A defaults to self**: wiring it LOWERS the op to the *between* encoding (the negated break lane), so one node covers both "bond me to X" and "bond X to Y"; wiring Get Self Handle is indistinguishable from leaving it unwired, and an UNWIRED node emits the historical code byte-for-byte on all three agent targets. **ALL-OR-NOTHING** in the paired form (invariant I5): out of range / dead / `A === Target` / already bonded / **either** list full ⇒ nothing at all; rest length 0 ⇒ the NAMED pair's contact distance. A retired `formBondBetween` node migrates onto this one (`agentB` → `Target`) **D4 — valid in the DIVISION EVENT too**: a request queued there is applied by a SECOND `drainAgentBondRequests` pass run right after every division event, so a daughter can be bonded (or unbonded / rewired) IN THE GENERATION IT IS BORN. Safe because the drain zeroes each entry before decoding it, so the second pass re-applies nothing, and both daughters' queues are provably empty when their event runs. The `division` ABI's queue block is usage-gated on that subtree, so a model that does not use one is byte-identical. |
| 80 | `breakBond` | Break Bond | `output` | Request that the bond between two agents be removed (symmetric) — applied post-step. | `I: DO` `I: Agent A (self)` (int, OPTIONAL) `I: Target` (int) / `O: NEXT` (flow) | Typically fed by `forEachBond`'s `Partner` (e.g. break over-strained bonds). **`Agent A` unwired = THIS agent**; wired it cuts the bond between two OTHER agents (the third-party cut — lowers to the both-lanes-negative queue encoding, all 3 agent targets). A cut that would break nothing touches nothing (I5). **P4: requests are QUEUED** — an agent may break several bonds in one step **D4 — valid in the DIVISION EVENT too**: a request queued there is applied by a SECOND `drainAgentBondRequests` pass run right after every division event, so a daughter can be bonded (or unbonded / rewired) IN THE GENERATION IT IS BORN. Safe because the drain zeroes each entry before decoding it, so the second pass re-applies nothing, and both daughters' queues are provably empty when their event runs. The `division` ABI's queue block is usage-gated on that subtree, so a model that does not use one is byte-identical. |
| 81 | `forEachBond` | For Each Bond | `flow` | Iterate this agent's bonds, running BODY once per live bond — the agent analogue of For Each In Array over the ragged bond store (no array input). | `I: DO` (flow) / `O: DONE` `O: BODY` (flow), `O: Partner` (int), `O: Rest Length` `O: Current Length` (float), `O: Index` (int) | Multi-output; the compiler emits the bond loop in `compileFlowChain`. DONE is the first output |
| 82 | `divideAgent` | Divide Agent | `output` | Request the agent divide into two daughters along its **tension axis** (the net-stretch direction of its bonds — a closed-form 2×2 eigensolve). A **`partition`** config says which bonds each daughter inherits: `tension` (geometric, the DEFAULT and byte-identical to pre-P5), `alternate` (A, B, A, B… in slot order), or `byBondAttribute` (a named bond attribute picks the daughter — bool false→A/true→B, tag = a per-option A/B table, integer/decimal = a threshold). `daughterBond` (decision D4) is `auto` (only when the mother was bonded — the pre-P5 rule), `always` or `never`. A **`conserve`** config (3D only, the row is hidden in 2D) says what the daughter RADII preserve: `area` (the DEFAULT — `rA² + rB² = r²`, i.e. `r·√f`, the historical split in BOTH dimensions) or `volume` (`rA³ + rB³ = r³`, i.e. `r·∛f`). The area split is not volume-conserving in 3D — at a symmetric split ~29 % of the volume disappears. | `I: DO` `I: Axis X` `I: Axis Y` (float) `I: Asymmetry` (float, inline) / `O: NEXT` (flow) | Applied post-step. Overflow (maxAgents / maxBonds) rejects the **whole** division (never half-divided) — in EVERY partition mode. Wire Axis X/Y (Z in 3D) to override (e.g. up a gradient): one is enough, the others then count as 0; `axisSource` is "tension" (a sphere has no shape long-axis). Bond attributes travel WITH their bond through the partition (never re-initialised). An unresolvable partition attribute falls back to `tension` **and** raises a validation badge. **ALL THREE agent targets**: the partition is per-NODE but applied by the ENGINE, so the compiler collects one table entry per distinct spec and every target writes its 1-based code into the EXISTING `divideRequest` cell — no new store lane, no layout change ([dividePartition.ts](../src/modeler/vpl/compiler/dividePartition.ts)). `conserve` rides the SAME table (its key gains a `|volume` suffix ONLY for the non-default value, so every pre-existing key — and therefore every assigned code — is untouched), and both the spec resolver and the engine coerce `volume` → `area` in a 2D world |
| 83 | `killAgent` | Kill Agent | `output` | Request that an agent die — the slot is recycled, ALL its bonds (both directions) are broken, and its slot epoch is bumped (the dangling-bond ABI). **Agent empty = self, else that agent by id** (PREDATION — "consume" a neighbour). | `I: DO` `I: Agent` (integer, optional) / `O: NEXT` (flow) | Applied post-step. A wired kill is a flag set to the CONSTANT 1 — idempotent + order-independent, so it is NOT gated in Synchronous mode and NOT rejected by the WebGPU agent gate (unlike the by-id OVERWRITE setters) |
| 84 | `affectCellsUnder` | Affect Cells Under | `output` | Write a **cell attribute (the field)** over a radius of cells under the agent (set / add / subtract / max / min). The agent analogue of a brush stamp; the closed-feedback **deposit**. | `I: DO` `I: Value` (float, inline) `I: Radius` (float, inline) / `O: NEXT` (flow) | Requires `attributeId` + `op`. Writes the cell **read** buffer `_field_<attr>` BEFORE the cell step (so the grid rule incorporates it). Many agents → one cell resolved by the sequential agent loop applying each op in order |
| 85 | `secreteToField` | Secrete To Field | `output` | Deposit a `rate` into a cell attribute at the agent's continuous position via a bilinear 4-cell splat (negative rate = consume). The smooth sub-cell sibling of Affect Cells Under. | `I: DO` `I: Rate` (float, inline) / `O: NEXT` (flow) | Requires `attributeId`. Writes the cell read buffer in the deposit phase; the splat accumulates (many agents → one cell sums) |
| 86 | `getNearbyAgents` | Get Nearby Agents | `data` | The list of OTHER agents within a radius — the agent analogue of Get All Neighbor Indexes. Iterate with For Each In Array, then read/bond/steer. Queried against the per-step uniform spatial hash (O(N)). | `I: Radius` (float, inline) / `O: Agents` (int **array**) | Per-agent (never hoisted). Right for every radius, also one calculated per agent; the search follows from the radii in the rules (Properties → Agents, *Neighbor search*, only to read) |
| 86a | `getAgentsInView` | Get Agents In View | `data` | The DIRECTIONAL Get Nearby Agents — only the nearby agents inside a heading-relative vision CONE. The cone test rides the same hash gather (zero new SoA/ABI); `cosHalf` is a compile-time literal (JS↔WASM bit-parity); zero heading ⇒ omnidirectional. | `I: Radius` (float, inline), `Heading X/Y/Z` (float, inline — used by the **Wired** source AND the lowered target of the **Facing** source, Z in 3D) / `O: Agents` (int **array**) · config `Half-angle°` + `Heading` (**Velocity / Wired / Facing**; Facing adds a vector-agent-attribute picker — lowered via `lowerFacingSource`: Get Cell Attribute[vector facing attr] → Break Vector → Heading inputs) + `Cone color` (optional `visionColor` `#rrggbb` — DISPLAY-ONLY: tints this node's wedges in the simulator's Show-vision overlay; no compiler on any target reads it) | Per-agent (never hoisted). Behaviour-graph only (needs the spatial hash). 2D + 3D |
| 86b | `senseHemifield` | Sense Hemifield | `data` | The Braitenberg LEFT/RIGHT sensor — the SAME FOV-cone gather as Get Agents In View, but each in-view neighbour is SPLIT by the sign of the heading-relative cross product (2D `hx·dy−hy·dx`; 3D triple product with a +Z up-ref, swapped to +Y near-vertical). Steer by `Left − Right`, or ACT on a side through its two id ARRAYS. Multi-output value node + a CONDITIONAL array producer (an unwired array port emits nothing at all, on every target). | `I: Radius` (float, inline), `Heading X/Y/Z` (float, inline — used by **Wired** AND the lowered **Facing** source, Z in 3D) / `O: Left Count`, `Right Count` (int), `Left Agents`, `Right Agents` (int **array** — the same in-view set the counts count, partitioned, so `length === count`; feed For Each In Array / Get Agents Attribute / Filter Agents / Aggregate) · config `Half-angle°` (default 90 = a 180° front hemisphere) + `Heading` (**Velocity / Wired / Facing**; Facing = a stored vector agent-attribute) + `Cone color` (optional `visionColor` `#rrggbb` — DISPLAY-ONLY: tints this node's wedges in the simulator's Show-vision overlay; no compiler on any target reads it) | Per-agent (never hoisted). Behaviour-graph only. 2D + 3D |
| 87 | `getAgentPosition` | Get Agent Position | `data` | An agent's `(X, Y[, Z])`, with an **Absolute / Relative** `mode`. Absolute = the raw position — **Agent empty = self**, else that agent by id (field seeding). Relative = the **torus-shortest** vector `target − reference` (folded like the engine); the `Reference` input likewise defaults to **self** when unwired, or any agent when wired (offset between two agents). Wrap-correct alternative to Get Agent Offset (which keeps a Distance output). | `I: Agent` (int, optional); relative adds `I: Reference` (int) / `O: X` `O: Y` (float); 3D adds `O: Z` | Multi-output. `Reference` hidden in absolute mode, `Z` in 2D. All three targets (JS/WASM/WebGPU). Unwired ⇒ an unguarded `_agentX[idx]` self read; a WIRED id keeps the range guard byte-for-byte. In relative mode the sentinel is kept: with `Reference` already self, an unwired `Agent` is self−self = the same zero vector the failed guard gives |
| 94 | `getAgentOffset` | Get Agent Offset | `data` | The **torus-shortest** displacement `(dX, dY)` + `Distance` from THIS agent to a target by id. Use this (or Get Agent Position's relative mode) — NOT hand-subtracting two raw positions — for cohesion / separation / steer-toward-neighbour so it stays correct across a torus seam. `dX = target − self` (TOWARD target, matching the engine's `+k·dx` attractive sign). | `I: Agent` (int, **REQUIRED**) / `O: dX` `O: dY` `O: Distance` (float) | Multi-output; folds the delta to torus-shortest reading `_fieldW`/`_fieldH`/`_fieldBoundaryTorus`. CSE-eligible (positions read-only within a step). All three targets (JS/WASM/WebGPU). The `Agent` id is the one by-id READER still badged when unwired — an offset to yourself is identically zero, so there is no self meaning to default to |
| 88 | `getAgentAttribute` | Get Agent Attribute | `data` | Read an agent's attribute — **Agent empty = self**, else that agent by id (the agent analogue of Get Neighbor Attribute By Index) — differential adhesion, contact inhibition, signalling. Extra attribute slots read several of that agent's attributes through the ONE shared Agent input (fanned out at expansion). | `I: Agent` (int, optional) / `O: Value` (any) + `O: value_N` per extra slot | Requires `attributeId` (+ each slot's `attr_N`); the `Agent` id is OPTIONAL and NOT badged. Unwired ⇒ an unguarded `r_<attr>[idx]` self read (exactly what Get Self Attribute emits); a WIRED id keeps the `-1`-sentinel range guard byte-for-byte. **Get Self Attribute stays the preferred self reader** — it is CSE-eligible and loop-invariant-hoistable, while this node is impure (a neighbour write can mutate it) whichever way its id is wired |
| 89 | `getAgentRadius` | Get Agent Radius | `data` | An agent's radius — **Agent empty = self**, else that agent by id — for size-aware neighbour interactions. | `I: Agent` (int, optional) / `O: Radius` (float) | Unwired ⇒ an unguarded `_agentRadius[idx]` self read; a WIRED id keeps the range guard byte-for-byte. `Get Radius` remains the dedicated self reader |
| 90 | `getVelocity` | Get Velocity | `data` | An agent's velocity `(Vx, Vy)` — self if the Agent input is empty, else a neighbour's (average them for boids alignment). Meaningful when momentum > 0. | `I: Agent` (int, optional) / `O: Vx` `O: Vy` (float) | Multi-output |
| 91 | `getCurvature` | Get Curvature | `data` | Local membrane curvature of a bonded agent: the magnitude of the mean unit-vector to its bonded partners, in [0, 1] (~0 = flat/interior, →1 = convex edge/tip; 0 for < 2 bonds). | `O: Curvature` (float) | Drives curvature-dependent behaviour (edge cells differentiating differently, tip growth) |
| 92 | `applyForce` | Apply Force | `output` | Add a force vector to the agent this step — the GRAPH authors the physics. The engine integrates the sum of all Apply Force contributions plus the physics of the model (Collision, Attraction, Charge, Springs: Properties → Agents, *Physics you can add*). Build flocking, chemotaxis, propulsion. | `I: DO` `I: Force` (vector, in `vectorInput` mode) OR `I: Force X` `I: Force Y` (float, inline); 3D adds `I: Force Z` / `O: NEXT` (flow) | With momentum > 0 it changes velocity (inertia); with 0 it directly displaces (overdamped). NOT async-only. `Force Z` hidden in 2D. The optional **Vector input** mode takes a force vector straight from Vector Op (`expandComposites` lowers it to fx/fy/fz, so it runs on all agent targets). NB **accumulates** (`+=`) onto a per-step-zeroed buffer — a single call ≈ "set from 0", N calls sum |
| 117 | `applyForceToAgent` | Apply Force To Agent | `output` | Add a force vector to ANOTHER agent by id — the cross-agent counterpart to Apply Force (which adds to THIS agent). **Commutative** (`force[target] += f` onto the per-step-zeroed buffer consumed after the whole pass) → **race-free in BOTH sync and async** agent modes, unlike the by-id OVERWRITE writers. Newton's 3rd law, custom pairwise / Coulomb forces, action-at-a-distance. Feed a target id from Get Nearby Agents / For Each Bond / Get Self Handle / Pick Random Agent. | `I: DO` `I: Agent` (int, **REQUIRED**) `I: Force X` `I: Force Y` (float, inline); 3D adds `I: Force Z` / `O: NEXT` (flow) | Range + alive guarded. Agents then move by Force, unless Motion is set by hand. Runs on **all three targets** — JS/WASM a plain `+=` (sequential loop); WebGPU an f32 atomic-CAS scatter (parallel threads → the force pass folds it into each self-force seed). `Force Z` hidden in 2D. An unwired `Agent` adds nothing at all (the `-1` sentinel) — badged, since Apply Force is already the self verb |
| 118 | `applyForceToAgents` | Apply Force To Agents | `output` | Add the SAME force vector to EVERY agent in an id array — the broadcast sibling of Apply Force To Agent. Feed the `Agents` array from Get Nearby / Bonded / Filter Agents to push a whole sensed group at once. Also commutative → race-free in both update modes. | `I: DO` `I: Agents` (int **array**) `I: Force X` `I: Force Y` (float, inline); 3D adds `I: Force Z` / `O: NEXT` (flow) | **Pure editor sugar** — a shared pre-compile pass (`expandForceToAgents`) lowers it to `For Each In Array → Apply Force To Agent`, so it reuses the single node's emitters on all three targets (no new per-target code). Agents then move by Force, unless Motion is set by hand. `Force Z` hidden in 2D |
| 95 | `getBondedAgents` | Get Bonded Agents | `data` | This agent's bonded partners as an id array — the data sibling of For Each Bond. Filter / join / aggregate them exactly like Get Nearby Agents. | `O: Agents` (int **array**) | Per-agent (never hoisted). Reads the ragged bond store, keeping live partners only |
| 119 | `neighbourCensus` | Neighbor Census | `aggregation` | The **multiset of neighbour states** — one labelled INTEGER output per state value of a tag/bool AGENT attribute, plus `Total`. The only legal input to a homogeneous GRAPH rule (a node cannot name its neighbours, so it may read only an order-independent, degree-tolerant aggregate). Replaces `Get Bonded Agents → Get Agents Attribute → Count Matching` wired once per state value. | `I: Radius` (float, inline — `nearby` source only) / `O: <option name>` (int) **per state value**, `O: Total` (int) | **Pure editor sugar** — a shared pre-compile pass (`expandNeighbourCensus`) lowers it to the gather + one Count Matching per **consumed** state port (+ Array Length for `Total`), so it reuses those emitters on all three targets (no new per-target code) and needs no supported-types entry. `source` = `bonded` (the 1-ring, default) or `nearby` (a radius). Requires a tag/bool agent attribute; the count ports are DYNAMIC (rebuilt from its options) |
| 120 | `getBondAttribute` | Get Bond Attribute | `data` | Read a BOND's user attribute by PARTNER ID — per-EDGE state (the value belongs to the edge, not to either endpoint). Feed `Partner` from For Each Bond / Get Bonded Agents. Bonds are symmetric, so either endpoint reads the same value. | `I: Partner` (int) / `O: Value` (any) | Requires `attributeId`. No bond with that partner ⇒ the attribute's **default** (never NaN). Per-agent (never hoisted) + impure (a bond attribute is mutable mid-step, and compaction moves slots). **ALL THREE agent targets** (JS + WASM bit-parity; WebGPU reads its slot word out of the stride-widened bond store) |
| 121 | `setBondAttribute` | Set Bond Attribute | `output` | Write a BOND's user attribute by partner id. **Writes BOTH endpoints' slots** — a bond is one object stored twice, and invariant I2 requires them to agree, so there is no "my side". A directed quantity is expressed by STORING an owner/direction value (e.g. an `ownerId` bond attribute compared against Get Self Handle), never by writing the two sides differently. | `I: DO` `I: Partner` (int) `I: Value` (float, inline) / `O: NEXT` (flow) | Requires `attributeId`. No such bond ⇒ no-op; the partner side is range + alive guarded. A bond formed THIS step doesn't exist yet (Form Bond applies in the structural phase) — seed a new bond's values on Form Bond itself. **ALL THREE agent targets**; on WebGPU, when BOTH endpoints write the same bond in ONE step the winner is **order-undefined** (write from one side, or keep the rule symmetric — measured exact for both of those, P3) |
| 122 | `rewireBond` | Rewire Bond | `output` | **Atomically MOVE one of this agent's bonds**: break the bond to `From` and form one to `To` as ONE operation. The verb graph-rewriting automata actually name — the intermediate half-rewired state never exists, so a degree-preserving rule (triangle split, edge swap, pair annihilation) holds its invariant at EVERY generation, not merely between them. | `I: DO` `I: From` (int) `I: To` (int) `I: Rest Length` (float, inline) `I: Stiffness` (float, inline) + one initial-value port per bond attribute / `O: NEXT` (flow) | Applied in the post-step structural phase, via the per-agent request QUEUE (so an agent can issue several ops per step — depth in Properties → Bond-Graph Agents). **ALL-OR-NOTHING** (invariant I5): if there is no bond to `From`, or `To` is dead / out of range / this agent, or `To`'s list is full, **nothing** is applied — never a bare break. `To === From` re-forms the same edge with the new parameters. **ALL THREE agent targets** (JS↔WASM bit-parity; on WebGPU each thread appends only to its OWN queue rows, so no atomics are involved) **D4 — valid in the DIVISION EVENT too**: a request queued there is applied by a SECOND `drainAgentBondRequests` pass run right after every division event, so a daughter can be bonded (or unbonded / rewired) IN THE GENERATION IT IS BORN. Safe because the drain zeroes each entry before decoding it, so the second pass re-applies nothing, and both daughters' queues are provably empty when their event runs. The `division` ABI's queue block is usage-gated on that subtree, so a model that does not use one is byte-identical. |
| 124 | `transferBond` | Transfer Bond | `output` | **Hand this agent's bond with `Partner` over to `New Partner`, rewriting Partner's slot IN PLACE.** The order-preserving sibling of Rewire Bond, which is break+form at the REQUESTER and therefore compacts (scrambles) the third party's list. Slot order decides which neighbour each daughter of a split inherits, so it propagates into the structure — and the embedding — forever. The bond KEEPS its rest length, stiffness and every bond attribute: it is the SAME edge re-pointed, not a fresh one, which is also what makes I2 hold by construction (the mirror slot appended at the new partner is stamped with those same values). | `I: DO` `I: Partner` (int) `I: New Partner` (int) / `O: NEXT` (flow) | Applied in the post-step structural phase via the REQUESTING agent's own request QUEUE (the two ids are PAYLOAD, not addresses — **WebGPU still needs no atomics**). **ALL-OR-NOTHING** (invariant I5): no-op unless this agent is actually bonded to Partner, New Partner is live / in range / distinct from both, Partner is NOT already bonded to New Partner (that would be a double edge), and New Partner has a free slot. Degrees after: Partner unchanged, this agent −1, New Partner +1. **ALL THREE agent targets** (JS↔WASM bit-parity) **D4 — valid in the DIVISION EVENT too**: a request queued there is applied by a SECOND `drainAgentBondRequests` pass run right after every division event, so a daughter can be bonded (or unbonded / rewired) IN THE GENERATION IT IS BORN. Safe because the drain zeroes each entry before decoding it, so the second pass re-applies nothing, and both daughters' queues are provably empty when their event runs. The `division` ABI's queue block is usage-gated on that subtree, so a model that does not use one is byte-identical. |
| 96 | `filterAgents` | Filter Agents | `aggregation` | Keep the agents in an id array whose AGENT attribute passes a comparison — the agent analogue of Filter Neighbors over plain ids (no NeighborIndex codec). | `I: Agents` (int **array**) `I: Compare` (any, inline) / `O: Filtered` (int **array**), `O: Count` (int) | Multi-output. Requires `attributeId` + `operation` (==, !=, >, <, >=, <=); reads the agent SoA at `r_<attr>[id]` |
| 97 | `joinAgents` | Join Agents | `aggregation` | Combine two agent id arrays by union (all unique) or intersection (in both) — e.g. nearby ∪ bonded, or nearby ∩ of-my-type. | `I: A` (int **array**) `I: B` (int **array**) / `O: Result` (int **array**), `O: Count` (int) | Multi-output. Requires `operation` (union / intersection); the empty sentinel is `-1` |
| 98 | `pickRandomAgent` | Pick Random Agent | `aggregation` | Pick one id at random from an agent id array (e.g. Get Nearby / Filter Agents). The agent analogue of Pick Random Neighbor. | `I: Agents` (int **array**) / `O: Agent` (int) | Returns `-1` when empty. Shares the same `_rs` xorshift32 stream as Get Random (reproducible). Per-agent, impure |
| 99 | `pickNRandomAgents` | Pick N Random Agents | `aggregation` | Pick up to N distinct ids at random from an agent id array (without replacement) — partial Fisher-Yates. | `I: Agents` (int **array**) `I: N` (int, inline) / `O: Picked` (int **array**) | Returns at most `min(N, input.length)` ids. Shares the `_rs` stream. Per-agent, impure |
| 100 | `getAgentsAttribute` | Get Agents Attribute | `data` | The keystone gather: read one AGENT attribute over a whole id array → a values array (the agent analogue of Get Neighbors Attr By Indexes). Pipe into Aggregate / Group Counting. | `I: Agents` (int **array**) / `O: Values` (any **array**) | Requires `attributeId`; reads `r_<attr>[id]` per id. Makes a totalistic CA over a grid of agents composable. Per-agent, impure |
| 101 | `setVelocity` | Set Velocity | `output` | Set an agent's velocity directly — the momentum companion to Apply Force (seeds the integration velocity rather than accumulating a force). **Agent empty = self, else that agent by id** (mirrors Get Velocity) — e.g. a knock-back. | `I: DO` `I: Agent` (integer, optional) `I: Vx` `I: Vy` (float, inline); 3D adds `I: Vz` / `O: NEXT` (flow) | Only meaningful when the model's Momentum > 0 (overdamped mode recomputes velocity from the force each step — use Apply Force there). Writes `_agentVX/VY[id]`. A WIRED id is a cross-agent OVERWRITE ⇒ rejected in Synchronous agent mode + by the WebGPU agent gate (non-spawn); use Apply Force To Agent for an order-independent alternative. `Vz` hidden in 2D (and dropped in the Init Event — no `_agentVZ` param there) |
| 102 | `agentInit` | Agent Init Event | `event` | A once-per-Reset setup root for the Agents graph (the agent analogue of the cell Init Event). Wire a Loop inside DO and spawn the initial population with Create Agent → set-by-handle → Add Agent To World. | `O: DO` (flow), `O: World Width` `O: World Height` (float); 3D adds `O: World Depth`; `O: Seed Index Base` (int) | Singleton. Runs exactly once (NOT per-agent, no `idx`); composes additively with the config `seedCount`. Multi-output. `World Depth` hidden in 2D |
| 102b | `agentPeriodic` | Population Periodic Event | `event` | Runs **ONCE GLOBALLY** (not per agent, **no `self`**) on generations where `generation % Period === Phase` — the periodic counterpart to the Agent Init Event, and the GLOBAL sibling of the per-agent **Agent Periodic Step**. Spawn a wave with **Create Agent → set-by-handle → Add Agent To World**, retire agents by id, sweep an attribute, or read an indicator and fire a **Stop Event**. Fires at the TOP of the generation, so a newborn is inside the agent loop's bound and behaves + integrates THAT generation (like an Agent-Init-Event agent, unlike a Behaviour-Step spawn). | `O: DO` (flow), `O: World Width` `O: World Height` (int), `O: World Depth` (int, 3D only), `O: Step Index` (int), `O: Seed Index Base` (int — `highWater` at the firing; a number to count from, not an id) | Compiles to ONE JS function the worker executes on EVERY compile target (JS / WASM / WebGPU) — the Grid Init Event architecture, so the WASM/WebGPU STEP compilers never see this root and there is no per-target emit, no supported-type set to widen and no gate to change. **NOT a singleton** (several cadences per graph). `Period` clamps to ≥ 1 and `Phase` folds into [0, Period) through the SAME shared `periodicParams` the Agent Periodic Step uses. Compiled against the **Agent Init Event's own ABI kind** (`buildAgentInitParams`) and called through the SAME `buildAgentInitArgs` with the SAME spawn closures, so it adds no ABI kind, no arg builder and no descriptor arm. It **BLOCKS the GPU-resident batch** (a resident batch encodes N generations into one submit with no CPU touch point — exactly what a per-generation event needs): a class-F cost, never an error. Agents-graph only |
| 103 | `createAgent` | Create Agent | `output` | Phase 1 of the two-phase spawn — allocate a STAGED agent (`alive=0`) at a position and return its `Handle` (the new id, or `-1` on overflow) so you can set its attributes before committing. | `I: DO` `I: X` `I: Y` (float, inline) `I: Radius` (float, inline); 3D adds `I: Z` / `O: NEXT` (flow), `O: Handle` (int) | In the Agent Init Event, the Behavior Step, a periodic event and an agent brush. When every place was used, it takes those of agents that are gone, so `Max agents` is how many can live at the same time. Multi-output. A handle never Added is swept back to the free-list. (The `Type` input was removed — agents have no built-in type; set agent attributes instead.) `Z` hidden in 2D |
| 104 | `addAgentToWorld` | Add Agent To World | `output` | Phase 2 of the two-phase spawn — commit a staged agent (from Create Agent's handle), marking it live (`alive=1`, liveCount++) so the simulation processes it. | `I: DO` `I: Handle` (int) / `O: NEXT` (flow) | Only meaningful inside the Agent Init Event. Calls the `_agentAddToWorld` host closure |
| 105 | `setAgentPosition` | Set Agent Position | `output` | Set an agent's position by id — a spawn helper for a staged Create Agent handle (also works on a live agent). | `I: DO` `I: Agent` (int, **REQUIRED**) `I: X` `I: Y` (float, inline); 3D adds `I: Z` / `O: NEXT` (flow) | In the Init Event the guard is range-only (a staged agent is `alive=0`); elsewhere it requires a live agent. `Z` hidden in 2D. An unwired `Agent` writes NOTHING — badged, and deliberately NOT defaulted to self: the node exists to configure a Create Agent handle, so a self default would silently retarget an existing rule |
| 106 | `setAgentRadius` | Set Agent Radius | `output` | Set an agent's radius (and growth target) by id — a spawn helper for a staged Create Agent handle (also works on a live agent). | `I: DO` `I: Agent` (int, **REQUIRED**) `I: Radius` (float, inline) / `O: NEXT` (flow) | Writes both `_agentRadius` and `_agentTargetRadius` so the growth ramp doesn't drag it away. Unwired ⇒ a silent no-op ⇒ badged (same reasoning as Set Agent Position; use Set Target Radius for this agent) |
| 107 | `getSelfHandle` | Get Self Handle | `data` | The CURRENT agent's own handle (its id = the loop `idx`) — pass it to the by-id nodes (Get Agent Attribute, a wired Set Attribute, Get Agent Position/Offset/Radius, Form/Break Bond) so a neighbour can reference back to me, or to compare a Get Nearby Agents id against self. | `O: Handle` (int) | Emits `idx`. Runs on all three agent targets (JS / WASM / WebGPU) |
| 113 | `agentInputMapping` | Agent Input Mapping (C→A) | `event` | The agent analogue of `inputColor`, over an `isAttributeToColor === false` entry in `model.agentMappings`. Its mapping's **brush KIND** decides the shape: **Editor** (the default) roots a SINGLE-agent graph run once per PAINTED agent — the DO chain writes that agent's state (Set Attribute, Set Agent Radius, Set Velocity, …) and may spawn agents around it or remove it; **Spawner** roots a once-per-BRUSH-APPLICATION graph with NO `self`, which receives the brush geometry and CREATES agents (Create Agent → set-by-handle → Add Agent To World). The brush hands both the mapping's declared PARAMETERS (or, when it declares none, the legacy `R`/`G`/`B` colour). | `O: DO` (flow) + **DYNAMIC** value outputs, one per declared parameter (`color` → three); legacy ⇒ `O: R/G/B` (integer). **Spawner kind PREPENDS** `O: Brush X`, `Brush Y`, `Brush Radius` (+ `Brush Z` in 3D) | Requires a C→A agent `mappingId` (the picker + the badge both direction-filter). NOT a singleton — one per mapping. Compiled to a JS fn run on the CPU on EVERY agent target (event tempo, the agent colour-pass / Division Event posture). A SPAWNER graph has no `self`, so a per-agent reader in its cone is badged (the Agent-Init-Event footgun class). An Editor graph can ask for nearby agents; forces, Divide Agent and the bond verbs do not work there, and the compiler says so |
| 114 | `agentOutputMapping` | Agent Output Mapping (A→C) | `event` | The agent analogue of `outputMapping` — roots a per-agent colour / exhibition pass over an entry in `model.agentMappings` (Standalone graph). Runs after behaviour/division for the active agent viewer; ends in Set Cell Looks (colour) and/or Set Agent Sprite. | `O: DO` (flow) | Requires an agent `mappingId`. A Linked agent mapping synthesizes one automatically; a user root for a Linked id runs after the auto background (override-after-background). The colour pass is JS on every agent target |
| 115 | `setAgentSprite` | Set Agent Sprite | `color` | Control the agent's sprite exhibition: independently-tickable facets — **Change sprite** (`spriteId`), **Set frame** (the `Frame` input — jump/reset), **Set speed** (the `Speed` input — frames per step, **negative = reverse**, 0 = hold), **Set rotation** (an angle in compass degrees OR a Dir X/Y vector the art aligns to), **Set scale** (the per-agent SIZE, read through the sprite asset's own `sizeMode` — a multiplier of the agent diameter by default, or a WORLD-UNIT size under `absolute`, where the agent radius does not enter at all; 0 = use the asset's own size), **Set alpha** (the agent colour's alpha byte 0–255 — the sprite blit multiplies by it; a later colour pass overrides it). Tick only what you want to change. The per-agent state is persistent; the engine advances `frame += speed` each step; the render floors + wraps (loop) / clamps (once). | `I: DO` `I: Agent` (optional target id) `I: Frame` (int) `I: Speed` (float) `I: Rotation°`/`I: Dir X`/`I: Dir Y` `I: Scale` `I: Alpha` (each shown when its facet is ticked) / `O: NEXT` (flow) | Writes the per-agent display buffers `spriteIds`/`spriteFrames`/`spriteSpeeds`/`spriteRotations`/`spriteScales` (+ the agent colour's A byte). Those live in the SHARED agent memory on the CPU engines (the sprite block in `computeAgentMemoryLayout`) and in their own `agentF32` runs on the GPU (`AGENT_GPU_SPRITE_FIELDS`), so this node **emits on all three agent targets** and never clamps a model to a slower engine. It does forfeit **GPU residency** (the engine ticks `frame += speed` on the CPU once per generation); an Agent **Output Mapping** graph avoids even that, since OM passes are CPU-side on every target. Manage sprites in the Mappings panel → Sprites |
| 116 | `gridInit` | Grid Init Event | `event` | Runs ONCE GLOBALLY on Reset (+ first load) — the free-form counterpart to the per-cell Init Event, mirroring the Agent Init Event. Wire a Loop inside DO and write arbitrary cells with Set Cell (at Position) to seed the grid procedurally (a middle box, N random seeds, drawn shapes). | `O: DO` (flow), `O: width` `O: height` (int); 3D adds `O: depth` | Singleton. NO current cell — per-cell reads (Get Cell Attribute / Position) don't apply. Runs as a JS function in the worker on EVERY compile target (JS/WASM/WebGPU) after the per-cell Init Event. `depth` hidden in 2D. Lattice-only (hidden on the Agents graph) |
| 116b | `gridPeriodic` | Grid Periodic Event | `event` | Runs **ONCE GLOBALLY** (not per cell) on generations where `generation % Period === Phase` — the periodic counterpart to the Grid Init Event. Loop here + **Set Cell (at Position)** to add substrate / seed a wave / redraw a region, or read an indicator and fire a **Stop Event**. It can also set MODEL attributes and run the diagram of one (Run State Machine). Fires at the TOP of the generation, BEFORE the agent step and BEFORE the cell step, so what it writes is visible to that same generation's rule. | `O: DO` (flow), `O: Width` `O: Height` (int), `O: Depth` (int, 3D only), `O: Step Index` (int = ⌊generation / Period⌋) | Compiles to ONE JS function the worker executes on EVERY compile target (JS / WASM / WebGPU) — the Grid Init Event architecture, so the WASM/WebGPU STEP compilers never see this root and there is no per-target emit, no supported-type set to widen and no gate to change. **NOT a singleton** (several cadences per graph). `Period` clamps to ≥ 1 and `Phase` folds into [0, Period) through the SAME shared `periodicParams` the Agent Periodic Step uses. On the **WebGPU grid** target the worker reads the GPU attrs back BEFORE a firing and uploads after, so an evolved board is never clobbered by a stale CPU mirror — a cost paid ONLY on firing generations. Under "Skip Isolated Empty Cells" a firing rebuilds the active set (it may write any cell). Cells-graph only |
| 117 | `setCellAtPosition` | Set Cell (at Position) | `output` | Write a value to a cell attribute at an ABSOLUTE grid position (bounds-checked; out-of-range skipped; coordinates truncate to int). The seeding primitive of the Grid Init Event; type-adaptive value widget like Set Attribute. | `I: DO` `I: X` `I: Y` (int, inline) `I: Value` (type-adaptive inline) `I: Z` (int, inline, 3D) / `O: NEXT` (flow) | For the Grid Init Event — breaks CA locality (writes an arbitrary cell), so NOT for the per-cell Step; use Set Attribute there. JS-only emit (the Grid Init runs in JS on every target). `Z` hidden in 2D. Lattice-only |

### Hidden / auto-generated

| Type | Label | Purpose |
|---|---|---|
| `macroInput` | Macro Input | Boundary node — outputs the macro's exposed inputs. Created automatically when a macro is made. Ports are dynamic. |
| `macroOutput` | Macro Output | Boundary node — inputs the macro's exposed outputs. Created automatically when a macro is made. Ports are dynamic. |
| `runStateMachine` | Run State Machine | Advances the state diagram of a tag attribute by one step for the current cell or agent: tests the arrows, then runs either "while here" or leave / action / enter. `I: DO` (flow) / `O: DONE` (flow) `O: Just Changed` (bool). Under Generation Step, Behavior Step or Agent Periodic Step; the diagram of a MODEL attribute, one state for the whole model, under a Grid or Population Periodic Event. Under the Division Event it runs the "when divided" actions of the daughter's state and the groups around it instead, outermost first: no arrow is tested. Rewritten into ordinary nodes before any engine compiles it. |
| `isInState` | Is In State | Whether the entity, or the model, is in one state, or in any state of a group, of a diagram. `O: Result` (bool). |

---

## 4. Redundancy Analysis

### 4.1 Attribute access cluster (6 readers, 4 writers)

```mermaid
graph LR
  classDef scope fill:#1b3a5a,stroke:#4cc9f0,color:#e0e0e0
  classDef selector fill:#2d4059,stroke:#8ba5c0,color:#e0e0e0
  classDef node fill:#b71c1c,stroke:#b71c1c,color:#fff
  classDef writer fill:#2e7d32,stroke:#2e7d32,color:#fff

  Cell[Cell scope]:::scope
  Model[Model scope]:::scope
  Neighbors[Neighbors scope]:::scope

  SelAll[all]:::selector
  SelIdx[by index]:::selector
  SelTag[by tag]:::selector
  SelIdxArr[by index array]:::selector
  SelCond[by condition]:::selector

  Cell --- getCellAttribute:::node
  Model --- getModelAttribute:::node
  Neighbors --- SelAll --- getNeighborsAttribute:::node
  Neighbors --- SelIdx --- getNeighborAttributeByIndex:::node
  Neighbors --- SelTag --- getNeighborAttributeByTag:::node
  Neighbors --- SelIdxArr --- getNeighborsAttrByIndexes:::node
  Neighbors --- SelCond --- filterNeighbors:::node
  Neighbors --- SelTag --- getNeighborIndexesByTags:::node

  Cell -.write.-> setAttribute:::writer
  Cell -.write.-> updateAttribute:::writer
  Neighbors -.write async.-> setNeighborhoodAttribute:::writer
  Neighbors -.write async.-> setNeighborAttributeByIndex:::writer
```

**Observations**

- **Six ways to read** an attribute depending on scope × selector. Naming is inconsistent:
  `getNeighborsAttribute` returns an array, `getNeighborAttributeByIndex` returns a scalar,
  `getNeighborsAttrByIndexes` returns an array again but with "Attr" (not "Attribute")
  and an arbitrary "s" pluralisation on both "Neighbors" and "Indexes". The distinction
  is real (scope vs selector cardinality) but not obvious from names alone.
- `getNeighborAttributeByTag` does single-neighbor tag lookup; `getNeighborIndexesByTags`
  does multi-neighbor tag lookup — but returns only indices, not values. There is no
  single node "read values from all neighbors matching these tags" — users must chain
  `getNeighborIndexesByTags` → `getNeighborsAttrByIndexes`.
- **Two writers** for current cell (`setAttribute`, `updateAttribute`) differ by whether
  the operation is "assign" vs "in-place modify". The modify ops have unary variants
  (`toggle`, `next`, `previous`) whose `Value` input port is hidden — a reasonable
  solution but requires users to know which op is unary.
- **Neighbor writers are async-only** and have no inline widget (unlike `setAttribute`),
  so setting a neighbor to a literal value requires adding an explicit `getConstant`.
- **`setNeighborAttributeByIndex` accepts an array index input** (e.g. wired from
  `getNeighborIndexesByTags` or `filterNeighbors`) and loops, writing to every listed
  neighbor. This means there is no separate "Set Neighbors By Indexes" node — the same
  node handles both single-neighbor and multi-neighbor writes. `getNeighborAttributeByIndex`
  also accepts an array index but, since its output is scalar, falls back to element 0.

### 4.2 Aggregation cluster

```mermaid
graph TD
  classDef takesArray fill:#e65100,stroke:#e65100,color:#fff
  classDef takesMulti fill:#bf360c,stroke:#bf360c,color:#fff
  classDef returnsArray fill:#1b5e20,stroke:#1b5e20,color:#fff

  arr[array value port]:::takesArray
  multi[N scalar connections]:::takesMulti

  arr --> groupCounting:::takesArray
  arr --> groupStatement:::takesArray
  arr --> groupOperator:::takesArray
  multi --> aggregate:::takesMulti

  arr --> filterNeighbors:::takesArray
  arr --> joinNeighbors:::takesArray
  filterNeighbors --> returnsArray:::returnsArray
  joinNeighbors --> returnsArray:::returnsArray
```

**Observations**

- `aggregate` vs `groupOperator` — both reduce to one scalar, both have similar
  operations (Sum / Product / Max / Min / Mean / AND / OR / Median). `groupOperator` adds
  array-only sampling ops `Random` (uniform) and `WeightedRandom` (cumulative-sum weighted
  pick). The structural difference is that `aggregate` accepts multiple *scalar* edges on
  one port (auto-assembled into an array at compile time) while `groupOperator` takes a
  pre-assembled array input. No indication in either UI of when to prefer which.
- `groupCounting`, `groupStatement` both take an array + a scalar "compare" value, but
  one returns a count (and optional matching indices) while the other returns a binary result
  (and optional indices). Both overlap with `filterNeighbors` for the common case
  "how many neighbors have attribute > X" which requires either:
  (a) `getNeighborsAttribute` → `groupCounting(greater, X)` → `.count`, or
  (b) `getNeighborsAttribute` → `filterNeighbors(greater)` against a constant → array-
      length (which is not directly exposed — would need `groupCounting(equals)` with
      trivial comparison).
- `joinNeighbors` operates only on index arrays (AND/OR of integer sets). Non-symmetric
  with `filterNeighbors` which takes index array + comparison.

### 4.3 Color cluster

```mermaid
graph LR
  classDef prod fill:#5e35b1,stroke:#5e35b1,color:#fff
  classDef cons fill:#3949ab,stroke:#3949ab,color:#fff

  A[getColorConstant<br/>picker]:::prod -- R,G,B --> C
  B[getModelAttribute<br/>color-typed]:::prod -- R,G,B --> C
  D[colorScale<br/>N stops + T]:::prod -- R,G,B --> C
  E["inputColor event<br/>(legacy colour mapping)"]:::prod -- R,G,B --> C

  C[setCellLooks<br/>cell color + opt. glyph]:::cons
  A -- Glyph R,G,B --> C
  D -- Glyph R,G,B --> C
```

**Observations**

- Per-channel color transit (three edges or three inline widget values) is still the
  norm for the color-consuming nodes, though the composite `color` port type
  (Make/Break Color — editor sugar lowered to scalars) now bundles R/G/B/A onto one
  wire where wired through.
- Color pickers are re-implemented in four nodes: `getColorConstant`, `colorScale`,
  `categoricalColor`, and `setCellLooks` (on its R/G/B inline widgets).
- `getModelAttribute` becomes 3-port when the attribute is color-typed — a type-aware
  port set. No other node has this behaviour.

---

## 5. Data Flow Patterns

GenesisCA models fall into three broad "realms" depending on where the cell writes to:

```mermaid
flowchart LR
  classDef realm fill:#1b3a5a,stroke:#4cc9f0,color:#e0e0e0

  subgraph R1 [Cell→Cell — sync-safe]
    direction LR
    r1a[getCellAttribute] --> r1b[Math / Logic] --> r1c[setAttribute / updateAttribute]
  end

  subgraph R2 [Cell→Neighbor — async-only]
    direction LR
    r2a[getConstant / cell attr] --> r2b[Flow control] --> r2c[setNeighborhoodAttribute<br/>setNeighborAttributeByIndex]
    r2d[getNeighborIndexesByTags<br/>filterNeighbors] --> r2c
  end

  subgraph R3 [Aggregate→Cell — sync-safe]
    direction LR
    r3a[getNeighborsAttribute<br/>getNeighborsAttrByIndexes] --> r3b[groupCounting /<br/>groupOperator / groupStatement] --> r3c[conditional /<br/>setAttribute]
  end

  class R1,R2,R3 realm
```

**Rules of thumb**

- **Game of Life-style** rules are Realm 1 + Realm 3: read neighbors, count matches,
  branch on count, write own attribute. No `setNeighborhoodAttribute`.
- **Particle / mass-conserving** rules need Realm 2: move values between cells. Requires
  `updateMode: 'asynchronous'` in model properties.
- **Color-only mappings** (Attribute→Color) live in Realm 1 via the `outputMapping` event
  entry point, ending in `setCellLooks`.

---

## 6. Gaps and Recommendations

These are **ideas**, not committed work. They inform future passes on the node system.

### 6.1 Missing utility nodes

- **Clamp** — `clamp(x, min, max)`. Now expressible in one `expression` node as
  `min(max(x, lo), hi)`; a dedicated node would still be more discoverable.
- **Integer cast** / **Decimal cast** — no explicit conversion, but `expression` now exposes
  `floor` / `ceil` / `round` directly.
- ~~**Array length**~~ — *implemented* as the `arrayLength` node (#25).
- ~~**Array element**~~ — *implemented* as the `arrayElement` node (#24), bounds-checked.
- ~~**Conditional value** (not flow)~~ — *implemented* as the `valueSwitch` node (#42):
  `condition ? ifValue : elseValue` in the value plane, no flow fork. Doubles as a
  **conditional array selector** when both branches are array producers (e.g. pick a
  random neighbour from set A or set B).
- **Print / log** — no debug output node (Unreal's "Print String" equivalent).

### 6.2 Naming collisions & clarity

- `statement` (scalar compare returning a binary value) vs `groupStatement` (array assertion) vs
  `logicOperator` (binary combinator). Consider renaming `statement` → `compare` and
  `groupStatement` → `assertArray` or similar.
- `getNeighborsAttribute` (array) vs `getNeighborsAttrByIndexes` (array) vs
  `getNeighborAttributeByIndex` (scalar): plural "s" indicates array, but the
  singular "ByIndex" (not "ByIndexes") muddies the pattern.
- Colour-picker and color-channel nodes don't use a consistent vocabulary —
  `getColorConstant` vs `setCellLooks` vs `colorScale` all refer to colors
  but from different angles.

### 6.3 Consolidation proposals

These would reduce the palette's cognitive load:

- **Unified `getAttribute`** with three config dropdowns: `scope ∈ {cell, model, neighbor, neighbors}`,
  `selector ∈ {all, byIndex, byTag, byTagSet, byFilter}`, `attributeId`. Replaces nodes
  12-18 (7 nodes → 1). The output is array-typed when the selector is multi-result,
  scalar otherwise.
- **Unified `setAttribute`** with `scope ∈ {cell, neighbor, neighborhood}`,
  `operation ∈ {assign, +, -, max, min, toggle, next, prev}`. Replaces nodes 54-57
  (4 → 1). Async-only scopes would display a note in the node body when the model's
  `updateMode` is sync.
- **First-class `color` port type** — **DONE in composite-type form**: the `color`
  port type shipped as editor sugar (Make Color / Break Color bundle R/G/B/A onto one
  wire; `expandComposites` lowers it to scalars before any target compiles, so it runs
  on all three targets). Current R/G/B ports remain available for fine control.
- **Array namespace**: merge `groupCounting`, `groupStatement`, `groupOperator`,
  `aggregate`, `filterNeighbors`, `joinNeighbors` into a smaller `arrayReduce` +
  `arrayFilter` + `arraySetOp` trio. Each with an operation selector covering the
  current permutations.

### 6.4 Port-system improvements

- **Type-aware connection validation**: currently only the port *category* is checked
  (with the exception of NeighborIndex — see §7). Other type mismatches like bool ↔ int
  or int ↔ float remain unchecked for back-compat.
- **Inline widgets on more ports**: neighbor writers (`setNeighborhoodAttribute`,
  `setNeighborAttributeByIndex`) have no inline widget for `Value`, forcing an extra
  `getConstant` for trivial writes. Reuse the dynamic widget pattern from `setAttribute`.

---

## 7. NeighborIndex (Wave A → A.6)

**Background.** Before Wave A, every "integer" floating through a neighbor-aware port
could mean three different things at runtime:
- a **cell-idx** (0..total-1), i.e. a global address into the grid;
- a **coord-idx** (0..nbrSize-1), i.e. a slot inside a specific neighborhood;
- a **list-position** (0..arr.length-1), i.e. a position inside an array of values.

The port type system collapsed all three into `integer`, which meant chains like
`groupOperator(min/max)` → `setNeighborAttributeByIndex` looked correct in the editor
but performed wrong-cell lookups at runtime as soon as the input array had been
filtered or reordered (since the emitted `Index` output is a list-position, not a
coord-idx).

**The fix.** Wave A introduces `neighborIndex` as a distinct port type, and Wave A.6
makes it neighborhood-agnostic. The 2D runtime representation is **packed `(dr, dc)`
i32**: dr in the upper 16 bits (sign-extended), dc in the lower 16 bits. So
`pack(dr, dc) = ((dr & 0xFFFF) << 16) | (dc & 0xFFFF)`, and decode is
`dr = ni >> 16; dc = (ni << 16) >> 16`. The "no neighbor" sentinel is
`INVALID_NI = 0x80000000` (i32 min). In a **3D model** the codec instead packs three
sign-extended **10-bit** fields `(dr, dc, dl)` (±511 per axis) — see the 3D Grid CA
note at the top of §3.3.

This means an NI carries its own offset inline — there is no shared "which neighborhood
am I a slot of?" context to track. Wiring an NI from one source into a different
consumer Just Works: the consumer reads (dr, dc) and computes the cell at
`(row + dr, col + dc)` with the model's boundary treatment baked at compile time.

**What changed in the type system / port validation:**

- Every neighbor-touching port that previously took a coord-idx (`getNeighborAttributeByIndex.Index`,
  `setNeighborAttributeByIndex.Index`, `filterNeighbors.Indexes` / `.Filtered`,
  `getNeighborIndexesByTags.Indexes`, `joinNeighbors.A/B/Result`,
  `getNeighborsAttrByIndexes.Indexes`) is `neighborIndex`.
- Aggregation outputs that emit *list-positions* (`groupCounting.Positions`,
  `groupStatement.Positions`, `groupOperator.Position`) stay typed as plain `integer`
  — wiring one of them into a NeighborIndex port fires a warning badge on the target
  node.
- `isValidConnection` blocks NI ↔ non-NI/non-`any` wires at edit time.

**What changed in node configuration (Wave A.6):** the following nodes no longer
require a `neighborhoodId` config — they operate on the packed NI directly:

- `filterNeighbors` — only `attributeId` + comparison operator. `Indexes` input is
  required (the implicit-all default of Wave A.5 is gone — bootstrap with
  `getAllNeighborIndexes(N)` instead).
- `getNeighborAttributeByIndex` / `getNeighborsAttrByIndexes` — only `attributeId`.
- `setNeighborAttributeByIndex` — only `attributeId`. Async-only.
- `flipNeighborIndex` — only the mirror axis (horizontal / vertical / both). Pure
  bit math.
- `neighborIndexFromOffset` — `dr` and `dc` are now **input ports** with inline
  number widgets, so they can be either typed as constants or wired from any
  computation. No body widgets, no neighborhood needed.

**Nodes that still take a neighborhoodId** (because they enumerate or walk a specific
neighborhood's slots):

- `getAllNeighborIndexes(N) → NI[]` — emits packed NIs for every slot of N.
- `getNeighborIndexesByTags(N, [tags…]) → NI[]` — tag names are per-neighborhood.
- `neighborIndexFromTag(N, tagName) → NI` — same.
- `getNeighborsAttribute(N, attr) → values[]` — gathers all-neighbor values.
- `getNeighborAttributeByTag(N, attr, tagName) → value` — compile-time tag lookup.

**Include central cell.** A neighborhood carries an optional `includeCentralCell`
flag (toggled by clicking the centre cell in the Neighborhoods panel grid, default
off). When set, the central cell `[0,0]`
is appended as an extra slot at the **end** of the neighborhood's coordinate list —
so the slot-walking nodes above (`getNeighborsAttribute`, `getAllNeighborIndexes`,
`filterNeighbors` implicit-all, `setNeighborhoodAttribute`) and linked-frequency
indicators treat the cell itself as one of its own neighbors. Appending last keeps
every existing slot index and tag valid. The flag is expanded into `coords` at the
simulation boundary, so all three compile targets and the worker need no special
handling.

**Iteration.** `forEachInArray(arr) { body }` exposes the per-iteration element via an
`Element` value port. Both body **flow** nodes (consuming `Element` directly via
input ports) and body **value** nodes that depend on `Element` work — the per-
iteration value-emit scoping is implemented across all three compile targets via
forward BFS from `Element` through value consumers, with element-dependent
expressions emitted inside the loop block where the element variable is in scope.

**NeighborIndex as a stored attribute.** Cell and model attributes can be declared
with `type: 'neighborIndex'` (storage = `Int32Array`, one packed value per cell).
The attribute editor exposes a *hint neighborhood* dropdown plus a clickable cell
grid for picking the default value — the hint just controls which offsets are
highlighted as familiar; you can pick any offset. Without a hint, the editor falls
back to two number inputs (dr + dc). Stored values are neighborhood-agnostic and
can be reused across any neighborhood without ambiguity.

**Brush + visualization for NI cell attributes** are user-defined via the standard
mapping pipeline (Color → Attribute for the brush, Attribute → Color for the viewer):
the user wires `inputColor.R/G/B → ... → setAttribute(NI cell attr)` for the brush
direction and `getCellAttribute(NI) → ... → setCellLooks.R/G/B` for visualization.
No additional infrastructure is needed; NI cell attrs flow through the same
mapping graph as any other attribute kind.

---

## 7.1 Wave A.5 — Bootstrap, Array Access, and Pick-N

The original Wave A docs claimed a "canonical movement pattern" using
`getNeighborsAttribute → filterNeighbors → pickRandomNeighbor`. That chain is
typed-incorrect: `getNeighborsAttribute.Values` is a *values* array, not an
NI[]. The PR A.1 connection validator allows `any → NI` for back-compat, but
the runtime then mis-interprets the values as slot indexes. **Wave A.5 closes
this by adding a real bootstrap node and the array-access primitives needed
to compose NI[] pipelines correctly.**

### Bootstrap

`getAllNeighborIndexes(neighborhoodId) → NI[]` — emits `[0, 1, …, nbrSize-1]`
at compile time. Use it whenever you need "all neighbors of this neighborhood"
as a starting point for a filter / iterate / pick chain.

### Array access

- `arrayElement(arr, position) → element` — bounds-checked indexed access.
  Bridges `Position(s)` outputs of `groupCounting` / `groupStatement` /
  `groupOperator` back to NIs via a parallel array. Out-of-range yields a
  safe default (-1 for NI / integer, 0 for decimal, false for binary).
- `arrayLength(arr) → int` — generic size operator. Use it instead of the
  awkward `groupCounting(arr, !=, sentinel).Count` workaround.

### Pick-N

`pickNRandomNeighbors(NI[], n) → NI[]` — partial Fisher-Yates over a working
copy of the input, returning the first `min(n, len)` shuffled entries. Uses
the shared xorshift32 stream on JS / WASM and per-cell PCG on WebGPU
(matching `getRandom` / `pickRandomNeighbor`).

### Canonical movement pattern (Wave A.6)

```
allNIs   = getAllNeighborIndexes(Moore)
empties  = filterNeighbors(allNIs, alive, ==, 0)        // config: attr=alive (no neighborhood!)
chosen   = pickRandomNeighbor(empties)                  // returns INVALID_NI on empty
flow:
  conditional(chosen != INVALID_NI)
    setNeighborAttributeByIndex(alive, true, chosen)    // config: attr=alive (no neighborhood!)
    setAttribute(alive, false)
```

Three NI-pipeline nodes; none of them need a neighborhood configured beyond the
bootstrap. `filterNeighbors` requires the `Indexes` input now (the implicit-all
default of Wave A.5 was removed in A.6 — bootstrap with `getAllNeighborIndexes(N)`
is the one canonical entry point).

### "Neighbor with max attribute X" pattern

```
allNIs = getAllNeighborIndexes(N)
vals   = getNeighborsAttrByIndexes(allNIs, X)      // values[] aligned with allNIs
red    = groupOperator(vals, max)                   // .Result = max value, .Position = list-pos
maxNI  = arrayElement(allNIs, red.Position)         // resolves Position to the corresponding NI
```

This is where `Position(s)` outputs become useful: as parallel-array indexers
into an NI[]. Without `arrayElement`, they were inert.

**WebGPU compatibility.** All four NI value nodes have JS + WASM + WebGPU lockstep
emitters. The async-mode "move into a random empty neighbor" pattern still requires
`updateMode: 'asynchronous'` and `setNeighborAttributeByIndex` (both async-only),
which are rejected by WebGPU at compile time — the async movement-rule territory
remains JS / WASM only. Sync-mode probabilistic neighbor sampling
(`getAllNeighborIndexes → filterNeighbors → pickRandomNeighbor →
getNeighborAttributeByIndex`) compiles on WebGPU.

---

## Appendix A — Cross-Reference with `registry.ts`

The authoritative list is [`src/modeler/vpl/nodes/registry.ts`](../src/modeler/vpl/nodes/registry.ts).
Hidden-from-menu: `macro`, `macroInput`, `macroOutput`, and for now `runStateMachine`, `isInState`. Macro instances
**are** added to the graph, but via Palette / context actions — not via the Add-Node menu
(which would instantiate an empty MacroDef reference).

## Appendix B — Terms used

- **Scope** (of an attribute access): which cell(s) are being read/written — current
  cell, a specific neighbor, all neighbors, or the model-level attribute.
- **Selector**: how a neighbor set is narrowed — all, by-index, by-tag, by-tag-set,
  or by-predicate (`filterNeighbors`).
- **Realm** (of a graph flow): Cell→Cell (sync-safe), Cell→Neighbor (async-only),
  or Aggregate→Cell (sync-safe). See §5.
- **Hoisted value**: compile time — value-node outputs emitted as `const _v${nodeId}`
  before the flow chain, so they can be referenced multiple times without re-computation.

---

## Overseer nodes (experiment orchestration)

The **Overseer** milestone added a third graph — the experiment protocol AROUND the
simulation — with its own node family, gated by `requirements.overseer` (visible ONLY in a
model with the Overseer enabled, and only on its Overseer sub-tab). These nodes are kept in
their own table (numbered O1-O20) rather than renumbering the main catalogue. The Overseer
is NOT a compile target: the graph compiles to an async main-thread DRIVER
(`compiler/overseer/compile.ts`) that commands the sim worker through the existing message
protocol, so the CA keeps running on JS / WASM / WebGPU. Universal value/flow plumbing
(Loop, If, For Each, Switch, Sequence, Math, Math Expression, Compare, Logic, Logical Expression, Get Random,
Value Switch, Proportion Map, Interpolation, Get/Array Element/Length, Get Model
Attribute) is shared with the other graphs via the `OVERSEER_UNIVERSAL_TYPES` allowlist;
every per-cell / per-agent node is excluded.

| # | type | Label | What it does | Ports (beyond DO/NEXT) |
|---|------|-------|--------------|------------------------|
| O1 | `experiment` | Experiment | Entry point; runs on the Experiments panel''s Run Experiment. Singleton. | `O: DO` (flow) |
| O2 | `ovResetBoard` | Reset Board | Full Reset semantics (defaults + Init Events, gen -> 0, indicators re-init). The per-run seed policy applies here. | — |
| O3 | `ovRunGenerations` | Run Generations | Advance EXACTLY N generations (awaited, batch-bounded; a fixed-count run — a Stop Event does NOT cut it short, so every replicate reaches the same iteration, the fixed developmental time point an ensemble average needs). | `I: Count` (int, inline) |
| O4 | `ovRunUntilStop` | Run Until Stop | Run until a Stop Event / End Condition / the cap. | `I: Max Gens`; `O: At Generation`, `O: Stopped By` (0=cap, 1=stop event, 2=end condition) |
| O5 | `ovSetSeed` | Set Random Seed | Seed the simulation RNG (+ the experiment RNG) — reproducible runs. | `I: Seed` (int, inline) |
| O6 | `ovSetModelAttribute` | Set Model Attribute | Runtime-only model-attribute write (slider semantics; never edits the model). | `I: Value`; config `attributeId` |
| O20 | `ovRandomizeTable` | Randomize Table | Runtime-only re-roll of a Lookup Table's values from a seed at a chosen density (same deterministic fill as the editor's Randomize block; never edits the model). The rule-space-search primitive — the journal records each {seed, density}. | `I: Seed` (int, inline), `I: Density` (float, inline); config `tableId` |
| O7 | `ovLoadPreset` | Load Preset | Apply a model preset (live-apply only; a preset that would resize the grid is journal-logged + skipped). | config `presetId` |
| O8 | `ovReadIndicator` | Read Indicator | Latest indicator value (frequency indicators: pick the category). Spatial indicators excluded. | `O: Value`; config `indicatorId`, `category` |
| O9 | `ovGetGeneration` | Get Generation | The current generation. | `O: Generation` |
| O10 | `ovCollectSample` | Collect Sample | Append a value to a named sample series (scope: run / experiment). | `I: Value`; config `series`, `scope` |
| O19 | `ovCollectSpatial` | Collect Spatial Sample | Capture a SPATIAL indicator''s whole per-position curve (one category) as one replicate of a named spatial series — aggregated to a mean ± σ chart in the Experiments panel (e.g. the run-averaged chromatogram). Series sharing a Chart name overlay. | config `indicatorId`, `category`, `series`, `chart` |
| O11 | `ovClearSeries` | Clear Series | Empty a named series (e.g. between sweep groups). | config `series` |
| O12 | `ovSeriesStat` | Series Statistic | mean / std / min / max / median / sum / count / ci95 over a series. | `O: Result`; config `series`, `op` |
| O13 | `ovSweepValues` | Sweep Values | An array of parameter values (explicit list or linspace) — feed For Each In Array. | `O: Values` (float[]) |
| O14 | `ovLog` | Log Message | Journal line with `{value}` / `{gen}` placeholders. | `I: Value` (optional); config `text` |
| O15 | `ovStopExperiment` | Stop Experiment | End the experiment immediately (journal-logged). No NEXT. | config `message` |
| O16 | `ovScreenshot` | Take Screenshot | Capture the simulation view as PNG (the transport camera path). | config `label` |
| O17 | `ovStartRecording` | Start Recording | Start the transport recorder (GIF/WebM). | — |
| O18 | `ovStopRecording` | Stop Recording | Stop + encode + download the recording. | — |
