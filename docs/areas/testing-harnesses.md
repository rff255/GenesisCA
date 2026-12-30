# Verification harnesses (`scripts/*.mjs`)

> Area doc for **GenesisCA**. The project's regression net: 97 Node harnesses that run the SHIPPED
> modules (esbuild-bundled where needed) rather than re-implementations. Generated from the script
> headers on 2026-09-06 — regenerate rather than hand-editing when scripts are added.
>
> **Also read** — a change here usually reaches [`compiler-core.md`](compiler-core.md) · [`agent-compilers.md`](agent-compilers.md) · [`agent-engine.md`](agent-engine.md) · [`rule-trace.md`](rule-trace.md).
> Keep following those onward until a pass turns up nothing new; the reading is not done at the first
> doc that answers your question. See *Read to CLOSURE, not to the first hit* in `../../CLAUDE.md`.
>
> **House style, and it is why these are trustworthy:** a harness asserts VALUES, not "it compiled";
> every claim is NEGATIVE-CONTROLLED (usually by a deliberate source mutation that must make it fail);
> and a fixture must DISCRIMINATE (two code paths that agree on it prove nothing). Follow that when adding one.

> **Paths here are repo-root-relative** (e.g. `src/model/types.ts`), exactly as they were in `CLAUDE.md`.
> Read them from the repository root; they will not resolve as links from this directory.

Run one with `node scripts/<name>.mjs`. Several take flags (`--wasm`, `--mutate`, `--self-test`, `--capture`/`--compare`, `--check`) — read the header.

## Choosing cases

Comprehensive does not mean many. A blind sample repeats what is common and can still miss what is rare.

- **A case is kept for what it ADDS**: a construct in the emitted code, a branch of the engine, a
  combination of features (cells / agents, sync / async, 2D / 3D, births, bonds) that no chosen case
  has. Random generation is a way to FIND such cases, not a reason to run all of them each time.
- **The proof that a smaller set lost nothing is the negative controls**: each must still fail its
  section. A fault found later becomes a hand-written case, with its control.
- **In the app and on a graphics card, run only what Node cannot show**: that the driver takes each
  construct, upload, readback, batches, what is on the screen. One model for each. The values
  themselves are compared in Node, where the shader runs translated (`wgsl-on-cpu.mjs`).
- **Run what the change can affect, and only that.** Work out first what it can reach, and code with care:
  more tests do not replace either. Everything together runs only after a major milestone (a whole feature,
  a redesign), never at the end of a fix or a small change.
- **Two heavy processes at a time**: more of them only slow each other down on a normal computer.

## Gates — run these before calling a change done

| script | what it holds |
|---|---|
| `check-agent-wasm-gate.mjs` | DEV check — for each agent sample model: gate (isAgentGraphWasmSupported) + |
| `check-compile-identity.mjs` | Cross-target compile BYTE-IDENTITY regression tool. |
| `check-claude-md-budget.mjs` | CLAUDE.md stays small: 600 lines / 60 KB, because every session loads it. |
| `check-help.mjs` | THE HELP SAYS WHAT THE APP SAYS (`npm run help:check`) — names, links, nodes, ports and pictures of the Help that are gone from the app; lists the pictures to take again. Run it after any change of the UI. See [`help.md`](help.md). |
| `check-no-unseeded-random.mjs` | C7 (P7) — DETERMINISM GATE. |

## Verifiers — structural / invariant harnesses

| script | what it holds |
|---|---|
| `verify-live-diagram.mjs` | LIVE AND STATE DIAGRAMS — the real worker in Node, JS and WASM: counts per state against a recount of the saved board (dead agents, owned tags, 2D, 3D); state breakpoints against the run without them; the agent brush writes only what an agent has; an empty graph beside a full one. 9 source-mutation controls. ~2 min |
| `verify-state-machines.mjs` | STATE MACHINES — the generated rule against an interpreter that shares no code with it: hand-written and random machines, cells and agents, JS and WASM, sync and async, 2D and 3D, the worker, what is refused, opened formulas, machines built with the editor's edits. Source-mutation controls always run; `--write <dir>` for `state-machine-gpu-page.mjs`. See [`state-machines.md`](state-machines.md). |
| `verify-generation-loop.mjs` | WHAT ONE GENERATION IS, in the real worker on every pair of engines (cells, agents), each fault as one small model against values worked out by hand: Get Generation outside the step, indicators that cells and agents share, sums and defaults per generation, Reset, a board that waits for its engine, editing an indicator during a run, indicators that count agents (also while the agents stay on the card), what is stored in a Binary or whole-number place. Source-mutation controls always run; `--case "<part of a name>"` for one. |
| `verify-diagram-edits.mjs` | STATE DIAGRAM EDITS — every edit through the real reducer and undo history, random edits undone and redone to equal models, undo of the settings of the agents, the deletion dialog against what is really deleted, the list of problems, the drawn arrows. Source-mutation controls always run. |
| `verify-machine-operations.mjs` | STATE MACHINES CARRIED ABOUT — hand-written and random machines saved and loaded, duplicated with the copy in the original's place, exported and imported into an empty model and onto reversed options: each must hold together and do what the interpreter says, JS and WASM. Layers and dimension switched, 1500 randomly damaged files. Source-mutation controls run unless `--write` or `--sections` is given; `--models=<dir>` takes the models of a `verify-state-machines.mjs --write` run instead of making them. |
| `verify-meeting-paths.mjs` | FLOW WIRES THAT MEET — every path reads what it stored itself: hand-written and random rules against an interpreter, under every root. Source-mutation controls always run; `--write <dir>` for `state-machine-gpu-page.mjs`. |
| `verify-app-simulator.mjs` | THE SIMULATOR IN THE REAL APP, in a browser without a window and without a graphics card (never uses the real one) — what a person sees where Node cannot look: the engine without WebGPU and the messages about it, a card that is lost, a grid too large for it, Live with half a formula, an inspected agent whose id another one got, leaving the Simulator with blobs on, the speed during an experiment, how fast a recording plays. By default it also runs the app with each fix taken out, and those checks must fail; `--run` leaves that out, `--only "<check>"` runs one check and its control. |
| `verify-app-card.mjs` | THE SAME WITH THE REAL CARD — one tab at a time; `--cpu` while the computer is needed for something else. The cells (2D, 3D) do on the card exactly what they do without it, from the same board; agents that are gone and newborns in their places, what a rule asks a newborn (`asksNewborn`, 2D and 3D), and births and deaths for 1,000 generations; the runs of an experiment with agents, started by its button, are different ones and all on the card; the agents move, and are on the screen before the first step also when the worker is slow to draw (on the card, over a field, and drawn only; with a control); a grid that does not fit and one that does; the card really stops during a run (`Browser.crashGpuProcess`, only of this browser). ⚠ While the card is starting a step does not count: ask `getDiagnostics` whether it is ready, the chip already names it before. |
| `verify-model-machines.mjs` | STATE MACHINES OF THE WHOLE MODEL — the real worker through random scripts (steps in batches, changes from outside, Reset) against an interpreter of its own: the order inside a generation, what rules read of an indicator, who may set a model attribute. `--write <dir>` for `model-machine-gpu-page.mjs`. Section D compiles every node under every event and finds by itself which ones the code would fail on; the list in `misplacedNodes.ts` must name exactly those. |
| `verify-kelp-war-machine.mjs` | THE TWO KELP WARS of the library, one as a graph and one as a state diagram, and a plain JS rule agree on every cell after every generation. On a real card: `kelp-war-gpu-page.mjs`. |
| `verify-agent-webgpu-step.mjs` | ONE WHOLE GENERATION OF THE AGENTS ON WEBGPU — upload, rules, forces, reading back, bonds and divisions, in the real worker on `gpu-on-cpu.mjs`, against JS, WebAssembly and an own calculation. |
| `verify-async-order.mjs` | THE ROW OF RANDOM NUMBERS IN THE WORKER — which cell comes when, and who draws which number, the same on every engine. |
| `verify-agent-seed.mjs` | THE SEED REACHES THE AGENTS ON WEBGPU — other seeds are other runs and the same seed the same run, also over the three runs of an experiment by the real Overseer, each on the card from its first generation; a plain Reset, and a seed that comes while the engine is built, while generations run, or while only the card has the agents. The card in memory is slowed down, as building an engine takes a while on a real one. `--part checks` or `controls`. |
| `verify-agent-limit.mjs` | A WORLD THAT IS FULL IS TOLD ONCE — every way to make agents, and bonds without room, in the real worker on JS, WASM and WebGPU: what is said in 100 generations, again after Reset, and nothing while there is room. And USED PLACES: the same world with just enough room and with much more has the same agents in every generation (births, deaths, bonds, division, a stop event, a field, 2D and 3D, sync and async, events, brushes), 1,000 generations of births and deaths, and what Rule Trace and the inspectors take for the same agent. And WHAT A RULE ASKS A NEWBORN: every kind of node that can take the `handle` of a Create Agent, under every root that can make agents, in used places and in new ones, and an id that nobody has, against values worked out by hand. And WHAT AN EVENT WRITES: Set Attribute under the Agent Init Event, a periodic event and a Spawner brush, on a newborn and on another agent, sync and async. `--part told`, `places`, `asks`, `writes` or `controls`. |
| `verify-nearby-in-events.mjs` | NEARBY AGENTS OUTSIDE THE AGENTS' STEP — in a Division Event and while painting, both daughters and agents that were moved are found where they are now. |
| `verify-neighbor-search.mjs` | AGENTS FIND EVERY NEIGHBOR, FOR EVERY RADIUS — Nearby, In View (also its list) and Hemifield (counts and lists), Census, Density, in the real worker on JS, WebAssembly and WebGPU, against a plain loop: a radius per agent, larger and smaller than the bins, negative, not a number, around and outside a torus, 2D and 3D; after a rule moved agents; newborns; colors; the Rule Trace; forces equal to all pairs, and action equal to reaction; the forces after a rule that moved or enlarged agents, against the same step added up by hand (bins, charge, density, hard collision, several rounds of forces and what is near in each, whole batches). Bins of another size give the same result, and a run takes a new size only when it starts (`sizes`). The controls take one thing out per engine. On a real card: `neighbor-search-gpu-page.mjs`. |
| `verify-search-radii.mjs` | HOW FAR A MODEL'S RULES LOOK FOR AGENTS, as `searchRadii.ts` knows it — where a radius can come from, every node that searches, each event, macros per use, formulas and graphs of a state diagram (also while it has an error), where each search is found; the mark in new files, old files as they were, the number for older apps. |
| `verify-agent-settings.mjs` | WHAT THE SETTINGS OF THE AGENTS FOLLOW FROM, as `agentSettings.ts` knows it — each kind of node that needs force, velocity, bonds, growth or age, and the physics that does; inside a state diagram, also with an error in it; by hand; saved and loaded (the same text the second time), old files with a whole profile, a part of one or none; the included models; what memory it takes; that which engines can run the rules is found out once per edit, for that model, also after an undo and a load; each kind of edit that needs the world started again, in words, and edits that do not (`rebuildCauses.ts`). Source-mutation controls. **Run after** changing agentSettings.ts, agentCapabilities.ts, ruleScan.ts, rebuildCauses.ts or the field gates. |
| `verify-agent-effects.mjs` | NO NUMBER THAT DOES NOTHING, AND NONE OUT OF REACH — each number of the agents is changed in models with every kind of physics, and what changes a run is compared with `numbersInUse`, which the panel shows; what a value by hand leaves idle; a step of the pipeline list that is on changes a run, an idle one does not; each number belongs to one step that reads it, and the panel shows it once. Source-mutation controls. **Run after** changing what the agent engine reads. |
| `verify-app-agent-settings.mjs` | THE AGENTS TAB AND WHAT FOLLOWS FROM AN EDIT, in the real app, in a browser without a window and without a graphics card — reasons and their links, values by hand, what a strength of 0 says, the question in Live with its causes, the notice in the background, undo and redo of rules and of settings, also in Live, a file, a preset, the saved board and an exported page when the room for bonds changed. Source-mutation controls. |
| `verify-app-new-model.mjs` | FILE › NEW in the real app, in a browser without a window and without a graphics card — the keys of the dialog, also in a narrow and a low window; each card is all on the screen, has no wire behind a node of another one, counts as unchanged after the Simulator and Live, and an undo finds nothing; Empty with cells, agents and both, what the simulator says of it, and agents painted there; the picture of a bird points where it flies; Flocking runs in an exported page (the template of the last build). Source-mutation controls; `--only="the keys"`, `--run` without the controls. |
| `verify-app-pipeline.mjs` | THE PIPELINE TAB in the real app, in a browser without a window and without a graphics card — no key and no drop reaches the graph or diagram below it, where every link goes, what comes back when it is closed, an edit is seen at once, the settings in the steps and in Properties are the same (each number in one step, two fields for one number, undo, the question in Live), and it fits a narrow page in both themes. Source-mutation controls; `--only="the ways"` runs one check. **Run after** changing `modeler/pipeline/`, the rows of the agents' settings, the tabs or keys of the editor, or the links of Properties. |
| `verify-app-export.mjs` | SAVE SVG AND EXPORT MESH in the real app — pressed in their menus while the simulation runs; the file has exactly the cells and agents that the worker holds, on JavaScript and WebAssembly, with `--card` on WebGPU (`--card --old` is the control and must fail). `--small`: what is said about files that are large or too large. Under a minute each. |
| `verify-app-number-drag.mjs` | DRAGGING NUMBER FIELDS in the real app, in a browser without a window and without a graphics card — the arithmetic, a click still opens the field, a model attribute while the simulation has it, Escape, one change per drag (recompile in Live, undo), and that a node, the canvas and a selection stay where they are, also with Shift. About a minute with its controls; `--run` leaves them out. |
| `verify-app-search-row.mjs` | THE ROW *NEIGHBOR SEARCH* IN THE REAL APP, in a browser without a window and without a graphics card — what it says for each kind of model, the warning, and that its link opens the right place and selects the node or arrow, in Live too. `--pictures <folder>` takes a picture of each. |
| `verify-app-unfinished-rule.mjs` | AN ERROR IN THE RULES DOES NOT COST THE RUN, in the real app, in a browser without a window and without a graphics card — an empty arrow or half a formula, in Live and in the background; nothing reaches the worker meanwhile, whatever else is edited; Reset; one layer with an error; the repair is one step; a table changed in the simulator; a file that comes with an error; Show Code and the Overseer. |
| `verify-full-lists.mjs` | A LIST OF AGENTS THAT IS FULL ON THE CARD — the worker goes on in JavaScript with the numbers of a run that was there from the start: each node that makes a list, exactly 2,048 and one more, in the first generation, inside and later in a batch, 2D and 3D, the picture and who makes its colors; bonds, events, indicators, stop events and cells beside it; pause, Reset, brush and slider in the middle; the card again after Reset, a loaded state, an edit and in an experiment. Sections run alone (`--section`). |
| `verify-3d-depth-precision.mjs` | 3D depth-precision harness — the bond-vs-agent occlusion contract. |
| `verify-agent-render.mjs` | Agent RENDER-LAYER regression harness. |
| `verify-graph-rewrite.mjs` | GRAPH-REWRITING AUTOMATA — the invariant + oracle harness. |
| `verify-auto-layout.mjs` | AUTO-LAYOUT ("Organize") harness — the pure module behind the graph-canvas context-menu entry. **Section A** the invariants A1-A17 on 15 synthetic fixtures x 3 styles (no two boxes overlap · flow points right · value producer left of consumer · handle-row straightness · 100-shuffle determinism · idempotence incl. the group/comment RECTS · anchor · grid · cycle safety · component stacking · the 300/1000-node budget · Tidy column membership · **A14 groups: `pre ⊆ post` and no outsider captured** · **A15 comments** · reroute placement · the `nodeSize` fallbacks); **section B** the port-geometry mirror (`nodeGeometry.ts` ⇄ CaNode ⇄ `portYOffsets` on a real Switch / formula / collapsed fan / macro branches) **and the containment mirror** (`rectContainsCentre` is what `onNodeDragStart` imports); **section C** the 31-model library sweep over every scope. `--controls` = **9** source-mutation negative controls. Node POSITIONS are not compiled, so `check-compile-identity` proves nothing here — this harness is the whole net. |
| `verify-handle-remeasure.mjs` | HANDLE-REMEASURE invariant harness (VPL editor layer). |
| `verify-canvas-perf.mjs` | CANVAS PERF harness — the two editor-layer disciplines that keep a large graph responsive. **Section A** reads the `<ReactFlow>` tag off `GraphEditor.tsx` and requires every prop to be a one-line identifier (no inline object/array literal, no inline arrow — React Flow copies `defaultEdgeOptions` / `snapGrid` / `onMove` into its store by IDENTITY and every `EdgeWrapper` subscribes to the first, so one inline literal re-rendered every wire on every drag tick), pins the five `RF_*` module constants + the four `useCallback`s the tag is bound to, and pins that React Flow still tracks those three fields (read from the installed `reactFlowFieldsToTrack`). **Section B** bundles `graphState.ts` and asserts `setConnectedHandlesFromEdges` notifies ONLY when some node's set changed and keeps the previous Set identity for unchanged nodes (what lets every CaNode's `useSyncExternalStore` skip), plus the same contract on `setConnectionHazards`. `--controls` = **4** source-mutation negative controls (an inline literal back on the tag · an inline arrow back on the tag · an unconditional notify · dropping the Set-identity reuse), EOL-tolerant, restoring both files BYTE-exactly (GraphEditor.tsx carries NUL bytes). Nothing here is compiled, so `check-compile-identity` proves nothing about it. |
| `verify-hover-highlight.mjs` | HOVER HIGHLIGHT harness — the pure module behind the graph-canvas hover gesture. **Section A** H1-H9/H11 on synthetic fixtures (the three zones · a reroute CHAIN and a FAN-OUT · hovering a dot · a CYCLIC hand-made dot pair that must not hang · **H7 a hovered WIRE lights its whole chain both ways, both real ends as peers, no `self`, and a fan-out SIBLING branch stays dark** · **H8 one PORT narrows to that handle's wires — subset of its third, the union over a side's handles IS that third, an unwired or unparseable handle lights the node only, a handle on a DOT is the dot** · the hysteresis ladder · the pinned colour-lift outputs). **Section B** the source mirrors: `toRFEdges`' own wire literals, `handleId()`'s `<kind>_<category>_<portId>` encoding the port walk's prefix test depends on, the CSS block declared AFTER the trace block (that ordering IS the hover-over-trace precedence), attribute-not-class + the two custom properties, **every `<Handle>` publishing on the `hoveredPort` channel with CaNode never subscribing**, the composed edge seams and the link-splice pointerdown stand-down. **Section C** sweeps 31 models x every scope x every node x zone **plus every wired handle and every wire** against two INDEPENDENT edge-scan oracles (a node-frontier walk and a wire-seeded one). `--controls` = **11** source-mutation negative controls (EOL-tolerant anchors). Nothing about a hover is compiled, so `check-compile-identity` proves nothing here — this harness is the whole net. |
| `verify-render-uniform-layouts.mjs` | GPU uniform-layout regression harness — WGSL struct  ⇄  TypedArray writer. |
| `verify-sparse-stepping.mjs` | Correctness proof for "Skip Isolated Empty Cells" (docs/PLAN_LARGE_GRID_PERF.md). |
| `verify-webgpu-attr-write.mjs` | Guards the "drop the CPU sync attribute WRITE buffer on the WebGPU grid target" |
| `verify-webgpu-nbr-table.mjs` | Guards the "drop the dead CPU neighbour table on the WebGPU grid target" |
| `verify-wgsl-float-literals.mjs` | WGSL FLOAT-LITERAL RANGE GUARD. |

## Parity — cross-target bit-identity

| script | what it holds |
|---|---|
| `parity-agent-force.mjs` | Force-pass PARITY harness — JS force loop vs the WASM `forcePass`, for the |
| `parity-agent-wasm.mjs` | JS↔WASM BIT-PARITY harness for the FULL-COVERAGE WASM agent BEHAVIOUR module. |

## Audits — layout & ABI mirror-site drift guards

| script | what it holds |
|---|---|
| `audit-agent-layout.mjs` | STEP 0 — 4-site agent-ABI FIELD-ORDER AUDIT. The three CPU-side ABI mirrors |
| `audit-modelattr-layout.mjs` | MODEL-ATTRIBUTE SLOT LAYOUT AUDIT — the mirror-site drift guard. |

## Feature tests — value-level, one per feature

| script | what it holds |
|---|---|
| `test-agent-abi.mjs` | STEP 0 verification for the shared agent-ABI descriptor: prove that |
| `test-agent-capabilities.mjs` | What each agent node needs, a stored profile that is made to fit, and the bytes per agent. |
| `test-agent-sprite-webgpu.mjs` | Set Agent Sprite on the WebGPU agent target — verification. |
| `test-archetypes.mjs` | THE CARDS OF File › New: each is a sound model (no badge, nothing by hand or without effect, no idle step in the Pipeline tab, the same after saving and loading), and its rule does what the card says on JS, WASM and WebGPU; Life, the crystal and the snowflake cell by cell against a calculation of its own. Name parts to run them alone (`ca2d,gra`). |
| `test-asc-import.mjs` | Esri ASCII grid (.asc) import / export verification. |
| `test-assert-viewer.mjs` | Assert Active Output Mapping — functional verification on ALL THREE cell |
| `test-bonds-allocation.mjs` | STEP 3 verification: the Bonds capability gates the ragged bond store. A |
| `test-by-id-self-default.mjs` | BY-ID AGENT READERS — an UNWIRED `Agent` id means SELF (the current agent). |
| `test-c9-gates.mjs` | C9 — the STANDING GUARD for (STEP 4) profile-gated agent SoA fields and |
| `test-composite-relay.mjs` | Composite (vector / colour) WIRING — functional verification. |
| `test-cross-agent-writes.mjs` | Cross-agent write semantics — verification. |
| `test-csv-export.mjs` | CSV export — serialization + the ROUND TRIP through the import machinery. |
| `test-csv-import.mjs` | CSV import — parser / decoder / column-mapping verification. |
| `test-engine-resolve.mjs` | C4 (P1) — ENGINE RESOLUTION gate. |
| `test-explicit-controls.mjs` | EXPLICIT CONTROLS (macros) — functional verification. Phase P1: schema, the |
| `test-generation-pipeline.mjs` | WHAT HAPPENS IN ONE GENERATION — a model for each thing the list can say wrong, its order against the source of the worker, every event node, the diagrams an event runs, names as on the canvas of the cells or the agents, and where the Pipeline tab puts each step: once, in order, with a sentence and a way out of each reason. Source-mutation controls. **Run after** changing the list, `pipelineSteps.ts`, a rule it asks, or the loops of the worker. |
| `test-geojson-import.mjs` | GeoJSON vector import verification. |
| `test-geometry-taint.mjs` | C8 (P9) — PRESENTATIONAL-GEOMETRY TAINT drift guard. |
| `test-geotiff-import.mjs` | GeoTIFF import verification. |
| `test-get-indicator.mjs` | Get Indicator — the SHAPE contract between the picker, the badge and the engine. |
| `test-get-random.mjs` | Get Random overhaul — functional verification of the parameterised intervals, |
| `test-gif-encode-yield.mjs` | GIF encode: the yielding path is BYTE-IDENTICAL to the non-yielding one; the delays in the file give the speed that was asked for. |
| `test-global-periodic.mjs` | GLOBAL PERIODIC EVENTS — Grid Periodic Event (cells) + Population Periodic |
| `test-grid-dimensions.mjs` | Get Grid Dimensions — functional verification across all six compile surfaces. |
| `test-growing-graphs-physics.mjs` | PHYSICS-PARITY harness for `Growing Graphs` — our engine's layout vs a Node port |
| `test-hemifield-logic.mjs` | LOGIC check for Sense Hemifield (the L/R Braitenberg reduction). Parity proves |
| `test-layout-iterations.mjs` | L3 — `layoutIterations`: the engine knob that runs the force integrator N times |
| `test-logical-expression.mjs` | Logical Expression node — grammar + functional verification. |
| `test-loop-index.mjs` | Loop node `index` output — functional verification (grid targets). |
| `test-macro-expand.mjs` | MACRO EXPANSION — the shared flattening every compile target runs. |
| `test-macro-move-scope.mjs` | MOVE A SELECTION ACROSS A MACRO BOUNDARY — functional verification. |
| `test-macro-references.mjs` | Macro reference collection (M1) — functional verification. |
| `test-math-int-ops.mjs` | Math node unary ops — floor / ceil / round / negate — functional verification. |
| `test-mesh-svg-export.mjs` | THE FILES OF Export mesh AND Save SVG, read back without the code that wrote them — surfaces and volumes, sides, places, colors, clip interval, separate cells, limits; the SVG drawn again and compared cell by cell, crops, repeated worlds, bonds, sprites. Its 23 controls are built in. |
| `test-ndtable.mjs` | N-D Lookup Table functional verification (PR1). |
| `test-overseer-compile.mjs` | DEV check — compiles synthetic Overseer graphs and RUNS the emitted async |
| `test-param-input-mappings.mjs` | Parameterized Input Mappings — Phase 1 functional verification. |
| `test-tag-options.mjs` | TAG OPTION EDITS — drives the REAL `modelReducer` for cell, agent AND bond attributes: a rename letter by letter, through another option's name, through an empty name, plus add / delete / reorder / duplicates, checking every index-keyed and name-keyed consumer (macros, tables, presets, indicators, end conditions, Overseer) by VALUE; then a `HOLDERS` table — one row per place that stores an option POSITION, each checked for every starting option against delete first / middle / last / two in a row / reorder, blank and absent values included; then the canvas-adoption merge (settings and wires). 52 source-mutation negative controls run every time, in memory; one per holder, which must fail THAT holder's rows. |
| `test-positional-collision.mjs` | Behaviour test for the HARD positional collision (resolvePositionalCollisions): |
| `test-rgba-colors.mjs` | RGBA colours — the regression standard for alpha through the colour-producer chain. |
| `test-rule-cadence.mjs` | L2 — RULE CADENCE: `Get Generation` (universal) + `Periodic Step` (agents). |
| `test-rule-trace.mjs` | RULE TRACE (§ A–L) — the trace build, the origin table, the sandbox, the editor maths and the Values rows, every claim negative-controlled. See [`rule-trace.md`](rule-trace.md). |
| `test-sprite-crop.mjs` | Sprite CROP + COLORIZE verification — the pure rules the decoder, the dialog and |
| `test-sprite-sheet.mjs` | Sprite-sheet GRIDDING verification — the pure geometry + frame-selection rules |
| `test-torus-neighbours.mjs` | TORUS SEAM regression test for the agent NEIGHBOUR QUERY (Get Nearby Agents / |
| `test-harness-load.mjs` | A file from an older version comes out of the harnesses' loader as it does out of the app's. |
| `test-vector-attr-compile.mjs` | Compile-level test: a CELL model that WRITES a vector attribute (via Set Vector |
| `test-vector-attr.mjs` | Unit test for the pure vector-attribute lowering helpers (vectorAttr.ts). |
| `test-vector-rotate.mjs` | Vector Op — Rotate (2D) + Rotate Around Axis (3D): functional verification. |

## Benchmarks & probes (measurement, not gates)

| script | what it holds |
|---|---|
| `bench-agent-behaviour.mjs` | HEAVY-RULE BENCHMARK — the agent BEHAVIOUR fn (the new full-coverage surface) |
| `bench-agent-engine.mjs` | AGENT ENGINE END-TO-END PHASE PROFILER — where does each millisecond of a |
| `bench-agent-force.mjs` | DEV-only scale benchmark — the agent FORCE INTEGRATOR (the hot per-step agent |
| `bench-lattice.mjs` | LATTICE (CA GRID) END-TO-END PHASE PROFILER — the grid sibling of |
| `bench-spatial-index.mjs` | SPATIAL INDEX BENCHMARK — C11 / proposal P11 item 2 ("adaptive spatial index"). |
| `probe-graph-layout.mjs` | PROBE / GATE — does a grown bond-graph lay out readably, or collapse into a |

⚠ **Timing the worker: a batch is not done when `post()` returns.** A `step` with count > 1 runs in chunks and
later messages wait for it. A timer around `post()` reads 0 ms, and the work lands in whatever is timed next. Wait for
the `stepped` with your `reqId` and check that `generation` went up by the count, as `ask` and `timeSteps` of
`bench-lattice.mjs` do.

## Parts the harnesses share

| script | what it is |
|---|---|
| `wgsl-on-cpu.mjs` | Translates a compute shader to JS, so that Node can run it. It calculates in f64; with `rough` every step is rounded to f32, and divisions and roots are off by as much as a card may be. Use it where a margin for rounding is what is tested. |
| `gpu-on-cpu.mjs` | A graphics device for Node on top of it, enough for the simulation worker to run whole generations, also whole batches of agents on the card. ⚠ After Reset the agents run on JS until their engine is there again: wait for `agentEngineActive`, or a case about WebGPU says nothing. (A `step` with a `reqId` waits by itself.) The same for WebAssembly, which is there some milliseconds later, while the diagnostics already name it: let the JavaScript of the rule throw, as `verify-neighbor-search.mjs` does. Finds what the shader writes and nobody reads back. |
| `run-model.mjs` | A whole model compiled as the app does it and run by the real worker on JS, WASM or WebGPU (`gpu-on-cpu.mjs`): `load(edits)`, `start(M, model, engine)`, then `reset`, `step(n)`, `state()`, `notes()`. It waits for the engine that was asked for. |
| `wgsl-names.mjs` | Names a shader uses outside their block, and assignments between unlike types: a driver rejects both, a translation does not notice. |
| `search-models.mjs` | Small models whose rules look for agents: nodes and wires in a line each, macros, a diagram. |
| `state-machine-interpreter.mjs`, `model-machine-interpreter.mjs` | What a machine means, written without the compilers. The right answer in the state-machine harnesses, in Node and in the app. |
| `model-machine-follow.mjs` | Gives a script to a running worker and compares it with the interpreter after each part. |
| `diagram-faults.mjs` | Whether a model with diagrams holds together: ids, owners, places, no ring of groups. |
| `diagramLib.mjs` | Writing diagrams from a script (the generators of Organism, Kelp War - State Machine and Chromatography - Automatic Run). |
| `code-features.mjs` | What a test case adds, as features of the code emitted for it, and the choice of a set from that. |

**The large sets.** `verify-meeting-paths.mjs` and `verify-state-machines.mjs` run a chosen part of their
random cases (`meeting-paths-cases.json`, `state-machines-random.json`). `--pick` chooses again, needed
after a change of the cases or of the emitted code; `--full` runs everything, once at the end of a
large change. `--sections=` and, in the second, `--machines=` run a part while working.

## On a real graphics card

WebGPU is not in Node. `state-machine-gpu-page.mjs`, `model-machine-gpu-page.mjs`, `neighbor-search-gpu-page.mjs` and
`kelp-war-gpu-page.mjs` run inside a page of the dev server and compare the worker there with the
interpreter. `neighbor-search-gpu-page.mjs` is the one sitting for agents that look for others: the search, full lists, and what reading back costs. How: the header of each. First a harness writes its models (`--write <dir>`), then
`pick-gpu-models.mjs <dir>` chooses the few that a card has to run (128 of 15,542). **One tab with a
model at a time, and stop when the driver was reset**: pause when the user needs the computer.

---

## The two that gate almost everything

- **`check-compile-identity.mjs`** — hashes every shipped model's emitted output on every surface
  (JS step / grid-init / WASM bytes / WGSL / agent behaviour / agent division / agent init / overseer,
  **plus the six Rule Trace surfaces**). `--capture` a baseline, `--compare` after. **A new emitted
  surface MUST be added to its list** — a surface it does not hash is a surface with no regression net at
  all. ⚠ The trace surfaces are what makes the trace build a *regressible* emit rather than a second
  compiler nobody watches; they carry their own baseline, so a change to the normal emit and a change to
  the trace emit are reported separately.
- **`parity-agent-wasm.mjs`** — JS↔WASM bit-parity over every agent sample plus permanent synthetics.
  Parity is a MIRROR test: it passes when both targets are equally wrong, so entries carry a VALUE
  `invariant(store)` that recomputes the expected answer independently.

