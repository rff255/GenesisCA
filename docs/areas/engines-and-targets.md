# Engine selection, target diagnosis & the reproducibility contract

> Area doc for **GenesisCA**. The Auto/WASM/WebGPU selector, resolveEngines, the compatibility readout, the generation-pipeline panel, fast-path diagnostics, the Exact|Statistical contract, geometry taint. Read when a model runs on an unexpected target or a gate rejects something.
>
> **Also read** — a change here usually reaches [`compiler-core.md`](compiler-core.md) · [`agent-compilers.md`](agent-compilers.md) · [`agent-render.md`](agent-render.md) · [`simulation-engine.md`](simulation-engine.md) · [`rule-trace.md`](rule-trace.md).
>
> ⚠ **Rule Trace is target-INDEPENDENT and has no verdict here.** The trace is a re-evaluation of one
> element's rule by a trace build of the JS reference compile, run in the worker beside the engines
> rather than inside them, so it reads identically on JS, WASM and WebGPU and neither resolves nor
> rejects a target. The one engine-dependent consequence is a **cost**, not a verdict: under the WebGPU
> grid target and under GPU-resident agents each trace goes through the existing readback one-shots, and
> an armed breakpoint session (the every-generation cadence) drops GPU-resident agents to the
> per-generation path. See [`rule-trace.md`](rule-trace.md).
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

- Target Compatibility readout + resolved-config annotations (C1 — branch `GRA`)
- Generation Pipeline panel (C2 — branch `GRA`)
- Fast-path diagnostics + generated capability docs (C3 — branch `GRA`)
- One Engine selector: `auto | wasm | webgpu` (+ Debug JS) (C4 — branch `GRA`)
- The declared reproducibility contract: `Exact | Statistical` (C5 — branch `GRA`)
- Schema hygiene + update-mode vocabulary + loud fallbacks (C6 — branch `GRA`)
- Archetype-first New Model (P6) + determinism (P7) (C7 — branch `GRA`)
- Presentational geometry: the taint check + the pipeline label (C8 — branch `GRA`)
- Library compile-target policy: WebGPU where supported, else WASM (2026-07-27)

---

## Target Compatibility readout + resolved-config annotations (C1 — branch `GRA`)

Phase C1 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C1, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P2** + the **P4 core**; plan + mockup [docs/PLAN_CLARITY_C1.md](docs/PLAN_CLARITY_C1.md)/`.html`). **READ-ONLY — zero behaviour change** (`check-compile-identity`: 29 models byte-identical on every surface; the only worker edit is an import swap to shared helpers computing the same numbers).

### The doctrine — four limitation classes, three principles
Every restriction is one of four classes, and the reasons the UI shows carry the class as a tag: **S** semantics (the engine's execution model cannot express it — a blocker), **R** reproducibility (runs, not bit-reproducibly — a note), **F** fast path (runs identically; only ms/generation differ — never an error), **C** capacity (a resource bound, stated WITH its number — a blocker). They derive from three sentences: (1) **sequential vs parallel** — CPU engines run both, the GPU runs only parallel; (2) **CPU is exact, GPU is statistical**; (3) **speed paths are eligibility, not correctness**. The motivating misread this fixes: *"bonds prevent WebGPU"* is FALSE — bonds forfeit GPU **residency** (class F) and `Graph Metrics - Growth Sweep` ships on WASM for **sweep reproducibility** (class R). Two invisible facts reading as one wall.

### `diagnoseTargets(model)` ([src/model/targetDiagnosis.ts](src/model/targetDiagnosis.ts), pure)
Per layer (grid / agents) × per engine (js / wasm / webgpu) a verdict `{ ok, blockers: Reason[], notes: Reason[] }` + the layer's `requested` / `resolved` / `demotionReason`. **THE RULE: every VERDICT is produced by the function that ENFORCES it** — `detectWebGPUIncompatibilities` / `detectWebGPUModelIncompatibilities` / `detectWasmIncompatibilities` (grid), `isAgentGraphWasmSupported` / `isAgentGraphWebGPUSupported` / `agentTargetOf` (agents), `residencyModelBlockers` (the class-F note), `resolveMaxBonds`. This module NEVER re-implements a gate, so the readout cannot drift.
- **A gate that only answers for the CURRENTLY-selected target is asked HYPOTHETICALLY** via a shallow probe clone with that target selected (`{...model, properties:{...properties, useWebGPU:true}}`) — the honest way to answer "could I use WebGPU?" without duplicating its logic. `detectWebGPUModelIncompatibilities` early-outs on `!useWebGPU`, so without the probe the readout would say "no problem" for every non-WebGPU model.
- **REASON TEXTS are a diagnostic layer ON TOP of the verdict.** The agent gates return a bare boolean, so when one says no the module explains it by reading the gate's OWN tables (`AGENT_WASM_SUPPORTED_TYPES` / `AGENT_WEBGPU_SUPPORTED_TYPES`, `AGENT_NEARBY_SCRATCH_SLOTS` = 4, `AGENT_WEBGPU_NEARBY_SLOTS` = 6) plus exact detectors for the documented op-level fundamentals (toggle/next/previous indicators, a cross-agent overwrite aimed at a WIRED non-spawn id — mirroring the gate's own 4 node types / port names / Create-Agent exemption), and falls back to a generic honest sentence otherwise. **A reason can at worst be unhelpfully generic — never wrong about ✓/✗**, because the verdict never depends on it. Swept: all 29 library models satisfy `verdict ⇔ blocker` consistency.
- **Behaviour-SCOPED walks matter** (`walkAgentBehaviourNodes` / `behaviourReachedIds` — flow edges OUT of a reached node + value edges INTO it, exactly the compilers' `behaviourReachableNodeIds`): `divisionEvent` / `agentInit` / `agentOutputMapping` are compiled separately on the CPU on EVERY engine, so a Create Agent in the **Init Event** must NOT read as a residency blocker — **Particle Life spawns its whole population there and IS resident**. Whole-graph scans got this wrong (and named `agentInit` as an unsupported node type on Ant Necrophoresis). The FIELD term stays whole-graph, matching the worker's `agentUsesField`. Following value edges OUTWARD would be wrong too — a value producer shared with the Division Event would drag that CPU-only subtree in.
- All walks are **macro-aware** (the compilers flatten macros up front), and `LOWERED_AWAY` excludes the pre-compile lowering sources (census / periodic step / composites / …) so a lowered node is never reported as unsupported.

### `residencyModelBlockers` ([src/model/agentResidency.ts](src/model/agentResidency.ts)) — the shared residency terms
`agentResidentEligible()` mixed RUNTIME terms (`rt.ready`, the resolved target, `simulateAgents`) with MODEL-derivable ones. The model half moved here and **the worker CALLS it** (`sim.worker.ts` keeps only its runtime terms), so the engine's decision and the explanation the user reads are ONE predicate — the `resolveMaxBonds` single-source discipline; the main thread never imports the worker. Blockers are ordered most-fundamental-first (structural rewriting → bonds → field → sync attrs → positional → growth → spawn/stop/indicators) so a surface showing only the first reason shows the most explanatory one.
- **`ResidencyGraphFacts.bondSlots` is passed IN, not re-derived**: the worker passes its store's real `s.maxBonds` (what was actually allocated), the UI passes the prediction `resolveMaxBonds(cfg)` — the same number by construction (`createAgentStore` calls that resolver), but the worker reports the allocation it HOLDS so a live config edit that has not yet re-allocated can never make engine and readout disagree.

A measurement for the rules is such a term too: a generation that needs one (`ruleUse(model)`) cannot be one of many in a single submit. So is an indicator that counts agents and is read by a rule, or watched and summed over the generations (`agentsCounted`; both the worker and `targetDiagnosis.ts` state it). The costs, engine by engine: [`state-machines.md`](state-machines.md) § *What it costs*.

### `effectiveAgentDt(cfg)` ([centerBased.ts](src/model/centerBased.ts)) — the Δt clamp, explained
The Mathias-2020 bound `Δt ← min(Δt_user, 0.2/μ_eff)`, `μ_eff = μ_R + λ`, extracted verbatim from the worker's `clampAgentDt` (which now calls it — same operands, same order, byte-identical engine) and returning `{ requested, dt, muEff, bound, clamped }`. `clamped` is true only when the bound actually REDUCES the value, so a model sitting exactly on the bound reads as unclamped. **Most agent models ARE clamped and never said so** — e.g. Growing Tissue runs 0.0625, not the 0.1 the panel showed (μ_eff = 3.2); Chemotaxis 0.125 from 0.25.

### UI surfaces
- **Properties → Diagnostics → Compatibility** (`CompatibilityBlock`, now in [PropertiesDiagnosticsTab.tsx](src/modeler/panels/PropertiesDiagnosticsTab.tsx) — it started life in PropertiesPanelContent directly under Execution) — its OWN collapsible `Section id="compatibility"`, a read-only readout kept apart from the settings tabs. Per layer: the requested→resolved line + one row per engine (✓/✗, "running" marker, class-tagged reasons) + a doctrine footer. Memoised on `model` (the agent gates flatten the agent graph).
- **Effective Δt** — an amber `→ effective Δt … — clamped from … (μ_eff = …)` line under the Time Step row, plus the bound stated when it is NOT binding.
- **Simulator chip** — amber for EVERY `resolved ≠ requested` state (previously only a failed WebGPU *device*; a compile-gate demotion reached the console only), with a `⚠` suffix and the classified reason in the tooltip.
- **⧉ Copy** — see "Copying the readouts" below (shared with C2).

### Copying the readouts (Compatibility + the list of the generation)
Both sections are report text users paste into bug reports and chats, so each `CollapsibleSection` header carries a **`⧉ Copy`** button (`CopyButton` + the new optional `action` slot on `CollapsibleSection`) that renders the WHOLE section as plain text.
- **THE ROOT CAUSE WAS NOT A `user-select: none`.** Audited live: the ONLY `user-select:none` in the Properties panel is on the click-to-toggle section TITLE rows (+ their chevrons + the Execution "Advanced" toggle) — every readout body computed `user-select: auto` and was already selectable. What made copying impractical is the LAYOUT: each block is a dense stack of flex rows whose ✓/✗ marks, `S`/`R`/`F`/`C` class tags, tempo chips and row indices interleave with the prose, so a hand-drag yields `…rules.⏎✓⏎WebGPU⏎running⏎R⏎Statistical parity…` in a ~300 px column that has to autoscroll. `styles.selectableText` (`user-select: text` + a text cursor) is pinned on the two block roots anyway — explicit intent, an advertised affordance, and insulation from any future inherited `none`. It is scoped to READOUT bodies only; the title rows stay unselectable because they are pure toggles, and no control/slider/reorder-handle region is touched.
- **`compatibilityToText(model)` / `pipelineToText(model)` live directly beside the components they mirror** and are built from the SAME `diagnoseTargets` / `analyzeGeometryTaint` / `describeGenerationPipeline` / `describePipelineGroups` results — **never by scraping the DOM** (a scrape drifts the moment a chip moves). `getText` is called ONLY on click, so the macro-aware, gate-calling derivations cost nothing per render (no second `useMemo` beside the block's).
- **The button sits INSIDE the click-to-toggle header, so its `onClick` MUST `stopPropagation`** or copying collapses the section. `navigator.clipboard.writeText` needs a secure context AND a focused document; a rejection falls back to a hidden-textarea `execCommand('copy')`, and the label flashes `✓ Copied` / `✗ Failed` for 1.5 s (timer cleared on unmount).
- Styling follows the `.dragHandle` lesson recorded below: the glyph takes `--color-text-tertiary` (NOT `--color-text-muted`, which collapses on both shipped panel surfaces) and the outline the canonical `--color-widget-border`.
- **Verification gotcha:** in an OCCLUDED Browser pane `document.hasFocus()` is false, so `navigator.clipboard.writeText` rejects with `NotAllowedError` (the fail branch is verifiable for real; the success branch needs a resolving stub), and `getComputedStyle` on DESCENDANTS returns a frozen pre-HMR snapshot — read the live `document.styleSheets` rule TEXT instead of a computed colour when checking theme reactivity.

### Gotchas
- `NodeConfig` lives in [modeler/vpl/types.ts](src/modeler/vpl/types.ts), NOT `model/types.ts` (the per-node config record vs the model schema).
- `detectWasmModelIncompatibilities` is DEPRECATED (it wraps the obsolete `detectAgentTargetRestriction`, which keys off the GRID flags and would falsely block every agent model) — the readout deliberately does NOT call it; it calls the live per-node `detectWasmIncompatibilities` so a future WASM-only gap surfaces with no edit here.

---

## Generation Pipeline panel (C2 — branch `GRA`)

Phase C2 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C2, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P3** + its tempo tags from Appendix A; plan + mockup [docs/PLAN_CLARITY_C2.md](docs/PLAN_CLARITY_C2.md)/`.html`). **READ-ONLY — zero behaviour change**: one new pure module + one Properties section + one harness; nothing in the engine, the compilers or the worker was touched (`check-compile-identity`: 29 models byte-identical on every surface).

**The gap it closes** (proposal §1.3): the CA-grid contract is legible — *the graph is the rule; the engine double-buffers and runs the colour pass.* The AGENT generation is ~20 interleaved phases, only two or three of which are the user's graphs, and NOTHING showed that sequence, which phases were active for their model, or which resolved values each phase reads. The capability work had already made the GATING real; what was missing was making the PIPELINE visible.

### `describeGenerationPipeline(model)` ([src/model/generationPipeline.ts](src/model/generationPipeline.ts), pure)
Returns `PipelinePhase[]` in the order of the engine. `describePipelineGroups(model)` gives the heads of the two groups, `integrationFormula(cfg)` how agents move.
- **Three states.** `on`; `idle`: it is there and does nothing now (a value by hand leaves it out, a strength is 0, nothing is connected to the event); `off`: the model does not have it. A phase that is not `on` has its `why` as data, and `whyText` in [ruleNames.ts](src/model/ruleNames.ts) is the ONE place with the words. `reasons` says what a phase is there for: nodes, arrows, physics.
- **Where on and idle come from**: the rules that run ([ruleScan.ts](src/model/ruleScan.ts)), what the settings follow from (`agentSettings`), and `withoutEffect` and `lowNumbers` in [agentEffects.ts](src/model/agentEffects.ts), which Properties › Agents asks too. Never a second truth here. A loose node switches nothing on.
- **`ruleEvents(model, rules)`** finds the events, whether something is connected to them, and every diagram they run, also through macros and other diagrams. The graphs *when divided* belong only to a Division Event. `PHASE_OF_EVENT` says which phase runs an event; a new event node needs a row there, or the test fails.
- **THE GROUP `forces` HOLDS WHAT IS DONE AGAIN IN EACH ROUND, and nothing else.** Counting neighbors is in it: each round counts anew, and rules read the last count. Growth is not: every round adds `growthRate / rounds`, so a generation adds one amount whatever the rounds. Age is not: the extra ones are taken back after the loop. Hard collision comes after the loop. Under Static there is one round.
- **Agents come before cells**, because a cell answers in the same generation to what an agent left there.
- `step` names the step that a phase which only keeps the books belongs to (forget the forces, take over the attributes, …).
- It says what the model ASKS FOR. Whether a shortcut was taken in a run is what the diagnostics of the Simulator say (next section).

### UI + Help
- **The Pipeline tab** over the graph shows it (→ `modeler-ui.md`, *The Pipeline tab*). Properties › Diagnostics has a link to it, and **⧉ Copy**: `pipelineToText` in [PropertiesDiagnosticsTab.tsx](src/modeler/panels/PropertiesDiagnosticsTab.tsx) gives every phase as text, also those that the tab tells inside another step.
- **[pipelineSteps.ts](src/model/pipelineSteps.ts)** says how the tab shows the list, without React: `pipelineParts` gives each step its part of the page in the order of the list, `ABOUT` says what each step does, `wayOut` what to do about a `why`, `stepOfSetting` which step has a setting of the agents. ⚠ A new phase needs its sentence in `ABOUT`, and a new kind of `why` its way out; the test asks for both, in each included model too.
- **Names of nodes**: some are called otherwise in the rules of the agents, so `nodeName(type, rules)` wants to know whose rules it is about. A `why` about the cells says `rules: 'cells'`, and so does the place of a node in their rules.
- `short` is the one fact beside a title, `detail` the rest. An event that runs now and then says so in `short`, unless there are several: then each is listed with its own.
- **The Help's table of the steps of a generation** (`src/help/topics/reference.tsx`) calls **the same function** over a model with everything in it. There is deliberately **NO hand-written duplicate table** — the runbook forbids one, and a duplicate is how the earlier docs drift happened.

### Tests
[test-generation-pipeline.mjs](scripts/test-generation-pipeline.mjs): one model for each thing the list can say wrong, the order against the SOURCE of the worker (also what is inside the loop of the rounds), every event of the node menu, and which diagrams an event runs. [verify-agent-effects.mjs](scripts/verify-agent-effects.mjs) holds the states against runs of the engine: without a step that is `on` a run is another one, without an `idle` one it is the same. Both with source-mutation controls. Run both after a change of the list, of what it reads, or of the loops of the worker.

---

## Fast-path diagnostics + generated capability docs (C3 — branch `GRA`)

Phase C3 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C3, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P4**-rest + **P8**; plan + mockup [docs/PLAN_CLARITY_C3.md](docs/PLAN_CLARITY_C3.md)/`.html`). **Zero simulation-behaviour change** — the worker edits are array pushes, one counter and one new message case; `check-compile-identity`: 29 models byte-identical on every surface.

**The gap it closes.** C1 made Classes S/R/C inspectable before running and C2 made the generation shape inspectable; both describe what the model ASKS FOR. **Class F — fast-path eligibility — was still folklore**: whether GPU residency / sparse stepping / the E1b field bridge / direct render engaged is decided by ~8-term runtime predicates inside the worker, whose only observers were DEV probes (`__e1bCounters`, `sieActive`, `agentRenderStatus`). And when a fast path degraded AT RUNTIME the evidence was a transient banner or a console line. **C2 describes what the model asks for; C3 reports what actually engaged — they are a pair.**

### `getDiagnostics` — a SUPPORTED worker message (not a `__`-prefixed probe)
Request/reply `getDiagnostics` → `diagnostics`, sent when the popover opens plus a 700 ms poll while it stays open — **ON DEMAND ONLY, never per step**. Every field is read from state the worker ALREADY maintains: `agentResidentEligible()`, `sieParamsPresent`/`activeSet`, `agentFieldBridgeGpuEligible()` + the E1b counters, `agentCompositeActive`/`agentRenderActive`/`voxelRenderOn()`/`directRender`, the resolved targets, and the new event log. Additive — no existing message shape changed, `verify-agent-render` green.
- **The residency reason comes from the SAME predicate the engine decided with.** The reply calls **`residencyModelBlockers`** (C1's shared module) with the WORKER's facts — the compiler flags it was handed (`rt.usesSpawn` / `rt.usesStop` / `rt.indicatorsBuf`) and the bond capacity it actually ALLOCATED (`s.maxBonds`). This **replaces C1's node-type approximation** (its own report filed that as C3's job): where the two differ, the popover shows the worker's answer, because it is the one the engine acted on.
- **`residency.engaged` is a real counter, not the eligibility predicate.** `residentBatchCount` bumps where `runAgentBatchResident` actually SUCCEEDS, so a model that qualifies but whose pipeline build failed reads *eligible, not engaged* rather than lying.
- **`sieActiveCount()`** was extracted out of `sendColors`, so the `◩ N active` stats chip and the popover's Sparse row read ONE expression and cannot disagree (verified: both said `1,795`).
- A path that does not APPLY to the model reports **`n/a` with the reason**, never a fabricated blocker — residency on a WASM-agent model is not "blocked by your graph".

### The runtime fallback log
A capped module-level `runtimeEvents` (`RUNTIME_EVENT_CAP = 40`, oldest dropped) of `{ gen, text }`. **`postFallback(message)`** replaces the bare `self.postMessage({type:'error'})` at the **15 ENGINE-FALLBACK sites** — the grid + agent WASM instantiate/compile/run failures, the agent WebGPU build/step/resident-batch failures, both spatial-hash-overflow fallbacks, and every `[webgpu]` grid init failure — posting the transient banner AND recording it. **Ordinary operational errors are deliberately NOT logged** (a failed colour pass, a readback that threw): keeping the log to genuine "we are running something else now" events is what makes an empty Events list a meaningful statement.
- **Two genuinely silent sites were closed**: `startWebGPUInit`'s `!shaderCode` arm set `webgpuGridFailed` with NO message at all, and the shared device's **loss / uncaptured-error hooks were console-only**. The latter lives in `sharedGpuDevice.ts`, which is imported BY the worker and must not import back — so it gained **`setSharedGpuEventSink(fn)`**, a one-line seam the worker installs (absent sink ⇒ exactly the previous behaviour). Uncaptured errors are capped at 3 so one bad dispatch cannot evict the history.
- **Rate limiting reuses the EXISTING warn-once latches** (`agentWasmHashOverflowWarned` / `agentWebgpuHashOverflowWarned`), so a hash overflow logs once, not once per generation.
- **The log is WORKER-scoped**: a model load terminates and recreates the worker, so "this session" means this worker's life and a fresh worker starts empty (measured: 48 reloads of a deliberately-broken model left exactly 1 event). The 40-cap therefore protects a long-lived worker taking repeated per-step fallbacks; a normal session never approaches it.

### The popover ([SimulatorView.tsx](src/simulator/SimulatorView.tsx) `DiagnosticsPopover`)
Click the `⚙` compile-target chip (C1 already made it amber on any demotion). Sections: **Engine** (resolved per layer; amber when the worker's `agentEngineActive` differs from the resolved target = a RUNTIME fallback, plus C1's classified compile-gate demotion reason) · **Fast paths** (residency / sparse / field bridge / direct render, each `engaged` **with its number** — batches, cells, generations — or `off` + the first blocking reason) · **Events**.
- Rows are **green/grey, never red**, and the section footnote restates Principle 3 — an ineligible model computes exactly the same thing, only slower.
- Joins the existing single-open `overlayPopup` state, inheriting outside-pointerdown + Escape dismissal. Geometry follows the capture-cluster lessons: own `position:relative` wrapper, opens upward-left **flush** (a visual gap is a hit-test hole), `max-height` + scroll, inside `data-sim-overlay` so a click can never paint cells. Opens on **click**, not hover — the stats strip is a passive readout the cursor crosses on its way to the transport bar.
- `diagnostics` is cleared on **`modelVersion`** (the documented LOAD_MODEL/NEW_MODEL seam), so a stale reading from the previous model is never shown as current.

### P8 — the capability matrix is GENERATED ([scripts/gen-capability-docs.mjs](scripts/gen-capability-docs.mjs) → [src/help/capabilityMatrix.gen.ts](src/help/capabilityMatrix.gen.ts))
Emits a **committed** module that the pages of the Help import, built from the tables the engine enforces with: `AGENT_NODE_REQUIREMENT`, the node registry, `AGENT_WASM_SUPPORTED_TYPES` / `AGENT_WEBGPU_SUPPORTED_TYPES`, `detectWebGPUIncompatibilities`, and the capacity constants. Node-only, using the repo's established esbuild-bundle pattern for importing TS. **`--check` regenerates in memory and fails on drift** (naming the first differing line) — adding a node without regenerating is a red gate, not silent rot.
- **The reject sets are COMPUTED, never listed**: a per-target reject is `registry agent nodes − SUPPORTED_TYPES`.
- **The WebGPU grid reject set is PROBED, not transcribed** — `detectWebGPUIncompatibilities` is an inline switch, not an exported list, so the generator ASKS it: every node × a bare config (catches unconditional rejects) × a candidate-operation list (catches config-dependent ones). The candidate list is the probe's INPUT SPACE; the gate produces every verdict. **The bare-config probe is what distinguishes an unconditional reject from a conditional one** — without it the same reason recurs under every candidate op and a node rejected in all configurations reads as config-dependent (caught by inspecting the first generated output).
- **A node outside a supported set is NOT automatically a gap**, and saying so would be exactly the drift P8 exists to stop. Three DERIVED exemptions: **entryPoint** (`category === 'event'` — the gates walk the behaviour-reachable cone, which never contains a root), **lowered** (**probed**: feed each shipped pre-compile transform — `expandNeighbourCensus` / `expandForceToAgents` / `expandPeriodicSteps` — a one-node graph and see whether the node survives), and **cpuRoot** (`AGENT_WASM_CPU_ROOT_TYPES`). Each row carries `wasmStatus`/`webgpuStatus` = `yes` | `exempt` | `no`. After the exemptions there is **NO genuine gap on either agent target** — `setAgentSprite` was the last one and it now emits on WASM AND WebGPU (see “Set Agent Sprite on the WASM agent target” + “… on the WebGPU agent target”), so the generated counts read `agentGapsWasm: 0` and `agentGapsWebgpu: 0`.
- **Counts stop being hand-typed.** Help said "around 115 selectable node types (42 agent)" while `NODES_REFERENCE.md` said 150 / 53 — both typed by hand, both free to rot. It now renders the generated `150 / 53 / 20`.
- HelpView gains **"Which fast paths actually engaged"**, **"Engine capability matrix"** (`CapabilityMatrixReference`, 53 rows), **"What the WebGPU CA grid rejects"** and **"Capacity limits"** (every Class-C bound with its real number — the promise the doctrine makes). `docs/NODES_REFERENCE.md` per-node annotations are OUT OF SCOPE this phase (its target facts live in a prose Notes column); the generator is shaped so a later phase can emit that table from the same data.

**Run after any change to the gates, the registry, the capability table or the capacity constants: `node scripts/gen-capability-docs.mjs --check`.**

---

## One Engine selector: `auto | wasm | webgpu` (+ Debug JS) (C4 — branch `GRA`)

Phase C4 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C4, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P1**; plan + mockup [docs/PLAN_CLARITY_C4.md](docs/PLAN_CLARITY_C4.md)/`.html`). **`check-compile-identity`: 29 models byte-identical on every surface.**

**The gap it closes.** The grid engine was TWO booleans kept mutually exclusive by the UI (plus a worker safety net for hand-edited files that set both), the agent engine a separate enum, and neither had an "I don't care, pick the fast one" option — so **the library's own compile-target policy ("WebGPU where the gates pass, else WASM") was applied by hand, per model, and was invisible to the user**. JS sat in the list as a peer of the production engines even though it exists to be the readable reference.

### Schema — `engine` is the choice, `useWasm`/`useWebGPU` are its MIRROR
- **`ModelProperties.engine?: EngineChoice`** (`'auto' | 'wasm' | 'webgpu' | 'js'`) and **`CenterBasedConfig.agentTarget`** gains `'auto'` ([types.ts](src/model/types.ts)).
- **`useWasm` / `useWebGPU` are NOT deleted** — they become the RESOLVED MIRROR, which is the representation every downstream consumer already reads (the worker init message, `computeLayoutFromModel`, the WebGPU/WASM node gates, `detectWebGPU*Incompatibilities`). Keeping them is what makes this phase byte-identical AND lets an OLDER build open a file written by a newer one. **REMOVAL SCHEDULE: one release cycle of back-compat, then the mirror goes and `engine` is the only representation.** In-app code should read `resolveEngines(model)`, never the raw flags.
- **Migration** [engineFieldMigration.ts](src/model/engineFieldMigration.ts) (`LOAD_MODEL` + `migrateForHarness`): absent `engine` → the EXPLICIT equivalent of the flags (`useWebGPU → 'webgpu'`, else `useWasm → 'wasm'`, else `'js'`; WebGPU wins when both are set, mirroring the worker's own safety net). **A legacy file NEVER becomes `'auto'`** — that is the whole byte-identity argument. `agentTarget` is deliberately left ALONE (absent already resolves to `'js'`). Idempotent, same-reference when unchanged. **NOT wired into `macroImport`**: a `.gcamacro` carries a `MacroDef`, which has no `properties`/`centerBased` — nothing to migrate.
- **The agents have no mirror in the open model**: `agentTarget` is the choice. Only a FILE needs two fields: `agentTarget` with the engine that runs (an older app reads it), and `automaticEngine` with the same engine when Automatic chose it (`serializeModel` writes it, `withLoadedSettings` takes it back). It counts only while both are the same.
- Defaults: `EMPTY_MODEL.engine = 'auto'`, `defaultCenterBasedConfig().agentTarget = 'auto'`.

### `resolveEngines(model)` — the single source ([engineResolution.ts](src/model/engineResolution.ts))
Returns per layer `{ selected, requested, resolved, compiled, reason, auto }` — **selected** = what the user picked (may be `'auto'`), **requested** = the engine that selection asks for (for Auto, its pick), **resolved** = what will actually run after the gates demote. Every verdict comes from the ENFORCING function (`detectWebGPUModelIncompatibilities`, `detectWebGPUIncompatibilities`, `isAgentGraphWasmSupported`, `isAgentGraphWebGPUSupported`, `agentTargetOf`) — the C1 discipline, so the displayed resolution cannot drift from the engine's decision. **MEMOISED on the model object** (WeakMap): the reducer makes a new model object per edit, so it evaluates once per model version and is shared by every caller — including the per-node CaNode badge, which would otherwise be O(N²).

**Auto policy** — since C5 it is *the fastest engine that satisfies the model's declared reproducibility contract* (see the next section; `resolveEngines` also returns that `contract` and any per-layer `contractViolation`):

| layer | policy, in order |
|---|---|
| grid | **WebGPU** when every grid gate passes · else **WASM**. **Contract-INDEPENDENT** — the GPU grid honours Exact |
| agents | **exact** ⇒ WASM if its gate passes, else JS · **statistical** ⇒ WebGPU if its gate passes, else WASM, else JS |

A new (empty, synchronous) model therefore resolves **Auto → WebGPU**. When Auto picks WebGPU on a model with **Skip Isolated Empty Cells** enabled, the reason says so (the GPU ignores sparse stepping) rather than dropping the fact silently. **C4's two hard-coded `if (overseerConfig.enabled) pick = 'wasm'` branches are GONE** — the Overseer never appears in the resolution now; under Exact the agents already land on CPU (the requirement that special case stood in for), and the grid Overseer sample legitimately ships on WebGPU.

**`withResolvedEngine(model)`** bakes the resolution into the mirror + a concrete `agentTarget`. It bakes the **compiled** engine, NOT the resolved one: for an EXPLICIT choice that a gate rejects, the requested target must still be COMPILED, because that compile's error is what produces the user-visible message and C3's fallback event. Auto never picks a failing engine, so they are the same there. Returns the SAME reference when nothing changes (memoisation + effect deps untouched). Applied by **`withPipelineModel`** in [SimulatorView.tsx](src/simulator/SimulatorView.tsx) (the model handed to the compilers/worker at init, soft recompile and Show Code) and inside **`serializeModel`** (so a saved file's mirror always matches the live resolution).

### The computer counts too — [gpuAvailability.ts](src/model/gpuAvailability.ts)
The gates answer for the RULE; whether this browser has a graphics card is a second question, and `resolveEngines(model, gpu = gpuHere())` asks both. The answer is `'all'`, `'agents'` (there is a card, but the grid does not fit on it) or `'none'`. Without one, Auto takes the next engine and says why, and a WebGPU chosen by hand runs on WebAssembly (agents: JS if that gate fails) with a notice and an amber chip.
- **`compiled`** is what the compilers and the worker get. It differs from `requested` only here: a WebGPU this computer does not have is never tried. `enginesKey(model)` joins both layers; another key means the worker has to start anew.
- **What goes into a FILE must not depend on the computer**: `serializeModel` and the reproducibility migration ask with `gpu = 'all'`. The model keeps the choice of the user.
- `probeGpu()` runs before the first model starts (app **and** exported viewer). The worker has the last word: it sends `gpuGone` when it gets no device or loses it.
- **A grid that is too large** is only known by trying: the setup compares with the limits of the device and makes the buffers inside an `out-of-memory` scope (without it a full card gives dead buffers and no error). It throws `NoRoomOnGpu`, the worker sends `gridTooLarge`, and the page starts the same grid again without the card. That answer holds for this model at this size (`tooLargeGrid`): another size, another model or *Recompile* tries the card again.
- ⚠ A new worker may run on another engine than the one before, so the page forgets the old diagnostics and fallbacks when it starts one. The chip would go on naming the old engine.
- ⚠ A component that keeps an answer of `resolveEngines` / `diagnoseTargets` must depend on `useGpuHere()` as well as on the model.
- ⚠ In Node the answer is always `'all'`, so harnesses see the choice for a computer with a card. Pass another one, or use `setGpuAvailable` / `setGridFitsGpu`.

### The two gates of the agents are asked once per model: `agentGates(model)`
For rules with many lists only compiling them tells, about 0.1 s in *Organism*, and the panels, the simulator, the error of the rules and the worker all ask after each edit. `agentGates` keeps the answer with the settled model object, and `withResolvedEngine` hands it on to the model with the engine written into it, since neither gate reads which engine is chosen.
- ⚠ In the app ask `agentGates`, never `isAgentGraphWasmSupported` / `isAgentGraphWebGPUSupported`, and ask about the model itself, not about a copy like `stateMachineView`: a copy is another object, so everything is compiled again.
- ⚠ A gate that starts to read the chosen engine must not be handed on any more (`verify-agent-settings`, section *engines*, compares them for each engine).

### Consumers
| consumer | reads |
|---|---|
| SimulatorView init / recompile / `compileAgentModel` | `withPipelineModel` → the existing flags, unchanged downstream |
| `needsFullInit` | the RESOLVED grid + agent engine (an `'auto'` model that re-picks after a graph edit MUST reinitialise — a soft recompile would leave the worker on the previous engine's buffers) |
| simulator chip | C3 `getDiagnostics.engine.grid/agents` once the worker has replied (its own safety nets included), else the model-side resolution |
| C1 `diagnoseTargets` | `resolveEngines` for selected/requested/resolved; the grid WebGPU verdict now shares `gridWebgpuBlockers` with the resolver, so verdict and explanation cannot disagree |
| CaNode badge | `resolveEngines(model).grid.resolved` — badges describe the engine that will RUN |
| `serializeModel` | bakes the mirror before writing |
| worker | unchanged — it receives concrete flags / a concrete `agentTarget` |

`agentTargetOf` gained an `'auto'` arm (webgpu → wasm → js by gate) purely as the **file-load safety net** for a config that reaches the engine un-baked; the model-level policy (including the Overseer preference, which needs the whole model) lives in `resolveEngines`.

### UI + Show Code
The Properties radio is **Engine: Auto (recommended) / WebAssembly / WebGPU**, with **Debug / Reference (JS)** behind an **Advanced** reveal (collapsed by default, auto-open when JS is the current selection so the selected option is never hidden). Auto shows a badge with its resolution (`Auto → WebGPU`) plus the reason underneath; an explicit choice the gates reject shows an amber `WebGPU → running JS`. The agent radio is identical (`Agent Engine`). One shared `EngineRadio` component renders both. Everything that used to key off the raw mirror flags in this panel (the async-mode greying, the WebGPU stop-check interval) now reads the RESOLVED engine, so `Auto → WebGPU` lights up the same UI an explicit pick does.

**Show Code always shows the JS reference source**, with a header naming the engine that actually runs (`referenceSourceFor`). The JS compile IS the semantics — WASM is verified bit-identical to it, WebGPU statistically equivalent — so reading your own rule must never require switching the engine you run on (before this, two of three engines showed no source at all and the third meant debugging a different engine than you ran). The WebGPU compile still runs when WebGPU is resolved, because its ERROR must keep surfacing; only the displayed text changed. **Consequence: the emitted WGSL is no longer reachable from the UI** (it remains available through the dev harness) — re-adding it as a read-only Advanced view is a possible follow-up.

### Gate — [scripts/test-engine-resolve.mjs](scripts/test-engine-resolve.mjs)
**616 checks** (367 at C4 + the C5 contract matrix; the retired `Cubic GRA` cases were removed). Over EVERY `public/models/*.gcaproj`: the migrated `engine` equals the engine the file's own flags asked for (computed independently in the script, so a change to `engineFromLegacyFlags` cannot mask a regression), re-baking restores those exact flags, `agentTarget` is untouched, and the resolved agent engine equals the pre-change `agentTargetOf` answer. Plus the Auto policy (new model → WebGPU; async → WASM; agents auto over WebGPU-supported / WASM-only / **both-gates-reject** graphs — the last built by adding a node no agent target emits), the save→load round-trip of `engine` + mirror, an OLD-shape file (no `engine`) loading identically, the **C5 contract matrix** (below) and **6 negative controls**. **Proven failable by SOURCE MUTATION**: mis-mapping `useWasm → 'js'` in the migration → 38 failures; making `inferContract` a constant → 14; making Auto ignore the contract → 30.

---

## The declared reproducibility contract: `Exact | Statistical` (C5 — branch `GRA`)

Phase C5 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C5, implementing **P10**; plan + mockup [docs/PLAN_CLARITY_C5.md](docs/PLAN_CLARITY_C5.md)/`.html`). **`check-compile-identity`: 29 models byte-identical on every surface** (a resolution + display property; no compiler, worker or engine file is opened for writing).

**The gap it closes.** Tolerance for run-to-run variance was *entangled with target choice*: picking the WebGPU agent target silently meant "I accept that a fixed seed will not reproduce this run", and the one place it genuinely bites — an Overseer sweep — was handled by a hard-coded `overseerConfig.enabled` special case standing in for a property the model never declared.

**Schema (additive, absent ⇒ `'exact'`)**: `ModelProperties.reproducibility?: 'exact' | 'statistical'`. **Exact** = bit-reproducible trajectories, a fixed seed pins a run. **Statistical** = runs are draws from the same distribution; sweeps use N repeats + aggregates (`ovSeriesStat` already computes mean/std/ci95). **GUARDRAIL (stated in the UI)**: Statistical covers *stochastic variance around the SAME rule* — it never licenses answering a different question.

### THE MEASURED ASYMMETRY — why Exact still allows the GPU **grid** but not GPU **agents**
This is the load-bearing fact of the phase, and it is documented elsewhere in this file rather than assumed:
- **WebGPU GRID** — per-CELL PCG seeded from a global seed, and the `setRngSeed` handler **re-derives those streams** (`seedRngState`). A fixed seed therefore DOES reproduce a grid run *on this device* — measured on a 5-run Overseer sweep (**WebGPU 460.8 ± 15.707 reproducible**). f32 costs comparability with the CPU engines and across devices, not the pinning. ⇒ **honours Exact**.
- **WebGPU AGENTS** — per-AGENT PCG seeded **once at runtime creation**; `setRngSeed` never reaches it, so a sweep does not reproduce across two presses of Run Experiment. ⇒ **cannot honour Exact**. This is exactly why the library's documented sweep exception (`Graph Metrics - Growth Sweep`) is an **agent**-target exception while `GoL Replicate Statistics` — a grid Overseer model — **ships on WebGPU**.

So **Exact keeps AGENTS on a CPU engine and leaves the GRID free**, and the grid Auto reason states the asymmetry where the user meets it.

### The modules
- **[reproducibility.ts](src/model/reproducibility.ts)** — `reproducibilityOf` (absent ⇒ exact), the shared copy (`REPRODUCIBILITY_LABEL/SUMMARY/GUARDRAIL`), `inferContract(resolvedAgentEngine)`, `engineHonoursContract` / `contractViolationFor` (**told what RESOLVED rather than resolving anything** — the caller passes `resolveEngines`' answer, so there is exactly one resolution in the system), and `describeSweepMethodology`. Deliberately import-free of `engineResolution`, which imports `reproducibilityOf` from here — one-way, no cycle (the `engineFieldMigration` precedent).
- **[reproducibilityMigration.ts](src/model/reproducibilityMigration.ts)** — `migrateReproducibilityField`, wired into `LOAD_MODEL` + `migrateForHarness` **after `migrateEngineField`** (whose `engine` field the resolution reads). Infers **`'statistical'` iff the RESOLVED agent engine is WebGPU**, else `'exact'` — it READS `resolveEngines` rather than re-deriving, records what the file already does, is idempotent and stable (an explicit target's resolution is contract-independent, so no flip-flop). A user's declared contract is never re-inferred away.

### THE MIGRATION-COHERENCE REQUIREMENT (and why it holds structurally)
> After migration, **every existing library model resolves to exactly the same engines as before this phase.**

C4's migration deliberately never produces `'auto'`, so every shipped file carries an **explicit** engine on both layers and takes the explicit branch of `resolveEngines` — which the contract does not touch. **The contract only ever changes what Auto picks.** Over the shipped library the inference is **11 statistical / 18 exact**, and the 11 are precisely the models already running their agents on the GPU (Boids ×2, Chemotaxis, GoL on Agents, Life on Bonds, the three Tissues, both Particle Lifes, SDCA). The gate asserts this model by model, both layers, two independent ways (the resolved grid engine vs an independently-computed legacy answer; and stripping the migrated field then re-resolving).

### Violations — exactly one, never a blocker
`resolveEngines` sets `LayerResolution.contractViolation` when the RESOLVED engine cannot honour the contract. **Auto consults the contract, so a violation is always a deliberate EXPLICIT choice**, and the sentence names both ways out (switch the Agent Engine, or declare Statistical). It is an amber **note**, never a blocker — the engine runs; it just delivers a weaker guarantee than the model claims. Surfaced in three places, all off the same string: under the Reproducibility radio, as an `[R]` reason + an amber line in the C1 Compatibility readout, and appended to the simulator `⚙` chip's tooltip (riding C1's existing amber `demotions` channel — one mechanism, no new colour).

**Also corrected here**: C1's grid-WebGPU `[R]` note claimed *"a fixed seed does not reproduce a run exactly"*, which the `setRngSeed` fix had already made false for the GRID. It now states the honest per-device version.

### UI
- **Properties → Execution** opens with the **Reproducibility** radio (above Update Mode / Engine, because it now *governs* them; outside the grid-cells gate, since it matters most for an agents-only model). Two options with the shared summaries + the guardrail line, and the amber violation note.
- **Compatibility readout** — the layer header carries a contract chip; the agent WebGPU verdict carries the violation as an `[R]` note whenever the contract is Exact (so the consequence of picking it is visible *before* it is picked).
- **Overseer Experiments panel** — a one-line **methodology** note under Run/Abort, derived by `describeSweepMethodology(contract, resolvedEngines, violation)`: Statistical ⇒ *"repeats + aggregates; a single run is not a result"*; Exact + a GPU layer ⇒ *"pins a run on this device; f32 numbers are engine- and device-specific"*; Exact + all-CPU ⇒ *"two presses produce identical numbers"*; a live violation replaces it in amber.

---

## Schema hygiene + update-mode vocabulary + loud fallbacks (C6 — branch `GRA`)

Phase C6 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C6, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P5** + the **P4** completion; plan + mockup [docs/PLAN_CLARITY_C6.md](docs/PLAN_CLARITY_C6.md)/`.html`). **`check-compile-identity`: 29 models byte-identical on every surface** — no resolver's logic or signature changed; the phase adds observation, copy and one message field.

### The settings of the agents have ONE source
The resolvers in [centerBased.ts](src/model/centerBased.ts) read settled settings (`AgentSettings`) and have no fallbacks. A file from before the profile, or with a part of one, is converted once, when it is loaded. The old flags `useBondingPhysics` / `customForcesOnly` are read there and nowhere else. → `agent-capabilities.md` § *THE SETTINGS FOLLOW FROM THE RULES*.

### Update-mode vocabulary (P5) — the doctrine at the point of choice
Both radios carry Principle 1's words as a subtitle:

| radio | Synchronous | Asynchronous |
|---|---|---|
| CA grid `updateMode` | *(parallel — runs on all engines)* | *(sequential — CPU engines only)* |
| Agents `agentUpdateMode` | *(parallel — runs on all engines, but a rule cannot overwrite another agent)* | *(sequential — runs on all engines, but a rule that overwrites another agent needs WebAssembly or JavaScript)* |

**The agent row deliberately differs, and the difference is load-bearing.** The runbook proposed the identical pair; verbatim it would be FALSE for agents — an async agent model **does** run on WebGPU (`Morphogenesis - Growing Tissue` ships exactly that way). What the parallel GPU cannot honour is a cross-agent **OVERWRITE**, whose landing order only the sequential CPU engines define (`isAgentGraphWebGPUSupported` rejects precisely that, per the "Cross-Agent Write Semantics" section). The subtitle keeps the vocabulary and states the true consequence. The agent sync hint also dropped its stale *"required by the forthcoming WebGPU agent target"* (PX shipped sync on the GPU; **all three** agent engines honour the mode).
- Reject texts realigned: `detectWebGPUModelIncompatibilities` (the sentence C1's readout shows for an async model) and the WebGPU grid engine hint.
- **The per-node texts in `detectWebGPUIncompatibilities` are LEFT ALONE ON PURPOSE.** They are CAPTURED by `check-compile-identity` as `webgpu.error` (Amphiphile / Chromatography / gas_particles carry them in the baseline), so rewording them would fail the byte-identity gate for a cosmetic gain — and they already carry the doctrine (*"WebGPU runs cells in parallel; …"*). **General rule: a compiler-visible error STRING is a captured surface — treat it like emitted code.**

### Loud fallbacks, UI side (P4; C3 built the worker log)
`postFallback` now posts `{ type: 'error', message, fallback: true, gen }`. The main thread's `error` branch splits:
- **`fallback`** → a ONE-TIME amber toast (the `showAgentNotice` pattern; de-duplicated per DISTINCT message per model by a `Set` ref) + `runtimeFallbackCount`, which keeps the ⚙ chip amber (and its `⚠`) for the rest of the session, with the count in the tooltip. **Not** the red banner.
- otherwise → unchanged (`setCompileError`).
- `pendingStep.current = false` runs in BOTH branches — the step-pipeline unblock is untouched, which is why the `error` type was kept rather than a new message type.
- **`listFull`** (a fallback, see *A list that is full on the card* in `agent-compilers.md`) is the exception to both: the batch goes on and is answered, so the page keeps waiting, and the Overseer does not take it for a failure. The toast stays 10 seconds and offers WebAssembly if the model can run on it. **`fallbackOver`** takes the mark off the chip when the card is tried again. While it lasts `agentEngineActive` is `js`, and the chip says "agents WebGPU → JS" (`agentsLeftCard`).
- Both the count and the de-dupe set reset on **`modelVersion`**, alongside `diagnostics`.

**Why a PUSH was needed at all:** C3's `runtimeEvents` is **pull-only** — the main thread requests `getDiagnostics` only while the popover is open, so the chip could never learn about a fallback. The pushed flag drives the toast AND the chip; the Events list remains the durable record. A graceful degradation is also not a *compile error*, so painting the red persistent banner for it was a mis-signal.

**The shared-GPU event sink is promoted** from `logRuntimeEvent` to `postFallback` (`setSharedGpuEventSink(postFallback)`) — a lost device / uncaptured device error is the loudest fallback there is and previously reached only the console plus the pull-only log. Uncaptured errors stay capped at 3.

**Deliberately NOT toasted:** the `webgpuGridFailed` "shader was not produced" arm stays log-only (C3's choice — the compiler already reports that reason through the compile-error path; a second toast would double-report), and **compile-time gate clamps show in the C1 readout only**, per the runbook — they are a property of the model, not an event.

---

## Archetype-first New Model (P6) + determinism (P7) (C7 — branch `GRA`)

Phase C7 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C7, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P6** + **P7**; plan + mockup [docs/PLAN_CLARITY_C7.md](docs/PLAN_CLARITY_C7.md)/`.html`). **`check-compile-identity`: 29 models byte-identical on every surface** (no compiler file is touched — P6 is model state, P7 is worker runtime).

### P6 — the New Model chooser ([archetypes.ts](src/model/archetypes.ts) + [NewModelDialog.tsx](src/components/NewModelDialog.tsx))
`File ▾ → New` opens a card grid instead of always producing `EMPTY_MODEL`. A card is a **SEED, not a wizard**: it dispatches ONE `NEW_MODEL` carrying a fully-formed `CAModel` and every field it set stays editable in the panel it belongs to. **No new schema** — `NEW_MODEL` just gained an optional `seed` (absent ⇒ `EMPTY_MODEL`, today's New byte-for-byte), and `newModel(seed?)` carries it.

| Card | Topology | Grid / agent world | Choices | Contract |
|---|---|---|---|---|
| Classic CA (2D) | grid | 2D 100×100 | — | exact |
| 3D CA | grid | 3D 50×50×50 | — | exact |
| Particle system | agents | 120×120 · 300 seeded · scatter | soft collision | **statistical** |
| Flocking | agents | 120×120 · 260 seeded · scatter | — | **statistical** |
| Bonded tissue / morphogenesis | agents | 100×100 · 12 · compact · maxBonds 8 · auto-bond | soft collision, springs | exact |
| Graph automaton (GRA) | agents | 200×200 · 4 · compact · maxBonds 8 · charge on | soft collision, charge, springs | exact |
| CA on agents | agents | 60×60 · 256 · compact | — | exact |
| Empty | grid | 2D 100×100 | — | (absent ⇒ exact) |

Every card also sets `engine: 'auto'` (C4 then resolves + displays the pick — a fresh grid model reads **Auto → WebGPU**). The grid dimensions on an agents card ARE the agent world (the agent frame IS the grid frame 1:1, Decision D-FIELD), so `worldWidth/Height` are seeded to match.
- **Particle system + Flocking declare `statistical`** (C5): a large interchangeable population is the shape that wants the WebGPU agent target, whose per-agent PCG is seeded once at runtime creation and cannot be pinned by `setRngSeed`. Declaring it up front lets Auto pick the GPU **without a contract violation**.
- **A card says only what no rule can tell** (`choices`). Motion, bonds and growth follow from the rules that its user will draw. The GRA card has springs and charge, as `Cubic GRA` and `SDCA` do: without them a graph has no layout and lies in a pile. **A card with springs needs `maxBonds`**, or nothing could ever bond.
- **The unsaved-changes flow is unchanged and the chooser opens AFTER it** ([FileMenu.tsx](src/components/FileMenu.tsx) `handleNew`): the `isDirty` branch still raises the in-app `ConfirmDialog`, whose `onConfirm` now opens the chooser instead of calling `newModel()`. So the destructive confirmation still guards the destructive act, AND cancelling the chooser (Esc / backdrop / Cancel) keeps the current model even though the confirm was already accepted. Ordering it the other way would ask the user to choose something that might then be thrown away.
- **Gate**: [scripts/test-archetypes.mjs](scripts/test-archetypes.mjs) (201 checks) — `'empty'` IS `EMPTY_MODEL` (object identity + deep-equal); per card the topology/dimension/choices/engine/contract; a real volume for 3D; room for bonds; every seed survives `migrateForHarness` unchanged and resolves with no contract violation; both C1/C2 panels can describe it. Negative-controlled by SOURCE MUTATION (dropping the tissue bond ceiling → `tissue: bond store allocated (resolveMaxBonds 0)`).

### P7 — determinism: every simulation-semantic draw is seeded
**`nextRandom()`** ([sim.worker.ts](src/simulator/engine/sim.worker.ts), next to `rngState`) draws from the SHARED stream with the exact xorshift32 (13/17/5) the compiled code uses. It replaced `Math.random()` at the three **sim-semantic** worker sites: `initAgents`' **`seedPattern: 'scatter'`** placement (2 draws/agent in 2D, 3 in 3D), `initGrid`'s **`asyncScheme: 'cyclic'`** one-time order shuffle, and `runStep`'s per-step **`random-order` Fisher–Yates + `random-independent`** picks. The async order was the bigger hole: P7's own claim ("Reset reproduces exactly on the CPU engines") is *false for every asynchronous model* while the visit order is unseeded.
- **There is ONE random number state on the CPU, and it lies in the memory of the WASM cell module**: `initGrid` makes `rngState` a view of `layout.rngStateOffset` and carries the value over. So JS rules, WASM rules, the agents and `nextRandom` go on where the last one stopped, and `setRngSeed` is one write. (The agents' WASM module has a memory of its own; the number is copied in before each call and back after it.) Until December 2026 JS and WASM had one each, matched only by the grid's creation and by `setRngSeed`. A model on WASM whose Grid Init, Grid Periodic or agents draw — rules that are JS on every engine, or have their own module — then ran on two rows of numbers from the same seed, and differed from JS. **Never keep `rngState` in a variable of your own**: a new grid replaces it. Gate: `node scripts/verify-async-order.mjs`, which computes every number from the seed alone, for JS and WASM cells with JS and WASM agents.
- **The behaviour change, stated honestly**: scatter layouts and async visit orders **differ once** from before — they are drawn from the shared stream instead of the platform RNG. They were **never** reproducible before, so nothing that was pinned becomes unpinned.
- **Two things deliberately unchanged.** The module-load seed stays `Date.now()`-derived (a constant would make every user's first run of every stochastic model identical — a far bigger change than P7 asks for; determinism is something you ASK for). And **Reset does not re-seed** — the stream advances across Resets, which is already the documented behaviour of the cell Init Event's `getRandom`; agent scatter now MATCHES the cell side instead of contradicting it. Pinning is `setRngSeed` then Reset — the protocol the Overseer already uses.
- **The async order shuffle is IN PLACE over the running permutation**, so "same seed ⇒ same order" holds from the same starting permutation (a full re-init gives one). Comparing two shuffles taken at different points in a session compares different inputs, not different seeds — a real trap when verifying this.
- **Gate**: [scripts/check-no-unseeded-random.mjs](scripts/check-no-unseeded-random.mjs) — greps `src/` for `Math.random`/`crypto.getRandomValues`, subtracts an explicit **allowlist with a reason per file** (id generation; the 🎲 buttons, which GENERATE a seed the model stores; the agent BRUSH, whose stroke Reset never replays and where seeding would make a *repeated* stroke lay down an identical cluster; the unreferenced legacy `SimEngine.ts`), and additionally fails on a **stale** allowlist entry (a file with no draw left silently protects a future one). Both failure modes proven by mutation.

---

## Presentational geometry: the taint check + the pipeline label (C8 — branch `GRA`)

Phase C8 of the Clarity & Simplification initiative ([HANDOFF_CLARITY_SIMPLIFICATION.md](docs/HANDOFF_CLARITY_SIMPLIFICATION.md) §C8, implementing [PROPOSAL_CLARITY_SIMPLIFICATION.md](docs/PROPOSAL_CLARITY_SIMPLIFICATION.md) **P9**, detection only; plan + mockup [docs/PLAN_CLARITY_C8.md](docs/PLAN_CLARITY_C8.md)/`.html`). **`check-compile-identity`: 29 models byte-identical on every surface** — the phase adds ZERO emit impact (no compiler, worker or engine file is opened for writing).

**The gap it closes.** The scariest chunk of implicit engine behaviour in an agent model is the force / motion / layout block — ~7 phases of repulsion, charge, springs, integration, growth and positional projection the user never wrote. For a large class of models that block decides **only where things sit**; for another it is load-bearing. Nothing said which. C8 decides it statically and labels the pipeline: ***presentation only — does not affect your rule***.

### THE FRAMING — a GRANT of freedoms, not a compatibility gate
A model whose rules read positions into decisions is **fully supported** and stays in today's exact, seeded, lockstep regime. Reading a position is a **PROMOTION**: it moves the layout physics from "how the simulation looks" into "part of what the simulation computes", and the exactness obligations follow from that promotion. So neither UI state is styled as a warning — the presentational case is green + informative, the promoted case is plain grey and carries its witness. **C8 grants nothing yet**: layout cadence/location decoupling and the explicit-consent door are later work; this phase only makes the property visible.

### `analyzeGeometryTaint(model)` ([geometryTaint.ts](src/modeler/vpl/compiler/geometryTaint.ts), pure)
→ `{ applicable, presentational, witness?, witnesses[] }`. `applicable` is false for a grid-only model (no layout physics ⇒ the question is meaningless), and an inapplicable model is never `presentational`. **The module header owns the source / sink / exemption tables** — read it, don't duplicate it. The load-bearing rules:
- **THE CRITERION IS DATAFLOW TAINT, NOT "no position-reading node".** Geometry is presentational iff no path leads from a geometry READ into NON-GEOMETRIC STATE.
- **The closed loop stays clean (the Cubic-GRA-midpoint rule).** Geometry into a position / force / velocity / radius write keeps geometry in a closed loop: `Get Self Position → expression → Create Agent.x` does NOT taint. Implemented as `GEOMETRY_ONLY_SINKS` (applyForce* / setVelocity / setAgentPosition / setAgentRadius / setTargetRadius / setCellLooks / setAgentSprite — these never taint whatever feeds them, INCLUDING under a tainted branch gate) plus `GEOMETRY_ONLY_INPUT_PORTS` (`createAgent.{x,y,z,radius}`, `divideAgent.{axisX,axisY,axisZ,asymmetry}` — geometry slots on an otherwise-tainting verb).
- **THE CONSERVATIVE DEFAULT IS TAINT, and it is an INVERSION**: the module allowlists the geometry-only sinks and the pure control-flow nodes; **any OTHER flow node taints** when its value inputs or its branch gate are tainted. A future state-writing node therefore taints from the day it is added unless someone deliberately allowlists it. Same for an unexpandable macro.
- **Port-level granularity is required**, not node-level: `forEachBond.currentLength` is a distance while `partnerId` out of the same node is topology; `behaviourStep.myX/myY/myZ` are geometry while `myBondDegree` is not.
- **A branch CONDITION taints** (a constant written under `if (density > 3)` is still a geometric decision), and the conditional's `next` chain is NOT inside the branch. Gate taint is carried down the flow walk and re-visited monotonically (flow graphs are DAGs — the documented diamond rule).
- **Local variables are CONDUITS, not sinks** — per-agent per-step scratch, so taint flows *through* the variable id (this is exactly what keeps Boids presentational: geometry → 7 local accumulators → Apply Force). A write under a tainted gate taints the variable, which is why the analysis is a **fixpoint** over (value taint ⇄ flow-gate taint), not a single pass.
- **TOPOLOGY IS NOT GEOMETRY** (bond degree, the bonded 1-ring, bond attributes, `neighbourCensus` with `source:'bonded'`) — but topology BUILT from distance is covered by the auto-bond rule below. **AGE is not geometry** (the engine advances it exactly once per generation).
- **RADIUS is a GATED, deliberate EXTENSION of the runbook's source list**: `getRadius` / `getAgentRadius` / `behaviourStep.myRadius|myArea` / `divisionEvent.myArea` are a geometry source **iff the engine growth ramp is active** (`usesEngineGrowth(cfg) && growthRate > 0`) — because the ramp writes the radius INSIDE the force-iteration loop, the very block P9 decouples. With growth off the radius only changes when the graph writes it, so reading it is an ordinary state read. Resolver-driven, so it cannot drift. It changes no shipped verdict (the three tissues that read `myRadius` are tainted twice over anyway).
- **ENGINE-GEOMETRIC CONFIG taints with no wire to follow**: **auto-bond ON** (resolved with the SAME `springs ∧ autoBond ∧ bonds > 0` expression the pipeline panel uses) and a **REACHABLE `divideAgent` whose resolved partition is `tension`** (via `dividePartitionFromConfig` — the engine's own resolver; `alternate` does not taint, and an UNREACHABLE Divide Agent never runs so it never taints).
- **FIELD DEPOSITS taint UNCONDITIONALLY** (`affectCellsUnder` / `secreteToField`): the deposit LOCATION is the agent's position and the cell rule then reads that cell, so the closed agent↔grid loop is geometry → cell state whatever value is deposited.
- **THE CELL GRAPH IS DELIBERATELY NOT WALKED**: a lattice cell's position is FIXED (`Get Cell Position` indexes an immutable grid), so no cell node is a geometry source; the one place agent geometry reaches cell state is the field bridge, caught at the DEPOSIT on the agent side before it ever becomes cell state.
- **Flattening**: `expandMacros` + `collapseReroutes` (the two structural transforms every compiler front-end runs first) so macro internals and reroute relays are analysed for real. All FIVE agent roots are walked (`behaviourStep`, `periodicStep`, `agentInit`, `divisionEvent`, `agentOutputMapping`).
- **Witnesses are readable**: `Get Nearby Agents · agents → For Each In Array → Form Bond · targetAgent`, classified `dataflow` | `condition` | `location` | `engine-config`. The first step names the PORT that made it geometry, so a multi-output node is unambiguous.

### Integration (UI only)
`describeGenerationPipeline` sets **`PipelinePhase.presentation`** on `PRESENTATION_PHASE_IDS` (the movers: force reset, forces and velocities of the rules, charge, soft collision, attraction, springs, integrate, growth, hard collision — the spatial hash is deliberately NOT one, it is a query structure the RULE also reads) when the verdict is presentational. The Pipeline tab marks the frame of the rounds *only for the eye*. The C1 Compatibility readout gains `GeometryTaintNote` — green "Layout is presentation" or grey "Layout is part of your rule" + the first witness. `PRESENTATION_ONLY_LABEL` / `PRESENTATION_ONLY_EXPLAINER` / `GEOMETRY_PROMOTED_EXPLAINER` are exported so the UI, Help and the harness share one string.

### The shipped library, as hand-audited (the full table is in the C8 Completion Report)
**Presentational (4)**: Boids — Flocking · Boids — Hemifield Vision · Particle Life · Particle Life 3D — all geometry → local variables → Apply Force / Set Velocity only. **Tainted (9, after `Cubic GRA` was retired from the library)**: Ant Necrophoresis + Chemotaxis (field reads/deposits at the position) · Game of Life on Agents (proximity count → attribute) · Life on Bonds (**auto-bond alone — its rule graph is entirely clean**) · Graph Metrics + the three Morphogenesis tissues (tension partition / auto-bond / density+radius → Divide Agent) · **SDCA**.
- **⚠ THE FINDING: `Cubic GRA` (then shipped) and `SDCA` are TAINTED, against the runbook's prior expectation.** Both bond agents chosen by a **proximity query** — Cubic GRA's K4 bootstrap (`getNearbyAgents → forEach.element → formBond.targetAgent`, gated on `myBondDegree == 0`) and SDCA's COUPLERS half (the same shape under a coupling radius). That is geometry → topology by the runbook's OWN criterion; the three checks the runbook named all pass (census over BONDED ✓, no tension partition ✓, auto-bond off ✓) but none of them covers a proximity-seeded Form Bond. The hand-audit wins, and the verdict is correct: if the layout ticked on its own cadence, the positions at bootstrap time would differ and the K4 could form differently.

### Gate — [scripts/test-geometry-taint.mjs](scripts/test-geometry-taint.mjs)
**206 checks.** (1) every shipped agent model against the **recorded hand-audit**, asserting the WITNESS KINDS too so "tainted for a different reason" fails, plus "an agent model with no audit entry" and "a stale audit entry" both failing; (2) the CRITERION on synthetic graphs — one per rule (midpoint exemption, each geometry-only sink, the unknown-flow-node default, variables as conduits both ways, branch-condition taint + the `next`-chain exemption, the radius gate both ways, the census source both ways, unconditional field deposits, topology-is-not-geometry with the `forEachBond` port split, all four engine-config cases incl. the unreachable Divide Agent, every agent root, grid-only inapplicability); (3) the pipeline integration (only movers marked, never a cell/colour/init phase); (4) **six in-harness negative controls** + **`--mutate`**, which patches `geometryTaint.ts` five ways (drop the attribute sink, make Apply Force taint, drop the createAgent exemption, ignore auto-bond, make branch conditions never taint) and asserts the suite notices — **5 caught, 0 missed**. `--witness` prints every path. C2's assertion *"C2 never sets `presentation`"* became *"only the mover phases may carry `presentation`"*.

---

## Library compile-target policy: WebGPU where supported, else WASM (2026-07-27)

Every shipped library model now sets its compile target(s) by ONE rule — **WebGPU wherever the compile gates accept it, else WASM** — applied to BOTH the grid target (`useWebGPU`/`useWasm`) and the agent target (`centerBased.agentTarget`). Surveyed + applied mechanically (a throwaway script compiled every model with each target forced and read the gates); the matching **gen-\* scripts were updated in lockstep** so a re-run doesn't revert (gen-ant-necrophoresis / -chemotaxis / -boids / -gol-agents / -particle-life / -tissue / -tissue3d gained `agentTarget: 'webgpu'` and/or `useWebGPU: true`; gen-life3d + gen-overseer-stats flipped to WebGPU). Resulting state:
- **Grid = WebGPU** on every synchronous grid model (Accretor, Coagulation, Elementary CA 1D, Extended Wireworld, GoL, Golly-style, GoL Replicate Statistics, Gray-Scott, Kelp War (both), Life3D, MNCA, Chemotaxis). **Grid = WASM** on the four ASYNC models (Amphiphile, Chromatography, gas_particles, snake — WebGPU rejects async by fundamentals). Agents-only models keep their (inert) grid flags untouched.
- **Agents = WebGPU** on the agent samples (Boids, GoL-on-agents, Chemotaxis, the three Tissues, both Particle Lifes). **Ant Necrophoresis is the documented EXCEPTION on BOTH layers — WASM grid + WASM agents** (see its section below): its discrete pick-up/drop is only exactly mass-conserving under the SEQUENTIAL agent loop, which the parallel GPU dispatch cannot give; and with an empty cell rule a WebGPU grid would only add per-gen field-bridge round-trips. NB the Tissues are bonded/dividing ⇒ NOT residency-eligible ⇒ the per-gen GPU path with its upload/readback — correct but possibly slower than JS at their small populations (the documented posture; the Properties hint says so). Ant + Chemotaxis with BOTH layers on WebGPU engage the **E1b GPU field bridge** (verified live post-change: `gpuBridge` counting, 0 CPU fallback, shared device refCount 2). Life3D on WebGPU now also gets the **L1 voxel free-mode render** (verified: `voxelRenderStatus active:true`).
- **`Agent WASM Drift Test` was REMOVED from the library** (user call: useless as a default model). Its gen script stays ([scripts/gen-agent-wasm-drift.mjs](scripts/gen-agent-wasm-drift.mjs)); the parity/gate harnesses glob `public/models` so they adapt automatically, and the deterministic-parity coverage lives in the harness's synthetics. README/Help sample lists updated (nine agent samples).
- **The documented exceptions, all for CORRECTNESS or REPRODUCIBILITY, never convenience** — and every one still has both gates ACCEPTING the model, so nothing is clamped: **Ant Necrophoresis** (above), **`Life on Bonds`** (`wasm` — it is a differential ORACLE against the shipped proximity GoL, so bit-exactness outranks the perf policy), and **`Graph Metrics - Growth Sweep`** (`wasm` — the Overseer seed policy drives `setRngSeed`, which re-seeds the shared xorshift32 stream JS and WASM use, while the WebGPU agent target seeds its per-agent PCG once at runtime creation, so a WebGPU sweep does not reproduce across two presses of Run Experiment). Each model's own Rule Description states its reason. **`SDCA - Couplers and Decouplers` follows the policy (`webgpu`)** — no sweep to reproduce.
- Older per-model target statements earlier in this file (e.g. Life3D "flipped to useWasm:true", Chemotaxis "WASM field + JS agents", Particle Life `agentTarget: 'wasm'`) are HISTORICAL narration — this policy supersedes them.

---

