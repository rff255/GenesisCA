/**
 * Web Worker for GenesisCA simulation.
 * Uses Structure of Arrays (SoA) for grid state ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â one typed array per attribute.
 * Pre-computes neighbor index tables for zero-cost boundary handling.
 */

import { instantiateWasmModule } from '../../modeler/vpl/compiler/wasm/compile';
import { hexToRgba } from '../../model/colorHex';
import { buildFacePatternLookup, normalizeLookupTablePayload } from '../../modeler/vpl/compiler/variegation';
import { computeMemoryLayout, type MemoryLayout, type VariegatedLayoutInputs, type LookupTableLayoutInput } from '../../modeler/vpl/compiler/wasm/layout';
import type { WebGPULayout } from '../../modeler/vpl/compiler/webgpu/layout';
import type { WebGPUEntryPoints } from '../../modeler/vpl/compiler/webgpu/compile';
import {
  createWebGPURuntime, destroyWebGPURuntime, isWebGPUAvailable, shaderHashOf,
  setupBuffersAndPipelines, uploadAttrs, uploadNeighborOffsets,
  uploadModelAttrs, uploadActiveViewer, uploadIndicators, uploadIndicatorsAt, dispatchStep, dispatchStepForColors,
  dispatchOutputMapping, dispatchColorPassAndPresent, presentToCanvas, readbackAttrs, readbackColors,
  readbackBatched, unpackAttrsFromReadback, unpackAttrFromReadback, resetStopFlag, seedRngState,
  setupReductionPipelines, dispatchReductions, readbackReductions, setupDirectRender,
  dispatchInit, uploadOrientation, uploadFacePatternLookup, uploadInteractionTable,
  clearGlyphBuffersWebGPU, uploadCellGeneration,
  setupVoxelRender, uploadVoxelView, uploadVoxelViz, presentVoxels, destroyVoxelRender, debugReadVoxelInstances,
  type WebGPURuntime, type ReadbackRegion, type VoxelRenderView,
} from './webgpuRuntime';
import { decodeReductions, gpuHandledIds, gpuHandledAttrIds } from './webgpuReduce';
import { encodeAttrValue } from '../../model/attrValueEncoding';
import { resolveImageChannelValues, type ImageChannelSource } from '../../model/inputMappingParams';
import { subAttrInfo, ownersMatch } from '../../modeler/vpl/compiler/subAttribute';
import { hashBinOf } from './hashBin';
import { buildActiveOffsets, createActiveSet, rebuildActiveSet, applyTransition, compactActiveSet, type ActiveSet } from './activeSet';
import { packNI, packNI3 } from '../../modeler/vpl/compiler/niCodec';
import type { Attribute, CenterBasedConfig, SkipIsolatedEmptyConfig } from '../../model/types';
import type { RuleUse } from '../../modeler/vpl/compiler/graphScans';
import { measureCells, planRuleMeasures, RuleSums, type RuleMeasure } from './ruleValues';
import { countAlong, countLinked } from './linkedCounts';
import { linkedSource } from '../../model/indicatorSource';
import { cbNum, usesBondingPhysics, usesSoftCollision, usesPositionalCollision, usesEngineSprings, usesEngineGrowth, chargeBinEdgeOf, chargeParamsOf, usesGlobalCharge, layoutIterationsOf, effectiveAgentDt, legacyPhysicsFlagsInEffect } from '../../model/centerBased';
import { normalizeFieldGates, ALL_FIELD_GATES_ON, motionModeCode, type AgentFieldGates } from '../../model/agentFieldGating';
// C1 — the MODEL-derivable half of residency eligibility, shared with the
// Properties compatibility readout so the engine and the explanation agree.
import { residencyModelBlockers } from '../../model/agentResidency';
import {
  createAgentStore, seedAgents, clearAgents, allocAgentSlot, initAgentSlot, freeAgentSlot, freeStagedSlot,
  snapshotAgentsForRender, advanceAgentSprites, serializeAgentStore, deserializeAgentStore, buildSpatialHash,
  buildAgentOctree,
  resolvePositionalCollisions,
  formBond, breakBond, bondSlotIndex, setBondFields, drainAgentBondRequests, sweepStaleBonds, divideAgent,
  primeAgentAttrWrite, swapAgentAttrs, computeAgentMaxHashBins, fixedHashReserve, searchBinEdge, AGENT_HASH_BIN_CAP,
  type AgentStore, type AgentSeedSpec, type AgentStatePayload, type AgentAttrSpec, type SpatialHash, type AgentOctree,
  type AgentLayoutExtras,
} from './agentEngine';
// GRA P6 — graph-global metrics (the measurement layer). Shared with
// scripts/verify-graph-rewrite.mjs, which recounts independently.
import {
  computeGraphMetrics, isGraphFrequencyMetric, GRAPH_METRICS,
  type GraphMetric, type GraphMetricPasses,
} from './graphMetrics';
import { DEFAULT_DIVIDE_PARTITION, type DividePartitionSpec } from '../../modeler/vpl/compiler/dividePartition';
import { agentWasmFailure, instantiateAgentWasm } from '../../modeler/vpl/compiler/agentWasm/compile';
import { buildAgentAbiArgs, findsNearby, type AgentAbiShape, type AgentAbiRuntime } from '../../modeler/vpl/compiler/agentAbi';
import { AGENT_GPU_ARRAY_CAP, computeAgentWebGPULayout, type AgentWebGPULayout } from '../../modeler/vpl/compiler/agentWebgpu/layout';
import {
  createAgentWebGPURuntime, destroyAgentWebGPURuntime, uploadAgentSoA, uploadAgentHash,
  uploadAgentControl, uploadAgentForceControl, dispatchAgentStep, readbackAgentPlaces, readbackAgentStep, uploadAgentSpawnCursor, resetAgentStopFlag,
  uploadAgentGeneration, uploadAgentChargeTree, uploadAgentSprings,
  uploadAgentField, readbackAgentField,
  primeAgentFieldFromGrid, foldAgentFieldToGrid,
  uploadAgentAux, uploadAgentIndicators, readbackAgentIndicators, uploadAgentBondStore, readbackAgentBondStore,
  ensureAgentResident, computeResidentHashParams, uploadAgentHashParams, dispatchResidentBatch, showResidentBatch, readbackAgentFrame,
  setupAgentDirectRender, uploadAgentRenderView, uploadAgentRenderView3D, uploadAgentViz, presentAgentsOnce, presentAgentsFromStore,
  setupAgentCompositeRender, presentAgentCompositeFromStore, debugReadCompositePixels,
  createAgentRenderOnlyRuntime, presentAgentRenderFromStore, destroyAgentRenderSurface,
  setAgentSpriteAtlas, spriteRenderActive, type AgentSpriteAtlasPayload,
  debugReadAgentPixels, uploadAgentRenderFields, uploadAgentColors,
  type AgentWebGPURuntime, type AgentPlaces, type AgentRenderSurface, type FieldArray, type AgentRenderView, type AgentRenderView3D, type AgentOMShaderInput,
} from './agentWebgpuRuntime';
// E1 device-leak metric (DEV/verification only — surfaced through the __e1bCounters
// probe so the "one adapter, balanced refcount" claim is reproducible from the
// committed tree; a page-side import() would get a DIFFERENT module instance).
import { sharedGpuRefCount, sharedGpuAdapterRequestCount, setSharedGpuEventSink, setSharedGpuLostHandler, NoGpuDevice, NoRoomOnGpu } from './sharedGpuDevice';
// RULE TRACE (P2) — the write-recording sandbox + the wire protocol. Both are
// DOM-free; `traceProtocol` carries no runtime import of the compiler (type-only),
// so the worker bundle is unchanged in weight for a non-tracing session.
import { countStates, countStatesOnGpu, type StateCounts } from './stateCounts';
import { runTrace, TraceSandboxEscape, TRACE_MAX_EVENTS, type TraceEvent, type TraceWrite } from './traceRunner';
import {
  TRACE_ROOT_STEP, TRACE_ROOT_INIT, TRACE_ROOT_GRID_INIT,
  TRACE_ROOT_AGENT_BEHAVIOUR, TRACE_ROOT_AGENT_INIT, TRACE_ROOT_AGENT_DIVISION,
  traceInputColorKey, traceOutputMappingKey, traceAgentOutputMappingKey, traceAgentInputMappingKey,
  type TraceCodes, type TraceRootKey, type TraceTarget, type TraceApproximateTerm,
  type SetTraceMsg, type SetStateCountsMsg, type TraceStateBreak, type RequestTraceMsg, type ClearTraceMsg,
} from './traceProtocol';

/** A camera/graphics view is either the 2D disc view or the Phase C 3D sphere view
 *  (distinguished by `mode: '3d'`). One setAgentCamera message carries either. */
type AgentRenderViewAny = AgentRenderView | AgentRenderView3D;
/** Route a view to the right uniform uploader by dimension. */
function applyAgentRenderView(rt: AgentRenderSurface, view: AgentRenderViewAny): void {
  if ((view as AgentRenderView3D).mode === '3d') uploadAgentRenderView3D(rt, view as AgentRenderView3D);
  else uploadAgentRenderView(rt, view as AgentRenderView);
}

interface AttrDef {
  id: string;
  type: string;
  isModelAttribute: boolean;
  defaultValue: string;
  /** Cell attributes only: value held by out-of-grid cells when boundary
   *  is "constant". When undefined/empty, boundary sentinel uses defaultValue. */
  boundaryValue?: string;
  tagOptions?: string[];
  /** Sub-attribute schema fields. When `parentAttributeId` is set, this attribute
   *  is "only well-defined" on cells whose parent's value is in `parentValues`.
   *  Used by the async pre-scrub and the indicator aggregation guard. The parent may be
   *  a sub-attribute too, so read them through `subAttrInfo` / `cellHasAttr`. */
  parentAttributeId?: string;
  /** Includes the states of `parentGroups`, resolved by the main thread. */
  parentValues?: string[];
  parentGroups?: string[];
  undefinedValue?: string;
  /** Generic Agent Platform: cell attributes only ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the agent field-access
   *  permission. Drives `fieldSpecs` (which cell attrs are threaded as
   *  `_field_<id>` into the agent loop). Inert on agent attributes. */
  agentAccess?: 'none' | 'read' | 'readWrite';
}

interface NeighborhoodDef {
  id: string;
  coords: Array<[number, number]>;
  /** 3D Grid CA: present on a 3D neighbourhood ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â entries are `[dr, dc, dl]`
   *  (row, col, layer offsets). When present it is the source of truth for the
   *  offset-table loop; `coords` stays populated (the 2D projection) so the
   *  stride (`coords.length`) and the 2D fallbacks still resolve. */
  coords3d?: Array<[number, number, number]>;
}

interface FacePatternDef {
  id: string;
  name: string;
  paletteId: string;
  layoutMode: 'edges' | 'edges+corners';
  faces: (string | null)[];
}
interface VariegatedPayload {
  sourceAttributeId: string;
  facePalettes: Array<{ id: string; labels: string[] }>;
  facePatterns: FacePatternDef[];
  /** Map from tagOption name ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ FacePattern.id. */
  facePatternAssignments: Record<string, string>;
}
interface InteractionTablePayload {
  id: string;
  /** Resolved row / column label lists for THIS table (a face palette ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
   *  ['none', ...labels], or a tag attribute ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ its tagOptions). The flat
   *  storage is `rowLabels.length * colLabels.length` Float64Array, indexed
   *  `(rowIdx * colLabels.length + colIdx)`. Rectangular tables supported. */
  rowLabels: string[];
  colLabels: string[];
  /** Sparse `[rowLabel][colLabel] ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ number`. Missing entries default to 0. */
  values: Record<string, Record<string, number>>;
  /** MULTI-AXIS (N-D) tables: per-axis dims + the dense row-major data
   *  (labels/values ride empty). Present ⇔ multi-axis. Normalized via
   *  `normalizeLookupTablePayload` — the flat storage is `Π dims` f64. */
  dims?: number[];
  data?: number[];
  /** Multi-axis only: per-axis intRange index offsets (for the layout's slot). */
  mins?: number[];
}

/** One GLOBAL periodic event as it crosses the wire — the compiled function source
 *  plus the cadence the WORKER tests. Mirrors `PeriodicEventCode` in compile.ts
 *  (the worker deliberately keeps no compiler import). `period ≥ 1` and
 *  `phase ∈ [0, period)` are already clamped by the compiler's shared
 *  `periodicParams`, so a divide-by-zero / dead phase is impossible here. */
interface PeriodicEventCodeMsg { period: number; phase: number; code: string }

interface InitMsg {
  type: 'init';
  width: number;
  height: number;
  /** 3D Grid CA: layer count. Absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 1 (a 2D grid, byte-identical). */
  depth?: number;
  attributes: AttrDef[];
  /** Generic Agent Platform: the AGENT attribute set (agent-only per-agent state,
   *  a separate id-space from `attributes`). Drives the agent SoA (buildAgentAttrSpecs
   *  maps these) + the `r_`/`w_` channel. Absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ empty (no agent attrs). */
  agentAttributes?: AttrDef[];
  /** P2 — the BOND attribute set (per-EDGE user state), pre-filtered by
   *  `bondAttrsOf` on the main thread. Drives the store's ragged bond-attribute
   *  regions + the `_bondAttr_<id>` ABI block. Absent → empty (no bond attrs). */
  bondAttributes?: AttrDef[];
  neighborhoods: NeighborhoodDef[];
  boundaryTreatment: string;
  updateMode: string;
  asyncScheme: string;
  stepCode: string;
  /** Optional per-cell init function source (loop-wrapped). When present, the
   *  reset handler runs it once after default values are applied and before
   *  the first color pass. */
  initCode?: string;
  /** Optional GLOBAL Grid Init Event function source (NOT loop-wrapped). Runs
   *  once on Reset + first load, after the per-cell init, to seed the grid. */
  gridInitCode?: string;
  /** GLOBAL Grid Periodic Event functions — one per `gridPeriodic` root, each with
   *  its resolved cadence. Fired at the TOP of a generation where
   *  `generation % period === phase`, before the agent + cell steps. */
  gridPeriodicCodes?: PeriodicEventCodeMsg[];
  /** "Skip Isolated Empty Cells" config (docs/PLAN_LARGE_GRID_PERF.md). Absent /
   *  disabled → the worker maintains no active set + the step runs the full loop. */
  skipIsolatedEmpty?: SkipIsolatedEmptyConfig;
  inputColorCodes: Array<{ mappingId: string; code: string }>;
  outputMappingCodes: Array<{ mappingId: string; code: string }>;
  /** Variegated Cells config. Undefined / absent ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ feature disabled, no
   *  orientation buffer / face-pattern lookup allocated. */
  variegated?: VariegatedPayload;
  /** Interaction Table model attributes. Empty array ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ no tables. Each table
   *  is flattened to a Float64Array of length `(labelCount + 1)Ãƒâ€šÃ‚Â²` and stored
   *  in `cachedInteractionTables[id]`. Live-tuned via updateInteractionTable. */
  interactionTables?: InteractionTablePayload[];
  /** Per-stop-event-node message, indexed by (_stopIdx - 1). */
  stopMessages?: string[];
  activeViewer: string;
  indicators?: IndicatorDef[];
  /** Wave 2: optional pre-compiled WASM step bytes (compiled on main thread). */
  wasmStepBytes?: Uint8Array;
  wasmStepError?: string;
  /** Pages of memory the module asks for: more than the layout has when a rule fills many lists. */
  wasmMinPages?: number;
  /** Names of every exported function in the WASM module ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â `step`,
   *  `inputColor_<sanitisedMappingId>`, `outputMapping_<sanitisedMappingId>`. */
  wasmExports?: string[];
  /** Compile-time viewer id -> int mapping (matches the WASM module's setColorViewer constants). */
  viewerIds?: Record<string, number>;
  /** Default useWasm flag (from model properties); user can flip via setUseWasm later. */
  useWasm?: boolean;
  /** Wave 3: WGSL shader source (single module containing step + outputMapping_*). */
  webgpuShaderCode?: string;
  webgpuShaderError?: string;
  /** Sanitised entry-point names so the worker can pick the right pipelines. */
  webgpuEntryPoints?: WebGPUEntryPoints;
  /** Buffer layout (offsets/sizes for attrs / nbrs / colors / etc). */
  webgpuLayout?: WebGPULayout;
  /** Default useWebGPU flag (from model properties); flipped via setUseWebGPU later. */
  useWebGPU?: boolean;
  /** B4B ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â WebGPU-only: how often (in generations) to read the GPU stop-flag
   *  back to CPU during a step batch. Default 1 (every step). Higher values
   *  amortise the per-step mapAsync stall but a stop event may surface up to
   *  K-1 generations late. */
  webgpuStopCheckInterval?: number;
  /** P7 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â optional OffscreenCanvas (transferred from the main thread). When
   *  present and WebGPU is enabled, the worker writes WebGPU output directly
   *  into the canvas via a present compute pipeline, eliminating the
   *  per-frame colors readback + sendColors round-trip. */
  webgpuCanvas?: OffscreenCanvas;
  webgpuCanvasWidth?: number;
  webgpuCanvasHeight?: number;
  /** True when the model uses setCellGlyph anywhere ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â drives allocation of
   *  the per-cell glyph overlay regions (codes + colours) in wasmMemory. */
  hasGlyphs?: boolean;
  /** Bond-Graph Agents: when true, the worker allocates the agent engine (the
   *  co-resident agent SoA + bond store) from `centerBased`. The lattice grid
   *  is always allocated too (agents are additive on top ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â v1 requires a grid). */
  agents?: boolean;
  /** CA-grid topology toggle. Absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ true. When false (an agents-only model)
   *  the worker skips the cell step + the neighbour-index tables so a large grid
   *  costs nothing (the agent loop is the only simulation). */
  gridCells?: boolean;
  centerBased?: CenterBasedConfig;
  /** How far the rules look for agents (`searchReach`): the size of the bins from the next start of a run on. */
  agentSearchReach?: number;
  /** Compiled agent rule-graph functions (Bond-Graph Agents, JS-only v1).
   *  `behaviourFn` runs once per agent each generation; division/bond fns land
   *  in later PRs. Absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ agents are inert (seed + render only). */
  agentBehaviourCode?: string;
  agentInitCode?: string;
  /** GLOBAL Population Periodic Event functions — one per `agentPeriodic` root,
   *  each with its resolved cadence. They take the Agent Init Event's ABI. */
  agentPeriodicCodes?: PeriodicEventCodeMsg[];
  agentDivisionCode?: string;
  agentColorViewer?: string;
  /** Agent Output Mappings: one per-agent colour-pass fn source per linked agent
   *  mapping. `runAgentColorPass` runs the one matching `agentColorViewer`. */
  agentOutputMappingCodes?: Array<{ mappingId: string; code: string }>;
  /** Agent INPUT Mappings (C->A): one SINGLE-agent fn source per agentInputMapping
   *  root. `paintAgentsColor` runs the one matching the brush's selected mapping,
   *  once per painted agent. JS-on-CPU on every agent target (event tempo). */
  agentInputMappingCodes?: Array<{ mappingId: string; code: string; channels: number; spawner?: boolean }>;
  /** Agent sprites: true when the model has sprite assets. Gates the per-agent
   *  sprite display buffers (reset before each colour pass + sliced into the
   *  render snapshot) so non-sprite agent models pay no extra per-step transfer. */
  agentHasSprites?: boolean;
  /** P4 — the STRUCTURAL REQUEST QUEUE stride (`D + 1`, the overflow bucket
   *  included), computed on the main thread by `bondReqSlotsForModel(model)`.
   *  Shipped on EVERY target because all three emitters BAKE this stride, so the
   *  store's array shapes must derive from the same number (the baked-offset
   *  lockstep). `1` (a model whose agent graph uses no queue verb) is the pre-P4
   *  single-slot shape. */
  agentBondReqSlots?: number;
  /** C9 / STEP 4 — which OPTIONAL per-agent SoA field groups this model
   *  allocates (`resolveAgentFieldGates(model)` on the MAIN thread). SHIPPED,
   *  never recomputed here, so the worker's store and the compiler's baked
   *  offsets / param list are one record. Absent ⇒ all groups (pre-C9). */
  agentFieldGates?: AgentFieldGates;
  /** P5 — the DIVISION BOND PARTITION table (one entry per DISTINCT Divide Agent
   *  partition spec, in the compiler's first-encounter order). The compiled agent
   *  code writes a 1-based code into `divideRequest`; the structural phase looks
   *  the spec up here. Absent / empty ⇒ every division uses
   *  `DEFAULT_DIVIDE_PARTITION` (the pre-P5 geometric split). See
   *  [dividePartition.ts](../../modeler/vpl/compiler/dividePartition.ts). */
  agentDividePartitions?: DividePartitionSpec[];
  /** D3 — the Division Event wires its `siblingId` output, so the `division` ABI
   *  carries the trailing `__siblingId` scalar. SYMMETRICALLY gated: the worker
   *  passes the arg only when this is set (see divisionUse.ts / agentAbi.ts). */
  agentUsesDivisionSibling?: boolean;
  /** D4 — the Division Event's subtree issues structural requests, so the
   *  `division` ABI carries the request-QUEUE block AND the structural phase runs
   *  a SECOND `drainAgentBondRequests` after the division events. */
  agentUsesDivisionRequests?: boolean;
  /** PR5 (C-D1): true when the agent graph reads/writes the cell field
   *  (sampleField / fieldGradient / readCellsUnder / affectCellsUnder /
   *  secreteToField). Drives the WebGPU-grid field bridge: only a field model
   *  needs the per-generation attrs CPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂGPU readback/upload around runAgentStep
   *  (a no-field model's agent loop never touches `readAttrs`). */
  agentUsesField?: boolean;
  /** P1 (the dead density scan): whether ANY reachable agent node consumes the
   *  per-agent density — `neighbourDensity` reads it, `divideAgent`'s degenerate
   *  axis fallback reads it. When false AND engine physics is off, the force
   *  pass skips its whole neighbour scan (~70% of a custom-force model's
   *  force-pass cost). Absent → true (the historical always-scan). */
  agentUsesDensity?: boolean;
  /** What rules read of the whole model, and what its events change (graphScans). */
  ruleUse?: RuleUse;
  /** PR7c GPU residency: the agent graph has NO structural / spawn / radius-write
   *  nodes (divideAgent, killAgent, formBond, breakBond, createAgent,
   *  addAgentToWorld, setAgentRadius, setTargetRadius) — one of the eligibility
   *  conditions for running whole batches GPU-resident. Absent → false. */
  agentResidencyClean?: boolean;
  /** PR6b-1: the resolved agent compile target ('js' default). When 'wasm' the
   *  worker backs the AgentStore on a WebAssembly.Memory (views at baked offsets)
   *  and runs the compiled `agentWasmBytes` behaviour loop instead of the JS one.
   *  The clamp lives in `agentTargetOf` (SimulatorView) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the worker trusts it. */
  agentTarget?: 'js' | 'wasm' | 'webgpu';
  /** PR6b-1: the compiled agent-behaviour WASM module bytes (only when
   *  `agentTarget === 'wasm'`). Instantiated against the agent store's memory +
   *  the host math funcs; absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the JS behaviour fn runs. */
  agentWasmBytes?: Uint8Array;
  /** Ordered non-sentinel setCellLooks mappingIds the WASM behaviour references ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
   *  the worker passes `indexOf(activeViewer)` as the behaviour's trailing
   *  `activeViewerIdx` arg (JS `_isV_` guard parity). */
  agentWasmViewerGuardIds?: string[];
  /** FULL-COVERAGE WASM agent port: the extra-region sizing the wasmBacked store
   *  reserves (model attrs / indicators / lookup tables / cell fields / array
   *  scratch) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the SAME extras the compiler built the module's layout from. The
   *  worker copies the external regions in/out around the WASM behaviour call. */
  agentLayoutExtras?: AgentLayoutExtras;
  /** Layout-lockstep signature of the layout the WASM agent module was compiled
   *  against. The worker REFUSES to instantiate when its own store layout
   *  disagrees (→ JS fallback + a loud error) — a mismatch means the hash /
   *  scratch / lookup-table / field regions sit at different offsets in the
   *  store vs the module (silent wrong-offset reads/writes). */
  agentWasmLayoutSig?: { maxHashBins: number; totalBytes: number; scratchBytes: number };
  /** PR7 G3-runtime: the compiled WebGPU agent shaders (only when
   *  `agentTarget === 'webgpu'`). The behaviour shader is the per-agent loop; the
   *  force shader is the standalone integrator. The worker builds a dedicated
   *  agent WebGPU runtime + dispatches both per step. Absent / any failure ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the
   *  JS behaviour fn + JS force loop run. */
  agentWebgpuBehaviourShader?: string;
  agentWebgpuForceShader?: string;
  /** The GPU agent layout dims (maxAgents + the hash reserve) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the worker
   *  re-derives the GPU SoA layout from these so the upload offsets match the
   *  compiled shaders. */
  agentWebgpuMaxAgents?: number;
  agentWebgpuMaxHashBins?: number;
  /** The FULL GPU agent layout the shaders compiled against (carries the
   *  universal-node region bases ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â auxF32 / indicators / bondStore / 3D z fields).
   *  The worker binds + uploads against this EXACT layout (no recompute mismatch). */
  agentWebgpuLayout?: AgentWebGPULayout;
  /** A2 — the render-only GPU agent layout for a CPU (JS/WASM) render-eligible
   *  model (maxAgents + the x/y/radius bases). The worker builds a render-only
   *  surface from it (no compute pipelines). Absent on a webgpu target. */
  agentRenderLayout?: AgentWebGPULayout;
  /** True when the behaviour writes the i32 SoA (setAgentType) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the runtime binds
   *  agentI32 read_write + reads the type run back. */
  agentWebgpuUsesI32Write?: boolean;
  /** Which universal bindings the shader actually declares (so the runtime binds
   *  matching entries ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a declared-but-unused global is stripped ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ bind mismatch). */
  agentWebgpuUsage?: { usesBondStore?: boolean; usesBondStoreWrite?: boolean; usesIndicators?: boolean; usesAux?: boolean; usesSpawn?: boolean; usesStop?: boolean; flagsFullLists?: boolean; listsCanFill?: boolean; usesForceScatter?: boolean; usesGeneration?: boolean; usesSpriteWrite?: boolean };
  /** A1.5 — the per-mapping GPU Agent Output-Mapping colour-pass WGSL modules (the
   *  runtime builds one pipeline each; the active agent viewer selects which runs). */
  agentWebgpuOmShaders?: AgentOMShaderInput[];
}

// reqId: optional Overseer correlation id ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â echoed on the resulting `stepped`
// (and the step case's `stopEvent` posts) so the main-thread OverseerRuntime
// can match its batch acks and never mistake a residual play-pipeline /
// mutation `stepped` for one of its own.
interface StepMsg { type: 'step'; count: number; activeViewer: string; skipColorPass?: boolean; reqId?: number }
/** Ask the in-flight step batch to stop at its next CHUNK BOUNDARY (see
 *  STEP_CHUNK_BUDGET_MS). Pure control plane: it touches no simulation state, so
 *  it is the ONE message handled ahead of the async-batch deferral guard —
 *  deferring it would replay it after the batch it was meant to shorten. The
 *  batch still posts exactly one `stepped`; it just carries fewer generations.
 *  An Overseer batch (reqId set) is a FIXED-count run and ignores it. */
interface CancelStepMsg { type: 'cancelStep' }
interface PaintMsg {
  type: 'paint';
  /** `layer` (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0) is the 3D Z coordinate; 2D paints omit it. */
  cells: Array<{ row: number; col: number; layer?: number }>;
  mappingId: string;
  /** Parameterized Input Mappings: the flat CHANNEL payload, one number per
   *  resolved channel of the mapping's declared `parameters`, in declared order.
   *  A mapping with no declared parameters resolves LEGACY and this is exactly
   *  `[r, g, b]` — so the compiled fns are called identically. MESSAGE-level, not
   *  per-cell: all five paint producers read one brush state per stroke, so a
   *  per-cell copy was dead generality (and an allocation per painted cell). */
  values: number[];
  activeViewer: string;
}
/** Manual Brush ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â runtime-only special Input Mapping. Bypasses any compiled
 *  InputColor function and writes each `sets` entry directly into
 *  `readAttrs[attrId][idx]` for every painted cell. Sub-attributes honour
 *  per-cell skip: a sub-attr write is suppressed on a cell whose effective
 *  parent value (the brush's parent value if the parent is also in `sets`,
 *  otherwise the cell's current `readAttrs[parentId][idx]`) is not in the
 *  schema-declared `parentValues`. */
interface PaintManualMsg {
  type: 'paintManual';
  cells: Array<{ row: number; col: number; layer?: number }>;
  /** Only attributes the user marked "Set". Pre-encoded by the UI using
   *  encodeAttrValue() so the worker doesn't repeat the stringÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢number switch. */
  sets: Array<{ attrId: string; value: number }>;
  activeViewer: string;
}
interface ResetMsg { type: 'reset'; activeViewer: string; reqId?: number }
interface RecompileMsg { type: 'recompile'; stepCode: string; initCode?: string; gridInitCode?: string; gridPeriodicCodes?: PeriodicEventCodeMsg[]; skipIsolatedEmpty?: SkipIsolatedEmptyConfig; inputColorCodes: Array<{ mappingId: string; code: string }>; outputMappingCodes: Array<{ mappingId: string; code: string }>; stopMessages?: string[]; updateMode: string; asyncScheme: string; wasmStepBytes?: Uint8Array; wasmStepError?: string; wasmMinPages?: number; wasmExports?: string[]; viewerIds?: Record<string, number>; webgpuShaderCode?: string; webgpuShaderError?: string; webgpuEntryPoints?: WebGPUEntryPoints; webgpuLayout?: WebGPULayout; webgpuStopCheckInterval?: number; variegated?: VariegatedPayload; interactionTables?: InteractionTablePayload[]; agentBehaviourCode?: string; agentInitCode?: string; agentPeriodicCodes?: PeriodicEventCodeMsg[]; agentDivisionCode?: string; agentColorViewer?: string; agentOutputMappingCodes?: Array<{ mappingId: string; code: string }>; agentInputMappingCodes?: Array<{ mappingId: string; code: string; channels: number; spawner?: boolean }>; agentHasSprites?: boolean; agentBondReqSlots?: number; agentFieldGates?: AgentFieldGates; agentDividePartitions?: DividePartitionSpec[]; agentUsesDivisionSibling?: boolean; agentUsesDivisionRequests?: boolean; centerBased?: CenterBasedConfig; agentSearchReach?: number; agentUsesField?: boolean; agentUsesDensity?: boolean; ruleUse?: RuleUse; agentResidencyClean?: boolean; agentTarget?: 'js' | 'wasm' | 'webgpu'; agentWasmBytes?: Uint8Array; agentWasmViewerGuardIds?: string[]; agentLayoutExtras?: AgentLayoutExtras; agentWasmLayoutSig?: { maxHashBins: number; totalBytes: number; scratchBytes: number }; agentWebgpuBehaviourShader?: string; agentWebgpuForceShader?: string; agentWebgpuMaxAgents?: number; agentWebgpuMaxHashBins?: number; agentWebgpuLayout?: AgentWebGPULayout; agentRenderLayout?: AgentWebGPULayout; agentWebgpuUsesI32Write?: boolean; agentWebgpuUsage?: { usesBondStore?: boolean; usesBondStoreWrite?: boolean; usesIndicators?: boolean; usesAux?: boolean; usesSpawn?: boolean; usesStop?: boolean; flagsFullLists?: boolean; listsCanFill?: boolean; usesForceScatter?: boolean; usesGeneration?: boolean; usesSpriteWrite?: boolean }; agentWebgpuOmShaders?: AgentOMShaderInput[] }
interface UpdateLookupTableMsg {
  type: 'updateLookupTable';
  attrId: string;
  rowLabels: string[];
  colLabels: string[];
  values: Record<string, Record<string, number>>;
  /** MULTI-AXIS (N-D) tables: per-axis dims + the dense row-major data (the
   *  legacy labels/values fields ride empty). Present ⇔ multi-axis. */
  dims?: number[];
  data?: number[];
}
interface UpdateModelAttrsMsg { type: 'updateModelAttrs'; attrs: Record<string, number>;
  /** Counts the changes the user interface made; echoed in `stepped`, so a value measured
   *  before the last change does not undo it on screen. */
  seq?: number }
interface ImportImageMsg { type: 'importImage'; pixels: Uint8ClampedArray; mappingId: string; activeViewer: string;
  /** "Mapping Cells" paste-centered: write only this sub-region (cells outside
   *  are preserved). `pixels` is then sized region.w*region.h (row-major). Absent
   *  ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the classic full-grid import (pixels sized total). */
  region?: { row: number; col: number; w: number; h: number };
  /** Parameterized Input Mappings ONLY: WHERE each resolved channel gets its
   *  per-cell value — one entry per channel, in the flat channel order (the ABI
   *  order). ABSENT for a LEGACY mapping, whose per-cell payload is exactly
   *  `[r, g, b]` — so the legacy import is byte-for-byte unchanged. */
  channels?: ImageChannelSource[] }
/** CSV import (grid flavour): write a row-major block of PER-CELL values into ONE
 *  cell attribute. Distinct from `paintManual` (which carries ONE shared value
 *  for every cell) and from `importImage` (which routes colours through a
 *  Colour→Attribute mapping). `values` is length width*height, transferred.
 *  CONVENTION: block row r, column c → grid (row r, col c) of `layer`; cells
 *  outside the grid are ignored, cells the block does not cover are untouched. */
interface ImportGridValuesMsg {
  type: 'importGridValues';
  attrId: string;
  width: number; height: number;
  /** 3D target layer (default 0). A 2D table cannot fill a volume. */
  layer?: number;
  values: Float64Array;
  activeViewer: string;
}

interface IndicatorDef {
  id: string;
  kind: string;
  dataType: string;
  defaultValue: string;
  accumulationMode: string;
  tagOptions?: string[];
  linkedAttributeId?: string;
  linkedAggregation?: string;
  binCount?: number;
  /** Spatial X-axis (linked-only). 'rows'/'columns' turn the indicator into a
   *  live position histogram (chromatogram); absent/'generation' = time-history. */
  xAxis?: string;
  spatialBinMode?: string;
  spatialBinCount?: number;
  spatialBinSize?: number;
  /** bool/tag frequency only: subset of category values to chart (absent = all). */
  trackedValues?: string[];
  /** GRA P6 — `graph` kind only: which graph-global quantity to measure
   *  (a `GraphMetric`; absent ⇒ nodeCount). */
  graphMetric?: string;
  /** kind `category` only (`categorySlots.ts`): which one, of which indicator. */
  counts?: { of: string; category: string };
  watched: boolean;
}

interface UpdateIndicatorsMsg { type: 'updateIndicators'; indicators: IndicatorDef[]; attributes: AttrDef[] }
interface GetStateMsg { type: 'getState' }
/** DEV/test-only: force the shared xorshift32 RNG seed (PR6b-2 bit-parity test). */
interface SetRngSeedMsg { type: 'setRngSeed'; seed: number }
/** E1b DEV probe (verification only; the app never sends it). */
interface E1bCountersMsg { type: '__e1bCounters' }
/** DEV/verification only: present the agent frame and summarise the presented
 *  pixels (the pane is routinely occluded, so a main-thread read of the
 *  transferred canvas returns transparent). */
interface AgentPixelsMsg { type: '__agentPixels'; box?: { x: number; y: number; w: number; h: number } }
/** C3 (P4) — the SUPPORTED fast-path diagnostics request. Unlike the `__`-prefixed
 *  probes above this is a first-class message the app sends when the user opens
 *  the diagnostics popover (and while it stays open). ON DEMAND ONLY — never per
 *  step: every field is read from state the worker already maintains, so the
 *  reply costs one predicate evaluation. */
interface GetDiagnosticsMsg { type: 'getDiagnostics' }
/** GRA P6 DEV probe: the graph-indicator work counters — the EVIDENCE for
 *  "zero cost when unused" (a model with no graph indicator reports 0/0/0) and
 *  for "componentCount is opt-in" (its union-find pass counter stays 0 unless an
 *  indicator asks). Verification only; the app never sends it. */
interface GraphIndicatorStatsMsg { type: '__graphIndicatorStats' }
/** E2 DEV probe: read composited pixels back (occlusion-safe verification). */
interface CompositeReadbackMsg { type: '__compositeReadback'; points: Array<[number, number]> }
interface LoadStateMsg {
  type: 'loadState';
  width: number;
  height: number;
  attributes: Record<string, { type: string; buffer: ArrayBuffer }>;
  modelAttrs: Record<string, number>;
  /** What Reset goes back to, where rules had changed `modelAttrs`. */
  startModelAttrs?: Record<string, number>;
  colors: ArrayBuffer;
  orderArray?: ArrayBuffer;
  /** Bond-Graph Agents: the agent SoA + bond store snapshot (PR-B1). */
  agents?: AgentStatePayload;
  activeViewer: string;
  /**
   * Optional correlation id echoed back on a dedicated `stateLoaded` post when
   * the restore has LANDED. The main thread uses it to end the progress bar it
   * raised for a board-carrying preset / `.gcastate` load.
   *
   * It needs its OWN message type rather than riding `stepped`: while playing,
   * `stepped` messages flow constantly, so "the next stepped" is not the
   * restore's ack — and this handler may itself be DEFERRED (a step batch in
   * flight) and replayed later, so only the handler can say when it ran.
   * Deliberately a separate id namespace from the Overseer's `reqId` (which
   * rides `step`/`reset` and is echoed on `stepped`).
   */
  reqId?: number;
}

// --- Region clipboard messages (for Ctrl+C/V/X on the simulator) ---
// THE REGION BOX IS 3D: a (layer, row, col) origin + a (d, h, w) extent, in
// ABSOLUTE grid axes. `layer`/`d` are OPTIONAL and default to 0 / 1, which
// reproduces the historical single-layer rectangle byte-for-byte (cellIndexOf
// (0,r,c) IS r*width+c). A mask, when present, is Uint8 of length w*h*d indexed
// `(dl*h + dr)*w + dc` - at d===1 that collapses to the historical `dr*w + dc`.
interface ReadRegionMsg {
  type: 'readRegion';
  row: number; col: number; w: number; h: number;
  /** 3D Grid CA: origin layer of the box (absent -> 0). */
  layer?: number;
  /** 3D Grid CA: layer extent of the box (absent -> 1 = a single slice). */
  d?: number;
}
interface WriteRegionMsg {
  type: 'writeRegion';
  row: number; col: number; w: number; h: number;
  /** 3D Grid CA: layer extent of the box (absent -> 1). */
  d?: number;
  /** 3D Grid CA: target layer for the 2D stamp (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0). */
  layer?: number;
  attributes: Record<string, { type: string; buffer: ArrayBuffer }>;
  /** Optional shape mask (Uint8 buffer, length w*h, row-major). When present,
   *  only cells with mask !== 0 are written ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so a non-rectangular brush
   *  (circle/ring) pastes its shape and leaves the surrounding cells intact.
   *  Absent = full rectangle (the historical behaviour). */
  mask?: ArrayBuffer;
  activeViewer: string;
}
interface ClearRegionMsg {
  type: 'clearRegion';
  row: number; col: number; w: number; h: number;
  /** 3D Grid CA: layer extent of the box (absent -> 1). */
  d?: number;
  /** 3D Grid CA: target layer for the 2D stamp (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0). */
  layer?: number;
  /** Optional shape mask ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â see WriteRegionMsg. A masked clear (Ctrl+X cut)
   *  removes only the shape's cells, matching the masked copy. */
  mask?: ArrayBuffer;
  activeViewer: string;
}
interface SetUseWasmMsg {
  type: 'setUseWasm';
  enabled: boolean;
}
interface SetUseWebGPUMsg {
  type: 'setUseWebGPU';
  enabled: boolean;
}
/** Dev-mode parity helper: trigger a GPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU readback of attrsRead so the
 *  main thread can compare to a JS-target run. Exposed via the existing
 *  `window.__simWorker` console hook. The worker posts back a `webgpuReadback`
 *  message with the current cell-attribute typed arrays. */
interface ReadbackWebGPUMsg { type: 'readbackWebGPU' }
interface ColorPassMsg { type: 'colorPass'; activeViewer: string }
/** Toggle GIF recording: when enabled, the worker readbacks the colors
 *  buffer after each color pass and includes it in the stepped message so
 *  the main thread can capture frames. Restores recording functionality
 *  under WebGPU direct render (where srcCanvas's 2D context is unavailable
 *  on the main thread). Cost (the per-frame readback) is paid only while
 *  recording. */
interface SetRecordingMsg { type: 'setRecording'; enabled: boolean; needColors?: boolean }
/** Late-binding canvas attach: the main thread defers transferControlToOffscreen
 *  until the WebGPU runtime is confirmed ready, so the JS-fallback period during
 *  init can still putImageData onto a regular canvas. Worker switches to direct
 *  render upon receipt. */
interface AttachCanvasMsg { type: 'attachCanvas'; canvas: OffscreenCanvas; width: number; height: number }
/** One-shot colors readback for screenshot. Under WebGPU direct render the
 *  main thread's srcCanvas is a transferred OffscreenCanvas placeholder whose
 *  2D-context APIs (getImageData, toBlob) all fail; instead it asks the worker
 *  for a fresh colors snapshot, builds an offscreen 2D canvas, and toBlob's. */
interface RequestColorsSnapshotMsg { type: 'requestColorsSnapshot'; tag?: string }
/** Inspect-cell subscription. The main thread keeps a (possibly empty) set of
 *  cell indices the user is inspecting via the Shift+LMB popup; the worker
 *  echoes attribute values back via `inspectCellsData` after every step and
 *  immediately on subscription change. Declarative (replaces the prior set). */
interface SetInspectCellsMsg { type: 'setInspectCells'; cellIdxs: number[] }
/** Defensive WebGPU repaint trigger. Main thread sends this on visibility-
 *  return so the canvas refreshes if the OffscreenCanvas was left in an
 *  unpresented state by a soft recompile that ran while the simulator was
 *  hidden (the device-swap inside startWebGPUInit can lose the visible
 *  content despite dispatching a present internally). Idempotent + cheap. */
interface RefreshDisplayMsg { type: 'refreshDisplay' }

// --- L1 worker-side voxel render (3D grids on the WebGPU target) ---
/** Late-binding voxel-canvas attach (the 3D sibling of AttachCanvasMsg): the main
 *  thread transfers a display-pixel-sized OffscreenCanvas once the grid WebGPU
 *  runtime is ready. The worker builds the compaction + indirect-draw pipelines,
 *  presents once, and acks with `voxelRenderStatus`. */
interface AttachVoxelCanvasMsg { type: 'attachVoxelCanvas'; canvas: OffscreenCanvas; width: number; height: number }
/** Camera + lighting + clip uniform for the voxel render (orbit/pan/zoom/settings).
 *  Present-only (no step). Computed on the MAIN thread with the same
 *  sceneCameraMatrices / lightWorldDirFor helpers gl3d uses. */
interface SetGridCameraMsg { type: 'setGridCamera'; view: VoxelRenderView }
/** UI-sync toggle for the GRID (the agent `setAgentUiSync` sibling): while ON the
 *  worker reads the colours back each frame and ships them (features that need the
 *  CPU colours mirror: gl3d frame rendering + picking, recording, inspect). While
 *  OFF the voxel render owns the display and nothing crosses the wire. Default ON. */
interface SetGridUiSyncMsg { type: 'setGridUiSync'; on: boolean }
/** Which SCENE-ANCHORED geometry the free-mode voxel render draws: the wireframes
 *  (mirrors gl3d's Viz3D axes/grid/bounds toggles) and the BRUSH INTERACTION PLANE
 *  (`plane` null when the toggle is off). The worker's voxel renderer draws these
 *  into its canvas depth-tested against the cubes; gl3d stops drawing them in free
 *  mode, where its transparent overlay canvas would always composite them in front. */
interface SetGridVizMsg {
  type: 'setGridViz'; axes: boolean; grid: boolean; bounds: boolean;
  plane?: { axis: 'x' | 'y' | 'z'; pos: number } | null;
}
/** Re-present the voxel frame (tab-refocus / soft-recompile analogue of
 *  refreshDisplay). */
interface RefreshGridDisplayMsg { type: 'refreshGridDisplay' }
/** DEV probe (verification only; the app never sends it): present one voxel frame
 *  and read the indirect draw args back, so a test can assert the GPU-computed
 *  instance count against an independently computed visible-cell count. */
interface VoxelReadbackMsg { type: '__voxelReadback'; sample?: number }

// --- Bond-Graph Agents messages ---
/** Lay down N agents (the seed brush / Reset / headless seeding). Positions are
 *  in continuous WORLD coordinates. Overflow past maxAgents is reported back. */
interface SeedAgentsMsg {
  type: 'seedAgents';
  agents: Array<{ x: number; y: number; z?: number; radius?: number; lineage?: number }>;
  /** PR3 seed config: per-attribute initial values (pre-encoded via
   *  encodeAttrValue, like paintManual) applied to each newly-seeded agent. */
  sets?: Array<{ attrId: string; value: number }>;
  activeViewer: string;
}
/** On-demand single-agent inspector read (NOT a fattened render snapshot). The
 *  worker replies with an `agentState` message carrying geometry/velocity/type
 *  + per-agent attribute values + the bond list. A non-live id replies null. */
interface GetAgentStateMsg { type: 'getAgentState'; id: number }
/** Move agents to new world positions (the Move brush). Writes x/y AND
 *  xNext/yNext so the next integration doesn't snap back; wraps/clamps to the
 *  world per `torus`. */
interface MoveAgentsMsg { type: 'moveAgents'; moves: Array<{ id: number; x: number; y: number; z?: number }>; torus: boolean; activeViewer: string }
/** Push / Pull brush: RADIALLY displace every live agent within `radius` of a
 *  brush centre, with the magnitude falling off linearly to zero at the rim —
 *  the "shove things aside / gather them in" counterpart to Move (which is a
 *  rigid, distance-independent translation of a footprint).
 *
 *  `strength` is SIGNED and already carries the caller's frame dt: it is the
 *  world-unit displacement applied AT THE CENTRE for this tick (+ = outward =
 *  push, - = inward = pull). Scaling by dt on the main thread is what makes the
 *  Intensity setting frame-rate independent (a 144 Hz display would otherwise
 *  push 2.4x faster than a 60 Hz one).
 *
 *  Writes x AND xNext (the moveAgents discipline — writing only x lets the next
 *  position commit snap the agent back) and wraps/clamps per `torus`. Position
 *  only, NO velocity kick: a kick accumulates (at momentum 0.9 a sustained hold
 *  converges to ~10x the per-frame step; at momentum 1.0 boundedness depends on
 *  the model's own graph-side friction), whereas a displacement is well defined
 *  for every Motion mode, momentum value and compile target.
 *
 *  ONE handler serves 2D and 3D — `z` is read only when worldDepth > 1. */
interface NudgeAgentsMsg {
  type: 'nudgeAgents';
  x: number; y: number; z?: number;
  radius: number; strength: number;
  torus: boolean; activeViewer: string;
}
/** Allocate a single agent (free-list first). REJECTS + surfaces on overflow. */
interface CreateAgentMsg {
  type: 'createAgent';
  x: number; y: number; z?: number; radius?: number;   // z: 3D layer (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0)
  activeViewer: string;
}
/** Kill the agents at the given ids (the kill brush). */
interface KillAgentsMsg { type: 'killAgents'; ids: number[]; activeViewer: string }
/** Write user attributes onto the agents at the given ids (the agent paint
 *  brush). Values pre-encoded via encodeAttrValue (like paintManual). */
interface PaintAgentsMsg {
  type: 'paintAgents';
  ids: number[];
  sets?: Array<{ attrId: string; value: number }>;
  /** Optional geometry overwrite (the Edit brush): radius / velocity / absolute
   *  position. Position writes x AND xNext (the moveAgents discipline) and
   *  wraps/clamps per `torus`. */
  geom?: { radius?: number; vx?: number; vy?: number; vz?: number; x?: number; y?: number; z?: number };
  torus?: boolean;
  activeViewer: string;
}
/** Agent PAINT (C->A): run one Agent Input Mapping graph on each listed agent,
 *  with the brush colour on its `r`/`g`/`b` value-outs. The agent analogue of the
 *  cell `paint` message (which runs a compiled `inputColor` fn per painted cell)
 *  — the graph, not the message, decides what the colour means. Sequential +
 *  single-agent; a mapping with no graph is a no-op. In AGENT_GPU_DEFER_TYPES
 *  (a mutation: deferred during an in-flight GPU readback + invalidates the
 *  resident GPU copy, like paintAgents). */
interface PaintAgentsColorMsg {
  type: 'paintAgentsColor';
  ids: number[];
  /** The flat CHANNEL payload — structurally IDENTICAL to `PaintMsg.values`
   *  (cells and agents share one protocol shape). Legacy = `[r, g, b]`. */
  values: number[];
  /** The agent INPUT mapping (`isAttributeToColor === false`) whose graph runs. */
  mappingId: string;
  activeViewer: string;
}
/** Agent SPAWNER brush (C->A, `brushKind: 'spawner'`): run one Agent Input
 *  Mapping graph ONCE PER BRUSH APPLICATION with NO self — it receives the
 *  brush's world position + radius and creates the agents itself (Create Agent →
 *  set-by-handle → Add Agent To World), exactly as the Agent Init Event does.
 *
 *  `points` is a LIST so a drag ships one message per frame (the rAF-batched
 *  brush discipline) rather than one per pointermove: the fn runs once per point,
 *  in order. In AGENT_GPU_DEFER_TYPES like every other agent mutation. */
interface SpawnAgentsBrushMsg {
  type: 'spawnAgentsBrush';
  /** One brush application per entry, in stroke order. `z` is read only in a 3D
   *  world (the agent world IS the grid frame 1:1). */
  points: Array<{ x: number; y: number; z?: number }>;
  /** The brush's world-unit radius — what the graph distributes agents inside. */
  radius: number;
  /** The flat CHANNEL payload (the mapping's declared parameters). */
  values: number[];
  mappingId: string;
  activeViewer: string;
}
/** Remove ALL agents (Reset). */
interface ClearAgentsMsg { type: 'clearAgents'; activeViewer: string }
/** Agent clipboard COPY read: batch-read the given agents' full spec (position,
 *  radius, velocity, all agent-attribute values). Replies `agentsRead`. Joins
 *  the one-shot staleness READERS (like getAgentState) so a free-mode copy is
 *  never stale. */
interface ReadAgentsMsg { type: 'readAgents'; ids: number[] }
/** Agent clipboard PASTE: create one agent per spec (per-agent position /
 *  radius / velocity / attribute sets — unlike seedAgents' shared sets).
 *  Overflow past maxAgents drops the excess + posts agentOverflow. In
 *  AGENT_GPU_DEFER_TYPES (deferred during GPU step batches + invalidates the
 *  resident GPU copy like every mutation). */
interface PasteAgentsMsg {
  type: 'pasteAgents';
  agents: Array<{ x: number; y: number; z?: number; radius?: number; vx?: number; vy?: number; vz?: number; sets?: Array<{ attrId: string; value: number }> }>;
  torus?: boolean;
  activeViewer: string;
}
/** AW-MEM (PR6a) DEV-only: force the AgentStore onto a WebAssembly.Memory (views
 *  at baked offsets) even for the `js` target, then re-init agents ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
 *  JS-on-views proof. */
interface SetAgentWasmBackedMsg { type: '__setAgentWasmBacked'; wasmBacked: boolean }
/** Manual glue: bond two agents (the glue brush). */
interface FormBondMsg { type: 'formBond'; a: number; b: number; activeViewer: string }
/** Manual cut: break the bond between two agents (the cut brush). */
interface BreakBondMsg { type: 'breakBond'; a: number; b: number; activeViewer: string }
/** On-demand single-BOND inspector read — the edge sibling of `getAgentState`.
 *  Replies `bondState` with the slot's built-ins (rest length / stiffness /
 *  type label), its per-EDGE user attribute values, and the CURRENT (torus-
 *  folded) length. A bond that no longer exists replies `live: false`. Joins the
 *  one-shot staleness READERS so a free-mode WebGPU model never reads stale
 *  agent positions into the length. */
interface GetBondStateMsg { type: 'getBondState'; a: number; b: number }
/** Edit one bond from the simulator's bond inspector. Writes BOTH slots via
 *  `setBondFields` (invariant I2 — a bond is one object stored twice). Absent
 *  fields are left alone; `attrs` values are pre-encoded (encodeAttrValue), like
 *  paintManual / paintAgents. In AGENT_GPU_DEFER_TYPES (a mutation: deferred
 *  during an in-flight GPU readback + invalidates the resident GPU copy, so the
 *  next bond-store upload carries the edit). */
interface SetBondStateMsg {
  type: 'setBondState';
  a: number; b: number;
  restLength?: number; stiffness?: number;
  attrs?: Array<{ attrId: string; value: number }>;
  activeViewer: string;
}
/** Runtime per-layer "simulate" toggles (the simulator Layers panel). Gates the
 *  cell step (`runStep`/`runStepWebGPU`) and/or the agent step (`runAgentStep`) in
 *  the generation loop WITHOUT a recompile, so the user can freeze either layer and
 *  watch the other evolve. Both default true ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ byte-identical to no message. */
interface SetSimLayersMsg { type: 'setSimLayers'; simulateCells: boolean; simulateAgents: boolean }
/** Render-snapshot CONTENTS toggle: ship per-agent velocity (vx/vy[/vz]) in the
 *  agent render snapshot even for a non-sprite model. Set while the simulator's
 *  vision-cone display is on — the cones need a heading, and `vx/vy` are
 *  otherwise gated on sprites (P2 slim). Default OFF → byte-identical payload.
 *  Runtime UI toggle, re-published by initWorkerWithDimensions on a worker
 *  reinit (the setSimLayers discipline). */
interface SetAgentSnapshotVelocityMsg { type: 'setAgentSnapshotVelocity'; on: boolean }
// --- A1 direct agent render ---
/** Late-binding agent-canvas attach (clone of AttachCanvasMsg): the main thread
 *  transfers a display-pixel-sized OffscreenCanvas once the agent WebGPU runtime
 *  is ready. The worker sets up the render pipeline + presents once, then acks
 *  with `agentRenderStatus`. */
interface AttachAgentCanvasMsg { type: 'attachAgentCanvas'; canvas: OffscreenCanvas; width: number; height: number; composite?: boolean }
/** Camera + tiling + graphics options for the agent render (world→screen +
 *  torus copies + outline/glow/bg). Present-only (no step). */
interface SetAgentCameraMsg { type: 'setAgentCamera'; view: AgentRenderViewAny }
/** UI-sync toggle: while ON the worker reads the GPU agent state back each frame
 *  and ships the render snapshot (features that need CPU agent state). While OFF
 *  the resident batch skips the readback (free-running). Default ON. */
interface SetAgentUiSyncMsg { type: 'setAgentUiSync'; on: boolean }
/** Which scene-anchored geometry (bounds / floor grid / origin axes + the BRUSH
 *  INTERACTION PLANE) the 3D agent free-mode render draws — the agent sibling of
 *  `setGridViz`. gl3d stops drawing them in its overlays-only path, so the worker
 *  owns them (depth-tested against the spheres). */
interface SetAgentVizMsg {
  type: 'setAgentViz'; axes: boolean; grid: boolean; bounds: boolean;
  plane?: { axis: 'x' | 'y' | 'z'; pos: number } | null;
}
/** The 2D agent SPRITE atlas, built on the main thread (sprite decode is
 *  main-thread-only by design) and shipped as ONE transferred ImageBitmap tile
 *  grid + plain-JSON per-slot meta. The worker copies each tile into one layer of
 *  a texture_2d_array and CLOSES the bitmap. Re-shipped by the main thread on
 *  every `agentRenderStatus` ack, because a rebuilt surface has no atlas — the
 *  worker cannot re-apply one it has already consumed. */
interface SetAgentSpriteAtlasMsg { type: 'setAgentSpriteAtlas'; atlas: AgentSpriteAtlasPayload }
/** Re-present the agent frame (tab-refocus / soft-recompile analogue of
 *  refreshDisplay). */
interface RefreshAgentDisplayMsg { type: 'refreshAgentDisplay' }

type WorkerMsg = SetTraceMsg | SetStateCountsMsg | RequestTraceMsg | ClearTraceMsg | InitMsg | StepMsg | CancelStepMsg | PaintMsg | PaintManualMsg | ResetMsg | RecompileMsg | UpdateModelAttrsMsg | UpdateLookupTableMsg | ImportImageMsg | ImportGridValuesMsg | UpdateIndicatorsMsg | GetStateMsg | LoadStateMsg | ReadRegionMsg | WriteRegionMsg | ClearRegionMsg | SetUseWasmMsg | SetUseWebGPUMsg | ReadbackWebGPUMsg | ColorPassMsg | SetRecordingMsg | AttachCanvasMsg | RequestColorsSnapshotMsg | SetInspectCellsMsg | RefreshDisplayMsg | SeedAgentsMsg | CreateAgentMsg | KillAgentsMsg | PaintAgentsMsg | PaintAgentsColorMsg | SpawnAgentsBrushMsg | ClearAgentsMsg | ReadAgentsMsg | PasteAgentsMsg | FormBondMsg | BreakBondMsg | GetBondStateMsg | SetBondStateMsg | GetAgentStateMsg | MoveAgentsMsg | NudgeAgentsMsg | SetAgentWasmBackedMsg | SetRngSeedMsg | SetSimLayersMsg | SetAgentSnapshotVelocityMsg | AttachAgentCanvasMsg | SetAgentCameraMsg | SetAgentUiSyncMsg | SetAgentVizMsg | SetAgentSpriteAtlasMsg | RefreshAgentDisplayMsg | GetDiagnosticsMsg | E1bCountersMsg | AgentPixelsMsg | GraphIndicatorStatsMsg | CompositeReadbackMsg | AttachVoxelCanvasMsg | SetGridCameraMsg | SetGridUiSyncMsg | SetGridVizMsg | RefreshGridDisplayMsg | VoxelReadbackMsg;

// ---------------------------------------------------------------------------
// C3 (P4) — RUNTIME FALLBACK LOG
//
// Every place the engine quietly runs something OTHER than what the model asked
// for. Most of these sites already post a transient `error` message (a banner
// the user dismisses or never sees) and a few — the silent `webgpuGridFailed`
// arms, and the shared device's loss/uncaptured-error hooks — reach only the
// console. A banner answers "what just happened"; this log answers "did anything
// degrade during this run?", which is the question the diagnostics popover asks
// minutes later.
//
// Sites that CAN fire every generation reuse their existing warn-once latch, so
// a hash overflow logs once, not ten thousand times. Capped + oldest-dropped so
// a pathological session cannot grow it without bound.
// ---------------------------------------------------------------------------

/** Newest-last. Read only by the `getDiagnostics` reply. */
const runtimeEvents: Array<{ gen: number; text: string }> = [];
const RUNTIME_EVENT_CAP = 40;

/** Record a fallback / degradation. Call it ALONGSIDE whatever the site already
 *  posts — never instead of it (the banner is immediate, the log is durable). */
function logRuntimeEvent(text: string): void {
  runtimeEvents.push({ gen: generation, text });
  if (runtimeEvents.length > RUNTIME_EVENT_CAP) runtimeEvents.shift();
}

/** An ENGINE FALLBACK: the worker is about to run a different engine / path than
 *  the model asked for. Posts the usual transient banner AND records it.
 *
 *  Deliberately NOT used for ordinary operational errors (a failed colour pass, a
 *  readback that threw) — those are already surfaced and are not "we are running
 *  something else now". Keeping the log to genuine fallbacks is what makes an
 *  empty Events list a meaningful statement. */
function postFallback(message: string, listFull?: true): void {
  logRuntimeEvent(message);
  // C6 (P4) — `fallback: true` routes this on the main thread to a ONE-TIME amber
  // toast + the amber chip instead of the red compile-error banner: a graceful
  // degradation is not a compile error, and the durable record is the Events list.
  // The `error` type is kept so every existing consumer (notably the step-pipeline
  // unblock) behaves exactly as before.
  // `listFull`: the batch goes on and will be answered, so nobody waiting for it may give up.
  self.postMessage({ type: 'error', message, fallback: true, gen: generation, ...(listFull && { listFull }) });
}

// Device loss / uncaptured device errors are raised on the SHARED device, which
// cannot import this module (it is imported by it) — so it takes a sink. C6: the
// sink is `postFallback`, not the bare logger — a lost GPU device is the loudest
// fallback there is and used to reach only the console + the (pull-only) log.
setSharedGpuEventSink(postFallback);

/** There is no graphics card for this worker, or it is gone. Not a fallback: what the CPU
 *  engines need was not built (`nbrTableDropped`, `attrWriteAliased`), or the board was in the
 *  card's memory. The page takes note and starts the model anew (`gpuGone` in SimulatorView). */
function postGpuGone(lost: boolean, why = ''): void {
  self.postMessage({ type: 'gpuGone', lost, why });
}
setSharedGpuLostHandler(why => {
  if ((useWebGPU && gridCellsEnabled) || (agentsEnabled && agentTarget === 'webgpu')) return postGpuGone(true, why);
  // The card only drew the agents: the run goes on, and the page draws them.
  if (agentRenderRuntime) destroyAgentRenderSurface(agentRenderRuntime);
  agentRenderRuntime = null;
  agentRenderActive = false; agentCompositeActive = false; agentSurfaceDrops++;
  self.postMessage({ type: 'agentRenderStatus', active: false });
});

/** C6 (P5) — announce ONCE per worker that this model reached the engine without
 *  an Agent Capability Profile, so the legacy `customForcesOnly` /
 *  `useBondingPhysics` flags decided its physics. Every model loaded through the
 *  app is migrated (`LOAD_MODEL` → `migrateAgentCapabilities`) and re-saved with an
 *  explicit profile, so this only fires for a hand-edited / script-built file.
 *  Pure observation — `legacyPhysicsFlagsInEffect` reads the same fields the
 *  resolvers branch on and changes no resolution. */
let legacyPhysicsNoticeSent = false;
function checkLegacyPhysicsFlags(): void {
  if (legacyPhysicsNoticeSent) return;
  if (!agentsEnabled || !legacyPhysicsFlagsInEffect(centerBasedConfig)) return;
  legacyPhysicsNoticeSent = true;
  postFallback(
    '[agents] legacy physics flags in effect — this model has no Agent Capability Profile, '
    + 'so collision / bond springs / growth are resolved from the old customForcesOnly / '
    + 'useBondingPhysics fields. Re-save the model to bake the profile.',
  );
}

/** "Skip Isolated Empty Cells" observability — the live active-cell count.
 *  `undefined` = the feature is off. `-1` = configured but NOT engaged (invalid
 *  config / excluded combination / the WebGPU target, whose GPU dispatch runs the
 *  full grid and never maintains the CPU active set), so the full loop is running
 *  — without the WebGPU arm this reported a STALE init-time count while the GPU
 *  evolved the grid. Otherwise the number of cells stepped this generation.
 *
 *  C3: extracted from `sendColors` so the `◩ N active` stats chip and the
 *  diagnostics popover read ONE expression and cannot disagree. */
function sieActiveCount(): number | undefined {
  if (!sieParamsPresent) return undefined;
  return (activeSet && !(useWebGPU && webgpuRuntime?.stepReady)) ? activeSet.count : -1;
}

/** How many step batches actually ran fully GPU-resident. `agentResidentEligible`
 *  says the model QUALIFIES; this says a batch really took that path (a build or
 *  dispatch failure falls through to the per-generation loop). "Engaged" in the
 *  diagnostics popover means this counter moved. */
let residentBatchCount = 0;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let width = 0;
let height = 0;
/** 3D Grid CA: layer count along Z. 1 ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ a 2D grid (total = W*H, byte-identical). */
let depth = 1;
let total = 0;
let cellAttrs: AttrDef[] = [];
/** Generic Agent Platform: the AGENT attribute set (agent-only per-agent state).
 *  buildAgentAttrSpecs maps these ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the agent SoA; the agent loop's r_/w_ channel
 *  is keyed by them. A SEPARATE id-space from cellAttrs. */
let agentAttrs: AttrDef[] = [];
/** P2 (Graph-Rewriting Automata): the BOND attribute set — per-EDGE user state.
 *  `buildBondAttrSpecs` maps these → the store's ragged bond-attribute regions;
 *  the agent loop's `_bondAttr_<id>` channel is keyed by them. A THIRD id-space,
 *  already filtered by `bondAttrsOf` on the main thread (Bonds-off ⇒ empty). */
let bondAttrs: AttrDef[] = [];
/** Generic Agent Platform: the agent-ACCESSIBLE cell attributes (agentAccess !==
 *  'none'). Drives the `_field_<id>` channel of the agent loop (args read from
 *  `readAttrs`, the CELL SoA). Mirrors `cellFieldAttrsOf` in the compiler. */
let fieldSpecs: AttrDef[] = [];

/** Flatten a 3D cell coordinate to its SoA index. In 2D (depth===1, layer===0);
 *  this is `row*width+col`, byte-identical to the historical 2D math. */
function cellIndexOf(layer: number, row: number, col: number): number {
  return (layer * height + row) * width + col;
}
/** 3D-aware in-bounds test for a paint/region cell. In 2D, layer 0 always passes. */
function inBounds3d(layer: number, row: number, col: number): boolean {
  return layer >= 0 && layer < depth && row >= 0 && row < height && col >= 0 && col < width;
}
let modelAttrsList: AttrDef[] = [];
let indicatorsList: IndicatorDef[] = [];
let neighborhoods: NeighborhoodDef[] = [];
let boundaryTreatment = 'torus';
let updateMode = 'synchronous';
let asyncScheme = 'random-order';
let generation = 0;
// --- L2 (Get Generation): the ONE seam that moves the generation counter ---
// `generation` is read by four different mechanisms, so it is never assigned
// directly: `setGeneration` / `advanceGeneration` keep every mirror in step.
//   1. the JS args (`buildLoopArgs` / `buildAgentLoopArgs` read the variable);
//   2. `generationCellView` — an Int32Array VIEW over wasmMemory at
//      layout.generationOffset, which the CELL WASM entries load directly (so no
//      entry-point signature changes);
//   3. `generationAgentView` — the same idea in the wasmBacked AGENT memory (f64);
//   4. the cell WebGPU `control.generation` word.
// The AGENT WebGPU counter is deliberately NOT here: its resident batch advances
// its own GPU-side counter inside one submit (see posCommit), and the dispatch
// sites seed it explicitly.
let generationCellView: Int32Array | null = null;
let generationAgentView: Float64Array | null = null;
function setGeneration(v: number): void {
  // RULE TRACE (P7b / review finding F3) — DROP THE BREAKPOINT LATCH ON A
  // NON-MONOTONIC MOVE. `traceBreakGen` remembers "a breakpoint already fired on
  // THIS generation number" so the `step` that resumes runs that generation
  // through instead of breaking on it again. The latch is therefore only
  // meaningful while the counter keeps climbing: the moment the counter is RESET
  // or RESTORED (Reset, `loadState`, `init`, and every Overseer preset load that
  // goes through them), a latch left over from generation 0 makes the first
  // legitimate break at the new generation 0 get silently swallowed — the user
  // sets a breakpoint, breaks at gen 0, resets, plays, and the simulation runs
  // straight past the mark exactly once. Cleared HERE, at the one seam that moves
  // the counter (see the L2 note above), so no future caller has to remember.
  if (v <= generation) traceBreakGen = -1;
  generation = v;
  if (generationCellView) generationCellView[0] = v;
  if (generationAgentView) generationAgentView[0] = v;
  if (webgpuRuntime) uploadCellGeneration(webgpuRuntime, v);
}
/** Named `advanceGeneration`, not `bumpGeneration`: `runAgentBatchResident`
 *  already takes a BOOLEAN param called `bumpGeneration`, and a module function it
 *  shadows would be a trap waiting to happen. */
function advanceGeneration(by = 1): void { setGeneration(generation + by); boardChanged(); accumulateAgentCounts(); }

// SoA: one typed array per attribute, double-buffered (A = read, B = write)
let attrsA: Record<string, ArrayLike<number> & { [i: number]: number; length: number }> = {};
let attrsB: Record<string, ArrayLike<number> & { [i: number]: number; length: number }> = {};
let readAttrs = attrsA;
let writeAttrs = attrsB;

// Pre-computed neighbor indices: nbrIndices[nbrId][cellIdx * nbrSize + n] = neighbor flat index
let nbrIndices: Record<string, Int32Array> = {};
// WebGPU grid target only: when true, initGrid did NOT reserve the FULL per-cell
// neighbour table (total * nSz * 4 — the 2.8 GB hog at 300³ that blows the wasm32
// 4 GiB Memory cap at 400³). The GPU computes neighbours inline from the compact
// nbrOffsets buffer, so the CPU table is dead weight UNLESS a CPU-executed
// compiled function (init / gridInit / OM / inputColor) actually indexes it. The
// JS/WASM STEP fallback is the only other CPU reader and is deliberately dropped
// on this target (a grid too large for the GPU table is too large for JS/WASM
// too). Decided in the `init` handler from msg.useWebGPU (intent) + a source scan
// of the compiled CPU functions; drives the layout + the runStep CPU guard.
let nbrTableDropped = false;
// WebGPU grid target only (sync mode): when true, initGrid did NOT reserve a
// SEPARATE per-attr sync WRITE buffer — the write side aliases the read side
// (attrsB[id] === attrsA[id]), the SAME 0-byte-write layout the agents-only +
// async paths already use. On WebGPU the STEP runs on the GPU (its own attrsBufA/B
// ping-pong), so the ~9 B/cell CPU double-buffer is dead weight — the ~1.9 GB at
// 600³ that (after the nbr-table drop) keeps a 600³ 3D grid over the wasm32 4 GiB
// Memory cap. The only OTHER CPU writers (init / gridInit / paint) write FINAL
// values and are correct with write===read. The JS/WASM sync STEP is the one
// reader that needs a separate buffer, and it never runs on this target
// (runStepWebGPU returns first; the runStep guard below enforces it). Decided in
// the `init` handler from msg.useWebGPU (INTENT — the layout is baked before the
// async runtime is known to succeed) + gridCells + !async. BROADER than
// nbrTableDropped (independent of neighbour reads), so it has its own flag and
// the runStep CPU guard checks BOTH.
let attrWriteAliased = false;

let colors: Uint8ClampedArray = new Uint8ClampedArray(0);
let orderArray: Int32Array | null = null;

// --- Bond-Graph Agents (co-resident agent engine; JS-only v1) ---
let agentStore: AgentStore | null = null;
let agentsEnabled = false;
/** CA-grid topology toggle (from the init message; absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ true). When false
 *  the worker skips the cell step + neighbour-index build (agents-only model). */
let gridCellsEnabled = true;
// "Skip Isolated Empty Cells" (docs/PLAN_LARGE_GRID_PERF.md, Feature A). The
// active-cell list; only these cells run the (sparse) Generation Step. `activeSet`
// is null when the feature is off / invalid → the step runs the full loop.
let sieConfig: SkipIsolatedEmptyConfig | null = null;
let sieParamsPresent = false;   // = enabled && sync && gridCells (mirrors compile.ts sparseSteppingEnabled)
let sieEmptyAttrId = '';
let activeSet: ActiveSet | null = null;
// Forces the NEXT colour pass to run FULL even from the sparse-safe batch
// tail. Set when (a) compactActiveSet removed emptied cells (their pixels
// would otherwise keep the pre-transition colour) and (b) a model attribute
// or lookup table changed (both are legitimate Output-Mapping inputs, so
// inactive cells' colours may need recomputing). Cleared once a full pass runs.
let sieColorDirtyAll = false;
// --- Sparse incremental linked indicators (the 300^3 fix) -------------------
// The per-gen full-grid indicator scan (computeLinkedIndicatorsFromBuffer) costs
// ~775 ms/gen at 27M cells — it DWARFS the sparse step itself (~5 ms). When the
// sparse invariant holds (inactive cells NEVER change), linked frequency/total
// aggregates can be maintained INCREMENTALLY from the same O(active) diff loop
// that maintains the active set: on each active cell whose value changed,
// freq[old]--, freq[new]++ (or total += new - old). Exact per-generation values
// at O(active) cost — works at any Gens/Frame setting.
// Eligible when EVERY linked def is: a plain cell attr (not model attr, not
// sub-attribute), non-spatial, and 'total' OR 'frequency' over bool/tag/integer
// (float-frequency bins depend on the global min/max — genuinely non-incremental).
// Ineligible → the classic per-gen scan (correct, slow) + batch-end deferral.
let sieIncrementalActive = false;
let sieLinkedBaselineValid = false;
const sieLinkedFreq = new Map<string, Map<number, number>>();   // defId → rawValue → count
const sieLinkedTotal = new Map<string, number>();               // defId → running sum
// Batch-end deferral for the NON-incremental scan: with no 'accumulated' linked
// indicator, per-gen values are never observed (the stepped message + end
// conditions + the Overseer all read once per batch) — so the batch loops defer
// the O(total) scan to the batch tail. `indicatorScanPending` marks a deferral.
let linkedHasAccumulated = false;
let indicatorScanPending = false;

function sieIncrementalEligible(def: { attrId?: string; attrType?: string; aggregation?: string; isSubAttribute?: boolean; xAxis?: string; watched?: boolean }): boolean {
  if (def.xAxis === 'rows' || def.xAxis === 'columns' || def.xAxis === 'layers') return false;
  if (def.isSubAttribute) return false;
  if (!def.attrId || !cellAttrs.some(a => a.id === def.attrId)) return false;  // model attrs → scan
  if (def.aggregation === 'total') return true;
  if (def.aggregation === 'frequency') return def.attrType === 'bool' || def.attrType === 'tag' || def.attrType === 'integer';
  return false;
}

/** (Re)decide whether the incremental path applies — call whenever linkedDefs
 *  OR the active set changes (initIndicators / updateIndicators / setupActiveSet). */
function recomputeSieIncremental(): void {
  sieIncrementalActive = sieParamsPresent && activeSet !== null
    && linkedDefs.length > 0 && linkedDefs.every(sieIncrementalEligible);
  if (!sieIncrementalActive) sieLinkedBaselineValid = false;
}

/** One O(total) recount per def — the incremental baseline. Called after every
 *  active-set rebuild (init / reset / recompile / loadState / paint mutations),
 *  i.e. exactly when grid content changes OUTSIDE the step. */
function recountSieLinkedBaseline(): void {
  sieLinkedFreq.clear();
  sieLinkedTotal.clear();
  if (!sieIncrementalActive) { sieLinkedBaselineValid = false; return; }
  for (const def of linkedDefs) {
    const arr = readAttrs[def.attrId ?? ''] as unknown as { [i: number]: number } | undefined;
    if (!arr) { sieLinkedBaselineValid = false; return; }
    if (def.aggregation === 'total') {
      let sum = 0;
      for (let i = 0; i < total; i++) sum += arr[i] ?? 0;
      sieLinkedTotal.set(def.id, sum);
    } else {
      const m = new Map<number, number>();
      for (let i = 0; i < total; i++) { const v = arr[i] ?? 0; m.set(v, (m.get(v) ?? 0) + 1); }
      sieLinkedFreq.set(def.id, m);
    }
  }
  sieLinkedBaselineValid = true;
}

/** Produce `linkedResults` from the incrementally-maintained aggregates —
 *  byte-identical shape to computeLinkedIndicatorsFromBuffer's for the eligible
 *  def kinds (tag: all options pre-seeded 0, unknown indices dropped; bool:
 *  true/false; integer: present values only; total: the sum). O(#distinct values). */
function emitSieLinkedResults(): void {
  for (const def of linkedDefs) {
    if (!def.watched) continue;
    if (def.aggregation === 'total') {
      linkedResults[def.id] = sieLinkedTotal.get(def.id) ?? 0;
      continue;
    }
    const m = sieLinkedFreq.get(def.id);
    if (!m) continue;
    if (def.attrType === 'bool') {
      const t = m.get(1) ?? 0;
      let counted = 0; for (const c of m.values()) counted += c;
      linkedResults[def.id] = { 'true': t, 'false': counted - t };
    } else if (def.attrType === 'tag') {
      const opts = def.tagOptions || [];
      const freq: Record<string, number> = {};
      for (const name of opts) freq[name] = 0;
      for (const [v, c] of m) { const name = opts[v]; if (name !== undefined && c !== 0) freq[name] = c; }
      linkedResults[def.id] = freq;
    } else {
      const freq: Record<string, number> = {};
      for (const [v, c] of m) { if (c !== 0) freq[String(v)] = c; }
      linkedResults[def.id] = freq;
    }
  }
}
/** Agents-only optimisation: with the CA grid OFF the colours buffer is static
 *  (no cell step / colour pass ever rewrites it), so `sendColors` ships it only
 *  while dirty instead of copying+transferring WÃƒâ€šÃ‚Â·HÃƒâ€šÃ‚Â·DÃƒâ€šÃ‚Â·4 bytes EVERY step (576 MB
 *  per step at 600ÃƒÆ’Ã¢â‚¬â€600ÃƒÆ’Ã¢â‚¬â€400 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the "resize makes it crawl" cost). Set by anything
 *  that rewrites `colors`; grid-ON models ship every step as before. */
let colorsDirty = true;
/** Runtime per-layer "simulate" toggles (the simulator Layers panel; setSimLayers
 *  message). Default true ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the generation loop runs both the cell step and the
 *  agent step exactly as before. The user can freeze either layer mid-run. */
let simulateCells = true;
let simulateAgents = true;
/** PR5 (C-D1): true when the agent graph touches the cell field. Gates the
 *  WebGPU-grid field bridge (CPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂGPU attrs readback/upload around runAgentStep).
 *  A no-field model leaves it false ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0 per-step readbacks. */
let agentUsesField = false;
/** P1: a density consumer exists (neighbourDensity / divideAgent) — absent from
 *  the message → true, the historical always-scan (see InitMsg.agentUsesDensity). */
let agentUsesDensity = true;
/** PR7c: the agent graph is residency-clean (no structural / spawn / radius-write
 *  nodes — see InitMsg.agentResidencyClean). Absent → false (conservative). */
let agentGraphResidencyClean = false;
/** PR7c: the CPU agent store changed since the last GPU upload (mutations /
 *  init / reset / loadState) — the next resident batch re-uploads the SoA;
 *  otherwise the batch runs on the GPU-resident state with ZERO uploads. */
let agentGpuUploadPending = true;
let centerBasedConfig: CenterBasedConfig | null = null;
/** Compiled agent behaviour function (runs once per agent each generation).
 *  Null until the agent compile path ships it (PR-A2.5/A3). */
let agentBehaviourFn: Function | null = null;
let agentInitFn: Function | null = null;
/** GLOBAL Population Periodic Events — one compiled fn per `agentPeriodic` root
 *  with its resolved cadence. They take the AGENT INIT ABI ('init' kind), so they
 *  are called through `buildAgentInitArgs` with the SAME grow-only spawn closures
 *  the behaviour graph uses. JS-on-CPU on every agent target. */
let agentPeriodicFns: Array<{ period: number; phase: number; fn: Function }> = [];
/** Unified spawning ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the STABLE grow-only Create Agent + Add Agent To World host
 *  closures for the BEHAVIOUR graph (mid-step spawning, the same idiom as the Init
 *  Event). They're module-level (not per-step) so the WASM `env.agentCreate` /
 *  `env.agentAddToWorld` imports ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â bound ONCE at instantiate ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â share the EXACT same
 *  logic as the JS behaviour ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ bit-identical. GROW-ONLY: a mid-step Create appends
 *  at highWater (never reuses a free-list hole ahead of the loop cursor), so a
 *  newborn is beyond the fixed loop bound ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ configured this step, behaves next step.
 *  `runAgentStep` clears the per-step created list at the top + leak-sweeps it after. */
const spawnCreatedSet = new Set<number>();
const spawnCreatedList: number[] = [];
const agentBehaviourCreate = (bx: number, by: number, bz: number, br: number): number => {
  const s = agentStore; if (!s) return -1;
  if (s.highWater >= s.maxAgents) return -1;   // overflow ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ -1; downstream Set/Add no-op
  const id = s.highWater++;
  initAgentSlot(s, id, bx, by, bz || 0, br || cbNum(centerBasedConfig!, 'defaultRadius'), id);
  s.alive[id] = 0;                             // STAGE (un-committed until Add To World)
  spawnCreatedSet.add(id); spawnCreatedList.push(id);
  return id;
};
const agentBehaviourAddToWorld = (id: number): void => {
  const s = agentStore; if (!s) return;
  // Only commit ids THIS step's Create Agent staged (an arbitrary wired id must not
  // ghost-commit a dead/uninitialised slot). Idempotent on already-live ids.
  if (spawnCreatedSet.has(id) && !s.alive[id]) { s.alive[id] = 1; s.liveCount++; }
};
/** The current-step spatial hash, built BEFORE the behaviour fn so Get Nearby
 *  Agents can query it, then reused by the force pass. Null for a tiny world. */
let currentAgentHash: SpatialHash | null = null;
/** The per-step spatial-hash bin budget (= the baked reserve for the wasmBacked
 *  store, so the per-step bin count never exceeds it ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ no fits-check fallback).
 *  buildSpatialHash coarsens its bin edge to fit this, so the per-step hash cost
 *  is bounded regardless of the world size. Set in initAgents from the LIVE dims. */
let agentHashReserve = AGENT_HASH_BIN_CAP;
/** How far the rules look for agents, and the size of the bins that the running run got from it. */
let agentSearchReach = 0, agentSearchEdge = 0;
/** Only where a run starts (also from a loaded state): neither a slider nor an edited rule moves the bins under a run. */
function takeSearchReach(): void {
  agentSearchEdge = centerBasedConfig?.searchBins === 'auto' ? searchBinEdge(agentSearchReach, width, height, depth) : cbNum(centerBasedConfig, 'neighbourQueryRadius');
}
/** C11 — the agent spatial index's LAST decision, read only by the
 *  `getDiagnostics` reply. `buildSpatialHash` returns null for a world it cannot
 *  tile at the bin edge (under 3 bins on some axis) or for a bounded world with
 *  no live agents, and every emitted query then takes its ALL-PAIRS fallback —
 *  correct, but O(N-squared) and, before this, completely invisible. Recorded at
 *  the two per-generation build sites (JS/WASM and the per-gen WebGPU path); the
 *  reason is derived where W/H/D + the edge are already in scope. */
let agentHashStatus: { built: boolean; binEdge: number; bins: number; reason?: string } | null = null;
function noteAgentHash(hash: SpatialHash | null, binEdge: number, W: number, H: number, D: number, liveCount: number): void {
  if (hash) {
    agentHashStatus = { built: true, binEdge, bins: hash.nBinsX * hash.nBinsY * hash.nBinsZ };
    return;
  }
  // buildSpatialHash returns null in exactly two cases, so this is exhaustive.
  agentHashStatus = {
    built: false, binEdge, bins: 0,
    reason: liveCount === 0
      ? 'no live agents'
      : `the world (${W}x${H}${D > 1 ? 'x' + D : ''}) is under 3 bins wide on some axis at a bin edge of ${binEdge.toFixed(2)}`,
  };
}
const EMPTY_I32 = new Int32Array(0);
/** Compiled Division Event function (single-agent; runs per daughter after a
 *  division). Null when the agent graph has no divisionEvent root. */
let agentDivisionFn: Function | null = null;
let agentDivisionNearby: NearbySearch = 'none';
/** Agent Output Mappings: one per-agent colour-pass fn per linked agent mapping.
 *  `runAgentColorPass` runs the one whose mappingId matches `agentColorViewer`. */
let agentOutputMappingFns: Array<{ mappingId: string; fn: Function; searches: boolean }> = [];
/** Agent INPUT Mappings (C->A): one SINGLE-agent fn per agentInputMapping root.
 *  `paintAgentsColor` runs the one whose mappingId matches the brush's selected
 *  input mapping, once per painted agent. JS-on-CPU on EVERY agent target (the
 *  agent colour pass / Division Event posture: event tempo, not step-hot).
 *
 *  `channels` is the SHIPPED resolved channel count — how many LEADING brush
 *  arguments this fn declares ahead of the shared `input` ABI block. The worker
 *  keeps no model, so it cannot resolve `Mapping.parameters` itself; shipping the
 *  number keeps the DEV arity assert a genuine mirror of the compiler (it used to
 *  hardcode the LEGACY 3 and fired a false positive on every parameterized
 *  mapping) and lets the paint handler reject a payload of the wrong length. *
 *  `spawner` is the SHIPPED brush KIND: TRUE ⇒ the fn takes the `spawner` ABI
 *  (once per brush application, NO self, the brush geometry + the spawn
 *  closures) and only `spawnAgentsBrush` may run it; absent/false ⇒ the
 *  historical per-painted-agent editor fn, run by `paintAgentsColor`. Shipped
 *  for the same reason `channels` is — the worker keeps no model. */
let agentInputMappingFns: Array<{ mappingId: string; fn: Function; channels: number; spawner: boolean; nearby: NearbySearch }> = [];
/** The active AGENT viewer (an agent mapping id). Selects which agent colour pass
 *  paints. Independent of `activeViewer` (the active CELL viewer). */
let agentColorViewer = '';
/** True when the model has sprite assets ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â gates the per-agent sprite display
 *  buffers (reset before each colour pass + sliced into the render snapshot).
 *  Set from the init/recompile `agentHasSprites` flag. */
let hasAgentSprites = false;
/** P4 — the STRUCTURAL REQUEST QUEUE stride (`D + 1`) the compiled agent code
 *  bakes. Shipped by the main thread on every target and handed to
 *  `createAgentStore`, so the store's request arrays and the emitted stride are
 *  ONE number (the baked-offset lockstep). 1 = the pre-P4 single-slot shape. */
let agentBondReqSlots = 1;
/** C9 / STEP 4 — the SHIPPED optional-field gates (see AgentFieldGates). */
let agentFieldGates: AgentFieldGates = ALL_FIELD_GATES_ON;
/** P5 — the DIVISION BOND PARTITION table the compiler shipped (index = the
 *  `divideRequest` code minus 1). Empty ⇒ every division takes
 *  `DEFAULT_DIVIDE_PARTITION`, the pre-P5 geometric split. */
let agentDividePartitions: DividePartitionSpec[] = [];
/** D3 — does the Division Event wire its `siblingId` output? SHIPPED by the
 *  compiler (`agentUsesDivisionSibling`), never re-derived here: the worker keeps
 *  no model, and both ABI sides must gate on ONE answer. */
let agentUsesDivisionSibling = false;
/** D4 — does the Division Event's subtree issue structural requests (Form /
 *  Break / Rewire / Transfer Bond)? SHIPPED like the flag above; it gates BOTH
 *  the `division` ABI's queue block AND the SECOND `drainAgentBondRequests` pass
 *  that applies what those events queued. */
let agentUsesDivisionRequests = false;
/** Ship per-agent velocity in the render snapshot even without sprites — set by
 *  `setAgentSnapshotVelocity` while the simulator's vision-cone display is on
 *  (the cones need a heading). Default false → the payload is byte-identical to
 *  before the vision display existed. */
let agentSnapshotVelocity = false;

/** AW-MEM (PR6a) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â DEV-only override that forces the AgentStore onto a
 *  WebAssembly.Memory (views at baked offsets) even for the `js` target, so the
 *  JS-on-views PROOF can run before any WASM emit (PR6b). Set via the
 *  `__setAgentWasmBacked` DEV message (then re-init). Off in production ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
 *  default JS-default path is plain typed arrays. PR6b sets `wasmBacked` from
 *  `agentTargetOf === 'wasm'` instead of this flag. */
let agentWasmBackedDev = false;

/** PR6b-1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the resolved agent compile target. 'wasm' backs the AgentStore on a
 *  WebAssembly.Memory + runs the compiled WASM behaviour loop; otherwise the JS
 *  `agentBehaviourFn` runs. SimulatorView resolves this via `agentTargetOf` +
 *  the WASM-support gate, so the worker trusts it. */
let agentTarget: 'js' | 'wasm' | 'webgpu' = 'js';
/** PR6b-1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the compiled agent WASM module bytes (pending instantiation against
 *  the agent store's memory). Held so `initAgents` (which (re)allocates the
 *  store + its memory) can instantiate against the FRESH memory. */
let pendingAgentWasmBytes: Uint8Array | null = null;
/** FULL-COVERAGE: the agent layout extras the compiler built the WASM module's
 *  memory layout from (model attrs / indicators / lookup tables / cell fields /
 *  array scratch + the sync-attr write region). The store layout MUST match. */
let pendingAgentLayoutExtras: AgentLayoutExtras | null = null;
/** The layout signature the WASM agent module was compiled against — asserted
 *  against the store layout before instantiation (offset-desync guard). */
let pendingAgentWasmLayoutSig: { maxHashBins: number; totalBytes: number; scratchBytes: number } | null = null;
/** PR6b-2 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the instantiated WASM `behaviour(...)` export (null on the JS target /
 *  before instantiation / on a failed instantiate ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ JS fallback). Signature:
 *  `(highWater, hashValid, nBinsX, nBinsY, nBinsZ, binSizeX, binSizeY, binSizeZ,
 *  fieldW, fieldH, fieldD, fieldTorus)` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â mirrors `compileAgentGraphWasm`'s
 *  behaviour params. */
let agentBehaviourWasmFn: ((...args: number[]) => void) | null = null;
/** Viewer-guard table for the WASM behaviour's trailing `activeViewerIdx` arg. */
let agentWasmViewerGuardIds: string[] = [];
/** W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the WASM force-pass export (soft-sphere + bond springs + integration). Set
 *  alongside agentBehaviourWasmFn; null on a behaviour-only module. When present
 *  (and the behaviour ran on WASM with the hash copied in this step), runAgentStep
 *  runs this INSTEAD of the JS force loop ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the boost. */
let agentForcePassWasmFn: ((...args: number[]) => void) | null = null;
/** AW-HASH fits-check: warn once when the per-step hash overflows the WASM reserve
 *  (the step then runs on JS ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never silently wrong). */
let agentWasmHashOverflowWarned = false;
/** C10 - warn-once latch for a Barnes-Hut tree that overflows the GPU reserve
 *  (the `agentWasmHashOverflowWarned` precedent: loud once, then quiet). */
let agentGpuChargeTreeWarned = false;

/** PR7 G3-runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the dedicated agent WebGPU runtime (its own device, separate
 *  from the grid's `webgpuRuntime`). When `agentTarget === 'webgpu'` AND this is
 *  non-null, runAgentStep dispatches the behaviour + force compute shaders on the
 *  GPU instead of the JS loop. Any device/compile failure nulls it ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ JS fallback. */
let agentWebgpuRuntime: AgentWebGPURuntime | null = null;
/** The pending WebGPU agent shaders + layout dims (held so init/recompile can
 *  build the runtime asynchronously against the current store). */
let pendingAgentWebgpuBehaviour: string | null = null;
let pendingAgentWebgpuForce: string | null = null;
let pendingAgentWebgpuMaxAgents = 0;
let pendingAgentWebgpuMaxHashBins = 0;
let pendingAgentWebgpuLayout: AgentWebGPULayout | null = null;
let pendingAgentWebgpuUsesI32Write = false;
let pendingAgentWebgpuUsage: { usesBondStore?: boolean; usesBondStoreWrite?: boolean; usesIndicators?: boolean; usesAux?: boolean; usesSpawn?: boolean; usesStop?: boolean; flagsFullLists?: boolean; listsCanFill?: boolean; usesForceScatter?: boolean; usesGeneration?: boolean; usesSpriteWrite?: boolean } = {};
/** A1.5 — the per-mapping GPU Agent Output-Mapping colour-pass shaders (held so
 *  buildAgentWebGPUIfNeeded builds one pipeline each on the agent runtime). */
let pendingAgentWebgpuOmShaders: AgentOMShaderInput[] = [];
/** Warn once when the per-step hash overflows the GPU reserve (step runs on JS). */
let agentWebgpuHashOverflowWarned = false;
/** A LIST WAS FULL ON THE CARD. An agent found more others than a list holds there, so that generation (or batch)
 *  was thrown away before anything of it was used, and the agents go on in JavaScript, from the store as it was
 *  before. The card's engine stays, to draw. Every new start tries the card again (`tryCardAgain`): Reset, a
 *  loaded state, another rule. */
let agentListFull = false;
const LIST_FULL = `An agent found more than ${AGENT_GPU_ARRAY_CAP.toLocaleString('en-US')} others, more than a list holds on the graphics card. The agents go on in JavaScript from the same generation, until the next Reset.`;
function goOnWithoutCard(): void {
  agentListFull = true;
  postFallback(LIST_FULL, true);
}
function tryCardAgain(): void {
  if (!agentListFull) return;
  agentListFull = false;
  self.postMessage({ type: 'fallbackOver', message: LIST_FULL });
}

// --- A1 direct agent render ---
/** True once an agent OffscreenCanvas is attached + the render pipeline is live.
 *  When set, the WORKER renders agents straight from the GPU SoA into the canvas;
 *  the main thread just blits it 1:1. */
let agentRenderActive = false;
/** UI-sync: while ON the resident batch reads the GPU state back each frame and
 *  ships the render snapshot (features that need CPU agent state). While OFF it
 *  free-runs (no readback, no snapshot). Default ON so behaviour is unchanged
 *  until SimulatorView opts in. */
let agentUiSync = true;
/** True when the CPU agent store lags the GPU (a free-mode resident batch skipped
 *  the readback). The message dispatcher's one-shot rule readbacks before serving
 *  any agent-reading/-mutating message. */
let agentStoreStale = false;
/** Set by the resident batch after it appended the present pass to its submit, so
 *  sendColors does NOT double-present (its present reads the CPU store, wrong under
 *  free mode). Cleared by sendColors. */
let agentBatchPresented = false;
/** E2 single-canvas composite: the agent render canvas is WORLD-sized and the
 *  worker composites the WebGPU grid layer (grid `colorsBuf`) + the agent discs
 *  into it in one encoder. When active, the grid's per-gen colors readback is
 *  skipped (sendColors ships no `colors`) and the agent present is the composite
 *  (grid + agents), NOT the agent-only present. Set only for 2D grid+agents with a
 *  WebGPU grid on the shared device; agents-only / two-canvas configs leave it false. */
let agentCompositeActive = false;
/** Counts the times the agents' engine, and what it draws on, was dropped. Attaching a canvas
 *  waits for its shaders: when the count moved meanwhile, that canvas belongs to nothing. */
let agentSurfaceDrops = 0;
/** The last camera/tiling/graphics uniform (re-applied on attach / refocus).
 *  2D disc view OR the Phase C 3D sphere view (routed by applyAgentRenderView). */
let agentRenderView: AgentRenderViewAny | null = null;
/** The last scene-wireframe viz toggles for the 3D agent render (mirrors gl3d's
 *  Viz3D axes/grid/bounds), re-applied on attach / refocus so a display re-attach
 *  keeps the overlays. The agent sibling of `gridViz3d`. */
let agentViz3d: { axes: boolean; grid: boolean; bounds: boolean } = { axes: false, grid: false, bounds: false };
/** The last brush interaction plane for the 3D agent render (null = toggle off),
 *  re-applied alongside `agentViz3d`. The agent sibling of `gridPlane3d`. */
let agentPlane3d: { axis: 'x' | 'y' | 'z'; pos: number } | null = null;

/** A2 — the render-ONLY surface for a CPU (JS/WASM) target. On a webgpu target the
 *  render reads the full `agentWebgpuRuntime`; on a CPU target there is no compute
 *  runtime, so this lightweight surface (device + the three render buffers) is
 *  fed by uploading the CPU store each frame. Mutually exclusive with
 *  `agentWebgpuRuntime` (webgpu builds the former, CPU builds this). */
let agentRenderRuntime: AgentRenderSurface | null = null;
/** The GPU agent layout SimulatorView ships for a render-eligible CPU target
 *  (maxAgents + the x/y/radius bases). Null on a webgpu target (uses the full
 *  layout the runtime was built from). Drives the lazy render-only build on attach. */
let pendingAgentRenderLayout: AgentWebGPULayout | null = null;

/** The active render surface — the full webgpu runtime OR the CPU render-only
 *  surface (they never coexist). */
function activeRenderSurface(): AgentRenderSurface | null {
  return agentWebgpuRuntime ?? agentRenderRuntime;
}

/** Present the agent frame from the current CPU store (positions + colours) —
 *  used wherever the CPU store is authoritative (per-gen batch tail, mutations,
 *  every CPU-target step batch). No-op unless render is active. The webgpu runtime
 *  uploads the FULL SoA (its compute step reads it next); the render-only surface
 *  uploads only the render fields (tight). */
function presentAgentsIfActive(): void {
  if (!agentRenderActive || !agentStore) return;
  // NEVER upload a STALE CPU store to the GPU. In free-mode residency the GPU is
  // authoritative and the CPU store is deliberately NOT read back each frame, so
  // the *FromStore present paths below (which uploadAgentSoA before presenting)
  // would OVERWRITE the live diffused GPU state with the stale ≈last-synced frame
  // — reverting the sim (the agent sibling of audit-B1, realised on a present
  // path). When stale, re-present the GPU's CURRENT frame WITHOUT uploading; any
  // caller that needs fresh CPU state must ensureAgentStoreFresh() first (which
  // reads back GPU→CPU and clears the flag). This guard makes every present site
  // safe by construction — the setAgentCamera handler's explicit stale branch is
  // now redundant-but-harmless, and refreshAgentDisplay / attachAgentCanvas can no
  // longer revert via a present.
  if (agentStoreStale) {
    const rt = activeRenderSurface();
    if (rt) presentAgentsOnce(rt, agentStore.highWater);
    return;
  }
  // E2: single-canvas composite — present the WebGPU grid layer + agent discs
  // together at DISPLAY resolution through the camera. Reads the LIVE grid
  // colorsBuf (post color pass) + the SAME camera (scalePx/oxPx/oyPx/torus) the
  // disc pass reads from the RenderView uniform, so both layers align exactly.
  if (agentCompositeActive && webgpuRuntime?.colorsBuf) {
    const rt = activeRenderSurface();
    if (rt) {
      const v = agentRenderView as { showGrid?: boolean; showAgents?: boolean; scalePx?: number; oxPx?: number; oyPx?: number; torus?: boolean } | null;
      const showGrid = v?.showGrid !== false;      // default: both layers shown
      const showAgents = v?.showAgents !== false;
      presentAgentCompositeFromStore(rt, webgpuRuntime.colorsBuf, webgpuRuntime.layout.gridWidth, webgpuRuntime.layout.gridHeight, agentStore, showGrid, showAgents, v?.scalePx ?? 1, v?.oxPx ?? 0, v?.oyPx ?? 0, !!v?.torus);
      return;
    }
  }
  if (agentWebgpuRuntime) presentAgentsFromStore(agentWebgpuRuntime, agentStore);
  else if (agentRenderRuntime) presentAgentRenderFromStore(agentRenderRuntime, agentStore);
}

/** One-shot readback: if the CPU agent store is stale (free-mode residency),
 *  pull the GPU state down so a CPU consumer (mutation / inspect / save) sees
 *  fresh values. Returns true if it read back. */
async function ensureAgentStoreFresh(): Promise<boolean> {
  if (!agentStoreStale || !agentWebgpuRuntime || !agentStore) return false;
  try { await readbackAgentFrame(agentWebgpuRuntime, agentStore); }
  catch { /* runtime torn down mid-await — leave stale flag, caller degrades */ }
  agentStoreStale = false;
  return true;
}
/** A monotonic build token: only the most-recent async runtime build commits (an
 *  earlier in-flight build whose token is stale is discarded, like the WASM
 *  orphan-on-reinit discipline). */
let agentWebgpuBuildToken = 0;

/** Resolve the incoming agent target to one whose required payload actually
 *  arrived. 'wasm' needs the module bytes; 'webgpu' needs both shaders. A target
 *  missing its payload demotes to 'js' (the always-runnable fallback) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
 *  worker-side safety net mirroring the grid's useWasm/useWebGPU demotion. */
function resolveAgentTarget(
  t: 'js' | 'wasm' | 'webgpu' | undefined,
  wasmBytes: Uint8Array | undefined,
  webgpuBehaviour: string | undefined,
  webgpuForce: string | undefined,
): 'js' | 'wasm' | 'webgpu' {
  if (t === 'wasm') return wasmBytes ? 'wasm' : 'js';
  if (t === 'webgpu') return (webgpuBehaviour && webgpuForce) ? 'webgpu' : 'js';
  return 'js';
}

/** Build the agent attribute specs (the non-model cell attributes double as
 *  per-agent attributes via D-IDX) with their resolved default values. */
function buildAgentAttrSpecs(): AgentAttrSpec[] {
  // Generic Agent Platform: the agent SoA is keyed by the AGENT attribute set
  // (a separate id-space), NOT the cell attributes. KEYSTONE of the attribute
  // split ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â this drives createAgentStore + computeAgentMemoryLayout + the
  // agent-WASM spec, all of which must derive from the SAME ordered list.
  return agentAttrs.map(a => ({ id: a.id, type: a.type, defaultValue: defaultValue(a) }));
}

/** P2 — the BOND attribute specs (per-EDGE state). Mirrors buildAgentAttrSpecs:
 *  the SoA ragged regions, the `_bondAttr_<id>` ABI block and the WASM layout all
 *  derive from this ONE ordered list. The main thread already applied
 *  `bondAttrsOf`'s filters (Bonds-off ⇒ empty; only bool/integer/float/tag), so
 *  the worker's list matches the compiled param list element-for-element. */
function buildBondAttrSpecs(): AgentAttrSpec[] {
  return bondAttrs.map(a => ({ id: a.id, type: a.type, defaultValue: defaultValue(a) }));
}

/** Allocate (or re-allocate) the agent store from the current config + attrs.
 *  Called on init when the model has the Agents topology. Seeds the configured
 *  initial agent count. */
function initAgents(): void {
  tryCardAgain();
  // PR7c: a fresh/re-seeded store must reach the GPU before the next resident batch.
  agentGpuUploadPending = true;
  // A1: re-allocating the store drops the agent runtime below — its render canvas
  // needs re-attach (the main thread re-attaches on agentRuntimeReady).
  agentRenderActive = false; agentStoreStale = false; agentCompositeActive = false; agentSurfaceDrops++;
  // Re-allocating the store invalidates any GPU agent runtime bound to the old
  // store/dims ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â drop it (buildAgentWebGPUIfNeeded rebuilds against the fresh one).
  if (agentWebgpuRuntime) { destroyAgentWebGPURuntime(agentWebgpuRuntime); agentWebgpuRuntime = null; }
  // A2: same for the CPU-target render-only surface — the main thread re-attaches
  // its canvas on the next agentRuntimeReady (posted by buildAgentWebGPUIfNeeded).
  if (agentRenderRuntime) { destroyAgentRenderSurface(agentRenderRuntime); agentRenderRuntime = null; }
  // The per-step hash references the OLD store's scratch arrays ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never hand it
  // to a colour pass built over the fresh store (stale ids up to the old maxAgents).
  currentAgentHash = null;
  if (!agentsEnabled || !centerBasedConfig) { agentStore = null; agentBehaviourWasmFn = null; agentForcePassWasmFn = null; return; }
  // AW-MEM (PR6a/PR6b-1): back the store on a WebAssembly.Memory (views at baked
  // offsets) when the agent target is 'wasm' (so the WASM behaviour loop reads/
  // writes the SAME bytes the JS engine does) OR when the DEV proof flag forces
  // the JS-on-views path. computeAgentMemoryLayout (shared with the compiler)
  // bakes the offsets; the compiler emitted reads/writes against the same layout.
  const wantWasmBacked = agentTarget === 'wasm' || agentWasmBackedDev;
  // Re-allocating the store creates a FRESH WebAssembly.Memory; any previously
  // instantiated WASM behaviour / force-pass fn pointed at the OLD memory ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ drop
  // it. The caller (init / reset / recompile) re-instantiates via
  // instantiateAgentWasmIfNeeded against the fresh memory.
  agentBehaviourWasmFn = null;
  agentForcePassWasmFn = null;
  // Agent update synchronicity (INDEPENDENT of the grid's `updateMode`): 'sync'
  // double-buffers the agent attribute arrays (read previous / write next, swapped
  // at step end ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â parallel/snapshot semantics, the WebGPU-agent prerequisite),
  // 'async' (default) single-buffers them (immediate writes). Only honoured on the
  // non-wasmBacked JS path (createAgentStore gates `syncAttrs` on `!wasmBacked`).
  const wantSyncAttrs = centerBasedConfig.agentUpdateMode === 'sync';
  // AW-HASH (PR6b-2): reserve room in the agent memory for the per-step spatial
  // hash the WASM behaviour reads. The bound is derived from the ACTUAL grid (=
  // agent world) dims + the force config ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the SAME formula the compiler uses
  // (agentMaxHashBinsForModel), so the worker's store layout matches the compiled
  // module's offsets. Only meaningful under wasmBacked; 0 otherwise.
  // The hash bin budget ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â derived from the LIVE dims (a resize
  // reinits with new dims AND SimulatorView recompiles the agent module from the
  // SAME dims-overridden model — compileAgentModel(dimsModel) — while
  // instantiateAgentWasmIfNeeded asserts the layout lockstep before
  // instantiating), so it equals the WASM-baked reserve. Computed for ALL targets (the JS path also caps its per-step bin
  // count via buildSpatialHash, so a big grid never slows the JS agent loop).
  takeSearchReach();
  agentHashReserve = fixedHashReserve(centerBasedConfig) ?? computeAgentMaxHashBins(
    width, height, depth,
    cbNum(centerBasedConfig, 'interactionRange'),
    cbNum(centerBasedConfig, 'defaultRadius'),
    agentSearchEdge,
  );
  const agentMaxHashBins = wantWasmBacked ? agentHashReserve : 0;
  // FULL-COVERAGE: the layout extras the WASM module compiled against (model attrs
  // / indicators / lookup tables / cell fields / array scratch). MUST match the
  // compiler's `buildAgentLayoutExtras(model)` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the worker's `fieldTotal` is
  // re-derived here from the LIVE grid dims (= width*height*depth) so a resize is
  // consistent. Only meaningful under wasmBacked.
  const layoutExtras: AgentLayoutExtras | undefined = wantWasmBacked
    ? { ...(pendingAgentLayoutExtras ?? {}), fieldTotal: width * height * depth, syncAttrs: wantSyncAttrs }
    : undefined;
  agentStore = createAgentStore(centerBasedConfig, buildAgentAttrSpecs(), { wasmBacked: wantWasmBacked, syncAttrs: wantSyncAttrs, maxHashBins: agentMaxHashBins, layoutExtras, bondAttrSpecs: buildBondAttrSpecs(), bondReqSlots: agentBondReqSlots, fieldGates: agentFieldGates });
  // The agent world IS the grid coordinate frame (1:1, Decision D-FIELD): agent
  // (x,y) are in CELL units so they map onto the grid + the screen with the same
  // transform the cell blit uses. (worldWidth/Height in the config are reserved
  // for a future agents-only model where there's no grid to define the frame.)
  agentStore.worldWidth = width;
  agentStore.worldHeight = height;
  // The agent world depth IS the grid `depth` (1:1, B2) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the SAME local the grid
  // derives (`= dimension==='3d' ? max(1,gridDepth) : 1`). This is the engine's
  // single 3D predicate: `store.worldDepth > 1 ÃƒÂ¢Ã…Â¸Ã‚Âº is3dModel(model)`. Do NOT read
  // the dormant config.worldDepth (S6) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â that would reintroduce the desync B2 warns of.
  agentStore.worldDepth = depth;
  // L2 — Get Generation on the WASM agent target: a Float64Array VIEW over the
  // wasmBacked agent memory cell the behaviour loads from. Null on the plain-JS
  // store (no memory), where the JS `_generation` ABI arg carries the value.
  generationAgentView = (agentStore.wasmBacked && agentStore.memory && agentStore.layout)
    ? new Float64Array(agentStore.memory.buffer, agentStore.layout.generationOffset, 1)
    : null;
  if (generationAgentView) generationAgentView[0] = generation;
  const seedCount = Math.max(0, Math.floor(cbNum(centerBasedConfig, 'seedCount')));
  // `seedPattern: 'none'` = the author seeds entirely from the Agent Init Event
  // and/or the Add brush, so NOTHING is laid down here — and, because the
  // scatter placement is the only seeding path that draws from the shared
  // seeded stream (C7/P7), 'none' advances the RNG by exactly 0. Absent ⇒
  // 'compact' ⇒ the historical branch below, unchanged.
  if (seedCount > 0 && centerBasedConfig.seedPattern !== 'none') {
    const r = cbNum(centerBasedConfig, 'defaultRadius');
    const ww = agentStore.worldWidth, wh = agentStore.worldHeight;
    const is3d = agentStore.worldDepth > 1, D = agentStore.worldDepth;
    const specs: AgentSeedSpec[] = [];
    if (centerBasedConfig.seedPattern === 'scatter') {
      // Dispersed: uniformly random across the world (flocking, chemotaxis
      // aggregation ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â populations that START spread and self-organize). Seeding
      // is a one-time setup, but it IS the initial condition — so C7 (P7) draws
      // it from the SHARED seeded stream (`nextRandom`), not `Math.random`.
      // `setRngSeed(S)` + Reset therefore reproduces the scatter exactly (2 draws
      // per agent in 2D, 3 in 3D, taken here at init/Reset before any step).
      const margin = 2 * r;
      const sx = Math.max(0, ww - 2 * margin), sy = Math.max(0, wh - 2 * margin);
      if (is3d) {
        const sz = Math.max(0, D - 2 * margin);
        for (let i = 0; i < seedCount; i++) {
          specs.push({ x: margin + nextRandom() * sx, y: margin + nextRandom() * sy, z: margin + nextRandom() * sz, radius: r });
        }
      } else {
        for (let i = 0; i < seedCount; i++) {
          specs.push({ x: margin + nextRandom() * sx, y: margin + nextRandom() * sy, radius: r });
        }
      }
    } else if (is3d) {
      // 3D compact = a sphere-clipped cubic lattice centred on the world (the
      // morphogenesis starting blob, the analog of the 2D centred square). Build
      // a cubic lattice (OVERSIZED to side+1 per F2 so the ball-clip still leaves
      // ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥ seedCount candidates), clip to a ball, sort by distance-to-centre, take
      // the nearest seedCount.
      const spacing = 2.1 * r;
      const side = Math.max(1, Math.ceil(Math.cbrt(seedCount)) + 1); // F2 oversize
      const cx = ww / 2, cy = wh / 2, cz = D / 2;
      const half = (side - 1) / 2;
      const cand: Array<{ x: number; y: number; z: number; d2: number }> = [];
      for (let lz = 0; lz < side; lz++) for (let ly = 0; ly < side; ly++) for (let lx = 0; lx < side; lx++) {
        const px = cx + (lx - half) * spacing;
        const py = cy + (ly - half) * spacing;
        const pz = cz + (lz - half) * spacing;
        const ddx = px - cx, ddy = py - cy, ddz = pz - cz;
        const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
        cand.push({ x: px, y: py, z: pz, d2 });
      }
      cand.sort((u, v) => u.d2 - v.d2);
      for (let i = 0; i < seedCount && i < cand.length; i++) {
        const c = cand[i]!;
        specs.push({ x: c.x, y: c.y, z: c.z, radius: r });
      }
    } else {
      // A compact, centred cluster (spacing just above contact, so the agents
      // settle into a packed blob and auto-bond into a tissue) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
      // morphogenesis starting point.
      const spacing = 2.1 * r;
      const cols = Math.max(1, Math.ceil(Math.sqrt(seedCount)));
      const blockW = (cols - 1) * spacing;
      const rows = Math.ceil(seedCount / cols);
      const blockH = (rows - 1) * spacing;
      const ox = ww / 2 - blockW / 2, oy = wh / 2 - blockH / 2;
      for (let i = 0; i < seedCount; i++) {
        specs.push({ x: ox + (i % cols) * spacing, y: oy + Math.floor(i / cols) * spacing, radius: r });
      }
    }
    seedAgents(agentStore, specs, r);
  }
  clampAgentDt();
}

/** PR6b-1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â instantiate the compiled agent WASM module against the FRESH agent
 *  store memory (allocated by `initAgents` ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `createAgentStore({ wasmBacked })`).
 *  Async (WebAssembly.instantiate). On any failure the worker stays on the JS
 *  behaviour fn (the clamp keeps JS safe). Re-runs whenever the store / bytes
 *  change. Posts an error message on a hard failure for visibility. */
function instantiateAgentWasmIfNeeded(): void {
  agentBehaviourWasmFn = null;
  agentForcePassWasmFn = null;
  const store = agentStore;
  if (agentTarget !== 'wasm' || !pendingAgentWasmBytes || !store || !store.wasmBacked || !store.memory) return;
  // Layout-lockstep guard: the module's baked offsets MUST equal the store's.
  // A mismatch (e.g. a dims desync between the compile-time model and the live
  // worker dims) would put the hash / nearby-scratch / lookup-table / field
  // regions at different addresses in the store vs the module — silent
  // wrong-offset reads/writes, NOT a crash. Refuse + run the JS behaviour fn
  // on the same wasmBacked views (proven safe — the agentWasmBackedDev path).
  const sig = pendingAgentWasmLayoutSig;
  // An edit of the rule in a live run can change how much room its lists need. The room
  // lies between other regions, so a run cannot get more.
  if (sig && store.layout && sig.scratchBytes !== store.layout.scratchBytes) {
    postFallback('[agents] The rule now needs another amount of room for its lists of agents than this run has. It runs on JS until you press Recompile.');
    return;
  }
  if (sig && store.layout && (sig.maxHashBins !== store.layout.maxHashBins || sig.totalBytes !== store.layout.totalBytes)) {
    postFallback(`[agents] compiled WASM layout (hash ${sig.maxHashBins}, ${sig.totalBytes} B) does not match the worker store layout (hash ${store.layout.maxHashBins}, ${store.layout.totalBytes} B) — agent loop runs on JS. This is a compile/worker dims desync; please report it.`);
    return;
  }
  const bytes = pendingAgentWasmBytes;
  const mem = store.memory;
  void (async () => {
    try {
      const inst = await instantiateAgentWasm(bytes, mem, agentBehaviourCreate, agentBehaviourAddToWorld);
      // Guard against a re-init that swapped the store out from under us.
      if (agentStore === store && agentTarget === 'wasm') {
        agentBehaviourWasmFn = inst.behaviour;
        agentForcePassWasmFn = inst.forcePass;  // W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â null on a behaviour-only module
      }
    } catch (e) {
      agentBehaviourWasmFn = null;
      agentForcePassWasmFn = null;
      postFallback('[agents] WASM instantiate failed, falling back to JS: ' + ((e as Error)?.message || e));
    }
  })();
}

/** PR7 G3-runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â (re)build the dedicated agent WebGPU runtime. Async (device
 *  acquisition + pipeline compilation). On any failure the worker stays on the JS
 *  behaviour fn + JS force loop (the clamp keeps JS safe). A monotonic build token
 *  discards a stale in-flight build (the orphan-on-reinit discipline). Called from
 *  init / reset / recompile when the agent target is 'webgpu'. */
function buildAgentWebGPUIfNeeded(): void {
  // BLOCKER (audit B1): a REBUILT runtime has fresh, spec-ZERO-initialised GPU
  // buffers, and the PR7c resident batch uploads the CPU SoA only when this flag
  // is set (runAgentBatchResident's conditional upload). Without the flag the
  // first resident batch after a rebuild would dispatch on an all-zero agent SoA
  // and readbackAgentFrame would write those zeros back into every LIVE CPU slot
  // (x/y/radius/velocity/attributes -> 0, permanently). A rebuild without a store
  // re-init happens on EVERY soft recompile (initAgents, the only other setter,
  // runs there only when the WASM backing changed).
  agentGpuUploadPending = true;
  tryCardAgain();
  // Drop any prior runtime first (a re-init may have swapped the store/dims).
  if (agentWebgpuRuntime) { destroyAgentWebGPURuntime(agentWebgpuRuntime); agentWebgpuRuntime = null; }
  // A1: the render pipeline lived on the old runtime — the main thread must
  // re-attach its canvas once the new runtime is ready (agentRuntimeReady below).
  agentRenderActive = false; agentStoreStale = false; agentCompositeActive = false; agentSurfaceDrops++;
  // A2: a re-init/recompile may have swapped the store/dims — drop the CPU
  // render-only surface too (the main thread re-attaches on agentRuntimeReady).
  if (agentRenderRuntime) { destroyAgentRenderSurface(agentRenderRuntime); agentRenderRuntime = null; }
  const store = agentStore;
  if (agentTarget !== 'webgpu' || !pendingAgentWebgpuBehaviour || !pendingAgentWebgpuForce || !store) {
    // A2: for a render-eligible CPU (JS/WASM) target — SimulatorView shipped a
    // render layout — signal ready so the main thread attaches a render-only
    // canvas (the render-only surface is built lazily in attachAgentCanvas).
    // Harmless when the model isn't render-eligible (the attach is main-side
    // gated on agentRenderEligibleRef; a failed device build acks active:false).
    if (agentTarget !== 'webgpu' && agentsEnabled && store && pendingAgentRenderLayout) {
      self.postMessage({ type: 'agentRuntimeReady' });
    }
    return;
  }
  const behaviour = pendingAgentWebgpuBehaviour;
  const force = pendingAgentWebgpuForce;
  // G5 field bridge ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the agent-accessible cell-attr id lists + grid dims. MUST
  // match the order the SHADER was compiled against (cellFieldAttrsOf /
  // cellFieldWriteAttrsOf): fieldSpecs IS cellFieldAttrsOf (same filter order),
  // and the readWrite subset preserves that order = cellFieldWriteAttrsOf.
  const fieldReadAttrs = fieldSpecs.map(s => s.id);
  const fieldWriteAttrs = fieldSpecs.filter(s => s.agentAccess === 'readWrite').map(s => s.id);
  // G4 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the user AGENT attribute ids (the agent SoA runs Get/Set Attribute target).
  // MUST match the order the SHADER compiled against (agentAttrsOf = store.attrSpecs).
  const agentAttrIds = store.attrSpecs.map(sp => sp.id);
  // Prefer the FULL layout shipped from SimulatorView (it carries the universal-node
  // region bases the shader compiled to ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â auxF32 / indicators / bondStore / 3D z
  // fields). Fall back to a recompute (legacy path) if it's absent.
  const layout = pendingAgentWebgpuLayout ?? computeAgentWebGPULayout(
    pendingAgentWebgpuMaxAgents || store.maxAgents, pendingAgentWebgpuMaxHashBins,
    { readAttrs: fieldReadAttrs, writeAttrs: fieldWriteAttrs, gridWidth: width, gridHeight: height },
    agentAttrIds,
    // PX — the attr WRITE runs must be reserved here too, or a sync model's buffer
    // would be shorter than the shader the compiler emitted against them (its
    // writes would fall out of bounds and be silently dropped). Same general
    // property the compiler reads. Legacy path only: SimulatorView ships the full
    // layout for every WebGPU-agent model.
    // The SPRITE runs likewise: a Set Agent Sprite shader addresses them, so the
    // buffer must reserve them or its writes fall out of bounds. Derived from the
    // STORE's own sprite allocation (the C9 gate resolved once, on the main
    // thread, and shipped) rather than re-resolved here.
    { syncAttrs: centerBasedConfig?.agentUpdateMode === 'sync', sprites: store.spriteIds.length > 0 },
  );
  const i32Write = pendingAgentWebgpuUsesI32Write;
  const usage = pendingAgentWebgpuUsage;
  const omShaders = pendingAgentWebgpuOmShaders;
  const token = ++agentWebgpuBuildToken;
  agentWebgpuHashOverflowWarned = false;
  void (async () => {
    try {
      const rt = await createAgentWebGPURuntime(behaviour, force, layout, i32Write, usage, omShaders);
      // A1.5 — select the OM colour pass matching the active agent viewer.
      rt.activeOmMappingId = agentColorViewer;
      // Guard against a re-init that swapped the store / changed the target /
      // launched a newer build while this one was in flight.
      if (agentStore === store && agentTarget === 'webgpu' && token === agentWebgpuBuildToken) {
        // E1: uncaptured-error + device-loss diagnostics are consolidated at the
        // shared-device singleton (sharedGpuDevice.ts) — one hook set for BOTH the
        // grid + agent runtimes (the device is shared; per-runtime hooks would
        // mislabel grid errors as agent errors and accumulate a lost handler per
        // rebuild on the surviving device). Real dispatch failures stay
        // user-visible via the pushErrorScope('validation') around each dispatch
        // (runAgentStepWebGPUInner / runAgentBatchResident) — the P0 silent-error
        // guard is unchanged.
        agentWebgpuRuntime = rt;
        // A1: signal the main thread the agent WebGPU runtime is up so it can
        // (re)attach its render canvas (the direct-render gate is evaluated
        // main-side; this is just the "runtime ready" trigger, like the grid's
        // useWebGPUStatus). Harmless when the model isn't render-eligible.
        self.postMessage({ type: 'agentRuntimeReady' });
      } else {
        destroyAgentWebGPURuntime(rt);
      }
    } catch (e) {
      agentWebgpuRuntime = null;
      if (e instanceof NoGpuDevice) postGpuGone(false);
      else postFallback('[agents] WebGPU runtime build failed, falling back to JS: ' + ((e as Error)?.message || e));
    }
  })();
}

/** Refresh per-agent colours from the active AGENT output mapping (without
 *  advancing the simulation). When the model has agent mappings, the per-agent
 *  colour pass for `agentColorViewer` reads each agent's linked attribute and
 *  writes its colour ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so switching the agent viewer, seeding, painting or
 *  killing recolours immediately. When there are no agent mappings this is a
 *  no-op: agents are coloured by the behaviourStep's Set Cell Looks during a
 *  step (running the behaviour fn here would advance the rule). */
function runAgentColorPass(): void {
  const s = agentStore;
  if (!s || agentOutputMappingFns.length === 0) return;
  const om = agentOutputMappingFns.find(f => f.mappingId === agentColorViewer)
    ?? agentOutputMappingFns[0];   // default to the first agent mapping
  if (!om) return;
  try {
    // The colour pass guards setCellLooks with `activeViewer === <mappingId>`, so
    // run it with activeViewer = this mapping's id (NOT the global cell viewer).
    // The step's hash is of before the agents moved, and forming bonds throws it away.
    if (om.searches) indexAgentsNow(s);
    om.fn(...buildAgentLoopArgs(s, om.mappingId));
  } catch (e) {
    // Drop the failing pass (mirrors the behaviour/division fns nulling
    // themselves) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â runAgentColorPass runs on every sendColors, so a throwing fn
    // would otherwise spam one error post per step of play.
    agentOutputMappingFns = agentOutputMappingFns.filter(f => f !== om);
    self.postMessage({ type: 'error', message: `[agents] color pass "${om.mappingId}" failed (disabled until recompile): ` + ((e as Error)?.message || e) });
  }
}

/** Write per-attribute values onto agents (read + write buffers). Shared by
 *  the paintAgents handler and the seedAgents `sets` post-init loop. Values are
 *  pre-encoded numerics (encodeAttrValue UI-side, like paintManual). */
function applyAgentSets(store: AgentStore, ids: readonly number[], sets: Array<{ attrId: string; value: number }>): void {
  // As the manual brush does for cells: an attribute goes only to agents that have it, and
  // a parent that is set together with it counts with its new value.
  const painted = new Map(sets.map(s => [s.attrId, s.value]));
  const list = agentAttrs as unknown as Attribute[];
  const entries = sets.map(s => ({ s, owners: subAttrInfo(list.find(a => a.id === s.attrId), { attributes: list })?.owners ?? [] }));
  for (const id of ids) {
    if (id < 0 || id >= store.highWater || !store.alive[id]) continue;
    const has = entries.filter(e => ownersMatch(e.owners, p => painted.get(p) ?? store.attrRead[p]?.[id]));
    for (const { s } of has) {
      const r = store.attrRead[s.attrId]; const w = store.attrWrite[s.attrId];
      if (r) r[id] = s.value;
      if (w) w[id] = s.value;
    }
  }
}

/** Build the args for the compiled Agent Init Event function (a once-per-reset
 *  SETUP function ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â NOT loop-wrapped). MIRRORS `buildAgentInitParams` in compile.ts
 *  EXACTLY: the host closures + maxAgents, the writable geometry buffers, the agent
 *  attr buffers, the global/rng/field block, then `_agentSeedBase`. */
/** The ABI shape (primitives) for the shared agent-ABI descriptor ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the worker
 *  analogue of compile.ts's `agentAbiShapeOf(model)`. `s.attrSpecs` mirrors
 *  `agentAttrsOf(model)` and `fieldSpecs` mirrors `cellFieldAttrsOf(model)` in
 *  the SAME order, and `s.worldDepth > 1 ÃƒÂ¢Ã…Â¸Ã‚Âº is3dModel(model)`, so this produces
 *  the identical ordered field list. */
function agentAbiShapeOfStore(s: AgentStore, nearby = false): AgentAbiShape {
  // `s.bondAttrSpecs` is built from the init message's `bondAttributes` through the
  // SAME `bondAttrsOf` filter the compiler uses (and is empty when maxBonds is 0),
  // so the `_bondAttr_<id>` block matches the compiled param list exactly.
  // L2 — `usesGeneration: true` ALWAYS on the ARG side (the compiler passes the
  // graph's real answer on the PARAM side). Params ≤ args is the safe direction,
  // so this makes the dangerous one — a declared `_generation` with no value —
  // structurally impossible. See the note on AgentAbiShape.usesGeneration.
  // C9 / STEP 4: the gates come from the STORE — the record it actually
  // ALLOCATED — so the arg list can never describe a different field set than
  // the store has. (The store got them from the SHIPPED `agentFieldGates`, the
  // same record the compiler used for the param list.)
  // D3 / D4: unlike `usesGeneration`, these two are SYMMETRICALLY gated — the
  // worker reads the SHIPPED compiler-derived flags (it keeps no model, so it
  // cannot re-derive them) and passes the args only when the params exist. That
  // keeps the DEV arity assert exact at `params ∈ {args − 1, args}` instead of
  // widening it to `args − 2` for every model.
  return { is3d: s.worldDepth > 1, agentAttrs: s.attrSpecs, fieldAttrs: fieldSpecs, hasLookupTables, bondAttrs: s.bondAttrSpecs, usesGeneration: true, usesDivisionSibling: agentUsesDivisionSibling, usesDivisionRequests: agentUsesDivisionRequests, findsNearby: nearby, gates: s.fieldGates };
}

/** The shared runtime values (external caches) every kind resolves from ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â pulled
 *  live from the worker module globals. `hash` + `viewer` (+ the per-kind extras)
 *  are set by the caller. */
function agentAbiBaseRt(): Omit<AgentAbiRuntime, 'hash' | 'viewer'> {
  return {
    emptyI32: EMPTY_I32,
    modelAttrs: cachedModelAttrs,
    indicators: cachedIndicators,
    rngState, stopFlag,
    glyphCodes: GLYPH_NOOP_CODES, glyphColors: GLYPH_NOOP_COLORS,
    lookupTables: cachedInteractionTables,
    width, height, total, torus: boundaryTreatment === 'torus',
    fieldArray: (id: string) => readAttrs[id],
    generation,   // L2 — the value behind `_generation` (see GetGenerationNode)
  };
}

function buildAgentInitArgs(
  s: AgentStore,
  agentCreate: (x: number, y: number, z: number, radius: number) => number,
  agentAddToWorld: (id: number) => void,
  seedBase: number,
): unknown[] {
  const rt: AgentAbiRuntime = { ...agentAbiBaseRt(), hash: null, viewer: activeViewer, agentCreate, agentAddToWorld, seedBase };
  return buildAgentAbiArgs('init', agentAbiShapeOfStore(s), s, rt);
}

/** Run the Agent Init Event once on Reset (Generic Agent Platform). It runs on a
 *  FRESH store (initAgents() always precedes it), so no double-spawn. The user
 *  loops + Create Agent / Add Agent To World to seed the initial population on top
 *  of the config `seedCount` baseline. Host closures encapsulate the engine
 *  interaction; Create stages a slot (alive=0), Add commits it; a Create without
 *  an Add is swept back to the free-list (no leak). */
function runAgentInit(): void {
  if (!agentInitFn || !agentStore) return;
  const s = agentStore;
  const seedBase = s.highWater;   // the seedIndexBase value-out
  const created: number[] = [];
  const createdSet = new Set<number>();
  let overflowed = false;
  const agentCreate = (x: number, y: number, z: number, radius: number): number => {
    const id = allocAgentSlot(s);
    if (id < 0) { overflowed = true; return -1; }
    initAgentSlot(s, id, x, y, z || 0, radius || cbNum(centerBasedConfig!, 'defaultRadius'), id);
    s.alive[id] = 0; s.liveCount--;   // STAGE (un-commit the alloc until Add To World)
    created.push(id);
    createdSet.add(id);
    return id;
  };
  const agentAddToWorld = (id: number): void => {
    // Only commit ids this Init Event actually staged via Create Agent. An
    // arbitrary graph-wired id could otherwise mark a never-initialised slot (or
    // a free-listed one) alive ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a ghost agent + a permanently wrong liveCount,
    // or a slot later double-allocated by allocAgentSlot.
    if (createdSet.has(id) && !s.alive[id]) { s.alive[id] = 1; s.liveCount++; }
  };
  try {
    (agentInitFn as (...a: unknown[]) => void)(...buildAgentInitArgs(s, agentCreate, agentAddToWorld, seedBase));
  } catch (e) {
    self.postMessage({ type: 'error', message: '[agents] init event failed: ' + ((e as Error)?.message || e) });
  }
  // Leak sweep: free any Created-but-not-Added slot (still staged at alive=0).
  for (const id of created) if (!s.alive[id]) freeStagedSlot(s, id);
  // Sync xNext=x for live agents so a Set Agent Position override propagates
  // through the first integration step (initAgentSlot set xNext at Create time).
  // zNext too in 3D ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â without it a z override is undone by the first swap.
  const initIs3d = s.worldDepth > 1;
  for (let i = 0; i < s.highWater; i++) {
    if (s.alive[i]) { s.xNext[i] = s.x[i]!; s.yNext[i] = s.y[i]!; if (initIs3d) s.zNext[i] = s.z[i]!; }
  }
  // Sync agent mode double-buffers the attributes: the Init Event's Set Attribute
  // / a by-id Set Attribute wrote the WRITE buffer, but the first behaviour step (and
  // getState / the first colour pass) read the READ buffer. Copy writeÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢read so the
  // init-built state is the readable initial state. (No-op in async: r aliases w.)
  if (s.syncAttrs) {
    for (const spec of s.attrSpecs) {
      const r = s.attrRead[spec.id], w = s.attrWrite[spec.id];
      if (r && w && r !== w) for (let i = 0; i < s.highWater; i++) r[i] = w[i]!;
    }
  }
  if (overflowed) self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached during Init Event (maxAgents=${s.maxAgents}). Some Create Agent calls were skipped.` });
}

/** How a single-agent function (Division Event, Input Mapping) finds nearby agents:
 *  - `none`: it does not look for any;
 *  - `hash`: in an index of where the agents are now, made once before the first call;
 *  - `all`: by looking at every agent, because it can move agents or add new ones itself and
 *    the index would not know them in the next call. */
type NearbySearch = 'none' | 'hash' | 'all';
const nearbySearchOf = (code: string): NearbySearch =>
  !findsNearby(code) ? 'none' : /_agentX\[\w+\] = |_agentAddToWorld\(/.test(code) ? 'all' : 'hash';
const hashFor = (nearby: NearbySearch): SpatialHash | null => (nearby === 'hash' ? currentAgentHash : null);

/** How large the bins of the hash must be: what the soft-sphere and Get Nearby Agents need,
 *  and with the reach of charge on top. */
function agentBinEdges(s: AgentStore): { collisionBinEdge: number; binEdge: number } {
  const cfg = centerBasedConfig;
  let maxR = cbNum(cfg, 'defaultRadius');
  for (let i = 0; i < s.highWater; i++) if (s.alive[i] && s.radius[i]! > maxR) maxR = s.radius[i]!;
  const collisionBinEdge = Math.max(cbNum(cfg, 'interactionRange') * 2 * maxR, agentSearchEdge);
  // THE TRAP: the charge cutoff MUST join this max, or the 3×3(×3) stencil does not
  // reach as far as the charge force claims to and every pair beyond one bin is
  // silently dropped — plausible-looking, wrong physics, no error. `chargeBinEdgeOf`
  // is 0 when charge is off, so this is byte-identical then.
  return { collisionBinEdge, binEdge: Math.max(collisionBinEdge, chargeBinEdgeOf(cfg)) };
}

/** Index the agents where they are now. It replaces the step's hash: both use one buffer. */
function indexAgentsNow(s: AgentStore): void {
  currentAgentHash = buildSpatialHash(s, Math.max(1e-3, agentBinEdges(s).binEdge), s.worldWidth, s.worldHeight, s.worldDepth, boundaryTreatment === 'torus', agentHashReserve);
}

/** The rule itself changes where agents are or how large they are (Set Agent Position, Set Agent Radius). */
let agentRuleReshapes = false;
const afterRuleViews = new WeakMap<AgentStore, AgentStore>();
/** The store as the forces of this step see it: the agents where the rule has just put them. Those it created
 *  come after `hw`, the high water of before the rule, and take part from the next step on. `at` holds the places
 *  when the CPU's arrays do not have them yet (WebGPU). It has index buffers of its own. */
function agentsAfterRule(s: AgentStore, hw: number, at?: AgentPlaces): AgentStore {
  let now = afterRuleViews.get(s);
  if (!now) { now = Object.create(s) as AgentStore; afterRuleViews.set(s, now); }
  return Object.assign(now, { highWater: hw, x: at?.x ?? s.x, y: at?.y ?? s.y, z: at?.z ?? s.z, radius: at?.radius ?? s.radius });
}
/** Copy the hash and the octree into the memory of the WASM modules (only the live part of each array; their
 *  sizes travel as arguments). The caller has checked that the hash fits. The regions of the octree exist only
 *  with GLOBAL charge. */
function copyIndexIn(s: AgentStore, hash: SpatialHash | null, tree: AgentOctree | null): void {
  const buf = s.memory!.buffer, L = s.layout!;
  if (hash) {
    const nBins = hash.nBinsX * hash.nBinsY * hash.nBinsZ, used = hash.binStart[nBins]!;
    new Int32Array(buf, L.hashBinStartOffset, nBins + 1).set(hash.binStart.subarray(0, nBins + 1));
    if (used > 0) new Int32Array(buf, L.hashBinAgentsOffset, used).set(hash.binAgents.subarray(0, used));
  }
  if (tree && L.chargeTreeNodes > 0) {
    const nN = Math.min(tree.nodeCount, L.chargeTreeNodes), nP = Math.min(tree.pointCount, s.maxAgents);
    new Float64Array(buf, L.treeSortedXOffset, nP).set(tree.sortedX.subarray(0, nP));
    new Float64Array(buf, L.treeSortedYOffset, nP).set(tree.sortedY.subarray(0, nP));
    new Float64Array(buf, L.treeSortedZOffset, nP).set(tree.sortedZ.subarray(0, nP));
    new Float64Array(buf, L.treeNodeCxOffset, nN).set(tree.nodeCx.subarray(0, nN));
    new Float64Array(buf, L.treeNodeCyOffset, nN).set(tree.nodeCy.subarray(0, nN));
    new Float64Array(buf, L.treeNodeCzOffset, nN).set(tree.nodeCz.subarray(0, nN));
    new Float64Array(buf, L.treeNodeExtOffset, nN).set(tree.nodeExt.subarray(0, nN));
    new Int32Array(buf, L.treeNodeStartOffset, nN).set(tree.nodeStart.subarray(0, nN));
    new Int32Array(buf, L.treeNodeEndOffset, nN).set(tree.nodeEnd.subarray(0, nN));
    new Int32Array(buf, L.treeNodeNextOffset, nN).set(tree.nodeNext.subarray(0, nN));
  }
}
/** What the forces look things up in, made from these agents. */
function indexForForces(now: AgentStore, chargeTreeToo: boolean, treeNodes?: number): { hash: SpatialHash | null; tree: AgentOctree | null } {
  return {
    hash: buildSpatialHash(now, Math.max(1e-3, agentBinEdges(now).binEdge), now.worldWidth, now.worldHeight, now.worldDepth, boundaryTreatment === 'torus', agentHashReserve),
    tree: chargeTreeToo ? buildAgentOctree(now, now.worldDepth > 1, treeNodes) : null,
  };
}

/** Run the Division Event graph per daughter so the user can reassign daughter
 *  attributes (asymmetric inheritance). Daughters already inherited the mother's
 *  attributes VERBATIM in `divideAgent` (daughter A reuses the mother slot, so
 *  its attrs ARE the mother's; daughter B was copied), so a divisionEvent like
 *  "daughter 0: energy = energyÃƒâ€šÃ‚Â·0.7" reads the inherited value and rewrites it.
 *  daughterIndex 0 = A (the reused mother slot), 1 = B (the new slot).
 *
 *  ABI note (z-axis): the divisionEvent's `axisDefaultZ` value-out rides the
 *  `s.divideAxisZ` BUFFER arg (stamped onto both daughters at the division site,
 *  sim.worker.ts ~:1004), NOT a scalar ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â unlike `axisX`/`axisY`, which ARE passed
 *  as the scalar args below. Keep that asymmetry in mind when editing the ABI. */
function runDivisionEvent(events: Array<{ mother: number; a: number; b: number; axisX: number; axisY: number }>): void {
  if (!agentDivisionFn || !agentStore) return;
  const fn = agentDivisionFn, nearby = agentDivisionNearby;
  const s = agentStore;
  if (nearby === 'hash') indexAgentsNow(s);
  for (const ev of events) {
    // RULE TRACE — the traced agent DIVIDING. Daughter A reuses the mother's
    // slot, so `ev.a` is the id the user is watching; daughter 0 (A) is traced,
    // BEFORE the real event rewrites the inherited attributes, so the panel
    // shows what the division rule read. Daughter B is a brand-new slot the user
    // never selected, and tracing both would post two conflicting traces of one
    // root in the same generation.
    if (traceAgentTarget !== null && ev.a === traceAgentTarget && traceFns.has(TRACE_ROOT_AGENT_DIVISION)) {
      traceRootSync(TRACE_ROOT_AGENT_DIVISION, buildDivisionArgs(s, ev.a, 0, ev.axisX, ev.axisY, ev.b, nearby), ev.a, { kind: 'agent', id: ev.a });
    }
    try {
      // D3 — each daughter is told the OTHER's slot id, so ONE event can set both
      // daughters' attributes by id (both are ALIVE here, satisfying the strict
      // guard the division root emits) or bond them to a third party.
      fn(...buildDivisionArgs(s, ev.a, 0, ev.axisX, ev.axisY, ev.b, nearby));
      fn(...buildDivisionArgs(s, ev.b, 1, ev.axisX, ev.axisY, ev.a, nearby));
    } catch (e) {
      self.postMessage({ type: 'error', message: '[agents] division event failed: ' + ((e as Error)?.message || e) });
      agentDivisionFn = null;
      break;
    }
  }
}

/** Args for the compiled divisionEvent function ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a SINGLE-agent function (not
 *  loop-wrapped): the daughter slot `idx`, its `daughterIndex` (0/1), the engine
 *  axis defaults, then the same engine buffers + user attrs the behaviour fn
 *  gets. MIRRORS `buildDivisionParams` in compile.ts.
 *
 *  MIRROR invariant (B1/B2): the trailing 3D block (`s.z, s.vz, s.divideAxisZ,
 *  s.worldDepth` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â NO `forceZ`, division is force-read-only) is pushed ONLY when
 *  `s.worldDepth > 1`, exactly when `buildDivisionParams` pushes its 3D params
 *  under `is3dModel(model)`. `is3dModel(model) ÃƒÂ¢Ã…Â¸Ã‚Âº s.worldDepth > 1` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â edit BOTH
 *  together or every arg shifts one slot. */
function buildDivisionArgs(s: AgentStore, idx: number, daughterIndex: number, axisX: number, axisY: number, siblingId = -1, nearby: NearbySearch = 'none'): unknown[] {
  // The division event's w_ block ALIASES attrRead (immediate writes in the
  // sequential structural phase, which runs AFTER swapAgentAttrs) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the shared
  // descriptor handles that per-kind (agentAbi.ts). NO forceZ in the 3D block
  // (division reads forces, never writes them) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â also in the descriptor.
  const rt: AgentAbiRuntime = { ...agentAbiBaseRt(), hash: hashFor(nearby), viewer: activeViewer, idx, daughterIndex, axisX, axisY, siblingId };
  return buildAgentAbiArgs('division', agentAbiShapeOfStore(s, nearby !== 'none'), s, rt);
}

/** Args for a compiled Agent INPUT Mapping fn — a SINGLE-agent function run once
 *  per PAINTED agent. MIRRORS `buildAgentInputParams` in compile.ts (both iterate
 *  the shared descriptor's `input` kind, so they cannot desync in order). The
 *  three brush-colour params are prepended by the CALLER, exactly as the compiler
 *  prepends them to the param string. `w_` aliases attrRead (the descriptor
 *  handles that per-kind) so a paint write lands on the LIVE buffer.
 *
 *  `viewer` is the CELL `activeViewer`, matching `buildDivisionArgs` — a Set Cell
 *  Looks guarded by an AGENT mapping id therefore never fires here, and the
 *  `runAgentColorPass()` on the next line of the handler would overwrite it
 *  anyway. Agent colour belongs to the Output Mapping, not to a paint graph. */
function buildAgentInputArgs(
  s: AgentStore, idx: number,
  agentCreate: (x: number, y: number, z: number, radius: number) => number,
  agentAddToWorld: (id: number) => void,
  nearby: NearbySearch = 'none',
): unknown[] {
  const rt: AgentAbiRuntime = { ...agentAbiBaseRt(), hash: hashFor(nearby), viewer: activeViewer, idx, agentCreate, agentAddToWorld };
  return buildAgentAbiArgs('input', agentAbiShapeOfStore(s, nearby !== 'none'), s, rt);
}

/** Args for a compiled SPAWNER-kind Agent Input Mapping fn — a once-per-brush-
 *  application function with NO self. MIRRORS `buildAgentSpawnerParams` (both
 *  iterate the shared descriptor's `spawner` kind). Structurally the init args
 *  plus the brush block. */
function buildAgentSpawnerArgs(
  s: AgentStore,
  agentCreate: (x: number, y: number, z: number, radius: number) => number,
  agentAddToWorld: (id: number) => void,
  seedBase: number,
  brushX: number, brushY: number, brushZ: number, brushRadius: number,
): unknown[] {
  const rt: AgentAbiRuntime = {
    ...agentAbiBaseRt(), hash: null, viewer: activeViewer,
    agentCreate, agentAddToWorld, seedBase, brushX, brushY, brushZ, brushRadius,
  };
  return buildAgentAbiArgs('spawner', agentAbiShapeOfStore(s), s, rt);
}

/**
 * The BRUSH-LOCAL spawn closures — the grow-only Create Agent / Add Agent To
 * World pair an input-mapping graph (either kind) gets, plus the leak sweep.
 *
 * GROW-ONLY, exactly like the behaviour graph's pair: a Create appends at
 * `highWater` rather than reusing a free-list hole, so a slot freed by a Kill
 * EARLIER IN THE SAME BRUSH APPLICATION can never be handed straight back out —
 * which would let a graph configure a slot it just destroyed. `sweep()` frees any
 * handle that was Created but never Added (the Init Event's rule).
 */
function makeBrushSpawnClosures(s: AgentStore) {
  const created: number[] = [];
  const createdSet = new Set<number>();
  let overflowed = false;
  const agentCreate = (x: number, y: number, z: number, radius: number): number => {
    if (s.highWater >= s.maxAgents) { overflowed = true; return -1; }
    const id = s.highWater++;
    initAgentSlot(s, id, x, y, z || 0, radius || cbNum(centerBasedConfig!, 'defaultRadius'), id);
    s.alive[id] = 0;                       // STAGE — un-committed until Add To World
    created.push(id); createdSet.add(id);
    return id;
  };
  const agentAddToWorld = (id: number): void => {
    // Only commit ids THIS application staged (an arbitrary wired id must never
    // ghost-commit a dead / uninitialised slot).
    if (createdSet.has(id) && !s.alive[id]) { s.alive[id] = 1; s.liveCount++; }
  };
  const sweep = (): boolean => {
    for (const id of created) if (!s.alive[id]) freeStagedSlot(s, id);
    // xNext must track a Set Agent Position override or the first integration
    // step undoes it (the Init Event's post-pass, same reason).
    const is3d = s.worldDepth > 1;
    for (const id of created) {
      if (!s.alive[id]) continue;
      s.xNext[id] = s.x[id]!; s.yNext[id] = s.y[id]!;
      if (is3d) s.zNext[id] = s.z[id]!;
    }
    created.length = 0; createdSet.clear();
    const o = overflowed; overflowed = false;
    return o;
  };
  return { agentCreate, agentAddToWorld, sweep };
}

/**
 * DRAIN the kill requests an input-mapping graph raised, IMMEDIATELY.
 *
 * THE SEMANTICS, chosen deliberately: a paint is a USER GESTURE between
 * generations, so "I clicked erase" must remove the agent NOW. Leaving the flags
 * for the next generation's structural phase would make an erase brush do nothing
 * until the user pressed Play — and on a PAUSED model, nothing ever. So the
 * handler drains them the way the structural phase does (`freeAgentSlot` breaks
 * every bond both ways + bumps the slot epoch, so no dangling bond survives),
 * then clears the flags so a later structural phase cannot see them again.
 *
 * Returns how many agents died (0 ⇒ the common case, and the scan is the only
 * cost — O(highWater) once per brush application, not per agent).
 */
/** One-shot capacity notice for a brush-driven spawn (the Init Event's message,
 *  reworded for the gesture that caused it). */
function postAgentOverflow(): void {
  const s = agentStore;
  self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached (maxAgents=${s?.maxAgents ?? 0}). Some Create Agent calls in the brush graph were skipped.` });
}

function drainBrushKillRequests(s: AgentStore): number {
  let killed = 0;
  for (let i = 0; i < s.highWater; i++) {
    if (!s.killRequest[i]) continue;
    s.killRequest[i] = 0;
    if (s.alive[i]) { freeAgentSlot(s, i); killed++; }
  }
  return killed;
}

/** Run one Agent Input Mapping graph over the given agents (the agent Paint
 *  brush). `r`/`g`/`b` are the brush colour (0-255) the graph's root exposes.
 *  Sequential + single-agent, like `runDivisionEvent`; dead / out-of-range ids are
 *  skipped. A throwing fn is DROPPED (one error post, not one per painted agent). */
function runAgentInputMapping(mappingId: string, ids: number[], values: number[]): void {
  const s = agentStore;
  if (!s || agentInputMappingFns.length === 0) return;
  const im = agentInputMappingFns.find(f => f.mappingId === mappingId);
  if (!im) return;   // no graph for this mapping -> the paint is a no-op
  // The payload's length IS the leading-argument count, so a disagreement with the
  // compiled fn shifts EVERY descriptor arg one or more slots — the silent
  // plausible-garbage failure mode the arity assert exists to catch, but at
  // RUNTIME. It is reachable without any bug: a paint flushed from the main
  // thread's rAF using the NEW model's channel count can reach the worker before
  // the `recompile` that installs the matching fn. Skip the paint (a no-op beats
  // corrupting agent state) and report once — the very next recompile fixes it.
  if (values.length !== im.channels) {
    agentInputMappingFns = agentInputMappingFns.filter(f => f !== im);
    self.postMessage({ type: 'error', message: `[agents] input mapping "${mappingId}" paint skipped: payload carries ${values.length} channel value(s) but the compiled graph declares ${im.channels} (stale compile - recompile to fix).` });
    return;
  }
  if (im.spawner) {
    self.postMessage({ type: 'error', message: `[agents] input mapping "${mappingId}" is a SPAWNER brush — it cannot run per painted agent (send spawnAgentsBrush).` });
    return;
  }
  // The painted ids are RESOLVED UP FRONT against the pre-paint population: an
  // editor graph may Create agents (which grow `highWater`) and Kill agents, and
  // neither must change the set the user's stroke selected — a newborn appended
  // mid-loop would otherwise be painted by the same stroke that made it.
  const targets = ids.filter(id => id >= 0 && id < s.highWater && s.alive[id]);
  const { agentCreate, agentAddToWorld, sweep } = makeBrushSpawnClosures(s);
  if (im.nearby === 'hash' && targets.length > 0) indexAgentsNow(s);
  for (const id of targets) {
    // A target killed by an EARLIER agent in this same stroke is skipped (the
    // kill drain runs after the loop, but `freeAgentSlot` is not what clears
    // `alive` here — the flag is; so re-check it cheaply).
    if (!s.alive[id]) continue;
    // RULE TRACE — an agent paint that hits the traced agent runs its Input
    // Mapping graph on it: trace that root with the STROKE's channel payload,
    // BEFORE the real call rewrites the agent (the cell `inputColor` rule).
    if (traceAgentTarget === id && !traceCodesStale) {
      const imKey = traceAgentInputMappingKey(mappingId);
      if (traceFns.has(imKey)) {
        traceRootSync(imKey, [...values, ...buildAgentInputArgs(s, id, agentCreate, agentAddToWorld, im.nearby)], id, { kind: 'agent', id });
      }
    }
    try {
      im.fn(...values, ...buildAgentInputArgs(s, id, agentCreate, agentAddToWorld, im.nearby));
    } catch (e) {
      sweep();
      agentInputMappingFns = agentInputMappingFns.filter(f => f !== im);
      self.postMessage({ type: 'error', message: `[agents] input mapping "${mappingId}" failed (disabled until recompile): ` + ((e as Error)?.message || e) });
      return;
    }
  }
  if (sweep()) postAgentOverflow();
  drainBrushKillRequests(s);
}

/** Run a SPAWNER-kind Agent Input Mapping once per brush application. No self —
 *  the graph gets the brush's world position + radius and creates the agents
 *  itself. Same grow-only closures + leak sweep + immediate kill drain as the
 *  editor kind. */
function runAgentSpawnerBrush(
  mappingId: string,
  points: Array<{ x: number; y: number; z?: number }>,
  radius: number,
  values: number[],
): void {
  const s = agentStore;
  if (!s || agentInputMappingFns.length === 0) return;
  const im = agentInputMappingFns.find(f => f.mappingId === mappingId);
  if (!im) return;
  if (!im.spawner) {
    self.postMessage({ type: 'error', message: `[agents] input mapping "${mappingId}" is an EDITOR brush — it needs the agents it paints (send paintAgentsColor).` });
    return;
  }
  if (values.length !== im.channels) {
    agentInputMappingFns = agentInputMappingFns.filter(f => f !== im);
    self.postMessage({ type: 'error', message: `[agents] spawner mapping "${mappingId}" skipped: payload carries ${values.length} channel value(s) but the compiled graph declares ${im.channels} (stale compile - recompile to fix).` });
    return;
  }
  const { agentCreate, agentAddToWorld, sweep } = makeBrushSpawnClosures(s);
  let overflow = false;
  for (const p of points) {
    // `seedBase` is highWater at the START of THIS application, so the graph can
    // number the agents it is about to create (the Init Event's semantics).
    const seedBase = s.highWater;
    try {
      im.fn(...values, ...buildAgentSpawnerArgs(
        s, agentCreate, agentAddToWorld, seedBase,
        p.x, p.y, p.z ?? 0, radius,
      ));
    } catch (e) {
      sweep();
      agentInputMappingFns = agentInputMappingFns.filter(f => f !== im);
      self.postMessage({ type: 'error', message: `[agents] spawner mapping "${mappingId}" failed (disabled until recompile): ` + ((e as Error)?.message || e) });
      return;
    }
    // Sweep PER APPLICATION so a leaked handle cannot survive into the next
    // point's `seedBase` and be double-counted.
    if (sweep()) overflow = true;
  }
  if (overflow) postAgentOverflow();
  drainBrushKillRequests(s);
}

/** Build the args for the compiled behaviourStep function. MIRRORS
 *  `buildAgentLoopParams` in compile.ts EXACTLY (same order). Single-buffer
 *  agent attrs (attrWrite aliases attrRead). Called once per step (the spread
 *  is fine ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the function is loop-wrapped, not per-agent).
 *
 *  MIRROR invariant (B1/B2): the trailing 3D block (`s.z, s.vz, s.forceZ,
 *  s.divideAxisZ, s.worldDepth`) is pushed ONLY when `s.worldDepth > 1`, exactly
 *  when `buildAgentLoopParams` pushes its 3D params under `is3dModel(model)`.
 *  `is3dModel(model) ÃƒÂ¢Ã…Â¸Ã‚Âº s.worldDepth > 1` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â edit BOTH together. */
/** Args for the compiled behaviour fn. `agentCreate`/`agentAddToWorld` are the
 *  unified-spawn host closures (Create Agent + Add Agent To World in the Behaviour
 *  graph, mid-step). They default to safe NO-OPS (create ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ -1, add ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ no-op) for the
 *  colour-pass + arity-assert call sites, which never spawn; `runAgentStep` passes
 *  the real grow-only closures. */
function buildAgentLoopArgs(
  s: AgentStore, viewerOverride?: string,
  agentCreate: (x: number, y: number, z: number, radius: number) => number = () => -1,
  agentAddToWorld: (id: number) => void = () => {},
): unknown[] {
  const rt: AgentAbiRuntime = { ...agentAbiBaseRt(), hash: currentAgentHash, viewer: viewerOverride ?? activeViewer, agentCreate, agentAddToWorld };
  return buildAgentAbiArgs('loop', agentAbiShapeOfStore(s), s, rt);
}

/** Re-derive the clamped force-integration timestep from the live config.
 *  Mathias-2020 monotonicity bound: for a linear spring `F = ÃƒÅ½Ã‚Â¼(dÃƒÂ¢Ã‹â€ Ã¢â‚¬â„¢s)`,
 *  `ÃƒÅ½Ã¢â‚¬Ât*_mono = 1/(2Ãƒâ€šÃ‚Â·ÃƒÅ½Ã‚Â¼_eff)`, so `ÃƒÅ½Ã¢â‚¬Ât ÃƒÂ¢Ã¢â‚¬Â Ã‚Â min(ÃƒÅ½Ã¢â‚¬Ât_user, 0.4Ãƒâ€šÃ‚Â·ÃƒÅ½Ã¢â‚¬Ât*_mono) = 0.2/ÃƒÅ½Ã‚Â¼_eff`
 *  with `ÃƒÅ½Ã‚Â¼_eff = ÃƒÅ½Ã‚Â¼_R + ÃƒÅ½Ã‚Â»_max`. Must be re-evaluated on any force / bond-ÃƒÅ½Ã‚Â»
 *  parameter change (the silent-drift hazard). */
function clampAgentDt(): void {
  if (!agentStore || !centerBasedConfig) return;
  // C1 (P4): the arithmetic lives in `effectiveAgentDt` (model/centerBased.ts) so
  // the Properties readout resolves the SAME number from the SAME place — the
  // engine keeps this exact value (same operands, same order), the UI gains the
  // ability to explain it.
  agentStore.dt = effectiveAgentDt(centerBasedConfig).dt;
}

/** Commit the position double-buffer (x ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Â xNext, y ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Â yNext, and z ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Â zNext in
 *  3D). ROUTED through this ONE helper (S11) so the reference-swapÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢copy-into
 *  conversion (B10/AW-SWAP) lives in a single function.
 *
 *  AW-SWAP (B10): under a wasmMemory-backed store the SoA arrays are VIEWS at
 *  baked offsets, so a reference swap (`s.x = s.xNext`) would orphan the
 *  WASM-baked `agentX` offset from the JS reference. There we COPY-INTO
 *  (`x.set(xNext)`) so `agentX` stays at a stable offset. The copy is safe
 *  because the next step's force loop fully overwrites the whole live xNext
 *  region (alive AND dead branches both write `xN[i]`) before any read of x.
 *  For the default (plain-array) store the cheap reference swap is kept. */
function swapPositions(s: AgentStore, is3d: boolean): void {
  if (s.wasmBacked) {
    s.x.set(s.xNext); s.y.set(s.yNext);
    if (is3d) s.z.set(s.zNext);
    return;
  }
  const tmpX = s.x; s.x = s.xNext; s.xNext = tmpX;
  const tmpY = s.y; s.y = s.yNext; s.yNext = tmpY;
  if (is3d) { const tmpZ = s.z; s.z = s.zNext; s.zNext = tmpZ; }
}

/** FULL-COVERAGE WASM agent port: copy the EXTERNAL regions (model attributes /
 *  indicators / lookup tables / cell field arrays) INTO the reserved in-memory
 *  regions the WASM behaviour reads at baked offsets. The cell-field arrays
 *  (`readAttrs[id]`, the closed-feedback source) are copied as f64 (the WASM module
 *  loads them f64). No-op when the store carries no such regions. */
function copyAgentExternalRegionsIn(s: AgentStore): void {
  const L = s.layout; if (!L || !s.memory) return;
  const buf = s.memory.buffer;
  // model attributes (one f64 cell per key)
  for (const key of Object.keys(L.modelAttrOffset)) {
    const v = cachedModelAttrs[key];
    new Float64Array(buf, L.modelAttrOffset[key]!, 1)[0] = typeof v === 'number' ? v : 0;
  }
  // indicators
  if (L.indicatorCount > 0) {
    new Float64Array(buf, L.indicatorsOffset, L.indicatorCount).set(cachedIndicators.subarray(0, L.indicatorCount));
  }
  // lookup tables (row-major f64)
  for (const id of Object.keys(L.lookupTableOffset)) {
    const tbl = cachedInteractionTables[id];
    if (!tbl) continue;
    new Float64Array(buf, L.lookupTableOffset[id]!, tbl.length).set(tbl);
  }
  // cell field arrays (readAttrs[id] ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ f64). The agent-accessible cell attrs.
  if (L.fieldTotal > 0) {
    for (const id of Object.keys(L.fieldOffset)) {
      const src = readAttrs[id]; if (!src) continue;
      const dst = new Float64Array(buf, L.fieldOffset[id]!, L.fieldTotal);
      const n = Math.min(L.fieldTotal, src.length);
      for (let i = 0; i < n; i++) dst[i] = src[i]!;
    }
  }
}

/** Copy the WRITABLE external regions back OUT of agent memory after the WASM
 *  behaviour: the cell field deposit (ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `readAttrs[id]` so the cell CA step picks
 *  it up ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Decision D-FIELD) + the indicators (ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `cachedIndicators` for the stepped
 *  message). Only the agent-ACCESSIBLE-readWrite fields are deposited back. */
function copyAgentExternalRegionsOut(s: AgentStore): void {
  const L = s.layout; if (!L || !s.memory) return;
  const buf = s.memory.buffer;
  // indicators back
  if (L.indicatorCount > 0) {
    const src = new Float64Array(buf, L.indicatorsOffset, L.indicatorCount);
    for (let i = 0; i < L.indicatorCount; i++) cachedIndicators[i] = src[i]!;
  }
  // field deposit back (only the readWrite cell attrs ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the deposit targets)
  if (L.fieldTotal > 0) {
    const writeIds = new Set(fieldSpecs.filter(a => a.agentAccess === 'readWrite').map(a => a.id));
    for (const id of Object.keys(L.fieldOffset)) {
      if (!writeIds.has(id)) continue;
      const dst = readAttrs[id]; if (!dst) continue;
      const src = new Float64Array(buf, L.fieldOffset[id]!, L.fieldTotal);
      const n = Math.min(L.fieldTotal, dst.length);
      for (let i = 0; i < n; i++) dst[i] = src[i]!;
    }
  }
}

/** One agent generation: density reductions ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ compiled behaviour ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ engine force
 *  integration (soft-sphere repulsion + bond springs, overdamped Euler with a
 *  synchronous position double-buffer) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ world-bounds wrap/clamp ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ age, then the
 *  structural phase (division / growth / death). Neighbour gathering is O(N) via a
 *  uniform CSR spatial hash (buildSpatialHash, built once below and reused by the
 *  force pass + Get Nearby Agents); the all-pairs loop is only a fallback for a
 *  world too small to tile (<3 bins/axis). */
function runAgentStep(): void {
  const s = agentStore;
  if (!s) return;
  const cfg = centerBasedConfig;
  // "Use bonding physics" master toggle (req 10): when OFF, the engine applies NO
  // built-in forces ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no soft-sphere repulsion/adhesion, no bond springs, no growth
  // ramp, no auto-bond ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so agents move only by graph-authored Apply Force / Set
  // Velocity. Resolved with the customForcesOnly back-compat fallback so legacy
  // files are byte-identical (their bonding-physics models keep all four; their
  // custom-force models never used springs/growth/auto-bond anyway).
  // C9 / STEP 6 -- THE MOTION MODE. `force` (the default, and every legacy file)
  // is the historical engine, byte-for-byte. `velocity` integrates the velocity
  // the graph SET but seeds no engine forces. `static` moves nothing: the force
  // accumulation, the integrate block AND the position commit are all skipped --
  // they MUST be skipped TOGETHER, because `swapPositions` copies the stale
  // `xNext` over `x` and would otherwise revert every `Set Agent Position` write
  // (the documented Ant Necrophoresis hazard).
  const motionMode = motionModeCode(cfg);   // 0 static | 1 velocity | 2 force
  const doForces = motionMode === 2;
  const doCommit = motionMode !== 0;
  const bonding = usesBondingPhysics(cfg) && doForces;
  const springs = usesEngineSprings(cfg) && doForces;   // bond springs ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the Bonds=Physics capability (decoupled from the legacy bundle)
  const muR = cbNum(cfg, 'repulsionStiffness');
  const muA = cbNum(cfg, 'adhesionStiffness');
  const range = cbNum(cfg, 'interactionRange');
  const eta = Math.max(1e-6, cbNum(cfg, 'drag'));
  const torus = boundaryTreatment === 'torus';   // z wraps iff x/y wrap (B7/C1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â ONE flag, all 3 axes)
  const W = s.worldWidth, H = s.worldHeight;
  const halfW = W / 2, halfH = H / 2;
  const is3d = s.worldDepth > 1, D = s.worldDepth, halfD = D / 2;
  const dt = s.dt;
  // Growth ramps radiusÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢targetRadius under the Growth capability (decoupled from
  // the legacy bonding bundle ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so ticking Growth + Set Target Radius actually
  // ramps). A rate of 0 makes the ramp a no-op (`cur + sign*0 === cur` for trÃƒÂ¢Ã¢â‚¬Â°Ã‚Â cur),
  // so this freezes growth without touching the ramp blocks below.
  const growthRate = usesEngineGrowth(cfg) ? Math.max(0, cbNum(cfg, 'growthRate')) : 0;
  const hw = s.highWater;
  // `x`/`y`/`z` are LET, not const: the L3 layout-iteration loop below calls
  // swapPositions between iterations, which on the JS path swaps the x/xNext
  // REFERENCES — so these are re-read at the top of every iteration.
  let x = s.x, y = s.y, z = s.z;
  const rad = s.radius, alive = s.alive;
  const maxBonds = s.maxBonds;
  const momentum = Math.max(0, Math.min(0.999, cbNum(cfg, 'momentum')));
  const maxSpeed = Math.max(0, cbNum(cfg, 'maxSpeed'));
  const engineForces = bonding;
  // Collision capability (Agent Capability Profiles): the soft-sphere REPULSION
  // (volume exclusion) IS the collision ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â driven by the Collision capability
  // independently of the bonding-physics bundle, so a pure gas (Collision on, "Use
  // bonding physics" off) gets non-penetrating collision without cohesion/springs.
  // `muRep` = repulsion coefficient (Collision on), `muAdh` = adhesion coefficient
  // (bonding physics). `doForce` runs the neighbour force block when EITHER is on.
  // For every shipped sample doCollision === engineForces, so muRep/muAdh reduce to
  // muR/muA and this is byte-identical (verified by the force-pass parity harness).
  const doCollision = usesSoftCollision(cfg) && doForces;   // SOFT-sphere repulsion force (positional collision runs a separate projection pass below)
  const muRep = doCollision ? muR : 0;
  const muAdh = engineForces ? muA : 0;
  const doForce = doCollision || engineForces;
  // P1 (the dead density scan): the neighbour pass exists for (a) the soft-sphere
  // force and (b) the density count. With engine physics OFF and NO density
  // consumer in the graph (no neighbourDensity; no divideAgent, whose degenerate
  // axis fallback reads density), skip the WHOLE scan — measured ~70% of a
  // custom-force model's force-pass cost. density[] then keeps its last value,
  // which nothing observes (the inspector may show a stale/initial 0).
  // L1 — LONG-RANGE CHARGE. A repulsive `k·(1/(1+d²) − minC)·(pⱼ−pᵢ)` pair force
  // with a FINITE cutoff, evaluated for every candidate the stencil yields BEFORE
  // the soft-sphere's own (much smaller) `rmax` cutoff rejects it. It is the only
  // engine force with reach past contact distance, so it is what holds a grown
  // bond graph open. `minC` takes the force continuously to zero at the cutoff
  // instead of stepping. Off ⇒ `doCharge` false ⇒ every added block is skipped and
  // the loop is behaviour-identical to the pre-charge engine.
  const { doCharge: chargeResolved, chargeK, chargeMaxD2, chargeMinC, doChargeTree: treeResolved, chargeTheta2 } = chargeParamsOf(cfg);
  const doCharge = chargeResolved && doForces;   // C9: no engine force under velocity/static
  // C10 / P11a — GLOBAL charge: the same law WITHOUT a cutoff (`min_c = 0`),
  // summed over EVERY pair via a Barnes–Hut octree instead of the stencil. The two
  // are mutually exclusive by construction (`chargeParamsOf` turns the pair term
  // off under global), so the force can never be counted twice.
  const doChargeTree = treeResolved && doForces;
  // Charge needs the neighbour scan even when nothing else does (a pure charged
  // gas has no soft-sphere, no springs and no density consumer). GLOBAL charge
  // does NOT join this gate — the tree carries it, so a pure global-charge gas
  // skips the neighbour pass entirely (which, with the un-widened bin edge, is
  // the whole point of not riding the stencil).
  const doScan = doForce || agentUsesDensity || doCharge;
  // L3 — how many times the force integrator runs this generation (1 = the
  // pre-L3 engine, exactly). Resolved from the ONE clamped resolver every
  // surface reads, so the CPU and GPU paths cannot disagree about the count.
  // Under Static there is nothing to relax, so the solver runs a single pass
  // (which then only advances age / the growth ramp / the density scan).
  const layoutIters = doCommit ? layoutIterationsOf(cfg) : 1;

  // Reset the per-step force accumulator (Apply Force adds into it during
  // behaviour) BEFORE behaviour runs. forceZ is a memset of an always-zero-in-2D
  // array ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â byte-irrelevant for 2D, used by the 3D arm.
  s.forceX.fill(0, 0, hw); s.forceY.fill(0, 0, hw); s.forceZ.fill(0, 0, hw);

  // Build the uniform spatial hash from current positions ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â O(N) neighbour
  // lookups instead of O(NÃƒâ€šÃ‚Â²). Built BEFORE behaviour so Get Nearby Agents can
  // query it, then reused by the force pass. null for a world too small to tile
  // (ÃƒÂ¢Ã¢â‚¬Â°Ã‚Â¥3 bins/axis); the all-pairs fallback runs there. The interaction range OR
  // a larger Get-Nearby query radius sets the bin edge ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â sized generously so the
  // 3ÃƒÆ’Ã¢â‚¬â€3 stencil covers both the soft-sphere cutoff AND typical neighbour queries.
  const { binEdge } = agentBinEdges(s);
  let hash = buildSpatialHash(s, Math.max(1e-3, binEdge), W, H, D, boundaryTreatment === 'torus', agentHashReserve);
  currentAgentHash = hash;
  noteAgentHash(hash, Math.max(1e-3, binEdge), W, H, D, s.liveCount);
  // C10 — the Barnes–Hut octree for GLOBAL charge, built ONCE per generation from
  // the same positions the hash saw (and, like the hash, before the behaviour, so
  // the force pass and every target read one settled structure). ONE TypeScript
  // build; the WASM path copies it into memory and the GPU path uploads it.
  // A rule that moves agents, or changes their radius, leaves both out of date: then the forces
  // get new ones after it (`indexAgain`). The octree serves only the forces, so it waits.
  const indexAgain = agentRuleReshapes && (doScan || doChargeTree);
  let chargeTree = doChargeTree && !indexAgain ? buildAgentOctree(s, is3d, s.layout?.chargeTreeNodes || undefined) : null;

  // Compiled behaviour (reads positions + the PREVIOUS step's density ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a
  // one-step lag, the cost of fusing density into the single neighbour pass;
  // densities change slowly so it's a fine approximation; queries the hash via
  // Get Nearby Agents). Writes attrs / colours / forces / div+kill+bond requests.
  // Sync update mode (independent of the grid): prime the write buffer = a clone
  // of the read buffer, so attributes the behaviour doesn't touch carry over and
  // the behaviour reads the PREVIOUS step's attrs while writing the next. No-op in
  // async mode (single buffer) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â byte-identical to pre-feature.
  primeAgentAttrWrite(s);

  // PR6b-2: dispatch the behaviour loop on the agent target. The WASM loop reads/
  // writes the SAME store memory at the baked offsets (AW-MEM), so the force pass /
  // structural phase BELOW reads the same views. (W1: the force pass itself may now
  // also run on WASM ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â see the forcePass dispatch after swapAgentAttrs; the
  // structural phase + hash build always stay JS.)
  //
  // AW-RNG + AW-HASH: before the WASM call we (1) write the global `rngState[0]`
  // into the in-memory RNG cell (the WASM loop advances it + writes it back ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â JS
  // bit-parity, B13), and (2) COPY the per-step spatial hash (binStart/binAgents)
  // into the reserved in-memory views (S10) when it fits the layout's reserve;
  // the hash DIMENSIONS ride the call args. If the hash overflows the reserve
  // (the fits-check), we fall back to JS for this step (never silently wrong).
  // Unified spawning ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â RESET the per-step created-slot tracking. The grow-only
  // Create Agent + Add Agent To World closures (module-level `agentBehaviourCreate` /
  // `agentBehaviourAddToWorld`) are STABLE (so the WASM `env.agentCreate`/`env.agentAddToWorld`
  // imports, bound once at instantiate, share the SAME logic as the JS behaviour ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
  // bit-identical). They read `agentStore` + this per-step list.
  spawnCreatedList.length = 0; spawnCreatedSet.clear();
  const runBehaviourJs = () => agentBehaviourFn!(...buildAgentLoopArgs(s, undefined, agentBehaviourCreate, agentBehaviourAddToWorld));

  let ranWasm = false;
  // W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â force-pass eligibility + the hash dims it reuses. The WASM force pass can
  // only run when the WASM behaviour ran this step (so the in-memory hash was
  // copied in + the store is wasmBacked). Captured in the success branch below.
  let forcePassReady = false;
  if (agentBehaviourWasmFn && s.wasmBacked && s.memory && s.layout) {
    const fits = !hash || (hash.nBinsX * hash.nBinsY * hash.nBinsZ + 1) <= (s.layout.maxHashBins + 1);
    if (!fits) {
      // The hash exceeded the AW-HASH reserve ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â run this step on the JS fn (the
      // WASM module's binStart view can't hold it). Loud once, then per-step quiet.
      if (!agentWasmHashOverflowWarned) {
        agentWasmHashOverflowWarned = true;
        postFallback(`[agents] spatial hash (${hash!.nBinsX * hash!.nBinsY * hash!.nBinsZ} bins) exceeds the WASM reserve (${s.layout.maxHashBins}); this step runs on JS.`);
      }
      if (agentBehaviourFn) { try { runBehaviourJs(); ranWasm = true; } catch { agentBehaviourFn = null; } }
    } else {
      try {
        const buf = s.memory.buffer;
        const L = s.layout;
        // (1) seed the RNG cell from the shared stream.
        new Uint32Array(buf, L.rngStateOffset, 1)[0] = rngState[0]!;
        // (2) copy the hash and the octree into the reserved views.
        copyIndexIn(s, hash, chargeTree);
        // FULL-COVERAGE: copy the EXTERNAL regions (model attrs / indicators /
        // lookup tables / cell fields) into the reserved in-memory regions the WASM
        // module reads at baked offsets. The cell-field arrays (`readAttrs[id]`) are
        // the closed-feedback source; the WASM behaviour reads + writes them, and we
        // copy the deposit back out AFTER (Decision D-FIELD).
        copyAgentExternalRegionsIn(s);
        agentBehaviourWasmFn(s.highWater, hash ? 1 : 0, hash?.nBinsX ?? 0, hash?.nBinsY ?? 0, hash?.nBinsZ ?? 0, hash?.binSizeX ?? 1, hash?.binSizeY ?? 1, hash?.binSizeZ ?? 1,
          W, H, D, torus ? 1 : 0, hash?.originX ?? 0, hash?.originY ?? 0, hash?.originZ ?? 0,
          agentWasmViewerGuardIds.indexOf(activeViewer));
        // (3) read the advanced RNG state back so the shared stream stays in lockstep.
        rngState[0] = new Uint32Array(buf, L.rngStateOffset, 1)[0]!;
        // copy the field deposit + indicators back out (the cell CA step incorporates
        // the deposit; the indicators surface in the stepped message).
        copyAgentExternalRegionsOut(s);
        ranWasm = true;
        // W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the in-memory hash is now valid for the SAME step, so the WASM force
        // pass may reuse it. Stash the dims it needs (mirrors the behaviour's).
        forcePassReady = true;
      } catch (e) {
        postFallback('[agents] WASM behavior run failed, falling back to JS: ' + agentWasmFailure(e));
        agentBehaviourWasmFn = null;
        agentForcePassWasmFn = null;  // W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â drop the force pass too; this step runs fully on JS
        if (agentBehaviourFn) { try { runBehaviourJs(); ranWasm = true; } catch { agentBehaviourFn = null; } }
      }
    }
  }
  if (!ranWasm && agentBehaviourFn) {
    try {
      runBehaviourJs();
    } catch (e) {
      self.postMessage({ type: 'error', message: '[agents] behavior run failed: ' + ((e as Error)?.message || e) });
      agentBehaviourFn = null;
    }
  }

  // Unified spawning leak-sweep ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â free any Create Agent whose handle was never Added
  // (still staged at alive=0). freeStagedSlot pushes it to the free-list, where the
  // structural phase (division) or the next Reset reclaims it. The common
  // Create ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ configure ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ Add sequence stages nothing, so this is usually a no-op.
  for (const id of spawnCreatedList) {
    if (!s.alive[id]) { freeStagedSlot(s, id); continue; }
    // The force pass does not visit a new agent, so the position commit below would
    // put back the place it was created at: a Set Agent Position by its handle counts.
    s.xNext[id] = s.x[id]!; s.yNext[id] = s.y[id]!; s.zNext[id] = s.z[id]!;
  }

  // Sync update mode: swap the double-buffered attrs in, so the values the
  // behaviour just wrote become the live (read) buffer for the structural phase,
  // the render snapshot, and the next step. No-op in async mode.
  swapAgentAttrs(s);

  const indexNow = (): void => {
    ({ hash, tree: chargeTree } = indexForForces(agentsAfterRule(s, hw), doChargeTree, s.layout?.chargeTreeNodes || undefined));
    if (forcePassReady) copyIndexIn(s, hash, chargeTree);
  };
  if (indexAgain) indexNow();

  // L3 - LAYOUT ITERATIONS. The force integrator runs `layoutIterations` times per
  // generation (default 1 => this loop runs once and every line below is exactly the
  // pre-L3 engine). The extra iterations are PURE RELAXATION: the behaviour ran once,
  // above, and the structural phase - the bond request-queue drain, division, death,
  // auto-bond - runs once, BELOW the loop. Running the drain per iteration would
  // replay every queued Form/Break/Rewire and corrupt the graph, so the loop is kept
  // tight around force + commit and nothing else.
  //
  // The graph-authored Apply Force (forceX/Y/Z) is NOT cleared between iterations -
  // it is a constant external force for this generation, so every iteration re-seeds
  // from it, exactly as one longer step would.
  //
  // EVERY ROUND LOOKS THINGS UP AT THE PLACES OF NOW: before each further one the hash
  // and the octree are made again, as after a rule that moves agents. With the old ones a
  // pair that has just come near would be missed, and with global charge every agent would
  // be pushed by its own old place.
  for (let _lit = 0; _lit < layoutIters; _lit++) {
    // swapPositions swaps the x/xNext REFERENCES on the JS path, so re-read them
    // at the top of every iteration - a stale local would integrate the previous
    // iteration's buffer and silently freeze the layout.
    x = s.x; y = s.y; z = s.z;
    if (_lit > 0 && (doScan || doChargeTree)) indexNow();
    // Age + the growth ramp advance ONCE per generation, not once per iteration:
    // the extra iterations are solver relaxation, not extra time.
    //   growth: each iteration ramps by `rate / iterations`. The ramp is
    //     `radius += sign(dd) * rate`, CLAMPED at the target and monotonic, so N
    //     steps of rate/N move exactly `min(|dd|, rate)` toward the target - the
    //     same end radius as one step of `rate`, with no extra uniform, no second
    //     bind group and no per-target special case. `rate / 1` is exact, so the
    //     default path is byte-identical.
    //   age: every iteration's integrate block does `age += 1`; the extra ones are
    //     undone once after the loop (and, on the GPU, by the relax-commit pass).
    const growthIter = growthRate / layoutIters;
    // W1 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â THE FORCE PASS (the boost). When the WASM behaviour ran this step AND a
    // force-pass export exists, run the WASM force integrator INSTEAD of the JS loop
    // below ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â it reads/writes the SAME store memory (xNext/yNext[/zNext], vx/vy[/vz],
    // density, radius) at the baked offsets, reusing the in-memory hash already
    // copied in for the behaviour. f64 throughout ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ JSÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂWASM bit-exact. Mirrored
    // scalar-config ABI (see emitForcePass): the order here MUST match FORCE_PASS_PARAMS.
    let ranForceWasm = false;
    if (forcePassReady && agentForcePassWasmFn) {
      try {
        const dtOverEta = dt / eta;
        agentForcePassWasmFn(
          // `hw` (the PRE-behaviour bound), not the post-spawn `s.highWater`, so a
          // mid-step-Created newborn (grow-allocated beyond `hw`) is NOT force-integrated
          // the step it's born ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â it stays where Create placed it (matches the JS force
          // loop, which also iterates `hw`). Identical for non-spawn (hw === s.highWater).
          hw, hash ? 1 : 0, hash?.nBinsX ?? 0, hash?.nBinsY ?? 0, hash?.nBinsZ ?? 0,
          hash?.binSizeX ?? 1, hash?.binSizeY ?? 1, hash?.binSizeZ ?? 1,
          dtOverEta, muR, muA, range, momentum, maxSpeed, growthIter,
          W, H, D, bonding ? 1 : 0, torus ? 1 : 0,
          hash?.originX ?? 0, hash?.originY ?? 0, hash?.originZ ?? 0,
          doCollision ? 1 : 0, springs ? 1 : 0, agentUsesDensity ? 1 : 0,
          // L1 charge — ALWAYS appended, even when charge is off. The module declares
          // these four params only when the model uses charge (so a charge-off module
          // is byte-identical), and the WebAssembly JS API simply IGNORES arguments
          // past a function's declared arity. Passing them unconditionally makes the
          // one dangerous direction — a module that DECLARES them while the worker
          // omits them, which would read `undefined` ⇒ NaN ⇒ poisoned forces —
          // structurally impossible. (Asserted in scripts/parity-agent-force.mjs.)
          doCharge ? 1 : 0, chargeK, chargeMaxD2, chargeMinC,
          // C10 - the GLOBAL block, likewise ALWAYS passed (a cutoff/off module
          // declares fewer params and simply ignores these two).
          doChargeTree && chargeTree ? Math.min(chargeTree.nodeCount, s.layout?.chargeTreeNodes ?? 0) : 0,
          chargeTheta2,
        );
        ranForceWasm = true;
      } catch (e) {
        postFallback('[agents] WASM force pass failed, falling back to JS: ' + ((e as Error)?.message || e));
        agentForcePassWasmFn = null;  // drop it; the JS loop below runs this step
      }
    }

    // Single neighbour pass: graph-authored force (forceX/Y[/Z] from Apply Force) +
    // soft-sphere repulsion/adhesion (unless customForcesOnly) + bond springs +
    // density (for next step), integrated into the xNext/yNext[/zNext] double-buffer.
    // Branched on `is3d` ONCE (not per-line): the 2D else-branch is the EXACT
    // current code, verbatim (the grid's literal-verbatim-2D-fast-path lesson ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a
    // branchless always-0-dz body would change the 2D arithmetic + stencil count).
    // SKIPPED when the WASM force pass ran this step (W1).
    if (ranForceWasm) {
      // nothing ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the WASM force pass already wrote xNext/yNext[/zNext], vx/vy[/vz],
      // density, radius, and age into the store memory. swapPositions commits below.
    } else if (is3d) {
      const xN = s.xNext, yN = s.yNext, zN = s.zNext;
      const vxArr = s.vx, vyArr = s.vy, vzArr = s.vz;
      for (let i = 0; i < hw; i++) {
        if (!alive[i]) { xN[i] = x[i]!; yN[i] = y[i]!; zN[i] = z[i]!; continue; }
        const xi = x[i]!, yi = y[i]!, zi = z[i]!, ri = rad[i]!;
        let fx = s.forceX[i]!, fy = s.forceY[i]!, fz = s.forceZ[i]!, dens = 0;

        // --- neighbour pass: 3ÃƒÆ’Ã¢â‚¬â€3ÃƒÆ’Ã¢â‚¬â€3 stencil over the z-major hash, torus-wrapped ---
        if (doScan && hash) {
          const nBinsX = hash.nBinsX, nBinsY = hash.nBinsY, nBinsZ = hash.nBinsZ;
          const binStart = hash.binStart, binAgents = hash.binAgents;
          const bx = hashBinOf((xi - hash.originX) / hash.binSizeX, nBinsX, torus);
          const by = hashBinOf((yi - hash.originY) / hash.binSizeY, nBinsY, torus);
          const bz = hashBinOf((zi - hash.originZ) / hash.binSizeZ, nBinsZ, torus);
          for (let ddz = -1; ddz <= 1; ddz++) {
            for (let ddy = -1; ddy <= 1; ddy++) {
              for (let ddx = -1; ddx <= 1; ddx++) {
                let nbx = bx + ddx, nby = by + ddy, nbz = bz + ddz;
                if (torus) { nbx = ((nbx % nBinsX) + nBinsX) % nBinsX; nby = ((nby % nBinsY) + nBinsY) % nBinsY; nbz = ((nbz % nBinsZ) + nBinsZ) % nBinsZ; }
                else { if (nbx < 0 || nbx >= nBinsX || nby < 0 || nby >= nBinsY || nbz < 0 || nbz >= nBinsZ) continue; }
                const b = (nbz * nBinsY + nby) * nBinsX + nbx;
                const end = binStart[b + 1]!;
                for (let p = binStart[b]!; p < end; p++) {
                  const j = binAgents[p]!;
                  if (j === i) continue;
                  let dx = x[j]! - xi, dy = y[j]! - yi, dz = z[j]! - zi;
                  if (torus) {
                    if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W;
                    if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H;
                    if (dz > halfD) dz -= D; else if (dz < -halfD) dz += D;
                  }
                  const d2 = dx * dx + dy * dy + dz * dz;
                  // Charge FIRST — its cutoff is far wider than the soft-sphere's, so
                  // it must be applied before `rmax` rejects the candidate.
                  if (doCharge && d2 !== 0 && d2 <= chargeMaxD2) {
                    const c = chargeK * (1 / (1 + d2) - chargeMinC);
                    fx += c * dx; fy += c * dy; fz += c * dz;
                  }
                  const sij = ri + rad[j]!;
                  const rmax = range * sij;
                  if (d2 === 0 || d2 >= rmax * rmax) continue;
                  dens++;
                  if (doForce) {
                    const d = Math.sqrt(d2);
                    const F = ((d < sij) ? muRep : muAdh) * (d - sij);
                    const k = F / d;
                    fx += k * dx; fy += k * dy; fz += k * dz;
                  }
                }
              }
            }
          }
        } else if (doScan) {
          for (let j = 0; j < hw; j++) {
            if (j === i || !alive[j]) continue;
            let dx = x[j]! - xi, dy = y[j]! - yi, dz = z[j]! - zi;
            if (torus) {
              if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W;
              if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H;
              if (dz > halfD) dz -= D; else if (dz < -halfD) dz += D;
            }
            const d2 = dx * dx + dy * dy + dz * dz;
            if (doCharge && d2 !== 0 && d2 <= chargeMaxD2) {
              const c = chargeK * (1 / (1 + d2) - chargeMinC);
              fx += c * dx; fy += c * dy; fz += c * dz;
            }
            const sij = ri + rad[j]!;
            const rmax = range * sij;
            if (d2 === 0 || d2 >= rmax * rmax) continue;
            dens++;
            if (doForce) {
              const d = Math.sqrt(d2);
              const F = ((d < sij) ? muRep : muAdh) * (d - sij);
              const k = F / d;
              fx += k * dx; fy += k * dy; fz += k * dz;
            }
          }
        }
        if (doScan) s.density[i] = dens;

        // --- C10 / P11a - GLOBAL charge: one Barnes-Hut traversal --------------
        // Walks the node array with SKIP LINKS: a node whose extent is small
        // relative to its distance (`w**2 < theta**2 * l**2`) collapses to ONE
        // centre-of-mass term carrying its whole mass; otherwise we descend
        // (`ni + 1` is its first child) and a LEAF (`next === ni+1`) sums its
        // points exactly. Self lands in a leaf with `d = 0`, whose term is
        // `1 * 0 = 0` - exact, so no self-check is needed. `chargeK` multiplies
        // ONCE at the end (the reference's `applyChargeForces`), which is cheaper
        // AND is the arithmetic the WASM/WGSL ports mirror. Deltas use the SAME
        // minimum-image torus fold as every other engine force.
        if (doChargeTree && chargeTree) {
          const tSX = chargeTree.sortedX, tSY = chargeTree.sortedY, tSZ = chargeTree.sortedZ;
          const nSt = chargeTree.nodeStart, nEn = chargeTree.nodeEnd, nNx = chargeTree.nodeNext;
          const nCx = chargeTree.nodeCx, nCy = chargeTree.nodeCy, nCz = chargeTree.nodeCz, nEx = chargeTree.nodeExt;
          const nodeN = chargeTree.nodeCount;
          let tfx = 0, tfy = 0, tfz = 0;
          for (let ni = 0; ni < nodeN;) {
            let ndx = nCx[ni]! - xi, ndy = nCy[ni]! - yi, ndz = nCz[ni]! - zi;
            if (torus) {
              if (ndx > halfW) ndx -= W; else if (ndx < -halfW) ndx += W;
              if (ndy > halfH) ndy -= H; else if (ndy < -halfH) ndy += H;
              if (ndz > halfD) ndz -= D; else if (ndz < -halfD) ndz += D;
            }
            const l2 = ndx * ndx + ndy * ndy + ndz * ndz;
            const w = nEx[ni]!;
            if (w * w < chargeTheta2 * l2) {
              // The cutoff cull. `chargeMaxD2` is Infinity unless the model set a
              // global cutoff, so the test is always-true and `- mass*minC` is
              // `- 0` = a bit-exact no-op then (see chargeGlobalMaxDistOf).
              if (l2 < chargeMaxD2) {
                const mass = nEn[ni]! - nSt[ni]!;
                const c = mass / (1 + l2) - mass * chargeMinC;
                tfx += c * ndx; tfy += c * ndy; tfz += c * ndz;
              }
              ni = nNx[ni]!;
            } else {
              if (nNx[ni]! === ni + 1 && l2 < chargeMaxD2) {
                const pEnd = nEn[ni]!;
                for (let p = nSt[ni]!; p < pEnd; p++) {
                  let pdx = tSX[p]! - xi, pdy = tSY[p]! - yi, pdz = tSZ[p]! - zi;
                  if (torus) {
                    if (pdx > halfW) pdx -= W; else if (pdx < -halfW) pdx += W;
                    if (pdy > halfH) pdy -= H; else if (pdy < -halfH) pdy += H;
                    if (pdz > halfD) pdz -= D; else if (pdz < -halfD) pdz += D;
                  }
                  // The cull test gets its OWN sum; the coefficient's denominator
                  // stays the VERBATIM `1 + a + b + c` — f64 addition is not
                  // associative and the WASM port mirrors that exact association.
                  if (pdx * pdx + pdy * pdy + pdz * pdz >= chargeMaxD2) continue;
                  const pc = 1 / (1 + pdx * pdx + pdy * pdy + pdz * pdz) - chargeMinC;
                  tfx += pc * pdx; tfy += pc * pdy; tfz += pc * pdz;
                }
              }
              ni++;
            }
          }
          fx += chargeK * tfx; fy += chargeK * tfy; fz += chargeK * tfz;
        }

        // --- bond springs ÃƒÅ½Ã‚Â»(lÃƒÂ¢Ã‹â€ Ã¢â‚¬â„¢L)Ãƒâ€šÃ‚Â·rÃƒÅ’Ã¢â‚¬Å¡ over the 3-vector (dangling-bond epoch ABI) ---
        // Gated on the Bonds=Physics capability: Data bonds are connectivity edges
        // that carry NO force (only Physics bonds are springs).
        const bc = s.bondCount[i]!;
        if (springs && bc > 0) {
          const base = i * maxBonds;
          for (let bk = 0; bk < bc; bk++) {
            const p = s.bondPartner[base + bk]!;
            if (p < 0 || p >= hw || !alive[p]) continue;
            if (s.bondPartnerEpoch[base + bk] !== s.epoch[p]) continue;
            let dx = x[p]! - xi, dy = y[p]! - yi, dz = z[p]! - zi;
            if (torus) {
              if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W;
              if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H;
              if (dz > halfD) dz -= D; else if (dz < -halfD) dz += D;
            }
            const d2b = dx * dx + dy * dy + dz * dz;
            if (d2b === 0) continue;
            const d = Math.sqrt(d2b);
            const F = s.bondStiffness[base + bk]! * (d - s.bondRestLength[base + bk]!);
            const k = F / d;
            fx += k * dx; fy += k * dy; fz += k * dz;
          }
        }

        // Integrate (3-vector); momentum 0 ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ overdamped; optional 3D-speed cap.
        // C9 / STEP 6: Static never reaches here (the whole commit is skipped
        // below); Velocity keeps the graph-set velocity and only advances the
        // position, so `Set Velocity` coasts instead of being wiped by momentum.
        if (doCommit) {
          let vxi = doForces ? momentum * vxArr[i]! + (dt / eta) * fx : vxArr[i]!;
          let vyi = doForces ? momentum * vyArr[i]! + (dt / eta) * fy : vyArr[i]!;
          let vzi = doForces ? momentum * vzArr[i]! + (dt / eta) * fz : vzArr[i]!;
          if (maxSpeed > 0) {
            const sp = Math.sqrt(vxi * vxi + vyi * vyi + vzi * vzi);
            if (sp > maxSpeed) { const sc = maxSpeed / sp; vxi *= sc; vyi *= sc; vzi *= sc; }
          }
          vxArr[i] = vxi; vyArr[i] = vyi; vzArr[i] = vzi;
          let nx = xi + vxi, ny = yi + vyi, nz = zi + vzi;
          if (torus) { nx = ((nx % W) + W) % W; ny = ((ny % H) + H) % H; nz = ((nz % D) + D) % D; }
          else { nx = nx < 0 ? 0 : nx > W ? W : nx; ny = ny < 0 ? 0 : ny > H ? H : ny; nz = nz < 0 ? 0 : nz > D ? D : nz; }
          xN[i] = nx; yN[i] = ny; zN[i] = nz;
        }
        s.age[i] = s.age[i]! + 1;
        // C9 / STEP 4: `growthIter > 0` is EXACTLY the old no-op condition (a zero
        // rate leaves `cur + sign(dd)*0 === cur`), and it is what keeps the ramp
        // from reading a GATED-OFF `targetRadius` (which would be `undefined`).
        if (growthIter > 0) {
          const tr = s.targetRadius[i]!;
          const cur = s.radius[i]!;
          if (tr !== cur) {
            const dd = tr - cur;
            s.radius[i] = Math.abs(dd) <= growthIter ? tr : cur + Math.sign(dd) * growthIter;
          }
        }
      }
    } else {
      const xN = s.xNext, yN = s.yNext;
      const vxArr = s.vx, vyArr = s.vy;
      for (let i = 0; i < hw; i++) {
        if (!alive[i]) { xN[i] = x[i]!; yN[i] = y[i]!; continue; }
        const xi = x[i]!, yi = y[i]!, ri = rad[i]!;
        // Start from the graph-authored force (Apply Force wrote it this step).
        let fx = s.forceX[i]!, fy = s.forceY[i]!, dens = 0;

        // --- neighbour pass: always counts density; applies soft-sphere force only
        // when engineForces (customForcesOnly skips the built-in repulsion) ---
        if (doScan && hash) {
          const nBinsX = hash.nBinsX, nBinsY = hash.nBinsY;
          const binStart = hash.binStart, binAgents = hash.binAgents;
          const bx = hashBinOf((xi - hash.originX) / hash.binSizeX, nBinsX, torus);
          const by = hashBinOf((yi - hash.originY) / hash.binSizeY, nBinsY, torus);
          for (let ddy = -1; ddy <= 1; ddy++) {
            for (let ddx = -1; ddx <= 1; ddx++) {
              let nbx = bx + ddx, nby = by + ddy;
              if (torus) { nbx = ((nbx % nBinsX) + nBinsX) % nBinsX; nby = ((nby % nBinsY) + nBinsY) % nBinsY; }
              else { if (nbx < 0 || nbx >= nBinsX || nby < 0 || nby >= nBinsY) continue; }
              const b = nby * nBinsX + nbx;
              const end = binStart[b + 1]!;
              for (let p = binStart[b]!; p < end; p++) {
                const j = binAgents[p]!;
                if (j === i) continue;
                let dx = x[j]! - xi, dy = y[j]! - yi;
                if (torus) { if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W; if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H; }
                const d2 = dx * dx + dy * dy;
                // Charge FIRST — its cutoff is far wider than the soft-sphere's, so
                // it must be applied before `rmax` rejects the candidate.
                if (doCharge && d2 !== 0 && d2 <= chargeMaxD2) {
                  const c = chargeK * (1 / (1 + d2) - chargeMinC);
                  fx += c * dx; fy += c * dy;
                }
                const sij = ri + rad[j]!;
                const rmax = range * sij;
                if (d2 === 0 || d2 >= rmax * rmax) continue;
                dens++;
                if (doForce) {
                  const d = Math.sqrt(d2);
                  const F = ((d < sij) ? muRep : muAdh) * (d - sij);
                  const k = F / d;
                  fx += k * dx; fy += k * dy;
                }
              }
            }
          }
        } else if (doScan) {
          for (let j = 0; j < hw; j++) {
            if (j === i || !alive[j]) continue;
            let dx = x[j]! - xi, dy = y[j]! - yi;
            if (torus) { if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W; if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H; }
            const d2 = dx * dx + dy * dy;
            if (doCharge && d2 !== 0 && d2 <= chargeMaxD2) {
              const c = chargeK * (1 / (1 + d2) - chargeMinC);
              fx += c * dx; fy += c * dy;
            }
            const sij = ri + rad[j]!;
            const rmax = range * sij;
            if (d2 === 0 || d2 >= rmax * rmax) continue;
            dens++;
            if (doForce) {
              const d = Math.sqrt(d2);
              const F = ((d < sij) ? muRep : muAdh) * (d - sij);
              const k = F / d;
              fx += k * dx; fy += k * dy;
            }
          }
        }
        if (doScan) s.density[i] = dens;

        // --- C10 / P11a - GLOBAL charge: one Barnes-Hut traversal --------------
        // Walks the node array with SKIP LINKS: a node whose extent is small
        // relative to its distance (`w**2 < theta**2 * l**2`) collapses to ONE
        // centre-of-mass term carrying its whole mass; otherwise we descend
        // (`ni + 1` is its first child) and a LEAF (`next === ni+1`) sums its
        // points exactly. Self lands in a leaf with `d = 0`, whose term is
        // `1 * 0 = 0` - exact, so no self-check is needed. `chargeK` multiplies
        // ONCE at the end (the reference's `applyChargeForces`), which is cheaper
        // AND is the arithmetic the WASM/WGSL ports mirror. Deltas use the SAME
        // minimum-image torus fold as every other engine force.
        if (doChargeTree && chargeTree) {
          const tSX = chargeTree.sortedX, tSY = chargeTree.sortedY;
          const nSt = chargeTree.nodeStart, nEn = chargeTree.nodeEnd, nNx = chargeTree.nodeNext;
          const nCx = chargeTree.nodeCx, nCy = chargeTree.nodeCy, nEx = chargeTree.nodeExt;
          const nodeN = chargeTree.nodeCount;
          let tfx = 0, tfy = 0;
          for (let ni = 0; ni < nodeN;) {
            let ndx = nCx[ni]! - xi, ndy = nCy[ni]! - yi;
            if (torus) {
              if (ndx > halfW) ndx -= W; else if (ndx < -halfW) ndx += W;
              if (ndy > halfH) ndy -= H; else if (ndy < -halfH) ndy += H;
            }
            const l2 = ndx * ndx + ndy * ndy;
            const w = nEx[ni]!;
            if (w * w < chargeTheta2 * l2) {
              // The cutoff cull — see the 3D arm. `chargeMaxD2` is Infinity unless
              // the model set a global cutoff, so this is a bit-exact no-op then.
              if (l2 < chargeMaxD2) {
                const mass = nEn[ni]! - nSt[ni]!;
                const c = mass / (1 + l2) - mass * chargeMinC;
                tfx += c * ndx; tfy += c * ndy;
              }
              ni = nNx[ni]!;
            } else {
              if (nNx[ni]! === ni + 1 && l2 < chargeMaxD2) {
                const pEnd = nEn[ni]!;
                for (let p = nSt[ni]!; p < pEnd; p++) {
                  let pdx = tSX[p]! - xi, pdy = tSY[p]! - yi;
                  if (torus) {
                    if (pdx > halfW) pdx -= W; else if (pdx < -halfW) pdx += W;
                    if (pdy > halfH) pdy -= H; else if (pdy < -halfH) pdy += H;
                  }
                  if (pdx * pdx + pdy * pdy >= chargeMaxD2) continue;
                  const pc = 1 / (1 + pdx * pdx + pdy * pdy) - chargeMinC;
                  tfx += pc * pdx; tfy += pc * pdy;
                }
              }
              ni++;
            }
          }
          fx += chargeK * tfx; fy += chargeK * tfy;
        }

        // --- bond springs ÃƒÅ½Ã‚Â»(lÃƒÂ¢Ã‹â€ Ã¢â‚¬â„¢L)Ãƒâ€šÃ‚Â·rÃƒÅ’Ã¢â‚¬Å¡ (no-op until bonds exist). The partnerEpoch
        // check is the dangling-bond ABI ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a recycled slot's stale bond reads
        // epoch-mismatch and is skipped. Gated on the Bonds=Physics capability
        // (Data bonds are force-free edges). ---
        const bc = s.bondCount[i]!;
        if (springs && bc > 0) {
          const base = i * maxBonds;
          for (let bk = 0; bk < bc; bk++) {
            const p = s.bondPartner[base + bk]!;
            if (p < 0 || p >= hw || !alive[p]) continue;
            if (s.bondPartnerEpoch[base + bk] !== s.epoch[p]) continue;
            let dx = x[p]! - xi, dy = y[p]! - yi;
            if (torus) { if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W; if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H; }
            const d2b = dx * dx + dy * dy;
            if (d2b === 0) continue;
            const d = Math.sqrt(d2b);
            const F = s.bondStiffness[base + bk]! * (d - s.bondRestLength[base + bk]!);
            const k = F / d;
            fx += k * dx; fy += k * dy;
          }
        }

        // Integrate: velocity = momentumÃƒâ€šÃ‚Â·velocity + (ÃƒÅ½Ã¢â‚¬Ât/ÃƒÅ½Ã‚Â·)Ãƒâ€šÃ‚Â·force; position += velocity.
        // momentum 0 ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ vx = (ÃƒÅ½Ã¢â‚¬Ât/ÃƒÅ½Ã‚Â·)Ãƒâ€šÃ‚Â·fx, the original overdamped step (byte-identical
        // for tissue); momentum > 0 carries inertia (flocking). Optional speed cap.
        // C9 / STEP 6 -- see the 3D arm: Static skips the commit entirely,
        // Velocity coasts on the graph-set velocity.
        if (doCommit) {
          let vxi = doForces ? momentum * vxArr[i]! + (dt / eta) * fx : vxArr[i]!;
          let vyi = doForces ? momentum * vyArr[i]! + (dt / eta) * fy : vyArr[i]!;
          if (maxSpeed > 0) {
            const sp = Math.sqrt(vxi * vxi + vyi * vyi);
            if (sp > maxSpeed) { const sc = maxSpeed / sp; vxi *= sc; vyi *= sc; }
          }
          vxArr[i] = vxi; vyArr[i] = vyi;
          let nx = xi + vxi;
          let ny = yi + vyi;
          if (torus) { nx = ((nx % W) + W) % W; ny = ((ny % H) + H) % H; }
          else { nx = nx < 0 ? 0 : nx > W ? W : nx; ny = ny < 0 ? 0 : ny > H ? H : ny; }
          xN[i] = nx; yN[i] = ny;
        }
        s.age[i] = s.age[i]! + 1;
        // Growth: ramp radius toward the target set by Set Target Radius. The
        // `growthIter > 0` guard is the old no-op condition made explicit (C9).
        if (growthIter > 0) {
          const tr = s.targetRadius[i]!;
          const cur = s.radius[i]!;
          if (tr !== cur) {
            const dd = tr - cur;
            s.radius[i] = Math.abs(dd) <= growthIter ? tr : cur + Math.sign(dd) * growthIter;
          }
        }
      }
    }
    // Commit positions (synchronous double-buffer swap; S11 helper ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â z swapped in 3D).
    // C9 / STEP 6: under Static the commit is SKIPPED so `x` stays the single
    // live buffer and a `Set Agent Position` write is not reverted by a stale
    // `xNext` (the Ant Necrophoresis hazard).
    if (doCommit) swapPositions(s, is3d);
  }
  // Age advances ONCE per generation, not once per force iteration: every
  // iteration's integrate block did `age += 1`, so undo the extra ones. Exact -
  // ages are integers held in f64, and only ALIVE slots were incremented (the
  // dead-slot branch continues before the increment). Skipped entirely at the
  // default 1 iteration, so the pre-L3 path never touches this.
  if (layoutIters > 1) {
    const extra = layoutIters - 1;
    for (let i = 0; i < hw; i++) if (alive[i]) s.age[i] = s.age[i]! - extra;
  }

  // HARD positional collision (Collision capability = 'positional'): a rigid,
  // no-overlap position-projection constraint on the just-committed positions ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
  // the alternative to the soft-sphere FORCE above (which is off for positional).
  // Runs `positionalIterations` Jacobi sweeps; the structural phase below then
  // sees the settled, non-overlapping positions.
  if (usesPositionalCollision(cfg)) {
    const iters = Math.max(1, Math.floor(cbNum(cfg, 'positionalIterations')));
    // `collisionBinEdge`, NOT the charge-widened `binEdge`: the projection only ever
    // needs to see pairs closer than the contact distance, so a charge-widened edge
    // would make its bins needlessly coarse (same result, more candidates scanned).
    // Of the radii as they are now: the rule, an agent it created or growth may have changed the largest.
    resolvePositionalCollisions(s, iters, agentBinEdges(s).collisionBinEdge, agentHashReserve, W, H, D, is3d, torus);
  }

  // Post-step structural phase: bond form/break (Phase B), division + growth +
  // death (Phase C). Mutates the bond/agent topology on the SETTLED state.
  runAgentStructuralPhase();

  // Sprite playback: advance each agent's sprite frame by its per-agent speed
  // (logic-driven animation ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Set Agent Sprite set the speed; the render floors +
  // wraps the frame). Per simulation step, so the animation only progresses while
  // the sim runs. Gated on the model having sprites.
  if (hasAgentSprites) advanceAgentSprites(s);
}

/** PR7 G3-runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â one agent generation on the WebGPU agent target. The GPU
 *  sibling of `runAgentStep`'s WASM dispatch: the CPU does the prep (reset forces,
 *  build the spatial hash, prime the sync attr buffer), uploads the SoA + hash,
 *  dispatches the behaviour then the force shader, and reads `x/y/vx/vy/radius/
 *  density/age` back into the CPU store ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â then the structural phase runs CPU-side
 *  on the settled state (a no-op for the Boids headline: no bonds / division).
 *  ASYNC (the readback awaits a `mapAsync`); the caller awaits it inside the step
 *  batch loop. Returns whether the GPU path actually ran (false ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the caller runs
 *  the JS `runAgentStep()` for this step). The force pass + bond springs + the
 *  hash BUILD stay CPU-mirror with the JS path; the gate keeps bonds/division out
 *  of WebGPU-target graphs so the GPU force pass is exact for those models. */
/** L1 — the charge fields of the WebGPU `ForceControl` uniform, in the shape both
 *  GPU dispatch sites (the per-gen path and the resident batch) spread into their
 *  `uploadAgentForceControl` call. One helper so the two can never disagree about
 *  whether charge is on or what its constants are. */
function chargeDispatchFields(cfg: CenterBasedConfig | null): { doCharge: number; chargeK: number; chargeMaxD2: number; chargeMinC: number; chargeGlobal: number; chargeTheta2: number } {
  const c = chargeParamsOf(cfg);
  // C10 - `chargeGlobal` selects the LAW; `treeNodeCount` is supplied per dispatch
  // by the caller (it depends on the tree actually built + uploaded this step, so
  // a failed/oversized upload leaves it 0 and the traversal is simply not taken).
  return {
    doCharge: c.doCharge ? 1 : 0, chargeK: c.chargeK, chargeMaxD2: c.chargeMaxD2, chargeMinC: c.chargeMinC,
    chargeGlobal: c.doChargeTree ? 1 : 0, chargeTheta2: c.chargeTheta2,
  };
}

/** Per-indicator-slot int/tag flag (the same order the compiler resolved
 *  `_indicatorIdx` = the index into `indicatorsList`). int/tag standalone
 *  indicators are bitcast<i32>; everything else bitcast<f32>. */
function agentWebgpuIndicatorIsInt(): boolean[] {
  return indicatorsList.map(ind => ind.kind === 'category' || (ind.kind === 'standalone' && (ind.dataType === 'integer' || ind.dataType === 'tag')));
}

/** Mutation messages that must NOT run while a GPU agent step's readback is in
 *  flight: the async awaits yield to onmessage, so a move/seed/paint applied
 *  mid-step would be clobbered when `readbackAgentStep` (agents) or
 *  `readbackAgentField` (cell fields) overwrites the CPU arrays with
 *  pre-mutation GPU values. Deferred + replayed right after the step settles. */
const AGENT_GPU_DEFER_TYPES = new Set<string>([
  'seedAgents', 'createAgent', 'killAgents', 'paintAgents', 'paintAgentsColor', 'spawnAgentsBrush', 'moveAgents', 'nudgeAgents', 'pasteAgents',
  'formBond', 'breakBond', 'setBondState', 'clearAgents',
  'paint', 'paintManual', 'writeRegion', 'clearRegion', 'importGridValues',
]);
let agentGpuStepInFlight = false;
// NB (audit N4): this deferral and `asyncStepBatchInFlight` below are NOT peers.
// The async-batch guard runs FIRST in the dispatcher and defers EVERY message
// type, so while a step batch is running nothing reaches this one — it only
// covers a GPU agent step started OUTSIDE a batch (a mutation-driven present /
// colour pass). Keep both: they have different scopes, and the async-batch guard
// is the P0 corruption fix, not a superset by design.
let deferredDuringAgentGpuStep: WorkerMsg[] = [];

/** P0 (the "GPU dynamics" bug): the ASYNC step-batch branches (WebGPU grid /
 *  WebGPU agents) yield to onmessage at every await — so a second `step` (or any
 *  state-touching message) arriving MID-BATCH interleaved a CONCURRENT batch
 *  with the running one: uploads of stale CPU state raced fresh GPU results and
 *  the dynamics froze/corrupted with ZERO errors (single steps + strictly
 *  sequential batches were bit-correct; only overlapped batches broke). The
 *  synchronous JS/WASM batch loop can't be interleaved AT ALL — so the async
 *  branches must reproduce exactly that: while a batch is in flight, EVERY
 *  incoming message is deferred and replayed IN ORDER after the batch settles.
 *  A replayed `step` that starts a new async batch re-arms the guard; the rest
 *  of the replay queue then re-defers into the fresh queue (order preserved). */
let asyncStepBatchInFlight = false;
let deferredDuringAsyncBatch: WorkerMsg[] = [];

function endAsyncStepBatch(): void {
  asyncStepBatchInFlight = false;
  if (stateCountsWaiting) { stateCountsWaiting = false; void postStateCounts(); }
  if (deferredDuringAsyncBatch.length === 0) return;
  const q = deferredDuringAsyncBatch;
  deferredDuringAsyncBatch = [];
  for (const m of q) self.onmessage!.call(self as never, { data: m } as MessageEvent<WorkerMsg>);
}

// ── Interruptible step batches (the high-G/F responsiveness fix) ────────────
/** A step batch runs `count` generations back to back. At a high gens/frame that
 *  is SECONDS of uninterrupted work, and the measurements that motivated this
 *  showed it costs the user two different things:
 *    1. CONTROL LATENCY. Pause / a lower G/F / any mutation can only land after
 *       the whole batch (they are main-thread state or deferred messages), so
 *       the user clicks Pause and waits — measured 1.6 s on a 700² WebGPU model
 *       and >14 s on a 600² async CPU model, both at G/F 200.
 *    2. FRAME STARVATION on the WebGPU grid. With no stop events the batch never
 *       awaits, so ~200 compute dispatches are encoded as fast as JS can submit
 *       them; the GPU queue saturates and the browser cannot COMPOSITE —
 *       measured rAF gaps of 2589 ms with the main thread only 4 % busy. Nothing
 *       repaints, so the whole page (nav/transport bar included) reads as frozen.
 *       A CPU-target batch of the same length showed 64 fps / 93 ms worst gap,
 *       which is what identifies this half as GPU-specific.
 *  So every batch loop now runs in TIME-BUDGETED CHUNKS: it yields to the event
 *  loop (and, on the GPU, waits for submitted work to drain) roughly every
 *  STEP_CHUNK_BUDGET_MS. That gives the compositor a slot, lets queued messages
 *  land, and bounds cancel latency — without changing what a batch computes. */
const STEP_CHUNK_BUDGET_MS = 32;

/** Set by `cancelStep`, cleared at the top of every batch. */
let stepCancelRequested = false;

/** A MessageChannel round-trip is a macrotask with no timer clamping (~0.05 ms
 *  vs setTimeout's 1–4 ms), so yielding ~30×/s costs well under 1 % of a long
 *  batch while still draining the task queue. */
const stepYieldChannel = new MessageChannel();
let stepYieldResolve: (() => void) | null = null;
stepYieldChannel.port1.onmessage = () => { const r = stepYieldResolve; stepYieldResolve = null; r?.(); };
function yieldToEventLoop(): Promise<void> {
  return new Promise<void>(resolve => { stepYieldResolve = resolve; stepYieldChannel.port2.postMessage(0); });
}

/** Per-batch chunk pacer. `due()` is a pure time check so the hot loop pays one
 *  performance.now() per generation and nothing else. */
function makeChunkPacer() {
  let mark = performance.now();
  return {
    due(): boolean { return performance.now() - mark >= STEP_CHUNK_BUDGET_MS; },
    reset(): void { mark = performance.now(); },
  };
}

function flushDeferredAgentGpuMsgs(): void {
  if (deferredDuringAgentGpuStep.length === 0) return;
  const q = deferredDuringAgentGpuStep;
  deferredDuringAgentGpuStep = [];
  for (const m of q) self.onmessage!.call(self as never, { data: m } as MessageEvent<WorkerMsg>);
}

/** E1b — the per-gen GPU field bridge context: the LIVE grid `attrsRead` buffer
 *  (it ping-pongs per step — re-resolve EVERY gen) + the grid attr byte offsets.
 *  Passed only for a float-field WebGPU-grid + WebGPU-agent model on the shared
 *  device; absent ⇒ runAgentStepWebGPUInner uses the CPU field bridge. */
interface GpuFieldBridge {
  gridAttrsReadBuf: GPUBuffer;
  gridByteOffset: Record<string, number>;
}

// E1b DEV probe (verification only, mirrors E1's sharedGpuAdapterRequestCount) —
// how many generations ran the GPU field bridge vs fell back to the CPU bridge.
// The app never reads these; a test harness requests them via '__e1bCounters'.
let e1bGpuBridgeGenCount = 0;
let e1bCpuBridgeFallbackCount = 0;

async function runAgentStepWebGPU(gpuFieldBridge?: GpuFieldBridge | null): Promise<boolean> {
  agentGpuStepInFlight = true;
  try {
    return await runAgentStepWebGPUInner(gpuFieldBridge);
  } finally {
    agentGpuStepInFlight = false;
    flushDeferredAgentGpuMsgs();
  }
}

/** E1b gate — a field-coupled agent model on a WebGPU grid + WebGPU agents,
 *  sharing the E1 device, whose agent-accessible cell attrs are ALL `float`, runs
 *  the per-gen field round-trip via GPU copyBufferToBuffer instead of the CPU
 *  upload/readback. General properties only: WebGPU grid + WebGPU agent target +
 *  live runtimes + the same GPUDevice + a field bridge present + every fieldSpec
 *  float. Any int/bool/tag field, a non-shared device, or a missing runtime →
 *  false → the CPU bridge (unchanged). */
function agentFieldBridgeGpuEligible(): boolean {
  const rt = agentWebgpuRuntime, grid = webgpuRuntime;
  if (!rt || !rt.ready || agentTarget !== 'webgpu') return false;
  if (!useWebGPU || !grid?.stepReady || !grid.attrsReadBuf) return false;
  if (rt.device !== grid.device) return false;                         // E1 shared device required
  if (rt.layout.fieldReadLen === 0 && rt.layout.fieldWriteLen === 0) return false;  // not a field model
  for (const s of fieldSpecs) { if (s.type !== 'float') return false; }             // float byte-pattern copy only
  return true;
}

/** M4 gate - a field-DECOUPLED agent model whose resolved agent target is WebGPU.
 *  Decoupled = the agent layer and the cell grid share NO state: no field node is
 *  reachable in the agent graph (agentUsesField), no cell attribute grants agent
 *  access (fieldSpecs), and the compiled GPU agent layout therefore reserved no
 *  field regions. Such a generation is an ordinary per-gen GPU agent step with NO
 *  bridge - the same dispatch the JS/WASM-grid branch already uses. Used ONLY by
 *  the WebGPU-grid step branch, which used to run these agents on the CPU
 *  regardless of the user's agent-target choice (E1b's routing covered the
 *  field-COUPLED case only). General properties only; mirrors the decoupling term
 *  in agentResidentEligible + the main thread's render gate. */
function agentDecoupledGpuAgents(): boolean {
  const rt = agentWebgpuRuntime;
  if (!rt || !rt.ready || agentTarget !== 'webgpu') return false;
  if (agentUsesField || fieldSpecs.length > 0) return false;
  return rt.layout.fieldReadLen === 0 && rt.layout.fieldWriteLen === 0;
}

// M4 DEV probe (verification only, mirrors the E1b counters) - how many
// generations of the WebGPU-GRID branch dispatched their agents on the GPU
// decoupled path vs fell back to the CPU agent step. Reported via '__e1bCounters'.
let m4DecoupledGpuGenCount = 0;
let m4DecoupledCpuFallbackCount = 0;

/** Build the per-gen GPU field bridge context. The grid `attrsReadBuf` ping-pongs
 *  per step, so this MUST be rebuilt EVERY gen (never cache it across steps). */
function buildGpuFieldBridge(): GpuFieldBridge | null {
  const grid = webgpuRuntime;
  if (!grid || !grid.attrsReadBuf) return null;
  const gridByteOffset: Record<string, number> = {};
  for (const a of grid.layout.attrs) gridByteOffset[a.id] = a.byteOffset;
  return { gridAttrsReadBuf: grid.attrsReadBuf, gridByteOffset };
}

// ---------------------------------------------------------------------------
// PR7c — GPU residency. When the model qualifies, a WHOLE gens/frame batch runs
// on the GPU in ONE queue submit (per-gen GPU hash build + behaviour + force +
// position commit) with a SINGLE per-frame readback — eliminating the measured
// maxAgents-proportional per-generation upload/readback/pack overhead (~60% of
// the GPU step time at 50k agents). The CPU store is refreshed once per frame
// (readbackAgentFrame), so paint/inspect/save see ≤1-frame-fresh state; any
// mutation sets agentGpuUploadPending and the next batch re-uploads.
// ---------------------------------------------------------------------------

/** Residency eligibility — every condition here exists because the excluded
 *  feature needs per-generation CPU work (structural phase, field bridge, sync
 *  attr swap, positional projection, stop drain, indicator sync) or CPU-visible
 *  per-gen state (spawn reconcile). Anything ineligible falls back to the
 *  per-generation GPU path — never silently wrong.
 *
 *  WHY A BONDED MODEL CAN NEVER BE RESIDENT (asked often enough to write down):
 *  residency's whole value is that N generations are encoded into ONE queue
 *  submit with NO CPU touch point between them — so anything needing the CPU
 *  BETWEEN generations disqualifies it, by construction.
 *
 *  The STRUCTURAL PHASE (bond form/break/rewire, division, death, auto-bond, the
 *  stale-bond sweep) is CPU/JS on EVERY target by design. A shader can only
 *  REQUEST those ops (it writes flags into the request queue); applying them is
 *  serial data-structure surgery, not per-agent parallel math:
 *    - the bond store is RAGGED, with per-agent capacity, a free list and
 *      epoch-stamped slot recycling. Removing a bond compacts by swapping with
 *      the last slot (`moveBondSlot`), which moves BOTH endpoints' rows.
 *    - division partitions a mother's bonds between two daughters via a
 *      closed-form eigensolve, then rewires every partner.
 *    - `partner` / `restLength` are CPU-OWNED — the shader never writes them, so
 *      they would need uploading + reading back each generation regardless.
 *  Hence the two independent terms below: `s.maxBonds === 0` (no bond store to
 *  sync) and `agentGraphResidencyClean` (= !usesStructural && !usesRadiusWrite —
 *  no Divide/Form/Break/Rewire/Kill reachable from the behaviour root).
 *
 *  For a GRA rule this is not incidental — THE REWIRING IS THE MODEL — so it can
 *  never satisfy either term. Lifting it means porting the structural phase
 *  itself: a parallel bond-store allocator/compactor, a GPU division partition,
 *  and conflict resolution for concurrent rewires of a shared edge — plus its own
 *  answer for invariant I5 (a rejected op leaves the graph EXACTLY as before),
 *  which today is trivially satisfied because the CPU applies ops one at a time.
 *  Until then a bonded model gets the per-generation GPU path (behaviour + force
 *  still dispatch on the GPU), whose cost the ACTIVE WINDOW made track the live
 *  population instead of the maxAgents ceiling. */
/** A rule of the cells may read a measure of the bond graph, so it must see the agents of
 *  every generation. */
function cellRulesMayReadGraph(): boolean {
  return gridCellsEnabled && ruleMeasures.some(m => m.metric);
}

function agentResidentEligible(): boolean {
  const s = agentStore, rt = agentWebgpuRuntime, cfg = centerBasedConfig;
  if (!s || !rt || !rt.ready || agentTarget !== 'webgpu' || !cfg || agentListFull) return false;
  // RUNTIME-only term (the Simulate-agents layer toggle): nothing outside the
  // worker can know it, so it stays here.
  if (!simulateAgents) return false;
  // RULE TRACE (S10) — a BREAKPOINT session needs a per-generation hook, and the
  // resident batch structurally cannot host one: it is ONE submit covering many
  // generations, with a single readback per frame. For an AGENT target that also
  // means the CPU store is stale for all but the last generation of a slice; for
  // a CELL target the resident branch runs the grid's generations in a block
  // AFTER the agent batch, so breaking between them would leave the two layers
  // at different generations. So an every-gen session runs the per-generation
  // path (slower, correct) for EITHER target kind. Sampled tracing — the default
  // — keeps residency and reads the store at the frame boundary through
  // `ensureAgentStoreFresh()`.
  if (traceEveryGen && (traceCellTarget !== null || traceAgentTarget !== null)) return false;
  // Every MODEL-derivable term lives in `residencyModelBlockers`
  // (model/agentResidency.ts), which the Properties compatibility readout calls
  // with the same facts — so the engine's decision and the explanation the user
  // reads are ONE predicate (the resolveMaxBonds single-source discipline).
  // D: field-DECOUPLED, not agents-only. The agent layer never touches a cell
  // field, so a grid+agents model is two INDEPENDENT sims sharing a viewport —
  // the agents run resident (one submit) while the grid steps by its own JS/WASM
  // per-gen path (the resident branch interleaves them; see the `step` handler).
  return residencyModelBlockers(cfg, {
    residencyClean: agentGraphResidencyClean,
    usesField: agentUsesField,
    hasAgentAccessibleField: fieldSpecs.length > 0,
    usesSpawn: !!rt.usesSpawn,
    usesStop: !!rt.usesStop,
    usesIndicators: !!rt.indicatorsBuf,   // indicator accumulation needs per-gen sync
    cellsReadGraph: cellRulesMayReadGraph(),
    agentsCounted: agentsCountedEachGeneration(),
    usesSpriteWrite: !!rt.usesSpriteWrite, // the CPU ticks sprite frames per generation
    // GLOBAL periodic events are per-generation CPU functions on BOTH layers —
    // derived from what the worker actually COMPILED, not re-scanned.
    usesPeriodicEvents: gridPeriodicFns.length > 0 || agentPeriodicFns.length > 0,
    hasStopMessages: stopMessages.length > 0,
    bondSlots: s.maxBonds,                // the ACTUAL allocation, not a re-derivation
  }).length === 0;
}

/** Run `count` generations fully GPU-resident (one submit) + one frame readback.
 *  Returns false on any failure (pipelines unavailable / device error) — the
 *  caller falls back to the per-generation path for this batch. */
async function runAgentBatchResident(count: number, bumpGeneration: boolean = true): Promise<boolean> {
  const s = agentStore, rt = agentWebgpuRuntime, cfg = centerBasedConfig;
  if (!s || !rt || !cfg) return false;
  agentGpuStepInFlight = true;
  // A model that could fill a list was read back after its last batch: the CPU store has all but the colors.
  // So should this batch not count, the agents go on from there, and their picture is made from it.
  if (rt.listsCanFill) agentStoreStale = agentBatchPresented = false;
  try {
    // B1: the ENGINE force pass runs its neighbour scan (bonding || collision ||
    // a density consumer). Only then does the resident hash build scatter the
    // bin-sorted mirror + the resident force pass read neighbours from it. A
    // pure-custom-force model (Boids/PL) skips the scan ⇒ no mirror cost. STATIC
    // per model under residency eligibility (radius/config don't drift mid-batch).
    // Charge joins it: a charged model runs the neighbour scan (over a WIDER stencil
    // than anything else), so it is exactly the case the coalesced mirror helps most.
    const needScan = usesBondingPhysics(cfg) || usesSoftCollision(cfg) || agentUsesDensity || chargeBinEdgeOf(cfg) > 0;
    // C9 / STEP 6 - the resident posCommit is compiled for the motion mode too
    // (Static refreshes the BACK buffer instead of committing a stale xNext).
    if (!(await ensureAgentResident(rt, needScan, motionModeCode(cfg)))) return false;
    const hw = s.highWater;
    // Per-batch hash geometry — CPU-computed once (radius is static under the
    // eligibility gate, so maxR can't drift mid-batch).
    let maxR = cbNum(cfg, 'defaultRadius');
    for (let i = 0; i < hw; i++) if (s.alive[i] && s.radius[i]! > maxR) maxR = s.radius[i]!;
    const hp = computeResidentHashParams(
      width, height, depth,
      cbNum(cfg, 'interactionRange'), maxR, agentSearchEdge,
      rt.layout.maxHashBins,
      // THE TRAP, resident path: the charge cutoff must widen the bin edge or the
      // 3×3(×3) stencil silently truncates the force. 0 when charge is off.
      chargeBinEdgeOf(cfg),
    );
    // C11 — the resident batch builds its hash GPU-side, so it never reaches
    // `noteAgentHash`; record its verdict here or a resident model would report a
    // stale (or absent) index. `computeResidentHashParams` applies the SAME
    // 3-bins-per-axis rule, so an all-pairs resident batch is reported as one.
    agentHashStatus = hp.hashValid
      ? { built: true, binEdge: hp.binSizeX, bins: hp.nBinsX * hp.nBinsY * hp.nBinsZ }
      : {
          built: false, binEdge: hp.binSizeX, bins: 0,
          reason: `the world (${width}x${height}${depth > 1 ? 'x' + depth : ''}) is under 3 bins wide on some axis at the resolved bin edge (bins ${hp.nBinsX}x${hp.nBinsY}${depth > 1 ? 'x' + hp.nBinsZ : ''})`,
        };
    const torus = boundaryTreatment === 'torus';
    // Upload the CPU store ONLY when something mutated it since the last batch.
    // The force accumulators are zeroed first (a JS fallback step may have left
    // them nonzero) — the per-gen zeroing lives in the GPU posCommit pass.
    if (agentGpuUploadPending) {
      s.forceX.fill(0, 0, hw); s.forceY.fill(0, 0, hw); s.forceZ.fill(0, 0, hw);
      uploadAgentSoA(rt, s);
      agentGpuUploadPending = false;
    }
    // Uniforms once per batch (highWater is static — no spawn under eligibility).
    uploadAgentControl(rt, {
      highWater: hw, hashValid: hp.hashValid, nBinsX: hp.nBinsX, nBinsY: hp.nBinsY,
      fieldTorus: torus ? 1 : 0,
      binSizeX: hp.binSizeX, binSizeY: hp.binSizeY,
      fieldW: width, fieldH: height,
      nBinsZ: hp.nBinsZ, binSizeZ: hp.binSizeZ, fieldD: s.worldDepth,
      originX: 0, originY: 0, originZ: 0,
    });
    const eta = Math.max(1e-6, cbNum(cfg, 'drag'));
    uploadAgentForceControl(rt, hw, {
      hashValid: hp.hashValid, nBinsX: hp.nBinsX, nBinsY: hp.nBinsY,
      binSizeX: hp.binSizeX, binSizeY: hp.binSizeY,
      dtOverEta: s.dt / eta,
      muR: cbNum(cfg, 'repulsionStiffness'), muA: cbNum(cfg, 'adhesionStiffness'),
      range: cbNum(cfg, 'interactionRange'),
      momentum: Math.max(0, Math.min(0.999, cbNum(cfg, 'momentum'))),
      maxSpeed: Math.max(0, cbNum(cfg, 'maxSpeed')),
      growthRate: 0,                          // eligibility: growth off
      fieldW: width, fieldH: height,
      bonding: usesBondingPhysics(cfg) ? 1 : 0,
      doCollision: usesSoftCollision(cfg) ? 1 : 0,
      doDensity: agentUsesDensity ? 1 : 0,
      torus: torus ? 1 : 0,
      motionMode: motionModeCode(cfg),   // C9 / STEP 6
      ...chargeDispatchFields(cfg),
      // C10 - GLOBAL charge is a residency BLOCKER (the tree is CPU-built per
      // generation), so this path is unreachable for such a model. Pin both to 0
      // so the spread can never claim a traversal the batch has no tree for.
      chargeGlobal: 0, treeNodeCount: 0,
      nBinsZ: hp.nBinsZ, binSizeZ: hp.binSizeZ, fieldD: s.worldDepth,
      originX: 0, originY: 0, originZ: 0,
    });
    if (rt.layout.auxF32Len > 0 && rt.auxF32Buf) {
      const tables: Record<string, ArrayLike<number>> = {};
      for (const id of rt.layout.lookupTableIds) { const t = cachedInteractionTables[id]; if (t) tables[id] = t; }
      uploadAgentAux(rt, cachedModelAttrs as Record<string, number>, tables);
    }
    uploadAgentHashParams(rt, hw, hp, torus);
    // A1.5 — the OM colour pass appended inside dispatchResidentBatch selects this
    // mapping (the active agent viewer; may have switched since the last batch).
    rt.activeOmMappingId = agentColorViewer;
    // L2 — THE residency point. Seed the GPU counter ONCE for the whole batch; the
    // per-generation posCommit pass advances it inside the single submit, so a rule
    // reading Get Generation observes `generation … generation+count-1` rather than
    // one frozen value. Unconditional (4 bytes) so the counter is correct even if a
    // later recompile starts reading it.
    uploadAgentGeneration(rt, generation);
    resetAgentStopFlag(rt);
    rt.device.pushErrorScope('validation');
    dispatchResidentBatch(rt, count, hw, hp, layoutIterationsOf(cfg), needScan && agentRuleReshapes);
    const dispatchErr = await rt.device.popErrorScope();
    if (dispatchErr) {
      self.postMessage({ type: 'error', message: '[agents][gpu] resident batch validation error: ' + dispatchErr.message });
      agentGpuUploadPending = true;   // GPU state unknown — re-upload next time
      return false;
    }
    // A1 readback policy: when the frame is rendered GPU-side AND no feature
    // needs live CPU state, SKIP the per-frame readback — the render already
    // presented inside dispatchResidentBatch's submit (GPU-authoritative). The
    // one-shot rule in the message dispatcher pulls state down for any consumer.
    // A model that could fill a list is always read back, and shown only then: nothing of a batch
    // with a full list may be seen, and to repeat it the store of before the batch is needed.
    // If the card then colors and draws, the CPU store lacks the new colors, so it counts as stale.
    if (agentRenderActive && !agentUiSync && !rt.listsCanFill) {
      agentStoreStale = true;
      agentBatchPresented = true;   // the batch's submit included the present
    } else {
      if (!await readbackAgentFrame(rt, s)) { goOnWithoutCard(); return false; }
      const shown = rt.listsCanFill && agentRenderActive && !agentUiSync && showResidentBatch(rt, hw, hp);
      agentStoreStale = shown;
      // The batch still presented internally (render active) — flag it so
      // sendColors doesn't re-present from the (now-fresh) store redundantly.
      agentBatchPresented = shown || (agentRenderActive && !rt.listsCanFill);
    }
    // Sprite frames advance CPU-side (independent of the GPU SoA) — one tick/gen.
    if (hasAgentSprites) {
      for (let k = 0; k < count; k++) advanceAgentSprites(s);
      // The GPU's copy of the sprite runs is now stale by `count` frames. A resident
      // batch presents from GPU state inside its own submit, so without this the
      // billboards would freeze on whatever frame the last upload carried. Flagging
      // the re-upload makes the NEXT batch seed the ticked values before it presents:
      // the animation runs at exactly the right RATE, offset by one batch. (A model
      // whose behaviour WRITES sprites blocks residency outright, so this only bites
      // the OM-driven case.)
      if (spriteRenderActive(rt)) agentGpuUploadPending = true;
    }
    // D: a decoupled grid+agents batch counts the generation via the grid's cell
    // steps (bumpGeneration=false); an agents-only batch owns the count here.
    if (bumpGeneration) advanceGeneration(count);
    residentBatchCount++;   // C3: "engaged" = a batch really took this path
    return true;
  } catch (e) {
    postFallback('[agents] resident batch failed, falling back: ' + ((e as Error)?.message || e));
    agentGpuUploadPending = true;
    return false;
  } finally {
    agentGpuStepInFlight = false;
    flushDeferredAgentGpuMsgs();
  }
}

async function runAgentStepWebGPUInner(gpuFieldBridge?: GpuFieldBridge | null): Promise<boolean> {
  const s = agentStore;
  const rt = agentWebgpuRuntime;
  if (!s || !rt || !rt.ready || agentListFull) return false;
  const cfg = centerBasedConfig;
  const gpuMotionMode = motionModeCode(cfg);
  const bonding = usesBondingPhysics(cfg) && gpuMotionMode === 2;
  const muR = cbNum(cfg, 'repulsionStiffness');
  const muA = cbNum(cfg, 'adhesionStiffness');
  const doCollision = usesSoftCollision(cfg) && gpuMotionMode === 2;   // SOFT-sphere repulsion (C9: no engine force under velocity/static)
  const range = cbNum(cfg, 'interactionRange');
  const eta = Math.max(1e-6, cbNum(cfg, 'drag'));
  const torus = boundaryTreatment === 'torus';
  const W = s.worldWidth, H = s.worldHeight;
  const growthRate = usesEngineGrowth(cfg) ? Math.max(0, cbNum(cfg, 'growthRate')) : 0;
  const hw = s.highWater;
  // C10 / P11a - GLOBAL charge on the GPU: build the octree on the CPU (the ONE
  // build, shared with JS/WASM) and upload it, exactly as the spatial hash is
  // built on the CPU and uploaded. `uploadAgentChargeTree` returns false when the
  // runtime has no tree buffers or the tree overflows the reserve, and then the
  // count stays 0 so the shader takes NO traversal rather than walking a truncated
  // tree (never silently wrong).
  const doChargeTree = usesGlobalCharge(cfg) && gpuMotionMode === 2;
  const doScan = bonding || doCollision || agentUsesDensity || (chargeParamsOf(cfg).doCharge && gpuMotionMode === 2);
  // A rule that moves agents, or changes their radius: the forces get a new hash and octree after it.
  const indexAgain = agentRuleReshapes && (doScan || doChargeTree);
  const momentum = Math.max(0, Math.min(0.999, cbNum(cfg, 'momentum')));
  const maxSpeed = Math.max(0, cbNum(cfg, 'maxSpeed'));
  const dt = s.dt;

  // Reset the per-step force accumulator (Apply Force adds into it on the GPU).
  // forceZ too: a JS fallback step (startup while the runtime builds, hash
  // overflow) leaves the last JS behaviour's z-force in the CPU store, and
  // uploadAgentSoA re-uploads it as the accumulator seed every GPU step ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a
  // permanent phantom z-force in 3D without this reset.
  s.forceX.fill(0, 0, hw); s.forceY.fill(0, 0, hw); s.forceZ.fill(0, 0, hw);

  // Build the uniform spatial hash CPU-side (same as the JS path) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the GPU
  // behaviour + force passes query it (2D and 3D; the shaders carry the Z dims).
  const { binEdge } = agentBinEdges(s);
  const hash = buildSpatialHash(s, Math.max(1e-3, binEdge), W, H, s.worldDepth, boundaryTreatment === 'torus', agentHashReserve);
  currentAgentHash = hash;
  noteAgentHash(hash, Math.max(1e-3, binEdge), W, H, s.worldDepth, s.liveCount);

  // Prime the sync attr write buffer (no-op in async agent mode). Keeps the CPU
  // attr-buffer invariant the structural phase / snapshot read.
  primeAgentAttrWrite(s);

  // Upload the hash + the SoA; bail (ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ JS) if the hash overflows the GPU reserve.
  const hashFits = uploadAgentHash(rt, hash);
  const hashValid = hashFits && hash ? 1 : 0;
  if (hash && !hashFits) {
    if (!agentWebgpuHashOverflowWarned) {
      agentWebgpuHashOverflowWarned = true;
      postFallback(`[agents] spatial hash (${hash.nBinsX * hash.nBinsY * hash.nBinsZ} bins) exceeds the WebGPU reserve (${rt.layout.maxHashBins}); this step runs on JS.`);
    }
    return false;
  }
  uploadAgentSoA(rt, s);
  // Universal-node uploads (Generic Agent Platform) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â present only when the layout
  // reserved their region (a no-extra Boids model uploads none).
  if (rt.layout.auxF32Len > 0) {
    const tables: Record<string, ArrayLike<number>> = {};
    for (const id of rt.layout.lookupTableIds) {
      const t = cachedInteractionTables[id];
      if (t) tables[id] = t;
    }
    uploadAgentAux(rt, cachedModelAttrs as Record<string, number>, tables);
  }
  if (rt.layout.indicatorCount > 0) {
    uploadAgentIndicators(rt, cachedIndicators, agentWebgpuIndicatorIsInt());
  }
  if (rt.layout.bondStoreLen > 0) uploadAgentBondStore(rt, s);
  uploadAgentSprings(rt, s);
  // The agent world IS the grid coordinate frame 1:1, so fieldW/fieldH double as
  // BOTH the world bounds (getNearbyAgents / getAgentOffset torus wrap) AND the
  // field grid dims (the field index = rowÃƒâ€šÃ‚Â·fieldW + col). W===width, H===height.
  uploadAgentControl(rt, {
    highWater: hw, hashValid, nBinsX: hash ? hash.nBinsX : 0, nBinsY: hash ? hash.nBinsY : 0,
    fieldTorus: torus ? 1 : 0,
    binSizeX: hash ? hash.binSizeX : 1, binSizeY: hash ? hash.binSizeY : 1,
    fieldW: W, fieldH: H,
    nBinsZ: hash ? hash.nBinsZ : 1, binSizeZ: hash ? hash.binSizeZ : 1, fieldD: s.worldDepth,
    originX: hash ? hash.originX : 0, originY: hash ? hash.originY : 0, originZ: hash ? hash.originZ : 0,
  });
  const uploadForForces = (hash: SpatialHash | null, valid: number, tree: AgentOctree | null): void => {
    let treeNodes = 0;
    if (tree && uploadAgentChargeTree(rt, tree)) treeNodes = tree.nodeCount;
    else if (tree && !agentGpuChargeTreeWarned) {
      agentGpuChargeTreeWarned = true;
      postFallback(`[agents] the Barnes-Hut tree (${tree.nodeCount} nodes) exceeds the GPU reserve (${rt.layout.chargeTreeNodes}); global charge is skipped on the GPU this step.`);
    }
    uploadAgentForceControl(rt, hw, {
      hashValid: valid, nBinsX: hash ? hash.nBinsX : 0, nBinsY: hash ? hash.nBinsY : 0,
      binSizeX: hash ? hash.binSizeX : 1, binSizeY: hash ? hash.binSizeY : 1,
      dtOverEta: dt / eta, muR, muA, range, momentum, maxSpeed,
      // L3 — the ramp rate is divided by the iteration count so the growth reached
      // per GENERATION is unchanged however many force passes run (the same rule the
      // CPU loop uses; `/ 1` is exact, so the default path is untouched).
      growthRate: growthRate / layoutIterationsOf(cfg),
      fieldW: W, fieldH: H, bonding: bonding ? 1 : 0, doCollision: doCollision ? 1 : 0, doDensity: agentUsesDensity ? 1 : 0, torus: torus ? 1 : 0,
      motionMode: gpuMotionMode,   // C9 / STEP 6
      ...chargeDispatchFields(cfg),
      // C10 - the CPU-built octree, uploaded for THIS generation. A missing/oversized
      // tree leaves BOTH the count and the flag at 0, so the shader takes no
      // traversal rather than walking a truncated one, and no probe can read
      // "global charge on" while there is no tree to walk (the fits-check
      // discipline the hash upload already uses; the overflow is warned once).
      chargeGlobal: treeNodes > 0 ? 1 : 0,
      treeNodeCount: treeNodes,
      nBinsZ: hash ? hash.nBinsZ : 1, binSizeZ: hash ? hash.binSizeZ : 1, fieldD: s.worldDepth,
      originX: hash ? hash.originX : 0, originY: hash ? hash.originY : 0, originZ: hash ? hash.originZ : 0,
    });
  };
  if (!indexAgain) uploadForForces(hash, hashValid, doChargeTree ? buildAgentOctree(s, s.worldDepth > 1, rt.layout.chargeTreeNodes || undefined) : null);

  // G5 field bridge ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â upload the cell field snapshot + prime the atomic deposit
  // accumulator, run the GPU behaviour (which samples fieldRead + atomic-deposits
  // into fieldDeposit), then read the deposit back into the cell READ buffer
  // (readAttrs[id]) BEFORE the cell CA step incorporates it (Decision D-FIELD).
  // `fieldSpecs` is the agent-readable set; the readWrite subset is deposited.
  const hasFieldBridge = rt.layout.fieldReadLen > 0 || rt.layout.fieldWriteLen > 0;
  if (hasFieldBridge) {
    if (gpuFieldBridge) {
      // E1b — GPU-side prime: copy the grid's attrsRead buffer into fieldRead +
      // fieldDeposit (no CPU round-trip). Float-field WebGPU-grid models only.
      primeAgentFieldFromGrid(rt, gpuFieldBridge.gridAttrsReadBuf, gpuFieldBridge.gridByteOffset, rt.layout.fieldTotal);
    } else {
      const readArrays: Record<string, FieldArray> = {};
      const writeArrays: Record<string, FieldArray> = {};
      for (const spec of fieldSpecs) {
        const arr = readAttrs[spec.id] as unknown as FieldArray | undefined;
        if (!arr) continue;
        readArrays[spec.id] = arr;
        if (spec.agentAccess === 'readWrite') writeArrays[spec.id] = arr;
      }
      uploadAgentField(rt, readArrays, writeArrays);
    }
  }

  // Dispatch behaviour ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ force, then commit. `readbackAgentStep` reads the GPU's
  // post-step user-agent-attribute runs back into `s.attrWrite` (the "next" buffer),
  // so the swap MUST follow it (sync mode: read previous / write next, then swap;
  // no-op in async where attrWrite aliases attrRead). It ALSO reads back the
  // structural-request runs (divide/bond/kill) into the engine's CPU arrays so the
  // structural phase below applies them, and the packed colours into `s.colors`.
  try {
    // Unified spawning: seed the atomic spawn cursor to the pre-step highWater so
    // createAgent bump-allocates newborns beyond the live range (the GPU analogue
    // of the grow-only `_agentCreate`). readbackAgentStep reconciles them below.
    if (rt.usesSpawn) uploadAgentSpawnCursor(rt, hw);
    // L2 — Get Generation. The per-gen path has a CPU touch point per generation,
    // so the host value is simply written before each dispatch.
    if (rt.usesGeneration) uploadAgentGeneration(rt, generation);
    resetAgentStopFlag(rt);   // fresh first-match each step
    // Error scope around the dispatch: a validation failure would otherwise be
    // SILENT (dropped work + a readback of unchanged state = frozen dynamics).
    rt.device.pushErrorScope('validation');
    // The step in one go, or cut before each round of forces that needs a new index: the first one after a
    // rule that moves agents, and every further one (there nobody moves with Motion = Static).
    const rounds = layoutIterationsOf(cfg), cuts: number[] = indexAgain ? [0] : [];
    if ((doScan || doChargeTree) && gpuMotionMode !== 0) for (let round = 1; round < rounds; round++) cuts.push(round);
    dispatchAgentStep(rt, hw, rounds, 'rule', cuts[0]);
    for (const [k, round] of cuts.entries()) {
      // The places come back in the middle of the step, and stay beside the store: should this
      // step fail, the CPU repeats it whole, from the places of before the rule.
      const now = indexForForces(agentsAfterRule(s, hw, await readbackAgentPlaces(rt, s, hw)), doChargeTree, rt.layout.chargeTreeNodes || undefined);
      uploadForForces(now.hash, uploadAgentHash(rt, now.hash) ? 1 : 0, now.tree);
      dispatchAgentStep(rt, hw, rounds, round, cuts[k + 1]);
    }
    const dispatchErr = await rt.device.popErrorScope();
    if (dispatchErr) {
      self.postMessage({ type: 'error', message: '[agents][gpu] dispatch validation error: ' + dispatchErr.message });
    }
    const rb = await readbackAgentStep(rt, s, gpuMotionMode !== 0);   // x/y (from xNext/yNext) + vx/vy/radius/density/age + attrsÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢attrWrite + requests + colours + spawn reconcile + stop
    // Nothing of this generation was used yet: the caller computes it in JavaScript instead.
    if (rb.listFull) { goOnWithoutCard(); return false; }
    if (rb.spawnOverflow) self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached during a Behavior spawn (maxAgents=${s.maxAgents}). Some Create Agent calls were skipped.` });
    // Merge the GPU Stop Event into the shared stopFlag (first-match); drainAgentStop
    // in the batch loop reads stopFlag[0] BEFORE the cell step resets it.
    if (rb.agentStop !== 0 && (stopFlag[0] ?? 0) === 0) stopFlag[0] = rb.agentStop;
    swapAgentAttrs(s);
    // P3 - read the bond store's USER ATTRIBUTE lanes back (Set Bond Attribute).
    // BEFORE runAgentStructuralPhase, so a bond broken this step drops its values
    // with its slot (compaction moves whole slots via moveBondSlot). Only when the
    // behaviour actually WROTE the store; a read-only bond model skips it entirely.
    if (rt.usesBondStoreWrite && rt.layout.bondAttrIds.length > 0) await readbackAgentBondStore(rt, s);
    if (rt.layout.indicatorCount > 0) {
      // The behaviour shader mutated the indicators atomic buffer (Set/Update
      // Indicator) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â read them back into cachedIndicators so the sendColors path
      // ships the new values (the agent indicators ride the same buffer the cell
      // step uses; here the GPU owns them for the agent step).
      await readbackAgentIndicators(rt, cachedIndicators, agentWebgpuIndicatorIsInt());
    }
    if (hasFieldBridge && rt.layout.fieldWriteLen > 0 && gpuFieldBridge) {
      // E1b GPU-side fold: copy the deposit accumulator back into the grid's
      // attrsRead buffer (the deposit words ARE the final f32 field). The grid step
      // (runStepWebGPU, run by the batch loop) reads attrsRead, so its copy line
      // carries the deposit into the next gen. readAttrs (CPU) stays stale; getState
      // pulls it via ensureCpuAttrsFresh (gpuOwnsAttrs stays true).
      foldAgentFieldToGrid(rt, gpuFieldBridge.gridAttrsReadBuf, gpuFieldBridge.gridByteOffset, rt.layout.fieldTotal);
    } else if (hasFieldBridge && rt.layout.fieldWriteLen > 0) {
      // CPU field bridge (JS/WASM grid, or a non-float field): the deposit accumulator holds the evolved field ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ copy into readAttrs so
      // the cell step (runStep) reads it (its w.set(r) carries it; diffusion spreads).
      const writeArrays: Record<string, FieldArray & { [i: number]: number }> = {};
      for (const spec of fieldSpecs) {
        if (spec.agentAccess !== 'readWrite') continue;
        const arr = readAttrs[spec.id] as unknown as (FieldArray & { [i: number]: number }) | undefined;
        if (arr) writeArrays[spec.id] = arr;
      }
      await readbackAgentField(rt, writeArrays);
    }
  } catch (e) {
    // A concurrent reinit (initAgents / rebuild / recompile processed during one of
    // the awaited readbacks) may have destroyed THIS runtime's buffers while our
    // mapAsync was still pending ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ "Buffer was destroyed before mapping was
    // resolved". That is EXPECTED during live editing, not a real GPU failure: fall
    // back to JS for this step SILENTLY and leave the (possibly already-rebuilt)
    // runtime alone. We detect it by the runtime reference no longer being current
    // ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â which also fixes a latent bug where the old catch would destroy a FRESH
    // runtime a reinit had just installed. Only a genuine failure of the runtime we
    // actually ran on surfaces an error + tears it down.
    if (agentWebgpuRuntime === rt) {
      postFallback('[agents] WebGPU step failed, falling back to JS: ' + ((e as Error)?.message || e));
      destroyAgentWebGPURuntime(agentWebgpuRuntime); agentWebgpuRuntime = null;
      agentRenderActive = false; agentStoreStale = false; agentCompositeActive = false; agentSurfaceDrops++;   // A1: runtime gone → render off
    }
    return false;
  }

  // HARD positional collision ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a CPU post-step constraint on the just-read-back
  // positions, exactly like the structural phase below (both target-independent
  // CPU/JS, run on the settled state after the GPU force pass). No GPU shader +
  // no extra readback: `readbackAgentStep` already committed x/y[/z] to the CPU
  // store, so the projection runs here and the NEXT step's uploadAgentSoA sends
  // the non-overlapping positions back to the GPU. (WebGPU's f32 force pass ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ the
  // read-back positions are f32-precision, so this is statistical parity vs the
  // f64 JS/WASM targets ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the documented WebGPU-agent stance, no worse than the
  // structural phase which is likewise CPU here.)
  if (usesPositionalCollision(cfg)) {
    const iters = Math.max(1, Math.floor(cbNum(cfg, 'positionalIterations')));
    const is3dW = s.worldDepth > 1;
    resolvePositionalCollisions(s, iters, agentBinEdges(s).binEdge, agentHashReserve, W, H, s.worldDepth, is3dW, boundaryTreatment === 'torus');
  }

  // The structural phase runs CPU-side on the settled state (G4). It reads the
  // request arrays `readbackAgentStep` just filled from the GPU: division splits
  // flagged agents along their tension axis (the eigensolve stays CPU on every
  // target), bonds form/break, killed agents recycle, and the divisionEvent fn
  // (also CPU/JS) reassigns daughters. A no-op for Boids (no structural requests).
  runAgentStructuralPhase();
  return true;
}

/** Post-step structural phase ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the only place the bond / agent topology is
 *  mutated (Decision: mutate on the settled state, never mid-force-loop). Bond
 *  form/break requests (FormBond / BreakBond) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ auto-bond by distance (with
 *  hysteresis) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ stale-bond sweep ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ [division + death land in Phase C]. */
function runAgentStructuralPhase(): void {
  const s = agentStore;
  if (!s) return;
  const cfg = centerBasedConfig;
  const torus = boundaryTreatment === 'torus';
  const W = s.worldWidth, H = s.worldHeight, halfW = W / 2, halfH = H / 2;
  const is3d = s.worldDepth > 1, D = s.worldDepth;
  const hw = s.highWater;
  const x = s.x, y = s.y, rad = s.radius, alive = s.alive;
  const lambda = cbNum(cfg, 'bondStiffness');

  // 1. Drain each agent's STRUCTURAL REQUEST QUEUE (P4) - the bond form / break /
  // rewire entries the behaviour graph appended this step, applied in slot order.
  // The drain itself lives in the ENGINE (`drainAgentBondRequests`) so the
  // invariant harness exercises the shipped code, not a copy; here we only
  // surface the overflow notice.
  if (drainAgentBondRequests(s, lambda)) {
    self.postMessage({ type: 'agentOverflow', message: `Bond request queue full (depth ${s.bondReqSlots - 1}). Some Form / Break / Rewire Bond requests were dropped this step. Raise "Bond requests / agent / step" under Properties > Agents > Advanced.` });
  }

  // 1b. Death ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â recycle killed agents (breaks all bonds + bumps the epoch).
  for (let i = 0; i < hw; i++) {
    if (alive[i] && s.killRequest[i]) freeAgentSlot(s, i);
  }

  // 1c. Division ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â split flagged agents along their tension axis. Iterate only
  //     the pre-division population (the daughters land beyond `hw` and aren't
  //     re-divided this step). Overflow rejects the WHOLE division + surfaces a
  //     one-shot notice. The divisionEvent graph (if any) reassigns daughter
  //     attributes; collect (mother, daughterA, daughterB) for it.
  const divideEvents: Array<{ mother: number; a: number; b: number; axisX: number; axisY: number }> = [];
  let divideOverflow = false;
  const outAxis: number[] = [0, 0, 0];
  for (let i = 0; i < hw; i++) {
    if (!alive[i] || !s.divideRequest[i]) continue;
    const axisX = s.divideAxisX[i]!, axisY = s.divideAxisY[i]!;
    // z component of the requested axis (0 in 2D ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â divideAxisZ is 2D-ZERO).
    const axisZ = is3d ? s.divideAxisZ[i]! : 0;
    const asym = s.divideAsym[i]! || 0.5;
    // P5 - the request cell carries a 1-based code into the partition TABLE the
    // compiler shipped (the stopMessages/_stopIdx precedent), so each Divide Agent
    // node keeps its own partition without a new store lane. An unknown code (a
    // stale request, or a model compiled before the table existed) falls back to
    // the pre-P5 geometric split.
    const partition = agentDividePartitions[s.divideRequest[i]! - 1] ?? DEFAULT_DIVIDE_PARTITION;
    s.divideRequest[i] = 0;
    const newId = divideAgent(s, i, axisX, axisY, axisZ, asym, lambda, torus, W, H, D, outAxis, partition);
    if (newId < 0) { divideOverflow = true; continue; }
    // Stamp the RESOLVED axis (engine eigensolve or the explicit override) onto
    // both daughters so the divisionEvent's `divideAxisZ` buffer reads it (3D).
    if (is3d) { s.divideAxisZ[i] = outAxis[2]!; s.divideAxisZ[newId] = outAxis[2]!; }
    divideEvents.push({ mother: i, a: i, b: newId, axisX: outAxis[0]!, axisY: outAxis[1]! });
  }
  if (divideOverflow) {
    self.postMessage({ type: 'agentOverflow', message: `Agent or bond capacity reached during division (maxAgents=${s.maxAgents}, maxBonds=${s.maxBonds}). Some divisions were skipped.` });
  }
  if (divideEvents.length > 0) {
    runDivisionEvent(divideEvents);
    // 1d. D4 — the SECOND drain: apply the structural requests the DIVISION
    // EVENTS just queued. It runs here, after every event and BEFORE auto-bond,
    // because that is the only point at which both daughters exist, are alive,
    // and the graph is settled — the whole reason Design C was adopted over
    // staged daughter handles (Impact Map §2.3).
    //
    // SAFE BY CONSTRUCTION, verified in the engine rather than assumed:
    //  • `drainAgentBondRequests` ZEROES each entry's two lanes immediately after
    //    reading them, before decoding — so a second pass can never re-apply a
    //    first-pass op; it sees only what the events wrote.
    //  • Both daughters' queues were provably EMPTY when their event ran:
    //    daughter A's is the mother's, drained in step 1; daughter B's was
    //    cleared by `initAgentSlot` -> `clearAgentBondRequests`.
    //  • I5 is inherited per op — formBond / breakBond / rewireBond /
    //    transferBond are each whole-or-nothing, and the overflow bucket is
    //    still applied by nobody.
    // Gated on the SHIPPED usage flag so the structural phase of every model
    // without a queue verb in its Division Event is byte-identical.
    if (agentUsesDivisionRequests && drainAgentBondRequests(s, lambda)) {
      // Disambiguated from the step-1 notice (Impact Map §5.7): the same
      // sentence twice in one step reads as a bug, and the two passes have
      // different causes and different fixes.
      self.postMessage({ type: 'agentOverflow', message: `Bond request queue full during division events (depth ${s.bondReqSlots - 1}). Some Form / Break / Rewire Bond requests issued by the Division Event were dropped this step. Raise "Bond requests / agent / step" under Properties > Agents > Advanced.` });
    }
  }

  // 2. Auto-bond by distance (opt-in, hysteresis): form a bond between any two
  //    unbonded agents within formDistanceÃƒÆ’Ã¢â‚¬â€contact; break bonds stretched past
  //    breakDistanceÃƒÆ’Ã¢â‚¬â€contact. Uses the spatial hash ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ O(N). Gated on the
  //    Bonds=Physics capability (usesEngineSprings ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â auto-bond forms SPRING bonds,
  //    so it rides the same gate as the springs it creates; consistent with the
  //    closure's `autoBond ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ bonds='physics'`), its own autoBond flag, AND a
  //    non-empty bond store (STEP 3 capability-gate: Bonds=off ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ s.maxBonds=0, so
  //    the scan is skipped entirely rather than scanning + rejecting at the
  //    capacity check ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the same result, no bonds, minus the wasted O(N) work).
  if (s.maxBonds > 0 && usesEngineSprings(cfg) && cfg?.autoBond) {
    const fMul = cbNum(cfg, 'formDistance');
    const bMul = cbNum(cfg, 'breakDistance');
    // form pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â scan candidate pairs via the hash
    const z = s.z, halfD = D / 2;
    let maxR = cbNum(cfg, 'defaultRadius');
    for (let i = 0; i < hw; i++) { if (alive[i] && rad[i]! > maxR) maxR = rad[i]!; }
    const hash = buildSpatialHash(s, Math.max(1e-3, bMul * 2 * maxR), W, H, D, boundaryTreatment === 'torus', agentHashReserve);
    // buildSpatialHash reuses the per-store scratch arrays, so this rebuild (at a
    // DIFFERENT bin edge) just corrupted `currentAgentHash`'s contents while its
    // dims still describe the step hash ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â invalidate so a later colour pass
    // (Get Nearby Agents in an agent OM graph) falls back to all-pairs instead
    // of querying a dims/content-mismatched hash.
    currentAgentHash = null;
    const tryForm = (i: number, j: number) => {
      if (j <= i || !alive[j]) return;
      let dx = x[j]! - x[i]!, dy = y[j]! - y[i]!;
      const contact = rad[i]! + rad[j]!;
      let d: number;
      if (is3d) {
        let dz = z[j]! - z[i]!;
        if (torus) {
          if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W;
          if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H;
          if (dz > halfD) dz -= D; else if (dz < -halfD) dz += D;
        }
        d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      } else {
        if (torus) { if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W; if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H; }
        d = Math.sqrt(dx * dx + dy * dy);
      }
      if (d < fMul * contact) formBond(s, i, j, contact, lambda);
    };
    if (hash) {
      const { nBinsX, nBinsY, nBinsZ, binStart, binAgents, binSizeX, binSizeY, binSizeZ, originX, originY, originZ } = hash;
      if (nBinsZ > 1) {
        // 3D form pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â 3ÃƒÆ’Ã¢â‚¬â€3ÃƒÆ’Ã¢â‚¬â€3 stencil over the z-major hash, torus-wrapped.
        for (let i = 0; i < hw; i++) {
          if (!alive[i]) continue;
          const bx = hashBinOf((x[i]! - originX) / binSizeX, nBinsX, torus);
          const by = hashBinOf((y[i]! - originY) / binSizeY, nBinsY, torus);
          const bz = hashBinOf((z[i]! - originZ) / binSizeZ, nBinsZ, torus);
          for (let ddz = -1; ddz <= 1; ddz++) for (let ddy = -1; ddy <= 1; ddy++) for (let ddx = -1; ddx <= 1; ddx++) {
            let nbx = bx + ddx, nby = by + ddy, nbz = bz + ddz;
            if (torus) { nbx = ((nbx % nBinsX) + nBinsX) % nBinsX; nby = ((nby % nBinsY) + nBinsY) % nBinsY; nbz = ((nbz % nBinsZ) + nBinsZ) % nBinsZ; }
            else { if (nbx < 0 || nbx >= nBinsX || nby < 0 || nby >= nBinsY || nbz < 0 || nbz >= nBinsZ) continue; }
            const b = (nbz * nBinsY + nby) * nBinsX + nbx;
            for (let p = binStart[b]!; p < binStart[b + 1]!; p++) tryForm(i, binAgents[p]!);
          }
        }
      } else {
        for (let i = 0; i < hw; i++) {
          if (!alive[i]) continue;
          const bx = hashBinOf((x[i]! - originX) / binSizeX, nBinsX, torus);
          const by = hashBinOf((y[i]! - originY) / binSizeY, nBinsY, torus);
          for (let ddy = -1; ddy <= 1; ddy++) for (let ddx = -1; ddx <= 1; ddx++) {
            let nbx = bx + ddx, nby = by + ddy;
            if (torus) { nbx = ((nbx % nBinsX) + nBinsX) % nBinsX; nby = ((nby % nBinsY) + nBinsY) % nBinsY; }
            else { if (nbx < 0 || nbx >= nBinsX || nby < 0 || nby >= nBinsY) continue; }
            const b = nby * nBinsX + nbx;
            for (let p = binStart[b]!; p < binStart[b + 1]!; p++) tryForm(i, binAgents[p]!);
          }
        }
      }
    } else {
      for (let i = 0; i < hw; i++) { if (!alive[i]) continue; for (let j = i + 1; j < hw; j++) tryForm(i, j); }
    }
    // break pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â drop bonds stretched past breakDistanceÃƒÆ’Ã¢â‚¬â€contact
    for (let i = 0; i < hw; i++) {
      if (!alive[i]) continue;
      const base = i * s.maxBonds;
      for (let k = s.bondCount[i]! - 1; k >= 0; k--) {
        const p = s.bondPartner[base + k]!;
        if (p <= i || !alive[p]) continue; // handle each pair once (from the lower id)
        let dx = x[p]! - x[i]!, dy = y[p]! - y[i]!;
        const contact = rad[i]! + rad[p]!;
        let dd: number;
        if (is3d) {
          let dz = z[p]! - z[i]!;
          if (torus) {
            if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W;
            if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H;
            if (dz > halfD) dz -= D; else if (dz < -halfD) dz += D;
          }
          dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
        } else {
          if (torus) { if (dx > halfW) dx -= W; else if (dx < -halfW) dx += W; if (dy > halfH) dy -= H; else if (dy < -halfH) dy += H; }
          dd = Math.sqrt(dx * dx + dy * dy);
        }
        if (dd > bMul * contact) breakBond(s, i, p);
      }
    }
  }

  // 3. Stale-bond sweep (defence-in-depth on the dangling-bond ABI).
  sweepStaleBonds(s);
}
// Async-only: per-cell Uint8 view at wasmLayout.skippedOffset. Set by
// `markCellUpdated` (via the compiled step in JS mode, or `i32.store8` in
// WASM mode), tested at the top of each cell iteration, cleared before
// every step.
let skippedArray: Uint8Array | null = null;
// Per-cell glyph overlay buffers. Views over wasmMemory at layout.glyph{Codes,Colors}Offset
// when layout.hasGlyphs is true; null otherwise. glyphCodes holds one Unicode
// codepoint per cell (0 = no glyph); glyphColors holds R | G<<8 | B<<16 per cell.
// Cleared at the top of every colour pass so compiled writes start fresh.
let glyphCodes: Uint32Array | null = null;
let glyphColors: Uint32Array | null = null;
// Empty placeholders passed to compiled JS step/colour-pass functions when
// the model has no setCellGlyph node ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â keeps the function arity stable
// without paying for a per-cell buffer. The compiled code never reads these
// because no setCellGlyph emit landed in the function body.
const GLYPH_NOOP_CODES: Uint32Array = new Uint32Array(0);
const GLYPH_NOOP_COLORS: Uint32Array = new Uint32Array(0);

// Inspect-cell subscriptions ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â flat cell indices the main thread is watching
// via the Shift+LMB popup. Worker emits `inspectCellsData` after every step
// (piggy-backed onto sendColors) and immediately when the set is updated.
// Cost when empty: a single empty-array length check per step. Cost when
// non-empty: one read ÃƒÆ’Ã¢â‚¬â€ cellAttrs.length per subscribed cell per step.
let inspectCellIdxs: number[] = [];

// WASM linear memory backs cell attributes and the color buffer so the future
// WASM step function can address them directly. JS still uses typed-array views
// over the same memory for paint, save/load, the legacy JS step, etc. ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
// views and the WASM module see the exact same bytes.
//
// Memory layout (computed by computeMemoryLayout):
//   [attr0_read][attr1_read]...[attr0_write][attr1_write]...[colors][padding to page]
// Async mode collapses read/write into a single shared region per attribute.
//
// Reinit on grid resize creates a fresh Memory; reinit on recompile reuses it.
let wasmMemory: WebAssembly.Memory | null = null;
let wasmLayout: MemoryLayout | null = null;
/** Compile-time mapping of viewer-mapping id -> integer (built on main thread,
 *  passed in init/recompile). Worker writes the matching int into wasmMemory at
 *  layout.activeViewerOffset whenever the active viewer changes. */
let viewerIdMap: Record<string, number> = {};

/** Sync activeViewer (string) to wasmMemory as an i32 so the WASM step's
 *  setColorViewer comparisons work. Called whenever activeViewer changes. */
function syncActiveViewerToMemory(): void {
  if (!wasmMemory || !wasmLayout) return;
  const view = new Int32Array(wasmMemory.buffer, wasmLayout.activeViewerOffset, 1);
  view[0] = viewerIdMap[activeViewer] ?? -1;
}

/** Sync model-attr values (Record<string, unknown>) to wasmMemory as f64s so
 *  WASM emitters that read getModelAttribute see the current values. */
function syncModelAttrsToMemory(): void {
  if (!wasmMemory || !wasmLayout) return;
  const buf = wasmMemory.buffer;
  for (const [key, off] of Object.entries(wasmLayout.modelAttrOffset)) {
    const v = cachedModelAttrs[key];
    const num = typeof v === 'number' ? v : Number(v) || 0;
    new Float64Array(buf, off, 1)[0] = num;
  }
}
/** THE random number state (xorshift32, never 0) of the simulation, one for everything on the CPU: compiled rules
 *  on JS and WASM, cells and agents, and the engine's own draws. `initGrid` moves it into the
 *  memory of the WASM cell module, which reads it there. Two of them ("JS's and WASM's")
 *  made a seeded run of a WASM model with a rule that is always JS - Grid Init, Grid
 *  Periodic, the agents - differ from the same run on JS. */
let rngState: Uint32Array = new Uint32Array(1);
rngState[0] = (Date.now() * 0x9e3779b9) >>> 0 || 0x12345678;

/** C7 (P7) — determinism. Draw ONE value in [0,1) from the SHARED seeded stream,
 *  advancing it with the EXACT xorshift32 (13/17/5) the compiled JS/WASM code
 *  uses. This is how ENGINE-side draws (agent scatter seeding, the async cell
 *  visit order) join the stream instead of calling `Math.random()`, so
 *  `setRngSeed(S)` + Reset reproduces a run exactly on the CPU engines.
 *
 *  NB the module-load seed stays `Date.now()`-derived on purpose: determinism is
 *  something you ASK for (`setRngSeed`, the protocol the Overseer already uses),
 *  not something that makes every user's first run of every stochastic model
 *  identical. And Reset does NOT re-seed — the stream advances across Resets,
 *  matching the documented behaviour of the cell Init Event's Get Random. */
function nextRandom(): number {
  let s = rngState[0]! || 0x12345678;
  s = (s ^ (s << 13)) >>> 0;
  s = (s ^ (s >>> 17)) >>> 0;
  s = (s ^ (s << 5)) >>> 0;
  rngState[0] = s;
  return s / 4294967296;
}
let stepFn: Function | null = null;
let inputColorFns: Array<{ mappingId: string; fn: Function }> = [];
let outputMappingFns: Array<{ mappingId: string; fn: Function }> = [];
/** Optional per-cell init function compiled from the Init Event Node.
 *  Null when the graph contains no Init Event Node. Runs once per cell on
 *  Reset (NOT on Load State), after default values are
 *  applied and before the first color pass. */
let initFn: Function | null = null;
/** Optional GLOBAL Grid Init Event function compiled from the Grid Init Event
 *  node. Null when the graph contains no Grid Init Event. Runs ONCE (not per
 *  cell) on Reset + first load, after defaults + the per-cell Init Event and
 *  before the first colour pass. Executed on every compile target (it writes the
 *  CPU/wasm attribute buffers; the worker then syncs / uploads). See runGridInit. */
let gridInitFn: Function | null = null;

/** GLOBAL Grid Periodic Events — one compiled fn per `gridPeriodic` root with its
 *  resolved cadence. `runPeriodicEvents()` fires the due ones at the TOP of every
 *  generation, on EVERY compile target (the WASM / WebGPU step compilers never see
 *  the root). Empty ⇒ the whole mechanism is a single `.length === 0` test. */
let gridPeriodicFns: Array<{ period: number; phase: number; fn: Function;
  /** It reads or writes cells. One that does not needs no copy of the board. */
  cells: boolean }> = [];

/** Per-table Float64Array of length `rowCount * colCount` (row-major). Keyed by
 *  attribute id. Rebuilt on init / recompile / updateLookupTable. */
let cachedInteractionTables: Record<string, Float64Array> = {};
/** The current Lookup Table payloads (id + resolved row/col labels + values),
 *  stashed before initGrid so the layout can size each table region. */
let lookupTablesPayload: InteractionTablePayload[] = [];
/** True when the model has any Lookup Table model attr ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â gates emission of the
 *  `_lookupTables` arg bundle in buildLoopArgs/buildCellArgs (mirrors the JS
 *  compiler's `variegated || hasLookupTables` param gate). */
let hasLookupTables = false;

/** Variegated Cells state. All null when the feature is disabled for the
 *  current model; populated together in `initVariegation()` on init/recompile.
 *  Phase 6 wires these into the JS-target compiled-fn signature; Phases 8 / 9
 *  add WASM / WebGPU layout slots that mirror the values. */
let variegated: VariegatedPayload | null = null;
// Set by init/recompile BEFORE initGrid runs. Drives layout.hasGlyphs which
// in turn drives glyphCodes/glyphColors view allocation. Defaults to false
// so unmigrated/legacy init messages don't allocate the regions for free.
let hasGlyphs = false;
let orientationReadView: Int32Array | null = null;
let orientationWriteView: Int32Array | null = null;
/** Flat `[speciesIdx * 8 + faceIdx ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ labelIdx]` (0 = "none"). Built once by
 *  `buildFacePatternLookup` from the variegation source attribute's
 *  facePatternAssignments. */
let facePatternLookup: Int32Array | null = null;

/** Build the facePatternLookup table + populate cached interaction tables
 *  for the current model. Phase 8: orientation arrays and the lookup +
 *  interaction tables are stored as typed-array VIEWS over `wasmMemory` (see
 *  initGrid for the orientation views; this function fills the lookup +
 *  table regions). Per the typed-array-view discipline in CLAUDE.md, future
 *  live updates (e.g. updateInteractionTable) MUST copy into these views,
 *  never reassign the JS reference ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â WASM reads via baked offsets, not the
 *  JS reference.
 *
 *  Called from the init/recompile handlers AFTER `initGrid()` (which sized
 *  `wasmMemory`/`wasmLayout` with the variegated regions reserved). When
 *  variegation is disabled all state is cleared and no memory is touched. */
function initVariegation(
  payload: VariegatedPayload | undefined,
  interactionTablesPayload: InteractionTablePayload[] | undefined,
): void {
  variegated = payload ?? null;
  cachedInteractionTables = {};
  lookupTablesPayload = interactionTablesPayload ?? [];
  hasLookupTables = lookupTablesPayload.length > 0;

  // facePatternLookup region (variegation only) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â view over wasmMemory at the
  // layout offset. initGrid sized it from the source attribute's tagOptions
  // count; rebuild the values and `set()` them into the view so JS-target reads
  // and WASM reads both see the same bytes.
  if (!variegated || !wasmMemory || !wasmLayout || wasmLayout.facePatternLookupBytes <= 0) {
    facePatternLookup = variegated ? new Int32Array(0) : null;
  } else {
    const source = cellAttrs.find(a => a.id === variegated!.sourceAttributeId);
    facePatternLookup = new Int32Array(
      wasmMemory.buffer,
      wasmLayout.facePatternLookupOffset,
      wasmLayout.facePatternLookupBytes / 4,
    );
    facePatternLookup.fill(0);
    if (source && source.tagOptions) {
      const built = buildFacePatternLookup({
        tagOptions: source.tagOptions,
        facePatternAssignments: variegated.facePatternAssignments,
        facePalettes: variegated.facePalettes,
        facePatterns: variegated.facePatterns,
      });
      facePatternLookup.set(built);
    }
  }

  // Lookup tables ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â one Float64Array view per table at the per-attr offset
  // reserved by computeMemoryLayout. INDEPENDENT of variegation (tagÃƒÆ’Ã¢â‚¬â€tag tables
  // need no faces). `set()` the normalised values in; updateLookupTable later
  // writes through the same view (never reassign ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â WASM reads via baked offset).
  if (wasmMemory && wasmLayout) {
    for (const t of lookupTablesPayload) {
      const slot = wasmLayout.interactionTableOffsets[t.id];
      const normalized = normalizeLookupTablePayload(t);
      if (slot !== undefined) {
        // Multi-axis slots reserve Π dims cells; legacy rowCount*colCount.
        const cells = slot.dims && slot.dims.length > 0
          ? slot.dims.reduce((a, b) => a * Math.max(1, b), 1)
          : slot.rowCount * slot.colCount;
        const view = new Float64Array(wasmMemory.buffer, slot.offset, cells);
        view.fill(0);
        // Defensive length clamp — a stale payload whose dims disagree with the
        // layout must not throw (the next recompile re-ships both in lockstep).
        view.set(normalized.length <= cells ? normalized : normalized.subarray(0, cells));
        cachedInteractionTables[t.id] = view;
      } else {
        // No layout slot (table attr added after init without recompile) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â keep
        // a standalone array so JS reads still work; WASM has no offset for it.
        cachedInteractionTables[t.id] = normalized;
      }
    }
  }
}

/** Upload the current variegation data to the WebGPU runtime (orientation,
 *  facePatternLookup, every interaction table). Called from the WebGPU init
 *  path after setupBuffersAndPipelines + from recompile + from
 *  updateInteractionTable so the GPU stays in sync with the JS-side views.
 *  No-op when WebGPU isn't ready or the model doesn't use variegation. */
function syncVariegationToGPU(): void {
  const rt = webgpuRuntime;
  if (!rt || !rt.stepReady) return;
  // Orientation + facePatternLookup are variegation-only; tables are not.
  if (rt.layout.variegatedEnabled) {
    if (orientationReadView) uploadOrientation(rt, orientationReadView);
    if (facePatternLookup && facePatternLookup.length > 0) uploadFacePatternLookup(rt, facePatternLookup);
  }
  for (const [id, view] of Object.entries(cachedInteractionTables)) {
    // The cached view is a Float64Array (over wasmMemory). The GPU stores f32,
    // so the upload helper down-converts via a fresh Float32Array. Negligible
    // copy cost ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â tables are small ((labels+1)Ãƒâ€šÃ‚Â² entries).
    uploadInteractionTable(rt, id, view);
  }
}

// WASM step (Wave 2) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â when useWasm is true, runStep() calls this instead of
// the JS stepFn. Default false; flipped via the 'setUseWasm' message. The WASM
// module is rebuilt on every init/recompile because it imports the linear
// memory and assumes the current attribute layout.
let wasmStepFn: ((total: number) => void) | null = null;
/** Pages of memory the init message's module asks for (`minMemoryPages`). */
let wasmMinPages = 1;
// Per-mapping WASM exports. Keys are SANITISED mapping ids (matching the
// `inputColor_<id>` / `outputMapping_<id>` export names the compiler emits).
// VARIADIC in the CHANNEL count: the compiled entry is `(i32 idx, …channels)`,
// where a LEGACY mapping's channels are the three i32 r/g/b and a PARAMETERIZED
// one's are N f64s (one per resolved channel). The caller always spreads the
// message's `values` payload, whose length matches the mapping the export was
// compiled for.
let wasmInputColorFns: Record<string, (idx: number, ...channels: number[]) => void> = {};
let wasmOutputMappingFns: Record<string, (total: number) => void> = {};
/** Variegated Cells: WASM Init Event entry point. Same signature as `step`
 *  ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â single `total` param, walks every cell sequentially. Called by `runInit`
 *  on Reset when the model has an Init Event node + WASM target. */
let wasmInitFn: ((total: number) => void) | null = null;
let useWasm = false;

// Wave 3: WebGPU runtime. `useWebGPU` is the user's intent; `webgpuRuntime` is
// the actual handle (null until async init succeeds, or null after a failure).
// `runStep()` only routes to the WebGPU path when both useWebGPU is true AND
// `webgpuRuntime.stepReady` is true ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â step 1 leaves stepReady false so the
// step still runs on JS/WASM even when the user has WebGPU selected. This
// validates the entire control plane without needing buffer/pipeline machinery.
let useWebGPU = false;
// Recording toggle (GIF / WebM). Set by `setRecording`.
let recording = false;
/** Does the ACTIVE capture CONSUME the CPU colours mirror every frame?
 *  TRUE for the "simulation" capture scope: the main thread re-renders the whole
 *  grid at a fit framing from `colors` (renderSimulationFrame), so every GPU
 *  display fast path that skips the readback must be overridden for the run.
 *  FALSE for "current view" (it reads the DISPLAY canvas, which every GPU path
 *  already presents into) and for 3D — so a view-scope recording keeps the
 *  no-readback fast path instead of paying a full W·H·4 readback + transfer per
 *  frame for bytes nobody reads. Absent on the message ⇒ true, so an older main
 *  thread keeps the historical always-readback behaviour. */
let recordingNeedsColors = false;
let webgpuRuntime: WebGPURuntime | null = null;
// Monotonic counter ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â bumped at the start of every startWebGPUInit. The
// async init's `.then` captures the value at submit time and bails if it no
// longer matches (a newer init landed, OR the worker is being torn down).
// Without this, an old in-flight init can race the new one and clobber
// `webgpuRuntime` with a now-orphaned runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â racy and hard to repro.
let webgpuInitSeq = 0;
/** The `webgpuInitSeq` of the ASYNC grid-runtime build that is currently in
 *  flight, or 0 when none is. Set the moment `startWebGPUInit` commits to the
 *  teardown+rebuild path (after it has already nulled `webgpuRuntime`), cleared
 *  by every exit of that promise — including the seq-mismatch bails, which
 *  clear it only when a NEWER init has not already claimed the slot.
 *
 *  ⚠ IT EXISTS SO NO STATUS ECHO CAN REPORT A REBUILDING RUNTIME AS A DEAD ONE.
 *  Between the teardown and the rebuild `webgpuRuntime` is null, and a status
 *  message built from `webgpuRuntime?.stepReady ?? false` is then a transient
 *  LIE: the main thread reads `ready:false` as "WebGPU died", releases the
 *  direct-render canvas and falls the grid blit back to the CPU `colours`
 *  mirror — which direct render deliberately leaves stale — so the board FLASHES
 *  a frame that can be thousands of generations old. See
 *  `webgpuGridRebuildInFlight()`. */
let webgpuInitPendingSeq = 0;
/** Is a grid WebGPU runtime being rebuilt right now (torn down, not yet
 *  replaced)? The rebuild's own completion — `startWebGPUInit`'s `.then`
 *  (ready:true) or `.catch` (ready:false) — is the ONE authority on the new
 *  runtime's readiness, so no other sender may narrate this window. */
function webgpuGridRebuildInFlight(): boolean { return webgpuInitPendingSeq !== 0; }
// Set true in every startWebGPUInit failure branch, cleared when a fresh init
// begins or the runtime is created. Only consulted when `nbrTableDropped` is
// true: it lets the runStep CPU guard distinguish a transient init window (the
// runtime is still coming up — no error, steps no-op until ready) from a genuine
// WebGPU failure (surface a clear one-time error, since a dropped-table model
// genuinely cannot fall back to the JS/WASM step).
let webgpuGridFailed = false;
// One-shot latch so the "dropped-table WebGPU model can't run on CPU" error is
// posted at most once (from runStep on failure, or from a recompile that adds a
// neighbour read to a CPU function while the table is already dropped).
let nbrTableDroppedErrorPosted = false;

/** Does a compiled CPU function's SOURCE actually INDEX a neighbour table
 *  (`nIdx_<nbr>[...]`)? The compiled param declaration is `nIdx_<nbr>,` (a bare
 *  identifier followed by a comma), so `nIdx_<id>` immediately followed by `[`
 *  appears only at a genuine read site — never in the param list. Used by the
 *  `init`/`recompile` handlers to decide whether the WebGPU target can drop the
 *  full CPU neighbour table (kept whenever a CPU init/gridInit/OM/inputColor
 *  function reads neighbours). MUST stay in sync with the emitter's `nIdx_`
 *  naming (compile.ts buildLoopParams / buildCellParams / omParamParts). */
function codeIndexesNeighbourTable(code: string | undefined): boolean {
  return !!code && /nIdx_\w*\[/.test(code);
}

/** Is the LIVE grid runtime already built from exactly this shader?
 *
 *  ⚠ THE ONE DEFINITION OF "this recompile keeps the GPU grid state". It is the
 *  pipeline-cache test inside `startWebGPUInit` (which returns early, keeping the
 *  device + buffers + the attrs living in them) AND the test the message
 *  dispatcher uses to decide whether a `recompile` is about to DROP those buffers
 *  and therefore needs the GPU→CPU one-shot readback first. Re-implementing
 *  either side would let the two drift, and the failure is silent: the readback
 *  would be skipped on a rebuild that does happen, and the board would rewind.
 *  Narrows nothing about `webgpuRuntime` for callers, so a caller that needs the
 *  runtime after a `true` still asserts it. */
function webgpuShaderMatchesRuntime(shaderCode: string | undefined): boolean {
  return !!shaderCode && !!webgpuRuntime?.stepReady && shaderHashOf(shaderCode) === webgpuRuntime.shaderHash;
}

/** Will processing this `recompile` TEAR DOWN a live WebGPU grid runtime — and
 *  with it every attribute buffer the GPU currently owns?
 *
 *  True exactly when the recompile handler reaches `startWebGPUInit` (it is
 *  called only for a recompile carrying `webgpuShaderCode`) AND that call takes
 *  the teardown path rather than the pipeline-cache early return — either because
 *  the shader differs from the running one, or because it arrived with a compile
 *  error (which destroys the runtime and falls the grid back to the CPU step).
 *  In both cases the fresh/absent GPU buffers are re-seeded from the CPU
 *  `readAttrs` mirror, so that mirror must be fresh first. */
function recompileDropsWebGPUGridState(msg: RecompileMsg): boolean {
  if (!useWebGPU || !webgpuRuntime?.stepReady) return false;
  if (!msg.webgpuShaderCode) return false;
  return !!msg.webgpuShaderError || !webgpuShaderMatchesRuntime(msg.webgpuShaderCode);
}

function startWebGPUInit(
  shaderCode: string | undefined,
  entryPoints: WebGPUEntryPoints | undefined,
  layout: WebGPULayout | undefined,
  shaderError: string | undefined,
  canvas?: OffscreenCanvas,
): void {
  // Bump the sequence FIRST so any in-flight init's `.then` callback sees a
  // mismatch and bails instead of writing to webgpuRuntime.
  const mySeq = ++webgpuInitSeq;
  // ...and invalidates any previous rebuild window: every path below either
  // re-opens it (the async teardown+rebuild) or resolves synchronously (cache
  // hit / a failure that really does leave no runtime).
  webgpuInitPendingSeq = 0;
  // A fresh attempt clears any prior failure latch (see webgpuGridFailed).
  webgpuGridFailed = false;
  if (shaderError) {
    destroyWebGPURuntime(webgpuRuntime);
    webgpuRuntime = null;
    webgpuGridFailed = true;
    postFallback('[webgpu] compile failed: ' + shaderError);
    return;
  }
  if (!shaderCode || !entryPoints || !layout) {
    destroyWebGPURuntime(webgpuRuntime);
    webgpuRuntime = null;
    webgpuGridFailed = true;
    // C3: this arm posts NOTHING (the compiler declined to emit a shader for a
    // reason it reported elsewhere), so it was the one webgpuGridFailed path with
    // no user-visible trace at all. Log it — the grid is now on JS/WASM.
    logRuntimeEvent('[webgpu] the grid shader was not produced for this model — the CA grid runs on the CPU engine.');
    return;
  }
  // Pipeline cache: when the new shader is byte-identical to the running one,
  // the layout is identical too (the layout values are baked into the shader
  // source). We can keep the device + buffers + pipelines and skip the
  // expensive async device + shaderModule + pipeline rebuild ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â saves hundreds
  // of ms on graph-only edits where the user isn't actually changing the rule.
  if (webgpuShaderMatchesRuntime(shaderCode)) {
    self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: true, directRender: webgpuRuntime!.directRender, voxelRender: webgpuRuntime!.voxelRender });
    return;
  }
  // P7 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â salvage any direct-render canvas attached to the previous runtime.
  // The OffscreenCanvas is tied to the worker's lifetime (not to a specific
  // device); reusing it after recompile keeps direct render alive instead of
  // falling back to readback-based rendering on every graph edit.
  const salvagedCanvas = canvas ?? webgpuRuntime?.canvas ?? undefined;
  // Tear down any previous runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â rebuilt against the new shader/layout.
  destroyWebGPURuntime(webgpuRuntime);
  webgpuRuntime = null;
  if (!isWebGPUAvailable()) {
    webgpuGridFailed = true;
    postGpuGone(false);
    return;
  }
  // The promise is intentionally not awaited here ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â init runs in the background
  // and runStep() falls through to JS/WASM until `webgpuRuntime.stepReady` is
  // true. Step 7 (Save/Load State) introduces the await path.
  // From here to this promise's every exit the runtime is TORN DOWN BUT ALIVE in
  // intent — mark the window so no status echo can call it dead (the flash bug;
  // see webgpuInitPendingSeq).
  webgpuInitPendingSeq = mySeq;
  const endRebuildWindow = (): void => { if (webgpuInitPendingSeq === mySeq) webgpuInitPendingSeq = 0; };
  void createWebGPURuntime({ shaderCode, entryPoints, layout, canvas: salvagedCanvas })
    .then(async rt => {
      // A newer init started while we were awaiting ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the orphaned `rt`
      // belongs to a stale sequence. Destroy it and bail without touching
      // webgpuRuntime, which now holds (or is about to hold) the newer one.
      if (mySeq !== webgpuInitSeq) {
        destroyWebGPURuntime(rt);
        return;
      }
      webgpuRuntime = rt;
      webgpuGridFailed = false;   // runtime created — no longer a failure state
      // Build buffers + pipeline, upload initial CPU state, seed per-cell RNG.
      await setupBuffersAndPipelines(rt);
      // Re-check after the second await ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â same race window.
      if (mySeq !== webgpuInitSeq) {
        destroyWebGPURuntime(rt);
        if (webgpuRuntime === rt) webgpuRuntime = null;
        return;
      }
      uploadAttrs(rt, readAttrs);
      uploadNeighborOffsets(rt);
      uploadModelAttrs(rt, cachedModelAttrs as Record<string, number>);
      uploadActiveViewer(rt, viewerIdMap[activeViewer] ?? -1);
      // L2 — Get Generation: seed the control-buffer word. A REBUILT runtime has a
      // zero-initialised buffer, so without this a soft recompile at generation 500
      // would make the rule read 0 until the next counter move.
      uploadCellGeneration(rt, generation);
      seedRngState(rt, rngState[0] ?? 0x12345678);
      // Variegated Cells: upload facePatternLookup + interaction tables +
      // initial orientation. setupBuffersAndPipelines already flipped
      // `rt.stepReady = true` so syncVariegationToGPU's gate passes.
      syncVariegationToGPU();
      // O5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â set up GPU-side reduction pipelines for any GPU-eligible
      // watched linked indicators. Skipped indicators (float total, integer
      // /float frequency) keep using the existing CPU readback fallback.
      setupReductionPipelines(rt, defsToCountOnGpu());
      // Initial indicator values
      const vals: Record<string, number> = {};
      // EVERY indicator slot, not just the standalone ones: a rule can read a
      // COMPUTED indicator's scalar (a graph metric / a linked Total), which
      // measureForRules puts into cachedIndicators. A
      // frequency/spatial indicator's slot stays 0, exactly as before.
      for (const [id, idx] of indicatorSlotById) vals[id] = cachedIndicators[idx]!;
      uploadIndicators(rt, vals, isIntEncodedIndicator);
      // Run the active viewer's outputMapping + present (single encoder under
      // direct render ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â P6) so the canvas shows the initial state from the
      // very first frame. Falls back to the plain dispatch under non-direct.
      if (rt.directRender) {
        dispatchColorPassAndPresent(rt, activeViewer);
        if (mySeq !== webgpuInitSeq) return;
        self.postMessage({ type: 'stepped', generation });
      } else {
        dispatchOutputMapping(rt, activeViewer);
        // Pull initial colors back to CPU so the simulator's first paint shows
        // the model's actual visualization (not all-black).
        try { await readbackColors(rt, colors); } catch { /* non-fatal */ }
        if (mySeq !== webgpuInitSeq) return;
        self.postMessage({ type: 'stepped', generation, colors: new Uint8ClampedArray(colors) });
      }
      // eslint-disable-next-line no-console
      console.log(`[webgpu] runtime ready: device + shader + buffers + step pipeline (${rt.entryPoints.outputMappings.length} viewer pipeline(s) lazily built)`);
      self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: rt.stepReady, directRender: rt.directRender, voxelRender: rt.voxelRender });
    })
    .catch((e: unknown) => {
      // Same staleness check on the failure path ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â don't clobber the newer
      // runtime's state with a stale error message.
      if (mySeq !== webgpuInitSeq) return;
      webgpuRuntime = null;
      webgpuGridFailed = true;
      const msg = (e instanceof Error) ? e.message : String(e);
      if (e instanceof NoGpuDevice) postGpuGone(false);
      else if (e instanceof NoRoomOnGpu) { logRuntimeEvent(`[webgpu] ${msg}`); self.postMessage({ type: 'gridTooLarge' }); }
      else postFallback('[webgpu] init failed: ' + msg);
      self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: false, directRender: false });
    })
    // Closes the rebuild window on EVERY exit — the two seq-mismatch bails and
    // the two early `return`s included — and always AFTER the authoritative
    // status has gone out, so the suppression can never outlive the rebuild.
    .finally(endRebuildWindow);
}

/** Mirror of the compiler's sanitiseExportName: drop everything except
 *  [A-Za-z0-9_] so the export name is a valid JS identifier and we can match
 *  it back to the mapping id at lookup time. */
function sanitiseExportName(s: string | undefined | null): string {
  return (s ?? '').replace(/[^A-Za-z0-9_]/g, '_');
}

// Cached model attributes
let cachedModelAttrs: Record<string, unknown> = {};

// Indicators ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â typed-array-backed so the per-cell hot path uses _indicators[idx]
// (typed-array index access) instead of _indicators["abc"] (object hash lookup).
// The index space is parallel to model.indicators array order; compiler pre-resolves
// each indicator node's _indicatorIdx via the same mapping.
let cachedIndicators: Float64Array = new Float64Array(0);
let standaloneDefaults: Float64Array = new Float64Array(0);
let standalonePerGenIdx: number[] = [];
// (idx, id) pairs for the standalone indicators only ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â used to build the outgoing
// id-keyed payload that the UI consumes. Linked indicators come via linkedResults.
let standaloneIds: Array<{ idx: number; id: string }> = [];
// id -> slot for EVERY indicator (all kinds). `Get Indicator` compiles to
// `_indicators[slot]`, so this is how a COMPUTED indicator's scalar value reaches
// a rule (see measureForRules).
let indicatorSlotById: Map<string, number> = new Map();
// RULES AND THE WHOLE MODEL (docs/areas/state-machines.md, "Order inside a generation").
// A generation first MEASURES the computed indicators that rules read, so what a rule sees
// does not depend on how many generations run between two drawn frames; then the periodic
// events run, which may set model attributes and indicators; then agents; then cells.
let ruleUse: RuleUse = { reads: [], eventReads: [], eventIndicators: [], eventWrites: [], agentIndicators: [], agentWrites: [], cellWrites: [], initWrites: [], sets: [] };
let ruleMeasures: RuleMeasure[] = [];
const ruleSums = new RuleSums();
/** Slots: measured for cells, agents and mappings; standalone ones that periodic events or
 *  agents change, before the cells' step. Those that count one generation start at their
 *  default when the first who writes them begins: `eventPerGenSlots`, `agentPerGenSlots`,
 *  and `standalonePerGenIdx` at the cells' step. Until then all see the generation before. */
let ruleReadSlots: number[] = [];
let earlyWriteSlots: number[] = [];
let eventPerGenSlots: number[] = [];
let agentPerGenSlots: number[] = [];
let agentWriteSlots: number[] = [];
/** Standalone ones that the cells' step changes. */
let cellWriteSlots: number[] = [];
/** `ruleMeasures` hold for the board as it stands. */
let ruleValuesFresh = false;
/** The same for `graphResults`. */
let graphResultsFresh = false;
/** `beginGeneration` ran for the generation that is computed now. */
let generationBegun = false;
/** On a WebGPU grid: the events and agents of this generation work with the card's indicators. */
let indicatorsPulled = false;
/** What Reset gives back to the model attributes: the values from outside (the model, a
 *  slider, a preset, the Overseer, a loaded board), without what rules changed. */
let startModelAttrs: Record<string, unknown> = {};
let modelAttrsSeq = 0;
/** Call when cells, agents or bonds changed. */
function boardChanged(): void {
  ruleValuesFresh = false;
  graphResultsFresh = false;
  generationBegun = false;
  indicatorsPulled = false;
}
interface LinkedDef {
  id: string;
  accumulationMode: string;
  /** Enough info to compute the aggregation directly from the grid buffer.
   *  Used by the WASM-path fallback (computeLinkedIndicatorsFromBuffer) since
   *  the WASM step doesn't emit the post-loop aggregation the JS step does. */
  attrId?: string;
  attrType?: string;
  aggregation?: string;
  binCount?: number;
  tagOptions?: string[];
  watched?: boolean;
  /** Sub-attribute marker. When true, GPU-side reductions skip this indicator
   *  (the parent_match guard isn't expressible against the current reduction
   *  shader's binding set) and the CPU readback path handles it. */
  isSubAttribute?: boolean;
  /** Spatial X-axis. 'rows'/'columns' => this indicator is a position histogram
   *  computed by computeSpatialIndicators (CPU, all targets); its result is a
   *  Record<seriesKey, number[]> (array indexed by position bin), NOT a scalar
   *  or per-value map. Absent/'generation' => classic generation-axis linked. */
  xAxis?: string;
  spatialBinMode?: string;
  spatialBinCount?: number;
  spatialBinSize?: number;
  /** Categorical (bool/tag) frequency only: subset of category keys to keep in
   *  the outgoing indicators payload. Absent/empty = all. Applied in sendColors
   *  (post-aggregation), so it covers JS/WASM/WebGPU + generation/spatial. */
  trackedValues?: string[];
}
/** Those that count cells, and those that count agents. */
let linkedDefs: LinkedDef[] = [];
let agentLinkedDefs: LinkedDef[] = [];
let hasSpatialIndicators = false;
// GRA P6 — graph indicators. One entry per `kind: 'graph'` indicator; EMPTY for
// every model that declares none, which is what makes the whole feature zero-cost
// when unused (computeGraphIndicators returns on the length check before touching
// the agent store). `graphPasses` is the DEV evidence for that claim, reported
// through the __graphIndicatorStats probe.
let graphDefs: Array<{ id: string; metric: GraphMetric }> = [];
let graphResults: Record<string, number | Record<string, number>> = {};
const graphPasses: GraphMetricPasses = { degree: 0, components: 0 };
let graphComputeCalls = 0;
let linkedAccumulators: Record<string, number | Record<string, number>> = {};
// Linked + spatial results. Generation-axis linked indicators are number
// (total) or Record<string,number> (frequency); spatial indicators are
// Record<string, number[]> (per-position-bin series). The wider union covers
// all three; the UI branches on the indicator's xAxis.
let linkedResults: Record<string, number | Record<string, number> | Record<string, number[]>> = {};

// Stop-event flag ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â compiled step writes a 1-based index into stopFlag[0] when
// a Stop Event node's flow fires. Worker reads after each step/color/input pass
// and surfaces the matching message from stopMessages. A Uint32Array view over
// the layout.stopFlagOffset so JS and WASM share the same memory cell.
let stopFlag: Uint32Array = new Uint32Array(1);
let stopMessages: string[] = [];

/** Drain the agent Stop Event source(s) after an agent step ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the 1-based stop
 *  index (0 = none). Called in the batch loops BETWEEN the agent step and the
 *  cell step: the agent step always runs first, and runStep()/runStepWebGPU()
 *  reset the shared stopFlag at their top (and finalizeStepWebGPU OVERWRITES it
 *  from the GPU), which would otherwise clobber an agent stop. Sources: the JS +
 *  WebGPU agents write the shared stopFlag[0]; the WASM agent writes its own
 *  memory cell at layout.stopFlagOffset. Clears both so the next step is fresh. */
function drainAgentStop(): number {
  if (stopMessages.length === 0) return 0;
  let v = stopFlag[0] ?? 0;      // JS + WebGPU agent source
  stopFlag[0] = 0;
  const s = agentStore;
  if (s && s.wasmBacked && s.memory && s.layout) {   // WASM agent memory cell
    const cell = new Uint32Array(s.memory.buffer, s.layout.stopFlagOffset, 1);
    if (v === 0) v = cell[0]! >>> 0;
    cell[0] = 0;                 // always clear ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the WASM first-match needs a 0 start
  }
  return v;
}
// B4B ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â WebGPU stop-check interval. Default 1 (every step). >1 trades stop-event
// timing precision for fewer per-step mapAsync stalls. The last step of any
// batch is ALWAYS checked so the user sees the eventual stop within the batch.
let webgpuStopCheckInterval = 1;

// ---------------------------------------------------------------------------
// Typed array creation by attribute type
// ---------------------------------------------------------------------------

function createTypedArray(type: string, size: number): Float64Array | Int32Array | Uint8Array {
  switch (type) {
    case 'bool': return new Uint8Array(size);
    case 'integer': return new Int32Array(size);
    case 'float': return new Float64Array(size);
    case 'tag': return new Int32Array(size);
    case 'neighborIndex': return new Int32Array(size);
    default: return new Float64Array(size);
  }
}

/** Construct a typed-array view (matching the attribute's type) over a given
 *  WebAssembly memory buffer at the given byte offset. */
function viewOver(type: string, buf: ArrayBuffer, byteOffset: number, length: number): Float64Array | Int32Array | Uint8Array {
  switch (type) {
    case 'bool': return new Uint8Array(buf, byteOffset, length);
    case 'integer': return new Int32Array(buf, byteOffset, length);
    case 'tag': return new Int32Array(buf, byteOffset, length);
    case 'neighborIndex': return new Int32Array(buf, byteOffset, length);
    case 'float': return new Float64Array(buf, byteOffset, length);
    default: return new Float64Array(buf, byteOffset, length);
  }
}

function defaultValue(attr: AttrDef): number {
  return encodeAttrValue(attr, attr.defaultValue);
}

/** Parsed value held by out-of-grid cells under constant boundary. Falls back
 *  to defaultValue when boundaryValue is unset or an empty string. */
function boundaryCellValue(attr: AttrDef): number {
  const bv = attr.boundaryValue;
  if (bv === undefined || bv === '') return defaultValue(attr);
  return encodeAttrValue(attr, bv);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function initGrid(): void {
  total = width * height * depth;   // 3D Grid CA: depth===1 ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ W*H (2D byte-identical)
  attrsA = {};
  attrsB = {};
  const isAsync = updateMode === 'asynchronous';

  // Allocate WASM linear memory and create typed-array views over EVERY region
  // the WASM step might address: cell attrs, color buffer, neighbor index
  // tables, model attrs, indicators, RNG state, active viewer ID, and async
  // order array. JS-side variables (attrsA/B, nbrIndices, orderArray, etc.)
  // become typed-array views over wasmMemory at the layout offsets ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â single
  // source of truth shared between JS step and WASM step.
  //
  // Variegated Cells: when the feature is enabled (`variegated` was set by the
  // init/recompile handler BEFORE calling initGrid), the layout also reserves
  // orientation read/write regions, the facePatternLookup region, and a
  // contiguous f64 region per interactionTable model attribute. Sized from the
  // source attribute's tagOptions count + the face-label palette length so the
  // regions are stable across live edits to the values themselves.
  let variegatedInputs: VariegatedLayoutInputs | undefined;
  if (variegated && gridCellsEnabled) {
    // Variegation is a cell-grid feature ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â with the grid off its per-cell
    // orientation buffers would be dead weight at agent-world scales.
    const source = cellAttrs.find(a => a.id === variegated!.sourceAttributeId);
    variegatedInputs = { speciesCount: source?.tagOptions?.length ?? 0 };
  }
  // Lookup tables ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â sized from each table's resolved row/col label counts
  // (carried in the payload, stashed before initGrid). Independent of variegation.
  // A MULTI-AXIS (N-D) table ships `dims` (its rowLabels/colLabels are empty),
  // so it must be sized by Π dims — matching computeLayoutFromModel on the
  // SimulatorView side, or the region collapses to 1 cell (truncating the table
  // AND desyncing every offset baked into the WASM module).
  const lookupTables: LookupTableLayoutInput[] = lookupTablesPayload.map(t =>
    t.dims && t.dims.length > 0
      ? { id: t.id, rowCount: t.dims[0] ?? 1, colCount: t.dims[1] ?? 1, dims: t.dims, mins: t.mins }
      : { id: t.id, rowCount: t.rowLabels.length || 1, colCount: t.colLabels.length || 1 },
  );
  // Agents-only (CA Grid off): reserve NO neighbour-index tables ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â nothing
  // queries them (buildNeighborIndices + the cell step are skipped), and at
  // agent-world scales they dominate the layout catastrophically: a 600ÃƒÆ’Ã¢â‚¬â€600ÃƒÆ’Ã¢â‚¬â€400
  // world with a Moore-3D neighbourhood would reserve totalÃƒÆ’Ã¢â‚¬â€26ÃƒÆ’Ã¢â‚¬â€4 ÃƒÂ¢Ã¢â‚¬Â°Ã‹â€  15 GB and
  // blow the wasm32 4 GiB Memory limit ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the "resize never completes" hang.
  // WebGPU grid target (nbrTableDropped, decided in the init handler): the GPU
  // computes neighbours inline from the compact nbrOffsets buffer, so the FULL
  // per-cell table (total * nSz * 4 — the SAME 2.8 GB hog at 300 cubed) is dead
  // weight when no CPU init/gridInit/OM/inputColor function indexes it. Reserve
  // nothing here too; buildNeighborIndices fills only the constant-boundary
  // sentinel. This lifts the WebGPU-target grid ceiling from ~320 cubed to well
  // past 700 cubed on the same 4 GiB backing store.
  const layoutNeighborhoods = (gridCellsEnabled && !nbrTableDropped) ? neighborhoods : [];
  wasmLayout = computeMemoryLayout(
    cellAttrs, modelAttrsList, layoutNeighborhoods, indicatorsList,
    total, isAsync, boundaryTreatment,
    variegatedInputs,
    hasGlyphs,
    lookupTables,
    gridCellsEnabled,   // grid off ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ no colors/glyphs/order/skipped/attr-write regions
    // "Skip Isolated Empty Cells": MUST equal the compile side's
    // sparseSteppingEnabled(model) (enabled + sync + gridCells + no glyphs) or
    // the baked activeListOffset desyncs — layout-lockstep. sieConfig + hasGlyphs
    // are set from the init message BEFORE initGrid runs.
    !!sieConfig?.enabled && !isAsync && gridCellsEnabled && !agentsEnabled && !hasGlyphs,
    // WebGPU grid target (attrWriteAliased, decided in the init handler): the STEP
    // runs on the GPU, so reserve NO separate sync attr WRITE buffer — the write
    // side aliases the read side (the view loop below does the same aliasing).
    // Frees the ~9 B/cell double-buffer that keeps 600³ over the 4 GiB cap.
    attrWriteAliased,
  );
  // One page to spare, so that a rule edited during a run can fill some more lists.
  wasmMemory = new WebAssembly.Memory({ initial: Math.max(wasmLayout.pages, wasmMinPages) + 1 });
  const buf = wasmMemory.buffer;
  colorsDirty = gridCellsEnabled;   // fresh grid ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ ship colours on the next sendColors (never when the grid is off)

  // Constant boundary needs a sentinel cell at index `total` that neighbour
  // lookups for out-of-bounds positions point to. We always view total+1 cells
  // for constant boundary so the sentinel slot lives in wasmMemory (shared
  // with the WASM step), and total cells for torus.
  const viewLen = boundaryTreatment === 'torus' ? total : (total + 1);
  for (const attr of cellAttrs) {
    const dv = defaultValue(attr);
    const arrA = viewOver(attr.type, buf, wasmLayout.attrReadOffset[attr.id]!, viewLen);
    if (dv !== 0) arrA.fill(dv);
    attrsA[attr.id] = arrA;

    // Async OR the WebGPU grid target (attrWriteAliased): single buffer — read
    // and write share one view (the layout reserved no separate write region, so
    // attrWriteOffset[id] === attrReadOffset[id]). On WebGPU the sync STEP — the
    // one reader that needs a distinct write buffer — runs on the GPU; init /
    // gridInit / paint write final values, correct with write===read.
    if (isAsync || attrWriteAliased) {
      // Async: single buffer ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â both read and write point to the same view (same offset)
      attrsB[attr.id] = arrA;
    } else {
      const arrB = viewOver(attr.type, buf, wasmLayout.attrWriteOffset[attr.id]!, viewLen);
      if (dv !== 0) arrB.fill(dv);
      attrsB[attr.id] = arrB;
    }
  }

  readAttrs = attrsA;
  writeAttrs = (isAsync || attrWriteAliased) ? attrsA : attrsB;
  colors = new Uint8ClampedArray(buf, wasmLayout.colorsOffset, wasmLayout.colorsBytes);
  // Glyph buffer views ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â only when the layout reserved regions (i.e. the
  // model has at least one setCellGlyph node). Otherwise null, all readers
  // skip.
  if (wasmLayout.hasGlyphs) {
    glyphCodes = new Uint32Array(buf, wasmLayout.glyphCodesOffset, wasmLayout.glyphCodesBytes / 4);
    glyphColors = new Uint32Array(buf, wasmLayout.glyphColorsOffset, wasmLayout.glyphColorsBytes / 4);
  } else {
    glyphCodes = null;
    glyphColors = null;
  }
  setGeneration(0);

  // Variegated Cells ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â orientation views over wasmMemory. Same sentinel-aware
  // length as cell attrs. Sentinel cell at index `total` stays at 0 per spec
  // Ãƒâ€šÃ‚Â§6.3 (orientation boundary value is fixed at 0). In async mode the write
  // view aliases the read view (single shared buffer, mirrors cell-attr
  // async discipline).
  if (wasmLayout.variegatedEnabled) {
    const oLen = wasmLayout.orientationBytes / 4;
    orientationReadView = new Int32Array(buf, wasmLayout.orientationReadOffset, oLen);
    orientationReadView.fill(0);
    if (isAsync) {
      orientationWriteView = orientationReadView;
    } else {
      orientationWriteView = new Int32Array(buf, wasmLayout.orientationWriteOffset, oLen);
      orientationWriteView.fill(0);
    }
  } else {
    orientationReadView = null;
    orientationWriteView = null;
  }

  // The random number state moves into this memory, with the value it has.
  const [randomNow] = rngState;
  rngState = new Uint32Array(buf, wasmLayout.rngStateOffset, 1);
  rngState[0] = randomNow!;

  // Stop-event flag view ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â shared between JS step (writes via `_stopFlag[0]=idx`)
  // and WASM step (i32.store at stopFlagOffset). Reset to 0 on init.
  stopFlag = new Uint32Array(buf, wasmLayout.stopFlagOffset, 1);
  stopFlag[0] = 0;

  // L2 — Get Generation. An Int32Array VIEW over the cell memory cell every WASM
  // entry point loads from. Re-seeded here (a fresh memory) and refreshed by
  // `setGeneration` from then on, so it can never drift from `generation`.
  generationCellView = new Int32Array(buf, wasmLayout.generationOffset, 1);
  generationCellView[0] = generation;

  // Order array ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â view over memory in BOTH modes (offset is reserved either way).
  // Async mode populates it (sequential then maybe shuffled); sync mode leaves it 0.
  // Grid off ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ the regions are 0-sized (no async cell loop) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a total-length view
  // over them would throw RangeError.
  if (isAsync && gridCellsEnabled) {
    orderArray = new Int32Array(buf, wasmLayout.orderOffset, total);
    for (let i = 0; i < total; i++) orderArray[i] = i;
    // For cyclic scheme, shuffle once at init and reuse. C7 (P7): drawn from the
    // SHARED seeded stream so the fixed visit order is reproducible under
    // `setRngSeed`.
    if (asyncScheme === 'cyclic') {
      for (let i = total - 1; i > 0; i--) {
        const j = (nextRandom() * (i + 1)) | 0;
        const tmp = orderArray[i]!; orderArray[i] = orderArray[j]!; orderArray[j] = tmp;
      }
    }
    // Mark-Cell-Updated flag (async only). Cleared at the top of every step.
    skippedArray = new Uint8Array(buf, wasmLayout.skippedOffset, total);
  } else {
    orderArray = null;
    skippedArray = null;
  }
}

/** Constant boundary: write each attr's boundary value (falls back to default
 *  when unset) into the sentinel cell at index `total`. The +1 slot was already
 *  allocated in initGrid (see viewLen); set it in place (replacing the array
 *  would orphan the WASM module's view). Neighbour lookups for OOB positions
 *  read it — including WebGPU's inline WGSL, which reads the sentinel from the
 *  uploaded attrs. Shared by every buildNeighborIndices branch (full, compact,
 *  and the WebGPU dropped-table path). No-op for torus. */
function fillBoundarySentinel(): void {
  if (boundaryTreatment === 'torus') return;
  for (const attr of cellAttrs) {
    const bv = boundaryCellValue(attr);
    attrsA[attr.id]![total] = bv;
    if (attrsB[attr.id] !== attrsA[attr.id]) attrsB[attr.id]![total] = bv;
  }
}

/** ONE cell's neighbour indices for ONE neighbourhood, written into `out` at
 *  `outBase`. Extracted from `buildNeighborIndices`' inner loop so the boundary
 *  math has exactly ONE definition: the full per-cell table is this function run
 *  over every cell, and the Rule Trace's per-cell stand-in (`traceNbrRow`, used
 *  when the WebGPU target DROPPED the table) is this function run over one. A
 *  second copy of the torus-wrap / constant-sentinel rules is precisely the kind
 *  of silent 2D-vs-3D divergence this codebase keeps paying for.
 *
 *  3D Grid CA: the offset table gains a `layer` dimension and reads 3-tuple
 *  offsets when present. The STRIDE stays `coords.length` (=== coords3d.length
 *  for a 3D nbr) so every downstream `nIdx_<nbr>[idx*nSz+k]` consumer is
 *  byte-compatible and 3D-for-free. In 2D (depth===1, no coords3d) the inner
 *  arithmetic reduces to the historical `row*width+col` form. */
function computeCellNeighbours(
  nbr: NeighborhoodDef, cellIdx: number, out: Int32Array, outBase: number,
): void {
  const coords3d = nbr.coords3d;
  const nbrSize = coords3d ? coords3d.length : nbr.coords.length;
  const layer = depth > 1 ? Math.floor(cellIdx / (width * height)) : 0;
  const rem = cellIdx - layer * width * height;
  const row = Math.floor(rem / width);
  const col = rem - row * width;
  for (let n = 0; n < nbrSize; n++) {
    const c = coords3d ? coords3d[n]! : nbr.coords[n]!;
    const dr = c[0], dc = c[1], dl = (c as number[])[2] ?? 0;
    let nLayer = layer + dl;
    let nRow = row + dr;
    let nCol = col + dc;

    if (nLayer < 0 || nLayer >= depth || nRow < 0 || nRow >= height || nCol < 0 || nCol >= width) {
      if (boundaryTreatment === 'torus') {
        nLayer = ((nLayer % depth) + depth) % depth;
        nRow = ((nRow % height) + height) % height;
        nCol = ((nCol % width) + width) % width;
      } else {
        // Constant: typed arrays can't store -1, so `total` is the
        // sentinel (the +1 cell holds the boundary value).
        out[outBase + n] = total; // sentinel
        continue;
      }
    }

    out[outBase + n] = (nLayer * height + nRow) * width + nCol;
  }
}

function buildNeighborIndices(): void {
  nbrIndices = {};
  if (!wasmMemory || !wasmLayout) return;
  // WebGPU grid target with the FULL CPU table dropped for memory: the GPU
  // computes neighbours inline; no CPU fn indexes the table on this model. There
  // is nothing to build — just fill the constant-boundary sentinel (uploaded to
  // the GPU with the attrs) and return. nbrIndices stays {} so buildLoopArgs
  // pushes the `undefined` table arg, which the (guaranteed-non-indexing) CPU
  // init/gridInit/OM/inputColor functions never read.
  if (nbrTableDropped) { fillBoundarySentinel(); return; }
  const buf = wasmMemory.buffer;
  // "Skip Isolated Empty Cells" (inline-neighbour mode): the layout reserved
  // COMPACT per-neighbourhood tables — `size` PACKED NIs (packNI/packNI3), not
  // `total × size` per-cell indices. Fill them once; the JS emit decodes each
  // slot inline via the NI codec and the WASM emit via pushNiCellIdx — the
  // exact torus-wrap / constant-sentinel math the big loops below bake in.
  // This is what makes 300³ loadable: the big table was total×nSz×4 ≈ 2.8 GB.
  if (wasmLayout.sparseStepping) {
    const is3dGrid = depth > 1;
    for (const nbr of neighborhoods) {
      const coords3d = nbr.coords3d;
      const nbrSize = coords3d ? coords3d.length : nbr.coords.length;
      const packed = new Int32Array(buf, wasmLayout.nbrIndexOffset[nbr.id]!, nbrSize);
      for (let n = 0; n < nbrSize; n++) {
        const c = coords3d ? coords3d[n]! : nbr.coords[n]!;
        const dr = c[0]!, dc = c[1]!, dl = (c as number[])[2] ?? 0;
        packed[n] = is3dGrid ? packNI3(dr, dc, dl) : packNI(dr, dc);
      }
      nbrIndices[nbr.id] = packed;
    }
    fillBoundarySentinel();
    return;
  }
  for (const nbr of neighborhoods) {
    // 3D Grid CA: the offset table gains a `layer` dimension and reads 3-tuple
    // offsets when present. The STRIDE stays `coords.length` (=== coords3d.length
    // for a 3D nbr) so every downstream `nIdx_<nbr>[idx*nSz+k]` consumer is
    // byte-compatible and 3D-for-free. In 2D (depth===1, no coords3d) the inner
    // arithmetic reduces to the historical `row*width+col` form.
    const coords3d = nbr.coords3d;
    const nbrSize = coords3d ? coords3d.length : nbr.coords.length;
    // Index table is a view over wasmMemory at the layout offset ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â shared with WASM step.
    const indices = new Int32Array(buf, wasmLayout.nbrIndexOffset[nbr.id]!, total * nbrSize);

    for (let cellIdx = 0; cellIdx < total; cellIdx++) {
      computeCellNeighbours(nbr, cellIdx, indices, cellIdx * nbrSize);
    }

    nbrIndices[nbr.id] = indices;
  }

  fillBoundarySentinel();
}


// ---------------------------------------------------------------------------
// Step
// ---------------------------------------------------------------------------

let activeViewer = '';

/** RULE TRACE — a stand-in for a neighbour table the WebGPU grid target DROPPED.
 *
 *  ⚠ THE TRAP THIS SOLVES. Under the WebGPU grid the per-cell table is not built
 *  at all (`nbrTableDropped`): the GPU computes neighbours inline, and the drop
 *  predicate deliberately EXCLUDES the step — its CPU fallback is exactly what is
 *  being dropped. `buildLoopArgs` then pushes `undefined` for the table, which no
 *  engine path ever reads... but the trace build of the STEP does, and it threw
 *  `Cannot read properties of undefined` on the first neighbour read of every
 *  WebGPU model. Rebuilding the whole table (total × nSz × 4 bytes — the very
 *  thing the drop exists to avoid; 2.8 GB at 300³) is not an option, and a trace
 *  is ONE cell: this answers the traced cell's row from `computeCellNeighbours`
 *  (the same definition the full table is built from) and the constant-boundary
 *  sentinel `total` for anything else, so a read outside the traced row is a
 *  defined boundary value rather than a crash.
 *
 *  The result is array-LIKE, not an array: `traceRunner` wraps it as a shadow
 *  proxy like any other buffer (its duck-typed `isArrayLike` test is what makes
 *  that work), and writes to it are recorded and discarded exactly as they would
 *  be for the real table. */
function traceNbrRow(nbr: NeighborhoodDef, idx: number): ArrayLike<number> {
  const nbrSize = nbr.coords3d ? nbr.coords3d.length : nbr.coords.length;
  const row = new Int32Array(nbrSize);
  computeCellNeighbours(nbr, idx, row, 0);
  const base = idx * nbrSize;
  const len = total * nbrSize;
  return new Proxy({ length: len } as Record<string, unknown>, {
    get(t, prop) {
      if (typeof prop === 'string') {
        const k = +prop;
        if (Number.isInteger(k) && k >= 0) {
          const off = k - base;
          return (off >= 0 && off < nbrSize) ? row[off]! : total;
        }
      }
      return Reflect.get(t, prop);
    },
  }) as unknown as ArrayLike<number>;
}

/** Build args for the loop-wrapped step function (called once per step, not per cell)
 *
 *  `traceNbrIdx` is the RULE TRACE's only intrusion into the engine's arg
 *  builders: when the neighbour table was dropped (WebGPU grid) it substitutes
 *  that cell's row (see `traceNbrRow`). Absent — every engine call site — the
 *  args are byte-identical to before.
 *
 *  `visitOrder`: for the STEP, the one function that an asynchronous model declares with
 *  `order` and `_skipped`. Any other would take the order for its `_generation`. */
function buildLoopArgs(useActiveList: boolean = true, traceNbrIdx?: number, visitOrder = false): unknown[] {
  // 3D Grid CA: `depth` + `WH` follow W/H ONLY for a 3D grid (depth > 1),
  // matching the compiler's buildLoopParams (gated on is3dModel === dimension
  // 3d && gridDepth > 1, which is exactly depth > 1 here). 2D args byte-identical.
  const args: unknown[] = depth > 1 ? [total, width, height, depth, width * height] : [total, width, height];
  for (const attr of cellAttrs) args.push(readAttrs[attr.id]);
  for (const attr of cellAttrs) args.push(writeAttrs[attr.id]);
  for (const nbr of neighborhoods) {
    args.push(traceNbrIdx !== undefined && !nbrIndices[nbr.id] ? traceNbrRow(nbr, traceNbrIdx) : nbrIndices[nbr.id]);
    args.push(nbr.coords3d ? nbr.coords3d.length : nbr.coords.length);
  }
  args.push(cachedModelAttrs, colors, activeViewer, cachedIndicators, linkedResults, rngState, stopFlag);
  // Glyph buffers ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â always present in the param list to keep arity stable;
  // empty Uint32Arrays when the model has no glyphs (compiled writes never
  // execute in that case because no setCellGlyph node was compiled).
  args.push(glyphCodes ?? GLYPH_NOOP_CODES, glyphColors ?? GLYPH_NOOP_COLORS);
  // Variegated Cells: orientation arrays + face-pattern lookup + interaction
  // tables, in the same order the JS compiler emits its param list.
  if (variegated || hasLookupTables) {
    args.push(orientationReadView, orientationWriteView, facePatternLookup, cachedInteractionTables);
  }
  if (updateMode === 'asynchronous' && orderArray && visitOrder) {
    args.push(orderArray);
    // `_skipped` is the same shape as orderArray (length=total) so the JS step
    // emit's `if (_skipped[idx] !== 0) continue;` works directly. WASM ignores
    // this arg (it reads via `i32.load8_u` at the baked-in offset).
    args.push(skippedArray);
  }
  // "Skip Isolated Empty Cells": the active-cell list + count. Appended LAST,
  // mirroring compile.ts buildLoopParams (gated on the SAME sieParamsPresent =
  // enabled + sync + gridCells). A null list makes the fn run the full loop —
  // used when the config didn't resolve AND for forced-full colour passes
  // (`useActiveList` false: paint / reset / model-attr / viewer events).
  if (sieParamsPresent) {
    const useList = useActiveList && activeSet !== null;
    args.push(useList ? activeSet!.list : null);
    args.push(useList ? activeSet!.count : 0);
  }
  // L2 — Get Generation, pushed UNCONDITIONALLY (compile.ts declares the param
  // only when the graph reads it). Params ≤ args is the safe direction: an extra
  // trailing arg is ignored, a missing param would read `undefined`.
  args.push(generation);
  return args;
}

/** Build args for a per-cell function (InputColor) */
function buildCellArgs(idx: number, traceNbrIdx?: number): unknown[] {
  // 3D Grid CA: D + WH only for a 3D grid (mirrors buildCellParams). 2D byte-identical.
  const args: unknown[] = depth > 1 ? [idx, total, width, height, depth, width * height] : [idx, total, width, height];
  for (const attr of cellAttrs) args.push(readAttrs[attr.id]);
  for (const attr of cellAttrs) args.push(writeAttrs[attr.id]);
  for (const nbr of neighborhoods) {
    args.push(traceNbrIdx !== undefined && !nbrIndices[nbr.id] ? traceNbrRow(nbr, traceNbrIdx) : nbrIndices[nbr.id]);
    args.push(nbr.coords3d ? nbr.coords3d.length : nbr.coords.length);
  }
  args.push(cachedModelAttrs, colors, activeViewer, cachedIndicators, linkedResults, rngState, stopFlag);
  // Glyph buffers ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â always present in the param list to keep arity stable;
  // empty Uint32Arrays when the model has no glyphs (compiled writes never
  // execute in that case because no setCellGlyph node was compiled).
  args.push(glyphCodes ?? GLYPH_NOOP_CODES, glyphColors ?? GLYPH_NOOP_COLORS);
  if (variegated || hasLookupTables) {
    args.push(orientationReadView, orientationWriteView, facePatternLookup, cachedInteractionTables);
  }
  args.push(generation);   // L2 — see buildLoopArgs
  return args;
}

/** Instantiate WASM bytes (compiled on main thread) against the current memory.
 *  Splits the resulting exports into wasmStepFn / wasmInputColorFns / wasmOutputMappingFns. */
function tryInstantiateWasmModule(bytes: Uint8Array | undefined, exportNames: string[] | undefined, minPages = 1): void {
  wasmStepFn = null;
  wasmInputColorFns = {};
  wasmOutputMappingFns = {};
  wasmInitFn = null;
  if (!bytes || bytes.length === 0 || !wasmMemory) return;
  if (minPages * 65536 > wasmMemory.buffer.byteLength) {
    postFallback('[wasm] the edited rule fills more lists than this run has room for. It runs on JS until you press Recompile.');
    return;
  }
  const names = exportNames ?? [];
  instantiateWasmModule({ bytes, minMemoryPages: 1, viewerIds: {}, exports: names }, wasmMemory).then(
    inst => {
      const stepExp = inst.exports['step'];
      if (typeof stepExp === 'function') wasmStepFn = stepExp as (t: number) => void;
      const initExp = inst.exports['init'];
      if (typeof initExp === 'function') wasmInitFn = initExp as (t: number) => void;
      for (const [name, fn] of Object.entries(inst.exports)) {
        if (name === 'step' || name === 'init') continue;
        if (name.startsWith('inputColor_')) {
          const sanitised = name.slice('inputColor_'.length);
          wasmInputColorFns[sanitised] = fn as (idx: number, ...channels: number[]) => void;
        } else if (name.startsWith('outputMapping_')) {
          const sanitised = name.slice('outputMapping_'.length);
          wasmOutputMappingFns[sanitised] = fn as (t: number) => void;
        }
      }
    },
    err => {
      wasmStepFn = null;
      wasmInputColorFns = {};
      wasmOutputMappingFns = {};
      wasmInitFn = null;
      postFallback('[wasm] instantiate failed: ' + (err?.message || err));
    },
  );
}

/** True iff GPU buffers are the source of truth (attrs may be stale on CPU).
 *  Flipped on by runStepWebGPU; flipped off by any code path that uploads
 *  CPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ GPU (mutation handlers in step 6) or readback handlers that sync
 *  GPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU (step 7 save state, step 14 linked indicators). */
let gpuOwnsAttrs = false;

/** Pull GPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU iff the GPU is currently authoritative. Use before any code
 *  path that READS the CPU `readAttrs` mirror for outgoing data (clipboard,
 *  save state, JS-mode color pass, etc) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise the read returns stale
 *  pre-evolution data after Play under WebGPU. The `getState` and `paint`
 *  handlers were the only ones that did this manually; this helper makes the
 *  invariant uniform for all readers. */
async function ensureCpuAttrsFresh(): Promise<void> {
  if (!useWebGPU || !webgpuRuntime?.stepReady || !gpuOwnsAttrs) return;
  await readbackAttrs(webgpuRuntime, readAttrs);
  gpuOwnsAttrs = false;
}

// --- L1 worker-side voxel render (3D grids on the WebGPU target) -------------
/** True once the main thread's OffscreenCanvas is wired into the voxel pipelines.
 *  DERIVED from the runtime rather than mirrored in a module flag ON PURPOSE: the
 *  pipelines die with the runtime (destroyWebGPURuntime → destroyVoxelRender), and
 *  a rebuilt runtime starts with `voxelRender === false`, so every teardown /
 *  rebuild path resets this for free — the "a REBUILT runtime must reset its
 *  flags" trap cannot bite. The main thread re-attaches on the next
 *  `useWebGPUStatus` that reports `voxelRender: false`. */
function voxelRenderOn(): boolean { return !!webgpuRuntime?.voxelRender; }
/** While ON the worker reads the colours back each frame and ships them, so gl3d
 *  can render the frame + resolve its pick FBO (interaction / recording / pause).
 *  While OFF the voxel render owns the display and NOTHING crosses the wire.
 *  Default ON so behaviour is unchanged until SimulatorView opts in. */
let gridUiSync = true;
/** The last camera/lighting/clip uniform (re-applied on attach / refocus). */
let gridRenderView: VoxelRenderView | null = null;
/** The last scene-wireframe viz toggles (mirrors gl3d's Viz3D axes/grid/bounds),
 *  re-applied on attach / refocus so a display re-attach keeps the overlays. */
let gridViz3d: { axes: boolean; grid: boolean; bounds: boolean } = { axes: false, grid: false, bounds: false };
/** The last brush interaction plane (null = the toggle is off), re-applied
 *  alongside `gridViz3d` — the worker draws it depth-tested against the cubes. */
let gridPlane3d: { axis: 'x' | 'y' | 'z'; pos: number } | null = null;
/** DEV probe (reported by `__voxelReadback`): how many frames the worker has
 *  presented into the transferred voxel canvas. The regression this guards is
 *  "the display froze because nothing presented" — see voxelDisplayLive(). */
let voxelPresentCount = 0;

/** True when the GPU owns the display and the CPU `colours` mirror is therefore
 *  intentionally NOT refreshed this frame — 2D direct render (the historical
 *  `rt.directRender` term) OR the 3D voxel render in free mode. One predicate so
 *  `finalizeStepWebGPU`'s readback and `sendColors`' ship decision can't drift.
 *  NB the CPU **attrs** mirror keeps its existing, separate one-shot mechanism
 *  (`gpuOwnsAttrs` / `ensureCpuAttrsFresh`) — L1 adds no second staleness flag. */
function gridDisplayOwnedByGpu(): boolean {
  return !!webgpuRuntime?.directRender || (voxelRenderOn() && !gridUiSync);
}

/** True when the worker-presented voxel canvas IS the live display (free mode).
 *  DELIBERATELY NARROWER than gridDisplayOwnedByGpu(): 2D direct render also owns
 *  the display, but its OffscreenCanvas is a PLACEHOLDER the main thread has to
 *  `drawImage` into the visible canvas, so it can only ever refresh as often as
 *  the main thread draws (and the unlimited-gens fast path deliberately doesn't).
 *  The voxel canvas is a real DOM canvas the BROWSER composites, so a worker-side
 *  present alone changes what the user sees — which is why it, and only it, must
 *  keep refreshing even when the main thread asked to skip the colour pass. */
function voxelDisplayLive(): boolean { return voxelRenderOn() && !gridUiSync; }

/** True when the CPU `colours` mirror is (or may be) STALE because the GPU owns
 *  the grid display and the per-step readback was therefore skipped. A strict
 *  SUPERSET of gridDisplayOwnedByGpu(): the E2 single-canvas composite also
 *  suppresses the readback (its grid layer samples `colorsBuf` straight on the
 *  GPU) yet is NOT a "direct render" — `webgpuRuntime.directRender` is false for
 *  an agent model, because the grid canvas attach is gated on !agentModel.
 *  Every CPU consumer of the colours (a capture, a one-shot snapshot) must force
 *  a readback when this is true, or it renders from a mirror thousands of
 *  generations old — the "the GIF records the agents but not the grid" bug. */
function gridColorsMirrorStale(): boolean {
  return !!useWebGPU && !!webgpuRuntime?.stepReady && (gridDisplayOwnedByGpu() || agentCompositeActive);
}

/** Re-present the voxel frame from the live GPU colours buffer. Called from every
 *  path that refreshes colours (step-batch tail, mutation tails, colour pass,
 *  camera, attach, refresh). No-op unless the voxel render is wired up. */
function presentVoxelsIfActive(): void {
  const rt = webgpuRuntime;
  if (!rt || !rt.voxelRender) return;
  try { presentVoxels(rt); voxelPresentCount++; }
  catch (e) {
    destroyVoxelRender(rt);   // clears rt.voxelRender → voxelRenderOn() goes false
    self.postMessage({ type: 'error', message: '[webgpu] voxel present failed: ' + ((e instanceof Error) ? e.message : String(e)) });
    self.postMessage({ type: 'voxelRenderStatus', active: false });
  }
}

/** Parse an attribute's `defaultValue` string into the numeric storage value.
 *  Mirrors attrValueLiteralJS but evaluates to a JS number. */
function parseAttrValue(attr: AttrDef, valueStr: string | undefined): number {
  const raw = valueStr ?? attr.defaultValue ?? '';
  switch (attr.type) {
    case 'bool': return raw === 'true' || raw === '1' ? 1 : 0;
    case 'integer':
    case 'tag':
    case 'neighborIndex': {
      const n = parseInt(raw, 10);
      return Number.isFinite(n) ? n : 0;
    }
    case 'float': {
      const n = parseFloat(raw);
      return Number.isFinite(n) ? n : 0;
    }
    default: return 0;
  }
}

/** `subAttrInfo` over the worker's own list: an AttrDef has every field it reads. */
function subInfoOf(attr: AttrDef | undefined, list = cellAttrs): ReturnType<typeof subAttrInfo> {
  return subAttrInfo(attr as unknown as Attribute | undefined, { attributes: list as unknown as Attribute[] });
}

/** Tests whether cell `i` has the sub-attribute (every parent of its chain matches).
 *  Null when every cell has it. */
function cellHasAttr(attr: AttrDef | undefined): ((i: number) => boolean) | null {
  return hasAttrIn(attr, cellAttrs, readAttrs);
}

/** The same for any list of attributes and what its entities hold. */
function hasAttrIn(attr: AttrDef | undefined, list: AttrDef[], held: Record<string, ArrayLike<number>>): ((i: number) => boolean) | null {
  const parents = subInfoOf(attr, list)?.owners.flatMap(o => {
    const values = held[o.parent.id];
    return values ? [{ values, allowed: new Set(o.values) }] : [];
  });
  if (!parents?.length) return null;
  const { values, allowed } = parents[0]!;
  if (parents.length === 1) return i => allowed.has(values[i]!);
  return i => parents.every(p => p.allowed.has(p.values[i]!));
}

/** Async-mode pre-scrub: for every sub-attribute, set storage to `defaultValue`
 *  at cells that do not have it. Runs once per
 *  step before the cell loop; matches the sync-mode per-cell conditional copy
 *  semantics for non-matching cells. No-op when no sub-attributes exist. */
function applySubAttributeAsyncScrub(): void {
  // Any order of the attributes will do: `cellHasAttr` tests the whole chain, so what an
  // absent parent holds, before or after its own reset, makes no difference.
  for (const attr of cellAttrs) {
    const has = cellHasAttr(attr);
    const values = readAttrs[attr.id] as unknown as { [k: number]: number } | undefined;
    if (!has || !values) continue;
    const defaultV = parseAttrValue(attr, attr.defaultValue);
    for (let i = 0; i < total; i++) if (!has(i)) values[i] = defaultV;
  }
}

/** The linked indicators that add up over the generations. Spatial ones never do: they are a
 *  live snapshot of the board. */
const addsUp = (def: { accumulationMode: string; xAxis?: string }): boolean =>
  def.accumulationMode === 'accumulated' && !['rows', 'columns', 'layers'].includes(def.xAxis ?? '');

/** After a generation, once: `linkedResults` holds its counts; add them to the sums. */
function accumulateLinked(): void {
  for (const def of linkedDefs) {
    const cur = linkedResults[def.id];
    if (addsUp(def)) addToSum(def.id, cur as number | Record<string, number> | undefined);
  }
  showLinkedSums();
}

function addToSum(id: string, counts: number | Record<string, number> | undefined): void {
  if (counts === undefined) return;
  if (typeof counts === 'number') { linkedAccumulators[id] = ((linkedAccumulators[id] as number) || 0) + counts; return; }
  const sum = { ...linkedAccumulators[id] as Record<string, number> | undefined };
  for (const [k, v] of Object.entries(counts)) sum[k] = (sum[k] || 0) + v;
  linkedAccumulators[id] = sum;
}

/** The sums are what an accumulated indicator shows, not the counts of the board. */
function showLinkedSums(): void {
  for (const def of linkedDefs) {
    if (!addsUp(def)) continue;
    const sum = linkedAccumulators[def.id];
    if (sum === undefined) delete linkedResults[def.id]; else linkedResults[def.id] = sum;
  }
}

/** Once: only the card can run these cells, and there is none. */
function reportCellsNeedCard(): void {
  if (webgpuGridFailed && !nbrTableDroppedErrorPosted) {
    nbrTableDroppedErrorPosted = true;
    self.postMessage({
      type: 'error',
      message: 'The cells stand still: they are set up to run on WebGPU, and it did not start. Press Recompile to try again, or choose WebAssembly as the Engine (Properties › Execution). A smaller grid may also help.',
    });
  }
}

/** The one call of the compiled step; the loop over the cells is inside it. `everyCell`: also
 *  those that "Skip Isolated Empty Cells" leaves out. */
function callCellStep(callWasm: boolean, everyCell = false): void {
  if (callWasm) {
    // Attributes and colours live in the imported memory, at offsets that the module knows.
    // "Skip Isolated Empty Cells": a sparse module's step is (total, activeCount)
    // — activeCount >= 0 iterates the active-list region, -1 runs the full loop
    // (mirrors the JS `if (_activeList)`). The list itself is already in wasm
    // memory (ActiveSet.list is a view over layout.activeListOffset).
    if (sieParamsPresent) (wasmStepFn as (t: number, c: number) => void)(total, activeSet && !everyCell ? activeSet.count : -1);
    else (wasmStepFn as (t: number) => void)(total);
  } else {
    stepFn!(...buildLoopArgs(!everyCell, undefined, true));
  }
}

/** WASM reads the cells at one fixed place: put them there if a JS step left them in the other buffer. */
function cellsWhereWasmReads(): void {
  if (updateMode === 'asynchronous' || readAttrs === attrsA) return;
  for (const attr of cellAttrs) (attrsA[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
  readAttrs = attrsA;
  writeAttrs = attrsB;
}

/** Before an asynchronous step: the visiting order and what lasts for one step. */
function prepareAsyncStep(): void {
  // Async mode: shuffle/populate order array before each step.
  // C7 (P7): both schemes draw from the SHARED seeded stream (nextRandom), taken
  // HERE - before the step function runs, JS or WASM, which goes on from there. Without this an ASYNCHRONOUS
  // model could never reproduce, seed or no seed.
  if (!orderArray) return;
  if (asyncScheme === 'random-order') {
    // Fisher-Yates shuffle ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â every cell updates exactly once in random order
    for (let i = total - 1; i > 0; i--) {
      const j = (nextRandom() * (i + 1)) | 0;
      const tmp = orderArray[i]!; orderArray[i] = orderArray[j]!; orderArray[j] = tmp;
    }
  } else if (asyncScheme === 'random-independent') {
    // N=total random picks with replacement
    for (let i = 0; i < total; i++) {
      orderArray[i] = (nextRandom() * total) | 0;
    }
  }
  // 'cyclic': orderArray stays as shuffled at init ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no per-step work

  // Mark-Cell-Updated flag is per-step transient: every cell starts the
  // generation eligible for update. JS step reads `_skipped[idx]` at the
  // top of each iteration; WASM step reads via `i32.load8_u` at the same
  // offset. Either way, clearing the byte view here lets the compiled code
  // see a fresh 0 at the start of every step.
  if (skippedArray) skippedArray.fill(0);

  // Sub-attribute pre-scrub (async mode only): the cell loop uses a single
  // buffer, so the JS/WASM emit can't insert a "w = match ? r : default"
  // copy at the top of each cell. Instead, scrub non-matching cells to
  // defaultValue once per step before the cell loop runs. Sync mode does
  // this inline via the per-cell copy emit (see compile.ts / wasm/compile.ts).
  applySubAttributeAsyncScrub();
}

/** Colours for a viewer that only the STEP colours (Set Color Viewer in the Generation Step, no
 *  Output Mapping): the step runs, and everything but the colours is put back. No generation
 *  passes, no event is due, and the next step makes what it would have made without this. */
function paintByStep(): void {
  if (!gridCellsEnabled) return;
  if (nbrTableDropped || attrWriteAliased) { reportCellsNeedCard(); return; }
  measureForRules();
  const callWasm = useWasm && wasmStepFn !== null;
  const isAsync = updateMode === 'asynchronous';
  if (callWasm) cellsWhereWasmReads();
  const counts = linkedResults, values = cachedIndicators.slice(), [random] = rngState, [stop] = stopFlag;
  const order = isAsync ? orderArray?.slice() : null;
  const cells = isAsync ? cellAttrs.map(a => (readAttrs[a.id] as Uint8Array).slice()) : null;
  const orientations = isAsync ? orientationReadView?.slice() : null;
  linkedResults = {};
  glyphCodes?.fill(0);
  glyphColors?.fill(0);
  for (const i of standalonePerGenIdx) cachedIndicators[i] = standaloneDefaults[i]!;
  if (isAsync) prepareAsyncStep();
  colorsDirty = true;
  callCellStep(callWasm, true);
  linkedResults = counts;
  cachedIndicators.set(values);
  rngState[0] = random!;
  stopFlag[0] = stop!;
  if (order) orderArray!.set(order);
  // A synchronous step wrote the buffer that the next one fills; a step that skips cells
  // relies on both being alike in those.
  cellAttrs.forEach((a, k) => ((isAsync ? readAttrs : writeAttrs)[a.id] as Uint8Array).set(cells ? cells[k]! : readAttrs[a.id] as Uint8Array));
  if (orientations) orientationReadView!.set(orientations);
  else if (orientationReadView && orientationWriteView) orientationWriteView.set(orientationReadView);
}

/** `deferIndicatorScan` — set by the step-batch loops: with no 'accumulated'
 *  linked indicator (and no incremental path), the O(total) indicator scan can
 *  run ONCE at the batch tail instead of per generation (per-gen values are
 *  never observed: the stepped message, end conditions, and the Overseer all
 *  read once per batch). runStep marks `indicatorScanPending`; the batch loop
 *  finalizes after the loop (covers early stop-event breaks too). */
function runStep(deferIndicatorScan: boolean = false): void {
  // Agents-only defence: the batch loops already gate on gridCellsEnabled, but
  // mutation-handler tails (`else if (stepFn) runStep()`) can still reach here ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
  // an empty cell step over a huge agent world would be a multi-second stall.
  if (!gridCellsEnabled) return;
  beginGeneration();
  colorsDirty = true;   // the step (or its colour writes) may rewrite `colors`
  // Wave 3: triple branch ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â WebGPU > WASM > JS. WebGPU only takes the
  // dispatch when the runtime has finished its async buffer + pipeline setup.
  if (useWebGPU && webgpuRuntime?.stepReady) {
    runStepWebGPU();
    return;
  }
  // WebGPU-target model whose FULL neighbour table AND/OR its separate sync attr
  // WRITE buffer were dropped for memory (nbrTableDropped / attrWriteAliased):
  // the JS/WASM step indexes the neighbour table and read-modify-writes across a
  // distinct write buffer, so it CANNOT run on the CPU. Steps advance on the GPU.
  // While the runtime is still initializing this is a transient no-op (steps
  // resume once it's ready); on a genuine WebGPU failure surface a one-time clear
  // error — a dropped-resource model can't fall back to the CPU step (a grid too
  // large for the GPU is too large for JS/WASM anyway).
  if (nbrTableDropped || attrWriteAliased) {
    reportCellsNeedCard();
    return;
  }
  // If the previous step ran on GPU, attrs on CPU are stale. Pull them back
  // before falling through to a JS/WASM step so we don't run on prev-prev gen.
  // (In practice this only fires when the user toggles target mid-run, which
  // already triggers a full reinit ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â but the guard is cheap and defensive.)
  if (gpuOwnsAttrs && webgpuRuntime?.stepReady) {
    // Synchronous-style fallback: just clear the flag ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â actual readback happens
    // in step 7's getState path. The first JS/WASM step after a target switch
    // may operate on stale data; documented limitation.
    gpuOwnsAttrs = false;
  }
  const callWasm = useWasm && wasmStepFn !== null;
  const isSync = updateMode !== 'asynchronous';

  // Clear the stop-event flag before the step runs ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise a stop that
  // fired during an internal runStep call (reset/paint visualisation)
  // would persist and falsely pause the user's next Play.
  if (stopFlag) stopFlag[0] = 0;

  // Clear glyph buffers ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â matches runColorPass behaviour. If the model uses
  // setCellGlyph in step (no output mapping) the step-side writes are the
  // only source; if both step and an output mapping write glyphs, the
  // mapping's clear+write happens after this and wins (same semantics as
  // colour writes via SetColorViewer).
  if (glyphCodes) glyphCodes.fill(0);
  if (glyphColors) glyphColors.fill(0);

  // Reset per-generation standalone indicators to defaults (`beginGeneration` did it for
  // those that periodic events or agents change)
  if (standalonePerGenIdx.length > 0) {
    for (const i of standalonePerGenIdx) cachedIndicators[i] = standaloneDefaults[i]!;
  }

  // Clear linked results (compiled step function will populate them)
  if (linkedDefs.length > 0) linkedResults = {};

  // Pre-step (WASM, sync mode): WASM uses baked-in attrReadOffset/attrWriteOffset
  // so it must always read from attrsA. JS-mode swap may have left readAttrs
  // pointing at attrsB ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â sync the latest data back into attrsA before running.
  if (callWasm) cellsWhereWasmReads();

  if (updateMode === 'asynchronous') prepareAsyncStep();

  callCellStep(callWasm);

  // "Skip Isolated Empty Cells": update the active set from this step's
  // empty<->non-empty transitions BEFORE the buffer swap — readAttrs is the
  // pre-step state, writeAttrs the post-step state (on WASM sync too: the
  // pre-step normalization pinned readAttrs=attrsA and WASM wrote attrsB; the
  // w->r bulk copy below hasn't run yet). Only ACTIVE cells were stepped, so
  // only they can transition; a snapshot of the pre-step count means
  // newly-activated cells (appended) are processed NEXT step.
  if (isSync && activeSet && sieParamsPresent) {
    const as = activeSet;
    const rArr = readAttrs[sieEmptyAttrId] as unknown as { [i: number]: number } | undefined;
    const wArr = writeAttrs[sieEmptyAttrId] as unknown as { [i: number]: number } | undefined;
    if (rArr && wArr) {
      const ev = as.emptyVal, n = as.count, list = as.list;
      // Incremental linked indicators: gather each def's r/w views once, then
      // update the aggregates from the SAME O(active) pass (only active cells
      // can change — the sparse invariant that makes this exact).
      const incr = sieIncrementalActive && sieLinkedBaselineValid;
      const incrDefs: Array<{ r: { [i: number]: number }; w: { [i: number]: number }; m: Map<number, number> | null; totalId: string | null }> = [];
      if (incr) {
        for (const def of linkedDefs) {
          const r = readAttrs[def.attrId ?? ''] as unknown as { [i: number]: number } | undefined;
          const wv = writeAttrs[def.attrId ?? ''] as unknown as { [i: number]: number } | undefined;
          if (!r || !wv) { sieLinkedBaselineValid = false; break; }
          incrDefs.push(def.aggregation === 'total'
            ? { r, w: wv, m: null, totalId: def.id }
            : { r, w: wv, m: sieLinkedFreq.get(def.id) ?? null, totalId: null });
        }
      }
      const doIncr = incr && sieLinkedBaselineValid;
      for (let i = 0; i < n; i++) {
        const idx = list[i]!;
        const wasEmpty = rArr[idx] === ev;
        const isEmptyNow = wArr[idx] === ev;
        if (wasEmpty !== isEmptyNow) applyTransition(as, idx, wasEmpty, isEmptyNow);
        if (doIncr) {
          for (let d = 0; d < incrDefs.length; d++) {
            const e = incrDefs[d]!;
            const o = e.r[idx] ?? 0, nv = e.w[idx] ?? 0;
            if (o !== nv) {
              if (e.m) { e.m.set(o, (e.m.get(o) ?? 0) - 1); e.m.set(nv, (e.m.get(nv) ?? 0) + 1); }
              else if (e.totalId !== null) sieLinkedTotal.set(e.totalId, (sieLinkedTotal.get(e.totalId) ?? 0) + nv - o);
            }
          }
        }
      }
      if (as.staleCount > (as.count >> 2) + 64) {
        // Compaction removes just-emptied cells from the list BEFORE the batch
        // colour pass could repaint them — force that pass to run full once.
        compactActiveSet(as);
        sieColorDirtyAll = true;
      }
    }
  }

  // Post-step buffer management (sync mode only ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â async uses single buffer).
  // Done BEFORE the linked-indicator compute below: on WASM-sync the wÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢r copy
  // must land first so readAttrs holds the JUST-COMPUTED generation (it
  // otherwise held gen N-1, lagging the JS embed which reads the write buffer).
  if (isSync) {
    if (callWasm) {
      // WASM wrote new gen to attrWriteOffset (= attrsB). Bulk-copy w ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ r so
      // the next step (whichever mode) sees the new gen at readAttrs = attrsA.
      // We cannot use the JS ref-swap trick because WASM's offsets are baked.
      for (const attr of cellAttrs) {
        (attrsA[attr.id] as Uint8Array).set(attrsB[attr.id] as Uint8Array);
      }
      // Refs stay canonical (readAttrs = attrsA, writeAttrs = attrsB).
    } else {
      // JS step uses positional r/w args so ref swap suffices (no copy).
      const tmp = readAttrs;
      readAttrs = writeAttrs;
      writeAttrs = tmp;
    }
    // Variegated Cells: orientation views live at fixed offsets in wasmMemory,
    // so a JS-style ref swap can't bring writes into the read view. Same
    // problem on WASM ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the read/write offsets are baked. Bulk-copy w ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ r so
    // the next step (and the output mapping) sees the new orientations.
    if (orientationReadView && orientationWriteView && orientationReadView !== orientationWriteView) {
      orientationReadView.set(orientationWriteView);
    }
  }

  // WASM step doesn't emit the per-loop linked-indicator aggregation the JS step
  // does (the JS embed reads the write buffer = the new gen). Compute it from the
  // shared buffer AFTER the wÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢r copy above, so readAttrs holds the new generation
  // on both sync (post-copy) and async (single buffer) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â matching the JS embed.
  // (Was previously computed before the copy ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ read gen N-1 in WASM sync mode.)
  // "Skip Isolated Empty Cells" (sieParamsPresent): the sparse JS step also omits
  // the embedded linked aggregation (it would only see ACTIVE cells) — the full
  // grid scan below aggregates ALL cells, matching the non-sparse embed.
  const sieIncrReady = sieIncrementalActive && sieLinkedBaselineValid;
  // Defer only when the WORKER owns the scan (WASM target / sparse JS): the
  // plain JS target embeds the aggregation in the compiled loop, so deferring
  // there would just add a redundant batch-tail scan on top of the embed.
  const deferScan = deferIndicatorScan && !linkedHasAccumulated && !sieIncrReady
    && (callWasm || sieParamsPresent) && linkedDefs.length > 0;
  if (deferScan) {
    indicatorScanPending = true;   // batch tail runs the scan + spatial once
  } else if ((callWasm || sieParamsPresent) && linkedDefs.length > 0) {
    if (sieIncrReady) emitSieLinkedResults();
    else computeLinkedIndicatorsFromBuffer();
  }

  // Runs AFTER the compute above so it accumulates the new generation's values.
  if (!deferScan) accumulateLinked();
  // Spatial indicators (chromatogram): recompute the live per-position histogram
  // from the post-step buffer. readAttrs now holds the just-computed generation
  // on JS (ref-swap above) AND on WASM (wÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢r bulk copy above) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the same buffer
  // a later getState reads, so the verification parity check holds. Independent
  // of the generation-axis linked path; written here (after accumulation) so it
  // is always a fresh per-step snapshot.
  if (hasSpatialIndicators && !deferScan) computeSpatialIndicators();
  advanceGeneration();
}

/**
 * Wave 3 step path. The compiled WGSL step shader runs on the GPU; attrs stay
 * GPU-resident across many steps (the headline win ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no per-step CPU readback).
 *
 * Per-step sequence:
 *   1. Reset standalone-per-generation indicator slots on CPU mirror.
 *   2. Reset stopFlag in control buffer.
 *   3. Reset standalone-per-generation indicator atomic words on GPU.
 *   4. Dispatch the step compute pipeline.
 *
 * runColorPassWebGPU() runs separately (called by the existing color-pass tail
 * in mutation handlers + the step message handler). It dispatches the active
 * viewer's outputMapping pipeline.
 *
 * `finalizeStepWebGPU()` is the async tail: reads back colors / indicators /
 * stopFlag and populates the CPU-side mirrors so sendColors / stop event /
 * indicator UI all see live GPU state.
 */
function runStepWebGPU(): void {
  if (!webgpuRuntime || !webgpuRuntime.stepReady) return;
  beginGeneration();
  giveIndicatorsToCard();
  if (standalonePerGenIdx.length > 0) {
    for (const i of standalonePerGenIdx) cachedIndicators[i] = standaloneDefaults[i]!;
  }
  if (linkedDefs.length > 0) linkedResults = {};
  // GPU-side: clear stop flag + reset per-gen indicator slots so atomics start
  // from defaults each step. Skip the stopFlag reset when the model has no
  // stopEvent nodes (the flag never moves off zero) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â saves a tiny queue
  // submission per step but more importantly avoids an unnecessary buffer
  // touch in the per-step hot path.
  if (stopMessages.length > 0) resetStopFlag(webgpuRuntime);
  if (standalonePerGenIdx.length > 0) {
    // Per-step partial upload: only the per-generation slots need to be
    // re-seeded with their defaults. Accumulated standalone slots and linked
    // slots (which run as atomics on GPU) must NOT be touched mid-run.
    const vals: Record<string, number> = {};
    for (const i of standalonePerGenIdx) {
      const id = webgpuRuntime.layout.indicatorIds[i];
      if (id !== undefined) vals[id] = standaloneDefaults[i]!;
    }
    uploadIndicatorsAt(webgpuRuntime, standalonePerGenIdx, vals, isIntEncodedIndicator);
  }
  // Zero the GPU glyph buffers each step so per-cell setCellGlyph writes
  // can treat codepoint 0 as "no glyph". Matches the CPU runStep behaviour.
  if (webgpuRuntime.layout.hasGlyphs) clearGlyphBuffersWebGPU(webgpuRuntime);
  dispatchStep(webgpuRuntime);
  gpuOwnsAttrs = true;
  advanceGeneration();
}

/** Dispatch the active viewer's outputMapping pipeline (writes to colors).
 *  Returns false when the active mapping has no compiled pipeline (no graph).
 *
 *  P7 direct render: when the canvas was transferred at init time, also
 *  dispatch the present pipeline so the OffscreenCanvas's frame mirrors the
 *  colors buffer. The canvas auto-presents to the visible DOM canvas on the
 *  main thread ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no readback or postMessage needed for display. */
function runColorPassWebGPU(opts: { skipReductions?: boolean } = {}): boolean {
  if (!webgpuRuntime || !webgpuRuntime.stepReady) return false;
  // Glyphs: clear before the colour pass so the OM shader's per-cell writes
  // see codepoint-0 sentinels everywhere. Mirrors the CPU runColorPass path.
  if (webgpuRuntime.layout.hasGlyphs) clearGlyphBuffersWebGPU(webgpuRuntime);
  // P6 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â combined color-pass + present in one encoder + submit. Saves a
  // driver round-trip per frame compared to dispatching them separately.
  // When direct render is on but the active viewer has no Output Mapping
  // graph (e.g. MNCA "Case Colored" / "Decorated Trace"), the present pass
  // still runs and pushes whatever the step shader wrote via
  // SetColorViewer-in-step.
  const ok = dispatchColorPassAndPresent(webgpuRuntime, activeViewer);
  // L1 (3D): the colours buffer just changed — re-run the voxel compaction +
  // indirect draw so the transferred canvas shows the new frame. This is the ONE
  // hook that covers the step-batch tail, mutation tails and the colour-pass
  // message, because every colour refresh routes through here.
  presentVoxelsIfActive();
  // O5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â refresh the watched-linked-indicator histograms on GPU. Cheap (a
  // handful of u32 atomics per cell) and the result rides the same
  // batched mapAsync as colors/indicators/stopFlag in the next finalize.
  // `skipReductions` is for the DISPLAY-ONLY refresh the free-mode voxel render
  // forces under skipColorPass: that finalize passes needColors:false, which
  // already gates the reductions READBACK off, so dispatching them would be one
  // more whole pass over the grid whose result nobody reads.
  if (webgpuRuntime.reductionPlan && !opts.skipReductions) dispatchReductions(webgpuRuntime);
  return ok;
}

/** Refresh the GPU colors buffer after a user interaction (paint, image
 *  import, writeRegion, clearRegion). When the active viewer has a dedicated
 *  Output Mapping pipeline, dispatch it. Otherwise the step colours the board
 *  (Set Color Viewer in the Generation Step, e.g. MNCA's "Case Colored"): it is
 *  dispatched for its colours alone, and no generation passes.
 *
 *  CRITICAL ordering: for no-OM viewers we MUST dispatch the step BEFORE the
 *  present pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise the present blits the stale colors that were
 *  there before the mutation, then the step writes new colors that never
 *  reach the canvas. dispatchColorPassAndPresent runs OM (which writes
 *  colors) and present in one encoder, so ordering is correct for OM
 *  viewers; but it dispatches present unconditionally under direct render
 *  even when the OM pipeline doesn't exist, so we have to gate which path
 *  we take based on whether an OM pipeline actually exists.
 */
function refreshColorsAfterInputWebGPU(): void {
  const rt = webgpuRuntime;
  if (!rt || !rt.stepReady) return;
  const omExists = rt.entryPoints.outputMappings.some(o => o.mappingId === activeViewer);
  if (omExists) {
    measureForRules();
    uploadIndicatorSlots(ruleReadSlots);
    runColorPassWebGPU();
    return;
  }
  // No OM pipeline ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ step shader populates colors via SetColorViewer-in-step.
  // Dispatch step FIRST so colorsBuf is fresh, THEN present so the canvas
  // texture picks it up. Everything but the colours is put back (see `paintByStep`).
  measureForRules();
  uploadIndicatorSlots(ruleReadSlots);
  if (rt.layout.hasGlyphs) clearGlyphBuffersWebGPU(rt);
  dispatchStepForColors(rt);
  presentToCanvas(rt);
  presentVoxelsIfActive();   // L1 (3D): the no-OM branch writes colours too.
}

/** JS / WASM analogue of refreshColorsAfterInputWebGPU. Same intent: after any
 *  CPU-side mutation (paint, paste, clear, reset, image import),
 *  refresh the CPU `colors` mirror so the next sendColors ships up-to-date
 *  pixels. Prefer the active viewer's Output Mapping; else the step paints
 *  (`paintByStep`, no generation passes; required for viewers like MNCA
 *  that emit colors via SetColorViewer-in-step); fall back to the bool-attr
 *  default coloring. ALL JS/WASM mutation handlers should call this ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â without
 *  it, no-OM viewers display pre-mutation colors after Ctrl+V / Ctrl+X. */
function refreshColorsAfterInputJS(): void {
  // "Skip Isolated Empty Cells": any CPU mutation (paint / paste / clear / image
  // import) may have changed which cells are non-empty, so rebuild the active set
  // from the current grid BEFORE any refresh step. Painting is never gated by the
  // active set (writes go direct); this just re-derives the surface so newly
  // non-empty cells + their range become active next step. No-op when off.
  rebuildActiveSetFromGrid();
  if (outputMappingFns.some(f => f.mappingId === activeViewer)) {
    runColorPass();
  } else if (stepFn) {
    paintByStep();
  } else {
    writeDefaultColors();
  }
}

/** Patch the GPU `attrsRead` buffer for a set of cell indices, copying their
 *  current values from the CPU `readAttrs` mirror. Used by mutation handlers
 *  (paint, writeRegion, clearRegion) to update only the touched cells without
 *  clobbering the rest of the GPU state.
 *
 *  Two strategies, picked per attribute:
 *    - Batched: pack [minIdx..maxIdx] into one ArrayBuffer, single writeBuffer.
 *      Picked when the bounding range is at most 4ÃƒÆ’Ã¢â‚¬â€ the touched-cell count
 *      (e.g. one rectangular brush stroke). Pays for some "in-between" cells
 *      but trades 4-byte queue submissions for one large one.
 *    - Per-cell: one writeBuffer per touched cell. Picked when the range is
 *      sparse (e.g. cells at opposite corners) so the batch would be wasteful.
 *
 *  We deliberately skip writing to `attrsWriteBuf` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the next step's per-cell
 *  copy preamble (`attrsWrite[idx] = attrsRead[idx]`) overwrites it before any
 *  read, so the second writeBuffer is dead bandwidth. */
function patchWebGPUCells(idxs: ArrayLike<number>, attrIds?: ReadonlySet<string> | null): void {
  const rt = webgpuRuntime;
  if (!rt || !rt.attrsReadBuf || idxs.length === 0) return;
  // Sort + dedupe is not required for correctness (writeBuffer with the latest
  // value wins), but we need min/max for the bounding range. A single linear
  // pass gets us both without sorting allocations.
  let minIdx = idxs[0]!;
  let maxIdx = idxs[0]!;
  for (let i = 1; i < idxs.length; i++) {
    const v = idxs[i]!;
    if (v < minIdx) minIdx = v;
    if (v > maxIdx) maxIdx = v;
  }
  const rangeLen = maxIdx - minIdx + 1;
  // The batched path uploads all cells in [minIdx, maxIdx], pulling the
  // "in-between" (not-touched) cells from CPU readAttrs. That's a no-op
  // when the mirror is current (post-reset / pre-step). After a step under
  // WebGPU, gpuOwnsAttrs=true and the CPU mirror is stale ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â uploading
  // those in-between cells would overwrite the GPU's live post-step state
  // with stale CPU values. Symptom: pasting a brush-wide rectangle after
  // play produces a brush-tall "wipe" stripe across the entire row, where
  // the cells between paste columns get clobbered. Force per-cell whenever
  // the mirror could be stale; the per-cell cost is negligible for typical
  // brush / paste sizes (a few queue.writeBuffer calls per attr).
  const useBatch = !gpuOwnsAttrs && rangeLen <= idxs.length * 4;
  for (const attr of cellAttrs) {
    // THE WRITTEN-ATTRIBUTE SUBSET (the stale-mirror revert fix): a caller that
    // wrote only SOME attributes of the touched cells MUST pass that set.
    // Uploading an UNWRITTEN attribute's words re-uploads the CPU mirror, which
    // after a Play under WebGPU (`gpuOwnsAttrs`) is STALE — so painting
    // attribute A would silently revert attributes B, C… of those cells to
    // their last-synced values (measured: MNCA's decaying trace read back its
    // pre-play 200 instead of the true 180). Absent set = every attribute was
    // written fresh (clearRegion) or the mirror is known fresh (post-readback).
    if (attrIds && !attrIds.has(attr.id)) continue;
    const layoutAttr = rt.layout.attrs.find(a => a.id === attr.id);
    if (!layoutAttr) continue;
    const src = readAttrs[attr.id];
    if (!src) continue;
    if (useBatch) {
      const packed = new ArrayBuffer(rangeLen * 4);
      const view = new DataView(packed);
      for (let i = 0; i < rangeLen; i++) {
        const v = src[minIdx + i]!;
        const off = i * 4;
        if (attr.type === 'bool') view.setUint32(off, v ? 1 : 0, true);
        else if (attr.type === 'integer' || attr.type === 'tag') view.setInt32(off, v | 0, true);
        else if (attr.type === 'float') view.setFloat32(off, v, true);
        else view.setUint32(off, 0, true);
      }
      rt.device.queue.writeBuffer(rt.attrsReadBuf, layoutAttr.byteOffset + minIdx * 4, packed);
    } else {
      for (let k = 0; k < idxs.length; k++) {
        const idx = idxs[k]!;
        const v = src[idx]!;
        const buf = new ArrayBuffer(4);
        const view = new DataView(buf);
        if (attr.type === 'bool') view.setUint32(0, v ? 1 : 0, true);
        else if (attr.type === 'integer' || attr.type === 'tag') view.setInt32(0, v | 0, true);
        else if (attr.type === 'float') view.setFloat32(0, v, true);
        else view.setUint32(0, 0, true);
        rt.device.queue.writeBuffer(rt.attrsReadBuf, layoutAttr.byteOffset + idx * 4, buf);
      }
    }
  }
}

/** Compiler bitcasts standalone integer/tag/bool indicators as i32; everything
 *  else (standalone float, linked f32 placeholders) is bitcast as f32. The
 *  upload path must agree with `getIndicator`'s read encoding. */
function isIntEncodedIndicator(id: string): boolean {
  const ind = indicatorsList.find(i => i.id === id);
  if (ind?.kind === 'category') return true;
  if (!ind || ind.kind !== 'standalone') return false;
  return ind.dataType === 'integer' || ind.dataType === 'tag' || ind.dataType === 'bool';
}

/** Push CPU indicator values (from cachedIndicators) into the GPU atomics
 *  buffer. Called at init, after reset, and before each step (to
 *  re-seed per-generation indicators). */
function syncIndicatorsCpuToGpu(): void {
  if (!webgpuRuntime || !webgpuRuntime.stepReady) return;
  const vals: Record<string, number> = {};
  // EVERY indicator slot, not just the standalone ones: a rule can read a
  // COMPUTED indicator's scalar (a graph metric / a linked Total), which
  // measureForRules puts into cachedIndicators. A
  // frequency/spatial indicator's slot stays 0, exactly as before.
  for (const [id, idx] of indicatorSlotById) vals[id] = cachedIndicators[idx]!;
  // Linked indicator atomic slots stay 0 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â linked aggregation runs CPU-side
  // post-step from the readback attrs.
  uploadIndicators(webgpuRuntime, vals, isIntEncodedIndicator);
}

function decodeStandaloneIndicators(rt: WebGPURuntime, bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const { idx, id } of standaloneIds) {
    const slot = rt.layout.indicatorIds.indexOf(id);
    if (slot < 0) continue;
    cachedIndicators[idx] = isIntEncodedIndicator(id) ? view.getInt32(slot * 4, true) : view.getFloat32(slot * 4, true);
  }
}

/** Pull GPU buffers back to the CPU mirrors that sendColors + stop-event +
 *  indicator UI all read. Called in the message handler after a WebGPU
 *  dispatch sequence has been queued.
 *
 *  - colors ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `colors` (Uint8ClampedArray), used by sendColors().
 *  - indicators ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `cachedIndicators`, decoded per-indicator type.
 *  - stopFlag ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ `stopFlag[0]` so the existing stop-event detection works.
 *  - linked indicators ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU-side via readback of attrsRead, then run the
 *    existing `computeLinkedIndicatorsFromBuffer()`. Watched-only.
 *  - cell attrs ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ ONLY when a watched linked indicator needs them, OR when
 *    the caller explicitly asks (e.g. getState).
 */
async function finalizeStepWebGPU(opts: { needAttrs?: boolean; needColors?: boolean } = {}): Promise<void> {
  const rt = webgpuRuntime;
  if (!rt || !rt.stepReady) return;
  // Inspect-cell popups need fresh CPU attrs for their per-cell readout. Bump
  // needAttrs internally so callers don't have to thread the flag.
  const fullAttrs = !!opts.needAttrs || inspectCellIdxs.length > 0;
  // O5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â figure out which watched indicators are handled by the GPU
  // reduction plan; their attrs don't need a CPU readback. Empty plan ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢
  // gpuHandled is empty and the existing CPU path handles everything.
  const gpuPlan = rt.reductionPlan;
  const gpuIds = gpuPlan ? gpuHandledIds(gpuPlan) : new Set<string>();
  const gpuAttrIds = gpuPlan ? gpuHandledAttrIds(gpuPlan, linkedDefs) : new Set<string>();
  // Watched linked indicators need only the source attr's bytes, not the whole
  // attrs region. Build a deduped list of source attr ids ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â minus the ones
  // O5 covers on GPU.
  const watchedAttrIds = new Set<string>();
  // The count of a sub-attribute reads the parents too: they say which cells have it.
  const addParents = (attrId: string): void => {
    for (const o of subInfoOf(cellAttrs.find(a => a.id === attrId))?.owners ?? []) watchedAttrIds.add(o.parent.id);
  };
  if (!fullAttrs) {
    for (const d of linkedDefs) {
      if (!d.watched || !d.attrId) continue;
      const isSpatial = d.xAxis === 'rows' || d.xAxis === 'columns' || d.xAxis === 'layers';
      // Spatial indicators are CPU-only (excluded from buildReductionPlan), so
      // they always need their source attr (and parent, for sub-attrs) on the
      // CPU ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â even if a sibling generation-axis indicator over the same attr is
      // GPU-reduced (which would otherwise short-circuit via gpuAttrIds below).
      if (isSpatial) {
        watchedAttrIds.add(d.attrId);
        addParents(d.attrId);
        continue;
      }
      if (gpuIds.has(d.id)) continue; // GPU-reduction handles this one
      if (gpuAttrIds.has(d.attrId)) continue; // attr already in GPU plan
      watchedAttrIds.add(d.attrId);
      addParents(d.attrId);
    }
  }
  // P7 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â direct render owns the canvas; we never need to readback colors for
  // display. EXCEPT during GIF recording or inspect popups: both consume the
  // per-frame colors on the main thread (recording: into ImageData frames;
  // inspect: into the per-cell RGB readout in the popover). The readback is
  // the same cost as before P7, but only paid when at least one of those is
  // active.
  // L1 extends the `!rt.directRender` term to `!gridDisplayOwnedByGpu()`: the 3D
  // voxel render in free mode owns the display exactly like 2D direct render, so
  // the colours never need to reach the CPU. STRUCTURALLY IDENTICAL — the
  // selective watched-attr readback and the reductions path below are untouched.
  // `recordingNeedsColors` (not the raw `recording`) is the capture term: only
  // the SIMULATION capture scope re-renders the grid from this mirror on the
  // main thread. A "current view" recording reads the display canvas the GPU
  // already presents into, so it must NOT re-arm the per-frame readback.
  const wantColors = (opts.needColors !== false) && (!gridDisplayOwnedByGpu() || recordingNeedsColors || inspectCellIdxs.length > 0);
  // P5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â only read back indicators that the UI/end-conditions actually
  // consume. A model can declare 10 indicators with `watched=false` and they
  // ALL stayed in the readback path before, paying the per-frame mapAsync
  // overhead for no observable effect. Now: standalone indicators always
  // surface (they're scalar, used by end-conditions); linked indicators
  // only when at least one is watched.
  const anyLinkedWatched = linkedDefs.some(d => d.watched);
  const wantIndicators = rt.layout.indicatorIds.length > 0
    && (standaloneIds.length > 0 || anyLinkedWatched);
  const wantStopFlag = stopMessages.length > 0;

  // Pack all readbacks into ONE staging buffer + ONE mapAsync. Pre-batch this
  // saves N-1 GPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂCPU round trips per finalize compared to the old
  // one-buffer-per-source pattern. Particularly impactful on the per-step
  // stop-event path (was 2 mapAsyncs per step, now 1).
  const regions: ReadbackRegion[] = [];
  let colorsRegion = -1, indicatorsRegion = -1, stopRegion = -1, attrsRegion = -1;
  let reductionsRegion = -1;
  let glyphCodesRegion = -1, glyphColorsRegion = -1;
  // For selective attrs readback, store the (attrId, region slot) pairs so we
  // can decode each attr's slice back into readAttrs.
  const attrSlots: Array<{ attrId: string; slot: number }> = [];
  if (wantColors && rt.colorsBuf) {
    colorsRegion = regions.length;
    regions.push({ src: rt.colorsBuf, srcOffset: 0, size: rt.layout.colorsBytes });
  }
  if (wantIndicators && rt.indicatorsBuf) {
    indicatorsRegion = regions.length;
    regions.push({ src: rt.indicatorsBuf, srcOffset: 0, size: rt.layout.indicatorsBytes });
  }
  if (wantStopFlag && rt.controlBuf) {
    stopRegion = regions.length;
    regions.push({ src: rt.controlBuf, srcOffset: 0, size: 16 });
  }
  // O5 reductions buffer: tiny (a few u32 per watched-linked indicator).
  // Only included on full finalizes (i.e., not the per-step stop-check
  // intermediates that pass needColors: false) since dispatchReductions runs
  // alongside runColorPassWebGPU at the end of a step batch.
  if (gpuPlan && rt.reductionsBuf && gpuPlan.totalSlots > 0 && opts.needColors !== false) {
    reductionsRegion = regions.length;
    regions.push({ src: rt.reductionsBuf, srcOffset: 0, size: Math.max(16, gpuPlan.totalSlots * 4) });
  }
  // Glyph buffers: read back when the model uses setCellGlyph AND this is
  // a full finalize (the main thread needs them to overlay characters on
  // top of cell colours). Cheap relative to colors at typical grids; gated
  // by `hasGlyphs` so models without the feature pay zero.
  if (rt.layout.hasGlyphs && rt.glyphCodesBuf && rt.glyphColorsBuf && opts.needColors !== false) {
    glyphCodesRegion = regions.length;
    regions.push({ src: rt.glyphCodesBuf, srcOffset: 0, size: rt.layout.glyphCodesBytes });
    glyphColorsRegion = regions.length;
    regions.push({ src: rt.glyphColorsBuf, srcOffset: 0, size: rt.layout.glyphColorsBytes });
  }
  if (fullAttrs && rt.attrsReadBuf) {
    // Save / explicit full readback path.
    attrsRegion = regions.length;
    regions.push({ src: rt.attrsReadBuf, srcOffset: 0, size: rt.layout.attrsBytes });
  } else if (watchedAttrIds.size > 0 && rt.attrsReadBuf) {
    // Selective: only watched linked indicators' source attrs. The other
    // attrs stay GPU-resident ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â gpuOwnsAttrs remains true.
    for (const attrId of watchedAttrIds) {
      const a = rt.layout.attrs.find(x => x.id === attrId);
      if (!a) continue;
      attrSlots.push({ attrId, slot: regions.length });
      regions.push({ src: rt.attrsReadBuf, srcOffset: a.byteOffset, size: a.count * 4 });
    }
  }
  if (regions.length === 0) {
    // Back-pressure: even when there's nothing to read back, we must keep
    // the worker's dispatch rate from outpacing the GPU's actual execution
    // rate. Otherwise (typical case: unlimited gens + direct render + no
    // watched indicators) the worker queues thousands of step batches; when
    // the user toggles unlimited off, the next color pass has to wait for
    // the entire backlog to drain before the canvas updates. A bare
    // `onSubmittedWorkDone()` is a fence with no data transfer.
    await rt.device.queue.onSubmittedWorkDone();
    return;
  }

  const sliced = await readbackBatched(rt, regions);

  if (colorsRegion >= 0) {
    const c = sliced[colorsRegion]!;
    const limit = Math.min(colors.length, c.length);
    for (let i = 0; i < limit; i++) colors[i] = c[i]!;
    colorsDirty = true;
  }
  if (indicatorsRegion >= 0) {
    decodeStandaloneIndicators(rt, sliced[indicatorsRegion]!);
  }
  if (stopRegion >= 0) {
    const bytes = sliced[stopRegion]!;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // controlBuf layout: [activeViewer (i32), stopFlag (atomic u32), pad, pad]
    stopFlag[0] = view.getUint32(rt.layout.controlOffsets.stopFlag, true) >>> 0;
  }
  if (glyphCodesRegion >= 0 && glyphCodes) {
    const bytes = sliced[glyphCodesRegion]!;
    const src = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const lim = Math.min(glyphCodes.length, src.length);
    for (let i = 0; i < lim; i++) glyphCodes[i] = src[i]!;
  }
  if (glyphColorsRegion >= 0 && glyphColors) {
    const bytes = sliced[glyphColorsRegion]!;
    const src = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const lim = Math.min(glyphColors.length, src.length);
    for (let i = 0; i < lim; i++) glyphColors[i] = src[i]!;
  }
  if (attrsRegion >= 0) {
    unpackAttrsFromReadback(rt.layout, sliced[attrsRegion]!, readAttrs);
    gpuOwnsAttrs = false;
    if (linkedDefs.length > 0) computeLinkedIndicatorsFromBuffer();
    if (hasSpatialIndicators) computeSpatialIndicators();
  } else if (attrSlots.length > 0) {
    for (const { attrId, slot } of attrSlots) {
      unpackAttrFromReadback(rt.layout, attrId, sliced[slot]!, readAttrs);
    }
    // Only a subset of attrs were pulled ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the rest remain GPU-only-fresh.
    // Subsequent paint with `gpuOwnsAttrs && icEntry?.fn` will trigger a full
    // readback (B5 fix), so leaving gpuOwnsAttrs=true is safe.
    computeLinkedIndicatorsFromBuffer();
    if (hasSpatialIndicators) computeSpatialIndicators();
  }
  // O5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â decode the reductions slice into linkedResults. Done AFTER the CPU
  // computeLinkedIndicatorsFromBuffer above so GPU-handled ids overwrite any
  // partial CPU result for the same id (defensive: gpuAttrIds excludes them
  // already, but cheap to be safe).
  if (reductionsRegion >= 0 && gpuPlan) {
    const bytes = sliced[reductionsRegion]!;
    const view = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const decoded = decodeReductions(gpuPlan, view);
    for (const id of Object.keys(decoded)) {
      if (linkedDefs.find(d => d.id === id)?.watched) linkedResults[id] = decoded[id]!;   // else counted for rules only
    }
  }
  showLinkedSums();   // `accumulateOnCard` makes them, after each generation
}


function writeDefaultColors(): void {
  // Agents-only: no colors region exists (0 bytes) and nothing renders the
  // grid ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â skip (also avoids a per-cell loop over a potentially huge total).
  if (!gridCellsEnabled) return;
  colorsDirty = true;
  // 3D Grid CA: the default/fallback coloring is FULLY TRANSPARENT (alpha 0) so
  // the voxel renderer instances ZERO cells ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a model with no explicit Output
  // Mapping (or before its first colour pass) doesn't pay to build a full opaque
  // volume on every recompile/init that the simulation would just erase. 2D keeps
  // the visible fallback below (the flat canvas needs something to show).
  if (depth > 1) { colors.fill(0); return; }
  // Fallback coloring: first bool attr determines color
  const firstBool = cellAttrs.find(a => a.type === 'bool');
  if (!firstBool) {
    colors.fill(0);
    for (let i = 3; i < colors.length; i += 4) colors[i] = 255;
    return;
  }
  const arr = readAttrs[firstBool.id]!;
  for (let i = 0; i < total; i++) {
    const px = i * 4;
    if (arr[i]) {
      colors[px] = 76; colors[px + 1] = 201; colors[px + 2] = 240;
    } else {
      colors[px] = 13; colors[px + 1] = 27; colors[px + 2] = 43;
    }
    colors[px + 3] = 255;
  }
}

function resetGrid(): void {
  for (const attr of cellAttrs) {
    const dv = defaultValue(attr);
    const arr = readAttrs[attr.id]!;
    const wArr = writeAttrs[attr.id]!;
    for (let i = 0; i < total; i++) { arr[i] = dv; wArr[i] = dv; }
  }
  // Variegated Cells: orientation defaults to 0 (spec Ãƒâ€šÃ‚Â§6.3). Clear both views
  // so init / step start from a clean state. Both views are over wasmMemory so
  // WASM sees the same zeros.
  if (orientationReadView) {
    orientationReadView.fill(0);
    if (orientationWriteView && orientationWriteView !== orientationReadView) {
      orientationWriteView.fill(0);
    }
  }
  resetIndicators();
  setGeneration(0);
  // Under WebGPU the message handler is solely responsible for the post-mutation
  // visual update (uploadAttrs + runColorPassWebGPU). Refreshing colors here
  // would read the STALE GPU attrsRead ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the CPU mutation hasn't been uploaded
  // yet ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so defer the visual update to the message handler.
  if (useWebGPU && webgpuRuntime?.stepReady) return;
  refreshColorsAfterInputJS();
}

function compileFns(
  stepCode: string,
  icCodes: Array<{ mappingId: string; code: string }>,
  omCodes: Array<{ mappingId: string; code: string }> = [],
  initCode: string = '',
  gridInitCode: string = '',
  gridPeriodicCodes: PeriodicEventCodeMsg[] = [],
): void {
  try {
    // eslint-disable-next-line no-eval
    stepFn = stepCode ? (eval(stepCode) as Function) : null;
  } catch { stepFn = null; }
  try {
    // eslint-disable-next-line no-eval
    initFn = initCode ? (eval(initCode) as Function) : null;
  } catch { initFn = null; }
  try {
    // eslint-disable-next-line no-eval
    gridInitFn = gridInitCode ? (eval(gridInitCode) as Function) : null;
  } catch { gridInitFn = null; }
  // GLOBAL Grid Periodic Events. A failed compile drops THAT event (loudly) and
  // leaves the rest running — the same posture as an input/output mapping.
  gridPeriodicFns = [];
  for (const gp of gridPeriodicCodes) {
    try {
      const cells = /\b[rw]_/.test(gp.code.slice(gp.code.indexOf('{')));
      // eslint-disable-next-line no-eval
      gridPeriodicFns.push({ period: gp.period, phase: gp.phase, fn: eval(gp.code) as Function, cells });
    } catch (e) {
      self.postMessage({ type: 'error', message: '[gridPeriodic] Grid Periodic Event compile failed: ' + ((e as Error)?.message || e) });
    }
  }
  inputColorFns = [];
  for (const ic of icCodes) {
    try {
      // eslint-disable-next-line no-eval
      inputColorFns.push({ mappingId: ic.mappingId, fn: eval(ic.code) as Function });
    } catch { /* skip */ }
  }
  outputMappingFns = [];
  for (const om of omCodes) {
    try {
      // eslint-disable-next-line no-eval
      outputMappingFns.push({ mappingId: om.mappingId, fn: eval(om.code) as Function });
    } catch { /* skip */ }
  }
}

/** Bond-Graph Agents: compile the agent rule-graph functions (JS-only v1). The
 *  behaviour function runs once per LIVE agent each generation over `idx <
 *  highWater`. Absent code ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ null (agents seed + render but don't behave, the
 *  PR-A2 state). */
function compileAgentFns(behaviourCode?: string, initCode?: string, divisionCode?: string, outputMappingCodes?: Array<{ mappingId: string; code: string }>, inputMappingCodes?: Array<{ mappingId: string; code: string; channels: number; spawner?: boolean }>, periodicCodes?: PeriodicEventCodeMsg[]): void {
  agentRuleReshapes = /_agent(?:X|Radius)\[\w+\] = /.test(behaviourCode ?? '');
  try {
    // eslint-disable-next-line no-eval
    agentBehaviourFn = behaviourCode ? (eval(behaviourCode) as Function) : null;
  } catch (e) { agentBehaviourFn = null; self.postMessage({ type: 'error', message: '[agents] behavior compile failed: ' + ((e as Error)?.message || e) }); }
  // Agent Output Mappings ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â compile each linked agent mapping's per-agent colour pass.
  agentOutputMappingFns = [];
  for (const om of (outputMappingCodes || [])) {
    try {
      // eslint-disable-next-line no-eval
      agentOutputMappingFns.push({ mappingId: om.mappingId, fn: eval(om.code) as Function, searches: findsNearby(om.code) });
    } catch (e) { self.postMessage({ type: 'error', message: `[agents] output mapping '${om.mappingId}' compile failed: ` + ((e as Error)?.message || e) }); }
  }
  // Agent INPUT Mappings (C->A) — the Paint brush's per-agent graphs.
  agentInputMappingFns = [];
  for (const im of (inputMappingCodes || [])) {
    try {
      // eslint-disable-next-line no-eval
      // `channels ?? 3` keeps an OLD message shape (no `channels`) resolving to the
      // legacy colour count rather than 0 — a missing field must not silently make
      // the arity check compare against a shorter prefix.
      agentInputMappingFns.push({ mappingId: im.mappingId, fn: eval(im.code) as Function, channels: im.channels ?? 3, spawner: !!im.spawner, nearby: nearbySearchOf(im.code) });
    } catch (e) { self.postMessage({ type: 'error', message: `[agents] input mapping '${im.mappingId}' compile failed: ` + ((e as Error)?.message || e) }); }
  }
  try {
    // eslint-disable-next-line no-eval
    agentInitFn = initCode ? (eval(initCode) as Function) : null;
  } catch (e) { agentInitFn = null; self.postMessage({ type: 'error', message: '[agents] init compile failed: ' + ((e as Error)?.message || e) }); }
  // GLOBAL Population Periodic Events (same 'init' ABI as the Agent Init Event).
  agentPeriodicFns = [];
  for (const p of (periodicCodes || [])) {
    try {
      // eslint-disable-next-line no-eval
      agentPeriodicFns.push({ period: p.period, phase: p.phase, fn: eval(p.code) as Function });
    } catch (e) { self.postMessage({ type: 'error', message: '[agents] periodic event compile failed: ' + ((e as Error)?.message || e) }); }
  }
  try {
    // eslint-disable-next-line no-eval
    agentDivisionFn = divisionCode ? (eval(divisionCode) as Function) : null;
    agentDivisionNearby = nearbySearchOf(divisionCode ?? '');
  } catch (e) { agentDivisionFn = null; self.postMessage({ type: 'error', message: '[agents] division compile failed: ' + ((e as Error)?.message || e) }); }

  // DEV ABI-arity assertion (E3, MANDATORY) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the single highest-value safety net
  // for the B1 desync class. A compiled agent fn's `.length` (its declared param
  // count, from buildAgentLoop/DivisionParams) MUST equal the arg count the worker
  // passes (buildAgentLoop/DivisionArgs). A one-sided 3D-block edit shifts every
  // arg one slot WITHOUT a type error ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â only this arity check catches it. Division
  // takes 4 leading scalars (idx/daughterIndex/axisX/axisY) before the mirrored
  // buffers, so its arg count is built with placeholder scalars.
  if (import.meta.env?.DEV && agentStore) {
    const s = agentStore;
    // L2: the ARG side ALWAYS carries a trailing `_generation` while the PARAM side
    // declares it only when the graph reads it (see agentAbi.ts `usesGeneration`).
    // That asymmetry is deliberate and safe in exactly ONE direction, so the check
    // accepts `params === args` or `params === args - 1` — and still catches every
    // genuine desync: a shifted block moves the count by more than one, and
    // `params > args` (the DANGEROUS direction, where a declared param would read
    // `undefined`) stays an error.
    const arityOk = (declared: number, want: number) => declared === want || declared === want - 1;
    if (agentBehaviourFn) {
      const want = buildAgentLoopArgs(s).length;
      if (!arityOk(agentBehaviourFn.length, want)) {
        self.postMessage({ type: 'error', message: `[agents] ABI ARITY DESYNC: behavior fn declares ${agentBehaviourFn.length} params but buildAgentLoopArgs passes ${want} (buildAgentLoopParamsÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂbuildAgentLoopArgs out of lockstep ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the B1 hazard).` });
      }
    }
    if (agentDivisionFn) {
      const want = buildDivisionArgs(s, 0, 0, 0, 0, -1, agentDivisionNearby).length;
      if (!arityOk(agentDivisionFn.length, want)) {
        self.postMessage({ type: 'error', message: `[agents] ABI ARITY DESYNC: division fn declares ${agentDivisionFn.length} params but buildDivisionArgs passes ${want} (buildDivisionParamsÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂbuildDivisionArgs out of lockstep ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the B1 hazard).` });
      }
    }
    if (agentInitFn) {
      // The Agent Init Event is the third ABI pair (buildAgentInitParams ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Â
      // buildAgentInitArgs). Dummy closures/seedBase just count the arg array ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // buildAgentInitArgs never calls them while building the list.
      const want = buildAgentInitArgs(s, () => 0, () => {}, 0).length;
      if (!arityOk(agentInitFn.length, want)) {
        self.postMessage({ type: 'error', message: `[agents] ABI ARITY DESYNC: init fn declares ${agentInitFn.length} params but buildAgentInitArgs passes ${want} (buildAgentInitParamsÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂbuildAgentInitArgs out of lockstep ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the B1 hazard).` });
      }
    }
    // Population Periodic Events REUSE the 'init' ABI kind, so they are checked
    // against the SAME builder - a new root that quietly took a different shape
    // would surface here instead of reading a shifted arg list at runtime.
    if (agentPeriodicFns.length > 0) {
      const wantP = buildAgentInitArgs(s, () => 0, () => {}, 0).length;
      for (const p of agentPeriodicFns) {
        if (!arityOk(p.fn.length, wantP)) {
          self.postMessage({ type: 'error', message: `[agents] ABI ARITY DESYNC: periodic event fn declares ${p.fn.length} params but buildAgentInitArgs passes ${wantP} (the Population Periodic Event shares the Agent Init Event's ABI kind).` });
        }
      }
    }
    // The Agent INPUT Mapping is the FOURTH ABI pair (buildAgentInputParams <->
    // buildAgentInputArgs). The compiled fn declares the mapping's RESOLVED
    // CHANNEL list as extra LEADING params, prepended outside the shared
    // descriptor — so the expected count is the descriptor's length plus THAT
    // count. It is the SHIPPED `im.channels` (from the same `inputParamsOf`
    // resolution the emit used), never a constant: hardcoding the legacy `3` here
    // made this the one mirror in the chain that did not derive from the resolver,
    // and it fired a false-positive DESYNC for every mapping declaring a different
    // parameter list (`parameters: []` -> 0 channels -> a phantom gap of 4).
    // A SPAWNER-kind mapping is the FIFTH pair (buildAgentSpawnerParams <->
    // buildAgentSpawnerArgs) — a different descriptor kind, so its expected count
    // must come from ITS builder, not the editor one. The `spawner` flag is
    // SHIPPED beside `channels` for exactly this reason.
    for (const im of agentInputMappingFns) {
      const want = im.spawner
        ? buildAgentSpawnerArgs(s, () => 0, () => {}, 0, 0, 0, 0, 0).length + im.channels
        : buildAgentInputArgs(s, 0, () => 0, () => {}, im.nearby).length + im.channels;
      if (!arityOk(im.fn.length, want)) {
        const pair = im.spawner ? 'buildAgentSpawnerParams<->buildAgentSpawnerArgs' : 'buildAgentInputParams<->buildAgentInputArgs';
        self.postMessage({ type: 'error', message: `[agents] ABI ARITY DESYNC: input mapping '${im.mappingId}' fn declares ${im.fn.length} params but the worker passes ${want} (${pair} out of lockstep - the B1 hazard).` });
      }
    }
  }
}

/** Must the Init Events run on the CPU although the card has the cells? See `runInit`. */
function cpuMustInit(): boolean {
  return gridInitFn !== null || ruleUse.initWrites.length > 0 || ruleMeasures.some(m => m.attrId && !m.agents && !m.eventsOnly);
}

/** Run the per-cell Init function for the entire grid (one cell per
 *  iteration). Sync mode swaps r/w buffers after, so subsequent reads from
 *  readAttrs see the init-time writes. Async mode shares a single buffer so
 *  no swap is needed. No-op when no init function exists. Called from the
 *  reset handler after `resetGrid()` and before sendColors / GPU upload.
 *
 *  Wave-2 (WASM): when `useWasm` and the WASM module exported `init`, call
 *  it instead of the JS function ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â both write through views over `wasmMemory`,
 *  so the post-run sync-mode swap below sees the right bytes regardless of
 *  which path wrote them. Same sync normalisation as runStep: when readAttrs
 *  != attrsA we copy back to attrsA first so WASM's baked-in offsets read the
 *  freshly-zeroed defaults instead of stale attrsB data.
 *
 *  WebGPU Init isn't supported in this phase ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the worker falls back to the
 *  JS init function under WebGPU. The cell attribute buffers are TypedArray
 *  views over wasmMemory so writes still land in the right place; WebGPU
 *  uploads readAttrs after init in the reset handler. */
function runInit(): void {
  // Grid Init Event models: the GPU init pipeline is BYPASSED — the grid seed
  // is written by the CPU-only runGridInit, so the CPU must be the init
  // authority end-to-end (per-cell init on CPU via the JS initFn, then the
  // grid init on top) and the reset handler uploads the complete CPU state.
  // Taking the GPU shortcut here left the CPU without the per-cell init's
  // writes AND skipped the upload -> the seed silently never reached the GPU
  // (the reported "switch the Accretor to WebGPU and Reset shows no seed").
  // The same where rules read a measurement of the cells: the first colours need it at once.
  const useWebGPUInit = useWebGPU && webgpuRuntime?.stepReady && webgpuRuntime.initPipeline !== null && !cpuMustInit();
  const callWasm = useWasm && wasmInitFn !== null;
  const isSync = updateMode !== 'asynchronous';
  if (!useWebGPUInit && !callWasm && !initFn) return;
  // WebGPU path: dispatch the GPU init pipeline. CPU views aren't touched by
  // the dispatch itself; the post-init bind-group swap makes attrsReadBuf
  // point at what was just written. The Reset handler is responsible for
  // having already uploaded the CPU defaults + orientation BEFORE runInit so
  // the GPU init shader reads the right pre-init state.
  if (useWebGPUInit && webgpuRuntime) {
    dispatchInit(webgpuRuntime);
    // After this dispatchInit, the GPU owns the latest attrs / orientation
    // (in attrsReadBuf post-swap). gpuOwnsAttrs is flipped on by the caller's
    // refreshColorsAfterInputWebGPU path; we don't need to readback here.
    return;
  }
  if (callWasm && isSync && readAttrs !== attrsA) {
    // Normalise to the baked-in WASM read offset before calling so WASM sees
    // the canonical pre-init state. Mirrors the runStep pattern.
    for (const attr of cellAttrs) {
      (attrsA[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
    }
    readAttrs = attrsA;
    writeAttrs = attrsB;
  }
  try {
    if (callWasm) wasmInitFn!(total);
    else initFn!(...buildLoopArgs());
  } catch (e) {
    self.postMessage({ type: 'error', message: '[init] init function failed: ' + ((e instanceof Error) ? e.message : String(e)) });
    return;
  }
  // Sync mode: copy writeAttrs ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ readAttrs so both buffers match (mirrors the
  // resetGrid invariant) and subsequent reads from readAttrs see init-time
  // writes. The copy (vs a ref swap) keeps the canonical orientation
  // readAttrs=attrsA / writeAttrs=attrsB unchanged, which the WASM step (and
  // WebGPU upload) assume. Async mode: r/w share one buffer, no copy needed.
  if (updateMode !== 'asynchronous') {
    for (const attr of cellAttrs) {
      (readAttrs[attr.id] as Uint8Array).set(writeAttrs[attr.id] as Uint8Array);
    }
    // Variegated Cells: same sync-mode discipline for orientation. The init
    // function's per-cell `w_orientation.set(r_orientation)` preamble produces
    // a write buffer that contains the user's SetOrientation writes; copy it
    // back to the read buffer so subsequent step reads see init-time orientation.
    if (orientationReadView && orientationWriteView && orientationReadView !== orientationWriteView) {
      orientationReadView.set(orientationWriteView);
    }
  }
}

/** Grid Init Event — the GLOBAL once-per-Reset seeding function (NOT loop-wrapped,
 *  no per-cell `idx`). Runs on Reset + first load, AFTER the per-cell runInit (so a
 *  global seed is the final word), writing arbitrary cells via Set Cell (at
 *  Position). Executes on EVERY compile target: it writes the CPU/wasm attribute
 *  buffers (which are views over wasmMemory under WASM), then the sync-mode buffer
 *  copy below + the caller's WebGPU upload push the seeded state to the target.
 *
 *  Buffer discipline (mirrors runInit): it runs right after resetGrid / initGrid,
 *  so readAttrs === attrsA (the WASM baked read offset) and writeAttrs === attrsB.
 *  Sync mode: seed the write buffer with the current read state (so cells the user
 *  doesn't touch persist), run the fn (it writes specific w_<attr> cells), then
 *  copy write -> read. Async mode shares one buffer (no copies). Returns true when
 *  it ran (so the caller recomputes colours / uploads); false + no-op when there's
 *  no Grid Init fn or no grid. */
function runGridInit(): boolean {
  if (!gridInitFn || !gridCellsEnabled) return false;
  const isSync = updateMode !== 'asynchronous';
  if (isSync) {
    for (const attr of cellAttrs) {
      (writeAttrs[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
    }
  }
  try {
    (gridInitFn as (...a: unknown[]) => void)(...buildLoopArgs());
  } catch (e) {
    self.postMessage({ type: 'error', message: '[gridInit] Grid Init Event failed: ' + ((e instanceof Error) ? e.message : String(e)) });
    return false;
  }
  if (isSync) {
    for (const attr of cellAttrs) {
      (readAttrs[attr.id] as Uint8Array).set(writeAttrs[attr.id] as Uint8Array);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// GLOBAL periodic events (Grid Periodic Event / Population Periodic Event)
//
// The periodic siblings of the two Init roots, and they follow the SAME
// architecture: ONE JS function the worker executes, so the WASM / WebGPU step
// compilers never see the root and every compile target works by construction.
//
// FIRING: `generation % period === phase`, tested against the generation being
// computed NOW — the same value the per-agent `Agent Periodic Step` gate reads,
// so the two cadences agree. They run at the TOP of the generation, BEFORE the
// agent step and BEFORE the cell step, so anything written is visible to THIS
// generation's rules (the ordering reason the agent field deposit precedes the
// cell step).
//
// A non-firing generation costs one modulo per event; a model with none costs a
// `.length === 0` test.
// ---------------------------------------------------------------------------

/** Does any GRID periodic event fire on the current generation? Hoisted out so
 *  the WebGPU-grid branch can decide whether to pay the readback/upload round
 *  trip WITHOUT compiling anything, and pay it only on a firing generation. */
function gridPeriodicDue(needsCells = false): boolean {
  if (gridPeriodicFns.length === 0 || !gridCellsEnabled) return false;
  for (const p of gridPeriodicFns) if (generation % p.period === p.phase && (p.cells || !needsCells)) return true;
  return false;
}

/** Does any periodic event, of the grid or the agents, run in this generation? */
function periodicEventsDue(): boolean {
  return gridPeriodicDue() || (!!agentStore && simulateAgents && agentPeriodicFns.some(p => generation % p.period === p.phase));
}

/** Run the GRID periodic events due this generation.
 *
 *  Buffer discipline MIRRORS `runGridInit` exactly — sync mode seeds the write
 *  buffer from the read buffer (so cells the event doesn't touch persist), the fn
 *  writes specific `w_<attr>` cells, then write → read. Async mode shares one
 *  buffer. Under the WebGPU-grid `attrWriteAliased` optimisation write === read,
 *  and both copies are self-copies — correct, because the event writes FINAL
 *  values (the documented gridInit/paint reasoning).
 *
 *  ⚠ THE CALLER OWNS GPU RESIDENCY. On the WebGPU grid target `readAttrs` is
 *  stale after a step (`gpuOwnsAttrs`), so the caller must read back BEFORE and
 *  upload AFTER — see the `webgpuActive` batch branch. This function deliberately
 *  does not do it: it is synchronous, and the readback is async. */
function runGridPeriodicEvents(): boolean {
  if (gridPeriodicFns.length === 0 || !gridCellsEnabled) return false;
  let ran = false, wrote = false;
  const isSync = updateMode !== 'asynchronous';
  // RULE TRACE — a periodic root is GLOBAL (no element), so it is traced WHOLE
  // and BEFORE any of this firing writes anything. Selected by its OWN cadence
  // test rather than by index against `gridPeriodicFns`, so a root that failed
  // to eval on either side cannot shift the pairing. GPU freshness is the
  // caller's (the WebGPU-grid branch reads back before calling this).
  const eventArgs = (): unknown[] => buildLoopArgs();
  traceDuePeriodicRoots('cell', eventArgs);
  for (const p of gridPeriodicFns) {
    if (generation % p.period !== p.phase) continue;
    if (!wrote && p.cells && isSync) {
      for (const attr of cellAttrs) {
        (writeAttrs[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
      }
    }
    ran = true;
    wrote ||= p.cells;
    try {
      (p.fn as (...a: unknown[]) => void)(...eventArgs());
    } catch (e) {
      self.postMessage({ type: 'error', message: '[gridPeriodic] Grid Periodic Event failed: ' + ((e instanceof Error) ? e.message : String(e)) });
    }
  }
  if (!wrote) return ran;
  if (isSync) {
    for (const attr of cellAttrs) {
      (readAttrs[attr.id] as Uint8Array).set(writeAttrs[attr.id] as Uint8Array);
    }
  }
  colorsDirty = true;
  // "Skip Isolated Empty Cells": the event can write ARBITRARY cells, including
  // ones outside the active set — rebuild it (the paint/gridInit rule), and force
  // the next colour pass FULL, since a written cell that stays INACTIVE would
  // otherwise keep its stale colour through the sparse batch-tail pass.
  if (activeSet) { rebuildActiveSetFromGrid(); sieColorDirtyAll = true; }
  return true;
}

/** Run the AGENT (population) periodic events due this generation.
 *
 *  Selfless, once-per-firing — the Agent Init Event's shape, compiled against the
 *  SAME 'init' ABI kind and called through the SAME `buildAgentInitArgs`. Spawning
 *  reuses the module-level GROW-ONLY closures the behaviour graph uses (never a
 *  fork), so a Create appends at `highWater` and can never hand back a free-list
 *  hole; a Created-but-never-Added slot is leak-swept exactly as elsewhere.
 *
 *  Because this runs at the TOP of the generation, a newborn is already inside
 *  `runAgentStep`'s loop bound — so it behaves and integrates THIS generation,
 *  exactly like an Agent-Init-Event agent (and unlike a Behaviour-Step spawn,
 *  which lands past the already-captured bound).
 *
 *  The CPU store is authoritative here: a model carrying a periodic event is not
 *  GPU-residency eligible (`residencyModelBlockers` key `periodicEvents`), and the
 *  per-generation GPU path reads the store back every generation — so
 *  `agentStoreStale` can never be set when this runs. */
function runAgentPeriodicEvents(): boolean {
  if (agentPeriodicFns.length === 0 || !agentStore || !simulateAgents) return false;
  const s = agentStore;
  // RULE TRACE — the agent sibling of the grid periodic trace (see above). The
  // spawn closures the trace passes are the sandbox's recording stubs, so a
  // traced Create Agent records a request and spawns nothing (I2).
  traceDuePeriodicRoots('agent', () => buildAgentInitArgs(s, agentBehaviourCreate, agentBehaviourAddToWorld, s.highWater));
  let ran = false;
  let overflowed = false;
  for (const p of agentPeriodicFns) {
    if (generation % p.period !== p.phase) continue;
    if (!ran) { spawnCreatedList.length = 0; spawnCreatedSet.clear(); }
    ran = true;
    const seedBase = s.highWater;   // the seedIndexBase value-out, per firing
    const hwBefore = s.highWater;
    try {
      (p.fn as (...a: unknown[]) => void)(
        ...buildAgentInitArgs(s, agentBehaviourCreate, agentBehaviourAddToWorld, seedBase));
    } catch (e) {
      self.postMessage({ type: 'error', message: '[agents] periodic event failed: ' + ((e instanceof Error) ? e.message : String(e)) });
    }
    // A Create that returned -1 (the ceiling) leaves highWater pinned at maxAgents.
    if (s.highWater >= s.maxAgents && hwBefore >= s.maxAgents) overflowed = true;
  }
  if (!ran) return false;
  // Leak sweep: free any Created-but-not-Added slot (still staged at alive=0).
  for (const id of spawnCreatedList) if (!s.alive[id]) freeStagedSlot(s, id);
  spawnCreatedList.length = 0; spawnCreatedSet.clear();
  // A Set Agent Position on a fresh handle must survive the first integration —
  // sync xNext from x for every live agent (the Agent Init Event's own tail).
  const is3dWorld = s.worldDepth > 1;
  for (let i = 0; i < s.highWater; i++) {
    if (s.alive[i]) { s.xNext[i] = s.x[i]!; s.yNext[i] = s.y[i]!; if (is3dWorld) s.zNext[i] = s.z[i]!; }
  }
  // The CPU store moved — the next GPU dispatch must re-upload it.
  agentGpuUploadPending = true;
  if (overflowed) {
    self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached during a Periodic Event (maxAgents=${s.maxAgents}). Some Create Agent calls were skipped.` });
  }
  return true;
}

/** Drain a Stop Event raised INSIDE a periodic root.
 *
 *  A Stop Event compiles to a write into the SHARED `_stopFlag` — the very flag
 *  `runStep` CLEARS at its top. Periodic events fire BEFORE the cell step, so
 *  without draining here the cell step would wipe a stop the event just raised
 *  and the run would sail past it. Exactly the hazard `drainAgentStop` exists
 *  for (the agent step has the same ordering), and the same remedy: capture it
 *  now, let the caller SURFACE it after generation++ so the paused generation
 *  matches the cell-stop semantics. Returns the 1-based index, 0 for none. */
function drainPeriodicStop(): number {
  if (stopMessages.length === 0) return 0;
  const v = stopFlag[0] ?? 0;
  stopFlag[0] = 0;
  return v;
}

/** Can the generation that is due be computed at all? With every layer frozen, or while a
 *  card that is the only engine for the cells is still being set up, it cannot: the counter
 *  stands still, and an event would run again and again. */
function generationCanAdvance(): boolean {
  if (simulateCells && gridCellsEnabled && (stepFn || useWebGPU)) {
    return (useWebGPU && !!webgpuRuntime?.stepReady) || (!!stepFn && !nbrTableDropped && !attrWriteAliased);
  }
  return !!agentStore && simulateAgents;
}

/** Fire every GLOBAL periodic event due this generation (grid then agents), and
 *  return any Stop Event they raised (0 = none — see drainPeriodicStop).
 *  The WebGPU-grid branch wraps this in the readbacks and uploads that the events need. */
function runPeriodicEvents(): number {
  beginGeneration();
  const before = ruleUse.sets.map(key => cachedModelAttrs[key]);
  const ranGrid = runGridPeriodicEvents();
  const ranAgent = runAgentPeriodicEvents();
  for (const i of agentPerGenSlots) cachedIndicators[i] = standaloneDefaults[i]!;   // the events saw the last count
  if (ruleUse.sets.some((key, i) => cachedModelAttrs[key] !== before[i])) shareModelAttrs();
  return (ranGrid || ranAgent) ? drainPeriodicStop() : 0;
}

/** Hand `cachedModelAttrs`, which JS reads as it is, to the other engines. */
function shareModelAttrs(): void {
  syncModelAttrsToMemory();
  if (webgpuRuntime?.stepReady) uploadModelAttrs(webgpuRuntime, cachedModelAttrs as Record<string, number>);
  // An Output Mapping may read them: every cell needs its colour again.
  colorsDirty = true;
  sieColorDirtyAll = true;
}

/** "Skip Isolated Empty Cells": (re)build the active-set STRUCTURE from the model
 *  config + grid dims. Sets sieParamsPresent (mirrors the compiler's
 *  sparseSteppingEnabled: enabled + sync + gridCells) + allocates `activeSet` when
 *  the config resolves. Does NOT populate it — call rebuildActiveSetFromGrid()
 *  after the grid is seeded. Called on init/recompile. */
function setupActiveSet(): void {
  activeSet = null;
  sieEmptyAttrId = '';
  // Mirrors compile.ts sparseSteppingEnabled EXACTLY: enabled + sync + gridCells
  // + NO agents (field-bridge deposits bypass the active set) + NO glyphs
  // (glyph zero-fills assume a full repaint — see sparseStepping.ts).
  sieParamsPresent = !!sieConfig?.enabled && updateMode !== 'asynchronous' && gridCellsEnabled && !agentsEnabled && !hasGlyphs;
  if (!sieParamsPresent || !sieConfig) return;
  const cfg = sieConfig;
  const emptyAttr = cellAttrs.find(a => a.id === cfg.emptyAttributeId);
  if (!emptyAttr) return;   // invalid config → activeSet stays null → step runs full
  const emptyVal = encodeAttrValue(emptyAttr, cfg.emptyValue);
  // Constant boundary with a NON-EMPTY boundary value on the empty-defining
  // attribute: OOB reads resolve to the always-non-empty sentinel cell, so
  // EVERY border-adjacent empty cell can transition — a state the active set
  // (which never models the sentinel) can't cover with ANY range. Fall back to
  // the full loop (activeSet null → the compiled fn's full branch). The common
  // configuration (empty boundary, e.g. the Accretor) is unaffected.
  if (boundaryTreatment !== 'torus') {
    const arr = readAttrs[cfg.emptyAttributeId] as unknown as { [i: number]: number } | undefined;
    if (arr && arr[total] !== emptyVal) return;
  }
  const is3d = depth > 1;
  let built: { offsets: Int32Array; offCount: number } | null = null;
  if (cfg.rangeKind === 'radius') {
    built = buildActiveOffsets({ kind: 'radius', radius: Math.max(1, cfg.radius ?? 1), metric: cfg.radiusMetric ?? 'chebyshev', is3d });
  } else {
    const nbr = neighborhoods.find(n => n.id === cfg.neighborhoodId);
    if (nbr) {
      const coords = (nbr.coords3d && nbr.coords3d.length) ? nbr.coords3d : nbr.coords.map(c => [c[0], c[1], 0]);
      built = buildActiveOffsets({ kind: 'neighborhood', coords });
    }
  }
  if (!built || built.offCount === 0) return;   // invalid range → step runs full
  // Range-size cap: nearCount is Uint16 (max 65535 non-empty cells within range
  // of one cell). A range of > 30000 offsets could overflow it in dense regions
  // (a wrap would silently drop genuinely-active cells at the next compaction),
  // so oversized ranges fall back to the full loop. Sensible ranges (the point
  // of the feature) are tiny — the Accretor's is 27 offsets.
  if (built.offCount > 30000) return;
  sieEmptyAttrId = cfg.emptyAttributeId;
  // Back the active LIST with the wasmMemory region when the layout reserved it
  // (it does whenever the feature resolved at init) — the sparse WASM step reads
  // the list via the baked activeListOffset, and the JS step reads the SAME view
  // through its `_activeList` arg. Zero per-step copies.
  const listView = (wasmMemory && wasmLayout && wasmLayout.activeListBytes >= total * 4)
    ? new Int32Array(wasmMemory.buffer, wasmLayout.activeListOffset, total)
    : undefined;
  activeSet = createActiveSet(
    { width, height, depth, total, is3d, torus: boundaryTreatment === 'torus' },
    built.offsets, built.offCount, emptyVal, listView,
  );
}

/** Populate the active set from the current READ buffer (after init / reset /
 *  gridInit / loadState / a paint mutation). No-op when the feature is off. */
function rebuildActiveSetFromGrid(): void {
  ruleValuesFresh = false;   // every edit of the board comes through here, more than once in a Reset
  graphResultsFresh = false;
  if (!activeSet) return;
  const attr = readAttrs[sieEmptyAttrId];
  if (attr) rebuildActiveSet(activeSet, attr as unknown as { [i: number]: number });
  // The grid content changed outside the step — re-baseline the incremental
  // linked-indicator aggregates from the same source of truth.
  if (sieIncrementalActive) recountSieLinkedBaseline();
}

/** Run the Output Mapping color pass for the active viewer (if available).
 *  WASM mode: uses wasmOutputMappingFns. Sync mode + WASM also requires the
 *  same readAttrs->attrsA pre-step normalisation as runStep does, because the
 *  output mapping reads from the baked-in attrReadOffset. */
function runColorPass(sparseOk: boolean = false): void {
  // Agents-only: no colors region + nothing renders the grid (agent views go
  // through runAgentColorPass instead).
  if (!gridCellsEnabled) return;
  measureForRules();   // a mapping sees the indicators of the board it paints
  // Glyph buffers: zero before every colour pass so per-cell setCellGlyph
  // writes see a fresh canvas. "Codepoint 0" is the renderer's "skip this
  // cell" signal. Cheap memset ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â at 5000Ãƒâ€šÃ‚Â² this is ~3ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“6ms; for typical grids
  // negligible. Only allocated when the model uses setCellGlyph.
  if (glyphCodes) { glyphCodes.fill(0); colorsDirty = true; }
  if (glyphColors) glyphColors.fill(0);
  // "Skip Isolated Empty Cells": recolour only ACTIVE cells when the caller says
  // it's safe (`sparseOk` — the post-step-batch pass, where inactive cells'
  // colour inputs are provably frozen: inactive cells never step). Every OTHER
  // caller (paint / reset / model-attr edit / viewer switch / load) runs FULL so
  // any cell's colour can refresh. Glyph models always run full — the glyph
  // buffers were just zero-filled, so a sparse pass would erase inactive glyphs.
  const omSparse = sparseOk && sieParamsPresent && activeSet !== null && !glyphCodes && !sieColorDirtyAll;
  if (sieParamsPresent && !omSparse) sieColorDirtyAll = false;   // a full pass satisfies the dirty-all request
  const sanitised = sanitiseExportName(activeViewer);
  if (useWasm && wasmOutputMappingFns[sanitised]) {
    if (updateMode !== 'asynchronous' && readAttrs !== attrsA) {
      for (const attr of cellAttrs) {
        (attrsA[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
      }
      readAttrs = attrsA;
      writeAttrs = attrsB;
    }
    colorsDirty = true;
    if (sieParamsPresent) {
      // Sparse module: OM export is (total, activeCount); -1 = full pass.
      (wasmOutputMappingFns[sanitised] as unknown as (t: number, c: number) => void)(total, omSparse ? activeSet!.count : -1);
    } else {
      wasmOutputMappingFns[sanitised]!(total);
    }
    return;
  }
  const omFn = outputMappingFns.find(f => f.mappingId === activeViewer);
  // Dirty only when a mapping fn actually rewrote `colors` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â an OM-less model
  // (or a mismatched viewer) leaves the buffer untouched, and the agents-only
  // sendColors skip depends on that staying clean.
  if (omFn) { colorsDirty = true; omFn.fn(...buildLoopArgs(omSparse)); }
}

function initIndicators(defs: IndicatorDef[]): void {
  // cachedIndicators is a view over wasmMemory at layout.indicatorOffset[indId].
  // For N>0 indicators, the offsets are consecutive 8-byte slots; we view the
  // whole region as a Float64Array of length N.
  if (wasmMemory && wasmLayout && defs.length > 0) {
    const firstId = wasmLayout.indicatorIds[0]!;
    const baseOffset = wasmLayout.indicatorOffset[firstId]!;
    cachedIndicators = new Float64Array(wasmMemory.buffer, baseOffset, defs.length);
  } else {
    cachedIndicators = new Float64Array(defs.length);
  }
  standaloneDefaults = new Float64Array(defs.length);
  standaloneIds = [];
  indicatorSlotById = new Map(defs.map((d, i) => [d.id, i] as const));
  linkedDefs = [];
  agentLinkedDefs = [];
  hasSpatialIndicators = false;
  graphDefs = [];
  graphResults = {};
  linkedAccumulators = {};
  setupRuleUse(defs);

  for (let i = 0; i < defs.length; i++) {
    const ind = defs[i]!;
    if (ind.kind === 'standalone') {
      const dv = ind.dataType === 'bool'
        ? (ind.defaultValue === 'true' ? 1 : 0)
        : (parseFloat(ind.defaultValue) || 0);
      cachedIndicators[i] = dv;
      standaloneDefaults[i] = dv;
      standaloneIds.push({ idx: i, id: ind.id });
    } else if (ind.kind === 'linked') {
      const source = linkedSource(ind.linkedAttributeId, cellAttrs, agentAttrs), linkedAttr = source?.attr;
      (source?.agents ? agentLinkedDefs : linkedDefs).push({
        id: ind.id,
        accumulationMode: ind.accumulationMode,
        attrId: ind.linkedAttributeId,
        attrType: linkedAttr?.type,
        aggregation: ind.linkedAggregation,
        binCount: ind.binCount,
        tagOptions: linkedAttr?.tagOptions,
        watched: ind.watched,
        // Sub-attribute indicators stay on the CPU readback path so the
        // existing parent_match guard in computeLinkedIndicatorsFromBuffer
        // applies. Without this flag, buildReductionPlan would put them on
        // the GPU and the reduction shader would aggregate over every cell
        // (including non-matching cells whose storage is scrubbed to
        // defaultValue, double-counting that bucket).
        isSubAttribute: !source?.agents && !!subInfoOf(linkedAttr),
        xAxis: ind.xAxis,
        spatialBinMode: ind.spatialBinMode,
        spatialBinCount: ind.spatialBinCount,
        spatialBinSize: ind.spatialBinSize,
        trackedValues: ind.trackedValues,
      });
      if (!source?.agents && isSpatialAxis(ind.xAxis)) hasSpatialIndicators = true;
    } else if (ind.kind === 'graph') {
      // GRA P6 — worker-computed graph-global metric. No compiler presence at
      // all: nothing in a rule graph writes it, so it never occupies a
      // cachedIndicators slot's VALUE (the slot still exists — the compiler's
      // _indicatorIdx is the index into this same list — it just stays 0).
      const metric = (GRAPH_METRICS as readonly string[]).includes(ind.graphMetric ?? '')
        ? (ind.graphMetric as GraphMetric) : 'nodeCount';
      graphDefs.push({ id: ind.id, metric });
    }
  }
  // Sparse incremental / batch-deferred indicator plumbing (defs changed).
  linkedHasAccumulated = linkedDefs.some(addsUp);
  recomputeSieIncremental();
}

function resetIndicators(): void {
  cachedIndicators.set(standaloneDefaults);
  linkedAccumulators = {};
  linkedResults = {};
  graphResults = {};
  ruleSums.restart(0);
}

/** GRA P6 — recompute the declared graph-global metrics over the agent store.
 *
 *  Called from `sendColors` (the ONE message-assembly point), so it runs at
 *  exactly the granularity every consumer observes: after the batch's last
 *  structural phase for a step, and after every mutation handler that refreshes
 *  the display (reset / paint / seed / load state). "After the structural phase"
 *  is what makes the reported graph the SETTLED one the user sees.
 *
 *  Zero cost when unused: a model with no graph indicator returns on the first
 *  line, before touching the agent store — and `graphPasses` stays {0,0}, which
 *  the __graphIndicatorStats probe reports as the evidence.
 *
 *  Freshness on the WebGPU agent target: see the header of `graphMetrics.ts` —
 *  every field read here is CPU-authoritative, and the only path that can leave
 *  the CPU mirror stale (the resident batch) requires `maxBonds === 0` and no
 *  spawning, so none of it can have changed. */
function computeGraphIndicators(): void {
  if (graphDefs.length === 0) return;
  graphResultsFresh = true;
  graphComputeCalls++;
  const s = agentStore;
  if (!s) {
    // No agent layer (or not initialised yet): report the empty graph rather
    // than a stale value, so a metric never lies about a population that is gone.
    for (const d of graphDefs) graphResults[d.id] = isGraphFrequencyMetric(d.metric) ? {} : 0;
    return;
  }
  const vals = computeGraphMetrics(
    {
      highWater: s.highWater, maxBonds: s.maxBonds, liveCount: s.liveCount,
      alive: s.alive, bondCount: s.bondCount, bondPartner: s.bondPartner,
    },
    graphDefs.map(d => d.metric),
    graphPasses,
  );
  for (const d of graphDefs) {
    const v = vals[d.metric];
    graphResults[d.id] = v === undefined ? (isGraphFrequencyMetric(d.metric) ? {} : 0) : v;
  }
}

/** The card counts for the charts (watched) and for rules. */
function defsToCountOnGpu(): typeof linkedDefs {
  return linkedDefs.map(d => (d.watched || !ruleMeasures.some(m => m.of === d.id) ? d : { ...d, watched: true }));
}

/** What `ruleUse` means for the indicators of this model, as places in `cachedIndicators`. */
function setupRuleUse(defs: IndicatorDef[]): void {
  ruleMeasures = planRuleMeasures(defs, ruleUse, cellAttrs, agentAttrs);
  const slotsOf = (ids: string[], keep: (d: IndicatorDef) => boolean = () => true): number[] =>
    defs.flatMap((d, i) => (ids.includes(d.id) && keep(d) ? [i] : []));
  ruleReadSlots = slotsOf(ruleUse.reads);
  earlyWriteSlots = slotsOf([...ruleUse.eventWrites, ...ruleUse.agentWrites]);
  agentWriteSlots = slotsOf(ruleUse.agentWrites);
  cellWriteSlots = slotsOf(ruleUse.cellWrites);
  const perGeneration = (d: IndicatorDef): boolean => d.kind === 'standalone' && d.accumulationMode === 'per-generation';
  eventPerGenSlots = slotsOf(ruleUse.eventWrites, perGeneration);
  agentPerGenSlots = slotsOf(ruleUse.agentWrites, perGeneration).filter(i => !eventPerGenSlots.includes(i));
  standalonePerGenIdx = defs.flatMap((d, i) => (perGeneration(d) && !earlyWriteSlots.includes(i) ? [i] : []));
  boardChanged();
}

function ruleMeasuresDue(): RuleMeasure[] {
  if (ruleMeasures.length === 0) return ruleMeasures;
  const events = periodicEventsDue();
  return events ? ruleMeasures : ruleMeasures.filter(m => !m.eventsOnly);
}

/** Measure the computed indicators that rules read, from the board as it stands, into the
 *  places that Get Indicator reads. The same board is measured once.
 *
 *  `counted`: totals and counts that the graphics card made (`measureForRulesOnGpu`).
 *  Without it, cells that only the card holds keep the values of the last measurement. */
function measureForRules(counted?: Record<string, number | Record<string, number>>): void {
  if (ruleValuesFresh) return;
  ruleValuesFresh = true;   // unless cells are left out below
  const due = ruleMeasuresDue();
  if (due.length === 0) return;
  const put = (m: RuleMeasure, value: number): void => {
    const v = m.accumulated ? ruleSums.add(m.id, generation, value) : value;
    if (cachedIndicators[m.slot] === v) return;
    cachedIndicators[m.slot] = v;
    sieColorDirtyAll = true;   // an Output Mapping may read it
  };
  if (due.some(m => m.metric) && !graphResultsFresh) computeGraphIndicators();
  const cells = new Map<string, RuleMeasure[]>(), agents = new Map<string, RuleMeasure[]>();
  for (const m of due) {
    if (m.metric) {
      const v = graphResults[m.of];
      put(m, typeof v === 'number' ? v : (v as Record<string, number> | undefined)?.[m.category ?? ''] ?? 0);
      continue;
    }
    if (m.agents) { agents.set(m.attrId!, [...(agents.get(m.attrId!) ?? []), m]); continue; }
    const v = counted?.[m.of];
    if (v !== undefined) put(m, typeof v === 'number' ? v : v[m.category ?? ''] ?? 0);
    // Kept up by the CPU's own step only, so on a WebGPU grid they are those of the start.
    else if (sieIncrementalActive && sieLinkedBaselineValid && !useWebGPU) {
      put(m, (m.held === undefined ? sieLinkedTotal.get(m.of) : sieLinkedFreq.get(m.of)?.get(m.held)) ?? 0);
    } else cells.set(m.attrId!, [...(cells.get(m.attrId!) ?? []), m]);
  }
  for (const [attrId, ms] of cells) {
    if (gpuOwnsAttrs && !counted) { ruleValuesFresh = false; continue; }
    const has = cellHasAttr(cellAttrs.find(a => a.id === attrId));
    measureCells(ms, readAttrs[attrId]!, gridCellsEnabled ? total : 0, has).forEach((v, k) => put(ms[k]!, v));
  }
  for (const [attrId, ms] of agents) {
    const s = agentStore, values = s?.attrRead[attrId];
    measureCells(ms, values ?? [], s && values ? s.highWater : 0, s && agentHasAttr(s, agentAttrs.find(a => a.id === attrId))).forEach((v, k) => put(ms[k]!, v));
  }
}

/** The same while the card holds the cells: it counts what it can (`webgpuReduce.ts`), and
 *  only the attributes of the others are read back. A model whose rules read no such
 *  indicator pays nothing. */
async function measureForRulesOnGpu(): Promise<void> {
  const rt = webgpuRuntime;
  if (ruleValuesFresh || ruleMeasures.length === 0) return;
  const due = ruleMeasuresDue().filter(m => m.attrId && !m.agents);
  if (!rt || !gpuOwnsAttrs || due.length === 0) { measureForRules(); return; }
  const counted = await countOnCard(rt, id => due.some(m => m.of === id));
  await pullAttrs(rt, due.filter(m => !(m.of in counted)).map(m => m.attrId!));
  measureForRules(counted);
}

/** The totals and counts that the card can make itself, if one of them is `wanted`. */
async function countOnCard(rt: WebGPURuntime, wanted: (id: string) => boolean): Promise<Record<string, number | Record<string, number>>> {
  const plan = rt.reductionPlan;
  if (!plan || ![...gpuHandledIds(plan)].some(wanted)) return {};
  dispatchReductions(rt);
  const raw = await readbackReductions(rt);
  return raw ? decodeReductions(plan, raw) : {};
}

/** Read these attributes, and those that say which cells have them, into `readAttrs`. */
async function pullAttrs(rt: WebGPURuntime, ids: string[]): Promise<void> {
  const wanted = new Set(ids.flatMap(id => [id, ...(subInfoOf(cellAttrs.find(a => a.id === id))?.owners ?? []).map(o => o.parent.id)]));
  const attrs = rt.layout.attrs.filter(a => wanted.has(a.id));
  if (attrs.length === 0) return;
  const parts = await readbackBatched(rt, attrs.map(a => ({ src: rt.attrsReadBuf!, srcOffset: a.byteOffset, size: a.count * 4 })));
  attrs.forEach((a, k) => unpackAttrFromReadback(rt.layout, a.id, parts[k]!, readAttrs));
}

/** After a generation on the card: its counts, added to the indicators that sum them up. A
 *  round trip per generation, only for a model that shows such an indicator. */
async function accumulateOnCard(): Promise<void> {
  const rt = webgpuRuntime, defs = linkedDefs.filter(d => d.watched && addsUp(d));
  if (!rt || defs.length === 0) return;
  const counted = await countOnCard(rt, id => defs.some(d => d.id === id));
  const others = defs.filter(d => !(d.id in counted));
  await pullAttrs(rt, others.flatMap(d => (d.attrId ? [d.attrId] : [])));
  computeLinkedIndicatorsFromBuffer(others);
  for (const d of defs) if (d.id in counted) linkedResults[d.id] = counted[d.id]!;
  accumulateLinked();
}

/** The start of a generation, before its periodic events. Once per generation. */
function beginGeneration(): void {
  if (generationBegun) return;
  generationBegun = true;
  measureForRules();
  for (const i of eventPerGenSlots) cachedIndicators[i] = standaloneDefaults[i]!;
}

/** On a WebGPU grid the card holds the standalone indicators that cells change. Events and
 *  agents run beside it, so they get those values first; `giveIndicatorsToCard` gives back
 *  what they changed. Costs a round trip, so only where both sides use one. */
async function pullIndicators(): Promise<void> {
  const rt = webgpuRuntime;
  const used = [...(periodicEventsDue() ? ruleUse.eventIndicators : []), ...(agentStore && simulateAgents ? ruleUse.agentIndicators : [])];
  if (!rt?.indicatorsBuf || !used.some(id => ruleUse.cellWrites.includes(id))) return;
  const [bytes] = await readbackBatched(rt, [{ src: rt.indicatorsBuf, srcOffset: 0, size: rt.layout.indicatorsBytes }]);
  decodeStandaloneIndicators(rt, bytes!);
  indicatorsPulled = true;
}

/** Before the cells' step on the card: what was measured, and what events and agents wrote.
 *  A number that cells change too is the CPU's only if it was pulled in this generation. */
function giveIndicatorsToCard(): void {
  uploadIndicatorSlots([...ruleReadSlots, ...eventPerGenSlots, ...agentPerGenSlots, ...earlyWriteSlots.filter(i => indicatorsPulled || !cellWriteSlots.includes(i))]);
}

function uploadIndicatorSlots(slots: number[]): void {
  if (slots.length === 0 || !webgpuRuntime) return;
  const values: Record<string, number> = {};
  for (const i of slots) values[webgpuRuntime.layout.indicatorIds[i]!] = cachedIndicators[i]!;
  uploadIndicatorsAt(webgpuRuntime, slots, values, isIntEncodedIndicator);
}

/** The counts of the watched linked indicators over the cells, for the steps that do not make
 *  them: WASM, WebGPU, and JS when it skips cells. The usual JS step has made them already. */
function computeLinkedIndicatorsFromBuffer(defs = linkedDefs): void {
  for (const def of defs) {
    const values = readAttrs[def.attrId ?? ''];
    if (!def.watched || !values || !def.attrType || !def.aggregation) continue;
    const has = cellHasAttr(cellAttrs.find(a => a.id === def.attrId));
    const counts = countLinked(def, { values, n: total, has });
    if (counts !== undefined) linkedResults[def.id] = counts;
  }
}

/** Spatial indicators (chromatogram) over the cells, on all targets after a step (see the
 *  runStep call site and the finalizeStepWebGPU readback path). `readAttrs` holds the
 *  just-computed generation at every call site. */
function computeSpatialIndicators(): void {
  const WH = width * height;
  if (WH < 1) return;
  for (const def of linkedDefs) {
    const values = readAttrs[def.attrId ?? ''];
    if (!def.watched || !isSpatialAxis(def.xAxis) || !values || !def.attrType || !def.aggregation) continue;
    // 3D-correct decode (layer/row/col within the layer); 2D reduces to it.
    const placeOf = def.xAxis === 'layers' ? (i: number): number => Math.floor(i / WH)
      : def.xAxis === 'rows' ? (i: number): number => Math.floor((i % WH) / width)
        : (i: number): number => i % width;
    const has = cellHasAttr(cellAttrs.find(a => a.id === def.attrId));
    const counts = countAlong(def, { values, n: total, has }, placeOf, axisLength(def.xAxis));
    if (counts) linkedResults[def.id] = counts;
  }
}

const isSpatialAxis = (xAxis: string | undefined): boolean => xAxis === 'rows' || xAxis === 'columns' || xAxis === 'layers';
const axisLength = (xAxis: string | undefined): number => (xAxis === 'layers' ? depth : xAxis === 'rows' ? height : width);

// ---------------------------------------------------------------------------
// LINKED INDICATORS THAT COUNT AGENTS
//
// The agents of every engine come back to `agentStore`, so they are counted there and no
// compiler knows about it. Only living agents count, and of those only the ones that have
// the attribute. Watched ones are counted when a picture is sent, so agents that stay on the
// card (a resident batch) are read back once for it. A sum over the generations needs every
// one of them, and so does a rule that reads one: `agentsCountedEachGeneration` keeps such
// a model from running a whole batch on the card.
// ---------------------------------------------------------------------------

/** Tests whether agent `i` lives and has the attribute. */
function agentHasAttr(s: AgentStore, attr: AttrDef | undefined): (i: number) => boolean {
  const owned = hasAttrIn(attr, agentAttrs, s.attrRead);
  return owned ? i => s.alive[i] !== 0 && owned(i) : i => s.alive[i] !== 0;
}

function agentsCountedEachGeneration(): boolean {
  return ruleMeasures.some(m => m.agents) || agentLinkedDefs.some(d => d.watched && addsUp(d));
}

/** While agents are on the card and are to be counted for the picture: read them back. */
async function pullAgentsToCount(): Promise<void> {
  if (agentLinkedDefs.some(d => d.watched)) await ensureAgentStoreFresh();
}

/** What an indicator counts in the agents as they stand. */
function countAgents(def: LinkedDef): typeof linkedResults[string] | undefined {
  const s = agentStore, values = s?.attrRead[def.attrId ?? ''];
  const counted = { values: values ?? [], n: s && values ? s.highWater : 0, has: s && agentHasAttr(s, agentAttrs.find(a => a.id === def.attrId)) };
  if (!isSpatialAxis(def.xAxis)) return countLinked(def, counted);
  const place = def.xAxis === 'layers' ? s?.z : def.xAxis === 'rows' ? s?.y : s?.x;
  return countAlong(def, counted, i => place?.[i] ?? 0, axisLength(def.xAxis));
}

/** For the picture: the counts, or the sums that `accumulateAgentCounts` made. */
function showAgentCounts(): void {
  for (const def of agentLinkedDefs) {
    const counts = !def.watched ? undefined : addsUp(def) ? linkedAccumulators[def.id] : countAgents(def);
    if (counts === undefined) delete linkedResults[def.id]; else linkedResults[def.id] = counts;
  }
}

/** At the end of each generation. The board a run starts from is not added, as with cells. */
function accumulateAgentCounts(): void {
  for (const def of agentLinkedDefs) if (def.watched && addsUp(def)) addToSum(def.id, countAgents(def) as number | Record<string, number> | undefined);
}

/** Build and post the current attribute values for every cell index the main
 *  thread is inspecting. No-op when the subscription set is empty. Under
 *  WebGPU, callers MUST ensure `readAttrs` is fresh (via ensureCpuAttrsFresh)
 *  before invoking ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise the CPU mirror is stale. */
function postInspectCellsData(): void {
  if (inspectCellIdxs.length === 0) return;
  const data: Record<number, Record<string, number>> = {};
  const colorsByCell: Record<number, { r: number; g: number; b: number }> = {};
  const orientationsByCell: Record<number, number> = {};
  for (const idx of inspectCellIdxs) {
    if (idx < 0 || idx >= total) continue;
    const attrs: Record<string, number> = {};
    for (const attr of cellAttrs) {
      const arr = readAttrs[attr.id];
      if (arr) attrs[attr.id] = arr[idx]!;
    }
    data[idx] = attrs;
    // Per-cell RGB so the popover swatch works uniformly under JS / WASM /
    // WebGPU (direct render skips the full colors transfer to the main thread,
    // so the popover can't rely on `colorsRef`). The worker's `colors` typed
    // array is kept fresh because finalizeStepWebGPU's `wantColors` is
    // forced true while any inspect popup is subscribed, and the subscription
    // entry point readback-colors before the first postInspectCellsData fire.
    const base = idx * 4;
    if (colors.length >= base + 3) {
      colorsByCell[idx] = { r: colors[base]!, g: colors[base + 1]!, b: colors[base + 2]! };
    }
    // Variegated cells: include the orientation so the popover can show it as
    // an extra row alongside user attributes. Lets users sanity-check that
    // rotation rules are firing and that face-pattern lookups are using the
    // right slot. Absent (undefined) when variegation isn't enabled ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
    // main-thread receiver checks before adding to its map.
    if (orientationReadView) {
      orientationsByCell[idx] = orientationReadView[idx]!;
    }
  }
  self.postMessage({ type: 'inspectCellsData', data, colors: colorsByCell, orientations: orientationsByCell });
}

// Overseer correlation id for the NEXT stepped post ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â set by the step/reset
// handlers from msg.reqId, consumed (and cleared) by sendColors. Module-level
// because the WebGPU/agent step batches call sendColors from an async tail.
let stepAckId: number | undefined;

/** RULE TRACE (P7b / review finding F7) — ride the `stepped` message with "a
 *  breakpoint break follows this batch".
 *
 *  Invariant I4 posts `stepped` FIRST and `traceBreak` second, so the main thread
 *  sees an ordinary completed batch and then the reason it stopped. Both are
 *  posted in the same worker task, but they arrive as two SEPARATE main-thread
 *  tasks — and the play loop schedules its next batch from a `requestAnimationFrame`
 *  armed inside the `stepped` handler. A vsync boundary falling between the two
 *  tasks therefore fires that rAF while `playingRef` is still true, and the run
 *  advances a second generation (it breaks again immediately, so the symptom is
 *  "Resume occasionally moves two generations"). Cancelling afterwards cannot
 *  help: by the time `traceBreak` is handled the extra batch has already been
 *  posted, and it breaks on its own after one generation — before any
 *  chunk-boundary cancel poll.
 *
 *  So the news travels on the EARLIER message: the `stepped` handler clears
 *  `playingRef` synchronously and the window closes. The field is absent in every
 *  session with no pending break (one null test per batch — the trace's
 *  zero-cost-when-off rule). */
function traceBreakPendingField(): { traceBreakPending?: true } {
  return tracePendingBreak !== null ? { traceBreakPending: true } : {};
}
/** The batch that ends now was ended by a Stop Event. Said on its `stepped` already, because the
 *  main thread sends the next batch from there: the `stopEvent` message behind it is too late. */
let batchStopped = false;
function sendStoppable(stoppedByEvent: string | null): void {
  batchStopped = stoppedByEvent !== null;
  try { sendColors(); } finally { batchStopped = false; }
}

/** What every `stepped` carries besides the board: also the model attributes that rules set,
 *  for the sliders, and which change from the sliders they were computed with. */
function steppedExtras(): { traceBreakPending?: true; stopped?: true; modelAttrs?: Record<string, number>; modelAttrsSeq?: number } {
  const ended = { ...traceBreakPendingField(), ...(batchStopped ? { stopped: true as const } : {}) };
  if (ruleUse.sets.length === 0) return ended;
  const modelAttrs = Object.fromEntries(ruleUse.sets.map(key => [key, Number(cachedModelAttrs[key])]));
  return { ...ended, modelAttrs, modelAttrsSeq };
}

function sendColors(): void {
  const ackId = stepAckId;
  stepAckId = undefined;
  // Only build indicators payload when there are entries (avoids overhead when no indicators)
  const hasStandalone = standaloneIds.length > 0;
  const hasLinked = linkedDefs.length + agentLinkedDefs.length > 0;
  // GRA P6 — refresh the graph-global metrics from the SETTLED agent graph (the
  // structural phase has already run for this batch). No-op when none declared.
  computeGraphIndicators();
  showAgentCounts();
  // Agent mappings below see the indicators of the board they paint. The next generation
  // begins with the same board, so this is not measured twice.
  measureForRules();
  const hasGraph = graphDefs.length > 0;
  let indicators: Record<string, number | Record<string, number> | Record<string, number[]>> | undefined;
  if (hasStandalone || hasLinked || hasGraph) {
    indicators = {};
    for (const { idx, id } of standaloneIds) {
      indicators[id] = cachedIndicators[idx]!;
    }
    for (const id of Object.keys(linkedResults)) {
      const result = linkedResults[id]!;
      const def = linkedDefs.find(d => d.id === id) ?? agentLinkedDefs.find(d => d.id === id);
      if (def && def.aggregation === 'frequency'
          && def.trackedValues && def.trackedValues.length
          && result && typeof result === 'object') {
        // Categorical (bool/tag) frequency: ship only the user-selected categories
        // so a dominant category (e.g. solvent) doesn't flatten the rest on a
        // shared Y-axis. Values are number (generation axis) or number[] (spatial);
        // copy either through. Single filter point ÃƒÂ¢Ã¢â‚¬Â¡Ã¢â‚¬â„¢ covers JS / WASM / WebGPU.
        const src = result as Record<string, number | number[]>;
        const filtered: Record<string, number | number[]> = {};
        for (const k of def.trackedValues) { if (k in src) filtered[k] = src[k]!; }
        indicators[id] = filtered as unknown as Record<string, number>;
      } else {
        indicators[id] = result;
      }
    }
    // GRA P6 — graph metrics ride the SAME id-keyed payload, so every existing
    // consumer (chart history, end conditions, the Overseer's O.indicator) reads
    // them with no change: scalars are numbers, degreeHistogram is a frequency map.
    for (const id of Object.keys(graphResults)) indicators[id] = graphResults[id]!;
  }
  // Build glyph payload when the model uses setCellGlyph AND there are any
  // non-zero entries. Quick-scan via a single-pass length-aware probe (cheap
  // even at 5000Ãƒâ€šÃ‚Â²: ~5ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“10 ms typed-array scan worst case, often early-exits
  // on a small region of zeros). Sent as detached Uint32Array transfers.
  let glyphsPayload: { codes: Uint32Array; colors: Uint32Array } | undefined;
  if (glyphCodes && glyphColors) {
    let any = false;
    for (let i = 0; i < glyphCodes.length; i++) {
      if (glyphCodes[i] !== 0) { any = true; break; }
    }
    if (any) {
      glyphsPayload = {
        codes: new Uint32Array(glyphCodes),
        colors: new Uint32Array(glyphColors),
      };
    }
  }

  // Bond-Graph Agents ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â attach a render snapshot (copies of the live region)
  // so the entity renderer + nearest-agent picker have current positions every
  // frame. Cheap (maxAgents is small); copies, so the engine keeps its SoA.
  // "Skip Isolated Empty Cells" observability: the live active-cell count
  // (-1 = the feature is configured on but not engaged — invalid config /
  // excluded combination / the WebGPU target, whose GPU dispatch runs the full
  // grid and never maintains the CPU active set — so the full loop is running).
  // Undefined when off. Without the WebGPU arm this showed a STALE init-time
  // count while the GPU evolved the grid.
  const sieActive = sieActiveCount();
  let agentsPayload: ReturnType<typeof snapshotAgentsForRender> | undefined;
  // A1 direct render: in FREE mode (render active + UI-sync off) the GPU renders
  // the frame, so ship NO agents payload — just a live-count scalar (stats chip).
  let agentLiveCount: number | undefined;
  const agentRenderFree = agentRenderActive && !agentUiSync;
  const agentTransfers: ArrayBuffer[] = [];
  if (agentStore && agentStore.highWater > 0) {
    // Agent Output Mappings: recolour from the active agent viewer before
    // snapshotting (no-op when the model has no agent mappings ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â agents are then
    // coloured by the behaviour's Set Cell Looks during the step).
    // A stale store is of an older picture, and the card has made the colors of this one.
    if (!agentStoreStale) runAgentColorPass();
    // Present the current frame when direct render is active and the resident
    // batch didn't already present it (per-gen path, mutations). Reads the CPU
    // store, so skip when a free-mode batch left it stale (already presented).
    if (agentRenderActive && !agentBatchPresented && !agentStoreStale) presentAgentsIfActive();
    if (agentRenderFree) { agentLiveCount = agentStore.liveCount; agentBatchPresented = false; }
    else {
    agentsPayload = snapshotAgentsForRender(agentStore, hasAgentSprites, agentSnapshotVelocity);
    agentTransfers.push(
      agentsPayload.x.buffer, agentsPayload.y.buffer,
      agentsPayload.radius.buffer,
      agentsPayload.alive.buffer, agentsPayload.colors.buffer,
      agentsPayload.bonds.buffer,
    );
    // vx/vy ship only for sprite models (P2 slim — the orientToVelocity heading
    // is their sole consumer); the length-0 placeholders SHARE one buffer, so
    // transferring them unconditionally would list a duplicate ArrayBuffer.
    if (agentsPayload.vx.length > 0) agentTransfers.push(agentsPayload.vx.buffer, agentsPayload.vy.buffer);
    // z/vz are length-0 placeholders in 2D (the A1 snapshot gate) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â transfer them
    // only when 3D populated them, else an empty buffer is harmlessly cheap but
    // we skip it for symmetry with the gate.
    if (agentsPayload.z.length > 0) agentTransfers.push(agentsPayload.z.buffer);
    if (agentsPayload.vz.length > 0) agentTransfers.push(agentsPayload.vz.buffer);
    // Sprites: same gate ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â only ship the per-agent buffers when the model has sprites.
    if (agentsPayload.spriteIds.length > 0) agentTransfers.push(agentsPayload.spriteIds.buffer, agentsPayload.spriteFrames.buffer, agentsPayload.spriteRotations.buffer, agentsPayload.spriteScales.buffer);
    }
    agentBatchPresented = false;
  } else if (agentStore) {
    if (agentRenderFree) {
      agentLiveCount = 0;
      if (agentRenderActive && !agentBatchPresented && !agentStoreStale) presentAgentsIfActive();
      agentBatchPresented = false;
    } else {
    // Empty store ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â still tell the main thread so it clears any stale agents.
    agentsPayload = { highWater: 0, liveCount: 0, x: new Float32Array(0), y: new Float32Array(0), z: new Float32Array(0), vx: new Float32Array(0), vy: new Float32Array(0), vz: new Float32Array(0), radius: new Float32Array(0), alive: new Uint8Array(0), colors: new Uint8ClampedArray(0), bonds: new Int32Array(0), spriteIds: new Int32Array(0), spriteFrames: new Float32Array(0), spriteRotations: new Float32Array(0), spriteScales: new Float32Array(0) };
    }
  }

  // P7 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â when WebGPU direct render is active, the OffscreenCanvas already
  // holds the latest frame; skip the colors transfer entirely. Main-thread
  // draw() detects this and only does the zoom/pan composite. Exception:
  // when GIF recording is on, finalizeStepWebGPU populated the `colors`
  // mirror via readback so the main thread can capture frames.
  // E2 composite: the shared canvas already holds grid+agents (composited above
  // via presentAgentsIfActive) — ship no grid `colors`; the main thread blits the
  // composite.
  // L1: the 3D voxel render in free mode is the same deal — the worker already
  // presented the frame into the transferred canvas, so ship no `colors` (they
  // were never read back either; see finalizeStepWebGPU's wantColors).
  // ⚠ The capture escape hatch applies to BOTH families. It used to cover only
  // gridDisplayOwnedByGpu(), so under the E2 composite (a 2D grid+agents model
  // with both layers on WebGPU — Chemotaxis) the colours were suppressed even
  // while recording, and the simulation-scope capture — which re-renders the
  // grid from this mirror — drew agents over a grid frozen at whatever was last
  // shipped: the reported "the GIF records the agents but not the grid".
  if ((gridDisplayOwnedByGpu() || agentCompositeActive) && !recordingNeedsColors) {
    if (glyphsPayload) {
      self.postMessage(
        { type: 'stepped', ...steppedExtras(), generation, indicators, sieActive, reqId: ackId, glyphCodes: glyphsPayload.codes, glyphColors: glyphsPayload.colors, agents: agentsPayload, agentLiveCount },
        { transfer: [glyphsPayload.codes.buffer, glyphsPayload.colors.buffer, ...agentTransfers] },
      );
    } else {
      self.postMessage({ type: 'stepped', ...steppedExtras(), generation, indicators, sieActive, reqId: ackId, agents: agentsPayload, agentLiveCount }, { transfer: agentTransfers });
    }
    postInspectCellsData();
    scheduleStateCounts();
    return;
  }
  // Agents-only (CA Grid off): the colours buffer is STATIC after init ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no cell
  // step / colour pass rewrites it ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so copy+transfer it only while dirty (the
  // main thread keeps its last colorsRef when `colors` is absent, exactly like
  // the WebGPU direct-render branch above). At agent-world scales this is the
  // difference between a usable sim and copying WÃƒâ€šÃ‚Â·HÃƒâ€šÃ‚Â·DÃƒâ€šÃ‚Â·4 bytes every step.
  if (!gridCellsEnabled && (!colorsDirty || colors.length === 0)) {
    self.postMessage({ type: 'stepped', ...steppedExtras(), generation, indicators, sieActive, reqId: ackId, agents: agentsPayload, agentLiveCount }, { transfer: agentTransfers });
    postInspectCellsData();
    scheduleStateCounts();
    return;
  }
  const copy = new Uint8ClampedArray(colors);
  colorsDirty = false;
  if (glyphsPayload) {
    self.postMessage(
      { type: 'stepped', ...steppedExtras(), generation, colors: copy, indicators, sieActive, reqId: ackId, glyphCodes: glyphsPayload.codes, glyphColors: glyphsPayload.colors, agents: agentsPayload, agentLiveCount },
      { transfer: [copy.buffer, glyphsPayload.codes.buffer, glyphsPayload.colors.buffer, ...agentTransfers] },
    );
  } else {
    self.postMessage(
      { type: 'stepped', ...steppedExtras(), generation, colors: copy, indicators, sieActive, reqId: ackId, agents: agentsPayload, agentLiveCount },
      { transfer: [copy.buffer, ...agentTransfers] },
    );
  }
  postInspectCellsData();
  scheduleStateCounts();
}

// ---------------------------------------------------------------------------
// STATE COUNTS — how many are in each state of the diagram on screen
//
// Asked for by the diagram editor (`setStateCounts`) while its Counts box is ticked, and
// answered with the picture: whatever posts a `stepped` schedules one, a few times a second
// at most. The last picture before a pause is always counted, because the timer is only
// ever late, never dropped.
// ---------------------------------------------------------------------------
let stateCountsOf: string | null = null;
let stateCountsTimer: ReturnType<typeof setTimeout> | null = null;
/** Not before this time. The pause after a count is a multiple of what it took, so that a
 *  board of 25 million cells is slowed by a few percent too, and no more. */
let stateCountsFrom = 0;
/** One is due as soon as the batch that is running ends: half a generation is no state. */
let stateCountsWaiting = false;
/** While one is made: null none, true when another picture came meanwhile. */
let stateCountsAgain: boolean | null = null;
/** On the graphics card most of the time is waiting for its turn, not counting. */
const STATE_COUNTS_MIN_MS = 250, STATE_COUNTS_REST = { cpu: 25, gpu: 5 };

function scheduleStateCounts(): void {
  if (stateCountsAgain !== null) stateCountsAgain = true;
  if (stateCountsOf === null || stateCountsTimer !== null || stateCountsAgain) return;
  stateCountsTimer = setTimeout(() => {
    stateCountsTimer = null;
    if (asyncStepBatchInFlight) stateCountsWaiting = true;
    else void postStateCounts();
  }, Math.max(0, stateCountsFrom - performance.now()));
}

async function postStateCounts(): Promise<void> {
  const attributeId = stateCountsOf, at = generation, from = performance.now();
  if (attributeId === null) return;
  const agents = agentAttrs.some(a => a.id === attributeId), list = agents ? agentAttrs : cellAttrs;
  const attr = list.find(a => a.id === attributeId), options = attr?.tagOptions?.length ?? 0, s = agentStore;
  const owners = subAttrInfo(attr as unknown as Attribute | undefined, { attributes: list as unknown as Attribute[] })?.owners ?? [];
  const onCpu = (values: Record<string, ArrayLike<number>>, n: number, alive?: ArrayLike<number>): StateCounts | null =>
    (values[attributeId] ? countStates(values[attributeId], options, owners.map(o => ({ values: values[o.parent.id]!, allowed: o.values })), n, alive) : null);
  const onGpu = !agents && useWebGPU && !!webgpuRuntime?.stepReady && gpuOwnsAttrs;
  let found: StateCounts | null = null;
  stateCountsAgain = false;
  try {
    if (agents && s) {
      if (agentStoreStale) {
        // Nothing may step the agents while they are read back.
        asyncStepBatchInFlight = true;
        try { await ensureAgentStoreFresh(); } finally { endAsyncStepBatch(); }
      }
      if (s === agentStore) found = onCpu(s.attrRead, s.highWater, s.alive);
    } else if (attr && gridCellsEnabled) {
      // The values may be on the graphics card only: 100 MB on the largest boards.
      found = onGpu ? await countStatesOnGpu(webgpuRuntime!, attributeId, options, owners) : onCpu(readAttrs, total);
    }
  } catch { /* the graphics card runtime was replaced meanwhile: the next picture counts again */ }
  const now = performance.now();
  stateCountsFrom = now + Math.max(STATE_COUNTS_MIN_MS, (now - from) * (onGpu ? STATE_COUNTS_REST.gpu : STATE_COUNTS_REST.cpu));
  const again = stateCountsAgain;
  stateCountsAgain = null;
  if (again) scheduleStateCounts();
  if (found && stateCountsOf === attributeId) self.postMessage({ type: 'stateCounts', attributeId, generation: at, ...found });
}

// ---------------------------------------------------------------------------
// RULE TRACE (P2) — the worker half
//
// WHAT THIS IS. One cell's (or one agent's) rule is RE-EVALUATED, against the
// live state, by a TRACE BUILD of the JS reference compile (`compileGraph(…,
// { trace: true })` — a single-element body that records every value port and
// every flow node). It runs inside `traceRunner`'s write-recording sandbox, so
// the engines — JS / WASM / WebGPU, 2D / 3D, cells / agents — are neither
// instrumented nor changed. The trace is a SIDE COMPUTATION; nothing here is on
// the path of a generation.
//
// ZERO COST WHEN OFF. Every hook below starts with a `traceCellTarget === null
// && traceAgentTarget === null` test (usually via `traceArmed()`), so a session
// with no target pays one null check per batch — no readback, no per-generation
// work, no message.
//
// THE INVARIANTS (plan §0, impact map §13)
//   I2  THE TRACE NEVER WRITES ENGINE STATE. Enforced in `traceRunner` (every
//       argument wrapped by kind); this file's duty is to hand it the REAL
//       buffers and never to apply what comes back. `writes` is a report.
//   I3  A TRACE READS FRESH STATE. Under GPU ownership the trace is preceded by
//       `ensureCpuAttrsFresh()` / `ensureAgentStoreFresh()` — the existing
//       one-shots. The trace is a READER: it never clears `gpuOwnsAttrs` /
//       `agentStoreStale` itself (only those one-shots may).
//   I4  A BREAKPOINT PAUSES BEFORE THE GENERATION IS APPLIED, fires ONCE per
//       generation (`traceBreakGen`), and breaking a batch DROPS the queued
//       reqId-less `step` messages — the `cancelStep` rule, or the play loop
//       replays a whole batch straight through the pause.
//
// THE CADENCE (impact map §4)
//   SAMPLED (default)  — one trace per root per BATCH, taken at the batch END.
//       That state is the post-batch state, i.e. the PRE-step state of the next
//       generation: "the board on screen → what it does next".
//   EVERY GENERATION   — `everyGen` (the main thread sets it while breakpoints
//       exist or the user is stepping): trace BEFORE each generation, and break
//       if a breakpoint id appears. Costs one extra single-element evaluation
//       per generation, and (on WebGPU) one readback — which is why it is opt-in
//       and why it makes a model residency-INELIGIBLE (see agentResidentEligible).
//   ON DEMAND          — `requestTrace`, and after every state-changing event
//       (paint / import / load / reset / recompile), coalesced through a
//       microtask so a burst of paints traces once.
//
// The Overseer never traces: its batches carry a `reqId` and are a fixed-count
// ensemble run — a break would silently bias the statistics.
// ---------------------------------------------------------------------------

/** The traced CELL (a flat index — dimension-blind, so 2D and 3D are one path)
 *  and the traced AGENT (a slot id). A grid+agents model can carry one of each;
 *  each drives its own graph's roots. */
let traceCellTarget: number | null = null;
let traceAgentTarget: number | null = null;
/** True while anything is traced — the one test every hook opens with. */
function traceArmed(): boolean { return traceCellTarget !== null || traceAgentTarget !== null; }

type TraceRootKind = 'cell' | 'agent' | 'global';

interface TraceFnEntry {
  fn: (...args: unknown[]) => unknown;
  /** The emitted fn's FULL parameter list — `runTrace` names its sandbox
   *  wrappers from this (it is the only way it can tell `_rngState` from a cell
   *  attribute buffer) and cuts the arg list to the declared count. */
  paramNames: string[];
  /** Does the root take an ELEMENT, or is it global (grid init, a periodic
   *  event, agent init)? */
  kind: TraceRootKind;
  /** WHICH graph the root belongs to — a global root still belongs to the cell
   *  or the agent side, and that decides which freshness one-shot precedes it. */
  side: 'cell' | 'agent';
  /** Periodic roots only — the worker fires them on its own cadence test, the
   *  same `generation % period === phase` the engine's copy uses. Pairing by
   *  index with `gridPeriodicFns` would drift the moment one of them failed to
   *  eval. */
  period?: number;
  phase?: number;
  /** STATIC approximation markers, scanned ONCE from the emitted text (see
   *  `traceApproximate`). */
  usesRng: boolean;
  usesIndicatorWrite: boolean;
  /** Places in `_indicators` that the root reads. */
  readsIndicators: number[];
  /** It looks for nearby agents. */
  usesAgentHash: boolean;
}

/** Root key → the eval'd trace fn. Keyed by `traceProtocol`'s root keys, which
 *  are the keys `compile.ts` writes into `trace.paramNames`. */
const traceFns = new Map<TraceRootKey, TraceFnEntry>();
/** LOWERED node ids. The main thread resolves user ids through the origin table
 *  before sending, so the worker only ever does set membership. */
let traceBreakIds = new Set<string>();
let traceEveryGen = false;
/** Breakpoints on states, and whether the traced element was in each of them before the
 *  generation that is running; null outside one. */
let traceBreakStates: TraceStateBreak[] = [];
let traceStatesBefore: boolean[] | null = null;
/** The generation a breakpoint already fired on — a breakpoint fires ONCE per
 *  generation, so the `step` that resumes runs that generation through. */
let traceBreakGen = -1;
/** Monotonic reply id, so the UI can drop an out-of-order arrival. */
let traceSeq = 0;
/** A break that has fired and is waiting for its batch to post `stepped` first
 *  (invariant I4's ordering). */
let tracePendingBreak: { root: TraceRootKey; gen: number; nodeId: string; entered?: string } | null = null;
/** Which RULE root the last breakpoint hit came from — set beside the hit so the
 *  break message names the root without threading it back through two returns. */
let traceLastHitRoot: TraceRootKey = TRACE_ROOT_STEP;
/** Coalescing latch for the on-demand cadence (a paint drag posts one message
 *  per frame; a stroke must trace ONCE). */
let traceRequestPending = false;
/** THE SAMPLED CADENCE'S FLOOR (P7b / review finding F13).
 *
 *  "One trace per root per BATCH" is the right RULE but the wrong RATE once the
 *  batch is small: a tiny WebGPU 3D grid at G/F 1 runs ~1900 generations a
 *  second, so the sampled hook fired ~1900 times a second — each one a GPU→CPU
 *  readback stall plus a `trace` message plus a Trace-panel render (~35 React
 *  commits/s measured), for a cost of ~30% throughput on a feature nobody can
 *  read at that rate. 10 Hz is above the eye's ability to follow a changing
 *  values table and below the rate at which the readback matters.
 *
 *  ONLY the sampled cadence is throttled. The every-generation cadence is the
 *  user asking to see every generation (and is what a breakpoint runs on), and
 *  the on-demand cadence is a direct answer to a gesture — both would be lies if
 *  dropped. The throttle is leading + TRAILING: the last batch before a pause
 *  must still reach the panel, or the table would sit up to 100 ms stale exactly
 *  when the user stopped to read it. */
const TRACE_SAMPLE_MIN_MS = 100;
let traceSampledAt = 0;
let traceSampleTrailing: ReturnType<typeof setTimeout> | null = null;
/** Set by `recompile`: the fns in hand were built from the PREVIOUS graph and
 *  must not be run. The main thread's `setTrace` with fresh codes clears it (P3
 *  sends `recompile` first — the engine must not wait on the trace compile). */
let traceCodesStale = false;

/** Scan the emitted text ONCE for the things that make a trace an approximation
 *  rather than a prediction. Text tests are exact here because these are the
 *  literal token sequences the node emitters produce (GetRandomNode &co's
 *  xorshift advance, UpdateIndicator/SetIndicator's accumulator write, the
 *  spatial-hash stencil the nearby/vision nodes emit). */
function traceMarkers(code: string): Pick<TraceFnEntry, 'usesRng' | 'usesIndicatorWrite' | 'readsIndicators' | 'usesAgentHash'> {
  return {
    usesRng: code.includes('_rs = (_rs ^'),
    usesIndicatorWrite: /_indicators\[[^\]]*\]\s*(?:=[^=]|\+=|-=)/.test(code),
    readsIndicators: [...code.matchAll(/_indicators\[(\d+)\](?!\s*(?:=[^=]|\+=|-=))/g)].map(m => Number(m[1])),
    usesAgentHash: findsNearby(code),
  };
}

/** Eval one root into the registry. A failure is COLLECTED, never thrown: one
 *  broken root must not cost the others (the `compileFns` posture). */
function installTraceFn(
  errors: Array<{ root: TraceRootKey; message: string }>,
  rootKey: TraceRootKey, code: string | undefined,
  paramNames: Record<string, string[]> | undefined,
  kind: TraceRootKind, side: 'cell' | 'agent',
  cadence?: { period: number; phase: number },
): void {
  if (!code) return;
  const params = paramNames?.[rootKey];
  if (!params) {
    errors.push({ root: rootKey, message: 'the trace build shipped code but no parameter list' });
    return;
  }
  try {
    // eslint-disable-next-line no-eval
    const fn = eval(code) as (...args: unknown[]) => unknown;
    traceFns.set(rootKey, { fn, paramNames: params, kind, side, ...cadence, ...traceMarkers(code) });
  } catch (e) {
    errors.push({ root: rootKey, message: (e instanceof Error ? e.message : String(e)) });
  }
}

function installTraceCodes(codes: TraceCodes): void {
  traceFns.clear();
  traceCodesStale = false;
  const errors: Array<{ root: TraceRootKey; message: string }> = [];
  const c = codes.cell;
  if (c) {
    installTraceFn(errors, TRACE_ROOT_STEP, c.stepCode, c.paramNames, 'cell', 'cell');
    installTraceFn(errors, TRACE_ROOT_INIT, c.initCode, c.paramNames, 'cell', 'cell');
    installTraceFn(errors, TRACE_ROOT_GRID_INIT, c.gridInitCode, c.paramNames, 'global', 'cell');
    for (const p of c.gridPeriodicCodes ?? []) {
      installTraceFn(errors, p.rootKey, p.code, c.paramNames, 'global', 'cell', { period: p.period, phase: p.phase });
    }
    for (const ic of c.inputColorCodes ?? []) {
      // inputColor / division / the agent input mapping declare `idx` THEMSELVES
      // (they are already single-element roots), so they take only `_tr` as a
      // trailing arg — `runTrace` reads that off `paramNames`, not off `kind`.
      installTraceFn(errors, traceInputColorKey(ic.mappingId), ic.code, c.paramNames, 'cell', 'cell');
    }
    for (const om of c.outputMappingCodes ?? []) {
      installTraceFn(errors, traceOutputMappingKey(om.mappingId), om.code, c.paramNames, 'cell', 'cell');
    }
  }
  const a = codes.agent;
  if (a) {
    installTraceFn(errors, TRACE_ROOT_AGENT_BEHAVIOUR, a.behaviourCode, a.paramNames, 'agent', 'agent');
    installTraceFn(errors, TRACE_ROOT_AGENT_INIT, a.initCode, a.paramNames, 'global', 'agent');
    installTraceFn(errors, TRACE_ROOT_AGENT_DIVISION, a.divisionCode, a.paramNames, 'agent', 'agent');
    for (const p of a.periodicCodes ?? []) {
      installTraceFn(errors, p.rootKey, p.code, a.paramNames, 'global', 'agent', { period: p.period, phase: p.phase });
    }
    for (const om of a.outputMappingCodes ?? []) {
      installTraceFn(errors, traceAgentOutputMappingKey(om.mappingId), om.code, a.paramNames, 'agent', 'agent');
    }
    for (const im of a.inputMappingCodes ?? []) {
      installTraceFn(errors, traceAgentInputMappingKey(im.mappingId), im.code, a.paramNames, 'agent', 'agent');
    }
  }
  if (errors.length > 0) self.postMessage({ type: 'traceCompileErrors', errors });
}

/** The target no longer exists. Clear it (the FNS stay — the model didn't
 *  change) and say why, so the UI can drop its chip and its marks. */
function loseTraceTarget(kind: 'cell' | 'agent', reason: string): void {
  if (kind === 'cell') traceCellTarget = null; else traceAgentTarget = null;
  self.postMessage({ type: 'traceTargetLost', kind, reason });
}

/** Is the cell target still a cell of this grid? Posts + clears if not. */
function traceCellIdx(): number | null {
  const idx = traceCellTarget;
  if (idx === null) return null;
  if (!gridCellsEnabled) { loseTraceTarget('cell', 'the model no longer has a cell grid'); return null; }
  if (idx < 0 || idx >= total) {
    loseTraceTarget('cell', `the traced cell (index ${idx}) is outside the current grid of ${total} cells`);
    return null;
  }
  return idx;
}

/** Is the agent target still alive? Posts + clears if not (a traced agent dying
 *  is the ordinary end of an agent trace session). */
function traceAgentId(): number | null {
  const id = traceAgentTarget;
  if (id === null) return null;
  const s = agentStore;
  if (!s) { loseTraceTarget('agent', 'the model no longer has agents'); return null; }
  if (id < 0 || id >= s.highWater || !s.alive[id]) {
    loseTraceTarget('agent', `the traced agent (#${id}) is no longer alive`);
    return null;
  }
  return id;
}

/** Why this trace is an APPROXIMATION rather than a prediction of the element's
 *  next state. Honest and conservative — a false "exact" is far worse than a
 *  false "approximate", because the whole feature is an explanation.
 *
 *  STATIC (from the emitted text, scanned once):
 *   - RNG. The sandbox draws from a PRIVATE stream seeded from (element,
 *     generation) so a re-trace is stable and the engine's shared stream is not
 *     advanced (D1) — which necessarily means different draws from the real run.
 *   - INDICATOR ACCUMULATION. `updateIndicator` / `setIndicator` mutate one
 *     shared accumulator that every OTHER element also writes this generation;
 *     a single-element trace sees only its own contribution.
 *  DYNAMIC (from the run's state):
 *   - ASYNCHRONOUS cells / agents: the element's real turn comes after some of
 *     its neighbours have already written THIS generation, and the trace reads
 *     the state as of now.
 *   - A CELL trace on a model whose agents deposit into the field: the agent
 *     step runs BEFORE the cell step, so this generation's deposit is not in the
 *     numbers the trace read (the trace is taken before the generation, which is
 *     what a breakpoint means).
 *   - A PERIODIC EVENT of this generation changes more than model attributes, and it
 *     too runs after the trace was taken (`foretellEvents`).
 *
 *  RETURNS THE TERM, not a boolean (P7b / review finding F6). The main thread can
 *  see the MODEL but not the emitted text, so a panel
 *  guessing the sentence from the model alone had nothing to say about the
 *  commonest term of all — a synchronous, agent-free rule that accumulates an
 *  indicator — and printed the circular "approximate — see the badge for why".
 *  The term travels on the reply; the panel owns the wording (impact map D3).
 *
 *  ONE term, first-fired, ordered by how much it moves the answer: an
 *  out-of-order turn beats a shared accumulator beats a deposit that has not
 *  landed yet beats a different random draw.
 */
function traceApproximateTerm(entry: TraceFnEntry, isRule: boolean): TraceApproximateTerm | null {
  // An event is traced just before it runs, and nobody else has a turn meanwhile.
  if (entry.kind === 'global') return entry.usesRng ? 'rng' : null;
  const eventsAhead = isRule && traceAhead === 'unknown';
  if (entry.side === 'cell') {
    if (updateMode === 'asynchronous') return 'asyncCells';
    if (eventsAhead) return 'periodicEvents';
    if (entry.usesIndicatorWrite) return 'indicators';
    // The agents' step comes between this trace and the cells' step.
    if (isRule && agentStore && simulateAgents && entry.readsIndicators.some(i => agentWriteSlots.includes(i))) return 'agentIndicators';
    if (agentStore && simulateAgents && agentUsesField) return 'agentField';
    if (entry.usesRng) return 'rng';
    return null;
  }
  if (agentStore && !agentStore.syncAttrs) return 'asyncAgents';
  if (eventsAhead) return 'periodicEvents';
  if (entry.usesIndicatorWrite) return 'indicators';
  if (entry.usesRng) return 'rng';
  return null;
}

/** The first breakpoint id in an event log, or null. Value (`v`) and flow (`f`)
 *  records both count: a breakpoint on a pure value node must fire even though
 *  no flow record carries its id. */
function traceFirstBreak(events: TraceEvent[]): string | null {
  if (traceBreakIds.size === 0) return null;
  for (const e of events) {
    if (e[0] === 'f' || e[0] === 'v') { if (traceBreakIds.has(e[1])) return e[1]; }
  }
  return null;
}

/** RULE TRACE (P5) — the traced element's CURRENT state, at the trace point.
 *
 *  The Values tab is a `current → next` table: `writes` supply NEXT, and this
 *  supplies CURRENT. It is read HERE, beside the trace, rather than from a
 *  later `getState`, because a trace taken before generation N must be paired
 *  with the state generation N's rule actually read — the two would drift by a
 *  generation the moment the simulation is playing.
 *
 *  Deliberately mirrors the two on-demand inspector readers so there is one
 *  vocabulary for "the element's state": `postInspectCellsData` for a cell
 *  (every cell attribute + `orientation` when variegated) and the
 *  `getAgentState` case for an agent (every agent attribute + the engine
 *  fields, gated ones falling back to their typed default exactly as there).
 *
 *  ⚠ FRESHNESS IS THE CALLER'S (I3). Every trace site already runs behind
 *  `traceFreshFor` / the `ensureCpuAttrsFresh` + `ensureAgentStoreFresh`
 *  one-shots, so the mirrors this reads are the ones the trace itself read. It
 *  never triggers a readback of its own — that would be a per-generation GPU
 *  cost for a presentation field.
 *
 *  A GLOBAL root (grid init, a periodic event) has no element: it returns
 *  undefined and the reply simply carries no snapshot.
 *
 *  Attributes by id. What is not an attribute has a `#`: an attribute may well have the id
 *  `age` or `x`, and would show the other value. */
function traceSnapshot(target: TraceTarget): Record<string, number> | undefined {
  if (target.kind === 'cell') {
    const idx = target.idx;
    if (idx < 0 || idx >= total) return undefined;
    const out: Record<string, number> = {};
    for (const attr of cellAttrs) {
      const arr = readAttrs[attr.id];
      if (arr) out[attr.id] = arr[idx]!;
    }
    if (orientationReadView) out['#orientation'] = orientationReadView[idx]!;
    return out;
  }
  const s = agentStore;
  const id = target.id;
  if (!s || id < 0 || id >= s.highWater || !s.alive[id]) return undefined;
  const out: Record<string, number> = {};
  for (const spec of s.attrSpecs) { const a = s.attrRead[spec.id]; if (a) out[spec.id] = a[id]!; }
  out['#x'] = s.x[id]!; out['#y'] = s.y[id]!;
  out['#vx'] = s.vx[id]!; out['#vy'] = s.vy[id]!;
  if (s.worldDepth > 1) { out['#z'] = s.z[id]!; out['#vz'] = s.vz[id]!; }
  out['#radius'] = s.radius[id]!;
  // A gated-OFF field is a zero-length array, so the read is `undefined` —
  // report the typed default rather than shipping a NaN (the `getAgentState`
  // safety catch, same reasoning).
  if (s.targetRadius.length > 0) out['#targetRadius'] = s.targetRadius[id] ?? 0;
  out['#age'] = s.age[id] ?? 0;
  out['#bondDegree'] = s.bondCount[id] ?? 0;
  out['#density'] = s.density[id] ?? 0;
  return out;
}

/** Run ONE root and post its trace. SYNCHRONOUS on purpose: several call sites
 *  (Reset's init roots, a paint's input mapping, a division) must trace the
 *  PRE-state, and an `await` there would let the real run happen first. The
 *  async freshness (I3) is the CALLER's, through `traceFreshFor`.
 *
 *  Returns the lowered id of the first breakpoint hit, or null. */
function traceRootSync(
  rootKey: TraceRootKey, args: unknown[], elementIdx: number | undefined, target: TraceTarget,
): string | null {
  if (traceCodesStale) return null;
  const entry = traceFns.get(rootKey);
  if (!entry) return null;
  // The colours are those of the board now; the rules run after the events.
  const isRule = rootKey === TRACE_ROOT_STEP || rootKey === TRACE_ROOT_AGENT_BEHAVIOUR;
  const ahead = isRule && traceAhead !== 'unknown' ? traceAhead : null;
  let result;
  try {
    result = runTrace({
      fn: entry.fn, args: ahead ? args.map(a => (a === cachedModelAttrs ? ahead : a)) : args, paramNames: entry.paramNames,
      ...(elementIdx !== undefined ? { elementIdx } : {}),
      generation, maxEvents: TRACE_MAX_EVENTS,
      // An aliased buffer (async `r === w`) gets ONE shadow so a self-read after
      // a self-write sees the write — the engine's own single-buffer semantics.
      // The ONE case where the CPU aliases what the engine does not is the
      // WebGPU sync grid whose separate write buffer was dropped for memory
      // (`attrWriteAliased`): the GPU still steps double-buffered, so the trace
      // keeps two shadows there and reads stay pre-state.
      sharedProxies: !(entry.side === 'cell' && attrWriteAliased && updateMode !== 'asynchronous'),
    });
  } catch (e) {
    if (e instanceof TraceSandboxEscape) {
      // A node emitter started calling `.subarray` / `.slice` on a parameter —
      // i.e. the sandbox can no longer promise I2. LOUD, and the session stops:
      // running on would be running unsandboxed.
      traceFns.clear();
      traceCellTarget = null; traceAgentTarget = null;
      self.postMessage({ type: 'error', message: '[trace] ' + e.message });
      self.postMessage({ type: 'traceTargetLost', kind: 'both', reason: 'the trace sandbox was breached (see the error above)' });
      return null;
    }
    throw e;
  }
  const events = result.events as TraceEvent[];
  const writes = result.writes as TraceWrite[];
  // Read AFTER the run, never before: the sandbox writes nothing to the live
  // buffers (I2), so the two orders agree — and reading here keeps the snapshot
  // out of the path of a root that bails early.
  const snapshot = traceSnapshot(target);
  const approxTerm = traceApproximateTerm(entry, isRule);
  self.postMessage({
    type: 'trace', seq: ++traceSeq, root: rootKey, gen: generation, target,
    events, writes, truncated: result.truncated, approximate: approxTerm !== null,
    ...(approxTerm !== null ? { approximateReason: approxTerm } : {}),
    ...(snapshot !== undefined ? { snapshot } : {}),
    ...(result.error !== undefined ? { error: result.error } : {}),
  });
  return traceFirstBreak(events);
}

/** Every message whose handler changes what a trace would read. The ON-DEMAND
 *  cadence re-traces after each of them (`step` is NOT here: the batch loops
 *  own their own cadence, and a per-batch double trace is exactly the waste the
 *  sampled rule avoids). */
const TRACE_RETRACE_TYPES = new Set<string>([
  // `paint` and `reset` are deliberately ABSENT: both finish on an asynchronous
  // arm under WebGPU and schedule from their own continuation, where the state
  // is actually applied. Listing them here too would post one trace of the
  // PRE-mutation state before the real one on those arms.
  'paintManual', 'writeRegion', 'clearRegion', 'importImage', 'importGridValues',
  'loadState', 'recompile', 'setRngSeed', 'updateModelAttrs', 'updateLookupTable',
  'seedAgents', 'createAgent', 'killAgents', 'paintAgents', 'paintAgentsColor', 'spawnAgentsBrush',
  'clearAgents', 'pasteAgents', 'moveAgents', 'nudgeAgents', 'formBond', 'breakBond', 'setBondState',
]);

/** A GLOBAL root (grid init, a periodic event, agent init) has no element, but
 *  the reply still names the session's target so the UI can file the trace under
 *  the element the user is watching. */
function traceGlobalTarget(): TraceTarget {
  if (traceCellTarget !== null) return { kind: 'cell', idx: traceCellTarget };
  if (traceAgentTarget !== null) return { kind: 'agent', id: traceAgentTarget };
  return { kind: 'cell', idx: -1 };
}

/** Trace every PERIODIC root of one side that is due on this generation, before
 *  the engine fires its own copies. Args are built lazily so a model with no
 *  periodic trace root pays nothing. */
function traceDuePeriodicRoots(side: 'cell' | 'agent', args: () => unknown[]): void {
  if (!traceArmed() || traceFns.size === 0 || traceCodesStale) return;
  let built: unknown[] | null = null;
  for (const [key, entry] of traceFns) {
    if (entry.side !== side || entry.kind !== 'global' || entry.period === undefined || entry.phase === undefined) continue;
    if (generation % entry.period !== entry.phase) continue;
    if (built === null) built = args();
    traceRootSync(key, built, undefined, traceGlobalTarget());
  }
}

/** I3 — pull the GPU state down before a trace READS the CPU mirror, and ONLY
 *  when it is actually stale. The conditions MIRROR the one-shots' own guards,
 *  so this returns `null` — no promise, no microtask — in every case where the
 *  one-shot would have returned immediately. That is what lets the synchronous
 *  G/F-1 step path trace in line (it is a JS/WASM grid with CPU agents by
 *  construction: both GPU branches of the `step` handler return before it), and
 *  what keeps a non-GPU session free of scheduling noise.
 *
 *  The trace is a READER: it calls the one-shots, and NEVER clears
 *  `gpuOwnsAttrs` / `agentStoreStale` itself. */
function traceAwaitFreshness(): Promise<void> | null {
  const needCell = traceCellTarget !== null && useWebGPU && !!webgpuRuntime?.stepReady && gpuOwnsAttrs;
  const needAgent = traceAgentTarget !== null && agentStoreStale && !!agentWebgpuRuntime && !!agentStore;
  if (!needCell && !needAgent) return null;
  return (async () => {
    if (needCell) await ensureCpuAttrsFresh();
    if (needAgent) await ensureAgentStoreFresh();
  })();
}

/** What the periodic events of the coming generation do to the model attributes, for the
 *  rules that run after them: a state machine of the whole model may change its state just
 *  now. Null: nothing. 'unknown': they change something else too, or by chance. */
let traceAhead: Record<string, unknown> | 'unknown' | null = null;

/** Run the due events in the sandbox, in their order (`runPeriodicEvents`), each with the
 *  model attributes the ones before it left. An event that works on cells is not run: that
 *  may be the whole grid. */
function foretellEvents(): Record<string, unknown> | 'unknown' | null {
  if (!generationCanAdvance() || !periodicEventsDue()) return null;
  const isDue = (p: { period?: number; phase?: number }): boolean => p.period !== undefined && generation % p.period === p.phase;
  const s = simulateAgents ? agentStore : null;
  const due = [...(gridCellsEnabled ? gridPeriodicFns.filter(isDue) : []), ...(s ? agentPeriodicFns.filter(isDue) : [])];
  const traced = (['cell', 'agent'] as const).flatMap(side => (side === 'cell' ? gridCellsEnabled : !!s)
    ? [...traceFns.values()].filter(e => e.side === side && e.kind === 'global' && isDue(e)) : []);
  if (traced.length !== due.length || gridPeriodicDue(true) || traced.some(e => e.usesRng)) return 'unknown';
  if (useWebGPU && !indicatorsPulled && ruleUse.eventIndicators.some(id => ruleUse.cellWrites.includes(id))) return 'unknown';   // the card has them
  let attrs: Record<string, unknown> = cachedModelAttrs;
  for (const e of traced) {
    const args = e.side === 'cell' ? buildLoopArgs() : buildAgentInitArgs(s!, agentBehaviourCreate, agentBehaviourAddToWorld, s!.highWater);
    const r = runTrace({ fn: e.fn, args: args.map(a => (a === cachedModelAttrs ? attrs : a)), paramNames: e.paramNames, generation, maxEvents: TRACE_MAX_EVENTS });
    if (r.error !== undefined || r.asks || r.writes.some(w => w.param !== '_stopFlag')) return 'unknown';
    attrs = r.modelAttrs ?? attrs;
  }
  return attrs;
}

/** The CELL step trace + the ACTIVE viewer's output mapping (the two roots the
 *  Trace panel shows for a cell). Assumes freshness has been dealt with.
 *
 *  ⚠ BUFFER NOTE. `buildLoopArgs()` hands the sandbox `readAttrs` / `writeAttrs`
 *  as they stand NOW. In sync mode that is the post-swap state — exactly what
 *  the next `runStep` will read — and under WASM a paint may have left
 *  `readAttrs !== attrsA`; that only changes WHICH buffer object holds the
 *  values, never the values, so the trace reads the same numbers the engine
 *  will. `runStep`'s own normalisation copy happens after this and is invisible
 *  to a reader. */
function traceCellRoots(idx: number): string | null {
  const target: TraceTarget = { kind: 'cell', idx };
  const hit = traceRootSync(TRACE_ROOT_STEP, buildLoopArgs(true, idx, true), idx, target);
  if (hit !== null) traceLastHitRoot = TRACE_ROOT_STEP;
  // The output mapping is traced for the ACTIVE viewer only — the others are not
  // on screen, and each is a whole extra evaluation. Its records are NOT
  // breakpoint-matched: the colour pass runs once per BATCH in production, so a
  // pause "before this generation" cannot be attributed to it.
  const omKey = traceOutputMappingKey(activeViewer);
  if (traceFns.has(omKey)) traceRootSync(omKey, buildLoopArgs(false, idx), idx, target);
  return hit;
}

/** The AGENT behaviour trace + the active agent viewer's output mapping. */
function traceAgentRoots(id: number): string | null {
  const s = agentStore;
  if (!s) return null;
  const target: TraceTarget = { kind: 'agent', id };
  const omKey = traceAgentOutputMappingKey(agentColorViewer);
  // The step will index the agents where they are now, and so do the colours.
  if (traceFns.get(TRACE_ROOT_AGENT_BEHAVIOUR)?.usesAgentHash || traceFns.get(omKey)?.usesAgentHash) indexAgentsNow(s);
  const hit = traceRootSync(TRACE_ROOT_AGENT_BEHAVIOUR, buildAgentLoopArgs(s), id, target);
  if (hit !== null) traceLastHitRoot = TRACE_ROOT_AGENT_BEHAVIOUR;
  if (traceFns.has(omKey)) {
    traceRootSync(omKey, buildAgentLoopArgs(s, agentColorViewer), id, target);
  }
  return hit;
}

/** Trace every targeted root against the state AS IT STANDS — no awaits, so the
 *  caller controls exactly where in a generation this lands. Returns the first
 *  breakpoint id hit (cell roots first, then agent). */
function traceCurrentStateSync(): string | null {
  if (!traceArmed() || traceFns.size === 0 || traceCodesStale) return null;
  traceAhead = foretellEvents();
  let hit: string | null = null;
  const cellIdx = traceCellIdx();
  if (cellIdx !== null) hit = traceCellRoots(cellIdx);
  const agentId = traceAgentId();
  if (agentId !== null) {
    const agentHit = traceAgentRoots(agentId);
    if (hit === null) hit = agentHit;
  }
  traceAhead = null;
  return hit;
}

/** THE SAMPLED CADENCE + `requestTrace`: trace whatever is targeted, against the
 *  state as it stands. Awaits a GPU readback only when one is owed. */
async function traceCurrentState(): Promise<void> {
  if (!traceArmed() || traceFns.size === 0 || traceCodesStale) return;
  const fresh = traceAwaitFreshness();
  if (fresh) await fresh;
  await measureForRulesOnGpu();
  traceCurrentStateSync();
}

/** THE ON-DEMAND CADENCE. Coalesced through a microtask so a paint stroke, a
 *  region write and an import that all land in one task trace ONCE. */
function scheduleTraceOfCurrentState(): void {
  if (!traceArmed() || traceFns.size === 0) return;
  if (traceRequestPending) return;
  traceRequestPending = true;
  queueMicrotask(() => {
    traceRequestPending = false;
    void traceCurrentState();
  });
}

/** THE EVERY-GENERATION CADENCE (opt-in). Called at the TOP of a generation,
 *  BEFORE anything of that generation has run, from all three batch loops.
 *  Returns true when a breakpoint hit and the generation must NOT run.
 *
 *  A breakpoint fires once per generation: `traceBreakGen` remembers the
 *  generation that already broke, so the `step` the user sends to resume runs it
 *  through (and the NEXT generation can break again). */
function traceBeforeGenerationSync(traceable: boolean): boolean {
  if (!traceable || !traceEveryGen || !traceArmed() || traceFns.size === 0 || traceCodesStale) return false;
  // A breakpoint fires ONCE per generation: the generation that already broke
  // is traced again (the panel keeps showing it) but does not break again, so
  // the `step` the user sends to resume runs it through.
  const suppressBreak = generation === traceBreakGen;
  beginGeneration();   // the trace reads what the rule is about to read
  traceStatesBefore = traceBreakStates.length > 0 ? traceBreakStates.map(tracedIsIn) : null;
  const hit = traceCurrentStateSync();
  if (hit === null || suppressBreak) return false;
  traceBreakGen = generation;
  tracePendingBreak = { root: traceLastHitRoot, gen: generation, nodeId: hit };
  return true;
}

/** Does the traced element have the tag, and one of these values in it? */
function tracedIsIn({ agents, attributeId, options }: TraceStateBreak): boolean {
  const i = agents ? traceAgentTarget : traceCellTarget, s = agentStore;
  if (i === null || (agents && !s?.alive[i])) return false;
  const list = agents ? agentAttrs : cellAttrs, values = agents ? s!.attrRead : readAttrs;
  const owners = subAttrInfo(list.find(a => a.id === attributeId) as unknown as Attribute | undefined, { attributes: list as unknown as Attribute[] })?.owners ?? [];
  const value = values[attributeId]?.[i];
  return value !== undefined && options.includes(value) && ownersMatch(owners, id => values[id]?.[i]);
}

/** Right after a generation: did the traced element come into a state with a breakpoint?
 *  The state is exact, on every engine; a trace before the generation could only foretell
 *  it. `true`: the batch ends here, and `traceBreak` follows its `stepped`. */
function traceEnteredSync(): boolean {
  const before = traceStatesBefore;
  traceStatesBefore = null;
  const hit = before && traceBreakStates.find((b, k) => !before[k] && tracedIsIn(b));
  if (!hit) return false;
  tracePendingBreak = { root: hit.agents ? TRACE_ROOT_AGENT_BEHAVIOUR : TRACE_ROOT_STEP, gen: generation - 1, nodeId: hit.elementId, entered: hit.attributeId };
  return true;
}
async function traceEntered(): Promise<boolean> {
  if (traceStatesBefore === null) return false;
  const fresh = traceAwaitFreshness();
  if (fresh) await fresh;
  return traceEnteredSync();
}

async function traceBeforeGeneration(traceable: boolean): Promise<boolean> {
  if (!traceable || !traceEveryGen || !traceArmed() || traceFns.size === 0 || traceCodesStale) return false;
  const fresh = traceAwaitFreshness();
  if (fresh) await fresh;
  return traceBeforeGenerationSync(traceable);
}

/** Post a pending break — AFTER the batch has posted its own `stepped`, so the
 *  main thread sees an ordinary completed batch and then the reason it stopped.
 *
 *  I4's other half: DROP the play loop's queued `step` batches, exactly as
 *  `cancelStep` does. Every `sendColors()` posts a `stepped`, and the play loop
 *  treats any `stepped` as "my batch finished" and issues the next one — so
 *  without this the batch that was already in the queue when the break fired
 *  would replay immediately and run straight through the pause. Overseer batches
 *  (reqId set) are never dropped: the runtime awaits that exact reqId. */
function flushTraceBreak(): void {
  const b = tracePendingBreak;
  if (!b) return;
  tracePendingBreak = null;
  if (deferredDuringAsyncBatch.length > 0) {
    deferredDuringAsyncBatch = deferredDuringAsyncBatch.filter(m => m.type !== 'step' || m.reqId !== undefined);
  }
  self.postMessage({ type: 'traceBreak', ...b });
}

/** The SAMPLED hook every batch tail calls. Separate from `traceCurrentState`
 *  only to carry the Overseer exclusion + the break-suppression rule: the batch
 *  that just broke has already posted its trace of exactly this state. */
async function traceAfterBatch(traceable: boolean): Promise<void> {
  if (!traceable || !traceArmed() || traceFns.size === 0) return;
  if (tracePendingBreak !== null) return;
  if (traceEveryGen && generation === traceBreakGen) return;
  // The every-generation cadence is the user asking for every generation — never
  // throttled (and it is the cadence a breakpoint runs on).
  if (traceEveryGen) { await traceCurrentState(); return; }
  const now = performance.now();
  const wait = TRACE_SAMPLE_MIN_MS - (now - traceSampledAt);
  if (wait > 0) {
    // TRAILING EDGE — the batch we are dropping may be the LAST one (the user
    // just hit Pause), and a panel frozen on a 100 ms-old state at the exact
    // moment the run stops is the one place this throttle could lie. One timer
    // at a time; `traceCurrentState` re-checks every guard, so a timer that
    // outlives its session is a no-op rather than a stray trace.
    if (traceSampleTrailing === null) {
      traceSampleTrailing = setTimeout(() => {
        traceSampleTrailing = null;
        traceSampledAt = performance.now();
        void traceCurrentState();
      }, wait);
    }
    return;
  }
  traceSampledAt = now;
  await traceCurrentState();
}

/** Drop a pending trailing sampled trace (the session is ending or restarting). */
function cancelTraceSampleTrailing(): void {
  if (traceSampleTrailing !== null) { clearTimeout(traceSampleTrailing); traceSampleTrailing = null; }
  traceSampledAt = 0;
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

self.onmessage = (e: MessageEvent<WorkerMsg>) => {
  const msg = e.data;

  // THE ONE MESSAGE THAT MUST NOT BE DEFERRED. `cancelStep` exists to shorten
  // the batch that is running RIGHT NOW, so pushing it onto the deferral queue
  // below would replay it after that batch had already finished — a no-op. It is
  // safe ahead of every guard precisely because it is pure control plane: it
  // sets a flag the batch loops poll at their chunk boundaries and touches no
  // grid, agent or GPU state.
  if (msg.type === 'cancelStep') {
    stepCancelRequested = true;
    // ...and DISCARD play-loop step batches that were already queued when the
    // cancel arrived. The main thread can legitimately have more than one batch
    // outstanding: every `sendColors()` posts a `stepped`, including ones from
    // init / reset / a colour pass / a mutation, and the play loop's handler
    // treats any `stepped` as "my batch finished" — it clears `pendingStep` and
    // issues another step. Harmless while batches simply run back to back, but
    // once a batch can be CANCELLED that stale queued batch is replayed straight
    // afterwards and runs to completion, so the user sees Pause take effect and
    // then the simulation lurch forward by a whole batch anyway (measured: a
    // 3.2 s stall with 200 extra generations after a cancel that had correctly
    // cut its own batch to 54). Filtering here — at the moment the cancel is
    // processed — removes exactly the batches issued under the intent the user
    // just revoked; a step that arrives AFTER this point is the new intent and
    // is kept. Overseer batches (reqId set) are never dropped: the runtime is
    // awaiting that exact reqId and would hang.
    if (deferredDuringAsyncBatch.length > 0) {
      deferredDuringAsyncBatch = deferredDuringAsyncBatch.filter(
        m => m.type !== 'step' || m.reqId !== undefined,
      );
    }
    return;
  }

  // P0: an ASYNC step batch is running (WebGPU grid / WebGPU agents) — defer
  // EVERYTHING until it settles, reproducing the synchronous batch loop's
  // can't-be-interleaved semantics (see endAsyncStepBatch). Without this, a
  // queued `step` started a CONCURRENT batch mid-await → frozen/corrupted
  // dynamics with zero errors.
  if (asyncStepBatchInFlight) {
    deferredDuringAsyncBatch.push(msg);
    return;
  }

  // A GPU agent step's awaited readback yields to this handler ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â defer mutation
  // messages until the step settles so the readback can't clobber them.
  if (agentGpuStepInFlight && AGENT_GPU_DEFER_TYPES.has(msg.type)) {
    deferredDuringAgentGpuStep.push(msg);
    return;
  }

  // A1 one-shot rule (the ONE place): if the CPU agent store lags the GPU
  // (free-mode residency skipped the per-frame readback) and this message reads
  // or mutates agent state, pull the GPU state DOWN first so no consumer ever
  // sees stale coordinates. Reuses the async-batch deferral discipline: block,
  // readback, then replay the (now-fresh) message. AGENT_GPU_DEFER_TYPES covers
  // every mutation; getAgentState / getState are the on-demand readers.
  // `recompile` joins the readers (audit M3): it REBUILDS the agent GPU runtime,
  // dropping every GPU-side buffer. In free mode the CPU store can be many frames
  // behind, so without the one-shot readback a soft recompile silently REWOUND the
  // simulation to the last synced frame. Pulling the state down here (then item
  // B1's agentGpuUploadPending re-seeds the fresh runtime from it) makes a soft
  // recompile lossless. Reuses the one-and-only one-shot mechanism — no new
  // await/teardown sequencing inside buildAgentWebGPUIfNeeded.
  // `updateIndicators` too: one that now counts agents after each generation ends the
  // resident batches, and a step outside them starts from the CPU store.
  if (agentStoreStale && agentWebgpuRuntime && agentStore
      && (AGENT_GPU_DEFER_TYPES.has(msg.type) || msg.type === 'getAgentState' || msg.type === 'getBondState' || msg.type === 'readAgents' || msg.type === 'getState' || msg.type === 'recompile' || msg.type === 'updateIndicators')) {
    asyncStepBatchInFlight = true;   // no message may interleave the one-shot readback
    deferredDuringAsyncBatch.push(msg);
    // The flag MUST be cleared from a finally (audit H2): a throw here would leave
    // asyncStepBatchInFlight set forever and the guard above would then defer every
    // subsequent message with no replay — a permanent, silent worker dead-lock.
    void (async () => { try { await ensureAgentStoreFresh(); } finally { endAsyncStepBatch(); } })();
    return;
  }

  // ⚠ THE GRID SIBLING OF THE RULE ABOVE — the same one-shot, for the CA lattice.
  //
  // Under the WebGPU grid target the ATTRIBUTE BUFFERS LIVE ON THE GPU: every
  // `runStepWebGPU` sets `gpuOwnsAttrs`, and the CPU `readAttrs` mirror is only
  // refreshed by an explicit readback (getState / a paint that reads cells / the
  // engine-toggle drains). A `recompile` that changes the rule REBUILDS the grid
  // runtime — `startWebGPUInit` destroys the device+buffers and the fresh ones are
  // seeded with `uploadAttrs(rt, readAttrs)` — so WITHOUT this readback the board
  // was overwritten with the last-synced generation while the generation counter
  // kept its value: the simulation silently REWOUND to "the last time the user
  // interacted with it" on every edit, which is what Live mode does dozens of
  // times a minute. (Measured on Game of Life / WebGPU: an edit at gen 502 put the
  // gen-394 board back, bit-identical, gen counter still 502.)
  //
  // Gated on `recompileDropsWebGPUGridState` — the SAME predicate the pipeline
  // cache uses — so a recompile that keeps the running pipeline (a node move, a
  // comment edit, anything that emits byte-identical WGSL) still costs NOTHING.
  // A readback of W·H·D·bytes is not something to spend on a no-op.
  if (msg.type === 'recompile' && gpuOwnsAttrs && recompileDropsWebGPUGridState(msg as RecompileMsg)) {
    asyncStepBatchInFlight = true;   // no message may interleave the one-shot readback
    deferredDuringAsyncBatch.push(msg);
    // `finally` for the same reason as above (audit H2): a throw that left the
    // flag set would deadlock the worker silently.
    //
    // ⚠ AND THE CATCH IS NOT DECORATIVE — it is what stops an INFINITE MESSAGE
    // LOOP. `ensureCpuAttrsFresh` clears `gpuOwnsAttrs` only on success, so a
    // failed readback (runtime torn down mid-await, device lost) would replay a
    // `recompile` that re-enters this very guard, for ever. Clearing the flag by
    // hand degrades to the pre-fix behaviour for that one recompile — the same
    // "just clear it" degradation `runStep` already documents for a target switch
    // — which is a stale board once, not a hung worker.
    void (async () => {
      try {
        await ensureCpuAttrsFresh();
      } catch (e) {
        gpuOwnsAttrs = false;
        logRuntimeEvent('[webgpu] pre-recompile readback failed; the rebuild will re-seed from the CPU mirror: ' + ((e instanceof Error) ? e.message : String(e)));
      } finally {
        endAsyncStepBatch();
      }
    })();
    return;
  }

  // PR7c: any state-mutating message invalidates the GPU-resident agent copy —
  // the next resident batch re-uploads the SoA. (Deferred messages replay
  // through this handler, so the flag is set when they actually APPLY.)
  if (AGENT_GPU_DEFER_TYPES.has(msg.type) || msg.type === 'loadState' || msg.type === 'reset' || msg.type === 'setRngSeed' || msg.type === 'importImage') {
    agentGpuUploadPending = true;
  }

  // Any other message may edit the board, or change what is due.
  if (msg.type !== 'step') boardChanged();

  switch (msg.type) {
    // --- RULE TRACE (P2) ---------------------------------------------------
    case 'setTrace': {
      // `target` is the COMPLETE intent (see traceProtocol): one target sets its
      // kind and clears the other, an array sets both, null clears both.
      const list = msg.target === null ? [] : (Array.isArray(msg.target) ? msg.target : [msg.target]);
      const cell = list.find(t => t.kind === 'cell');
      const agent = list.find(t => t.kind === 'agent');
      traceCellTarget = cell ? (cell as { idx: number }).idx : null;
      traceAgentTarget = agent ? (agent as { id: number }).id : null;
      if (msg.codes) installTraceCodes(msg.codes);
      if (msg.breakpoints) traceBreakIds = new Set(msg.breakpoints);
      if (msg.states) traceBreakStates = msg.states;
      if (msg.everyGen !== undefined) traceEveryGen = !!msg.everyGen;
      // A fresh session must not inherit the previous one's "already broke here",
      // nor its sampled-cadence floor (the user just pointed at a new element).
      traceBreakGen = -1;
      cancelTraceSampleTrailing();
      // Trace once immediately: the user just pointed at an element and expects
      // to see its rule, whether or not the simulation is running.
      scheduleTraceOfCurrentState();
      break;
    }
    case 'setStateCounts': {
      stateCountsOf = msg.attributeId;
      stateCountsFrom = 0;
      scheduleStateCounts();
      break;
    }
    case 'requestTrace': {
      void traceCurrentState();
      break;
    }
    case 'clearTrace': {
      traceCellTarget = null; traceAgentTarget = null;
      traceFns.clear();
      traceBreakIds = new Set();
      traceBreakStates = [];
      traceEveryGen = false;
      traceBreakGen = -1;
      tracePendingBreak = null;
      traceCodesStale = false;
      cancelTraceSampleTrailing();
      break;
    }

    case 'init': {
      width = msg.width;
      height = msg.height;
      depth = msg.depth ?? 1;   // 3D Grid CA: absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 1 (2D)
      cellAttrs = msg.attributes.filter(a => !a.isModelAttribute);
      // Generic Agent Platform: the AGENT attribute set (separate id-space) +
      // the agent-accessible cell attrs (the field channel). fieldSpecs mirrors
      // the compiler's cellFieldAttrsOf so the _field_ args stay in ABI lockstep.
      agentAttrs = msg.agentAttributes ?? [];
      // P2: the BOND attribute set (per-EDGE state) — already filtered by
      // `bondAttrsOf` on the main thread (Bonds-off ⇒ empty), so the store's
      // ragged regions + the `_bondAttr_<id>` ABI block match the compiled
      // signature element-for-element.
      bondAttrs = msg.bondAttributes ?? [];
      fieldSpecs = cellAttrs.filter(a => a.agentAccess === 'read' || a.agentAccess === 'readWrite');
      modelAttrsList = msg.attributes.filter(a => a.isModelAttribute);
      indicatorsList = msg.indicators || [];
      if (msg.ruleUse) ruleUse = msg.ruleUse;
      ruleSums.restart(0);
      neighborhoods = msg.neighborhoods;
      boundaryTreatment = msg.boundaryTreatment;
      updateMode = msg.updateMode || 'synchronous';
      asyncScheme = msg.asyncScheme || 'random-order';

      // Cache model attributes
      cachedModelAttrs = {};
      for (const attr of msg.attributes) {
        if (!attr.isModelAttribute) continue;
        if (attr.type === 'color') {
          // #rrggbb (alpha absent → 255, i.e. every pre-alpha model is unchanged)
          // or #rrggbbaa. Slot names must match `modelAttrSlotKeys`.
          const c = hexToRgba(attr.defaultValue || '#808080');
          cachedModelAttrs[attr.id + '_r'] = c.r;
          cachedModelAttrs[attr.id + '_g'] = c.g;
          cachedModelAttrs[attr.id + '_b'] = c.b;
          cachedModelAttrs[attr.id + '_a'] = c.a;
        } else {
          cachedModelAttrs[attr.id] = defaultValue(attr);
        }
      }
      startModelAttrs = { ...cachedModelAttrs };

      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      viewerIdMap = msg.viewerIds || {};
      // Variegated Cells: stash the payload BEFORE initGrid so the layout
      // reserves orientation / facePatternLookup / interactionTable regions
      // in wasmMemory. initVariegation runs AFTER initGrid to fill the
      // reserved regions with computed values.
      variegated = msg.variegated ?? null;
      // Stash lookup-table payloads BEFORE initGrid so the layout sizes each
      // table region (independent of variegation). initVariegation re-sets this.
      lookupTablesPayload = msg.interactionTables ?? [];
      hasLookupTables = lookupTablesPayload.length > 0;
      hasGlyphs = !!(msg as InitMsg).hasGlyphs;
      // initGrid first because it allocates wasmMemory + computes layout that
      // initIndicators / buildNeighborIndices need to create their views over.
      gridCellsEnabled = (msg as InitMsg).gridCells !== false;
      // "Skip Isolated Empty Cells": stash the config + the agents flag BEFORE
      // initGrid — the layout reserves the active-list region from them
      // (layout-lockstep with the compile side's sparseSteppingEnabled, which
      // also excludes agent models: field-bridge deposits bypass the active set).
      // agentsEnabled is (re-)assigned identically further down with the rest of
      // the agent payload — this early assignment only feeds the layout flag.
      sieConfig = msg.skipIsolatedEmpty ?? null;
      agentsEnabled = !!msg.agents;
      // WebGPU grid target: decide whether initGrid can DROP the full per-cell
      // neighbour table (nbrTableDropped) — the GPU computes neighbours inline,
      // so the table (total * nSz * 4) is dead weight unless a CPU-executed
      // compiled function indexes it. Decided from msg.useWebGPU (INTENT — the
      // layout is baked here, before the async runtime is known to succeed) +
      // whether any of init / gridInit / OM / inputColor indexes `nIdx_` (the
      // STEP is deliberately EXCLUDED: its JS/WASM fallback is what we drop).
      // Not without a shader: a rule that WebGPU cannot run is computed by JS, which
      // needs both the table and a write buffer of its own.
      // Only when the FULL table would be reserved (grid on + SIE off): with SIE
      // on the table is already the tiny compact form — nothing to save.
      // nbrTableDroppedErrorPosted resets per init (fresh worker state).
      {
        const isAsyncInit = updateMode === 'asynchronous';
        const sieOnInit = !!sieConfig?.enabled && !isAsyncInit && gridCellsEnabled && !agentsEnabled && !hasGlyphs;
        const cpuIndexesNbrInit =
          codeIndexesNeighbourTable(msg.initCode)
          || codeIndexesNeighbourTable(msg.gridInitCode)
          || (msg.outputMappingCodes ?? []).some(o => codeIndexesNeighbourTable(o.code))
          || (msg.inputColorCodes ?? []).some(ic => codeIndexesNeighbourTable(ic.code));
        const cellsOnCard = !!msg.useWebGPU && gridCellsEnabled && !!msg.webgpuShaderCode && !msg.webgpuShaderError;
        nbrTableDropped = cellsOnCard && !sieOnInit && !cpuIndexesNbrInit;
        nbrTableDroppedErrorPosted = false;
        // WebGPU grid target (sync): the STEP runs on the GPU, so drop the CPU
        // sync attr WRITE double-buffer too (attrWriteAliased). Unlike the
        // neighbour table this is INDEPENDENT of what CPU functions read — the
        // only reader that needs a distinct write buffer is the sync STEP, which
        // never runs on WebGPU (runStepWebGPU returns first; the runStep guard
        // enforces it). init / gridInit / paint write final values, correct with
        // write===read. Async already aliases (single buffer), so gate on !async.
        attrWriteAliased = cellsOnCard && !isAsyncInit;
      }
      try {
        wasmMinPages = msg.wasmMinPages ?? 1;
        initGrid();
      } catch (e) {
        // Surface allocation failures LOUDLY (e.g. a grid so large the layout
        // exceeds the wasm32 4 GiB Memory limit ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â dominated by the per-cell
        // neighbour tables totalÃƒÆ’Ã¢â‚¬â€nSzÃƒÆ’Ã¢â‚¬â€4 on big 3D grids). Without this the
        // worker died silently mid-init and a resize appeared to "hang".
        self.postMessage({
          type: 'error',
          message: `Grid allocation failed for ${width}x${height}x${depth} (${(width * height * depth).toLocaleString()} cells): `
            + ((e as Error)?.message || e)
            + '. The simulation memory is one WebAssembly.Memory backing store shared by ALL compile targets (hard cap 4 GiB). '
            + (gridCellsEnabled
              ? 'Per-cell storage scales with W*H*D: cell attributes + colors + engine buffers, and neighbor tables add x neighborhood-size (the dominant cost on a large 3D grid).'
              : 'With the CA grid off, per-cell storage is the CELL ATTRIBUTES only (agents read/deposit fields through them) - delete unused cell attributes or reduce the world dimensions.'),
        });
        break;
      }
      // Skip the (potentially large) neighbour-index tables when the CA grid is
      // off ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no cell step queries them in an agents-only model.
      if (gridCellsEnabled) buildNeighborIndices();
      // "Skip Isolated Empty Cells": resolve the active-set structure (populated
      // below, after the grid is seeded by runInit/runGridInit). sieConfig was
      // stashed before initGrid (the layout depends on it).
      setupActiveSet();
      initIndicators(msg.indicators || []);
      // After memory is allocated, sync model attrs + active viewer ID into it
      // so WASM emitters that read those regions see meaningful values.
      syncModelAttrsToMemory();
      syncActiveViewerToMemory();
      // Variegated Cells: fill the reserved facePatternLookup region + per-
      // table interaction-table regions. WASM emitters read from baked-in
      // offsets; JS-target step also reads through the same Float64Array /
      // Int32Array views (single source of truth).
      initVariegation(msg.variegated, msg.interactionTables);
      compileFns(msg.stepCode, msg.inputColorCodes, msg.outputMappingCodes || [], msg.initCode || '', msg.gridInitCode || '', msg.gridPeriodicCodes || []);
      // Bond-Graph Agents ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â allocate the co-resident agent engine (additive on
      // top of the always-present grid). The agent behaviour/init functions are
      // compiled by compileAgentFns; absent in PR-A2 (agents seed + render only).
      agentsEnabled = !!msg.agents;
      agentUsesField = !!msg.agentUsesField;
      agentUsesDensity = msg.agentUsesDensity ?? true;
      agentGraphResidencyClean = !!msg.agentResidencyClean;
      centerBasedConfig = msg.centerBased ?? null;
      agentSearchReach = msg.agentSearchReach ?? 0;
      checkLegacyPhysicsFlags();   // C6 (P5) — one-time per worker
      agentColorViewer = msg.agentColorViewer || '';
      hasAgentSprites = !!msg.agentHasSprites;
      agentBondReqSlots = Math.max(1, Math.floor(msg.agentBondReqSlots ?? 1));
      agentFieldGates = normalizeFieldGates(msg.agentFieldGates);
      agentDividePartitions = msg.agentDividePartitions ?? [];
      // D3 / D4 — the SHIPPED division-ABI usage flags. Both gate the arg side
      // exactly as the compiler gates the param side (never re-derived here: the
      // worker keeps no model), and D4's additionally gates the SECOND
      // `drainAgentBondRequests` pass in the structural phase.
      agentUsesDivisionSibling = !!msg.agentUsesDivisionSibling;
      agentUsesDivisionRequests = !!msg.agentUsesDivisionRequests;
      // PR6b-1 / PR7: resolve the agent target + stash the per-target payload
      // BEFORE initAgents (which reads agentTarget to decide whether to back the
      // store on WebAssembly.Memory). 'wasm' needs bytes; 'webgpu' needs the two
      // shaders ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a target missing its payload demotes to 'js'.
      agentTarget = resolveAgentTarget(msg.agentTarget, msg.agentWasmBytes, msg.agentWebgpuBehaviourShader, msg.agentWebgpuForceShader);
      pendingAgentWasmBytes = msg.agentWasmBytes ?? null;
      agentWasmViewerGuardIds = msg.agentWasmViewerGuardIds ?? [];
      pendingAgentLayoutExtras = msg.agentLayoutExtras ?? null;
      pendingAgentWasmLayoutSig = msg.agentWasmLayoutSig ?? null;
      pendingAgentWebgpuBehaviour = msg.agentWebgpuBehaviourShader ?? null;
      pendingAgentWebgpuForce = msg.agentWebgpuForceShader ?? null;
      pendingAgentWebgpuMaxAgents = msg.agentWebgpuMaxAgents ?? 0;
      pendingAgentWebgpuMaxHashBins = msg.agentWebgpuMaxHashBins ?? 0;
      pendingAgentWebgpuLayout = msg.agentWebgpuLayout ?? null;
      pendingAgentRenderLayout = msg.agentRenderLayout ?? null;
      pendingAgentWebgpuUsesI32Write = msg.agentWebgpuUsesI32Write ?? false;
      pendingAgentWebgpuUsage = msg.agentWebgpuUsage ?? {};
      pendingAgentWebgpuOmShaders = msg.agentWebgpuOmShaders ?? [];
      initAgents();
      compileAgentFns(msg.agentBehaviourCode, msg.agentInitCode, msg.agentDivisionCode, (msg as InitMsg).agentOutputMappingCodes, (msg as InitMsg).agentInputMappingCodes, (msg as InitMsg).agentPeriodicCodes);
      instantiateAgentWasmIfNeeded();
      buildAgentWebGPUIfNeeded();
      // (The Agent Init Event runs BELOW, after the cell Init Event ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a
      // Create-Agent rule that reads the field must see the seeded substrate,
      // Decision D-FIELD ordering.)
      stopMessages = msg.stopMessages || [];
      webgpuStopCheckInterval = Math.max(1, Math.floor(msg.webgpuStopCheckInterval ?? 1));
      // Mutual exclusion safety net: a saved file or hand-edited JSON could
      // arrive with both flags true. The model-properties UI prevents this for
      // any live edit, but worker-side enforcement keeps legacy inputs sane.
      // WebGPU wins (it's the newer, opt-in target); WASM is silently demoted.
      // Agents-only (CA Grid off): never instantiate the LATTICE step targets ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // the cell step never runs, and the compiler-side layout (which still
      // includes the model's neighbourhood tables) no longer matches the
      // worker's no-nbr layout, so instantiation would fail with a confusing
      // memory-size error.
      const wantWebGPU = !!msg.useWebGPU && gridCellsEnabled;
      const wantWasm = !wantWebGPU && !!msg.useWasm && gridCellsEnabled;
      if (msg.useWebGPU && msg.useWasm) {
        // eslint-disable-next-line no-console
        console.warn('[init] both useWebGPU and useWasm true ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â preferring WebGPU, ignoring WASM flag');
      }
      useWasm = wantWasm && !!msg.wasmStepBytes && !msg.wasmStepError;
      useWebGPU = wantWebGPU;
      if (gridCellsEnabled) tryInstantiateWasmModule(msg.wasmStepBytes, msg.wasmExports);
      if (msg.wasmStepError && wantWasm) {
        postFallback('[wasm] compile failed, falling back to JS: ' + msg.wasmStepError);
      }
      // Async-init the WebGPU runtime when the user has it selected. Starts the
      // adapter/device handshake; runStep() falls through to JS/WASM until
      // `webgpuRuntime.stepReady` flips true (filled in by step 2+).
      if (wantWebGPU) {
        startWebGPUInit(
          msg.webgpuShaderCode, msg.webgpuEntryPoints, msg.webgpuLayout, msg.webgpuShaderError,
          msg.webgpuCanvas,
        );
      } else {
        destroyWebGPURuntime(webgpuRuntime);
        webgpuRuntime = null;
      }
      // Cell Init Event runs ONCE per cell on first load too (not only on Reset),
      // so a model whose initial state is procedurally generated (e.g. a seeded
      // field, an orientation pattern) shows that state on load instead of a blank
      // default grid. Placed AFTER the compile-target resolution above (useWasm /
      // wasmInitFn / webgpuRuntime) so it dispatches the CORRECT target's init ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // calling it earlier could fire a stale WASM init left over from a previous
      // model. initGrid() already applied the cell defaults, so the Init Event
      // seeds on top of them. An embedded simulationState still wins:
      // pendingSimStateRestore overwrites this after the first stepped message.
      // (WebGPU init is async ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â stepReady is false here ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so runInit takes the
      // JS/WASM path; the WebGPU-ready handler uploads the seeded CPU attrs.)
      const loadHadInit = initFn !== null || (useWasm && wasmInitFn !== null) || gridInitFn !== null;
      runInit();
      // Grid Init Event — the GLOBAL seeding pass, AFTER the per-cell Init Event
      // (so a global seed is the final word). Writes the CPU/wasm attrs; the
      // colour-refresh + WebGPU-ready upload below carry the seeded state to GPU.
      runGridInit();
      // Generic Agent Platform: run the Agent Init Event ONCE on this fresh store
      // (after the fns are compiled), so graph-authored seeding (Create Agent /
      // Add Agent To World) lays down the initial population on first load too ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // not only on Reset. initAgents() above laid the seedCount baseline first.
      // AFTER runInit() so an agent spawn rule that reads the cell field sees the
      // cell-Init-Event-seeded substrate (D-FIELD ordering).
      if (agentsEnabled) runAgentInit();
      // "Skip Isolated Empty Cells": populate the active set from the seeded grid.
      rebuildActiveSetFromGrid();
      // Recompute colors so the seeded state shows on load instead of the
      // defaults. Run ONLY the Output Mapping colour pass (never a step ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â that
      // would advance the generation on load) when the active viewer has one;
      // otherwise the default-colour fallback. WebGPU defers to its ready handler
      // (which uploads the seeded CPU attrs + dispatches its own colour pass).
      if (loadHadInit && !useWebGPU && outputMappingFns.some(f => f.mappingId === activeViewer)) {
        runColorPass();
      } else {
        writeDefaultColors();
      }
      sendColors();
      break;
    }

    case 'step': {
      stepAckId = msg.reqId;
      const webgpuActive = useWebGPU && webgpuRuntime?.stepReady;
      // Bond-Graph Agents: an agent model can step even with a trivial (or
      // absent) cell step ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the agent engine drives the generation.
      if (!stepFn && !webgpuActive && !agentStore) {
        self.postMessage({ type: 'error', message: 'No compiled step function.' });
        return;
      }
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (webgpuActive && webgpuRuntime) uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);

      // Interruptible batches: a fresh slate per batch, and only the PLAY loop's
      // batches may be shortened. An Overseer batch carries a reqId and is a
      // FIXED-count run (ovRunGenerations is the ensemble's fixed developmental
      // time point — a short batch would silently bias the statistics), so it
      // yields for responsiveness but never cancels.
      stepCancelRequested = false;
      const cancellable = msg.reqId === undefined;
      // RULE TRACE — the Overseer's batches (reqId set) never trace and never
      // break: they are a fixed-count ensemble run, and a pause would silently
      // bias the statistics. Same predicate as `cancellable`, named separately
      // because they answer different questions.
      const traceable = msg.reqId === undefined;

      // Nothing may run if the counter stands still: with every layer frozen the events of
      // this generation would come again and again, and while the cells wait for the only
      // engine they can run on, the agents would go on without them.
      if (!generationCanAdvance()) {
        if (nbrTableDropped || attrWriteAliased) reportCellsNeedCard();
        sendColors();
        break;
      }

      if (webgpuActive) {
        // Async WebGPU path: dispatch N steps + finalize each (we need stop-flag
        // readback per-step to honour the same first-stop-wins semantics as JS).
        // Most models won't have stop events, but the readback is cheap (single
        // u32 mapAsync).
        asyncStepBatchInFlight = true;   // P0: no message may interleave this batch
        (async () => {
          let stoppedByEvent: string | null = null;
          let lastFinalize: Promise<void> = Promise.resolve();
          // B4B: opt-in K-step skipping. With K=1 (default), check every step
          // ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â exact stop-event timing. With K>1, skip the readback on most
          // steps but ALWAYS check the last step of the batch so the user
          // sees any pending stop within this batch (otherwise the play loop
          // would advance past it).
          const k = Math.max(1, webgpuStopCheckInterval | 0);
          // ── GPU chunk boundary (frame starvation + cancel latency) ────────
          // THE MEASUREMENT THAT SHAPES THIS: without a stop event this loop
          // never awaits, so it ENCODES all `count` generations in a few ms and
          // the batch's whole wall time is the GPU draining inside the final
          // finalize. A wall-clock pacer therefore never fires here — the
          // boundary has to be driven by how much work has been SUBMITTED, not
          // by how long JS has been running. Draining every `gensPerDrain`
          // generations applies real backpressure, which is what lets the
          // browser composite (measured 2589 ms with no frames served before).
          // `gensPerDrain` is measured, not guessed: after each drain we know
          // what those generations actually cost on the GPU and extrapolate to
          // STEP_CHUNK_BUDGET_MS, so a cheap grid keeps long chunks (and a batch
          // that fits in one chunk never drains at all) while an expensive one
          // self-limits to a single generation.
          let sinceDrain = 0;
          let gensPerDrain = 4;
          for (let i = 0; i < msg.count; i++) {
            if (sinceDrain >= gensPerDrain) {
              const drainT0 = performance.now();
              if (webgpuRuntime) { try { await webgpuRuntime.device.queue.onSubmittedWorkDone(); } catch { /* device lost — the dispatch below reports it */ } }
              const drainMs = performance.now() - drainT0;
              await yieldToEventLoop();
              if (cancellable && stepCancelRequested) break;
              gensPerDrain = Math.max(1, Math.min(64, Math.round(sinceDrain * STEP_CHUNK_BUDGET_MS / Math.max(drainMs, 0.25))));
              sinceDrain = 0;
            }
            sinceDrain++;
            await measureForRulesOnGpu();
            await pullIndicators();
            // RULE TRACE — the EVERY-GENERATION hook, at the very top of the
            // generation: before the periodic events, before the agent step,
            // before the cell dispatch. A breakpoint hit therefore pauses with
            // NOTHING of this generation applied (invariant I4).
            if (await traceBeforeGeneration(traceable)) break;
            // ── GLOBAL periodic events (WebGPU GRID branch) ───────────────
            // The events run on the CPU, and after a GPU step the CPU's cells are
            // stale: an event that reads or writes cells needs them read back first
            // and uploaded after. Paid only on a firing generation, and only for
            // events that touch cells. (The agents' half needs no round trip.)
            const eventCells = gridPeriodicDue(true);
            if (eventCells && gpuOwnsAttrs) await ensureCpuAttrsFresh();
            const periodicStopIdx = runPeriodicEvents();
            if (eventCells && webgpuRuntime) { uploadAttrs(webgpuRuntime, readAttrs); gpuOwnsAttrs = false; }
            // Bond-Graph Agents on a WebGPU grid (PR5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â independent targets,
            // C-D1). ONE generation = the closed agentÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Âgrid loop, same ordering
            // as the JS/WASM branch (agents step BEFORE the cell step), but with
            // the field RESIDENCY bridge: under WebGPU the cell attrs are
            // GPU-resident after a step (gpuOwnsAttrs), so a field model must
            // pull them down before the agents gather, then push the agents'
            // deposit back up before the GPU cell step consumes it.
            //   field model:  GPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢CPU readback ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ runAgentStep (gather+deposit on
            //                  readAttrs) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢GPU upload ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ runStepWebGPU.
            //   no-field model: just runAgentStep (writes only the agent SoA +
            //                  colors) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ runStepWebGPU. ZERO readbacks.
            // The JS/WASM per-generation loop is left LITERALLY unchanged ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
            // bridge lives ONLY here (the WebGPU branch is already async, so the
            // `await ensureCpuAttrsFresh()` fits; you cannot await in the sync
            // JS/WASM `for` loop). Two paths, never one.
            // GAP-2 (3D cost): readAttrs is now sized `total = W*H*D`, so for a
            // 3D-agent + WebGPU-grid FIELD model this readback + re-upload moves
            // DÃƒÆ’Ã¢â‚¬â€ more bytes PER STEP than the 2D case (the whole W*H*D field down
            // then up every generation). Field-heavy 3D-agent models pay a DÃƒÆ’Ã¢â‚¬â€
            // per-step residency tax on WebGPU ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â prefer JS/WASM agents there, or a
            // shallow depth, until a same-device zero-copy field lands (Phase F).
            if (agentStore && simulateAgents && webgpuRuntime && agentFieldBridgeGpuEligible()) {
              // E1b GPU field bridge: the field lives in the grid attrs (GPU). Copy it
              // into the agent field buffers, dispatch the agent gen on the GPU, fold the
              // deposit back into the grid attrs -- all GPU-side (no CPU round-trip).
              // gpuOwnsAttrs stays true; readAttrs (CPU) is left stale (getState pulls it).
              if (!gpuOwnsAttrs) { uploadAttrs(webgpuRuntime, readAttrs); gpuOwnsAttrs = true; }
              const bridge = buildGpuFieldBridge();   // re-resolve the LIVE attrsReadBuf each gen (ping-pong)
              const ranGpuBridge = bridge ? await runAgentStepWebGPU(bridge) : false;
              if (ranGpuBridge) {
                e1bGpuBridgeGenCount++;   // DEV probe
                // runAgentStep advances sprites; the GPU path doesn't, so do it here.
                if (hasAgentSprites && agentStore) advanceAgentSprites(agentStore);
              } else {
                e1bCpuBridgeFallbackCount++;   // DEV probe
                // GPU bailed (hash overflow / device failure) -> CPU field bridge this gen.
                if (agentUsesField && gpuOwnsAttrs) await ensureCpuAttrsFresh();
                runAgentStep();
                if (agentUsesField) { uploadAttrs(webgpuRuntime, readAttrs); gpuOwnsAttrs = false; }
              }
            } else if (agentStore && simulateAgents && agentDecoupledGpuAgents()) {
              // M4: a field-DECOUPLED grid+agents model on a WebGPU grid + a
              // WebGPU agent target used to fall through to the CPU runAgentStep()
              // below, silently ignoring the user's agent-target choice (E1b's
              // routing only covered the field-COUPLED case). Decoupled means the
              // two layers share no state, so the agent generation is just the
              // ordinary per-gen GPU agent step with no bridge - exactly what the
              // JS/WASM-grid branch already dispatches. On any GPU failure the
              // call returns false and JS runs that generation (the same bail-out
              // contract as every other GPU agent dispatch site).
              if (await runAgentStepWebGPU()) {
                m4DecoupledGpuGenCount++;   // DEV probe
                // runAgentStep advances sprites; the GPU path doesn't, so do it here.
                if (hasAgentSprites && agentStore) advanceAgentSprites(agentStore);
              } else {
                m4DecoupledCpuFallbackCount++;   // DEV probe
                runAgentStep();
              }
            } else if (agentStore && simulateAgents && webgpuRuntime) {
              if (agentUsesField && gpuOwnsAttrs) {
                await ensureCpuAttrsFresh();        // GPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢CPU; flips gpuOwnsAttrs=false
              }
              runAgentStep();                        // gather reads readAttrs (fresh); deposit writes readAttrs
              if (agentUsesField) {
                uploadAttrs(webgpuRuntime, readAttrs); // CPUÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢GPU, before the cell step
                gpuOwnsAttrs = false;
              }
            }
            // A pre-cell-step Stop Event (a PERIODIC ROOT or the agent step) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â CAPTURE before the cell step (runStepWebGPU resets +
            // finalizeStepWebGPU overwrites the shared flag from the GPU control
            // buffer), SURFACE after generation++.
            const preCellStopIdx = periodicStopIdx || ((agentStore && simulateAgents) ? drainAgentStop() : 0);
            if (simulateCells && gridCellsEnabled) {      // Layers panel / agents-only: freeze the cell step
              runStepWebGPU();
              if (linkedHasAccumulated) await accumulateOnCard();
            }
            // agents-only / frozen grid: the agent step IS the generation.
            else if (agentStore && simulateAgents) { giveIndicatorsToCard(); advanceGeneration(); }
            if (preCellStopIdx !== 0) { stoppedByEvent = stopMessages[preCellStopIdx - 1] ?? `Stop event #${preCellStopIdx - 1}`; stopFlag[0] = 0; break; }
            const isLast = i === msg.count - 1;
            const shouldCheck = stopMessages.length > 0 && (k === 1 || isLast || (i % k) === (k - 1));
            if (shouldCheck) {
              await finalizeStepWebGPU({ needColors: false });
              const rawStop = stopFlag[0] ?? 0;
              if (rawStop !== 0) {
                const idx = rawStop - 1;
                stoppedByEvent = stopMessages[idx] ?? `Stop event #${idx}`;
                stopFlag[0] = 0;
                break;
              }
            }
            lastFinalize = Promise.resolve();
            if (await traceEntered()) break;
          }
          await lastFinalize;
          // After all steps, dispatch the active viewer's outputMapping if its
          // pipeline exists. When it doesn't (no Output Mapping graph), the
          // step shader itself may have written to the colors buffer via
          // SetColorViewer-in-step (e.g. MNCA's "Case Colored"). Either way we
          // read the GPU colors buffer back ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â that's the canonical source.
          // A simulation-scope capture RE-RENDERS the grid from the CPU colours
          // mirror, so it needs the colour pass to have run AND the readback to
          // happen — both display fast paths (skipColorPass at ∞ gens/frame, and
          // the E2 composite's no-readback) are overridden for the run.
          if (ruleReadSlots.length > 0) { await measureForRulesOnGpu(); uploadIndicatorSlots(ruleReadSlots); }
          if (!msg.skipColorPass || recordingNeedsColors) runColorPassWebGPU();
          // L1 REGRESSION FIX (the "canvas turns black" report). `skipColorPass`
          // (unlimited gens/frame) is a throughput request aimed at the CPU display
          // pipeline — the main thread also skips its draw. But in FREE mode the
          // transferred voxel canvas IS the display and it renders the GPU colours
          // buffer, so skipping the colour pass left every present rendering the
          // frame the canvas was attached with: the volume froze at generation 0
          // while the simulation ran on (measured: 13 200 generations, 0 presents,
          // instance count pinned at its gen-0 value). A worker-side present is the
          // whole display here, so refresh + present ONCE PER BATCH (never per
          // generation): one colour-pass dispatch + one indirect draw per frame,
          // which is both cheap and strictly better than a frozen display.
          // The E2 grid+agents composite is the SAME deal as the voxel canvas: a
          // real DOM canvas the browser composites, whose grid layer samples
          // `colorsBuf` — so skipping the colour pass freezes the grid half of
          // the display while the sim runs on. Refresh ONCE PER BATCH (never per
          // generation), exactly like L1's voxel arm.
          else if (voxelDisplayLive() || agentCompositeActive) runColorPassWebGPU({ skipReductions: true });
          // E2 composite: the grid layer is composited into the shared canvas from
          // the GPU colorsBuf (grid-present pass) — so SKIP the per-gen colors
          // readback (the CPU win). sendColors ships no `colors` + does the composite
          // present (grid + agents). Else the two-canvas / readback path (unchanged).
          await finalizeStepWebGPU({ needColors: recordingNeedsColors || (!agentCompositeActive && !msg.skipColorPass) });
          sendStoppable(stoppedByEvent);
          if (stoppedByEvent !== null) {
            self.postMessage({ type: 'stopEvent', message: stoppedByEvent, reqId: msg.reqId });
          }
          // RULE TRACE — the SAMPLED cadence (post-batch state = the pre-step
          // state of the next generation), then the break (posted AFTER this
          // batch's `stepped`, and dropping the play loop's queued batches).
          await traceAfterBatch(traceable);
          flushTraceBreak();
        })().catch(e => {
          const m = (e instanceof Error) ? e.message : String(e);
          self.postMessage({ type: 'error', message: '[webgpu] step pipeline failed: ' + m });
        }).finally(endAsyncStepBatch);
        break;
      }

      // PR7 G3-runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â JS/WASM grid + WebGPU agents (the Boids headline). The
      // agent step is ASYNC on the GPU (the readback awaits a mapAsync), which the
      // synchronous `for` loop below cannot await ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so route to an async copy of
      // the batch loop here. The cell grid still steps synchronously (runStep,
      // not runStepWebGPU ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the grid target is JS/WASM in this branch). On any GPU
      // failure the agent step returns false and the JS runAgentStep() runs for
      // that step (so this stays correct even mid-batch).
      if (agentStore && agentTarget === 'webgpu' && agentWebgpuRuntime) {
        asyncStepBatchInFlight = true;   // P0: no message may interleave this batch
        (async () => {
          // Generations still owed when a resident slice bails part-way through.
          let remainingCount = msg.count;
          // PR7c: fully GPU-resident batch when the model qualifies — one queue
          // submit for ALL generations + one per-frame readback (no per-gen CPU
          // work). On any failure fall through to the per-generation path below.
          if (agentResidentEligible()) {
            // D: decoupled grid+agents — the agent batch runs resident (one submit)
            // and the grid runs its own JS/WASM per-gen steps. They share no state
            // (no field coupling), so the order is free; run the resident batch
            // FIRST (it advances nothing on failure) so a bailout falls through to
            // the per-gen loop cleanly with no double-stepped grid. Generation
            // counts ONCE per gen: the resident batch skips its own bump and the
            // cell-step loop does it (agents-only ⇒ gridSteps false ⇒ batch counts).
            const gridSteps = gridCellsEnabled && simulateCells && !!stepFn;
            // The resident batch's value is ONE submit for many generations, so
            // it is also the worst frame-starver at a high G/F. Slice it into
            // ~STEP_CHUNK_BUDGET_MS worth of generations instead: residency is
            // preserved WITHIN a slice (the submit + the once-per-frame readback
            // still cover many generations), while the compositor and any queued
            // `cancelStep` get a slot between slices. `slice` is measured, not
            // guessed — the first one is deliberately small and each subsequent
            // size is extrapolated from the previous slice's real cost, so a
            // cheap model still runs long slices and an expensive one self-limits.
            let doneGens = 0;
            let slice = Math.min(msg.count, 8);
            let residentOk = true;
            while (doneGens < msg.count) {
              const n = Math.min(slice, msg.count - doneGens);
              const t0 = performance.now();
              residentOk = await runAgentBatchResident(n, !gridSteps);
              if (!residentOk) break;   // fall through to the per-gen path for the REMAINDER
              if (gridSteps) for (let i = 0; i < n; i++) runStep(true);
              doneGens += n;
              const dt = performance.now() - t0;
              slice = Math.max(1, Math.min(msg.count, Math.round(n * STEP_CHUNK_BUDGET_MS / Math.max(dt, 0.25))));
              if (doneGens < msg.count) {
                await yieldToEventLoop();
                if (cancellable && stepCancelRequested) break;
              }
            }
            if (residentOk) {
              if (gridSteps) {
                // Deferred indicator scan (runStep used deferIndicatorScan): one
                // O(total) scan at the batch tail, identical to per-gen scanning
                // (only the last gen's values are observed).
                if (indicatorScanPending) {
                  if (linkedDefs.length > 0) computeLinkedIndicatorsFromBuffer();
                  if (hasSpatialIndicators) computeSpatialIndicators();
                  indicatorScanPending = false;
                }
                // Sparse-safe grid colour pass (only steps ran since the last pass).
                if (!msg.skipColorPass) runColorPass(true);
              }
              await pullAgentsToCount();
              sendColors();
              // RULE TRACE — the sampled cadence for the RESIDENT batch. The
              // agent store may be a frame behind here (free-mode residency
              // skips the readback), so this awaits the one-shot; an every-gen
              // session never reaches this branch (see agentResidentEligible).
              await traceAfterBatch(traceable);
              return;
            }
            // A slice FAILED: the generations it did are already committed, so the
            // per-gen fallback below must only cover what is left.
            remainingCount = msg.count - doneGens;
          }
          let stoppedByEvent: string | null = null;
          const pacer = makeChunkPacer();
          for (let i = 0; i < remainingCount; i++) {
            // Chunk boundary — this loop already awaits a readback per generation
            // (so the GPU never runs away here), but a 200-generation batch is
            // still one uninterruptible unit of work: yield so a queued
            // `cancelStep` can land and the main thread can repaint.
            if (i > 0 && pacer.due()) {
              await yieldToEventLoop();
              if (cancellable && stepCancelRequested) break;
              pacer.reset();
            }
            // RULE TRACE — the EVERY-GENERATION hook (see the WebGPU-grid loop).
            if (await traceBeforeGeneration(traceable)) break;
            // GLOBAL periodic events at the TOP of the generation. The grid is
            // JS/WASM in this branch (only the AGENTS are on the GPU), so the grid
            // half needs no residency round trip; the agent half runs on the CPU
            // store, which the per-generation GPU path keeps fresh every gen.
            const periodicStopIdx = runPeriodicEvents();
            if (simulateAgents) {
              const ran = await runAgentStepWebGPU();
              if (!ran) runAgentStep();   // GPU bailed (hash overflow / failure) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ JS this step
              // runAgentStep advances sprites itself; the GPU path doesn't, so do it here.
              else if (hasAgentSprites && agentStore) advanceAgentSprites(agentStore);
            }
            // A pre-cell-step Stop Event (a PERIODIC ROOT or the agent step) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â CAPTURE before the cell step (runStep resets the
            // shared flag), SURFACE after generation++.
            const preCellStopIdx = periodicStopIdx || ((agentStore && simulateAgents) ? drainAgentStop() : 0);
            if (stepFn && simulateCells && gridCellsEnabled) runStep(true);
            // agents-only / frozen grid: the agent step IS the generation.
            else if (simulateAgents) advanceGeneration();
            if (preCellStopIdx !== 0) { stoppedByEvent = stopMessages[preCellStopIdx - 1] ?? `Stop event #${preCellStopIdx - 1}`; stopFlag[0] = 0; break; }
            const rawStop = stopFlag[0] ?? 0;
            if (rawStop !== 0) {
              const idx = rawStop - 1;
              stoppedByEvent = stopMessages[idx] ?? `Stop event #${idx}`;
              stopFlag[0] = 0;
              break;
            }
            if (await traceEntered()) break;
          }
          // Deferred indicator scan (see runStep's deferIndicatorScan): one O(total)
          // scan at the batch tail instead of per generation — runs on the FINAL
          // post-batch state, identical to what per-gen scanning would have
          // shipped (only the last gen's values are ever observed).
          if (indicatorScanPending) {
            if (linkedDefs.length > 0) computeLinkedIndicatorsFromBuffer();
            if (hasSpatialIndicators) computeSpatialIndicators();
            indicatorScanPending = false;
          }
          // Post-step-batch colour pass: sparse-safe ("Skip Isolated Empty Cells") —
          // only steps ran since the last pass, so inactive cells' colours are
          // provably unchanged. Every other runColorPass call site stays FULL.
          if (stepFn && gridCellsEnabled && !msg.skipColorPass) runColorPass(true);
          sendStoppable(stoppedByEvent);
          if (stoppedByEvent !== null) self.postMessage({ type: 'stopEvent', message: stoppedByEvent, reqId: msg.reqId });
          // RULE TRACE — sampled cadence + the deferred break (see the grid loop).
          await traceAfterBatch(traceable);
          flushTraceBreak();
        })().catch(e => {
          self.postMessage({ type: 'error', message: '[agents] WebGPU step batch failed: ' + ((e as Error)?.message || e) });
        }).finally(endAsyncStepBatch);
        break;
      }

      // ONE generation of the JS/WASM path, extracted VERBATIM so the
      // synchronous single-step path and the chunked multi-generation path below
      // cannot drift. Returns the stop message when a Stop Event fired, else null.
      const runOneGeneration = (): string | null => {
        // GLOBAL periodic events (Grid / Population) fire at the TOP of the
        // generation, before BOTH layers — so a substrate write or a spawn is
        // visible to this generation's rules. The grid target here is JS/WASM
        // (the WebGPU branch above never reaches this), so `readAttrs` is CPU-
        // authoritative and no residency round trip is needed.
        const periodicStopIdx = runPeriodicEvents();
        // Bond-Graph AgentsÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â one generation = the closed agentÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Âgrid loop:
        //  (gather) agents SampleField the grid as of the previous cell step,
        //  (behave) run behaviourStep + integrate forces + the structural phase,
        //  (deposit) AffectCellsUnder / SecreteToField write the cell READ
        //   buffer ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â THEN the cell CA steps, incorporating the deposit (its
        //  w.set(r) copy carries it; a diffusion rule spreads it). So the agent
        //  step runs BEFORE the cell step (Decision D-FIELD: the field IS the
        //  lattice CA, only the scatter/gather bridge is new).
        // Layers panel (req 1): freeze either layer at runtime. Freezing agents
        // also stops their cell-field deposit (it lives inside runAgentStep).
        if (agentStore && simulateAgents) runAgentStep();
        // A pre-cell-step Stop Event (a PERIODIC ROOT or the agent step) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â CAPTURE it before the cell step (runStep resets the
        // shared flag at its top, which would clobber it), but SURFACE it after
        // generation++ so the paused generation matches the cell-stop semantics.
        const preCellStopIdx = periodicStopIdx || ((agentStore && simulateAgents) ? drainAgentStop() : 0);
        if (stepFn && simulateCells && gridCellsEnabled) runStep(true);
        // generation++ lives inside the CELL step ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â when the cell step didn't
        // run (agents-only model, or the Layers panel froze the grid) an agent
        // step still IS a generation, or the counter sits at 0 forever.
        else if (agentStore && simulateAgents) advanceGeneration();
        if (preCellStopIdx !== 0) { stopFlag[0] = 0; return stopMessages[preCellStopIdx - 1] ?? `Stop event #${preCellStopIdx - 1}`; }
        const rawStop = stopFlag[0] ?? 0;
        if (rawStop !== 0) {
          const idx = rawStop - 1;
          stopFlag[0] = 0;
          return stopMessages[idx] ?? `Stop event #${idx}`;
        }
        return null;
      };

      // The batch TAIL. A chunk boundary is NOT a batch boundary: the indicator
      // scan, the colour pass and the single `stepped` all still happen exactly
      // once, here, at the true end of the batch — so chunking changes nothing an
      // observer (chart history, end conditions, recording, the Overseer) can see.
      const finishBatch = (stoppedByEvent: string | null): void => {
        // Deferred indicator scan (see runStep's deferIndicatorScan): one O(total)
        // scan at the batch tail instead of per generation — runs on the FINAL
        // post-batch state, identical to what per-gen scanning would have shipped.
        if (indicatorScanPending) {
          if (linkedDefs.length > 0) computeLinkedIndicatorsFromBuffer();
          if (hasSpatialIndicators) computeSpatialIndicators();
          indicatorScanPending = false;
        }
        // Post-step-batch colour pass: sparse-safe ("Skip Isolated Empty Cells") —
        // only steps ran since the last pass, so inactive cells' colours are
        // provably unchanged. Every other runColorPass call site stays FULL.
        if (stepFn && gridCellsEnabled && !msg.skipColorPass) runColorPass(true);
        sendStoppable(stoppedByEvent);
        if (stoppedByEvent !== null) {
          self.postMessage({ type: 'stopEvent', message: stoppedByEvent, reqId: msg.reqId });
        }
      };

      if (msg.count > 1) {
        // Multi-generation batch — run it in time-budgeted chunks so Pause, a
        // lower G/F and every queued mutation land within ~one chunk instead of
        // waiting out the whole batch (measured >14 s on a 600x600 async CPU model
        // at G/F 200). The deferral this arms is NOT a new restriction: in the old
        // fully-synchronous loop those same messages simply waited in the event
        // loop until the batch's task ended, and `endAsyncStepBatch` replays them
        // in order after `stepped` is posted — the same observable sequence.
        asyncStepBatchInFlight = true;   // P0: no message may interleave this batch
        (async () => {
          let stoppedByEvent: string | null = null;
          const pacer = makeChunkPacer();
          for (let i = 0; i < msg.count; i++) {
            if (i > 0 && pacer.due()) {
              await yieldToEventLoop();
              if (cancellable && stepCancelRequested) break;
              pacer.reset();
            }
            // RULE TRACE — the EVERY-GENERATION hook. This branch is a JS/WASM
            // grid with CPU agents by construction (both GPU branches returned
            // above), so `traceAwaitFreshness` never actually awaits here; the
            // async form is used anyway because the loop is already async.
            if (await traceBeforeGeneration(traceable)) break;
            stoppedByEvent = runOneGeneration();
            if (stoppedByEvent !== null || await traceEntered()) break;
          }
          finishBatch(stoppedByEvent);
          await traceAfterBatch(traceable);
          flushTraceBreak();
        })().catch(e => {
          self.postMessage({ type: 'error', message: 'Step batch failed: ' + ((e as Error)?.message || e) });
        }).finally(endAsyncStepBatch);
        break;
      }

      // G/F 1 (the default): the historical fully-synchronous path, untouched —
      // no promise, no deferral, no chunk bookkeeping.
      //
      // RULE TRACE — the SYNCHRONOUS hooks. This path is reached only for a
      // JS/WASM grid with CPU agents (both GPU branches broke out above), so no
      // readback is ever owed and the sync cores are complete: no promise is
      // created and the historical path stays one task, as documented above.
      if (traceBeforeGenerationSync(traceable)) {
        // The generation is NOT run. The batch still ends normally (`stepped`),
        // so the main thread's play loop sees a completed batch, then the break.
        finishBatch(null);
        flushTraceBreak();
        break;
      }
      const stopped = runOneGeneration(), entered = traceEnteredSync();
      finishBatch(stopped);
      if (entered) flushTraceBreak();
      else if (traceable && traceArmed() && traceFns.size > 0 && !(traceEveryGen && generation === traceBreakGen)) {
        traceCurrentStateSync();
      }
      break;
    }

    case 'paint': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      const icEntry = msg.mappingId
        ? inputColorFns.find(f => f.mappingId === msg.mappingId)
        : inputColorFns[0];
      const wasmIcKey = msg.mappingId ? sanitiseExportName(msg.mappingId) : '';
      const wasmIcFn = (useWasm && wasmIcKey && wasmInputColorFns[wasmIcKey]) || null;
      // Pre-paint normalisation for WASM (sync mode): InputColor compiles the
      // same copy-line preamble as step, but it reads from attrReadOffset.
      const isSync = updateMode !== 'asynchronous';
      if (wasmIcFn && isSync && readAttrs !== attrsA) {
        for (const attr of cellAttrs) {
          (attrsA[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
        }
        readAttrs = attrsA;
        writeAttrs = attrsB;
      }

      const paintApply = (): void => {
        for (const c of msg.cells) {
          const lyr = c.layer ?? 0;
          if (!inBounds3d(lyr, c.row, c.col)) continue;
          const idx = cellIndexOf(lyr, c.row, c.col);

          // RULE TRACE — a brush stroke that covers the traced cell runs its Input
          // Mapping graph on it, so trace that root with the STROKE's own channel
          // payload, BEFORE the real call rewrites the cell. ABOVE the target
          // branch on purpose: the mapping runs on WASM, on the JS fn, or through
          // the fallback, and the traced ROOT is the same graph in all three — a
          // trace that only fired on the JS arm would go silent on exactly the
          // targets this project refuses to treat as second class.
          // The mapping id resolves EXACTLY as the handler's own `icEntry` did
          // (the message's id, else the first mapping) — a trace of a different
          // mapping than the one that ran would be worse than no trace.
          const traceIcId = msg.mappingId ?? icEntry?.mappingId;
          if (traceCellTarget === idx && !traceCodesStale && traceIcId) {
            const icKey = traceInputColorKey(traceIcId);
            if (traceFns.has(icKey)) {
              traceRootSync(icKey, [...msg.values, ...buildCellArgs(idx, idx)], idx, { kind: 'cell', idx });
            }
          }
          if (wasmIcFn) {
            // WASM InputColor writes via baked-in attrWriteOffset. `values` is the
            // resolved CHANNEL payload (legacy = [r, g, b] → the historical call).
            wasmIcFn(idx, ...msg.values);
            if (isSync) {
              // Sync mode: also copy the per-cell write back to read so the next
              // paint / step sees it. (Async shares one buffer so this is a no-op.)
              for (const attr of cellAttrs) {
                readAttrs[attr.id]![idx] = writeAttrs[attr.id]![idx]!;
              }
            }
          } else if (icEntry?.fn) {
            // InputColor writes to writeAttrs (via w_<attr>[idx])
            // We need to also update readAttrs so the next step sees the change
            icEntry.fn(...msg.values, ...buildCellArgs(idx));
            // Copy written values back to read buffer so step() sees them
            for (const attr of cellAttrs) {
              readAttrs[attr.id]![idx] = writeAttrs[attr.id]![idx]!;
            }
          } else {
            // Fallback: set first bool attribute in BOTH buffers
            const firstBool = cellAttrs.find(a => a.type === 'bool');
            if (firstBool) {
              readAttrs[firstBool.id]![idx] = 1;
              writeAttrs[firstBool.id]![idx] = 1;
            }
          }
        }

        // RULE TRACE — the board changed under the user's hand: re-trace what the
        // rule does next. Coalesced, so a drag (one message per frame) and every
        // other mutation handler below share ONE trace per task.
        scheduleTraceOfCurrentState();

        // Update display.
        const webgpuPaint = useWebGPU && webgpuRuntime?.stepReady;
        if (webgpuPaint && webgpuRuntime) {
          // Patch only the painted cells ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the rest of the GPU buffer holds
          // evolved state we mustn't clobber with the stale CPU mirror.
          const idxs: number[] = [];
          for (const c of msg.cells) {
            const lyr = c.layer ?? 0;
            if (!inBounds3d(lyr, c.row, c.col)) continue;
            idxs.push(cellIndexOf(lyr, c.row, c.col));
          }
          patchWebGPUCells(idxs);
          syncIndicatorsCpuToGpu();   // the brush may have written one
          uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
          // gpuOwnsAttrs stays as-is ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â we only patched a few cells; the rest of
          // the CPU mirror is still stale w.r.t. the evolved GPU state.
          refreshColorsAfterInputWebGPU();
          finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
            .catch(e => self.postMessage({ type: 'error', message: '[webgpu] paint colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
          return;
        }
        refreshColorsAfterInputJS();
        sendColors();
      };

      // After a play sequence on WebGPU, the live state lives on GPU and the
      // CPU `readAttrs` is stale. JS InputColor functions that read-before-write
      // (toggle-style brushes) would compute against pre-play values. Pull the
      // live state down once before iterating cells. (WASM is mutually exclusive
      // with WebGPU, so wasmIcFn isn't reachable when webgpuRuntime is live.)
      if (useWebGPU && webgpuRuntime?.stepReady && gpuOwnsAttrs && icEntry?.fn) {
        const rt = webgpuRuntime;
        readbackAttrs(rt, readAttrs).then(() => {
          gpuOwnsAttrs = false;
          paintApply();
        }).catch(e => self.postMessage({ type: 'error', message: '[webgpu] paint readback failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      paintApply();
      break;
    }

    case 'paintManual': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();

      // Pre-compute per-set sub-attribute metadata once (not per cell).
      const setEntries = msg.sets.flatMap(s => {
        const attr = cellAttrs.find(a => a.id === s.attrId);
        return attr ? [{ s, owners: subInfoOf(attr)?.owners ?? [] }] : [];
      });
      // Brush-parent override: if a parent attribute is itself in `sets`, the
      // brush's value takes precedence over the cell's stored parent value
      // when deciding sub-attribute writability.
      const brushParentOverride = new Map<string, number>();
      for (const s of msg.sets) brushParentOverride.set(s.attrId, s.value);

      const isSync = updateMode !== 'asynchronous';

      // The attributes ACTUALLY written (a sub-attribute whose writes were all
      // suppressed by the parent filter never joins) — patchWebGPUCells uploads
      // ONLY these, so the touched cells' OTHER attributes keep their live GPU
      // values instead of being reverted from the stale CPU mirror.
      const writtenAttrIds = new Set<string>();

      const applyManual = (): void => {
        for (const c of msg.cells) {
          const lyr = c.layer ?? 0;
          if (!inBounds3d(lyr, c.row, c.col)) continue;
          const idx = cellIndexOf(lyr, c.row, c.col);
          const parentAt = (id: string): number | undefined => brushParentOverride.get(id) ?? (readAttrs[id]?.[idx] as number | undefined);
          for (const { s, owners } of setEntries) {
            if (!ownersMatch(owners, parentAt)) continue; // SKIP this cell for this sub-attr
            const buf = readAttrs[s.attrId];
            if (!buf) continue;
            buf[idx] = s.value;
            writtenAttrIds.add(s.attrId);
            // In sync mode the step copies rÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢w at the top of the next step,
            // but a paint that lands between steps must keep both buffers
            // consistent so InputColor / step compiled functions see the new
            // value through w_<id>[idx] reads as well. Async shares one buffer.
            if (isSync) writeAttrs[s.attrId]![idx] = s.value;
          }
        }

        // Display refresh ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â mirror of `paint` tail.
        const webgpuPaint = useWebGPU && webgpuRuntime?.stepReady;
        if (webgpuPaint && webgpuRuntime) {
          const idxs: number[] = [];
          for (const c of msg.cells) {
            const lyr = c.layer ?? 0;
            if (!inBounds3d(lyr, c.row, c.col)) continue;
            idxs.push(cellIndexOf(lyr, c.row, c.col));
          }
          patchWebGPUCells(idxs, writtenAttrIds);
          uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
          refreshColorsAfterInputWebGPU();
          finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
            .catch(e => self.postMessage({ type: 'error', message: '[webgpu] paintManual colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
          return;
        }
        refreshColorsAfterInputJS();
        sendColors();
      };

      // After a Play sequence on WebGPU, the live state lives on GPU and the
      // CPU `readAttrs` is stale. The sub-attribute filter reads parent values
      // from `readAttrs[parentId][idx]`, so pull state down once before
      // iterating cells. Only needed when at least one sub-attr is being set
      // AND the parent isn't being overridden by the brush itself.
      const needsReadback = useWebGPU && webgpuRuntime?.stepReady && gpuOwnsAttrs
        && setEntries.some(e => e.owners.some(o => !brushParentOverride.has(o.parent.id)));
      if (needsReadback && webgpuRuntime) {
        const rt = webgpuRuntime;
        readbackAttrs(rt, readAttrs).then(() => {
          gpuOwnsAttrs = false;
          applyManual();
        }).catch(e => self.postMessage({ type: 'error', message: '[webgpu] paintManual readback failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      applyManual();
      break;
    }

    case 'reset': {
      stepAckId = msg.reqId;
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      // First, so that the Init Events see them.
      if (Object.keys(startModelAttrs).some(k => startModelAttrs[k] !== cachedModelAttrs[k])) {
        Object.assign(cachedModelAttrs, startModelAttrs);
        shareModelAttrs();
      }
      resetGrid();
      // Bond-Graph Agents ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Reset re-seeds the agent population (clear + re-seed
      // the configured initial count + the agent Init Event, PR-A3). Re-allocates
      // the store from the live config so a config edit (maxAgents/seedCount/ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦)
      // takes effect on Reset. The agent Init Event itself runs AFTER runInit()
      // below ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a Create-Agent rule that reads the field must see the cell Init
      // Event's seeded substrate (D-FIELD ordering).
      if (agentsEnabled) { initAgents(); instantiateAgentWasmIfNeeded(); buildAgentWebGPUIfNeeded(); }
      // Init Event runs once per cell on Reset only (not on Load State).
      // When present, it modifies attrs in place AFTER defaults
      // have been applied and BEFORE the color pass / GPU upload.
      const webgpuReset = useWebGPU && webgpuRuntime?.stepReady;
      // Grid Init Event models bypass the GPU init pipeline (see runInit) — the
      // CPU is the init authority, and the !useGPUInit branch below uploads the
      // complete CPU state (per-cell init + the grid-init seed) to the GPU.
      const useGPUInit = !!(webgpuReset && webgpuRuntime?.initPipeline && !cpuMustInit());
      const hadInit = initFn !== null || (useWasm && wasmInitFn !== null) || useGPUInit || gridInitFn !== null;
      // GPU init path: push the CPU defaults to GPU BEFORE dispatching init so
      // the init shader reads from a known-good attrsReadBuf. dispatchInit then
      // writes + swaps; the GPU owns the post-init state.
      if (useGPUInit && webgpuRuntime) {
        uploadAttrs(webgpuRuntime, readAttrs);
        if (orientationReadView) uploadOrientation(webgpuRuntime, orientationReadView);
      }
      // RULE TRACE — the Init roots are traced against the PRE-init state, which
      // is why these calls sit BEFORE the real runs: `resetGrid` has just written
      // the defaults, so the sandbox sees exactly what the real init is about to
      // read. Synchronous for the same reason — an `await` here would let the
      // real init run first and the trace would show its output as its input.
      // (No readback is owed: the CPU mirror IS the authority at this point, and
      // the GPU-init arm uploaded from it a few lines above.)
      if (traceArmed() && traceFns.size > 0 && !traceCodesStale) {
        const initIdx = traceCellIdx();
        if (initIdx !== null && traceFns.has(TRACE_ROOT_INIT)) {
          traceRootSync(TRACE_ROOT_INIT, buildLoopArgs(true, initIdx), initIdx, { kind: 'cell', idx: initIdx });
        }
        if (gridCellsEnabled && traceFns.has(TRACE_ROOT_GRID_INIT)) {
          traceRootSync(TRACE_ROOT_GRID_INIT, buildLoopArgs(), undefined, traceGlobalTarget());
        }
        if (agentsEnabled && agentStore && traceFns.has(TRACE_ROOT_AGENT_INIT)) {
          traceRootSync(
            TRACE_ROOT_AGENT_INIT,
            buildAgentInitArgs(agentStore, agentBehaviourCreate, agentBehaviourAddToWorld, agentStore.highWater),
            undefined, traceGlobalTarget(),
          );
        }
      }
      runInit();
      // Grid Init Event — the GLOBAL seeding pass, AFTER the per-cell Init Event
      // (so a global seed is the final word). Writes CPU readAttrs; on WebGPU a
      // gridInit model always takes the CPU init path (useGPUInit is forced
      // false above), so the block below uploads the complete seeded state.
      runGridInit();
      // Agent Init Event + colour pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â after the cell Init Event (D-FIELD).
      if (agentsEnabled) { runAgentInit(); runAgentColorPass(); }
      // "Skip Isolated Empty Cells": rebuild the active set from the re-seeded grid.
      rebuildActiveSetFromGrid();
      if (hadInit) {
        // Init wrote to attrs after resetGrid's color refresh ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â recompute
        // colors so the user sees the post-init state, not the defaults.
        // WebGPU path skips this and recomputes via runColorPassWebGPU below.
        if (!(useWebGPU && webgpuRuntime?.stepReady)) refreshColorsAfterInputJS();
      }
      if (webgpuReset && webgpuRuntime) {
        // When the JS / WASM init ran (no GPU init pipeline), CPU readAttrs
        // holds the post-init state ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â push it to GPU. When the GPU init ran,
        // the GPU already owns the post-init attrsReadBuf and uploading again
        // would clobber it.
        if (!useGPUInit) {
          uploadAttrs(webgpuRuntime, readAttrs);
          if (orientationReadView) uploadOrientation(webgpuRuntime, orientationReadView);
        }
        uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
        syncIndicatorsCpuToGpu();
        gpuOwnsAttrs = useGPUInit;
        refreshColorsAfterInputWebGPU();
        // RULE TRACE — the post-Reset board is a new "state on screen", so the
        // on-demand cadence traces it. CHAINED after the finalize rather than
        // queued now: the trace may itself owe a GPU→CPU readback (the GPU-init
        // arm leaves `gpuOwnsAttrs` set), and two readbacks in flight over one
        // runtime is exactly what the one-shot discipline exists to avoid.
        finalizeStepWebGPU({ needColors: true }).then(() => { sendColors(); scheduleTraceOfCurrentState(); })
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] reset colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      sendColors();
      scheduleTraceOfCurrentState();
      break;
    }

    case 'recompile': {
      // RULE TRACE — the fns in hand were built from the PREVIOUS graph, and the
      // engine is about to run the new one. They are held (not cleared) but
      // marked stale, so every hook goes quiet until the main thread's `setTrace`
      // arrives with the re-compiled trace build. The ORDER is fixed by the
      // engine's needs: the recompile must not wait on a second JS compile, so it
      // always lands first, and a trace of the old graph against the new engine
      // would be a lie with a plausible face — the exact failure this project's
      // rules are written against.
      if (traceFns.size > 0) traceCodesStale = true;
      traceBreakGen = -1;
      updateMode = msg.updateMode || updateMode;
      asyncScheme = msg.asyncScheme || asyncScheme;
      if ((msg as RecompileMsg).viewerIds) {
        viewerIdMap = (msg as RecompileMsg).viewerIds!;
        syncActiveViewerToMemory();
      }
      compileFns(msg.stepCode, msg.inputColorCodes, (msg as RecompileMsg).outputMappingCodes || [], (msg as RecompileMsg).initCode || '', (msg as RecompileMsg).gridInitCode || '', (msg as RecompileMsg).gridPeriodicCodes || []);
      // Dropped-table WebGPU model: a soft recompile keeps the (dropped) layout,
      // so if this graph edit ADDED a neighbour read to a CPU-executed function
      // (init / gridInit / OM / inputColor), that function would index a table
      // that isn't reserved. We can't reallocate here (the grid state must
      // survive a soft recompile) — surface a clear one-time error asking the
      // user to reload, which does a full reinit that rebuilds the table.
      if (nbrTableDropped && !nbrTableDroppedErrorPosted) {
        const rc = msg as RecompileMsg;
        const nowIndexesNbr =
          codeIndexesNeighbourTable(rc.initCode)
          || codeIndexesNeighbourTable(rc.gridInitCode)
          || (rc.outputMappingCodes ?? []).some(o => codeIndexesNeighbourTable(o.code))
          || (msg.inputColorCodes ?? []).some(ic => codeIndexesNeighbourTable(ic.code));
        if (nowIndexesNbr) {
          nbrTableDroppedErrorPosted = true;
          self.postMessage({
            type: 'error',
            message: 'This edit added a neighbor read to the Init / Grid Init / brush of a large WebGPU model whose per-cell neighbor table was dropped for memory. Reload the model to apply it.',
          });
        }
      }
      // "Skip Isolated Empty Cells": re-resolve from the (possibly changed) config
      // + rebuild from the CURRENT grid (a soft recompile keeps the grid state), so
      // the active-set params/args stay consistent with the just-recompiled step.
      sieConfig = (msg as RecompileMsg).skipIsolatedEmpty ?? null;
      setupActiveSet();
      recomputeSieIncremental();
      rebuildActiveSetFromGrid();
      // Bond-Graph Agents: recompile the agent behaviour fn (graph-only edit, no
      // reinit). The store + populations persist (a maxAgents/maxBonds change
      // forces a full reinit instead). Live force/bond params re-clamp ÃƒÅ½Ã¢â‚¬Ât.
      {
        const rc = msg as RecompileMsg;
        if (rc.centerBased) centerBasedConfig = rc.centerBased;
        if (rc.agentSearchReach !== undefined) agentSearchReach = rc.agentSearchReach;
        checkLegacyPhysicsFlags();   // C6 (P5) — one-time per worker
        if (rc.agentUsesField !== undefined) agentUsesField = !!rc.agentUsesField;
        if (rc.agentUsesDensity !== undefined) agentUsesDensity = !!rc.agentUsesDensity;
        if (rc.ruleUse) { ruleUse = rc.ruleUse; setupRuleUse(indicatorsList); }
        if (rc.agentResidencyClean !== undefined) agentGraphResidencyClean = !!rc.agentResidencyClean;
        if (rc.agentColorViewer !== undefined) agentColorViewer = rc.agentColorViewer || '';
        if (rc.agentHasSprites !== undefined) hasAgentSprites = !!rc.agentHasSprites;
        // P4 — the queue stride only takes effect on the next store allocation
        // (it IS the array shape), which is why `bondRequestDepth` + the queue-verb
        // usage are in SimulatorView's `needsFullInit` set. Stashing it here keeps
        // a later reinit (reset / dims change) in lockstep with the code just
        // recompiled, rather than re-allocating against the previous stride.
        if (rc.agentBondReqSlots !== undefined) agentBondReqSlots = Math.max(1, Math.floor(rc.agentBondReqSlots));
        if (rc.agentFieldGates !== undefined) agentFieldGates = normalizeFieldGates(rc.agentFieldGates);
        // P5 — the partition table rides EVERY recompile (a partition-mode edit is
        // a graph-only change, so it must not need a full reinit to take effect).
        agentDividePartitions = rc.agentDividePartitions ?? [];
        // D3 / D4 — like the partition table, these ride EVERY recompile: wiring
        // the Division Event's `siblingId` (or dropping a Form Bond into it) is a
        // graph-only change that must take effect without a full reinit, and both
        // ABI sides have to flip together or every trailing arg shifts.
        agentUsesDivisionSibling = !!rc.agentUsesDivisionSibling;
        agentUsesDivisionRequests = !!rc.agentUsesDivisionRequests;
        compileAgentFns(rc.agentBehaviourCode, rc.agentInitCode, rc.agentDivisionCode, rc.agentOutputMappingCodes, rc.agentInputMappingCodes, rc.agentPeriodicCodes);
        // PR6b-1 / PR7: re-resolve the agent target + stash the per-target payload.
        // If the WASM backing requirement changes (JS/WebGPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬Â WASM, since wasm
        // needs the store on a WebAssembly.Memory), re-init the store so its arrays
        // sit on (or off) the memory; otherwise a graph-only edit keeps the
        // population. Then (re-)instantiate the WASM loop or (re-)build the WebGPU
        // runtime against the (possibly fresh) store. (JSÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬ÂWebGPU does NOT change
        // the backing ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the GPU has its own buffers ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â so the population persists.)
        const newTarget = resolveAgentTarget(rc.agentTarget, rc.agentWasmBytes, rc.agentWebgpuBehaviourShader, rc.agentWebgpuForceShader);
        pendingAgentWasmBytes = rc.agentWasmBytes ?? null;
        agentWasmViewerGuardIds = rc.agentWasmViewerGuardIds ?? [];
        pendingAgentLayoutExtras = rc.agentLayoutExtras ?? null;
        pendingAgentWasmLayoutSig = rc.agentWasmLayoutSig ?? null;
        pendingAgentWebgpuBehaviour = rc.agentWebgpuBehaviourShader ?? null;
        pendingAgentWebgpuForce = rc.agentWebgpuForceShader ?? null;
        pendingAgentWebgpuMaxAgents = rc.agentWebgpuMaxAgents ?? 0;
        pendingAgentWebgpuMaxHashBins = rc.agentWebgpuMaxHashBins ?? 0;
        pendingAgentWebgpuLayout = rc.agentWebgpuLayout ?? null;
        pendingAgentRenderLayout = rc.agentRenderLayout ?? null;
        pendingAgentWebgpuUsesI32Write = rc.agentWebgpuUsesI32Write ?? false;
        pendingAgentWebgpuUsage = rc.agentWebgpuUsage ?? {};
        pendingAgentWebgpuOmShaders = rc.agentWebgpuOmShaders ?? [];
        const backingChanged = (newTarget === 'wasm') !== (agentStore?.wasmBacked ?? false) && !agentWasmBackedDev;
        agentTarget = newTarget;
        if (agentsEnabled && backingChanged) { initAgents(); runAgentInit(); runAgentColorPass(); }
        instantiateAgentWasmIfNeeded();
        buildAgentWebGPUIfNeeded();
        clampAgentDt();
      }
      // Variegated Cells: re-fill the facePatternLookup + interaction-table
      // regions in wasmMemory. The regions themselves stay at the same
      // offsets (no reallocation ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â initGrid sized them at init time from the
      // attribute schema, which a recompile doesn't change). Writes through
      // the existing typed-array views so WASM keeps the same source of truth.
      initVariegation((msg as RecompileMsg).variegated, (msg as RecompileMsg).interactionTables);
      // Push the re-flattened variegation buffers to the GPU as well so a
      // WebGPU recompile picks up the same values (in case interaction tables
      // / facePatternLookup changed). No-op when GPU isn't ready or variegation
      // is off.
      syncVariegationToGPU();
      stopMessages = (msg as RecompileMsg).stopMessages || [];
      if ((msg as RecompileMsg).webgpuStopCheckInterval !== undefined) {
        webgpuStopCheckInterval = Math.max(1, Math.floor((msg as RecompileMsg).webgpuStopCheckInterval!));
      }
      // Agents-only: skip the lattice WASM instantiate (see the init handler ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // the compiler layout carries nbr tables the worker layout omits).
      if (gridCellsEnabled) tryInstantiateWasmModule((msg as RecompileMsg).wasmStepBytes, (msg as RecompileMsg).wasmExports, (msg as RecompileMsg).wasmMinPages);
      if ((msg as RecompileMsg).wasmStepError && gridCellsEnabled) {
        postFallback('[wasm] recompile failed, falling back to JS: ' + (msg as RecompileMsg).wasmStepError);
      }
      // Wave 3: rebuild WebGPU runtime when the shader source arrives. Only
      // re-init when there's a non-empty shader payload AND the user has
      // useWebGPU on at the time the recompile lands; setUseWebGPU handles
      // the "user just enabled it" case separately.
      const recompile = msg as RecompileMsg;
      if (useWebGPU && recompile.webgpuShaderCode) {
        startWebGPUInit(recompile.webgpuShaderCode, recompile.webgpuEntryPoints, recompile.webgpuLayout, recompile.webgpuShaderError);
      } else if (useWebGPU && recompile.webgpuShaderError) {
        // Only surface WebGPU compile errors when the user has WebGPU selected.
        // Pre-Wave-A-PR1, the sender always speculatively compiled WebGPU and
        // forwarded the error regardless of target ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â which spammed users with
        // async-only-node errors while running on JS/WASM. Sender now skips
        // the compile when !useWebGPU; this guard is a belt-and-suspenders
        // defence against any stale message that still carries the field.
        self.postMessage({ type: 'error', message: '[webgpu] recompile failed: ' + recompile.webgpuShaderError });
      }
      self.postMessage({ type: 'ready' });
      break;
    }

    case 'setUseWasm': {
      // Agents-only: the lattice targets stay off (no cell step exists; the
      // lattice WASM module was never instantiated against this layout).
      const enableWasm = !!msg.enabled && gridCellsEnabled;
      // If the user just turned WASM on, drain GPU state to CPU before tearing
      // down the runtime ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise gpuOwnsAttrs CPU mirror is stale and the
      // first JS/WASM step runs against pre-Play data. Then enforce mutual
      // exclusion (WASM on ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ WebGPU off).
      if (enableWasm && useWebGPU && webgpuRuntime?.stepReady) {
        const rt = webgpuRuntime;
        void (async () => {
          try {
            if (gpuOwnsAttrs) await readbackAttrs(rt, readAttrs);
            gpuOwnsAttrs = false;
          } catch (e) {
            self.postMessage({ type: 'error', message: '[webgpu] setUseWasm drain failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          }
          useWasm = enableWasm;
          useWebGPU = false;
          destroyWebGPURuntime(webgpuRuntime);
          webgpuRuntime = null;
          self.postMessage({ type: 'useWasmStatus', enabled: useWasm, ready: wasmStepFn !== null });
        })();
        break;
      }
      useWasm = enableWasm;
      self.postMessage({ type: 'useWasmStatus', enabled: useWasm, ready: wasmStepFn !== null });
      break;
    }

    case 'setUseWebGPU': {
      // Agents-only: never bring up the lattice GPU runtime (its buffers would
      // be sized for a grid the model doesn't simulate).
      const enableWebGPU = !!msg.enabled && gridCellsEnabled;
      // Toggling WebGPU OFF: drain GPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU AND mark the runtime's directRender
      // flag false so any subsequent sendColors falls through to the colors-
      // transfer path (otherwise sendColors keeps short-circuiting on the live
      // runtime's stale directRender bit and the canvas freezes silently).
      if (!enableWebGPU && useWebGPU && webgpuRuntime?.stepReady) {
        const rt = webgpuRuntime;
        void (async () => {
          try {
            if (gpuOwnsAttrs) await readbackAttrs(rt, readAttrs);
            gpuOwnsAttrs = false;
          } catch (e) {
            self.postMessage({ type: 'error', message: '[webgpu] setUseWebGPU drain failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          }
          useWebGPU = false;
          if (webgpuRuntime) webgpuRuntime.directRender = false;
          self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: false, directRender: false });
        })();
        break;
      }
      useWebGPU = enableWebGPU;
      if (useWebGPU && useWasm) {
        // Mutual exclusion: WebGPU wins.
        useWasm = false;
      }
      // ⚠ NEVER NARRATE A RUNTIME THAT IS MID-REBUILD (the "the board blinks an
      // older state while compiling" bug, 2026-09-07). The main thread posts
      // `setUseWebGPU` immediately BEHIND every `recompile`, and by the time it
      // is processed a teardown recompile has already nulled `webgpuRuntime`
      // for an async rebuild — so this echo, built from `webgpuRuntime?.
      // stepReady ?? false`, reported ready:false for a runtime that was very
      // much alive. The main thread reads ready:false as "WebGPU died",
      // releases the direct-render canvas and blits the CPU `colours` mirror
      // that direct render deliberately leaves stale: measured, a PAUSED Game
      // of Life at generation 3716 flashed its generation-423 board. The
      // rebuild's own completion posts the truth a few ms later, so the correct
      // thing to say here is NOTHING.
      if (!(useWebGPU && webgpuGridRebuildInFlight())) {
        self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: webgpuRuntime?.stepReady ?? false, directRender: webgpuRuntime?.directRender ?? false, voxelRender: webgpuRuntime?.voxelRender ?? false });
      }
      break;
    }

    case 'setRecording': {
      recording = !!msg.enabled;
      // Absent ⇒ true (back-compat with a main thread that doesn't send it).
      recordingNeedsColors = recording && (msg.needColors !== false);
      break;
    }

    case 'setSimLayers': {
      // Runtime per-layer freeze (Layers panel). Takes effect on the next step
      // batch; both default true so a never-sent message keeps current behaviour.
      simulateCells = !!msg.simulateCells;
      simulateAgents = !!msg.simulateAgents;
      break;
    }

    case 'setAgentSnapshotVelocity': {
      // Vision-cone display needs a per-agent heading; vx/vy are otherwise
      // gated on sprites. Takes effect on the next snapshot.
      agentSnapshotVelocity = !!msg.on;
      break;
    }

    case 'requestColorsSnapshot': {
      // One-shot colors readback for screenshot under WebGPU direct render.
      // Reads back the current GPU colors buffer and posts the bytes to the
      // main thread. Tag echoed back so the requester can match the response.
      const tag = msg.tag ?? '';
      const rt = webgpuRuntime;
      // L1: the voxel render leaves the CPU colours mirror stale exactly like 2D
      // direct render, so it needs the same one-shot readback before snapshotting
      // — and so does the E2 composite, which is neither (gridColorsMirrorStale
      // is the one predicate covering all three).
      if (rt && gridColorsMirrorStale()) {
        void (async () => {
          try {
            await readbackColors(rt, colors);
            const snap = new Uint8ClampedArray(colors);
            self.postMessage(
              { type: 'colorsSnapshot', tag, w: width, h: height, colors: snap },
              { transfer: [snap.buffer] },
            );
          } catch (e) {
            self.postMessage({ type: 'error', message: '[webgpu] colors snapshot failed: ' + ((e instanceof Error) ? e.message : String(e)) });
            self.postMessage({ type: 'colorsSnapshot', tag, w: width, h: height });
          }
        })();
      } else {
        // No WebGPU / no direct render: CPU `colors` mirror is already current
        // (sendColors path keeps it populated). Just ship a copy.
        const snap = new Uint8ClampedArray(colors);
        self.postMessage(
          { type: 'colorsSnapshot', tag, w: width, h: height, colors: snap },
          { transfer: [snap.buffer] },
        );
      }
      break;
    }

    case 'setInspectCells': {
      // Declarative ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â replace the subscription set. Filter out-of-range
      // indices so a stale popup from before a grid resize doesn't keep
      // emitting garbage. Fire one immediate response so the popup opens
      // populated without waiting for the next step.
      inspectCellIdxs = msg.cellIdxs.filter(i => Number.isInteger(i) && i >= 0 && i < total);
      if (inspectCellIdxs.length > 0) {
        const rt = webgpuRuntime;
        if (useWebGPU && rt?.stepReady) {
          // Under WebGPU direct render, both the CPU attrs mirror and the CPU
          // colors mirror are stale between steps. Readback both before firing
          // the first postInspectCellsData so the popup opens with correct
          // values AND the right swatch RGB.
          void (async () => {
            try {
              await ensureCpuAttrsFresh();
              await readbackColors(rt, colors);
            } catch (e) {
              self.postMessage({ type: 'error', message: '[webgpu] inspect readback failed: ' + ((e instanceof Error) ? e.message : String(e)) });
              return;
            }
            postInspectCellsData();
          })();
        } else {
          postInspectCellsData();
        }
      }
      break;
    }

    case 'refreshDisplay': {
      // Main thread requests a fresh present pass ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â sent on visibility-return
      // and after a soft recompile completes. Under WebGPU direct render, the
      // OffscreenCanvas can land in an unpresented state after the recompile's
      // device-swap inside startWebGPUInit (unconfigure ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ configure with new
      // device ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ dispatch present), and the next compositor frame may show
      // blank until something forces a new dispatch. Re-running the color
      // pass + present here is cheap and idempotent. Posts a fresh `stepped`
      // so the main thread also runs draw() and updates the visible canvas.
      if (useWebGPU && webgpuRuntime?.stepReady) {
        const rt = webgpuRuntime;
        if (rt.directRender) {
          try {
            dispatchColorPassAndPresent(rt, activeViewer);
            self.postMessage({ type: 'stepped', generation });
          } catch (e) {
            self.postMessage({ type: 'error', message: '[webgpu] refreshDisplay failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          }
        } else {
          // Non-direct path: readback colors so the main thread has fresh
          // pixels to drawImage. async IIFE to avoid making onmessage async.
          void (async () => {
            try {
              dispatchOutputMapping(rt, activeViewer);
              await readbackColors(rt, colors);
              self.postMessage({ type: 'stepped', generation, colors: new Uint8ClampedArray(colors) });
            } catch (e) {
              self.postMessage({ type: 'error', message: '[webgpu] refreshDisplay failed: ' + ((e instanceof Error) ? e.message : String(e)) });
            }
          })();
        }
      }
      break;
    }

    case 'attachCanvas': {
      // Main thread deferred the canvas transfer until WebGPU runtime is up.
      // Wire it into the existing runtime via setupDirectRender, then dispatch
      // an immediate color pass + present so the canvas isn't blank when the
      // main thread drawImage's it on the next frame.
      if (!webgpuRuntime || !webgpuRuntime.stepReady) {
        self.postMessage({ type: 'error', message: '[webgpu] attachCanvas before runtime ready' });
        break;
      }
      webgpuRuntime.canvas = msg.canvas;
      try {
        setupDirectRender(webgpuRuntime);
        if (webgpuRuntime.directRender) {
          dispatchColorPassAndPresent(webgpuRuntime, activeViewer);
          self.postMessage({ type: 'stepped', generation });
          self.postMessage({ type: 'useWebGPUStatus', enabled: useWebGPU, ready: true, directRender: true });
        }
      } catch (e) {
        const m = (e instanceof Error) ? e.message : String(e);
        self.postMessage({ type: 'error', message: '[webgpu] attachCanvas failed: ' + m });
      }
      break;
    }

    case 'attachVoxelCanvas': {
      // L1 — the 3D sibling of attachCanvas. The main thread transferred a
      // display-pixel-sized OffscreenCanvas once the grid WebGPU runtime was
      // ready; build the compaction + indirect-draw pipelines on it, apply the
      // last camera, present once, and ack. Any failure acks active:false and the
      // main thread keeps today's colours-readback + gl3d path.
      if (!webgpuRuntime || !webgpuRuntime.stepReady) {
        self.postMessage({ type: 'voxelRenderStatus', active: false, message: 'runtime not ready' });
        break;
      }
      {
        const rt = webgpuRuntime;
        void (async () => {
          try {
            const ok = await setupVoxelRender(rt, msg.canvas);
            // A newer runtime landed while the WGSL validated — the pipelines we
            // just built belong to a runtime nobody uses. Bail; the main thread
            // re-attaches on the newer runtime's useWebGPUStatus.
            if (!ok || webgpuRuntime !== rt) {
              if (webgpuRuntime !== rt) destroyVoxelRender(rt);
              self.postMessage({ type: 'voxelRenderStatus', active: false });
              return;
            }
            if (gridRenderView) uploadVoxelView(rt, gridRenderView);
            uploadVoxelViz(rt, gridViz3d, gridPlane3d);   // re-apply the scene geometry (wireframes + brush plane)
            presentVoxelsIfActive();
            // ACK the worker's ACTUAL `gridUiSync`. `gridUiSync` is a MODULE flag
            // that SURVIVES a re-attach (a display resize re-attaches on the SAME
            // worker), so the main thread must NOT assume the module default here
            // — assuming ON while the worker is OFF strands its mirror and its
            // `if (!posted)` guard then suppresses every later ON post (pause /
            // inspect / shadows / recording silently stop working, forever).
            self.postMessage({ type: 'voxelRenderStatus', active: true, uiSync: gridUiSync });
          } catch (e) {
            destroyVoxelRender(rt);
            self.postMessage({ type: 'voxelRenderStatus', active: false, message: (e as Error)?.message || String(e) });
          }
        })();
      }
      break;
    }

    case 'setGridCamera': {
      // Camera / lighting / clip uniform (orbit/pan/zoom/settings). Present-only:
      // re-present with the new view (the GPU colours buffer holds the last frame).
      gridRenderView = msg.view;
      if (webgpuRuntime?.voxelRender) {
        uploadVoxelView(webgpuRuntime, msg.view);
        presentVoxelsIfActive();
      }
      break;
    }

    case 'setGridViz': {
      // Which SCENE-ANCHORED geometry the free-mode voxel render draws: the
      // wireframes (bounds/grid/axes, mirroring gl3d's Viz3D toggles) and the brush
      // interaction plane. Present-only: re-present with the new set.
      gridViz3d = { axes: !!msg.axes, grid: !!msg.grid, bounds: !!msg.bounds };
      gridPlane3d = msg.plane ? { axis: msg.plane.axis, pos: msg.plane.pos } : null;
      if (webgpuRuntime?.voxelRender) {
        uploadVoxelViz(webgpuRuntime, gridViz3d, gridPlane3d);
        presentVoxelsIfActive();
      }
      break;
    }

    case 'setGridUiSync': {
      // OFF: the voxel render owns the display, nothing crosses the wire.
      // ON: a consumer needs the CPU colours mirror (gl3d frame render + its pick
      // FBO, recording, inspect). Ship ONE colours frame immediately so a PAUSED
      // frame-mode gl3d has pixels straight away — a paused sim posts no step, so
      // without this the flip would show a blank/stale volume until the next Play.
      {
        const wasOff = !gridUiSync;
        gridUiSync = !!msg.on;
        const rt = webgpuRuntime;
        if (gridUiSync && wasOff && useWebGPU && rt?.stepReady && voxelRenderOn()) {
          asyncStepBatchInFlight = true;   // no message may interleave the readback
          // The flag MUST be cleared from a finally (audit H2): a throw with it set
          // would defer every later message with no replay — a silent dead-lock.
          void (async () => {
            try {
              await readbackColors(rt, colors);
              colorsDirty = true;
              sendColors();
            } finally { endAsyncStepBatch(); }
          })();
        }
      }
      break;
    }

    case '__voxelReadback': {
      // L1 DEV probe (verification only). Occlusion-safe proof of the compaction:
      // the instance count the GPU computed, read straight out of the indirect
      // draw args, plus the state a test needs to reproduce it CPU-side.
      void (async () => {
        try {
          const rt = webgpuRuntime;
          if (!rt || !rt.voxelRender) { self.postMessage({ type: '__voxelReadback', active: false }); return; }
          const r = await debugReadVoxelInstances(rt, msg.sample ?? 0);
          self.postMessage({
            type: '__voxelReadback', active: true, uiSync: gridUiSync, presents: voxelPresentCount,
            instanceCount: r?.instanceCount ?? -1, vertexCount: r?.vertexCount ?? -1,
            sample: r?.sample ?? [], total: rt.layout.total,
            gridW: rt.layout.gridWidth, gridH: rt.layout.gridHeight, gridD: rt.layout.gridDepth,
          });
        } catch (e) {
          self.postMessage({ type: '__voxelReadback', active: false, error: (e as Error)?.message || String(e) });
        }
      })();
      break;
    }

    case 'refreshGridDisplay': {
      // Tab-refocus / soft-recompile analogue of refreshDisplay for the voxel
      // canvas — re-present so a stale/unpresented canvas repaints.
      if (webgpuRuntime?.voxelRender) {
        if (gridRenderView) uploadVoxelView(webgpuRuntime, gridRenderView);
        uploadVoxelViz(webgpuRuntime, gridViz3d, gridPlane3d);
        presentVoxelsIfActive();
      }
      break;
    }

    case 'attachAgentCanvas': {
      // A1: the main thread transferred a display-pixel-sized OffscreenCanvas —
      // set up the agent render pipeline on the agent WebGPU runtime, present
      // once, and ack. Any failure acks active:false (main thread keeps the CPU
      // overlay path). Async setup (validates the WGSL module) via an IIFE.
      const s = agentStore;
      // webgpu target → render straight from the full compute runtime (A1); a CPU
      // (js/wasm) target → build a lightweight render-ONLY surface (A2) from the
      // shipped render layout. Either way present once + ack.
      if (!s || (!agentWebgpuRuntime && !pendingAgentRenderLayout)) {
        self.postMessage({ type: 'agentRenderStatus', active: false });
        break;
      }
      if (agentWebgpuRuntime && !agentWebgpuRuntime.ready) {
        self.postMessage({ type: 'agentRenderStatus', active: false });
        break;
      }
      void (async () => {
        // An engine dropped while this waits (Reset right after loading): stop WITHOUT an
        // answer. The main thread attaches a new canvas when the new engine is ready, and a
        // late "failed" would make it give that one up.
        const drops = agentSurfaceDrops;
        let own: AgentRenderSurface | null = null;   // built here, not yet known to anyone
        const dropped = (): boolean => {
          if (drops === agentSurfaceDrops) return false;
          if (own) destroyAgentRenderSurface(own);
          return true;
        };
        try {
          let rt: AgentRenderSurface | null = agentWebgpuRuntime;
          if (!rt) {
            // A2 — CPU target: the three render buffers on the shared device.
            // Audit H3: REUSE an existing render-only surface when the shipped
            // layout still matches. A re-attach fires on every REAL display-size
            // change (once per frame while a panel splitter is dragged) and never
            // changes the layout, so building a new surface each time orphaned
            // three maxAgents-sized buffers AND a shared-device reference that
            // could never be released (the device became undestroyable). A
            // stale-layout surface is destroyed before the rebuild.
            const want = pendingAgentRenderLayout!;
            const prev = agentRenderRuntime;
            if (prev && prev.layout.maxAgents === want.maxAgents
                && (prev.layout.gridDepth ?? 1) === (want.gridDepth ?? 1)
                && prev.layout.f32Len === want.f32Len) {
              rt = prev;
            } else {
              if (prev) { destroyAgentRenderSurface(prev); agentRenderRuntime = null; }
              rt = own = await createAgentRenderOnlyRuntime(want);
              if (dropped()) return;
              if (!rt) { self.postMessage({ type: 'agentRenderStatus', active: false }); return; }
            }
          }
          // E2: `composite` → the canvas is WORLD-sized and carries BOTH the
          // WebGPU grid layer AND the agent discs (one encoder). Requires the grid
          // runtime on the SAME shared device (E1) — assert before enabling.
          const wantComposite = !!msg.composite
            && !!webgpuRuntime && !!webgpuRuntime.colorsBuf
            && rt.device === webgpuRuntime.device;
          const ok = wantComposite
            ? await setupAgentCompositeRender(rt, msg.canvas)
            : await setupAgentDirectRender(rt, msg.canvas);
          if (dropped()) return;
          if (!ok) {
            // A render-only surface (possibly the REUSED one) is torn down here —
            // clear the module ref too so a later attach can't hand out a destroyed
            // surface (audit H3's reuse path).
            if (rt !== agentWebgpuRuntime) {
              destroyAgentRenderSurface(rt);
              if (agentRenderRuntime === rt) agentRenderRuntime = null;
            }
            self.postMessage({ type: 'agentRenderStatus', active: false });
            return;
          }
          if (rt !== agentWebgpuRuntime) agentRenderRuntime = rt;
          own = null;
          agentRenderActive = true;
          agentCompositeActive = wantComposite;
          // A canvas re-attach (display resize / pane refocus) does NOT rebuild the
          // compute runtime, so if a free-mode resident batch left the CPU store
          // stale the GPU is still authoritative. Force-clearing the stale flag here
          // (the old code) LIED that the CPU was fresh, so the present below then
          // uploaded the stale store and REVERTED the sim (the Particle-Life
          // "brush-remove then it jumps back" bug). Instead read the GPU state down
          // if stale (a no-op on a fresh/rebuilt runtime or a CPU target, where the
          // CPU is genuinely authoritative), so the CPU is truly fresh before the
          // present uploads it — an identity upload, no revert.
          await ensureAgentStoreFresh();
          if (dropped()) return;
          if (agentRenderView) applyAgentRenderView(rt, agentRenderView);
          uploadAgentViz(rt, agentViz3d, agentPlane3d);   // re-apply the scene geometry (wireframes + brush plane)
          presentAgentsIfActive();
          // ACK the worker's ACTUAL `agentUiSync` — same rule as the voxel ack
          // above: the module flag survives a re-attach on the SAME worker, so the
          // main thread mirrors what the worker reports instead of assuming ON.
          self.postMessage({ type: 'agentRenderStatus', active: true, composite: agentCompositeActive, uiSync: agentUiSync });
        } catch (e) {
          if (dropped()) return;
          agentRenderActive = false;
          self.postMessage({ type: 'agentRenderStatus', active: false, message: (e as Error)?.message || String(e) });
        }
      })();
      break;
    }

    case 'setAgentCamera': {
      // Camera / tiling / graphics uniform (pan/zoom/resize/settings). Present-
      // only: re-present with the new view (the GPU buffers hold the last frame).
      agentRenderView = msg.view;
      {
        const rt = activeRenderSurface();
        if (agentRenderActive && rt) {
          applyAgentRenderView(rt, msg.view);
          // Present now only when idle — a batch in flight is deferred (won't reach
          // here); a per-gen/mutation present covers the running case via sendColors.
          // FromStore (upload fields/colours, then present), NOT a raw present:
          // at load the only prior upload can be the attach-time present made
          // BEFORE seeding/colouring settled, so a raw camera present could show
          // an empty/stale frame. Camera posts are rAF-coalesced + deduped
          // main-side, so the extra upload cost is one-shot.
          if (!agentStoreStale) presentAgentsIfActive();
          else presentAgentsOnce(rt, agentStore ? agentStore.highWater : 0);
        }
      }
      break;
    }

    case 'setAgentUiSync': {
      // While ON the resident batch reads back + ships the snapshot each frame
      // (features need CPU state). Turning it ON when the store is stale pulls
      // state down once so the next snapshot is fresh.
      const wasOff = !agentUiSync;
      agentUiSync = !!msg.on;
      if (agentUiSync && wasOff && agentStore) {
        // OFF→ON: a consumer now needs live CPU agent state. Pull the GPU state
        // down (if a free-mode resident batch left it stale) AND ship ONE snapshot,
        // so a paused frame-mode renderer — the Phase C 3D gl3d full render, which
        // draws/picks agents from the snapshot, not the sphere canvas — has fresh
        // agents immediately (a paused sim ships no step, hence no snapshot without
        // this). Free mode (uiSync off) ships no snapshot, so nothing to undo.
        asyncStepBatchInFlight = true;
        // try/finally is MANDATORY (audit H2): sendColors() does real work that can
        // throw (typed-array slicing at capacity, a postMessage transfer-list
        // DataCloneError, an OM colour-pass edge case). Without the finally the
        // in-flight flag would stay set forever and the dispatcher's guard would
        // defer EVERY subsequent message with no replay — the simulator freezes
        // with no error surfaced.
        void (async () => {
          try { await ensureAgentStoreFresh(); sendColors(); }
          finally { endAsyncStepBatch(); }
        })();
      }
      break;
    }

    case 'setAgentViz': {
      // Which scene-anchored geometry the free-mode 3D agent render draws: the
      // wireframes (bounds/grid/axes, mirroring gl3d's Viz3D toggles) and the brush
      // interaction plane. Present-only: re-present with the new set. The agent
      // sibling of setGridViz.
      agentViz3d = { axes: !!msg.axes, grid: !!msg.grid, bounds: !!msg.bounds };
      agentPlane3d = msg.plane ? { axis: msg.plane.axis, pos: msg.plane.pos } : null;
      {
        const rt = activeRenderSurface();
        if (agentRenderActive && rt) {
          uploadAgentViz(rt, agentViz3d, agentPlane3d);
          // NEVER upload a stale CPU store (the documented present rule) —
          // presentAgentsIfActive present-onlys when stale.
          presentAgentsIfActive();
        }
      }
      break;
    }

    case 'setAgentSpriteAtlas': {
      // Install the main-thread-built sprite atlas on whichever render surface is
      // live, then re-present so the frame picks it up immediately (a paused sim
      // ships no step). The bitmap is CONSUMED (closed) by setAgentSpriteAtlas —
      // including on the no-surface path, so a transferred bitmap is never leaked.
      {
        const rt = activeRenderSurface();
        if (rt) {
          setAgentSpriteAtlas(rt, msg.atlas);
          // A2 (CPU target) seeds the sprite runs from the store on the next
          // present; A1 re-uploads its SoA because the widened upload predicate
          // (spriteRunsUploaded) only just became true.
          if (agentWebgpuRuntime && rt === agentWebgpuRuntime) agentGpuUploadPending = true;
          if (agentRenderActive) presentAgentsIfActive();
        } else {
          msg.atlas.bitmap?.close();
        }
      }
      break;
    }

    case 'refreshAgentDisplay': {
      // Tab-refocus / soft-recompile analogue of refreshDisplay — re-present the
      // agent frame so a stale/unpresented canvas repaints.
      {
        const rt = activeRenderSurface();
        if (agentRenderActive && rt && agentStore) {
          if (agentRenderView) applyAgentRenderView(rt, agentRenderView);
          uploadAgentViz(rt, agentViz3d, agentPlane3d);   // re-apply the scene geometry (wireframes + brush plane)
          presentAgentsIfActive();
        }
      }
      break;
    }

    case 'readbackWebGPU': {
      if (!webgpuRuntime?.stepReady) {
        self.postMessage({ type: 'webgpuReadback', ready: false, attrs: {}, reason: 'stepReady false' });
        break;
      }
      // Async ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â copies attrsRead from GPU into the existing readAttrs typed
      // arrays, then posts a snapshot back. Used by the parity-test harness.
      readbackAttrs(webgpuRuntime, readAttrs).then(() => {
        const snapshot: Record<string, { type: string; data: number[] }> = {};
        for (const a of cellAttrs) {
          const arr = readAttrs[a.id]!;
          // Cap to 100 entries in the message ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â full grids would blow up
          // postMessage; the harness samples or compares first-N.
          const cap = Math.min(arr.length, 100);
          const out: number[] = new Array(cap);
          for (let i = 0; i < cap; i++) out[i] = arr[i] ?? 0;
          snapshot[a.id] = { type: a.type, data: out };
        }
        self.postMessage({ type: 'webgpuReadback', ready: true, generation, attrs: snapshot });
      }).catch((e: unknown) => {
        const m = (e instanceof Error) ? e.message : String(e);
        self.postMessage({ type: 'webgpuReadback', ready: false, attrs: {}, reason: 'readback error: ' + m });
        self.postMessage({ type: 'error', message: '[webgpu] readback failed: ' + m });
      });
      break;
    }


    case 'updateModelAttrs': {
      for (const [key, val] of Object.entries(msg.attrs as Record<string, number>)) {
        cachedModelAttrs[key] = val;
        startModelAttrs[key] = val;
      }
      modelAttrsSeq = msg.seq ?? modelAttrsSeq;
      syncModelAttrsToMemory();
      // "Skip Isolated Empty Cells": model attrs are legitimate Output-Mapping
      // inputs — inactive cells' colours may need recomputing, so the next
      // colour pass must run FULL (matches full-loop behaviour, where the next
      // pass repaints every cell with the new value).
      sieColorDirtyAll = true;
      // Mirror the change into the GPU uniform buffer so the next step shader
      // sees the updated values (without this, WebGPU silently runs against
      // the stale modelAttrs frozen at init time).
      if (webgpuRuntime?.stepReady) {
        uploadModelAttrs(webgpuRuntime, cachedModelAttrs as Record<string, number>);
      }
      break;
    }

    case 'updateLookupTable': {
      // "Skip Isolated Empty Cells": lookup tables are Output-Mapping inputs too
      // — force the next colour pass full (see updateModelAttrs).
      sieColorDirtyAll = true;
      // Live-tune a single Lookup Table model attribute. The cached Float64Array
      // is a typed-array view over `wasmMemory` at the layout's reserved offset
      // (see initVariegation), so we must COPY into the existing view ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never
      // reassign the JS reference ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â or WASM would lose its source of truth (it
      // reads via baked offsets, not the JS ref).
      const normalized = normalizeLookupTablePayload(msg);
      const existing = cachedInteractionTables[msg.attrId];
      if (existing && existing.length === normalized.length) {
        existing.set(normalized);
      } else {
        // Fallback path: standalone array (no layout slot, e.g. lookupTable
        // attr added without recompile). JS reads still work; WASM has no
        // offset for it either, so this branch is harmless.
        cachedInteractionTables[msg.attrId] = normalized;
      }
      // WebGPU: upload the new values to varAux so the next step / output
      // mapping reads them. No-op when GPU isn't ready or table isn't in layout.
      const target = cachedInteractionTables[msg.attrId];
      if (target && webgpuRuntime?.stepReady) uploadInteractionTable(webgpuRuntime, msg.attrId, target);
      break;
    }

    case 'updateIndicators': {
      const old = { defs: indicatorsList, values: cachedIndicators.slice(), sums: linkedAccumulators, shown: linkedResults };
      indicatorsList = msg.indicators;
      initIndicators(msg.indicators);
      linkedResults = {};
      // Only an indicator that now counts something else starts again.
      const meaning = (def: IndicatorDef, all: IndicatorDef[]): string =>
        JSON.stringify([def, all.find(d => d.id === def.counts?.of)].map(d => d && { ...d, watched: 0, trackedValues: 0 }));
      msg.indicators.forEach((def, i) => {
        const k = old.defs.findIndex(d => d.id === def.id);
        if (k < 0 || meaning(old.defs[k]!, old.defs) !== meaning(def, msg.indicators)) { ruleSums.forget(def.id); return; }
        cachedIndicators[i] = old.values[k]!;
        if (old.sums[def.id] !== undefined) linkedAccumulators[def.id] = old.sums[def.id]!;
        if (old.shown[def.id] !== undefined) linkedResults[def.id] = old.shown[def.id]!;
      });
      syncIndicatorsCpuToGpu();
      // O5 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â refresh the GPU reduction plan whenever watched/linked status
      // changes. Cheap (no buffer reallocation when the plan is unchanged at
      // setupReductionPipelines's level ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â though the function does rebuild
      // on every call; acceptable since this fires only on user edit).
      if (webgpuRuntime?.stepReady) setupReductionPipelines(webgpuRuntime, defsToCountOnGpu());
      break;
    }


    case 'importImage': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      const icEntry = msg.mappingId
        ? inputColorFns.find(f => f.mappingId === msg.mappingId)
        : inputColorFns[0];
      const wasmIcKey = msg.mappingId ? sanitiseExportName(msg.mappingId) : '';
      const wasmIcFn = (useWasm && wasmIcKey && wasmInputColorFns[wasmIcKey]) || null;
      if (!wasmIcFn && !icEntry?.fn) break;
      const isSync = updateMode !== 'asynchronous';
      if (wasmIcFn && isSync && readAttrs !== attrsA) {
        for (const attr of cellAttrs) {
          (attrsA[attr.id] as Uint8Array).set(readAttrs[attr.id] as Uint8Array);
        }
        readAttrs = attrsA;
        writeAttrs = attrsB;
      }
      const pixels = msg.pixels as Uint8ClampedArray;
      // Apply the input-colour mapping to a single cell from pixel slot `pi`.
      //
      // CHANNEL PAYLOAD. A LEGACY mapping (no declared `parameters`) has exactly
      // three channels and takes the pixel's r/g/b — byte-for-byte today's
      // behaviour, and `msg.channels` is absent for it.
      //
      // A PARAMETERIZED mapping carries an explicit ASSIGNMENT, one entry per
      // resolved channel in ABI order: sample a pixel quantity (r/g/b/a/lum) or
      // use a constant. The main thread always sends one (the dialog's table, or
      // `defaultImageChannelSources` for the non-dialog paths), so there is no
      // second implicit rule down here.
      const chans = msg.channels;
      // Reused across cells: the payload is spread into the call immediately and
      // never retained, and this loop runs once per cell over the WHOLE grid.
      const chanScratch = chans ? new Array<number>(chans.length) : null;
      const applyImageCell = (idx: number, pi: number) => {
        const r = pixels[pi]!, g = pixels[pi + 1]!, b = pixels[pi + 2]!;
        const values = chans
          ? resolveImageChannelValues(chans, r, g, b, pixels[pi + 3]!, chanScratch!)
          : [r, g, b];
        if (wasmIcFn) {
          wasmIcFn(idx, ...values);
          if (isSync) for (const attr of cellAttrs) readAttrs[attr.id]![idx] = writeAttrs[attr.id]![idx]!;
        } else if (icEntry?.fn) {
          icEntry.fn(...values, ...buildCellArgs(idx));
          for (const attr of cellAttrs) readAttrs[attr.id]![idx] = writeAttrs[attr.id]![idx]!;
        }
      };
      const webgpuImport = useWebGPU && webgpuRuntime?.stepReady;
      const runApply = () => {
        const regionIdxs: number[] = [];
        if (msg.region) {
          // Paste-centered: write only the sub-region; cells outside are preserved.
          const { row, col, w: rw, h: rh } = msg.region;
          for (let rr = 0; rr < rh; rr++) {
            const gr = row + rr;
            if (gr < 0 || gr >= height) continue;
            for (let cc = 0; cc < rw; cc++) {
              const gc = col + cc;
              if (gc < 0 || gc >= width) continue;
              const gi = gr * width + gc;
              applyImageCell(gi, (rr * rw + cc) * 4);
              regionIdxs.push(gi);
            }
          }
        } else {
          for (let idx = 0; idx < total; idx++) applyImageCell(idx, idx * 4);
        }
        // Update display.
        if (webgpuImport && webgpuRuntime) {
          if (msg.region) {
            // Patch ONLY the pasted cells so the evolved (GPU-resident) cells outside
            // the region are preserved ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â a full uploadAttrs would clobber them with a
            // stale CPU mirror after a Play (mirrors the paint / writeRegion handlers).
            patchWebGPUCells(regionIdxs);
          } else {
            uploadAttrs(webgpuRuntime, readAttrs);
            gpuOwnsAttrs = false;
          }
          syncIndicatorsCpuToGpu();   // the brush may have written one
          uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
          refreshColorsAfterInputWebGPU();
          finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
            .catch(e => self.postMessage({ type: 'error', message: '[webgpu] importImage colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
          return;
        }
        refreshColorsAfterInputJS();
        sendColors();
      };
      // Paste-centered under WebGPU after a Play: the CPU mirror is stale
      // (gpuOwnsAttrs), so a ColourÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢Attribute mapping that READS an existing cell
      // attribute would sample stale state. Read the GPU attrs back to CPU first
      // (mirrors the paint / paintManual handlers), then apply. The full-grid
      // import overwrites every cell so it never needs this.
      if (msg.region && webgpuImport && webgpuRuntime && gpuOwnsAttrs && icEntry?.fn) {
        readbackAttrs(webgpuRuntime, readAttrs).then(() => { gpuOwnsAttrs = false; runApply(); })
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] importImage readback failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
      } else {
        runApply();
      }
      break;
    }

    case 'importGridValues': {
      // CSV import (grid flavour): a row-major block of PER-CELL values into one
      // cell attribute. Mirrors the paintManual write discipline (sync keeps BOTH
      // buffers consistent so a step / InputColor between mutations reads the new
      // value through w_<id>) + the importImage display tail.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      const dst = readAttrs[msg.attrId];
      if (!dst) break;
      const isSync = updateMode !== 'asynchronous';
      const lyr = Math.max(0, Math.min(depth - 1, Math.round(msg.layer ?? 0)));
      const bw = msg.width | 0, bh = msg.height | 0;
      const vals = msg.values;
      const applyValues = () => {
        const wbuf = isSync ? writeAttrs[msg.attrId] : null;
        for (let r = 0; r < bh; r++) {
          if (r >= height) break;
          for (let c = 0; c < bw; c++) {
            if (c >= width) break;
            const v = vals[r * bw + c]!;
            const idx = cellIndexOf(lyr, r, c);
            dst[idx] = v;
            if (wbuf) wbuf[idx] = v;
          }
        }
        const webgpuGrid = useWebGPU && webgpuRuntime?.stepReady;
        if (webgpuGrid && webgpuRuntime) {
          // The CPU mirror is authoritative for every attribute at this point
          // (a stale one was read back below), so a full upload is safe and
          // simpler than a per-cell patch over a whole block.
          uploadAttrs(webgpuRuntime, readAttrs);
          gpuOwnsAttrs = false;
          uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
          refreshColorsAfterInputWebGPU();
          finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
            .catch(e => self.postMessage({ type: 'error', message: '[webgpu] importGridValues colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
          return;
        }
        refreshColorsAfterInputJS();
        sendColors();
      };
      // After a Play under WebGPU the live state lives on the GPU and the CPU
      // mirror is stale — a partial write + uploadAttrs would push that stale
      // mirror (of the OTHER attributes, and of the cells this block does not
      // cover) back onto the GPU. Pull it down once first.
      if (useWebGPU && webgpuRuntime?.stepReady && gpuOwnsAttrs) {
        const rt = webgpuRuntime;
        readbackAttrs(rt, readAttrs).then(() => { gpuOwnsAttrs = false; applyValues(); })
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] importGridValues readback failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      applyValues();
      break;
    }

    case 'colorPass': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      // Agent Output Mappings: switch the active AGENT viewer too (independent of
      // the cell viewer). sendColors() below recolours agents from it.
      { const aav = (msg as { activeAgentViewer?: string }).activeAgentViewer; if (aav !== undefined) agentColorViewer = aav; }
      // A1.5 — point the GPU OM colour pass at the new viewer so the next resident
      // batch (or a mutation present) recolours from it. The immediate paused
      // present goes through the CPU s.colors path (runAgentColorPass in sendColors).
      if (agentWebgpuRuntime) agentWebgpuRuntime.activeOmMappingId = agentColorViewer;
      const webgpuCp = useWebGPU && webgpuRuntime?.stepReady;
      if (webgpuCp && webgpuRuntime) {
        uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
        // For no-OM viewers (e.g. MNCA's "Case Colored") refreshColorsAfterInputWebGPU
        // falls back to a step shader dispatch so SetColorViewer-in-step writes land
        // in the colors buffer before the present pass blits ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â otherwise the canvas
        // freezes on the previous viewer's pixels.
        refreshColorsAfterInputWebGPU();
        finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      // JS fallback: pull GPU ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ CPU first if a stale runtime is hanging around
      // with gpuOwnsAttrs=true (e.g. WebGPU init succeeded, ran steps, then a
      // recompile error left useWebGPU=true but stepReady=false).
      void (async () => {
        try { await ensureCpuAttrsFresh(); } catch (e) {
          self.postMessage({ type: 'error', message: '[webgpu] colorPass readback failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          return;
        }
        // Mirrors the WebGPU branch: prefer the OM pipeline; fall back to one
        // step for SetColorViewer-in-step viewers; fall back to default colors
        // when no compiled step is available at all.
        refreshColorsAfterInputJS();
        sendColors();
      })();
      break;
    }

    // --- Bond-Graph Agents ---
    case 'seedAgents': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const dr = cbNum(centerBasedConfig, 'defaultRadius');
        const ids = seedAgents(agentStore, msg.agents.map(a => ({ x: a.x, y: a.y, z: a.z, radius: a.radius, lineage: a.lineage })), dr);
        if (ids.length < msg.agents.length) {
          self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached (maxAgents=${agentStore.maxAgents}). ${msg.agents.length - ids.length} agent(s) not created.` });
        }
        // PR3 seed config: write the per-attribute initial values onto each new
        // agent (read + write buffers ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â single-buffer, so they alias, but mirror
        // the paintAgents shape for clarity / future double-buffering).
        if (msg.sets && msg.sets.length > 0) {
          applyAgentSets(agentStore, ids, msg.sets);
        }
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'createAgent': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const id = allocAgentSlot(agentStore);
        if (id < 0) {
          self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached (maxAgents=${agentStore.maxAgents}).` });
        } else {
          initAgentSlot(agentStore, id, msg.x, msg.y, msg.z ?? 0, msg.radius ?? cbNum(centerBasedConfig, 'defaultRadius'), id);
          runAgentColorPass();
        }
      }
      sendColors();
      break;
    }
    case 'killAgents': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        for (const id of msg.ids) if (id >= 0 && id < agentStore.highWater) freeAgentSlot(agentStore, id);
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'paintAgents': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const s = agentStore, W = s.worldWidth, H = s.worldHeight, D = s.worldDepth, torus = !!msg.torus;
        const g = msg.geom;
        if (msg.sets && msg.sets.length > 0) applyAgentSets(s, msg.ids, msg.sets);
        for (const id of msg.ids) {
          if (id < 0 || id >= s.highWater || !s.alive[id]) continue;
          if (g) {
            if (g.radius !== undefined) { s.radius[id] = g.radius; s.targetRadius[id] = g.radius; }
            if (g.vx !== undefined) s.vx[id] = g.vx;
            if (g.vy !== undefined) s.vy[id] = g.vy;
            if (g.vz !== undefined && D > 1) s.vz[id] = g.vz;
            if (g.x !== undefined) { let x = g.x; x = torus ? ((x % W) + W) % W : Math.max(0, Math.min(W, x)); s.x[id] = x; s.xNext[id] = x; }
            if (g.y !== undefined) { let y = g.y; y = torus ? ((y % H) + H) % H : Math.max(0, Math.min(H, y)); s.y[id] = y; s.yNext[id] = y; }
            if (g.z !== undefined && D > 1) { let z = g.z; z = torus ? ((z % D) + D) % D : Math.max(0, Math.min(D, z)); s.z[id] = z; s.zNext[id] = z; }
          }
        }
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'paintAgentsColor': {
      // The agent twin of the cell `paint` handler: run the selected Agent Input
      // Mapping graph on each painted agent with the brush colour on r/g/b, then
      // recolour + ship. The graph writes through `w_<attr>` (which ALIASES
      // attrRead for the `input` ABI kind), so the write lands on the LIVE buffer
      // and survives the next step's `primeAgentAttrWrite` under sync agent mode.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        runAgentInputMapping(msg.mappingId, msg.ids, msg.values);
        syncIndicatorsCpuToGpu();   // the brush may have written one
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'spawnAgentsBrush': {
      // The SPAWNER twin of `paintAgentsColor`: no agent list — the graph gets
      // the brush's world position + radius once per application and creates the
      // agents itself, through the same grow-only closures the Agent Init Event
      // uses. Same tail (recolour + ship) as every other agent mutation.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        runAgentSpawnerBrush(msg.mappingId, msg.points, msg.radius, msg.values);
        syncIndicatorsCpuToGpu();   // the brush may have written one
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'clearAgents': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) clearAgents(agentStore);
      sendColors();
      break;
    }
    case 'readAgents': {
      // Agent clipboard COPY: one batched read of the requested agents' spec.
      // Attribute values are the RAW SoA numbers (paste feeds them back through
      // applyAgentSets unchanged). Dead/out-of-range ids are skipped.
      const out: Array<{ x: number; y: number; z?: number; radius: number; vx: number; vy: number; vz?: number; attrs: Record<string, number> }> = [];
      if (agentStore) {
        const s = agentStore, is3d = s.worldDepth > 1;
        for (const id of msg.ids) {
          if (id < 0 || id >= s.highWater || !s.alive[id]) continue;
          const attrs: Record<string, number> = {};
          for (const spec of s.attrSpecs) { const a = s.attrRead[spec.id]; if (a) attrs[spec.id] = a[id]!; }
          out.push({
            x: s.x[id]!, y: s.y[id]!, z: is3d ? s.z[id]! : undefined,
            radius: s.radius[id]!, vx: s.vx[id]!, vy: s.vy[id]!, vz: is3d ? s.vz[id]! : undefined,
            attrs,
          });
        }
      }
      self.postMessage({ type: 'agentsRead', agents: out });
      break;
    }
    case 'pasteAgents': {
      // Agent clipboard PASTE: per-agent specs (position/radius/velocity/attrs).
      // Composes the engine primitives (allocAgentSlot/initAgentSlot/
      // applyAgentSets) — the compiled-fn ABI / SoA layout is untouched.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const s = agentStore, W = s.worldWidth, H = s.worldHeight, D = s.worldDepth, torus = !!msg.torus;
        const dr = cbNum(centerBasedConfig, 'defaultRadius');
        let dropped = 0;
        for (const a of msg.agents) {
          const id = allocAgentSlot(s);
          if (id < 0) { dropped++; continue; }
          const x = torus ? ((a.x % W) + W) % W : Math.max(0, Math.min(W, a.x));
          const y = torus ? ((a.y % H) + H) % H : Math.max(0, Math.min(H, a.y));
          let z = a.z ?? 0;
          if (D > 1) z = torus ? ((z % D) + D) % D : Math.max(0, Math.min(D, z));
          initAgentSlot(s, id, x, y, z, a.radius ?? dr, id);
          if (a.vx !== undefined) s.vx[id] = a.vx;
          if (a.vy !== undefined) s.vy[id] = a.vy;
          if (a.vz !== undefined && D > 1) s.vz[id] = a.vz;
          if (a.sets && a.sets.length > 0) applyAgentSets(s, [id], a.sets);
        }
        if (dropped > 0) {
          self.postMessage({ type: 'agentOverflow', message: `Agent capacity reached (maxAgents=${s.maxAgents}). ${dropped} agent(s) not pasted.` });
        }
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case '__setAgentWasmBacked': {
      // AW-MEM (PR6a) DEV proof: toggle the WebAssembly.Memory backing and
      // re-init agents (re-runs init/seed ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ fresh deterministic state). The
      // caller then steps + getStates to compare bit-for-bit against the
      // plain-array backing. No-op in production (never sent).
      agentWasmBackedDev = !!msg.wasmBacked;
      if (agentsEnabled) { initAgents(); instantiateAgentWasmIfNeeded(); buildAgentWebGPUIfNeeded(); runAgentInit(); runAgentColorPass(); }
      sendColors();
      break;
    }
    case 'formBond': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore && msg.a >= 0 && msg.b >= 0 && msg.a < agentStore.highWater && msg.b < agentStore.highWater) {
        const L = agentStore.radius[msg.a]! + agentStore.radius[msg.b]!;
        formBond(agentStore, msg.a, msg.b, L, cbNum(centerBasedConfig, 'bondStiffness'));
      }
      sendColors();
      break;
    }
    case 'breakBond': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) breakBond(agentStore, msg.a, msg.b);
      sendColors();
      break;
    }
    case 'getBondState': {
      // On-demand single-BOND inspector read (the edge sibling of
      // getAgentState). A broken/compacted/never-existing bond replies
      // `live: false` so the popover can say "no longer exists" rather than
      // showing a stale row.
      const { a, b } = msg;
      const slot = agentStore ? bondSlotIndex(agentStore, a, b) : -1;
      if (!agentStore || slot < 0) {
        self.postMessage({ type: 'bondState', a, b, live: false });
        break;
      }
      const s = agentStore;
      const attrs: Record<string, number> = {};
      for (const spec of s.bondAttrSpecs) attrs[spec.id] = (s.bondAttrs[spec.id]! as Uint8Array)[slot]!;
      // Current length, folded to the torus-SHORTEST separation exactly like the
      // force pass and the bond RENDER — otherwise a seam-crossing bond reports
      // ~a world width instead of its real (short) length.
      const W = s.worldWidth, H = s.worldHeight, D = s.worldDepth, is3d = D > 1;
      const torus = boundaryTreatment === 'torus';
      let dx = s.x[b]! - s.x[a]!, dy = s.y[b]! - s.y[a]!;
      let dz = is3d ? s.z[b]! - s.z[a]! : 0;
      if (torus) {
        if (dx > W / 2) dx -= W; else if (dx < -W / 2) dx += W;
        if (dy > H / 2) dy -= H; else if (dy < -H / 2) dy += H;
        if (is3d) { if (dz > D / 2) dz -= D; else if (dz < -D / 2) dz += D; }
      }
      self.postMessage({
        type: 'bondState', a, b, live: true,
        restLength: s.bondRestLength[slot]!,
        stiffness: s.bondStiffness[slot]!,
        typeLabel: s.bondTypeLabel[slot]!,
        length: Math.sqrt(dx * dx + dy * dy + dz * dz),
        attrs,
      });
      break;
    }
    case 'setBondState': {
      // Bond inspector EDIT. `setBondFields` writes BOTH slots (invariant I2)
      // and rejects the whole patch when the bond does not exist.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const attrs: Record<string, number> | undefined = msg.attrs && msg.attrs.length > 0
          ? Object.fromEntries(msg.attrs.map(e => [e.attrId, e.value]))
          : undefined;
        setBondFields(agentStore, msg.a, msg.b, {
          restLength: msg.restLength, stiffness: msg.stiffness, attrs,
        });
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'getAgentState': {
      // On-demand single-agent inspector read. NOT a fattened render snapshot ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // one tiny round-trip per inspect click (per Ãƒâ€šÃ‚Â§3 gotcha #7). A non-live id
      // replies with `live: false`.
      const id = msg.id;
      if (!agentStore || id < 0 || id >= agentStore.highWater || !agentStore.alive[id]) {
        self.postMessage({ type: 'agentState', id, live: false });
        break;
      }
      const s = agentStore;
      const attrs: Record<string, number> = {};
      for (const spec of s.attrSpecs) { const a = s.attrRead[spec.id]; if (a) attrs[spec.id] = a[id]!; }
      // Live bond partner ids (epoch-checked, same discipline as hasBond/render).
      const base = id * s.maxBonds, nb = s.bondCount[id]!;
      const bonds: number[] = [];
      // P2 — one entry per live bond, carrying its USER BOND ATTRIBUTE values, so
      // the inspector can show per-EDGE state. Parallel to `bonds` (same order);
      // omitted when the model declares none.
      const bondAttrValues: Array<Record<string, number>> = [];
      for (let k = 0; k < nb; k++) {
        const p = s.bondPartner[base + k]!;
        if (p >= 0 && s.alive[p] && s.epoch[p] === s.bondPartnerEpoch[base + k]) {
          bonds.push(p);
          if (s.bondAttrSpecs.length > 0) {
            const row: Record<string, number> = {};
            for (const spec of s.bondAttrSpecs) row[spec.id] = (s.bondAttrs[spec.id]! as Uint8Array)[base + k]!;
            bondAttrValues.push(row);
          }
        }
      }
      self.postMessage({
        type: 'agentState', id, live: true,
        x: s.x[id]!, y: s.y[id]!, z: s.worldDepth > 1 ? s.z[id]! : undefined,
        vx: s.vx[id]!, vy: s.vy[id]!, vz: s.worldDepth > 1 ? s.vz[id]! : undefined,
        radius: s.radius[id]!, lineage: s.lineage[id]!,
        // C9 / STEP 4: a gated-OFF field is a zero-length array, so its read is
        // `undefined` — report the typed default rather than showing `undefined`
        // in the inspector (THE SAFETY CATCH on the engine side).
        age: s.age[id] ?? 0, bondDegree: s.bondCount[id]!, density: s.density[id] ?? 0,
        attrs, bonds,
        ...(bondAttrValues.length > 0 ? { bondAttrs: bondAttrValues } : {}),
      });
      break;
    }
    case 'moveAgents': {
      // Move brush: write x/y AND xNext/yNext so the next integration doesn't
      // snap the agent back. Wrap/clamp to the world per the model boundary.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore) {
        const s = agentStore, W = s.worldWidth, H = s.worldHeight, D = s.worldDepth;
        const is3d = D > 1;
        for (const m of msg.moves) {
          const id = m.id;
          if (id < 0 || id >= s.highWater || !s.alive[id]) continue;
          let x = m.x, y = m.y;
          if (msg.torus) { x = ((x % W) + W) % W; y = ((y % H) + H) % H; }
          else { x = Math.max(0, Math.min(W, x)); y = Math.max(0, Math.min(H, y)); }
          s.x[id] = x; s.y[id] = y; s.xNext[id] = x; s.yNext[id] = y;
          // 3D move brush carries a z; wrap/clamp it on the depth axis (2D omits z
          // ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ the always-0 z arm stays untouched, byte-identical to before).
          if (is3d && m.z !== undefined) {
            let z = m.z;
            if (msg.torus) z = ((z % D) + D) % D; else z = Math.max(0, Math.min(D, z));
            s.z[id] = z; s.zNext[id] = z;
          }
        }
        runAgentColorPass();
      }
      sendColors();
      break;
    }
    case 'nudgeAgents': {
      // Push / Pull brush: radial displacement with a linear falloff to zero at
      // the rim. `strength` is signed and already dt-scaled (see NudgeAgentsMsg):
      //   falloff = 1 - d/radius        step = |strength| * falloff
      //   push:  x += step * outward
      //   pull:  x -= min(step, max(0, d - deadR)) * outward
      // Pull stops at a small DEAD-ZONE ring (deadR = 1% of the brush radius)
      // rather than the exact centre: converging every agent onto ONE absolute
      // position LOCKS them there — zero-distance pairs have no separation
      // direction, and identical positions feel identical forces forever.
      // Stopping at deadR leaves each agent on its OWN angle of the ring, so
      // positions stay distinct by construction.
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      if (agentStore && msg.radius > 0 && msg.strength !== 0 && Number.isFinite(msg.strength)) {
        const s = agentStore, W = s.worldWidth, H = s.worldHeight, D = s.worldDepth;
        const is3d = D > 1;
        const R = msg.radius, R2 = R * R;
        const deadR = R * 0.01;               // the pull dead-zone (see above)
        const cx = msg.x, cy = msg.y, cz = msg.z ?? 0;
        const outward = msg.strength > 0;      // + = push, - = pull
        const mag = Math.abs(msg.strength);
        const hw = W / 2, hh = H / 2, hd = D / 2;
        for (let id = 0; id < s.highWater; id++) {
          if (!s.alive[id]) continue;
          // Offset FROM the centre TO the agent, folded torus-shortest so a brush
          // straddling the seam acts on the near copy (the agentDelta discipline).
          let dx = s.x[id]! - cx, dy = s.y[id]! - cy, dz = is3d ? s.z[id]! - cz : 0;
          if (msg.torus) {
            if (dx > hw) dx -= W; else if (dx < -hw) dx += W;
            if (dy > hh) dy -= H; else if (dy < -hh) dy += H;
            if (is3d) { if (dz > hd) dz -= D; else if (dz < -hd) dz += D; }
          }
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > R2) continue;
          const d = Math.sqrt(d2);
          const step = mag * (1 - d / R);
          if (step <= 0) continue;
          let ux: number, uy: number, uz: number, move: number;
          if (d > 1e-9) {
            ux = dx / d; uy = dy / d; uz = dz / d;
            // Pull clamps to the remaining distance ABOVE the dead-zone ring, so
            // an agent lands ON that ring at worst instead of shooting through
            // the centre and oscillating — and never onto the exact centre point.
            if (outward) {
              move = step;
            } else {
              move = -Math.min(step, Math.max(0, d - deadR));
              if (move === 0) continue;       // already inside the dead-zone
            }
          } else {
            // Exactly at the centre there is no outward direction. Push gives it a
            // DETERMINISTIC golden-angle direction derived from the id, so a pile
            // sitting on the cursor still explodes outward (and reproducibly);
            // pull leaves it alone (it is already at the target).
            if (!outward) continue;
            const a = id * 2.39996322972865332;      // golden angle, radians
            if (is3d) {
              // Fibonacci sphere: a deterministic, well-spread unit direction.
              const t = ((id % 1024) + 0.5) / 1024, zc = 1 - 2 * t, rr = Math.sqrt(Math.max(0, 1 - zc * zc));
              ux = Math.cos(a) * rr; uy = Math.sin(a) * rr; uz = zc;
            } else { ux = Math.cos(a); uy = Math.sin(a); uz = 0; }
            move = step;
          }
          let nx = s.x[id]! + ux * move, ny = s.y[id]! + uy * move;
          if (msg.torus) { nx = ((nx % W) + W) % W; ny = ((ny % H) + H) % H; }
          else { nx = Math.max(0, Math.min(W, nx)); ny = Math.max(0, Math.min(H, ny)); }
          s.x[id] = nx; s.y[id] = ny; s.xNext[id] = nx; s.yNext[id] = ny;
          if (is3d) {
            let nz = s.z[id]! + uz * move;
            if (msg.torus) nz = ((nz % D) + D) % D; else nz = Math.max(0, Math.min(D, nz));
            s.z[id] = nz; s.zNext[id] = nz;
          }
        }
        runAgentColorPass();
      }
      sendColors();
      break;
    }

    case 'setRngSeed': {
      // Supported message (the Overseer's "Set Random Seed" / seed policy +
      // the PR6b-2 bit-parity test): force the shared xorshift32 seed so a
      // run is reproducible.
      rngState[0] = ((msg as { seed?: number }).seed ?? 0x12345678) >>> 0 || 0x12345678;
      // WebGPU: re-derive the per-cell PCG streams from the new global seed
      // (statistical reproducibility — the documented per-target RNG stance).
      if (useWebGPU && webgpuRuntime?.stepReady) {
        seedRngState(webgpuRuntime, rngState[0]!);
      }
      break;
    }

    case '__graphIndicatorStats': {
      // GRA P6 DEV probe (verification only) — the "zero cost when unused" and
      // "componentCount is opt-in" evidence. `calls` counts sendColors passes
      // that reached the compute (0 when no graph indicator is declared);
      // `degreePasses` / `componentPasses` count the O(N) and O(E·α) scans.
      self.postMessage({
        type: '__graphIndicatorStats',
        defs: graphDefs.map(d => ({ id: d.id, metric: d.metric })),
        calls: graphComputeCalls,
        degreePasses: graphPasses.degree,
        componentPasses: graphPasses.components,
        results: graphResults,
        hasAgentStore: !!agentStore,
        agentStoreStale,
      });
      break;
    }

    case 'getDiagnostics': {
      // C3 (P4) — the SUPPORTED fast-path diagnostics reply. Every field is read
      // from state the worker ALREADY maintains; nothing here computes anything
      // the engine does not compute anyway, and nothing here runs per step.
      //
      // Class F is "eligibility, not correctness": an ineligible model computes
      // exactly the same thing, only slower. So a fast path that is off is never
      // an error — it is a fact with a reason, and the reason comes from the SAME
      // predicate the engine decided with (residencyModelBlockers), not from a
      // second description that could drift.
      const cfg = centerBasedConfig;
      const s = agentStore, rt = agentWebgpuRuntime;
      // The MODEL half of residency, asked with the WORKER's facts — the compiler
      // flags it was handed and the bond capacity it actually ALLOCATED. This is
      // strictly better-informed than the main thread's node-type approximation
      // (C1's own report flags replacing that as this phase's job), so where the
      // two differ the popover shows this answer.
      const resBlockers = (s && cfg) ? residencyModelBlockers(cfg, {
        residencyClean: agentGraphResidencyClean,
        usesField: agentUsesField,
        hasAgentAccessibleField: fieldSpecs.length > 0,
        usesSpawn: !!rt?.usesSpawn,
        usesStop: !!rt?.usesStop,
        usesIndicators: !!rt?.indicatorsBuf,
        cellsReadGraph: cellRulesMayReadGraph(),
        agentsCounted: agentsCountedEachGeneration(),
        usesSpriteWrite: !!rt?.usesSpriteWrite,
        hasStopMessages: stopMessages.length > 0,
        bondSlots: s.maxBonds,
      }) : [];
      // Residency is a WebGPU-agent path; on any other target the honest answer is
      // "not applicable", not "blocked by your model".
      const residencyApplicable = agentsEnabled && agentTarget === 'webgpu' && !agentListFull;
      const sie = sieActiveCount();
      // Which display path is presenting. `agentCompositeActive` (grid+agents on
      // ONE worker-rendered canvas) is checked first because it implies the agent
      // render is active too.
      const directRenderMode =
        agentCompositeActive ? 'composite'
        : agentRenderActive ? 'agents'
        : voxelRenderOn() ? 'voxels'
        : webgpuRuntime?.directRender ? 'grid'
        : 'off';
      self.postMessage({
        type: 'diagnostics',
        residency: {
          applicable: residencyApplicable,
          eligible: agentResidentEligible(),
          engaged: residentBatchCount > 0 && !agentListFull,
          batches: residentBatchCount,
          firstBlocker: residencyApplicable
            ? (resBlockers[0]?.text ?? (simulateAgents ? undefined : 'the Agents layer is paused (Layers → Simulate)'))
            : undefined,
        },
        sparse: {
          configured: sieParamsPresent,
          // -1 = configured but not engaged (see sieActiveCount).
          active: sie !== undefined && sie >= 0,
          count: sie !== undefined && sie >= 0 ? sie : null,
          total,
        },
        fieldBridge: {
          applicable: (rt?.layout.fieldReadLen ?? 0) > 0 || (rt?.layout.fieldWriteLen ?? 0) > 0,
          eligible: agentFieldBridgeGpuEligible(),
          gpuGens: e1bGpuBridgeGenCount,
          cpuGens: e1bCpuBridgeFallbackCount,
        },
        // C11 — the agent spatial index. Recorded at the build site (never
        // re-derived), so "hash" vs "all-pairs" is the decision the engine took.
        spatialIndex: agentHashStatus
          ? { applicable: true, built: agentHashStatus.built, binEdge: agentHashStatus.binEdge, bins: agentHashStatus.bins, reserve: agentHashReserve, reason: agentHashStatus.reason }
          : { applicable: false, built: false, binEdge: 0, bins: 0, reserve: agentHashReserve },
        directRender: { mode: directRenderMode },
        engine: {
          // The worker's RESOLVED view, including its own safety-net demotions —
          // deliberately not the model's request.
          grid: gridCellsEnabled ? (useWebGPU ? (webgpuRuntime?.stepReady ? 'webgpu' : nbrTableDropped || attrWriteAliased ? 'webgpu-failed' : 'js') : useWasm ? 'wasm' : 'js') : null,
          agents: agentsEnabled ? agentTarget : null,
          agentEngineActive: agentsEnabled
            ? (agentTarget === 'webgpu' ? (rt?.ready && !agentListFull ? 'webgpu' : 'js') : agentTarget === 'wasm' ? (agentBehaviourWasmFn ? 'wasm' : 'js') : 'js')
            : null,
          fallbackEvents: runtimeEvents.map(e => ({ gen: e.gen, text: e.text })),
        },
      });
      break;
    }

    case '__agentPixels': {
      // DEV probe — see debugReadAgentPixels.
      void (async () => {
        const rt = activeRenderSurface();
        const s2 = agentStore;
        if (!rt || !s2) { self.postMessage({ type: '__agentPixelsResult', ok: false }); return; }
        try {
          if (agentWebgpuRuntime && rt === agentWebgpuRuntime) uploadAgentSoA(rt as never, s2);
          else uploadAgentRenderFields(rt, s2);
          uploadAgentColors(rt, s2);
          const r = await debugReadAgentPixels(rt, s2.highWater, msg.box);
          // Sprite STORE stats alongside the pixels: how many agents actually carry
          // a slot, and the frame/rotation spread (an animation that is advancing
          // and a facing that is not all-zero are separate claims from "pixels
          // appeared").
          let withSlot = 0, fMin = Infinity, fMax = -Infinity, rotMin = Infinity, rotMax = -Infinity;
          for (let i = 0; i < s2.highWater; i++) {
            if (!s2.alive[i]) continue;
            if ((s2.spriteIds[i] ?? 0) > 0) {
              withSlot++;
              const f = s2.spriteFrames[i] ?? 0, ro = s2.spriteRotations[i] ?? 0;
              if (f < fMin) fMin = f; if (f > fMax) fMax = f;
              if (ro < rotMin) rotMin = ro; if (ro > rotMax) rotMax = ro;
            }
          }
          self.postMessage({
            type: '__agentPixelsResult', ok: !!r, ...(r ?? {}),
            highWater: s2.highWater, liveCount: s2.liveCount, generation,
            withSlot, frameMin: Number.isFinite(fMin) ? fMin : null, frameMax: Number.isFinite(fMax) ? fMax : null,
            rotMin: Number.isFinite(rotMin) ? rotMin : null, rotMax: Number.isFinite(rotMax) ? rotMax : null,
          });
        } catch (e) {
          self.postMessage({ type: '__agentPixelsResult', ok: false, message: (e as Error)?.message || String(e) });
        }
      })();
      break;
    }

    case '__e1bCounters': {
      // E1b DEV probe (verification only) — report GPU-vs-CPU field-bridge gen
      // counts + whether the model is currently GPU-field-bridge eligible.
      self.postMessage({
        type: '__e1bCounters',
        gpuBridge: e1bGpuBridgeGenCount,
        cpuFallback: e1bCpuBridgeFallbackCount,
        eligible: agentFieldBridgeGpuEligible(),
        useWebGPU, agentTarget,
        sharedDevice: !!(agentWebgpuRuntime && webgpuRuntime && agentWebgpuRuntime.device === webgpuRuntime.device),
        fieldSpecTypes: fieldSpecs.map(s => s.type),
        // E1 leak metric (audit L4) + the H3 re-attach evidence: adapterRequests
        // stays 1 for the worker's lifetime and refCount stays balanced (it must
        // NOT grow with re-attaches now that a matching render-only surface is
        // reused instead of rebuilt).
        gpuRefCount: sharedGpuRefCount(),
        gpuAdapterRequests: sharedGpuAdapterRequestCount(),
        hasRenderOnlySurface: !!agentRenderRuntime,
        // M4 routing probe: on a WebGPU GRID, did a field-DECOUPLED model's agents
        // dispatch on the GPU (m4Gpu) or fall back to the CPU step (m4Cpu)?
        m4Gpu: m4DecoupledGpuGenCount,
        m4Cpu: m4DecoupledCpuFallbackCount,
        m4Eligible: agentDecoupledGpuAgents(),
        agentRuntimeReady: !!agentWebgpuRuntime?.ready,
        residentEligible: agentResidentEligible(),
        agentGpuUploadPending,
      });
      break;
    }

    case '__compositeReadback': {
      // E2 DEV probe (verification only): present the composite + read pixels back
      // at the given DISPLAY-pixel points → proves grid + agents land on ONE texture.
      void (async () => {
        try {
          const rt = activeRenderSurface();
          if (!agentCompositeActive || !rt || !agentStore || !webgpuRuntime?.colorsBuf) {
            self.postMessage({ type: '__compositeReadback', pixels: null, composite: agentCompositeActive });
            return;
          }
          const v = agentRenderView as { showGrid?: boolean; showAgents?: boolean; scalePx?: number; oxPx?: number; oyPx?: number; torus?: boolean } | null;
          const px = await debugReadCompositePixels(rt, webgpuRuntime.colorsBuf, webgpuRuntime.layout.gridWidth, webgpuRuntime.layout.gridHeight, agentStore, v?.showGrid !== false, v?.showAgents !== false, v?.scalePx ?? 1, v?.oxPx ?? 0, v?.oyPx ?? 0, !!v?.torus, msg.points);
          self.postMessage({ type: '__compositeReadback', pixels: px, composite: true });
        } catch (e) {
          self.postMessage({ type: '__compositeReadback', pixels: null, error: (e as Error)?.message || String(e) });
        }
      })();
      break;
    }

    case 'getState': {
      const sendNow = () => {
        const attrBuffers: Record<string, { type: string; buffer: ArrayBuffer }> = {};
        const transfers: ArrayBuffer[] = [];
        for (const attr of cellAttrs) {
          const arr = readAttrs[attr.id]!;
          const copy = (arr as Uint8Array).slice();
          attrBuffers[attr.id] = { type: attr.type, buffer: copy.buffer };
          transfers.push(copy.buffer);
        }
        const colorsCopy = colors.slice();
        transfers.push(colorsCopy.buffer);
        const indicatorsSnapshot: Record<string, number> = {};
        for (const { idx, id } of standaloneIds) indicatorsSnapshot[id] = cachedIndicators[idx]!;
        const response: Record<string, unknown> = {
          type: 'state',
          generation, width, height, depth,   // 3D Grid CA: echo depth so save doesn't truncate
          attributes: attrBuffers,
          modelAttrs: { ...cachedModelAttrs },
          ...(Object.keys(startModelAttrs).some(k => startModelAttrs[k] !== cachedModelAttrs[k]) ? { startModelAttrs: { ...startModelAttrs } } : {}),
          indicators: indicatorsSnapshot,
          linkedAccumulators: JSON.parse(JSON.stringify(linkedAccumulators)),
          colors: colorsCopy.buffer,
        };
        if (orderArray) {
          const orderCopy = orderArray.slice();
          response.orderArray = orderCopy.buffer;
          transfers.push(orderCopy.buffer);
        }
        // Bond-Graph Agents: serialize the holey agent table + ragged bond
        // store + free-list (transferred). PR-B1 hardens the dangling-bond ABI.
        if (agentStore) {
          response.agents = serializeAgentStore(agentStore, transfers);
        }
        self.postMessage(response, { transfer: transfers });
      };
      if (useWebGPU && webgpuRuntime?.stepReady && (gpuOwnsAttrs || webgpuRuntime.directRender)) {
        // Pull live GPU state down before serialising. With direct render the
        // CPU `colors` mirror is stale (no per-step readback) ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â pull it too
        // so the saved state contains the actual displayed colors.
        const rt = webgpuRuntime;
        const tasks: Array<Promise<void>> = [];
        if (gpuOwnsAttrs) tasks.push(readbackAttrs(rt, readAttrs));
        if (rt.directRender) tasks.push(readbackColors(rt, colors));
        Promise.all(tasks).then(() => {
          gpuOwnsAttrs = false;
          sendNow();
        }).catch(e => {
          self.postMessage({ type: 'error', message: '[webgpu] getState readback failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          sendNow();
        });
      } else {
        sendNow();
      }
      break;
    }

    case 'loadState': {
      // State files restore the grid configuration, NOT the run history ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
      // generation counter and indicator values reset to their init defaults
      // so the user can start fresh from a saved starting position.
      setGeneration(0);
      resetIndicators();
      linkedAccumulators = {};
      linkedResults = {};
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      // The restore's OWN completion signal (see LoadStateMsg.reqId). Posted
      // from every exit of this handler — including the WebGPU tail's failure
      // branch — so a bar raised for this load can never be stranded.
      const loadReqId = msg.reqId;
      const ackStateLoaded = () => {
        if (loadReqId !== undefined) self.postMessage({ type: 'stateLoaded', reqId: loadReqId });
      };

      // Restore cell attribute arrays ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â COPY INTO the existing views over WASM
      // memory rather than replacing them (replacement would orphan them from
      // the WASM module that addresses memory by offset).
      const isAsyncLoad = updateMode === 'asynchronous';
      for (const attr of cellAttrs) {
        const entry = msg.attributes[attr.id];
        if (!entry) continue;
        const Ctor = createTypedArray(attr.type, 0).constructor as { new (b: ArrayBuffer): Float64Array | Int32Array | Uint8Array };
        const srcView = new Ctor(entry.buffer);
        const dstA = attrsA[attr.id]!;
        const copyLen = Math.min(dstA.length, srcView.length);
        for (let i = 0; i < copyLen; i++) (dstA as Uint8Array)[i] = srcView[i]!;
        if (!isAsyncLoad) {
          const dstB = attrsB[attr.id]!;
          for (let i = 0; i < copyLen; i++) (dstB as Uint8Array)[i] = srcView[i]!;
        }
      }
      readAttrs = attrsA;
      writeAttrs = isAsyncLoad ? attrsA : attrsB;

      // Restore colors
      const loadedColors = new Uint8ClampedArray(msg.colors);
      const colorLen = Math.min(colors.length, loadedColors.length);
      for (let i = 0; i < colorLen; i++) colors[i] = loadedColors[i]!;
      colorsDirty = true;

      // Restore model attributes (these are parameter values, not run state,
      // so they ARE restored)
      for (const [key, val] of Object.entries(msg.modelAttrs)) {
        cachedModelAttrs[key] = val;
      }
      startModelAttrs = { ...cachedModelAttrs, ...msg.startModelAttrs };
      syncModelAttrsToMemory();

      // Variegated Cells: saved .gcastate files don't carry orientation yet
      // (added when orientation save/load lands as a follow-up). Clear the
      // orientation views so loaded states start with the spec-mandated
      // default (0) instead of stale orientations from the pre-load run.
      if (orientationReadView) {
        orientationReadView.fill(0);
        if (orientationWriteView && orientationWriteView !== orientationReadView) {
          orientationWriteView.fill(0);
        }
      }

      // Restore order array ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â COPY INTO the existing view rather than
      // replacing the reference. The initial `orderArray` is a typed-array
      // view over `wasmMemory` at `wasmLayout.orderOffset` (see initGrid).
      // Replacing the reference orphans WASM (which reads the order via the
      // baked-in offset, not via the JS reference): the per-step shuffle then
      // writes to the standalone array while WASM keeps reading the original
      // view's stale contents. Under random-order async this freezes cell
      // iteration into the init-time sequential [0,1,2,...] order ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â the
      // resulting top-left-first bias propagates directly into any rule that
      // writes per-cell during the step, e.g. Plantbox's "set neighbor's
      // Light direction toward this cell" macro emits biased NI values.
      // Pre-d581232 the load failed silently for NI models so this latent
      // bug never manifested; the working load surfaces it.
      if (msg.orderArray && orderArray) {
        const srcOrder = new Int32Array(msg.orderArray);
        const olen = Math.min(orderArray.length, srcOrder.length);
        for (let i = 0; i < olen; i++) orderArray[i] = srcOrder[i]!;
      }

      // Rebuild neighbor indices for constant boundary sentinel (skip when the
      // CA grid is off ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â no cell step uses them).
      if (gridCellsEnabled) buildNeighborIndices();
      // "Skip Isolated Empty Cells": rebuild the active set from the restored grid.
      rebuildActiveSetFromGrid();

      // Bond-Graph Agents: restore the agent SoA + bond store. Reject LOUDLY on
      // a structural mismatch (the holey/ragged store can't be silently
      // mis-strided) rather than aborting the whole load.
      //
      // A RESTORE MAKES THE CPU STORE AUTHORITATIVE, so it MUST clear
      // `agentStoreStale` — the DUAL of the documented present rule ("no present may
      // upload a stale store"). That flag is the free-mode residency contract ("the
      // CPU store lags the GPU; pull it down before any consumer reads it"), so
      // while it is set the dispatcher's one-shot rule runs `ensureAgentStoreFresh()`
      // for the next message that reads or mutates agents — reading the PRE-LOAD GPU
      // frame straight back over the population just restored.
      //
      // THIS IS WHY A BOARD-CARRYING PRESET ONLY LOADED WHILE PAUSED: paused ⇒
      // agentUiSync ON ⇒ every batch reads back ⇒ never stale; a PLAYING
      // direct-render model is stale by design, and `applySimulationState` posts a
      // soft `recompile` right behind the loadState (restoring a preset's lookup
      // tables is a model edit) — and `recompile` is in the one-shot list. Measured
      // in the worker: `loadState … stale=1` → `LOADSTATE applied x0=0.39` →
      // `ENSURE-FRESH readback!` → the replayed `recompile` sees `x0=0.11`, the
      // pre-load GPU value. Every OTHER agent mutation is in AGENT_GPU_DEFER_TYPES,
      // so the one-shot readback runs BEFORE it and the flag is already clear;
      // `loadState` is deliberately NOT in that set (it overwrites the whole store,
      // so reading the GPU down first is pure waste) — which is exactly why it has to
      // clear the flag itself. `agentGpuUploadPending` (set for `loadState` in the
      // dispatcher) then pushes the restored store to the GPU on the next batch.
      //
      // Cleared only on a SUCCESSFUL restore: `deserializeAgentStore` throws from its
      // two up-front validation checks BEFORE touching the store, so on a rejected
      // payload the CPU store is untouched — and possibly still lagging the GPU,
      // which is exactly when the one-shot readback must keep firing. The re-seed
      // branch below needs no clear: `initAgents()` already does it.
      if (msg.agents && agentStore) {
        try {
          deserializeAgentStore(agentStore, msg.agents);
          takeSearchReach();
          agentStoreStale = false;
          tryCardAgain();
          runAgentColorPass();
        } catch (e) {
          self.postMessage({ type: 'error', message: '[agents] load failed: ' + ((e as Error)?.message || e) });
        }
      } else if (agentStore) {
        // The state file carries no agent payload (pre-agents save, or saved from
        // a non-agent model): re-seed the agent layer to its starting
        // configuration instead of silently keeping the pre-load population ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â
        // a loaded state is a starting configuration, and mixing the old run's
        // agents with the restored grid is neither.
        initAgents(); instantiateAgentWasmIfNeeded(); buildAgentWebGPUIfNeeded();
        runAgentInit(); runAgentColorPass();
      }

      // Sync restored state to GPU when WebGPU is active.
      if (useWebGPU && webgpuRuntime?.stepReady) {
        uploadAttrs(webgpuRuntime, readAttrs);
        if (orientationReadView) uploadOrientation(webgpuRuntime, orientationReadView);
        uploadNeighborOffsets(webgpuRuntime);
        uploadModelAttrs(webgpuRuntime, cachedModelAttrs as Record<string, number>);
        uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
        syncIndicatorsCpuToGpu();
        gpuOwnsAttrs = false;
        // Refresh the GPU's color buffer + canvas so the user sees the loaded
        // state, not the pre-loadState pixels left over from init's default
        // colors. Without this, direct-render WebGPU keeps showing the old
        // OffscreenCanvas contents (matches the user-reported "grid turns to
        // default state on load" symptom), and the readback path would ship
        // stale GPU colors to main thread. Mirrors reset / paint.
        refreshColorsAfterInputWebGPU();
        finalizeStepWebGPU({ needColors: true })
          .then(() => sendColors())
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] loadState colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }))
          .finally(() => ackStateLoaded());
        break;
      }

      sendColors();
      ackStateLoaded();
      break;
    }

    case 'readRegion': {
      // Snapshot every cell attribute over the (row, col, w, h) rectangle.
      // Cells outside [0, width) ÃƒÆ’Ã¢â‚¬â€ [0, height) are replaced by the attribute's default value.
      // Under WebGPU after Play, `gpuOwnsAttrs` is true and the CPU mirror is
      // stale ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â pull it back before reading or Ctrl+C / Ctrl+X copy pre-Play
      // values instead of the visible state.
      void (async () => {
        const m = msg;
        try { await ensureCpuAttrsFresh(); } catch (e) {
          self.postMessage({ type: 'error', message: '[webgpu] readRegion readback failed: ' + ((e instanceof Error) ? e.message : String(e)) });
          return;
        }
        const attrBuffers: Record<string, { type: string; buffer: ArrayBuffer }> = {};
        const transfers: ArrayBuffer[] = [];
        // 3D Grid CA: the box spans `d` layers from `layer` (absent -> a single
        // slice at layer 0 = the historical 2D read).
        const rLayer = m.layer ?? 0;
        const rD = m.d ?? 1;
        const size = m.w * m.h * rD;
        for (const attr of cellAttrs) {
          const out = createTypedArray(attr.type, size);
          const dv = defaultValue(attr);
          if (dv !== 0) out.fill(dv);
          const src = readAttrs[attr.id]!;
          for (let dl = 0; dl < rD; dl++) {
            const srcLayer = rLayer + dl;
            if (srcLayer < 0 || srcLayer >= depth) continue;
            for (let dr = 0; dr < m.h; dr++) {
              const srcRow = m.row + dr;
              if (srcRow < 0 || srcRow >= height) continue;
              for (let dc = 0; dc < m.w; dc++) {
                const srcCol = m.col + dc;
                if (srcCol < 0 || srcCol >= width) continue;
                out[(dl * m.h + dr) * m.w + dc] = src[cellIndexOf(srcLayer, srcRow, srcCol)]!;
              }
            }
          }
          attrBuffers[attr.id] = { type: attr.type, buffer: out.buffer };
          transfers.push(out.buffer);
        }
        self.postMessage({ type: 'regionData', w: m.w, h: m.h, d: rD, attributes: attrBuffers }, { transfer: transfers });
      })();
      break;
    }

    case 'writeRegion': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      const isAsync = updateMode === 'asynchronous';
      // 3D Grid CA: the 2D stamp lands on layer `msg.layer` (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0).
      const wLayer = msg.layer ?? 0;
      const wD = msg.d ?? 1;   // 3D Grid CA: layer extent (absent -> a single slice)
      // Optional shape mask: only cells with mask !== 0 are written.
      const wMask = msg.mask ? new Uint8Array(msg.mask) : null;
      // The attributes the PAYLOAD actually carries — a cross-model clipboard can
      // lack attributes this model has; those are skipped below, so the GPU patch
      // must not upload their (possibly stale) CPU-mirror words either.
      const writtenAttrIds = new Set<string>();
      for (const attr of cellAttrs) {
        const entry = msg.attributes[attr.id];
        if (!entry) continue;
        writtenAttrIds.add(attr.id);
        // Rebuild typed view over the transferred buffer
        const Ctor = (createTypedArray(attr.type, 0).constructor as { new(b: ArrayBuffer): Float64Array | Int32Array | Uint8Array });
        const src = new Ctor(entry.buffer);
        const dst = readAttrs[attr.id]!;
        const dstB = writeAttrs[attr.id]!;
        for (let dl = 0; dl < wD; dl++) {
          const dstLayer = wLayer + dl;
          if (dstLayer < 0 || dstLayer >= depth) continue;
          for (let dr = 0; dr < msg.h; dr++) {
            const dstRow = msg.row + dr;
            if (dstRow < 0 || dstRow >= height) continue;
            for (let dc = 0; dc < msg.w; dc++) {
              const local = (dl * msg.h + dr) * msg.w + dc;
              if (wMask && wMask[local] === 0) continue;
              const dstCol = msg.col + dc;
              if (dstCol < 0 || dstCol >= width) continue;
              const i = cellIndexOf(dstLayer, dstRow, dstCol);
              const v = src[local]!;
              dst[i] = v;
              if (!isAsync) dstB[i] = v;
            }
          }
        }
      }
      // Update display via the Output Mapping if one exists, else leave colors as-is.
      const webgpuWrite = useWebGPU && webgpuRuntime?.stepReady;
      if (webgpuWrite && webgpuRuntime) {
        // Patch only the cells in the write region; leave the rest of the GPU
        // buffer alone so any in-flight evolved state isn't clobbered.
        const idxs: number[] = [];
        for (let dl = 0; dl < wD; dl++) {
          const dstLayer = wLayer + dl;
          if (dstLayer < 0 || dstLayer >= depth) continue;
          for (let dr = 0; dr < msg.h; dr++) {
            const dstRow = msg.row + dr;
            if (dstRow < 0 || dstRow >= height) continue;
            for (let dc = 0; dc < msg.w; dc++) {
              if (wMask && wMask[(dl * msg.h + dr) * msg.w + dc] === 0) continue;
              const dstCol = msg.col + dc;
              if (dstCol < 0 || dstCol >= width) continue;
              idxs.push(cellIndexOf(dstLayer, dstRow, dstCol));
            }
          }
        }
        patchWebGPUCells(idxs, writtenAttrIds);
        uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
        refreshColorsAfterInputWebGPU();
        finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] writeRegion colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      // JS / WASM fallback ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â without the runStep fallback for no-OM viewers,
      // pasting on viewers like MNCA "Decorated Trace" leaves the canvas
      // showing pre-paste colors (the colors buffer is only refreshed by the
      // step shader on those viewers).
      refreshColorsAfterInputJS();
      sendColors();
      break;
    }

    case 'clearRegion': {
      activeViewer = msg.activeViewer; syncActiveViewerToMemory();
      const isAsync = updateMode === 'asynchronous';
      const cLayer = msg.layer ?? 0;   // 3D Grid CA: target layer (absent ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 0)
      const cD = msg.d ?? 1;   // 3D Grid CA: layer extent (absent -> a single slice)
      const cMask = msg.mask ? new Uint8Array(msg.mask) : null;
      for (const attr of cellAttrs) {
        const dv = defaultValue(attr);
        const dst = readAttrs[attr.id]!;
        const dstB = writeAttrs[attr.id]!;
        for (let dl = 0; dl < cD; dl++) {
          const dstLayer = cLayer + dl;
          if (dstLayer < 0 || dstLayer >= depth) continue;
          for (let dr = 0; dr < msg.h; dr++) {
            const dstRow = msg.row + dr;
            if (dstRow < 0 || dstRow >= height) continue;
            for (let dc = 0; dc < msg.w; dc++) {
              if (cMask && cMask[(dl * msg.h + dr) * msg.w + dc] === 0) continue;
              const dstCol = msg.col + dc;
              if (dstCol < 0 || dstCol >= width) continue;
              const i = cellIndexOf(dstLayer, dstRow, dstCol);
              dst[i] = dv;
              if (!isAsync) dstB[i] = dv;
            }
          }
        }
      }
      const webgpuClear = useWebGPU && webgpuRuntime?.stepReady;
      if (webgpuClear && webgpuRuntime) {
        // Patch only the cleared region; preserve the rest of the GPU state.
        const idxs: number[] = [];
        for (let dl = 0; dl < cD; dl++) {
          const dstLayer = cLayer + dl;
          if (dstLayer < 0 || dstLayer >= depth) continue;
          for (let dr = 0; dr < msg.h; dr++) {
            const dstRow = msg.row + dr;
            if (dstRow < 0 || dstRow >= height) continue;
            for (let dc = 0; dc < msg.w; dc++) {
              if (cMask && cMask[(dl * msg.h + dr) * msg.w + dc] === 0) continue;
              const dstCol = msg.col + dc;
              if (dstCol < 0 || dstCol >= width) continue;
              idxs.push(cellIndexOf(dstLayer, dstRow, dstCol));
            }
          }
        }
        // No written-attr subset here ON PURPOSE: clearRegion writes EVERY cell
        // attribute of the masked cells to its default, so all uploaded words
        // are freshly written — the full patch cannot revert anything.
        patchWebGPUCells(idxs);
        uploadActiveViewer(webgpuRuntime, viewerIdMap[activeViewer] ?? -1);
        refreshColorsAfterInputWebGPU();
        finalizeStepWebGPU({ needColors: true }).then(() => sendColors())
          .catch(e => self.postMessage({ type: 'error', message: '[webgpu] clearRegion colorPass failed: ' + ((e instanceof Error) ? e.message : String(e)) }));
        break;
      }
      // JS / WASM fallback ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â same shape as writeRegion above. No-OM viewers
      // rely on the step shader to repaint colors.
      refreshColorsAfterInputJS();
      sendColors();
      break;
    }
  }
  // RULE TRACE - the ON-DEMAND cadence, in ONE place for every message that
  // changes the state a trace reads. It runs AFTER the handler (the microtask
  // fires when this task ends) and it coalesces, so a paint drag, a region write
  // and an import landing in one task cost ONE trace. Handlers that finish
  // ASYNCHRONOUSLY (the WebGPU paint / reset readback arms) schedule again from
  // their own continuation - that later schedule is the one that sees the
  // applied state.
  if (TRACE_RETRACE_TYPES.has(msg.type)) scheduleTraceOfCurrentState();
};
