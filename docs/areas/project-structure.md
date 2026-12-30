# Project structure — the annotated file tree

> Area doc for **GenesisCA**. The full annotated tree of src/, scripts/, docs/ and public/. Read when you need to find where something lives, or when adding a file that needs a tree entry.
>
> **Also read** — a change here usually reaches [`architecture.md`](architecture.md).
> Keep following those onward until a pass turns up nothing new; the reading is not done at the first
> doc that answers your question. See *Read to CLOSURE, not to the first hit* in `../../CLAUDE.md`.
>
> Sections below were moved **verbatim** out of `CLAUDE.md` (2026-09-06) so the always-loaded
> file could stay small. Nothing was rewritten or deleted. See `../../CLAUDE.md` for the
> project-wide rules and the routing table, and `docs/HANDOFF_*.md` for the full build narratives.
>
> **Paths here are repo-root-relative** (e.g. `src/model/types.ts`), exactly as they were in `CLAUDE.md`.
> Read them from the repository root; they will not resolve as links from this directory.

**Contents**

- Project Structure

---

## Project Structure

```
genesis-ca/
├── CLAUDE.md
├── package.json
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── vite.config.ts
├── index.html
├── pwa-assets.config.ts             # PWA icon-set generator config (source: public/icon.svg)
├── public/
├── src/
│   ├── App.tsx
│   ├── components/
│   │   ├── FileMenu.tsx              # New/Save/Load buttons
│   │   ├── NewModelDialog.tsx        # The cards of File→New, and what Empty starts with (one NEW_MODEL)
│   │   ├── HelpLink.tsx              # The "?" in the header of a panel: opens its page of the Help
│   │   ├── InstallButton.tsx         # Navbar PWA install affordance (beforeinstallprompt/appinstalled)
│   │   ├── ThumbMedia.tsx            # The ONE renderer of a thumbnail FILE — <video> for a WebM clip, <img> otherwise (a Library card's picture is CardPicture.tsx)
│   │   ├── MacroExportDialog.tsx     # Export Macro… — the per-element opt-out over the collected references (embed by default)
│   │   ├── SpriteSheetDialog.tsx     # Sprite-sheet gridding: the first-cell GIZMO + grid params + WHICH cells, in WHICH order, are the animation
│   │   ├── SpriteCropDialog.tsx      # Sprite CROP for NON-sheet assets (image / GIF / frame sequence): the pan-zoom viewport + crop-box gizmo + numeric rect
│   │   └── navStyles.ts              # Shared navbar icon-button style (shortcuts, Install)
│   ├── modeler/
│   │   ├── ActivityBar.tsx           # Left panel-switch tabs — floating "ear-tab" icon pills (SVG icons)
│   │   ├── RightActivityBar.tsx     # Right ear-tab pills (Explorer + Palette, or Diagram)
│   │   ├── PanelShell.tsx            # Panel wrapper (header + scrollable body)
│   │   ├── ModelerView.tsx
│   │   ├── RebuildNotice.tsx         # Over the graph: what an edit of a rule changed about the model, and that the simulation started again (+ .module.css)
│   │   ├── rebuildNoticeState.ts     # Its text, which the simulator writes
│   │   ├── pipeline/                 # The Pipeline tab: PipelineView.tsx (+ .module.css) over the graph editor, pipelineState.ts = whether it is open and which step
│   │   ├── ModelerDetailContext.tsx  # Per-panel detail selection (master-detail 2nd panel)
│   │   ├── modelerUiState.ts          # Module-global snapshot of ModelerView panel/selection state (survives tab-switch unmount)
│   │   ├── panels/                   # Panel content components
│   │   │   ├── InfoPanelContent.tsx      # Info tab: model presentation metadata (name/authors/description/thumbnail/tags)
│   │   │   ├── PropertiesPanelContent.tsx # Properties tab: a thin SHELL — the Setup / Execution / Agents / Diagnostics sub-tab strip + routing
│   │   │   ├── propertiesWidgets.tsx     # The Properties primitives (SubTabs, Section, Segmented, ToggleCard, FieldRow, Advanced, Badge, Callout, CopyButton…) + the `genesis-open-modeler-panel` event
│   │   │   ├── PropertiesSetupTab.tsx    # Setup: Layers (Grid Cells / Bond-Graph Agents cards) · Space (dimension / size / boundary — ONE frame shared by the cell lattice AND the agent world, so it is ungated) · Extensions (Variegated / Overseer / GIS cards)
│   │   │   ├── PropertiesExecutionTab.tsx # Execution: Reproducibility · Grid engine (update mode + Engine segment, Debug JS + stop-check under Advanced) · Agent engine · Performance · Reset (only when the model carries a saved board)
│   │   │   ├── PropertiesAgentsTab.tsx   # Agents (only while the layer is on): what the rules use (AgentRulesSection) · physics you can add · how they move · start · limits and solver; a number is there while the engine reads it
│   │   │   ├── PropertiesDiagnosticsTab.tsx # Diagnostics: the read-only Compatibility readout, a link to the Pipeline tab (both + Copy) and the per-agent footprint
│   │   │   ├── IndicatorsPanelContent.tsx # Indicators tab (its OWN left-bar panel): the IndicatorsPanelSection list + End Conditions; master-detail
│   │   │   ├── EndConditionsSection.tsx  # End Conditions (max generations + indicator conditions), extracted verbatim from the old Properties panel
│   │   │   ├── AgentSearchRow.tsx     # The row "Neighbor search": the largest radius of the rules, a link to it, the warning when it is slow
│   │   │   ├── AgentRulesSection.tsx  # "What your rules use": motion, neighbor search, bonds, growth and the rest, each with the node it comes from, and what does nothing because of a value by hand
│   │   │   ├── AgentSettingRows.tsx   # The settings of the agents as rows: motion, bonds, growth, each kind of physics, the first agents, and the numbers of one step of the generation
│   │   │   ├── RuleLink.tsx           # A link to the node or arrow that a setting comes from, and going there
│   │   │   ├── AttributesPanelContent.tsx
│   │   │   ├── NeighborhoodsPanelContent.tsx  # (3D: renders Neighborhood3DEditor; 2D: Neighborhood2DParametric + the hand-editing grid)
│   │   │   ├── Neighborhood3DEditor.tsx   # 3D Grid CA: parametric + slice-stack neighbourhood editor
│   │   │   ├── Neighborhood2DParametric.tsx # 2D parametric neighbourhood generator (the 2D twin of the 3D Parametric block)
│   │   │   ├── NeighborhoodPreview3D.tsx   # 3D Grid CA: live orbiting neighbourhood preview (reuses Gl3DRenderer)
│   │   │   ├── neighborhood3d.ts          # 3D Grid CA: pure generateCoords3d (named shapes + metric)
│   │   │   ├── neighborhood2d.ts          # pure generateCoords2d — the dl===0 slice of generateCoords3d (no duplicated shape math)
│   │   │   ├── MappingsPanelContent.tsx
│   │   │   └── PalettePanelContent.tsx  # Palette tab: nodes + default + project macros
│   │   ├── stateMachine/             # The state diagram editor (docs/areas/state-machines.md)
│   │   │   ├── StateDiagramEditor.tsx  # The whole screen: banner, canvas, panel or drawer
│   │   │   ├── StateDiagramCanvas.tsx  # Boxes, arrows and all pointer gestures
│   │   │   ├── arrowShapes.ts          # Where arrows, diamonds and labels are drawn (pure)
│   │   │   ├── DiagramPanel.tsx, FormulaEditor.tsx, NameField.tsx, StateSelect.tsx, StateColor.tsx, DiagramMenu.tsx
│   │   │   ├── useDraft.ts             # Text of a formula or a comment, stored when the typing pauses
│   │   │   ├── AttributeStates.tsx     # In the Attributes panel: Add / Open diagram, "Belongs to"
│   │   │   ├── askedDeletions.tsx, DeletionDialog.tsx  # Every deletion that takes something along
│   │   │   ├── liveDiagram.tsx         # In Live: counts, the traced one, breakpoints on the diagram
│   │   │   └── diagramSelection.ts, diagramDock.ts, diagramTools.ts, attributeScope.ts, openAttribute.ts
│   │   └── vpl/                      # Visual Programming Language editor
│   │       ├── CaNode.tsx            # Custom React Flow node component
│   │       ├── CommentBox.tsx, CommentNodeComponent.tsx # The comment box, and a comment on a rule graph (state diagrams use the same box)
│   │       ├── RerouteNodeComponent.tsx # Tiny pass-through reroute dot (editor-only; collapsed at compile time)
│   │       ├── types.ts              # Port/node type definitions
│   │       ├── GraphEditor.tsx
│   │       ├── graphState.ts          # Shared mutable state (avoids circular imports between GraphEditor/CaNode)
│   │       ├── graphHistory.ts         # One undo history for the rules, macros, state diagrams and their graphs
│   │       ├── ownedGraph.ts           # The graph of a check or an action on the canvas: which nodes work there, which attributes its state has
│   │       ├── quickAddPick.ts         # Which entry Enter takes in the two lists that add a node
│   │       ├── nodeSearch.ts           # searchable(): one spelling for every search over nodes
│   │       ├── adoptModelConfigs.ts    # Three-way merge that brings reducer rewrites of node settings and wires onto the canvas's own copy (and its undo stacks)
│   │       ├── alignmentSnap.ts        # Pure Ctrl-drag alignment-guide geometry (computeAlignmentSnap + sameGuides)
│   │       ├── autoLayout.ts           # "Organize": the DOM-free auto-layout (computeAutoLayout + STYLE_PADDING + clusterByX + rectContainsCentre, the ONE group-containment predicate GraphEditor's group drag also uses)
│   │       ├── hoverHighlight.ts       # Hover highlight: the DOM-free half of the graph-canvas hover gesture (buildHoverIndex incl. the per-HANDLE index, computeHoverMarks for a node's thirds / one port / one wire, zoneForRatio's hysteresis, hoverGlowColor's HSL lift + hoverSoftColor, the dwell/zone/colour constants)
│   │       ├── nodeGeometry.ts         # The ONE definition of CaNode's handle geometry (USER_LABEL_HEIGHT / PORT_TOP_BASE_NO_LABEL / PORT_SPACING / HEADER_CENTRE_Y / COLLAPSED_HANDLE_SPREAD) + portYOffsets — consumed by BOTH CaNode's render and autoLayout's straightening
│   │       ├── bondAttrPorts.ts        # GRA P2: Form Bond's per-BOND-ATTRIBUTE initial-value ports — the ONE builder consumed by BOTH CaNode and effectivePorts
│   │       ├── explicitControls.ts     # Explicit Controls: the ONE resolver (eligibility / descriptors / chain walk / the element option lists / applyInterfaceEdit / groups) consumed by BOTH the interface editor and the closed instance
│   │       ├── nodeMorph.ts            # "Morph into": the curated retype table (Math ⇄ Math Expression ⇄ Compare ⇄ Logical Expression ⇄ Logic) + how each config/port maps; the engine lives in GraphEditor.morphNode
│   │       ├── NodeExplorer.tsx        # Right-side searchable node list panel
│   │       ├── nodes/                # 153 node types (one file each) + registry.ts
│   │       │   ├── nodeValidation.ts  # detectMissingConfig() — drives warning badges
│   │       │   ├── modelAttrWriteIssues.ts # The badge on a Set Attribute that may not set a Model Attribute where it stands
│   │       │   ├── misplacedNodes.ts  # which nodes an event cannot run (no cell, no agent, only in the step): the compiler's message and the editor's badge
│   │       │   ├── GridPeriodicEventNode.ts   # Cells: the GLOBAL periodic root (runs ONCE per firing generation, not per cell)
│   │       │   ├── AgentPeriodicEventNode.ts  # Agents: the GLOBAL periodic root (once per firing, NO self — spawn/sweep/stop)
│   │       │   └── colorScalePresets.ts # Named palettes (Viridis/Magma/Rainbow/…) for Color Scale + Linked mappings
│   │       ├── widgets/              # Shared inline editors (InlineWidgets.tsx, numberDrag.ts: dragging a number field, GradientStopsEditor.tsx, CategoricalPaletteEditor.tsx, ExpressionFormula.tsx)
│   │       └── compiler/
│   │           ├── compile.ts        # Two-pass compiler (hoisted values + flow). Also THE TRACE BUILD (`opts.trace`) — per-node value records, per-flow-node execution records, a single-element body, CSE + fusion off; absent ⇒ byte-identical to the pre-trace compiler
│   │           ├── traceOrigin.ts    # Rule Trace: the ORIGIN table (lowered id → user node / port / composite component / macro path) folded from the ADDITIVE `origin` map each lowering pass returns (no id is ever renamed) + `resolveTraceOrigin` + THE ONE definition of the trace ROOT KEYS (re-exported by traceProtocol.ts) + `CompileOptions`
│   │           ├── machineTrace.ts   # Rule Trace: whom each generated node of a state machine stands for (machineOrigins)
│   │           ├── formulas.ts       # A Math / Logical Expression that cannot be read: 0 on every engine, named by the compile and by the badge
│   │           ├── macroExpand.ts    # Shared expandMacros — flattens macro instances (all 3 targets)
│   │           ├── danglingRefs.ts   # Pre-compile gate: a NON-EMPTY config id naming a model element the model lacks (a cross-model paste / macro import) returns a NAMED compile error instead of emitting `_undef` (cell + agent graphs)
│   │           ├── listSlots.ts      # Which of an agent engine's few lists of agents a node writes to, shared between code blocks when a rule has more
│   │           ├── stateMachines.ts  # Run State Machine / Is In State → ordinary nodes, before expandMacros (withStateMachines, and stateMachineView for passes that scan a graph uncompiled)
│   │           ├── emptyStep.ts      # A graph without a step does nothing, on every engine (withStep)
│   │           ├── machineProblems.ts # The list of problems beside a state diagram: the lowering's errors, and what is surely not meant
│   │           ├── unshareFlow.ts    # Where flow wires meet: a copy of the nodes per path, so each path reads what it stored itself (every model, all engines)
│   │           ├── readWhenUsed.ts   # Its second half: a value that comes from a Local Variable is computed again after the variable was set
│   │           ├── flowCopies.ts     # What both share: node copies, whose they are, which of them share an agent list
│   │           ├── wiresOf.ts        # A node's entries in the compilers' edge maps, indexed (never scan a whole map per node)
│   │           ├── graphScans.ts     # Whole-model questions the simulator asks of a graph (does an agent rule use a field, does a rule read a computed indicator)
│   │           ├── categorySlots.ts  # One category of an indicator, read by a rule → an indicator of its own (`engineIndicators`)
│   │           ├── modelAttrWrites.ts # Where a rule may set a MODEL attribute, and the message where it may not (all compilers + the badge)
│   │           ├── needsOne.ts       # The nodes that need one cell or agent, so cannot run once for the whole model
│   │           ├── volatileHoist.ts  # Shared analyzer: LCA emit-scope for getVariable-derived values
│   │           ├── asyncWriteHazard.ts # Shared analyzer: attribute and indicator reads that may follow a write (seeded into volatile set)
│   │           ├── rerouteCollapse.ts # Pre-compile pass: strips reroute relay nodes, rewires consumers to the real source
│   │           ├── multiAttrExpand.ts # Pre-compile pass: expands multi-slot Get/Set Attribute nodes (extraCount + attr_N slots) into single-slot primitives (gets split per slot, sets become a flow splice) — all 6 front-ends; also exports the editor slot-port builder
│   │           ├── storedKinds.ts    # Pre-compile pass: what a rule stores fits its place: Binary is Yes when not 0, whole numbers are cut, alike on every engine
│   │           ├── expandComposites.ts # Pre-compile pass: lowers vector/color Make/Break/Vector-Op (+ Apply Force vector mode) to scalar arithmeticOperator/getConstant nodes — so all 3 targets run composites natively
│   │           ├── censusExpand.ts    # Pre-compile pass (GRA P1): lowers Neighbor Census to the gather + one Count Matching per CONSUMED state port (+ Array Length for Total) in all 3 agent front-ends — zero per-target emit; also exports the editor count-port builder
│   │           ├── densityExpand.ts   # Pre-compile pass: an ACTIVE Radius on Neighbor Density lowers it to Get Nearby Agents + Array Length in all 3 agent front-ends (zero per-target emit); also owns the activation predicate + `agentGraphReadsEngineDensity`, THE shared engine-density-consumer gate
│   │           ├── bondRequestQueue.ts # GRA P4/P4b: the per-agent STRUCTURAL REQUEST QUEUE shape (slots/base/overflow bucket, the +2 lane encoding, the NEGATIVE-break-lane Form-Between op kind, the usage gate) — the ONE definition the 4 consumers derive from
│   │           ├── bondRequestEmitJS.ts # GRA P4/P4b: the ONE JS emitter for Form / Break / Rewire / Form-Between Bond (one queue entry carries both sides, so a rewire is atomic by construction; a NEGATIVE break lane marks Form Between)
│   │           ├── dividePartition.ts # GRA P5: the DIVISION BOND PARTITION — the spec (tension / alternate / byBondAttribute + the D4 daughter-bond policy), the MODEL-derived key-sorted TABLE + the idempotent code assignment all 3 agent front-ends call, consumed by the engine's divideAgent
│   │           ├── arrayRelay.ts      # Shared makeProducesArray — context-aware "does this port emit an array?" (Value Switch relays; a list and its count; scalar or array variable)
│   │           ├── linkedOutputMappings.ts # Synthesizes the auto color pass for Linked Output Mappings
│   │           ├── agentLinkedOutputMappings.ts # Synthesizes the per-mapping agent colour-pass graph for Agent Output Mappings (reuses the cell linked-OM helpers over agentAttributes)
│   │           ├── agentAbi.ts        # Agent Capability Profiles STEP 0: the shared layout-agnostic agent ABI descriptor (deriveAgentAbi) — the ONE source the 3 CPU ABI mirrors + parity harness derive from (GRA P2 adds the _bondAttr_/_bondFormAttr_ blocks)
│   │           ├── agentHashWalk.ts   # HOW A SEARCH WALKS THE BINS of the agents: the rule (written once here, mirrored in agentWasm and agentWebgpu/hashBin.ts), the JS walk, and the largest move so far of a rule that moves agents
│   │           ├── newbornReads.ts    # HOW FAR A READ BY ID GOES: behind the newborns of a rule that makes agents (the rule, written once here, mirrored in agentWasm and agentWebgpu)
│   │           ├── agentWasm/compile.ts # SEPARATE WASM agent-loop compiler (reuses wasm/encoder.ts; emits its own behaviour+forcePass module over the wasmBacked AgentStore memory). FULL coverage — the WHOLE agent-graph catalogue runs on WASM with JS bit-parity (2D+3D field bridge [bilinear/trilinear + r-disk/r-sphere], array tier, structural writes, setters, universal nodes, array vars); divisionEvent+agentInit stay JS-on-CPU. Reject set = zero (only a getNearbyAgents scratch-slot budget). Heavy-rule benchmark: 2-5x faster than JS.
│   │           ├── agentWebgpu/         # PR7: SEPARATE WebGPU agent-loop compiler (hashBin.ts the bin of a place + the walk of a search; layout.ts GPU agent SoA + agent-attr/request/3D-z runs + auxF32/indicators/bondStore regions, compile.ts behaviour shader + gate + full-coverage node set + 2D/3D field bridge [bilinear/trilinear], forcePass.ts 2D/3D force integrator). Runtime = simulator/engine/agentWebgpuRuntime.ts (FULL coverage DONE — Boids 2D/3D + Chemotaxis 2D/3D + GoL-on-agents + Tissue run on WebGPU; reject set = the genuine fundamentals only: median/uniform-random + order-dependent indicator ops + the agent-array-producer capacity gate. Glyph setCellLooks = parity no-op; 3D field bridge DONE).
│   │           └── overseer/compile.ts  # Overseer: compiles the experiment graph to an ASYNC main-thread JS driver (NOT a compile target — reuses per-node JS compile() for the universal value subset; own flow emitter with awaited O.* actions)
│   ├── live/                         # LIVE mode — the split workspace (graph + running simulation)
│   │   ├── liveUiState.ts            # The PERSISTED pane layout (dock / swapped / split fraction / viewportCollapsed / applyPolicy): module global + pub/sub + localStorage write-through under `genesisca_live_layout`
│   │   ├── liveState.ts              # Transient cross-tree flags: `liveLayoutLocked` (a recording is pinning the frame size), `liveShown` (published by App; GraphEditor reads it for the write-back debounce stretch), `liveFocus` (which pane owns the keyboard, set from pointerdown/pointerenter), `liveGraphDragging` (the skip-blit guard) and `overseerRunning` (greys the Live nav button) + the `LiveRuleStatus` type (ok/stale/pending/rebuild) and `dispatchCanvasFullscreen` (the shared F intent)
│   │   ├── liveKeyboard.ts           # The predicates every global key handler shares: `isTypingTarget()` and `overlayOwnsKeyboard()` (a DOM probe for an open [role=dialog] / [role=menu] — which is why every modal carries role="dialog"). NOT Live-only: the two pre-existing defects it fixes are reachable from the plain Modeler / Simulator tabs
│   │   ├── LiveSplitter.tsx          # The draggable divider (mutates the panes' inline flex, commits on release, drives simLayoutApi) + the restore ear it renders while the viewport is collapsed
│   │   ├── LiveViewportBar.tsx       # The compact bar over the viewport pane (transport chip + Apply/Later, the Auto/On-demand apply-policy switch, Settings / Controls panel toggles, the layout menu). Rendered by SimulatorView INSIDE .canvasArea so it carries `data-sim-overlay`
│   │   ├── Live.module.css           # Splitter + restore-ear styles
│   │   └── LiveViewportBar.module.css
│   ├── simulator/
│   │   ├── runningModel.ts           # The model that the simulator works with: the last one whose rules compile; the model as compilers and worker get it
│   │   ├── heldAgents.ts             # The agents the user pointed at (inspector, Follow, Edit, Glue): which one is meant when an id is used again
│   │   ├── rebuildCauses.ts          # Why a changed model needs the worker started again, in words: the one table of reasons
│   │   ├── SimulatorView.tsx         # Canvas rendering, zoom/pan, brush tool
│   │   ├── glowGl.ts                 # WebGL2 halo accumulator for the 2D agent glow on the CPU-overlay path (ONE instanced draw into RGBA16F + one tonemap pass; the Canvas2D sprite path in SimulatorView is its fallback)
│   │   ├── glowTone.ts               # The ONE definition of the glow tonemap (GLOW_TONE_EXPOSURE, the CPU log-encoding scale + transfer table) imported by every glow path
│   │   ├── simLayoutState.ts         # The `simLayoutApi` seam ({scheduleLayoutDraw, drawNow}) SimulatorView registers on mount — how the Live splitter, which lives outside its React tree, re-sizes the canvases without hitting the ResizeObserver-only path
│   │   ├── simTransportState.ts      # The `simTransportApi` seam (stepGeneration / play / pause / stopTrace — the transport bar's OWN handlers, never copies) + the published `playing` mirror the Trace panel's one Resume/Pause button reads. Born with Rule Trace: `App` binds `]` / `[` and cannot reach a closure inside SimulatorView
│   │   ├── stateCountsState.ts       # The question of the open diagram and the worker's answer
│   │   ├── ExperimentsPanel.tsx      # Overseer: the "Overseer Experiments" right-panel TAB (Run/Abort, Journal, Series table, CSV/JSON export) — one of the shared right panel's tabs (Controls | Overseer Experiments)
│   │   ├── spriteRegistry.ts         # Agent sprites: main-thread ImageDecoder→ImageBitmap[] cache (decode side)
│   │   ├── csvImport.ts              # CSV import core (pure): RFC-4180 parser, delimiter/header detection, per-attr-type decode, agent column auto-map, grid value block
│   │   ├── CsvImportDialog.tsx       # "Import CSV" dialog — Agents (row = agent) / Grid (the table IS the board) behind one Target switch
│   │   ├── CsvExportDialog.tsx       # "Export CSV" dialog — the mirror; serialises ONE fresh `getState` snapshot (same Target switch)
│   │   ├── MeshExportDialog.tsx      # "Export mesh" dialog (3D): one mesh or separate cells, size, what is left out
│   │   ├── exportJob.ts              # Runs one export in a worker of its own ({done, cancel}); createExportWorker(.inline).ts make that worker
│   │   ├── export/                   # Files for other programs, pure: cellFaces.ts (outside faces, merged), glb.ts (binary glTF), boardSvg.ts (SVG), export.worker.ts
│   │   ├── IndicatorDisplay.tsx      # Indicator values display in simulator
│   │   ├── InspectBondPopover.tsx    # Bond (edge) inspector — select a bond line, read + EDIT its rest length / stiffness / bond attributes
│   │   ├── indicatorChartSettings.ts # Chart-settings merge/axis/tick helpers (gear popover)
│   │   ├── LightBallWidget.tsx       # 3D View: draggable "sun position" light-direction ball (SVG)
│   │   ├── recording/
│   │   │   ├── gifEncoder.ts         # GIF encode: identical-frame delay merge + transparent-index DELTA frames (chosen per frame by probing both ways)
│   │   │   ├── webmEncoder.ts        # Buffered WebM encode (GIF-fallback path) + the SHARED VP9 config (pickVp9Config / vp9EncoderConfig)
│   │   │   └── webmStreamEncoder.ts  # Streaming WebM: encode-as-you-go, only compressed bytes accumulate (queue-cap backpressure, drops)
│   │   ├── render/
│   │   │   └── gl3d.ts               # 3D Grid CA: WebGL2 voxel renderer (instanced cubes, orbit, clip, pick, lighting, cell gaps)
│   │   └── engine/
│   │       ├── SimEngine.ts          # Fallback engine (reference only)
│   │       ├── hashBin.ts            # The bin of the spatial hash an agent stands in: one definition for every pass (WASM and WGSL mirror it)
│   │       ├── linkedCounts.ts       # The counting of linked indicators, cells and agents alike: total, per value, and per row / column / layer (pure)
│   │       ├── ruleValues.ts         # What the worker measures for rules that read a total, a category or a graph metric; the running sums
│   │       ├── graphMetrics.ts       # GRA P6: graph-global metrics over the agent population (N/E/degree stats/histogram/components) — shared by the worker AND verify-graph-rewrite.mjs
│   │       ├── overseerRuntime.ts    # Overseer: main-thread experiment runtime (drives the worker via reqId-correlated messages; Journal + Series stores)
│   │       ├── sceneWireframe.ts     # The ONE 3D bounds/floor-grid/origin-axes line geometry + SCENE_MSAA_SAMPLES (the shared draw state) — used by the worker's voxel AND agent-sphere free-mode line passes and by gl3d
│   │       ├── stateCounts.ts        # How many are in each state: on the CPU, and a shader for cells on the graphics card
│   │       ├── traceProtocol.ts      # Rule Trace: the WORKER PROTOCOL — `TraceTarget`, `TraceCodes`, `traceCodesFromCompile` (the one index pairing of a periodic root's code to its `gridPeriodic:<id>` key), the `setTrace` / `requestTrace` / `clearTrace` messages and the `trace` / `traceBreak` / `traceTargetLost` / `traceCompileErrors` replies. DOM-free; compiler imports are `import type` only
│   │       ├── traceRunner.ts        # Rule Trace: the write-recording SANDBOX — every argument wrapped BY KIND (typed array → shadow proxy, identity-aliased; object → shallow copy; function → recording stub; `_rngState` → a private per-(element, generation) stream), methods DENY-by-default (`TraceSandboxEscape`), the event log + the read-back `writes`. DOM-free (the worker AND scripts/test-rule-trace.mjs import it)
│   │       └── sim.worker.ts         # Web Worker — owns grid (3D: total=W*H*D), runs steps. Also the RULE TRACE root registry, the three cadences, the breakpoint break path and `traceNbrRow`
│   ├── trace/                        # RULE TRACE — trace one cell's / one agent's rule through the graph, live (Live mode only)
│   │   ├── traceMachines.ts          # A trace read as state machines: state, arrows asked, the one that fired, the steps
│   │   ├── machineText.ts, traceNames.ts  # ...in words, and the names of nodes, graphs, states
│   │   ├── diagramTrace.ts           # What the traced one did on ONE diagram
│   │   ├── traceMarks.ts             # Which nodes and wires of the graph on the canvas light up (pure)
│   │   ├── traceState.ts             # The trace STORE (main thread): the timeline ring of 40 + the session snapshot, on TWO notification channels (per-trace vs per-session, so the chip never re-renders per frame) + the memoised selectors every surface derives from. Pure state — it posts no worker message and compiles nothing
│   │   ├── traceOrigin.ts            # `originInScope` — THE ONE prefix rule mapping a resolved origin onto the editor's open macro scope (at root a record inside a macro lights the INSTANCE node; inside it, the inner node). DOM-free
│   │   ├── traceGraphMap.ts          # The EDITOR-side graph maths, DOM-free: edge/reroute origins (a value lights every segment and every dot with no per-trace path walk), value cones, the macro DEF index, the macro output map, the root id
│   │   ├── traceValues.ts            # The DOM-free half of the Trace panel: raw `writes` → the rows the Values tab shows (attributes, orientation, colour, glyph, neighbour writes, indicators, forces, requests, bond lanes, field deposits) + `formatNumber` / `formatNI` shared with the tooltip. NOTHING the trace wrote may be invisible — the `claimed` set is the enforcement
│   │   ├── TracePanel.tsx            # The bottom drawer of the graph pane: transport, timeline strip, Values / Steps / Breakpoints. `role="region"` (never dialog/menu), no button keeps focus on a mouse press, prefs under `genesisca_trace_panel`
│   │   ├── TracePanel.module.css
│   │   ├── TraceTooltip.tsx          # The hover surface: what this node / this wire carried, decoded by port type. Portalled to document.body, `position: fixed`, `pointer-events: none`, NO role
│   │   └── TraceTooltip.module.css
│   ├── dev/
│   │   └── compileHarness.ts        # DEV-only cross-target compile harness (byte-identity checks)
│   ├── help/
│   │   ├── HelpView.tsx              # The Help tab (docs/areas/help.md): list of pages, search, the open page. Loaded when opened
│   │   ├── topics/                   # The pages, one file per group; index.ts has their order
│   │   ├── kit.tsx                   # What pages are written with (names, links, pictures), and reading a page as text
│   │   ├── Graph.tsx, examples.ts    # Rule graphs drawn live by the app's own nodes, from fixed examples
│   │   ├── openHelp.ts               # Opens a page from anywhere in the app
│   │   ├── pictures.gen.ts           # GENERATED by `npm run help:pictures`: the list of pictures
│   │   └── capabilityMatrix.gen.ts   # GENERATED by scripts/gen-capability-docs.mjs
│   ├── library/
│   │   ├── ModelsLibrary.tsx         # Models Library tab (fetches from public/models/)
│   │   └── CardPicture.tsx           # The picture of a card: a still, and its animation while in view
│   ├── model/
│   │   ├── ModelContext.tsx           # React Context + useReducer
│   │   ├── typeLabels.ts             # typeDisplayName(): 'bool'→Binary, 'float'→Decimal (UI-only names)
│   │   ├── indicatorSource.ts        # What a linked indicator counts, cells or agents, from its attribute; which attributes the panel offers
│   │   ├── tagOptions.ts             # Tag option edits: planTagOptionsEdit (rename vs add/delete/reorder, the ONE classifier) + the name-keyed rename helpers
│   │   ├── tagOptionCascade.ts       # …carried to everything that refers to an option: the ONE inventory of stored tag positions (node settings, wires, elements, presets)
│   │   ├── stateMachine.ts           # A tag's state diagram: groups, options of a group, the owned graphs, and how it follows an edit of the tag's options
│   │   ├── diagramEdits.ts           # Every edit of a diagram as model → model; what an attribute belongs to
│   │   ├── stateColors.ts            # The colours of the states on a diagram: their own, or those of a view of the tag
│   │   ├── diagramGeometry.ts        # Where states and groups are: absolute boxes, groups that grow, a free spot
│   │   ├── diagramText.ts            # How inputs, conditions and values of a diagram are written for the user
│   │   ├── deletion.ts               # What goes along with a deletion, for the dialog: does it on the side and compares
│   │   ├── attributeCascade.ts       # What follows when an attribute is deleted or changes type (cells, agents, model)
│   │   ├── machineCopy.ts            # A tag's diagram and the graphs it owns a second time, all with new ids: duplicate, and the renaming that macro import uses
│   │   ├── repairDiagrams.ts         # Loading a file whose diagrams do not hold together (LOAD_MODEL)
│   │   ├── modelPatch.ts             # Rewriting node settings and wires in every graph a model holds
│   │   ├── revertEdit.ts             # Takes ONE edit back out of a model that has changed since (undo / redo)
│   │   ├── thumbnail.ts              # Thumbnail media rules: accept list, size cap, isVideoThumbnail (WebM)
│   │   ├── spriteSheet.ts            # Sprite-sheet cell GEOMETRY (derived OR explicit) + the frame SELECTION (the ONE definition; decoder + dialog both derive from it)
│   │   ├── spriteCrop.ts             # Sprite CROP rect rules (resolve / clamp-for-editing / the whole-image FOLD) — the ONE definition; decoder + dialog + previews derive from it
│   │   ├── macroImport.ts            # cloneMacroWithFreshIds — ID regen for macro imports; countMacroInstances — THE model-wide instance walk (all 4 stores)
│   │   ├── macroReferences.ts        # M1: which MODEL ELEMENTS a macro's subgraph names (config values, ids embedded in KEYS + edge HANDLES, the transitive closure) → the `.gcamacro` `references` bundle
│   │   ├── defaultModel.ts           # EMPTY_MODEL (for New + the initial state on every app load)
│   │   ├── archetypes.ts             # C7 (P6): MODEL_ARCHETYPES + buildArchetypeModel — the cards of File→New (pure)
│   │   ├── starterRules.ts           # The rule that each of those cards opens with
│   │   ├── gpuAvailability.ts        # Is there a graphics card for WebGPU on this computer? Asked at the start, corrected by the worker
│   │   ├── useGpuHere.ts             # The same for React components
│   │   ├── agentCapabilities.ts      # What each agent node needs; a stored profile completed and made to fit; the bytes per agent
│   │   ├── agentSettings.ts          # The settings of the agents that follow from the rules, with the reasons; settled for compilers and worker; to and from a file
│   │   ├── agentEffects.ts           # What does nothing because of a value by hand or a strength of 0, which numbers of the agents the engine reads, and the step each belongs to
│   │   ├── fileOperations.ts         # .gcaproj save/load/download + .gcastate serialization
│   │   ├── agentTypeRemovalMigration.ts # Strips the removed built-in agent `type` from legacy files (setAgentType nodes, createAgent _port_type, behaviourStep myType edges); wired into LOAD_MODEL + macroImport + the dev harness
│   │   ├── schema.ts
│   │   ├── ruleScan.ts               # What the agents' rules run: every node that some event runs, and where the user finds it; the events with the diagrams they run; diagrams as drawn, macros for each use
│   │   ├── ruleNames.ts              # What a node, an arrow or physics is called in a sentence, and why something does nothing
│   │   ├── pipelineSteps.ts          # The list of generationPipeline.ts as the Pipeline tab shows it: parts, a sentence for each step, where to go
│   │   ├── searchRadii.ts            # How far the rules look for agents, and where: every search with its radius, for the bins, the row in Properties and the drawn vision
│   │   └── types.ts                  # TypeScript types for CAModel (incl. CAModel.agentMappings — linked A→C views of the agent population)
│   ├── export/
│   │   └── exportPresentation.ts     # Presentation .html builder (fetch template + inject model + download)
│   └── viewer/                       # Standalone-.html viewer entry (mounts only SimulatorView)
│       ├── main.tsx                  # reads window model from <script id="genesis-model">, mounts ViewerApp
│       └── ViewerApp.tsx             # chromeless shell + About panel (R2) + Download-model (R1)
├── public/
│   ├── icon.svg                      # Two-cell app mark (source for the PWA + Tauri icon sets)
│   ├── pwa-*.png / maskable-icon-*.png / apple-touch-icon-*.png / favicon.ico  # Generated PWA icons
│   ├── help/                         # Pictures and clips of the Help, in both themes. GENERATED by `npm run help:pictures`
│   ├── models/                       # Library .gcaproj files (index.json auto-generated by Vite plugin)
│   └── macros/                       # Default .gcamacro files (index.json auto-generated by Vite plugin)
├── scripts/                          # Node-only generators + verification harnesses (never bundled)
│   ├── help-pictures.mjs             # Takes the pictures of the Help from the real app (`npm run help:pictures`)
│   ├── check-help.mjs                # Does the Help still name what the app has? (`npm run help:check`)
│   ├── help/                         # For help-pictures: scenes/ (one per picture), the browser, the pointer, animated WebP
│   ├── gen-cubic-gra.mjs             # the cubic triangle-split automaton — RETIRED from the shipped library (generator kept; regenerates public/models/Cubic GRA.gcaproj)
│   ├── gen-sdca.mjs                  # GRA flagship: Ilachinski-Halpern dual coupling + the hysteresis band
│   ├── gen-life-on-bonds.mjs         # GRA: Conway via the Neighbor Census over a bonded Moore ring (the O7 differential oracle)
│   ├── gen-graph-metrics-sweep.mjs   # GRA: the measurement half — six graph indicators + the Overseer sweep protocol
│   ├── gen-growing-graphs.mjs        # GRA: Cousin's binary cubic GRA, ported from znah's demo (topology AND physics)
│   ├── gen-organism.mjs              # Organism: the sample for state machines (stem cells → blood, nerves, skin, sperm line), written with diagramLib.mjs
│   ├── gen-kelp-war-machine.mjs      # Kelp War - State Machine: the rule of Kelp War as a state diagram, equal to it cell by cell
│   ├── gen-chromatography-run.mjs    # Chromatography - Automatic Run: the sample for a state machine of the whole model, made from the shipped Chromatography
│   ├── verify-graph-rewrite.mjs      # THE GRA harness: I1-I7 + oracles O3/O5/O6/O7/O8/O9/O11, 13 tiers, every check negative-controlled
│   ├── verify-async-order.mjs        # Random numbers in the worker, computed from the seed alone: the asynchronous visit order; and agents, Grid Init, Grid Periodic, Init Event and cells drawing in one model, JS and WASM; Snake the same on both
│   ├── test-harness-load.mjs         # A model file loaded by the harnesses (migrateForHarness) compiles as one loaded by the app (LOAD_MODEL): every shipped model and one old file
│   ├── verify-meeting-paths.mjs      # Where flow wires meet, every path reads what it stored itself: and one variable read is right before and after a write; hand-written + random rules against an interpreter of the rule, 13 roots, JS + WASM + WebGPU, sync/async, 2D/3D; source-mutation controls; the usual run takes the cases that add something (meeting-paths-cases.json, chosen by --pick), --full takes all; --write <dir> for pick-gpu-models.mjs
│   ├── verify-nearby-in-events.mjs   # Nearby agents asked for in a Division Event and an agent Input Mapping: the real worker against a loop over all agents, JS + WASM, sync/async, 2D/3D, torus/bounded; source-mutation controls
│   ├── verify-neighbor-search.mjs    # Agents find every neighbor for every radius: the real worker on JS / WASM / WebGPU against a plain loop, bins of every size, torus, moves, births, colors, trace, forces (also after a rule moved agents); source-mutation controls per engine; --write <file> for the page
│   ├── neighbor-search-gpu-page.mjs  # On a real card, in a page of the dev server, one sitting: the search, full lists, and what reading back costs Particle Life
│   ├── verify-agent-settings.mjs     # The settings of the agents that follow from the rules (agentSettings.ts), by hand and in files; why an edit starts the world again (rebuildCauses.ts); source-mutation controls
│   ├── verify-agent-effects.mjs      # Which numbers of the agents change a run, against the list the panel shows (agentEffects.ts); source-mutation controls
│   ├── verify-app-agent-settings.mjs # The Agents tab, the question in Live, the notice and boards with other room for bonds, in the real app, in a browser without a graphics card
│   ├── verify-app-pipeline.mjs    # The Pipeline tab in the real app, in a browser without a graphics card
│   ├── verify-search-radii.mjs       # How far a model's rules look for agents (searchRadii.ts), and the mark in its file; source-mutation controls
│   ├── verify-app-export.mjs         # Save SVG and Export mesh in the real app, on every engine (--card, --small)
│   ├── test-mesh-svg-export.mjs      # The files of both, read back by value; controls built in
│   ├── verify-app-number-drag.mjs    # Dragging number fields in the real app, in a browser without a graphics card; source-mutation controls
│   ├── verify-app-search-row.mjs     # The row "Neighbor search" and where its link goes, in the real app, in a browser without a graphics card
│   ├── verify-app-unfinished-rule.mjs # While the rules have an error the last ones without it run, in the real app, in a browser without a graphics card
│   ├── used-places-models.mjs       # Worlds where agents come and go, for verify-agent-limit.mjs and verify-app-card.mjs
│   ├── verify-agent-limit.mjs       # A full world is told once per start, the places of agents that are gone are used again, and a rule can ask a newborn, and what an event writes stays: the real worker on three engines; source-mutation controls
│   ├── run-model.mjs                # Shared by harnesses: a whole model run by the real worker on JS, WASM or WebGPU (gpu-on-cpu.mjs)
│   ├── search-models.mjs             # Shared by both: small models whose rules look for agents
│   ├── verify-full-lists.mjs         # A list of agents that is full on the card: the real worker goes on in JavaScript, compared with a run there from the start; source-mutation controls; --write <file> for the page
│   ├── wgsl-names.mjs               # Shared by harnesses: names a WGSL shader uses outside the block that declares them (a real card rejects those; Node cannot tell)
│   ├── verify-agent-webgpu-step.mjs # One whole generation of the agents on WebGPU: the real worker on a device in memory (gpu-on-cpu.mjs), JS / WASM / WebGPU against own values, 2D/3D; source-mutation controls
│   ├── gpu-on-cpu.mjs               # Shared by harnesses: a WebGPU device in memory for the agent runtime; its compute passes run through wgsl-on-cpu.mjs
│   ├── wgsl-on-cpu.mjs              # Shared by harnesses: runs a shader of ours in Node (WGSL turned into JS), so WebGPU output is checked by value; f64 (or, with `rough`, rounded like a card), one thread, not a card
│   ├── code-features.mjs            # Shared: what the code emitted for a test case has that no other has (lines of JS / WGSL, rows of WASM instructions), and the choice of the cases that are needed
│   ├── pick-gpu-models.mjs          # Of the models that harnesses wrote with --write <dir>, those a real graphics card must run: one per construct; --machines: which random machines verify-state-machines.mjs runs (state-machines-random.json)
│   ├── verify-generation-loop.mjs    # What one generation is, in the real worker on every pair of engines: small models against values worked out by hand; source-mutation controls
│   ├── verify-app-simulator.mjs      # The Simulator in the real app, in a browser without a graphics card
│   ├── verify-app-card.mjs           # The same with the real card (--cpu: without it)
│   ├── verify-model-machines.mjs     # State machines of the whole model, rules that set model attributes, and the order inside a generation: the real worker through random scripts against model-machine-interpreter.mjs; --write <dir> for model-machine-gpu-page.mjs. All three drive a worker through model-machine-follow.mjs
│   ├── verify-state-machines.mjs     # State machines against state-machine-interpreter.mjs (an independent interpreter); --full for all random machines; --write <dir> for pick-gpu-models.mjs and then state-machine-gpu-page.mjs, which runs them on a real graphics card inside the app
│   ├── verify-live-diagram.mjs       # The real worker: counts per state, state breakpoints, brush and ownership, an empty graph; source-mutation controls
│   ├── verify-diagram-edits.mjs      # Every edit of a state diagram, undo and redo, the deletion dialog, the problems, the drawn arrows; source-mutation controls
│   ├── verify-machine-operations.mjs # Models with state machines saved, loaded, duplicated, exported, imported, damaged: they hold together and run as before; source-mutation controls; --write <dir> for state-machine-gpu-page.mjs
│   ├── diagram-faults.mjs            # Shared by harnesses: does a model with state diagrams hold together?
│   ├── diagramLib.mjs                # Shared by scripts that BUILD a model with state diagrams: one description by names → diagram + owned macros; places all nodes with the app's Organize
│   ├── verify-kelp-war-machine.mjs   # The two Kelp Wars of the library (graph, state diagram) == a plain JS rule, every cell AND random number for 1000 generations: JS, WASM, the WebGPU shader on the CPU; on a real card: kelp-war-gpu-page.mjs
│   ├── test-growing-graphs-physics.mjs # Growing Graphs LAYOUT parity: our real force pass vs a Node port of znah's force.js/main.c
│   ├── bench-spatial-index.mjs       # C11: shipped hash vs a per-radius hash vs an exact octree range query (+ --stats: every shipped model's radius/density)
│   ├── verify-app-new-model.mjs      # File→New in the real app: keys, undo, what Empty starts with, the bird, an exported page
│   ├── test-archetypes.mjs           # The cards of File→New: each is sound, and its rule does what the card says on three engines
│   ├── check-no-unseeded-random.mjs  # C7 (P7): no Math.random() on a simulation-semantic path (allowlist + stale-entry check)
│   ├── test-global-periodic.mjs      # Global Periodic Events: the two roots RUN — the grid fn over a real WASM module's memory (and the WASM step reads its write), the agent fn spawning through the real engine primitives (5 source-mutation negative controls)
│   ├── test-macro-references.mjs     # M1: macro reference collection + closure + the .gcamacro round trip (5 source-mutation negative controls)
│   ├── test-tag-options.mjs          # Tag option edits through the real reducer: rename / add / delete / reorder on cell, agent and bond attributes + every holder of an option position + the canvas adoption merge (46 source-mutation negative controls)
│   ├── test-explicit-controls.mjs    # Explicit Controls: the schema/resolver/clone fix, the 3 control classes, groups, chaining, and that M1/M2/the clipboard need no new pass (8 source-mutation negative controls)
│   ├── test-sprite-sheet.mjs         # Sprite-sheet gridding: geometry, back-compat vs an independent legacy transcription, the selection, the decode signature
│   ├── test-sprite-crop.mjs          # Sprite CROP + COLORIZE: the rect rules by value, the per-frame sequence clamp, the fold, the decode signature (crop yes / colorize no), the multiply + 5-bit quantisation bound, the decoder ordering pins
│   ├── verify-handle-remeasure.mjs   # VPL editor: the port-signature remeasure is keyed on HANDLE ids (kind_category_portId), so a value ⇄ flow category flip re-measures (--self-test = negative control)
│   ├── verify-auto-layout.mjs        # "Organize" auto-layout, § A-C: the invariants on 15 synthetic fixtures x 3 styles (no overlap, flow right, value left, straightness, determinism, idempotence, anchor, grid, cycles, components, budget, tidy columns, groups A14, comments A15, reroutes, missing `measured`) · the port-geometry + containment MIRROR by anchored source grep · the 31-model library sweep (--controls = 9 source-mutation negative controls)
│   ├── verify-canvas-perf.mjs        # CANVAS PERF, § A-B: every <ReactFlow> prop is an identity-stable identifier (no inline literal/arrow — one re-rendered every wire per drag tick) + graphState's connected-handles store notifies only on a real change (4 source-mutation negative controls)
│   ├── verify-hover-highlight.mjs    # HOVER HIGHLIGHT, § A-C: the three zones / the reroute chain + fan-out / a dot / H7 a WIRE's whole chain / H8 one PORT's narrowing / the hysteresis ladder / the pinned colour-lift outputs · section B the source mirrors (toRFEdges' wire literals, handleId()'s encoding, the CSS block AFTER the trace block, attribute-not-class, every <Handle> publishes on the hoveredPort channel and CaNode never subscribes, the composed edge seams + the link-splice stand-down) · section C sweeps 31 models x every scope x every node x zone + every wired handle + every wire against two independent edge-scan oracles (--controls = 11 source-mutation negative controls)
│   ├── test-rule-trace.mjs           # RULE TRACE, § A-K: origin coverage over every library model · a traced cell's writes == the real step · the recorded branch == the one the data selects · the sandbox is a reader (buffers hash-identical) · a traced agent's force == the real behaviour's · the runner (cap, escape, private RNG, shadow reads) · scope mapping · the editor graph maths · the Values rows · the P7b findings — every claim negative-controlled
│   └── verify-3d-depth-precision.mjs # 3D depth contract: agent radius spans >= 8 depth buckets at every zoom + the WebGPU near-clip margin (--old = negative control)
├── src-tauri/                        # Tauri v2 native-shell scaffold (Cargo.toml, tauri.conf.json, src/, icons/) — build needs Rust
├── docs/
│   ├── IMPACT_MAP_PWA_INSTALL.md     # PWA install + offline impact map (+ PLAN_PWA_INSTALL.md/.html)
│   ├── IMPACT_MAP_GRAPH_REWRITING_AGENTS.md  # GRA design authority (+ PLAN_ + HANDOFF_GRAPH_REWRITING_AGENTS.md and the per-phase HANDOFF_GRA_*.md)
│   ├── IMPACT_MAP_LIVE_SPLIT.md      # LIVE mode design authority (+ PLAN_LIVE_SPLIT.md/.html; origin BRAINSTORM_SEE_THROUGH_CANVAS.md/.html)
│   ├── PLAN_AGENT_LINKED_INDICATORS.md  # Linked indicators that count agents: decisions and costs (+ .html pictures)
│   ├── PLAN_PANEL_ELEMENT_AFFORDANCE.md  # Panel element rows as grabbable objects (+ .html mockup, both themes)
│   └── NODES_REFERENCE.md            # Node catalogue + Mermaid diagrams + redundancy analysis
├── .github/
│   └── workflows/deploy.yml          # GitHub Pages deployment via GitHub Actions
```

---

