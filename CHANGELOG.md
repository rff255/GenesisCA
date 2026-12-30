# Changelog

All notable changes to GenesisCA are documented here. The newest release is at
the top. Full commit history and older releases:
https://github.com/rff255/GenesisCA/releases

The version at the top of `package.json` is the single source of truth; each
entry below is cut when that version is tagged (see `.github/workflows/release.yml`).

## [1.34.0] - 2026-12-30

The largest release so far. **State machines** let you draw a rule as a diagram of
states and arrows. **Rule Trace** follows one cell or agent through its rule while the
model runs. The settings of the **agents** now follow from the rules, and a new
**Pipeline** tab shows and edits what happens in one generation. The **Help** is new
from the first page to the last, and models can leave the app as **SVG** and **3D
meshes**. Many faults that made the engines disagree are fixed.

### Results that can differ from 1.33.0
- Some rules gave a wrong or engine-dependent result before. A model that relied on one
  of the cases under *Engines* or *Agents — fixes* below can run differently now.
- Seeded runs can differ where cells, events and agents draw random numbers in the same
  model: on JavaScript and WebAssembly they now share one sequence, so both give the
  same run.

### State machines
- A tag attribute of cells or agents can have a **diagram**: its options are the states,
  states sit in groups, and arrows say when one becomes another. The node **Run State
  Machine** runs it. It works on every engine, in 2D and 3D.
- An arrow fires on a **formula**, always, or on a graph of nodes. States, groups and
  arrows can have actions: on entering, while in the state, on leaving.
- **Formulas can calculate**, such as `blue > red + waste` or `max(a, b) / 2 >= 3`, in
  arrows and in the Logical Expression node.
- Attributes can **belong to states**, so a cell or agent only has them while it is there.
- A tag among the **Model Attributes** can have a diagram too: one state for the whole
  model, such as a season or the phase of an experiment. Rules that run once per event can
  now set model attributes.
- In **Live**, the diagram shows how many cells or agents are in each state and which
  arrow the traced one takes. Arrows and states can have breakpoints.
- States can have colors, and diagrams can have comments.

### Rule Trace
- In Live, open a cell or an agent with Shift + click and press the button with the
  steps. The path its rule takes lights up on the graph, and pointing at a node shows its
  values.
- The **Trace panel** lists the steps and values, and you can step through them. A
  breakpoint on a node pauses the run when the rule reaches it.

### Agents
- **Settings follow from the rules.** Motion, bonds, growth and age switch on when a node
  needs them, and each says where its value comes from. You can still set them by hand.
- How far agents look for others is read from the rules too, so there is no query radius
  to keep up to date.
- The new **Pipeline** tab shows what the model does at the start, in every generation and
  for every picture, in the engine's order. The physics can be changed in its steps, and
  steps that do nothing say why.
- When an edit has to start the world again, the message names the cause. Undo now covers
  the settings of the agents.
- **Bond springs run on WebGPU**, and linked indicators can count agents.

### Agents — fixes
- An agent finds every neighbor for any radius. Before, a radius larger than a search bin
  lost some of them.
- Create Agent uses the places of agents that are gone, so a world with births and deaths
  no longer dies out. Max agents is now how many can live at the same time.
- Forces use the places and sizes agents have after the rule, in every round of forces.
- On the graphics card, an agent that finds more than 2,048 others gets the right result,
  and what a rule writes to an agent lasts.
- Replicates of an experiment with agents on WebGPU are different runs. Before, the seed
  did not reach them.
- A rule can use the agent it has just made, in every update mode.
- A full world is reported once, and a saved board fits a model with other room for bonds.

### Modeler
- **Organize** arranges a graph or a selection in three styles, in one undo step (`O`).
- Pointing at a node, port or wire **highlights** what it is connected to.
- **Number fields can be dragged** left and right. Shift is finer, Escape takes it back.
- **File › New** has seven small examples that already work, and Empty asks for cells,
  agents or both.
- Ctrl+D on a macro asks whether the copy is linked or independent, and the right button
  moves the canvas while you drag a wire.
- An unfinished formula or arrow no longer stops the run: the last working rule goes on.
- A node under an event that cannot run it is marked, instead of a raw error in the run.
- Renaming, reordering or deleting the options of a tag keeps every place that uses them
  right.
- Large graphs respond much faster while nodes are dragged.

### Simulator
- **Save SVG** for 2D models and **Export mesh (.glb)** for 3D models, ready for Blender
  and other 3D programs. Cells can be one surface or separate objects.
- Recordings have a **playback speed**: as fast as the model ran here, or the FPS that is
  set, also when the computer cannot keep up.
- The glow of agents in 2D is drawn much faster.
- Changing the grid size no longer deletes the saved board, and the generation shown at the
  end of a run is the right one.

### Engines
- A computer **without WebGPU** runs every model. If the graphics card stops during a run,
  the run starts again, without the card if necessary.
- JavaScript, WebAssembly and WebGPU now agree in many cases where they did not: decimals
  used as yes or no, whole numbers changed by decimals, powers of negative numbers, lists
  made of several wires, positions, medians and random picks.
- Where branches of a rule meet again, each path uses the values it stored itself. Local
  variables, indicators and attributes read after a change give the new value.
- Wires between two macros arrive, and a leftover macro definition no longer changes a rule.
- Count Matching can count with ≥ and ≤.

### Library and Help
- New models: **Organism**, **Kelp War - State Machine** and **Chromatography - Automatic
  Run**. Every card of the Library shows a picture and plays its animation in view.
- The **Help** has 34 short pages with pictures and clips from the app, a search, and all
  155 nodes as they look in the editor. A **?** on the panels opens the page about them.

## [1.33.0] - 2026-09-09

Headlined by **Live mode** — a third top-level mode that mounts the graph editor
and the full simulator viewport side by side, so a model is edited while it
plays — plus a rebuilt **Properties panel** (four sub-tabs; impossible controls
hidden, inert ones greyed with the reason), a batch of graph-editing gestures
(wire splice, Dissolve Node, Morph Into, macro-boundary drags), two global
periodic event roots, and two engine fixes for WebGPU-grid recompiles that
rewound or flashed the board. Additive throughout — all 31 shipped models stay
byte-identical on every compile surface.

### Live mode — edit while it plays
- A **Live** tab beside Modeler and Simulator: graph editor and simulator
  viewport in one split workspace with a draggable splitter (dock right /
  bottom, swap sides, collapse with a restore ear, double-click snaps to 50%),
  the layout persisted per browser. A mode switch never restarts the run — the
  simulator keeps its worker, WASM/WebGPU and grid state across every tab round
  trip.
- **Last-good-rule semantics**: an edit that fails to compile keeps the
  previous rule running; the offending node keeps its amber badge and a
  four-state transport chip (Synced / Stale / Pending / Rebuild needed) says
  where the running rule stands. A structural edit mid-run becomes one
  "Rebuild needed — Apply / Later" prompt, so N edits cost a single reset.
- **Apply policy** Auto vs On-demand, with Ctrl+Enter to apply on demand.
- **Focus follows the pointer**: the keyboard goes to the pane under the cursor
  (a 1 px accent ring shows which, and it blurs the losing pane's DOM focus so it
  never lies). Space is quick-add on the graph and step on the viewport,
  Ctrl+C/V/X routes by owner, Ctrl+Z/Y/D stay graph-owned, Enter is global
  play/pause that stands down while a dialog or menu is open, and Esc/Backspace
  never reset the board in Live.
- Live caps the viewport at 30 FPS while the graph is open; Overseer and Live
  are mutually exclusive. Help gains a Live section and a Live shortcuts table.
- Post-ship rounds: the viewport bar's duplicate Settings/Controls toggles are
  gone (the panel ears are the single affordance and now ride the panel edge),
  and the Auto/On-demand control shrinks to one button with a popover.
- Two pre-existing keyboard defects fixed on the way: the simulator's
  document-level Space/Enter/Esc handler had no visibility gate (Esc on the
  Modeler tab reset the hidden running sim, Enter stepped it), and Ctrl+C/V/X
  was bound twice.
- The Document Picture-in-Picture pop-out was spiked: rendering proven on every
  display surface, deferred because a PiP window propagates no input to its
  opener.

### Engine — WebGPU-grid recompiles
- A recompile that tears the WebGPU grid runtime down no longer **rewinds the
  board** to the last CPU sync — the fresh GPU buffers were re-seeded from a
  stale CPU mirror (a gen-20 board restored at gen 59). The worker now drains
  the GPU state before the rebuild; a cache-hit recompile (node move, comment
  edit) pays nothing. This reproduced on the Simulator tab too — Live merely
  made it constant.
- A WebGPU-grid rebuild no longer **flashes the load-time board**: the worker's
  readiness echo answered "not ready" mid-rebuild, the main thread read that as
  WebGPU dying and repainted from the never-refreshed CPU colour mirror. The
  display now holds the last presented frame through the ~170 ms rebuild.

### Modeler — Properties and panels
- **Properties** is restructured into four sub-tabs — Setup / Execution /
  Agents / Diagnostics — with Indicators + End Conditions on their own left-bar
  tab. Layers/Extensions are toggle cards naming what they unlock, every binary
  choice is a segmented control, Debug JS and tuning knobs sit under Advanced
  reveals, every explanation is a tooltip; impossible controls are hidden and
  one-setting-away controls greyed with the reason (≈3200 px → ≈1000 px per tab
  on Game of Life).
- The Grid section becomes an ungated **Space** section — dimensions and
  boundary are the agent world's too, so agents-only models can finally size
  their world. Each agent capability row owns its tuning knobs, revealed only
  while that capability is on; the false "Use bonding physics" master card is
  replaced by an Adhesion checkbox beside Collision.
- The Palette reports how many nodes the current setup hides and links to the
  tab that changes it.
- Model-element rows read as draggable **objects** — bordered rows with a
  leading drag rail on genuinely draggable items.
- Fixed: opening the Modeler on a freshly loaded model no longer marks it dirty
  (React Flow's mount-time measurement triggered a no-op graph write-back).

### Graph editing
- **Hold a wire to splice** a node into it — the add-node menu opens
  source-filtered and auto-wires the input and, when compatible, the output.
- The node context menu gains **Dissolve Node** (splice a node out, rewiring
  compatible source→consumer pairs) and a curated **Morph Into** submenu
  (Math / Compare / Logic ↔ the formula nodes, in place, keeping id, config and
  wires).
- A collapsed Vector Op shows its op and collapsed formula nodes show their
  formula; Expression is renamed **Math Expression**; formula nodes default to
  two inputs.
- **Macros**: Create Macro emits one exposed port per distinct source port (not
  per external edge); a selection can be dragged **across a macro boundary** by
  a header grip and the topology re-adjusts itself; macro ports merge per
  connected component (and expandMacros no longer drops outer feeders); the
  scope grip renders on collapsed nodes; the linked-copies badge counts every
  graph store.
- Vectors flow through Value Switch and into a vector Set Attribute — one
  composite-type resolver for validation, suggestions and the lowering; vector
  Local Variables are documented and their badges carry the dimensionality.

### Events & agents
- Two new **global periodic event roots**: **Grid Periodic Event** (cells —
  substrate writes, indicators, stop events) and **Population Periodic Event**
  (agents; it can spawn). The per-agent Periodic Step is renamed **Agent
  Periodic Step**. All three compile targets.
- An unwired Agent id on the by-id readers (Get Attribute / Position / Radius)
  now means **self**, per the optional-id convention; Apply Force To Agent
  badges an unwired id instead of silently doing nothing.
- Torus-correct neighbour queries are pinned by a seam harness (71 checks) plus
  a parity value-invariant.
- Optional agent seeding — **Seed Pattern = None**.

### Simulator
- The **Output Mapping viewer** moves off the canvas into the transport bar: the
  current view's name with a hover popup listing the Cells and Agents groups; it
  stays a plain readout when there is only one mapping per layer.
- Play and Pause merge into **one toggle button**, width-pinned so the bar never
  shifts.
- **Sprites**: per-asset **Colorize** (agent-colour tint on every render path),
  a free-crop dialog for image / GIF / sequence imports, and a per-asset size
  mode (radius-relative or absolute).
- **Agent brush**: Edit / Add / Manual rows on one layout, an Add radius row,
  Density as a packing-fraction slider, Spacing renamed Drag step, and the
  cursor-mode icon below the footprint.
- A faint minimap contour; a canvas click closes the detail panel.
- Fixes: capture pauses the sim the moment Stop starts the encode and renders
  agent sprites in simulation-scope captures; a cancelled Save As keeps no
  metadata edits; Ctrl+S opens Save; a presets-drop warning; the standalone
  export gains a presets opt-out.

### Investigations (docs only)
- Write-ups for HashLife / Golly versus the shipped active set, lattice movers
  (mass-conserving movement on a parallel grid), social-network graph I/O and
  neural / Neural-CA modes, and the see-through-canvas brainstorm that became
  Live mode.

## [1.32.0] - 2026-08-29

Headlined by **Explicit Controls** — a macro author promotes chosen internal
parameters onto the closed instance, so a macro reads as a component with knobs
— and by a **geospatial I/O** milestone that lets a model load real map data
(Esri ASCII grids, GeoTIFF, GeoJSON vectors) with in-app cropping and
resampling. Also: macro import/export that carries its model-element
references, sprite-sheet gridding, CSV export, a capture review dialog, and a
Logical Expression node. Additive throughout — all 31 shipped models stay
byte-identical on every compile surface.

### Explicit Controls — a macro's interface
- Promote an in-node parameter to a named row on the **closed macro instance**:
  the interface is one flat ordered list of parameters and group **separators**
  (membership is positional), and each group renders as a collapsible box **per
  instance**.
- A control is a **remote control**, not a per-instance copy — it reads and
  writes the internal node's config live, so editing either side shows on the
  other with no propagation machinery, and no compiler learns the feature exists.
- **Pick mode** is one mechanism for every parameter class: a semi-translucent
  dashed hotspot measured on top of each eligible widget, so the offer appears
  where the node already draws it. Multi-key editors (gradient, palette, colour)
  bind as whole-editor **facets** that write through the node's own writer, so an
  instance edit is byte-identical to the in-node one by construction.
- Model-element pickers (attributes, neighbourhoods, mappings…) are bindable, and
  a nested macro's own controls can be **chained** up to the outer interface.
- Fixed: a macro boundary port switched to Flow refused connections — the handle
  remeasure signature must be the handle ids, not the bare port ids.

### Macros — imports carry their references
- `.gcamacro` export now bundles the **model elements** a macro's subgraph names
  (attributes, neighbourhoods, mappings, variables, indicators, sprites, palettes)
  plus any nested macro definitions, with per-element opt-out.
- Importing one opens a **resolution dialog** — Import as new / Remap to an
  existing element / Discard — rewriting every id, embedded key and edge handle,
  and re-deriving tag indices by name. Discard is exactly the old behaviour, so a
  pre-existing `.gcamacro` imports unchanged and opens no dialog.
- A `.gcamacro` **dropped anywhere on the app** now imports it (it previously fell
  through to the unsupported-file path).

### Geographic data
- **Esri ASCII grid (`.asc`)** import/export with a `georef` model record —
  multi-layer co-registered import, NODATA handling, exact round-trip.
- **GeoTIFF import** (band → attribute mapping with categorical code tables,
  nearest/average resampling, georef and CRS read), lazily loaded and excluded
  from the standalone viewer bundle.
- **GeoJSON vector import** — rasterize polygons / lines / points onto a cell
  attribute, or spawn agents from points, with a per-feature property value source.
- **In-app crop + resample**: a draggable crop box over a windowed GeoTIFF read
  (so a raster larger than the caps now opens) and resample-to-grid for both
  formats. QGIS is now needed only for reprojection.
- **Backdrop map** underlay drawn under the cells, georeference editing in
  Properties, and a world-coordinate hover readout.
- A **Geographic tools (GIS)** model setting gates all of the above out of sight
  for non-map models; any geographic import turns it on.
- Two **real-data sample models** — *Wildfire · Sierra Nevada* and *Urban Growth ·
  Recife* (Copernicus DEM, ESA WorldCover, OpenStreetMap roads), with Rule
  Descriptions documenting how to replicate or retarget them.
- **Reset can restore the model's saved board** (`resetRestoresBoard`): the ■
  button's menu always offers both actions, GIS imports capture their board as the
  initial state, and the Overseer follows the model's default.

### Simulator
- **CSV export** for the board and the agent population — the round-trip mirror of
  CSV import; both moved onto the transport bar's Save/Load State hover menus.
- **Capture review dialog** — a finished screenshot or recording is shown
  (preview, format, dimensions, size, frame count) before anything is written,
  with Save / Copy / Cancel; opening it pauses the simulation and closing it
  resumes only if the review paused it.
- **Brush icons** — one glyph vocabulary shared by the mode/shape buttons and the
  cursor, with the active brush's icon riding the footprint.
- **Presets** gain title-bar save / import / export icons plus export-current
  straight to a `.gcapreset`.
- **Double right-click** fits the view (2D) or resets the camera (3D).
- Glow's **Core** slider extends to -1, dissolving the solid body into pure halo.
- Fixes: Pull brush stops at a dead-zone ring instead of locking agents at the
  exact centre; cell inspect is gated off on grid-disabled models; 2D captures
  composite over an opaque backdrop, so glow halos no longer record
  over-saturated; `patchWebGPUCells` uploads only the written attributes,
  removing the stale-mirror revert on paint and cross-model paste.

### Sprites
- **Sprite-sheet gridding dialog** with ordered frame selection — pick which
  cells, in which order, form the animation, with a draggable first-cell
  rectangle and an optionally explicit cell size; sprite previews show the first
  animation frame rather than the whole sheet.
- **2D agent sprites render on the GPU worker paths** (direct render, render-only
  and the grid+agent composite), so sprite models are no longer confined to the
  CPU overlay.

### Nodes & agents
- **Logical Expression** — a free-text boolean formula over named inputs
  (`AND / OR / XOR / NOT`, parentheses) on all six compile surfaces, with a
  **comparison tier** (`< <= > >= == !=`) so `n > 2 AND NOT crowded` is one node.
- **Get Random** gains a `color` mode (multi-output R/G/B plus a composite Color
  port), and a new **Assert Active Output Mapping** flow node runs its branch only
  while the chosen viewer is showing — so visualization-only work costs nothing
  off screen.
- **Neighbour Density** takes an optional Radius (a fresh absolute-radius count,
  lowered to existing nodes), and models whose density nodes all carry one no
  longer pay the engine's dead neighbour scan.
- **Division**: a `conserve: area | volume` mode on Divide Agent (3D), and the
  Division Event now configures **both** daughters — each is told the other's id,
  and it can issue bond requests applied in the same generation.
- `myArea` is the agent's extent in the model's own dimension (πr² in 2D, the
  sphere surface 4πr² in 3D).

### Modeler
- **Dissolve Reroutes** on a multi-selection — remove several reroute dots at once
  while keeping the wiring.
- NodeExplorer no longer re-renders on every node-drag pointermove (measured
  15.0 → 7.1 ms median per drag tick at 400 nodes).
- The shipped **Gray-Scott** model was rewritten with Expression nodes — 45 nodes
  / 53 edges → 26 / 31 — bit-identically.

## [1.31.0] - 2026-08-12

Headlined by **Parameterized Input Mappings** — a Colour→Attribute mapping now
declares its own named, typed parameters instead of assuming R/G/B — plus a
sweep that consolidates the agent action verbs onto one "optional id, default
self" convention (retiring three redundant nodes with load migrations), agent
input-mapping **brushes** (Editor and Spawner kinds), 3D agent Glow in the
free-mode fast path, and a round of simulator/preset fixes. Additive
throughout: every shipped model stays byte-identical on all compile surfaces.

### Parameterized Input Mappings
- A C→A mapping declares **named parameters** (decimal / integer / binary / tag /
  colour), each becoming value ports on its event root, a type-adaptive widget in
  the brush panel, and an assignable row in the image-import dialog (map any
  parameter to an image channel, the luminance, or a constant). Legacy mappings
  resolve to the historical R/G/B triple byte-for-byte — no file migration.
- The parameter **editor** lives on the mapping (add / retype / reorder / bounded
  ranges with sliders / per-parameter defaults with one-click reset / tag values
  from an attribute or a typable inline list); deleting or retyping a parameter
  drops exactly its wires (never repoints), with badges naming any stale edge.
- **Agent input mappings** — paint agents through a C→A graph, with two brush
  kinds: **Editor** runs per covered agent (and can now spawn/kill around it),
  **Spawner** runs once per brush application with Brush X/Y/Radius ports so the
  graph places new agents itself. Both work in 2D + 3D on every agent target.
- Show Code documents the declared brush arguments instead of asserting `_r,_g,_b`.

### Agents — one targeting convention, fewer nodes
- **Kill Agent, Set Velocity and Set Target Radius** take an optional Agent id
  (unwired = self), so predation / knock-back / remote growth are one wire away.
- **Form Bond** and **Break Bond** name both ends via an optional Agent A port —
  third-party bond formation and cuts without the dedicated "Between" node.
- Retired **Form Bond Between**, **Set Agent Attribute (by ID)** and **Set Agents
  Attribute**: Form Bond and Set Attribute cover all their shapes (Set
  Attribute's Agent port takes an id or a whole id array). Legacy files are
  rewritten on load; emitted code is byte-identical.

### Simulator
- **Busy/progress overlay** for every multi-second operation — worker reinits,
  model/state/preset file loads, image + CSV imports, GIF encoding (now
  determinate) — including board restores on the live path, acked by the worker.
- **Preset fixes**: board-carrying presets restore correctly while the simulation
  is playing, capture and restore the agent population, and a structural preset
  loaded after a manual Resize now actually applies (it previously armed a
  restore no reinit ever consumed and was silently dropped).
- **Bond inspector** — click a bond line to view and edit its rest length,
  stiffness and bond attributes live (2D).
- **Recording**: GIF encoding writes delta frames (identical-frame merging +
  transparent-index deltas, decode-identical, chosen per frame by measurement)
  and a **capture resolution** selector (Auto / 480 / 720 / 1080 / Native) covers
  both WebM and GIF.
- **Show Code** now emits a port-ready model document — grid geometry, attribute
  tables, lookup-table contents, neighbourhood construction, driver skeleton and
  the compiled functions — complete enough to port a model by hand.
- **Agent brush panel** reorganised into User-defined / Built-in sections with a
  shared geometry block and stable, responsive parameter rows (sliders no longer
  collapse as values change).

### 3D
- **Agent Glow** — a dual-Kawase bloom over the agent layer, matched
  tap-for-tap in the worker's free-mode WGSL sphere pass so glowing models keep
  the no-readback fast path (the frame pin is gone).
- Scene wireframes are rasterized at one MSAA sample count on every render path,
  so the floor grid no longer changes brightness across the free/frame flip.

### Modeler & UI
- **Sprite Library** converted to the mappings panel's master-detail + reorder +
  drag-to-canvas shape.
- **Dissolve Reroute** — remove a reroute dot while keeping the wiring (context
  menu or double-click).
- Port labels read a halo behind them, so a wire running underneath no longer
  makes them illegible; the keyboard-shortcuts overlay no longer squeezes its
  description column; Overseer experiment charts re-measure on panel resize.

### PWA
- The whole model library is precached, so an installed app can open any library
  model fully offline; a new deploy shows an **update prompt** instead of never
  offering (or force-reloading) an update.

## [1.30.0] - 2026-08-09

A large release headlined by two milestones — a **Clarity & Simplification**
sweep that makes the engine legible (one Engine selector, a declared
reproducibility contract, a compatibility readout, a generation-pipeline panel,
fast-path diagnostics) and **Graph-Rewriting Automata**, a full agent-tier
rewriting layer (census → table → verb) with typed bond attributes, an atomic
structural request queue, and three flagship samples — plus deterministic
long-range charge, rule cadence, a reworked agent Glow, 3D copy/paste, and a
broad simulator/modeler polish pass. Additive throughout: the lattice (2D+3D,
all three compile targets) and every existing model stay byte-identical.

### Clarity & Simplification (C1–C11)
- **One Engine selector** — Auto / WebAssembly / WebGPU with Debug (JS) behind an
  Advanced reveal; Auto resolves the fastest engine that satisfies the model's
  declared reproducibility contract, and Show Code always displays the JS
  reference source.
- A **declared reproducibility contract** (Exact | Statistical) governs update
  mode and engine; a **Compatibility readout** and a **Generation Pipeline panel**
  in Properties explain, per layer and per engine, which engine runs and what each
  generation does — both copyable as plain text.
- **Fast-path diagnostics** in the simulator report which fast paths (GPU
  residency, sparse stepping, field bridge, direct render) actually engaged, with
  a generated engine-capability matrix in Help.
- **Archetype-first New Model** (a card chooser that seeds a coherent model),
  seeded engine draws so every simulation-semantic random is reproducible, a
  **presentational-geometry taint check** that labels layout physics that don't
  affect your rule, and profile-gated agent SoA fields with a Static integrator.
- **Deterministic Barnes–Hut GLOBAL charge** (a second, cutoff-free charge law) on
  all agent targets.

### Graph-Rewriting Automata (GRA)
- A **Neighbour State Census** node — the order-independent multiset of neighbour
  states a graph rule reads — lowered to existing nodes, so it runs on all three
  agent targets with zero per-target emit.
- **Bond attributes**: per-edge user state on JS, WASM and WebGPU, with a
  symmetric-by-construction store and Form-Bond initial-value ports.
- An **atomic structural request queue** with the degree-preserving **Rewire
  Bond**, third-party **Form Bond Between** and in-place **Transfer Bond** verbs,
  plus a declarative **division bond partition** and daughter-bond policy.
- **Graph indicators** (node/edge counts, degree stats, component count) as a live
  measurement layer, wired into the Overseer for rule-space sweeps.
- Flagship samples: **Cubic GRA**, **SDCA — Couplers and Decouplers**, and
  **Growing Graphs** (Paul Cousin's binary cubic GRA, ported from znah's demo with
  physics + slot-order fidelity).
- Sync agent update mode is now honoured on the **WebGPU** agent target.

### Agents
- **Set Agent Sprite** runs on WASM and WebGPU — the last agent-target node gap
  closes, so every agent node emits on all three targets.
- **Sense Hemifield** now outputs the agents on each side, not just the counts.
- The agent brush gains **Push / Pull** (a radial force with a magnitude-scaled
  cursor and Ctrl+drag two-axis retune) and drops the little-used Bond mode.
- **Rule cadence** — Get Generation + Periodic Step — and **layoutIterations** (run
  the force integrator N times per generation) join **long-range charge** for
  graph-layout control.

### Agent Glow
- Glow is reworked end to end: a **solid core** so agent colours never blow out,
  **CPU-overlay** rendering so bonded models (tissues, GRA) glow too, **screen
  blending** so dense cluster halos stop saturating, and **antialiased disc
  edges**.

### Simulator
- **Interruptible step batches** — a high Gens/Frame no longer costs you the UI;
  pause and speed changes land promptly.
- **One capture area** for screenshots and recordings, a **Copy** action on the
  screenshot, cursor + highlight rings optionally included in captures, WebM
  recordings that **play back at the speed recorded**, and simulation-scope
  capture that records the grid again on every GPU path.
- The canvas **re-sizes during a panel drag** instead of after the next
  interaction, an **enabled control always does something** (structurally inert
  ones are hidden), and informational toasts read as info, not warnings.
- 3D: bonds no longer draw in front of agents when zoomed out, the brush plane is
  occluded by cells in front of it, a **Blender-like gizmo** with numpad view keys,
  a view-anchored default key light, and opt-in **2D smooth scaling**.

### Modeler
- The **Expression node** draws its formula as typeset maths, leads with the
  rendered formula, is resizable, and hides its input-name editors until needed.
- **Get Random** gains intervals, distributions and a vector mode; the **Math** node
  gains Negate.
- **Copy and paste node graphs between browser tabs**, the minimap draws nodes in
  faded versions of their real colours and marks the viewport with a rectangle,
  the Modeler/Simulator mode tabs carry icons, **2D parametric neighbourhood
  generation**, and the Agent Output Mappings panel matches the CA-grid one.

### Library, Save & thumbnails
- The **Save dialog edits the model's title and authors**, not just the filename.
- Library cards gain a clickable tags row on the hover popover (which now survives
  the whole popover), an **authored creation date** (not the file's mtime), and
  **video/webm** model thumbnails.

### 3D copy/paste
- Cell and agent **copy / paste / cut work in 3D**, anchored on the brush plane.

### Fixes
- A pasted graph with dangling references now **errors instead of white-screening**.
- A canvas re-attach swaps the agent render pipelines atomically (no stale blink);
  3D agent wireframes depth-test against agents.
- **Get Indicator** can read graph + linked-total indicators; a rounded f32 max
  literal that killed every min/max shader is emitted representably; the reorder
  drag handle is legible in both themes.

## [1.29.0] - 2026-07-30

A big release headlined by **GPU-resident agent rendering** — agents-only and
decoupled grid+agents models now draw whole frames on the GPU, freeing the main
thread when nothing needs per-frame CPU state — alongside a **follow camera**,
**CSV import**, **streaming video recording**, and **binary Save As** in the
desktop build. Additive throughout: the lattice (2D+3D, all three compile
targets) and every existing model stay byte-identical.

### Agents — GPU-resident rendering
- A new render path lets the worker draw agents directly into a transferred
  canvas: **2D discs** (A1) and **snapshot-fed CPU targets** (A2), the
  **3D free-mode sphere render** (C), a **single-canvas grid+agents composite**
  at display resolution (E2), and **field-decoupled grid+agents residency** (D).
  While no feature needs per-frame agent state the free-running cost drops to a
  single blit; pausing, recording, inspecting, or brushing flip the readback back
  on automatically.
- A **unified GPUDevice** now serves every WebGPU runtime (E1), and a
  buffer-copy **field bridge** (E1b) keeps field-coupled Chemotaxis/Ant models
  resident. Agent **Output-Mapping colours** compile to a GPU pass (A1.5), and a
  decoupled grid+agents model on a WebGPU grid runs its agents on the GPU (M4).
- New **agent Glow** graphics option (WebGPU direct render).

### Agents — engine performance
- **PR7c GPU residency**: eligible models run whole frames on-GPU (GPU-built
  spatial hash + persistent SoA + one readback per frame) — ~29× on 50k Particle
  Life. The dead **density scan** is skipped when nothing reads it, per-thread
  WebGPU scratch is capped, sub-2px discs point-splat, and the render snapshot is
  Float32.
- Fixed the **"WebGPU wrong dynamics"** bug by serializing async step batches, and
  a resize no longer desyncs the agent compiler's baked dimensions.

### Simulator — follow camera + inspect
- **Follow mode**: a pinned agent inspector's ◎ toggle tracks that agent (2D+3D),
  driven by a critically-damped spring plus a filtered velocity feedforward that
  cancels tracking lag by construction — replacing the deadzone-edge ease.
- Agent inspectors are now **multi + draggable** with a Close-all; every open
  popover keeps its highlight ring, and rings follow their moving agent. Loading
  a model closes every inspect dialog.

### Simulator — CSV import
- A new **Import CSV** dialog brings tabular data into a running simulation:
  **Agents** (one row per agent, auto-mapped columns) or the **CA grid** (a line
  is a row, a field is a column). A **no-delimiter** mode reads ASCII-art boards
  where every character is a cell, with an editable char→value map. Zero compiler
  impact — verified across every compile target.

### Simulator — recording
- WebM recordings now **stream** (encode-as-you-go) instead of buffering raw
  frames, so long captures stay memory-bounded. Added **quality modes**
  (GOP-30 default), a **lossless capture policy** that throttles the sim instead
  of dropping frames, and a residue-based VP9 profile-1 guard.
- **Capture scope** selector (current view vs the whole simulation at a fit
  framing, zoom-independent) for both recording and screenshots.

### Simulator — vision cones & UX
- **Vision-cone display** for the FOV sensing nodes (Off / Inspected / All), with
  per-node cone colour and a hemifield-boids sample.
- **Simulator Instructions** (author-written usage notes), a preset **… menu**
  with Rename, **preset export/import** (.gcapreset), **drag-and-drop** files onto
  the app, and the capture controls moved off the transport bar to the canvas
  bottom-right.

### Nodes
- **Vector Op** gains **Rotate (2D)** and **Rotate Around Axis** (Rodrigues, 3D),
  lowered to scalar arithmetic so all three targets run them.

### Desktop build
- **Binary Save As** for the Tauri build — recordings, screenshots and every
  other download now write through a chunked native IPC (previously silently
  dropped by WebView2), with an honest cancel-vs-failure split.

### Models
- **Ant Necrophoresis** rebuilt as discrete and exactly mass-conserving.
- Library **compile-target policy**: WebGPU where the gates accept it, else WASM;
  Kelp War ships on the WebGPU grid target.

### Fixes
- Fixed agent value placement (branch scope and RNG draw order) so the JS and
  WASM agent targets stay bit-identical.
- A panel resize no longer shows a frozen, outdated frame under direct render.
- Vision cones drew as circles because the snapshot wasn't shipping velocity; the
  Instructions pill is hidden in the standalone viewer; capture-popover text
  rendered literal escape codes.
- Plus a wide **quick-wins batch**: Math floor/ceil/round ops, lookup-table
  Randomize Min, per-agent sprite alpha, reroute default names, collapsible
  Properties sections, transport FPS/G-F popups, a 2D axes indicator, and more.

## [1.28.0] - 2026-07-22

Headlined by **Particle Life** — two new library samples plus the matrix-play
editing UX that makes interaction tables fun to tinker with — alongside a faster
2D agent renderer and a handful of fixes. Additive throughout: the lattice
(2D+3D, all three compile targets) and every existing model stay byte-identical.

### Particle Life
- Two new library samples, **Particle Life** and **Particle Life 3D**, built from
  one parameterized generator and faithful to the classic force law: a per-pair
  repulsion core, a tent-shaped attraction band, and three asymmetric
  species×species tables (rules / attractMin / attractMax). Agents-only, torus,
  graph-side friction, with live sliders for particle count, force factor, repel,
  friction and query radius, plus four named matrix presets.

### Lookup tables — matrix play
- Float tables now open in a **matrix view**: a diverging red/cyan grid you can
  drag-adjust per cell, click or Ctrl-click to select, and nudge with a shared
  slider (one cell, a selection, or the whole matrix). Available in both the
  Attributes panel and the simulator's live Model Attributes section.
- Square tables gain a **Fill pattern** catalogue (snake, rock-paper-scissors,
  chains, bipartite, hubs, shells, swirl, dimers, triad flocks, symmetric and
  uniform random) plus Zero / Symmetrize / Transpose / Negate / Mutate.
- **Randomize** accepts a signed range, so a rules matrix can roll uniformly in
  −1..1. Omitting the range reproduces the previous (0,1) draw bit-for-bit.
- Lookup-table axes and value-tag sources can now bind **agent** tag attributes,
  not just cell/model ones — with rename, reorder and removal cascades.

### Agents — rendering
- Fully opaque agent discs now render through a **batched path** that groups by
  colour and radius, roughly 2.5–3× cheaper to draw at several thousand agents.
  Any translucent agent falls back to the exact per-agent path.
- New **Outlines** toggle (default off) controls the dark disc contour in 2D and a
  matching silhouette rim on the 3D sphere impostors.

### Fixes
- Two latent JS-target agent parity bugs, both surfaced by Particle Life: the
  agent graph never ran the lookup-table geometry pre-resolve (so Table Lookup
  read the wrong cells of any multi-column table on JS), and Get Agent Offset's
  Distance used `Math.hypot` where WASM used a squared-sum sqrt, diverging by
  ULPs. Get Curvature carried the same hypot pattern and is fixed alongside, with
  a permanent parity synthetic.
- The lookup-table Fill-pattern select rendered with invisible, clipped text, and
  the Randomize row no longer breaks its label/field pairs across lines.
- The standalone export viewer's reopen button is now labelled **ⓘ Info**.

## [1.27.0] - 2026-07-17

A large release headlined by the **Overseer** — a third graph for experiment
orchestration — plus **N-dimensional lookup tables**, a **large-grid stepping**
optimization that unlocks 300³ models, authorable **RGBA alpha** through the whole
colour chain, a much richer **3D viewport**, and a self-contained **standalone
`.html` export**. Additive and gated throughout: the lattice (2D+3D, all three
compile targets) and every existing model stay byte-identical.

### Overseer — experiment orchestration (the third graph)
- A new opt-in **Overseer** graph authors experiment protocols AROUND the
  simulation — replicate statistics (N seeded runs → mean ± σ), parameter sweeps,
  run-until-stop protocols, and capture — as an async main-thread driver that
  commands the sim worker through the existing message protocol, so the CA keeps
  running on whichever compile target the model selects. Fully hidden when off.
- 20 experiment nodes (run control, measurement, data/stats, capture), a
  reqId-correlated runtime, and an **Overseer Experiments** simulator panel with a
  live Journal, Series table, scalar-series **histograms**, **spatial aggregate
  charts** (per-bin mean ± σ chromatograms), and CSV/JSON export.
- Ships the **GoL Replicate Statistics** tutorial sample and a built-in
  Chromatography replicate experiment (the paper's Fig. 3 as an ensemble average).
- `setRngSeed` is now a first-class worker message that reaches the WASM RNG cell
  and the WebGPU per-cell PCG streams, so seeded experiments are bit-reproducible on
  JS/WASM and statistically reproducible on WebGPU.

### N-Dimensional Lookup Tables + the Accretor
- Lookup tables generalise from 2 axes to **1–6 axes** (with an integer-range axis
  kind) plus a **seeded Randomize** fill — all lowered to one flat dense read, so
  every compile surface runs multi-axis tables with no new runtime machinery. Custom
  axis labels and a selectable value type (bool/integer/float/tag) are authorable.
- New **Accretor** sample — a 300³ 3D accretion automaton whose rule is a 4-axis
  table — with random and mirror-symmetric seeding and an Overseer Rule Explorer.
- The Overseer **Randomize Table** node re-rolls a table's values at runtime for
  automated rule-space search.

### Large grids — Skip Isolated Empty Cells
- Opt-in **Skip Isolated Empty Cells** turns the O(total cells) step into
  O(active cells) — only cells within range of a non-empty cell run the rule — and
  replaces the multi-GB precomputed neighbour tables with inline neighbour
  computation (JS + WASM). Off by default → every model byte-identical.
- With incremental linked-indicator maintenance and batch-tail scan deferral, the
  Accretor runs at **300³ (27M cells)** — inits in ~1.9 s and steps interactively —
  where the full loop was impractical. A live "N active" stat shows the saving.

### RGBA colours (authorable alpha)
- Alpha now flows end-to-end from every colour producer to the colour buffer on all
  five compilers (JS/WASM/WebGPU × cell + agent), 2D + 3D: a colour model-attribute
  alpha slot, an `a` output on Color Scale / Categorical Color / Colour Constant
  (gated so opaque palettes stay byte-identical), and alpha-aware linked Output
  Mappings.
- One shared **ColorField** picker (checkerboard swatch + alpha slider, portalled
  out of the transformed canvas) replaces seven bespoke pickers; the gradient
  editors no longer drop alpha.

### 3D viewport
- **Agent metaballs** — fused implicit-surface agent rendering (3D raymarch + a 2D
  gooey filter), with per-voxel translucency inherited from local agents.
- **Global lighting** — opt-in cast shadows (shadow map) + occupancy ambient
  occlusion, plus library/viewport lighting controls and a cell-gaps toggle.
- **Auto-zoom** — a one-way dolly companion to auto-orbit (stops at the distance
  limit) for unattended recordings.
- Occlusion culling (cube backfaces + buried voxels), 3D agent Glue/Cut/Bond with a
  brush-outline cursor and Alt-scroll mode cycle, axis dimension labels, and a fix
  for voxel cell-index corruption past 2²⁴ (~16.7M) cells.

### Standalone export + sharing
- **Export standalone simulation…** bundles the simulator + one model into a single
  self-contained `.html` that runs offline from a bare `file://` — with a welcome
  modal, Open Graph / Twitter link-preview tags, and a human-readable banner so
  chat attachments preview as a title card instead of minified code.

### Modeler + VPL
- **Get Grid Dimensions** — a universal node exposing the world's Width / Height /
  Depth (plus optional Center X/Y/Z = ⌊size/2⌋) on both the Cells and Agents graphs,
  so a rule can be written independently of the grid size.
- **Grid Init Event** — global once-per-Reset procedural seeding (loop + Set Cell at
  Position), the free-form counterpart to the per-cell Init Event.
- **Loop node** gains an **Index** output (the 0-based counter) and a **Range mode**
  (From..To inclusive) on all compile surfaces.
- **Multi-attribute slots** on Get/Set Attribute (read/write N attributes through one
  node) and **cross-agent writes** — Apply Force To Agent(s) (commutative, race-free)
  plus a sync-mode overwrite gate.
- Agent-graph node labels de-noised (`agentLabel`), field-bridge nodes marked, and
  Set/Set-Agents Attribute widgets adapt to the picked attribute's type.

### Simulator + library
- A canvas-toolbar **Inspect toggle** (plain-click inspects cells/agents, 2D + 3D)
  with inspect-mode drag sweeps; a **Bonds** display toggle in the Layers panel;
  indicator header controls visible from load with a spatial-chart Lines/Bars toggle.
- Library browse tools — topology filters, roomier cards, a two-pane hover preview,
  and 3D/Agents mode badges that act like tags.
- Fixes: parameter-only presets no longer resize the grid or overwrite the model's
  default dimensions; constant-width agent contours; the tag lookup-table Randomize
  "Max" now round-trips and the Simulator table editor stops resetting it to 1; the
  Chromatography sample restored to its hand-organized layout with only the Overseer
  layer added; the PWA no longer self-reloads mid-session (deferred `'prompt'` SW
  update); and a batch of agent/3D fixes (depth option, cursor overlay layer,
  cross-model leak, save-dialog memory, agent slot hygiene).

## [1.26.1] - 2026-07-08

The Agent Capability Profiles milestone plus a large agent-platform push: opt-in
capability modules, a stored vector attribute type, unified spawning, directional
sensing, real positional collision, 3D agent sprites, and agent Stop Events on
every target. Additive and gated throughout — the lattice (2D+3D, all three
compile targets) and every non-agent model stay byte-identical.

### Agent Capability Profiles
- Agents are now composed from opt-in capability modules (Motion, Body, Collision,
  Bonds, Growth, Division, Lifespan, Sensing, Orientation, Field coupling,
  Appearance) via 7 presets (Particle, Boids, Vivarium, Morphogenesis, Social
  Graph, CA-on-Agents). The editor surface — palette nodes, Behaviour-Step ports,
  Edit-panel rows, inspector fields — shows only the capabilities a model uses, so
  a social-graph author never sees morphogenesis nodes. Legacy files infer their
  profile from usage and stay byte-identical.
- The physics capabilities now drive the ENGINE, not just the palette: Collision
  (Off / Soft-sphere / Positional), Bonds (Off / Data / Physics), and Growth each
  gate real behaviour on all three targets — fixing "false choice" controls (e.g.
  a positional-collision gas whose agents passed through each other).
- Real **Positional (hard) collision** — a rigid no-overlap position-projection
  constraint (billiard-ball), distinct from the springy soft-sphere force; a
  target-independent CPU post-step, bit-identical on JS/WASM and statistical on WebGPU.
- New Lifespan **Get Age** node.

### Agents — sensing, spawning, orientation
- **Directional sensing**: Get Agents In View (a heading-relative vision cone) and
  Sense Hemifield (the Braitenberg Left/Right split of that cone — steer by
  Left − Right). All three targets, 2D + 3D.
- **Unified spawning**: Create Agent → set-by-handle → Add Agent To World now works
  in BOTH the Agent Init Event AND the Behaviour Step (spawn during the run — e.g.
  a bird lays an egg), with full instance control, on JS / WASM / WebGPU. Replaces
  the earlier request-based Spawn Agent / Spawn Event idiom.
- **Stored vector attribute type** for cell + agent attributes and Local Variables
  (2D/3D), lowered to scalar-float components so every target runs it natively
  (own / neighbour / by-id reads + writes + move); the FOV nodes can steer by a
  stored **Facing** vector attribute (the Orientation capability).

### Agents — 3D sprites + Stop Events
- **3D agent sprites**: sprite-agents render as camera-facing textured billboards
  in the voxel view (a texture-array atlas, per-agent frame / rotation / aspect /
  scale), closing the last 3D-renderer gap. Non-sprite models are byte-identical.
- **Agent Stop Event** now fires on the WASM and WebGPU agent behaviour (was
  JS-only), with correct ordering across the cell + agent steps in every batch loop.

### Simulator
- The Agent Brush panel now sits ABOVE the Indicators (like the CA-grid brush),
  with a shared draggable splitter between them and a sensible default height so
  the indicators stay visible — fixing a layout where the indicators dominated the
  panel and the brush was unreachable with no resize.
- The agent brush Single/Area scope is now DERIVED from the brush size (radius 0 =
  Single, > 0 = Area) with a live badge next to the size, replacing the toggle; the
  Shape + size rows moved above the mode buttons.

### Modeler
- Macro-availability gate: a macro whose internals can't run on the active graph (a
  lattice macro on the Agents graph, or a bond-graph macro on Cells) is hidden from
  the palette.
- Set / Set-Agents Agent Attribute adapt their inline value widget to the picked
  attribute's type (bool → select, tag → named options, number).
- Design-time badge for the Init-Event footgun: an agent node that reads agent
  state placed in the Agent Init Event (where it would crash) is flagged, guiding
  spawn-and-configure-by-handle instead.

### Fixes
- Two adversarial-review rounds hardened the agent work: the init-footgun badge was
  corrected (every by-id agent reader is unconditionally invalid in the Init Event —
  `highWater`/`_alive` aren't in the init ABI) and Set Agents Attribute relaxed to
  match its sibling setters; an agents-only project macro now reaches the palette; a
  scaled sprite's pick region and a shared stop-flag clear were fixed.
- Vector-attribute adversarial fixes (guard gaps, UI validation, array-kind reset).
- Capability / bonding reconciliation with the legacy checkboxes; a full reinit when
  the effective bond stride changes.

### CI / tooling
- Changelog-driven GitHub Release notes; `/updateversion` auto-generates the
  CHANGELOG section, supports a `commit` flag, and prints a ready-to-paste PR message.

## [1.25.0] - 2026-07-06

Agent & CA-grid UX batch. Additive and gated throughout — the lattice (2D+3D,
all three compile targets) and every untouched model are byte-identical.

### Agents — brush parity (2D + 3D)
- Full agent brush matching the CA-grid brush: shapes (rect/circle/ring/line,
  volumetric in 3D), Single/Area scope, and modes Add/Remove/Move/Edit/Glue/Cut/Bond.
  Edit reuses the manual-value panel plus geometry rows; `paintAgents` gains an
  optional `geom`.
- Affected-agent highlighting under area brushes, a visible Bond scan-radius
  cursor, brush-cursor visibility parity (with a "Show brush cursor" toggle), and
  an agents-only 2D environment background.
- Topology-aware Layers/brush target; the brush honours the environment bounds
  (no acting or cursor in the letterbox when infinity is off).
- Perf: rAF-coalesced cursor redraws (skipped while playing); a main-area click
  restores keyboard focus so transport shortcuts work.

### Agents — sprites
- Agent sprites: rotation (per-sprite default direction, orient-to-velocity,
  per-agent angle/vector via Set Agent Sprite), scale override, chroma-key
  (pick-from-image), image sequences, and sprite sheets. Set Agent Sprite is now a
  by-id setter (safe no-op in the Init Event).
- Recording fixes: persistent post-recording slowdown (display/blit-source canvas
  de-opt) and stale-trail / stale-agent-on-load artifacts.

### Simulator
- Map Image to Cells dialog (replaces Open-Image): region box + cell-reference
  alignment, zoom/pan viewport, resize-grid vs paste-centered, optional
  manual-input mapping, and Ctrl+V paste. 2D-only.
- Presets: drag-to-reorder and duplicate. Duplicate buttons for
  attributes/variables/mappings/indicators (cell + agent). Indicators: a
  Clear-chart button and a selectable time-axis Window (always bounded, at most
  5000 samples per series).

### Lookup Tables
- User-editable custom row/column labels (kept unique — no ghost columns) and a
  selectable value type (Binary checkbox / Integer / Float / Tag, with tag values
  from an existing attribute). Enables a Golly-style Born/Survive sample with no
  placeholder tag attributes.

### Modeler UX
- Cleaner CA-grid vs Agents separation: Neighborhoods tab elided for agents-only
  models, Mappings panel grouped by topology, all event-root nodes rendered white.
- Graph-aware tag / own-attribute resolution for universal nodes on the Agents
  graph (agent attrs + agent-accessible cell fields), fixing empty tag dropdowns
  and missing value widgets.
- Field-bridge nodes (sampleField/fieldGradient/readCellsUnder/affectCellsUnder/
  secreteToField) gained config UI so field logic is buildable in the modeler.
- Dropped the Randomize action; per-model save defaults.

### Fixes
- Hardened screenshot capture and fixed an agent-WebGPU `GPUDevice` leak
  (load-lifecycle audit).
- Docs sweep (CLAUDE.md batch section, README, in-app Help) and library-model
  updates, including a Game of Life "bumblebee" initial state.
