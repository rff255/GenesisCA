import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  useUpdateNodeInternals,
  ReactFlowProvider,
  useStoreApi,
  useStore,
} from '@xyflow/react';
import { getNodesInside } from '@xyflow/system';
import type { Connection, Edge, Node, NodeTypes, ReactFlowInstance, SelectionMode, IsValidConnection, OnConnectStart, OnConnectEnd, FinalConnectionState } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { CaNode } from './CaNode';
import { CommentNodeComponent } from './CommentNodeComponent';
import { GroupNodeComponent } from './GroupNodeComponent';
import { RerouteNodeComponent } from './RerouteNodeComponent';
import { useModel } from '../../model/ModelContext';
import { buildMacroFile, downloadMacroFile, parseMacroFile } from '../../model/fileOperations';
import {
  buildReferenceBundle, collectMacroExport, collectMacroReferences, defsWithDiagramsOf, macroOriginOf,
} from '../../model/macroReferences';
import type { CollectedReferences } from '../../model/macroReferences';
import { applyImportPlan, planImport, planNeedsDialog } from '../../model/macroImportPlan';
import type { ImportPlan, ImportRow } from '../../model/macroImportPlan';
import { MacroExportDialog } from '../../components/MacroExportDialog';
import { MacroImportDialog } from '../../components/MacroImportDialog';
import { getLiveShown, getLiveFocus, setLiveGraphDragging, dispatchCanvasFullscreen } from '../../live/liveState';
import { isTypingTarget, overlayOwnsKeyboard } from '../../live/liveKeyboard';
import { getNodeDef, getAllNodeDefs } from './nodes/registry';
import {
  buildHoverIndex, computeHoverMarks, zoneForRatio, hoverGlowColor, hoverSoftColor,
  categoryBaseColor, HOVER_DWELL_MS, HOVER_WIRE_GLOW_L, HOVER_FALLBACK_COLOR,
} from './hoverHighlight';
import type { HoverIndex, HoverMarks, HoverZone } from './hoverHighlight';

/** Graph → model write-back debounce. The long value is the LIVE stretch: see
 *  `scheduleSync` for why it is scoped to "a pointer is held in the editor" and
 *  not to node drags (which sync once, at release). */
const SYNC_DEBOUNCE_MS = 100;

/** RULE TRACE (P8) — the canvas-focus constants. `MARGIN` is how much of the
 *  pane edge does not count as "on screen" (a node touching the rim is
 *  technically visible and practically not); `SETTLE` outlasts the scope
 *  effect's own 50 ms viewport restore; `MAX_FRAMES` bounds the wait for React
 *  Flow to measure a node that has just mounted (~1.5 s at 60 Hz). */
const TRACE_FOCUS_MARGIN = 24;
const TRACE_FOCUS_MIN_ZOOM = 0.75;
const TRACE_FOCUS_DURATION_MS = 250;
const TRACE_FOCUS_SETTLE_MS = 90;
const TRACE_FOCUS_MAX_FRAMES = 90;
const SYNC_DEBOUNCE_HELD_MS = 400;
import { parseHandleId, handleId } from './types';
import type { PortDef, NodeTypeDef } from './types';
import { MODEL_ELEMENT_DRAG_MIME, RELATED_NODES, payloadElementId, relatedEntriesForPayload, computeCompatibleHandlesForDrag, findNearestCompatibleHandle } from './modelElementDrag';
import type { ModelElementDragPayload } from './modelElementDrag';
import { getEffectivePorts } from './effectivePorts';
// "Organize" — the auto-layout on the graph context menu. Plan + risk map:
// docs/PLAN_AUTO_ORGANIZE.md. The algorithm is DOM-free and lives entirely in
// autoLayout.ts; everything below is the gesture, the snapshot and the write-back.
import { computeAutoLayout, STYLE_PADDING, rectContainsCentre } from './autoLayout';
import type { LayoutEdgeIn, LayoutNodeIn } from './autoLayout';
import { portYOffsets } from './nodeGeometry';
import { vectorPortDims } from './compiler/vectorAttr';
import { slotVectorDims } from './compiler/multiAttrExpand';
import { makeCompositeTypeResolver, editorPortCompositeType, rerouteCompositeType, RELAY_BRANCH_PORTS } from './compiler/compositeRelay';
import type { GraphNode, GraphEdge, CAModel } from '../../model/types';
import type { MacroDef, MacroPort } from '../../model/types';
import { cloneMacroWithFreshIds, countMacroInstances } from '../../model/macroImport';
import {
  collectMacroDefBundle,
  nestedMacroDefIds,
  readGraphClipboard,
  remapNestedMacroRefs,
  setMemoryClipboardNodes,
  writeGraphClipboard,
} from './graphClipboard';
import {
  moveIntoMacro,
  moveOutOfMacro,
  filterMovableIds,
  stripControlsForNodes,
  countInstancesEverywhere,
  locateMacroInstance,
  groupCrossingEdges,
  MOVE_SCOPE_EXCLUDED_TYPES,
} from './macroMoveScope';
import { NODE_MORPHS } from './nodeMorph';
import type { MorphContext, MorphSpec } from './nodeMorph';
import type { CrossingGroup } from './macroMoveScope';
import { computeAlignmentSnap, sameGuides } from './alignmentSnap';
import type { AlignGuides, AlignTarget } from './alignmentSnap';
import { useThemeTokens } from '../../styles/useThemeTokens';
import { useClearDetailSelections } from '../ModelerDetailContext';
// RULE TRACE (P4) — the lit path, the cursor, the breakpoint item, the tooltip.
import {
  subscribeTrace, selectedEntry, getTraceSession, cursorEventIndex,
  resolveRecordOrigin, hasBreakpoint, toggleBreakpoint, setMacroDefIndex,
  subscribeTraceFocus, takeTraceFocus,
} from '../../trace/traceState';
import type { TraceGraphKind, TraceFocusRequest } from '../../trace/traceState';
import {
  buildEditorTraceIndex, buildMacroDefIndex, buildMacroOutputMap,
  originInEditorScope, valueConeFrom, traceRootNodeId, nodeFullyInView,
} from '../../trace/traceGraphMap';
import type { EditorTraceIndex } from '../../trace/traceGraphMap';
import { isLinkedOrigin } from './compiler/traceOrigin';
import { TraceTooltip } from '../../trace/TraceTooltip';
import type { TraceGraphView, TraceHoverTarget, TraceHoverNode, TraceNodeView } from '../../trace/TraceTooltip';
import styles from './GraphEditor.module.css';

/** Canvas colors that React-Flow takes as JS props (Background grid, MiniMap)
 *  — read via useThemeTokens so they recolor when the theme changes. Stable
 *  identity so the hook's memo doesn't re-subscribe every render. */
const CANVAS_TOKENS = [
  '--color-canvas-grid',
  '--color-minimap-bg',
  '--color-minimap-node',
  '--color-minimap-node-group',
  '--color-minimap-viewport',
] as const;

const nodeTypes: NodeTypes = {
  caNode: CaNode,
  commentNode: CommentNodeComponent,
  groupNode: GroupNodeComponent,
  rerouteNode: RerouteNodeComponent,
};

// ---------------------------------------------------------------------------
// CANVAS PERF — the `<ReactFlow>` props below MUST keep a STABLE identity.
//
// `GraphEditorInner` re-renders on every drag tick, every selection change and
// every write-back (`nodes` / `edges` are its state). React Flow's
// `StoreUpdater` copies a fixed list of props into its zustand store whenever
// their IDENTITY changes (`defaultEdgeOptions`, `snapGrid`, `onMove`, …), and
// EVERY `EdgeWrapper` subscribes to `defaultEdgeOptions` — so an inline object
// literal here re-rendered all N edges on every tick. The `EdgeRenderer` is
// likewise `memo`'d on its callback props, so an inline `onEdgeDoubleClick`
// arrow made it (and every edge below it) miss the memo a second time. Measured
// on a 455-node / 445-edge graph: 4 EdgeWrapper renders per edge per drag tick
// (2 real × StrictMode), ~130 ms of React work per tick in dev, all avoidable.
//
// Keep these at module scope (or in `useCallback` with stable deps inside the
// component); never re-introduce an inline literal on a `<ReactFlow>` prop.
// ---------------------------------------------------------------------------
const RF_DEFAULT_EDGE_OPTIONS = {
  style: { stroke: '#4cc9f0', strokeWidth: 2 },
  interactionWidth: 15,
} as const;
const RF_SNAP_GRID: [number, number] = [20, 20];
/** RMB pans (LMB is box-select via `selectionOnDrag`). */
const RF_PAN_ON_DRAG = [2];
const RF_DELETE_KEY_CODES = ['Delete', 'Backspace'];
const RF_PRO_OPTIONS = { hideAttribution: true } as const;

// ---------------------------------------------------------------------------
// MiniMap node colors — a FAINTER version of each node's real canvas color, so
// the overview reads as a map of the graph (where the maths is, where the flow
// control is, where the event roots are) instead of a flat grey mask.
//
// "Fainter" = ALPHA on the real hex, deliberately, not a hand-picked pale
// palette: the minimap svg composites over `--color-minimap-bg` (near-black in
// BOTH shipped themes), so one alpha adapts to the theme for free.
//
// The VIEWPORT indicator is a light stroked RECTANGLE, not a darkening mask
// (`maskColor` is transparent): every node reads at the same strength wherever
// it sits, on-screen or off, and the rectangle alone says where you are.
// ---------------------------------------------------------------------------

/** Node bodies — muted, but a white event root still reads clearly over the
 *  near-black minimap background (0.55 → ~#909091, measured). */
const MINIMAP_ALPHA_NODE = 0.55;
/** Comments + groups are AREA markers — often large, so they'd dominate the
 *  overview at node strength. Kept close to the group mask's historic 0.5-alpha
 *  weight. */
const MINIMAP_ALPHA_COMMENT = 0.32;
const MINIMAP_ALPHA_GROUP = 0.26;
/** Defaults mirrored from CommentNodeComponent / GroupNodeComponent — used when
 *  the user hasn't picked a color. */
const MINIMAP_COMMENT_DEFAULT = '#2d4059';
const MINIMAP_GROUP_DEFAULT = '#2d4059';
/** Reroute dots carry their relayed port's category color (RerouteNodeComponent). */
const MINIMAP_REROUTE_FLOW = '#4caf50';
const MINIMAP_REROUTE_NI = '#ffb300';
const MINIMAP_REROUTE_VALUE = '#4cc9f0';

/** `#rrggbb` (or `#rgb`) → `#rrggbbaa`. Anything we can't parse (an unknown node
 *  type, a hand-edited non-hex color) falls back to the theme's flat minimap
 *  token, so the minimap never renders an invalid `fill`. */
function fadeColor(color: string | undefined, alpha: number, fallback: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((color ?? '').trim());
  const digits = m?.[1];
  if (!digits) return fallback;
  const body = digits.length === 3 ? digits.split('').map(c => c + c).join('') : digits;
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0');
  return `#${body}${a}`;
}

/** A click that travels further than this is a DRAG, not a click. Matches the
 *  other gesture thresholds in the app (the gizmo's GIZMO_DRAG_PX is 4). */
const CANVAS_CLICK_SLOP_PX = 5;

/** What counts as "the graph canvas" for the detail-panel close. Deliberately an
 *  ACCEPT-list: anything else inside the editor (toolbars, the graph-kind pills,
 *  the minimap, the context / connection-drop menus, the name + macro dialogs)
 *  is excluded without having to be enumerated. */
const CANVAS_CLICK_TARGETS = '.react-flow__pane, .react-flow__node, .react-flow__edge';

// ---------------------------------------------------------------------------
// Clipboard for copy/paste — see graphClipboard.ts. It spans BROWSER TABS
// (localStorage) so a selection copied in one model pastes into another; the
// payload carries the graph KIND it was copied from, because the lattice /
// agent / overseer node sets are disjoint and a cross-kind paste would land a
// node that carries a validation badge and fails to compile.
// ---------------------------------------------------------------------------

/** Frames the pending-`.gcamacro` drain waits for React Flow to measure itself
 *  on a fresh mount before giving up and placing the macro anyway. */
const MACRO_DRAIN_MAX_ATTEMPTS = 40;

/** User-facing name of a graph kind (the cross-kind Paste explanation). */
function graphKindLabel(kind: ActiveGraphKind): string {
  return kind === 'cells' ? 'Cells' : kind === 'agents' ? 'Agents' : 'Overseer';
}

import { hoveredPort, subscribeHoveredPort, setHoveredPort } from './graphState';
import { setIsConnecting, setConnectingFrom, isConnectingGlobal, setShowPortLabels, showPortLabelsGlobal, showGridGlobal, setShowGrid as setShowGridGlobal, snapEnabledGlobal, setSnapEnabled as setSnapEnabledGlobal, setConnectedHandlesFromEdges, setConnectionHazards, getSavedGraphViewport, setSavedGraphViewport, savedCurrentScope, setSavedCurrentScope, subscribeCurrentModelElementDrag, setCompatibleHandlesForDrag, clearCompatibleHandlesForDrag, setCurrentModelElementDrag, compatibleHandlesForDrag, currentModelElementDrag, setQuickAddApi, setActiveGraphKind, hasPendingMacroImport, takePendingMacroImport, displayNodeLabel, displayNodeDescription, setControlPick, getControlPick, setOpenMacroScope, getOpenMacroScope, setScopeMoveApi, setScopeDrag, getScopeDrag, organizeStyleGlobal, setOrganizeStyle, diagramOfScope, diagramScopeId, setOpenScope, setTakeSnapshot, type OrganizeStyle, type ScopeDragPointer, type ActiveGraphKind } from './graphState';
import { modelerUiState } from '../modelerUiState';
import type { QuickAddPayload } from './graphState';
import { detectEdgeHazard, isNodeAvailable } from './nodes/nodeValidation';
import { ownedGraph, whoHas, whyNotHere } from './ownedGraph';
import { bestMatch, usableFrom } from './quickAddPick';
import { ownedGraphName } from '../../model/stateMachine';
import { StateDiagramEditor } from '../stateMachine/StateDiagramEditor';
import { setShowAllAttributes, useShowAllAttributes } from '../stateMachine/attributeScope';
import { innermost, pushSnapshot, setCurrentPlace, travel } from './graphHistory';
import { attributeOf, dropUntouched } from '../../model/diagramEdits';
import { adoptModelConfigs, adoptModelEdges } from './adoptModelConfigs';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { NameInputDialog } from '../../components/NameInputDialog';

// ---------------------------------------------------------------------------
// ID generation
// ---------------------------------------------------------------------------

function generateNodeId(existingNodes: Node[]): string {
  const existingIds = new Set(existingNodes.map(n => n.id));
  let id = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  while (existingIds.has(id)) {
    id = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  }
  return id;
}

// ---------------------------------------------------------------------------
// Connection-drop helpers (drag a link onto empty canvas → Add Node menu
// filtered to nodes compatible with the originating port + auto-connect)
// ---------------------------------------------------------------------------

interface ConnectionOrigin {
  nodeId: string;
  portId: string;
  kind: 'input' | 'output';
  category: 'flow' | 'value';
  dataType?: string;
  isArray?: boolean;
  /** Dual-mode relay port (valueSwitch) — see PortDef.arrayCapable. */
  arrayCapable?: boolean;
  /** Dual-mode COMPOSITE relay port (valueSwitch) — see PortDef.compositeCapable. */
  compositeCapable?: boolean;
}

/** Resolve the static or dynamic port info on the source side of a connection
 *  drag. Covers the dynamic ports the editor actually creates (switch case_N /
 *  case_N_cond / case_N_val, sequence then_N, getModelAttribute r/g/b). */
function getOriginPortInfo(
  node: Node,
  portId: string,
  model?: CAModel | null,
): { category: 'flow' | 'value'; dataType?: string; isArray?: boolean; arrayCapable?: boolean; compositeCapable?: boolean } | null {
  const nd = node.data as { nodeType?: string; config?: Record<string, unknown> } | undefined;
  const t = nd?.nodeType;
  if (!t) return null;
  if (t === 'reroute') {
    // Reroutes aren't registry nodes; their port shape lives in node.data.
    const rd = node.data as Record<string, unknown>;
    return { category: rd.portCategory === 'flow' ? 'flow' : 'value', dataType: rd.dataType as string | undefined };
  }
  const def = getNodeDef(t);
  if (def) {
    const staticPort = def.ports.find(p => p.id === portId);
    if (staticPort) {
      // The config-derived composite retypes (a picked vector attribute /
      // variable, a vector multi-attr slot) must reach the suggestion layer too,
      // or dragging from a vector attribute read reports a bare `any` origin and
      // the menu offers every scalar sink. Same resolver isValidConnection uses.
      const ct = editorPortCompositeType(t, portId, staticPort.kind, nd?.config, model);
      return {
        category: staticPort.category,
        dataType: ct ?? staticPort.dataType,
        isArray: staticPort.isArray,
        arrayCapable: staticPort.arrayCapable,
        compositeCapable: staticPort.compositeCapable,
      };
    }
  }
  if (t === 'switch') {
    if (/^case_\d+_cond$/.test(portId)) return { category: 'value', dataType: 'bool' };
    if (/^case_\d+_val$/.test(portId)) return { category: 'value', dataType: 'any' };
    if (/^case_\d+$/.test(portId)) return { category: 'flow' };
  }
  if (t === 'sequence' && /^then_\d+$/.test(portId)) return { category: 'flow' };
  if (t === 'getModelAttribute' && (portId === 'r' || portId === 'g' || portId === 'b')) {
    return { category: 'value', dataType: 'integer' };
  }
  return null;
}

/** Default label for a NEW reroute: the name of the PORT it relays — or, when
 *  the source is another reroute, THAT reroute's (possibly user-renamed) label,
 *  resolved up the chain (an unnamed reroute keeps walking to the original
 *  port). Falls back to the raw port id; '' when unresolvable (no label). */
function defaultRerouteLabel(
  nodes: Node[],
  edges: Edge[],
  sourceId: string,
  sourcePortId: string,
): string {
  let curId = sourceId;
  let curPort = sourcePortId;
  const seen = new Set<string>();
  while (!seen.has(curId)) {
    seen.add(curId);
    const node = nodes.find(n => n.id === curId);
    if (!node) return '';
    const nd = node.data as { nodeType?: string; label?: string } | undefined;
    if (nd?.nodeType === 'reroute') {
      const lbl = typeof nd.label === 'string' ? nd.label.trim() : '';
      if (lbl) return lbl;
      // Unnamed reroute — walk up to the original port it relays.
      const inEdge = edges.find(e => e.target === curId);
      const sh = inEdge?.sourceHandle ? parseHandleId(inEdge.sourceHandle) : null;
      if (!inEdge || !sh) return '';
      curId = inEdge.source;
      curPort = sh.portId;
      continue;
    }
    const def = nd?.nodeType ? getNodeDef(nd.nodeType) : undefined;
    const port = def?.ports.find(p => p.id === curPort);
    return (port?.label ?? curPort) || '';
  }
  return '';
}

function portsCompatible(
  srcCategory: 'flow' | 'value',
  srcKind: 'input' | 'output',
  srcType: string | undefined,
  srcIsArray: boolean | undefined,
  srcArrayCapable: boolean | undefined,
  dstPort: PortDef,
  srcCompositeCapable?: boolean,
): boolean {
  if (dstPort.category !== srcCategory) return false;
  if (dstPort.kind === srcKind) return false;
  if (srcCategory === 'flow') return true;
  // Reject only array-source → scalar-target. Scalar → array is fine — the
  // compilers wrap a single scalar as `[src]` and multiple scalars wired to
  // the same isArray port as `[s1, s2, ...]` via `inputToSources`
  // (compile.ts:904-916). Without this asymmetry, the panel-drag compatible
  // sources menu for Aggregate-style isArray inputs (Aggregate.values,
  // GetRandom.options) would hide every scalar producer, even though
  // isValidConnection permits the connection at wire-time.
  const sourceIsArray = srcKind === 'output' ? !!srcIsArray : !!dstPort.isArray;
  const targetIsArray = srcKind === 'input' ? !!srcIsArray : !!dstPort.isArray;
  // Dual-mode relay (valueSwitch, `arrayCapable` ports): a scalar-typed port
  // that may also carry an array. Treat the TARGET side as array-capable so an
  // array source into it isn't rejected — covers both drag directions
  // (dragging an array output onto Value Switch's If/Else, and dragging from
  // Value Switch's If/Else to find an array source). Wiring + relay are already
  // handled by isValidConnection + the compilers; this is discovery only.
  const targetArrayCapable = srcKind === 'input' ? !!srcArrayCapable : !!dstPort.arrayCapable;
  if (sourceIsArray && !targetIsArray && !targetArrayCapable) return false;
  const a = srcType ?? 'any';
  const b = dstPort.dataType ?? 'any';
  // COMPOSITE types are NOT covered by the permissive `any` rule. A `vector` /
  // `color` has no scalar meaning, so `expandComposites` can only lower it into
  // the SAME composite type or a `compositeCapable` relay port — offering Math /
  // Compare / Aggregate / Set Indicator for a vector output (which `any` used to
  // do) misleads the user into a wire `isValidConnection` then refuses. Mirrors
  // the composite rule in isValidConnection; see compositeRelay.ts.
  // (Symmetric, unlike the array rule: a composite has no source/target
  // asymmetry — whichever side is NOT the composite must be able to relay one.)
  for (const ct of ['vector', 'color'] as const) {
    if (a === ct && b !== ct) return !!dstPort.compositeCapable;
    if (b === ct && a !== ct) return !!srcCompositeCapable;
  }
  return a === 'any' || b === 'any' || a === b;
}

/** A synthetic `PortDef` describing a LIVE connection endpoint, so the shared
 *  `portsCompatible` rule can be applied endpoint-to-endpoint (it otherwise
 *  compares an endpoint against a node-def port). Only the fields
 *  `portsCompatible` actually reads are filled in. */
function originAsPort(origin: ConnectionOrigin): PortDef {
  return {
    id: origin.portId,
    label: '',
    kind: origin.kind,
    category: origin.category,
    dataType: origin.dataType as PortDef['dataType'],
    isArray: origin.isArray,
    arrayCapable: origin.arrayCapable,
    compositeCapable: origin.compositeCapable,
  };
}

/** May a wire run from `src` (an OUTPUT endpoint) to `dst` (an INPUT endpoint)?
 *  The editor's OWN `portsCompatible` rule — category, dataType, array shape and
 *  the composite (vector / color) rule — applied between two live endpoints.
 *  Used by Dissolve Node to decide whether an upstream source may take over a
 *  downstream consumer; conservative by construction, since a pair it rejects is
 *  a pair the connection validator would reject too. */
function endpointsCompatible(src: ConnectionOrigin, dst: ConnectionOrigin): boolean {
  return portsCompatible(
    src.category, 'output', src.dataType, src.isArray, src.arrayCapable,
    originAsPort(dst), src.compositeCapable,
  );
}

/** Pass-through preference for Dissolve Node: an INPUT port whose declared
 *  dataType matches the OUTPUT port the consumer was reading sorts first, so a
 *  Value Switch relays its BRANCH (`any`, like `result`) rather than its `bool`
 *  condition. Everything else keeps declaration order (the sort is stable). */
function rankPassThrough(input: PortDef, outPort: PortDef | undefined): number {
  return (outPort && input.dataType !== undefined && input.dataType === outPort.dataType) ? 0 : 1;
}

/** Node types that may NOT be dissolved. Reuses the move-across-a-boundary
 *  exclusion set — the macro's own interface (which cannot be deleted at all)
 *  and the singleton event roots (nothing feeds an event root, so "reconnect
 *  around it" is meaningless) — plus reroutes, which keep their own, older
 *  "Dissolve Reroute" item and its transitive batch semantics. */
function canDissolveNodeType(nodeType: string): boolean {
  return nodeType !== 'reroute' && !MOVE_SCOPE_EXCLUDED_TYPES.has(nodeType);
}

/** Assemble the `MorphContext` for a node — its config, which of its input ports
 *  are WIRED, and a resolver for an unwired port's inline value. Module-level
 *  and pure so the context-menu render (which lists the morphs whose `build`
 *  succeeds) and the commit path (which re-runs `build`) cannot drift. */
function buildMorphContext(
  node: Node,
  edges: readonly Edge[],
): { ctx: MorphContext; oldDef: NodeTypeDef } | null {
  const nd = node.data as { nodeType?: string; config?: Record<string, unknown> } | undefined;
  const oldDef = nd?.nodeType ? getNodeDef(nd.nodeType) : undefined;
  if (!oldDef) return null;
  const config = (nd?.config ?? {}) as Record<string, string | number | boolean>;
  const wired = new Set<string>();
  for (const e of edges) {
    if (e.target !== node.id || !e.targetHandle) continue;
    const th = parseHandleId(e.targetHandle);
    if (th) wired.add(th.portId);
  }
  return {
    oldDef,
    ctx: {
      config,
      wired,
      inline: (portId: string) => {
        const v = config[`_port_${portId}`];
        if (v !== undefined) return String(v);
        return oldDef.ports.find(p => p.id === portId)?.defaultValue ?? '0';
      },
    },
  };
}

/** Build the list of node-type candidates for a model-element drop. When
 *  `snap` is present, each candidate must also have a port compatible with the
 *  snap target so auto-connect can succeed. Shared between the drop handler
 *  (which auto-creates when the list collapses to one entry) and the menu
 *  render (which categorises and shows the list to the user). */
/** One selectable row in the connection-drop menu's searchable list. */
type DropMenuItem =
  | { key: string; label: string; kind: 'reroute'; why?: undefined }
  /** `why`: it cannot be added to the graph on screen; listed grey, with the reason. */
  | { key: string; label: string; kind: 'node'; def: NodeTypeDef; why?: string };

interface ResolvedDropCandidate {
  entry: typeof RELATED_NODES[ModelElementDragPayload['kind']][number];
  def: NodeTypeDef;
  /** Resolved port on the to-be-created node that will receive the auto-connect.
   *  Present only when `snap` was provided to resolveDropCandidates. */
  matchPort?: PortDef;
  /** As in `DropMenuItem`. */
  why?: string;
}

/** One-per-graph event roots. The compilers take the FIRST node of each of
 *  these types (`nodes.find(...)`), so a duplicate would be silently dead —
 *  block creating/pasting a second one. step/initEvent live on the Cells graph;
 *  behaviourStep/divisionEvent/agentInit on the Agents graph — the sub-tab swap
 *  means nodesRef only ever holds ONE graph, so a plain presence check is
 *  correctly per-graph. */
const SINGLETON_NODE_TYPES = new Set(['step', 'initEvent', 'gridInit', 'behaviourStep', 'divisionEvent', 'agentInit', 'experiment']);

function resolveDropCandidates(
  payload: ModelElementDragPayload,
  snap: ConnectionOrigin | undefined,
  model?: CAModel,
): ResolvedDropCandidate[] {
  const entries = relatedEntriesForPayload(payload);
  const resolved: ResolvedDropCandidate[] = [];
  for (const entry of entries) {
    const def = getNodeDef(entry.nodeType);
    if (!def) continue;
    // Same availability gate as the quick-add / connection-drop menus: don't
    // offer lattice-only (or async-only, capability-gated) nodes the current
    // model / active sub-tab can't run — e.g. dragging an agent attribute onto
    // the Agents canvas must NOT offer Get Neighbors Attribute (a lattice node
    // that badge-fails and breaks the agent compile).
    if (model && !isNodeAvailable(def, model)) continue;
    const why = model && whyNotHere(def.type, model);
    if (snap) {
      const newCfg: Record<string, unknown> = {
        ...def.defaultConfig,
        ...(entry.extraConfig ?? {}),
        [entry.configKey]: payloadElementId(payload),
      };
      if (payload.kind === 'model-attribute') newCfg.isColorAttr = payload.isColor;
      const eff = getEffectivePorts(def.type, newCfg);
      const candidates = [...eff.inputs, ...eff.outputs];
      const compatible = candidates.find(p =>
        portsCompatible(snap.category, snap.kind, snap.dataType, snap.isArray, snap.arrayCapable, p, snap.compositeCapable));
      if (!compatible) continue;
      resolved.push({ entry, def, why, matchPort: compatible });
    } else {
      resolved.push({ entry, def, why });
    }
  }
  return resolved;
}

// --- Snap-to-port placement ---
// Visual constants for the heuristic placement: the new node's connecting port
// should sit a small gap from the target port and align vertically. The RAF
// refinement step measures actual DOM positions after layout and applies a
// precise correction — these constants only need to be close enough that the
// initial position isn't disorienting.
const SNAP_GAP_FLOW = 30;       // horizontal flow-coord gap between ports
const SNAP_NEW_NODE_WIDTH = 200; // estimated new CaNode width
const SNAP_HEADER_Y = 36;        // estimated y of the first port relative to node top
const SNAP_PORT_ROW_Y = 24;      // estimated per-row port spacing

/** Estimate the per-axis offset (in node-local pixels) of the new node's
 *  matchPort relative to the new node's top-left corner. Used by the initial
 *  snap placement BEFORE the new node has rendered + been measured. The RAF
 *  refinement step replaces this estimate with the real measurement. */
function estimateNewNodePortY(def: NodeTypeDef, matchPort: PortDef): number {
  // Group ports by side: inputs (kind === 'input') are on the LEFT, outputs
  // (kind === 'output') on the RIGHT. Index within the same side gives the
  // vertical row, roughly. Excludes the flow-input "do" port which renders
  // attached to the header in many node templates — for the estimate we just
  // count it as row 0 like other ports; the RAF step corrects any drift.
  const sameSide = def.ports.filter(p => p.kind === matchPort.kind);
  const idx = sameSide.findIndex(p => p.id === matchPort.id);
  return SNAP_HEADER_Y + Math.max(0, idx) * SNAP_PORT_ROW_Y;
}

/** Compute the FLOW-coord position where the new node should spawn so that
 *  its `matchPort` aligns with the snap target's port (with a small gap on
 *  the correct side). `targetPortScreenPos` is the live DOM bounding-rect
 *  centre of the target port; the screenToFlow helper converts to flow coords. */
function computeSnapPosition(
  snap: ConnectionOrigin,
  targetPortScreenPos: { x: number; y: number } | null,
  newDef: NodeTypeDef,
  matchPort: PortDef,
  screenToFlow: (p: { x: number; y: number }) => { x: number; y: number },
  fallback: { x: number; y: number },
): { x: number; y: number } {
  if (!targetPortScreenPos) return fallback;
  // Convert the screen-space target port centre to flow coords. Then offset
  // by the new node's expected port-on-node position in flow units. (At
  // typical zoom levels the px↔flow ratio is 1, but if the user is zoomed
  // the heuristic gap will be slightly off — RAF refinement corrects.)
  const targetFlow = screenToFlow(targetPortScreenPos);
  const newPortYInNode = estimateNewNodePortY(newDef, matchPort);
  // Target is INPUT → new node sits to the LEFT, its output port at right edge.
  // Target is OUTPUT → new node sits to the RIGHT, its input port at left edge.
  if (snap.kind === 'input') {
    return {
      x: targetFlow.x - SNAP_GAP_FLOW - SNAP_NEW_NODE_WIDTH,
      y: targetFlow.y - newPortYInNode,
    };
  }
  return {
    x: targetFlow.x + SNAP_GAP_FLOW,
    y: targetFlow.y - newPortYInNode,
  };
}

/** Look up a port's screen-space bounding rect via React Flow's DOM
 *  conventions. Returns the centre of the rect, or null if the handle isn't
 *  in the DOM yet. Mirrors `findNearestCompatibleHandle`'s query. */
function getPortScreenCentre(
  nodeId: string,
  portId: string,
  kind: 'input' | 'output',
  category: 'flow' | 'value',
): { x: number; y: number } | null {
  const nodeEl = document.querySelector(`[data-id="${nodeId}"]`);
  if (!nodeEl) return null;
  const handleId = `${kind}_${category}_${portId}`;
  const handleEl = nodeEl.querySelector(`[data-handleid="${handleId}"]`) as HTMLElement | null;
  if (!handleEl) return null;
  const r = handleEl.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** Does the node definition have at least one static port compatible with the
 *  connection origin? Used for menu inclusion. Dynamic-only ports aren't a
 *  selection criterion — a node still appears if its static port set has a
 *  match (Switch passes via its `default`/`check`/`value` static ports). */
function nodeHasCompatiblePort(def: NodeTypeDef, origin: ConnectionOrigin): boolean {
  return def.ports.some(p =>
    portsCompatible(origin.category, origin.kind, origin.dataType, origin.isArray, origin.arrayCapable, p, origin.compositeCapable),
  );
}

/** Pick the best compatible port on the new node for auto-connect. Prefers
 *  exact dataType match, then `'any'` matches; isArray must always match.
 *  When `resolvedConfig` is provided, uses effective ports (handles config-
 *  dependent ports like GetModelAttribute's r/g/b vs value). */
function pickCompatiblePort(
  def: NodeTypeDef,
  origin: ConnectionOrigin,
  resolvedConfig?: Record<string, unknown>,
): PortDef | null {
  let candidates: PortDef[];
  if (resolvedConfig) {
    const eff = getEffectivePorts(def.type, resolvedConfig);
    candidates = [...eff.inputs, ...eff.outputs].filter(p =>
      portsCompatible(origin.category, origin.kind, origin.dataType, origin.isArray, origin.arrayCapable, p, origin.compositeCapable),
    );
  } else {
    candidates = def.ports.filter(p =>
      portsCompatible(origin.category, origin.kind, origin.dataType, origin.isArray, origin.arrayCapable, p, origin.compositeCapable),
    );
  }
  if (candidates.length === 0) return null;
  if (origin.category === 'flow') return candidates[0] ?? null;
  const exact = candidates.find(p => p.dataType === origin.dataType);
  if (exact) return exact;
  return candidates[0] ?? null;
}

const HIDDEN_FROM_DROP_MENU = new Set(['macro', 'macroInput', 'macroOutput']);

/** Screen-space radius for snapping a panel-drag drop onto a nearby canvas
 *  port. Matches xyflow's default `connectionRadius` so the snap distance is
 *  consistent with how the user already perceives "near a port" when
 *  connecting links. */
const PANEL_DRAG_SNAP_RADIUS_PX = 20;

// ---------------------------------------------------------------------------
// Conversion helpers
// ---------------------------------------------------------------------------

function toRFNodes(graphNodes: GraphNode[]): Node[] {
  // Defensive parentId scrub: groups are free-floating area markers, not
  // parents. The LOAD_MODEL migration normally handles this, but if any
  // legacy `data.parentId` slips through (e.g., from a state set BEFORE
  // the migration ran), strip it here too. Position is already absolute
  // post-migration; this is purely a data-hygiene step.
  return graphNodes.map(n => {
    const d = n.data as Record<string, unknown>;
    const cleanData = ('parentId' in d)
      ? (() => { const c = { ...d }; delete c.parentId; return c as GraphNode['data']; })()
      : n.data;
    const rfNode: Node = {
      id: n.id,
      type: n.type === 'groupNode' ? 'groupNode' : n.type === 'commentNode' ? 'commentNode' : n.type === 'rerouteNode' ? 'rerouteNode' : 'caNode',
      position: n.position,
      data: cleanData,
    };
    if (n.type === 'groupNode') {
      rfNode.style = { width: (d.width as number) || 300, height: (d.height as number) || 200 };
      rfNode.zIndex = -1;
      // dragHandle restricts node-drag initiation to the group's header strip.
      // LMB-down on the body falls through to a capture-phase handler in
      // GraphEditor that either selects the group (no movement) or
      // re-dispatches to the pane for box-select (movement past threshold) —
      // so users can box-select inner nodes without grabbing the group.
      rfNode.dragHandle = '[data-drag-handle="true"]';
    } else if (n.type === 'commentNode') {
      rfNode.style = { width: (d.width as number) || 200, height: (d.height as number) || 80 };
    }
    // Reroutes are normal draggable nodes — they move individually AND as part of
    // a multi-selection. The press-and-hold gesture (below) is only for CREATING
    // a reroute on a wire, not for moving an existing one.
    return rfNode;
  });
}

function toRFEdges(graphEdges: GraphEdge[]): Edge[] {
  return graphEdges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    style: { stroke: e.sourceHandle.includes('flow') ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
  }));
}

/** HOVER HIGHLIGHT — where in the node's SCREEN box the cursor is, as
 *  `(clientX - left) / width`. React Flow's `onNodeMouseMove` fires on the node
 *  WRAPPER, so `currentTarget` is the node's own box and the ratio is
 *  zoom-independent (both terms are screen px). ⚠ ONE layout read per move, and
 *  the caller writes the DOM only when the resulting ZONE changes — so a hover
 *  can never force a layout in the same frame it read one. */
function ratioWithin(event: React.MouseEvent): number {
  const el = event.currentTarget as HTMLElement | null;
  if (!el || typeof el.getBoundingClientRect !== 'function') return 0.5;
  const r = el.getBoundingClientRect();
  if (!(r.width > 0)) return 0.5;
  return (event.clientX - r.left) / r.width;
}

function toGraphNodes(rfNodes: Node[]): GraphNode[] {
  return rfNodes.map(n => {
    const nAny = n as { width?: number; height?: number; measured?: { width?: number; height?: number } };
    const rawStyle = n.style as Record<string, number> | undefined;
    // NodeResizer updates n.measured / n.width, NOT n.style — so read those first, fall back to style.
    const mW = nAny.measured?.width ?? nAny.width ?? rawStyle?.width;
    const mH = nAny.measured?.height ?? nAny.height ?? rawStyle?.height;
    const needsSize = n.type === 'groupNode' || n.type === 'commentNode';
    return {
      id: n.id,
      type: n.type ?? 'caNode',
      position: n.position,
      data: {
        ...(n.data as GraphNode['data']),
        ...(needsSize && mW != null ? { width: mW } : {}),
        ...(needsSize && mH != null ? { height: mH } : {}),
      },
    };
  });
}

function toGraphEdges(rfEdges: Edge[]): GraphEdge[] {
  return rfEdges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? '',
    targetHandle: e.targetHandle ?? '',
  }));
}

/** Approximate rendered dimensions for a node. Used by the group-drag intercept
 *  to decide which nodes are inside a group's rectangle at drag-start. Mirrors
 *  the fallbacks used elsewhere (NODE_W/H, collapsedH, groupNode/commentNode
 *  style). */
function nodeSize(n: Node): { w: number; h: number } {
  const nAny = n as { width?: number; height?: number; measured?: { width?: number; height?: number } };
  const style = n.style as Record<string, number> | undefined;
  const data = n.data as Record<string, unknown> | undefined;
  const isCollapsed = !!data?.isCollapsed;
  const w = nAny.measured?.width
    ?? nAny.width
    ?? (n.type === 'groupNode' || n.type === 'commentNode' ? (style?.width ?? 200) : n.type === 'rerouteNode' ? 16 : 200);
  const h = nAny.measured?.height
    ?? nAny.height
    ?? (n.type === 'groupNode'
      ? (style?.height ?? 200)
      : n.type === 'commentNode'
        ? (style?.height ?? 80)
        : n.type === 'rerouteNode' ? 16
        : isCollapsed ? 32 : 100);
  return { w, h };
}

/** A React Flow node as the plain box the DOM-free helpers speak in — the ONE
 *  bridge between the editor's `Node` and `rectContainsCentre` / the layout. */
function layoutRectOf(n: Node): { x: number; y: number; w: number; h: number } {
  const { w, h } = nodeSize(n);
  return { x: n.position.x, y: n.position.y, w, h };
}

// ---------------------------------------------------------------------------
// Organize (auto-layout) — see `autoLayout.ts` and docs/PLAN_AUTO_ORGANIZE.md
// ---------------------------------------------------------------------------

/** Which kind of thing the layout sees. `comment` / `group` are translated by
 *  the anchor delta only in P1/P2 (P3 gives them the super-node treatment). */
function layoutKindOf(n: Node): LayoutNodeIn['kind'] {
  if (n.type === 'groupNode') return 'group';
  if (n.type === 'commentNode') return 'comment';
  if (n.type === 'rerouteNode') return 'reroute';
  return 'node';
}

/** Root ORDERING only (§4.4). The root SET is structural — "no incoming flow
 *  edge" — so a node type missing from this table costs an odd vertical order
 *  and never correctness. The ids are the declared `category: 'event'` types
 *  that have no flow INPUT; `stopEvent` is deliberately absent (it HAS a flow
 *  input, so it is never a root), and the two periodic ids are `gridPeriodic` /
 *  `agentPeriodic` — the plan named them `gridPeriodicEvent` /
 *  `agentPeriodicEvent`, which do not exist in the registry. */
const ORGANIZE_ROOT_RANK: Readonly<Record<string, number>> = {
  step: 0, initEvent: 1, gridInit: 2, behaviourStep: 3, divisionEvent: 4,
  agentInit: 5, experiment: 6, inputColor: 7, agentInputMapping: 8,
  outputMapping: 9, agentOutputMapping: 10, periodicStep: 11,
  gridPeriodic: 12, agentPeriodic: 13,
};

const ORGANIZE_STYLE_TITLE: Readonly<Record<OrganizeStyle, string>> = {
  tidy: 'Keep your columns: align them, straighten the flow chains, remove overlaps and snap to the grid. One Ctrl+Z restores every position.',
  compact: 'Lay the graph out from scratch, tightly packed. One Ctrl+Z restores every position.',
  expanded: 'Lay the graph out from scratch with roomy spacing — readable at low zoom. One Ctrl+Z restores every position.',
};
const ORGANIZE_STYLE_LABEL: Readonly<Record<OrganizeStyle, string>> = {
  tidy: 'Tidy', compact: 'Compact', expanded: 'Expanded',
};
const ORGANIZE_STYLES: readonly OrganizeStyle[] = ['tidy', 'compact', 'expanded'];

// ---------------------------------------------------------------------------
// Ctrl-drag alignment guides (PowerPoint-style). While Ctrl/Cmd is held during
// a node drag, the moving node(s) snap so their left/center/right edges and
// top/center/bottom edges line up with nearby nodes, and dashed guide lines
// surface the match. Snap distance is a screen-pixel threshold (converted to
// flow units via the live zoom) so it feels constant at any zoom.
// ---------------------------------------------------------------------------

const ALIGN_SNAP_PX = 6;

/** SVG overlay drawing the active alignment guides. Subscribes to the live
 *  viewport transform so it isolates pan/zoom re-renders to itself (rather than
 *  re-rendering the whole GraphEditor). Flow → container-pixel mapping mirrors
 *  React Flow's own viewport transform (`flow * zoom + translate`). */
function AlignmentGuidesOverlay({ guides }: { guides: AlignGuides | null }) {
  const transform = useStore(s => s.transform);
  if (!guides) return null;
  const [tx, ty, zoom] = transform;
  const X = (fx: number) => fx * zoom + tx;
  const Y = (fy: number) => fy * zoom + ty;
  return (
    <svg
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 4, overflow: 'visible' }}
    >
      {guides.vx && (
        <line
          x1={X(guides.vx.x)} y1={Y(guides.vx.y0)} x2={X(guides.vx.x)} y2={Y(guides.vx.y1)}
          stroke="var(--color-accent)" strokeWidth={1} strokeDasharray="4 3"
        />
      )}
      {guides.hy && (
        <line
          x1={X(guides.hy.x0)} y1={Y(guides.hy.y)} x2={X(guides.hy.x1)} y2={Y(guides.hy.y)}
          stroke="var(--color-accent)" strokeWidth={1} strokeDasharray="4 3"
        />
      )}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// RULE TRACE (P4) — one recorded (LOWERED) id, resolved onto the open scope.
// ---------------------------------------------------------------------------

interface ResolvedTraceRecord {
  /** The node of the OPEN SCOPE this record lights (the record's own node, or
   *  the macro-instance node that contains it). */
  nodeId: string;
  /** The USER port the record stands for, when the lowering knows it. */
  portId?: string;
  /** Which component of a composite port, for a vector / colour lowering. */
  component?: string;
  /** How deep the record's own node lives, in macro INSTANCES. Equal to the
   *  scope depth ⇒ the record IS this node's; deeper ⇒ it rolled up. */
  depth: number;
  /** The record's own node id (inside the macro def when `depth` is deeper) —
   *  the key into the def's `macroOutput` bridge. */
  innerNodeId: string;
}

/** May this node type carry a breakpoint? Excluded: the editor-only relays and
 *  annotations (no `NodeTypeDef` at all — comments, groups, reroutes) and the
 *  macro INTERFACE boundary nodes, which emit no code to stop at. */
function canBreakpointNodeType(nodeType: string): boolean {
  if (nodeType === 'macroInput' || nodeType === 'macroOutput') return false;
  return !!getNodeDef(nodeType);
}

// ---------------------------------------------------------------------------
// Context menu types
// ---------------------------------------------------------------------------

interface ContextMenuState {
  x: number;
  y: number;
  flowX: number;
  flowY: number;
  target:
    | { type: 'pane' }
    | { type: 'node'; nodeId: string; nodeType: string; isMacro: boolean; isGroup: boolean }
    | { type: 'selection'; nodeIds: string[] }
    | { type: 'connection-drop'; origin: ConnectionOrigin }
    // LINK SPLICE — press-and-hold on a wire. `origin` is the SPLIT edge's own
    // SOURCE output, so the whole connection-drop machinery (item list, the
    // Reroute entry, the compatibility filter, the search/keyboard UI) applies
    // unchanged; `edgeId` is the extra context the commit path consults to also
    // remove the original wire and re-attach its consumer.
    | { type: 'link-splice'; origin: ConnectionOrigin; edgeId: string }
    | { type: 'model-element-drop'; element: ModelElementDragPayload; snapToPort?: ConnectionOrigin }
    // DUPLICATE CHOICE — Ctrl+D (or the selection menu's Duplicate) on a
    // selection that holds at least one macro instance. A macro copy can be
    // LINKED (same MacroDef, edits mirror) or INDEPENDENT (its own def), and
    // a shortcut cannot carry that choice, so the graph asks with a two-button
    // popover at the cursor. `nodeIds` pins the selection the gesture was made
    // on, so the answer duplicates exactly what was selected when it was asked.
    | { type: 'duplicate-choice'; nodeIds: string[]; macroCount: number };
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

const NO_NODES: GraphNode[] = [], NO_EDGES: GraphEdge[] = [];
/** What the canvas shows in a scope: nothing behind a diagram, undefined for a lost macro. */
function shownGraphOf(model: CAModel, scopeId: string, graph: ActiveGraphKind): { nodes: GraphNode[]; edges: GraphEdge[] } | undefined {
  if (diagramOfScope(scopeId)) return { nodes: NO_NODES, edges: NO_EDGES };
  if (scopeId !== 'root') return model.macroDefs?.find(m => m.id === scopeId);
  if (graph === 'agents') return { nodes: model.agentGraphNodes ?? NO_NODES, edges: model.agentGraphEdges ?? NO_EDGES };
  if (graph === 'overseer') return { nodes: model.overseerGraphNodes ?? NO_NODES, edges: model.overseerGraphEdges ?? NO_EDGES };
  return { nodes: model.graphNodes, edges: model.graphEdges };
}

export function GraphEditorInner() {
  const { model, modelVersion, setGraph, setAgentGraph, setOverseerGraph, addMacro, importMacro, importMacroBundle, updateMacro, removeMacro, pruneMacroInstanceEdges, getModel, editModel, restoreModel } = useModel();
  // Bond-Graph Agents: which rule graph is shown (Cells vs Agents). Seeded from
  // the persisted snapshot (GraphEditor unmounts on a Simulator round-trip), and
  // clamped to 'cells' if the Agents topology is off. The graph-swap effect +
  // scheduleSync fork on this; the sub-tab strip sets it. The graphState global
  // mirror drives the palette / quick-add gating + the 'Agent Attributes' label.
  const agentsTopo = !!model.topologyMode?.agents;
  const gridCellsTopo = model.topologyMode?.gridCells !== false;
  // Overseer: the third graph exists only while the feature is enabled — with it
  // off there is NO pill, NO graph, no sign of the feature in the editor.
  const overseerOn = !!model.overseerConfig?.enabled;
  const [activeGraph, setActiveGraphState] = useState<ActiveGraphKind>(() => {
    // Agents-only model (Grid Cells disabled) → there is no Cells graph, so show
    // the Agents graph (the Cells pill is elided; defaulting to 'cells' would show
    // an empty CA-grid canvas + demand a Generation Step that the model can't use).
    const saved = modelerUiState.activeGraph;
    if (overseerOn && saved === 'overseer') return 'overseer';
    if (agentsTopo && !gridCellsTopo) return 'agents';
    return (agentsTopo && saved === 'agents') ? 'agents' : 'cells';
  });
  // Keep the module global + the persisted snapshot in lockstep with local state
  // (the palette + Attributes panel read the global without prop-drilling).
  useEffect(() => {
    setActiveGraphKind(activeGraph);
    modelerUiState.activeGraph = activeGraph;
  }, [activeGraph]);
  // scheduleSync / writeShownGraph read the active graph via a ref so a root-scope
  // edit routes to SET_GRAPH (cells) vs SET_AGENT_GRAPH (agents) at fire time.
  const activeGraphRef = useRef(activeGraph);
  useEffect(() => { activeGraphRef.current = activeGraph; }, [activeGraph]);
  const initialGraph = (activeGraph === 'agents')
    ? { nodes: model.agentGraphNodes ?? [], edges: model.agentGraphEdges ?? [] }
    : (activeGraph === 'overseer')
      ? { nodes: model.overseerGraphNodes ?? [], edges: model.overseerGraphEdges ?? [] }
      : { nodes: model.graphNodes, edges: model.graphEdges };
  const [nodes, setNodes, onNodesChange] = useNodesState(toRFNodes(initialGraph.nodes));
  const [edges, setEdges, onEdgesChange] = useEdgesState(toRFEdges(initialGraph.edges));
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // Pending bulk-delete waiting for user confirmation. We close the context
  // menu first (UX), then surface a custom ConfirmDialog instead of blocking
  // the page with the browser's native `confirm`. onConfirm performs the
  // real deletion using the captured node-id list.
  const [pendingMultiDelete, setPendingMultiDelete] = useState<string[] | null>(null);

  // In-app name-entry dialog (replaces native window.prompt). A handler opens it
  // via promptName(...) and awaits the entered name; null means cancelled.
  const [namePrompt, setNamePrompt] = useState<
    | null
    | {
        title: string;
        fieldLabel?: string;
        initialValue: string;
        placeholder?: string;
        confirmLabel?: string;
        allowEmpty: boolean;
        x: number;
        y: number;
        resolve: (value: string | null) => void;
      }
  >(null);

  const promptName = useCallback(
    (opts: {
      title: string;
      fieldLabel?: string;
      initialValue: string;
      placeholder?: string;
      confirmLabel?: string;
      allowEmpty?: boolean;
      x: number;
      y: number;
    }) =>
      new Promise<string | null>(resolve => {
        setNamePrompt({ ...opts, allowEmpty: opts.allowEmpty ?? false, resolve });
      }),
    [],
  );
  // Seed from the module-level saved scope so a Modeler → Simulator → Modeler
  // round-trip leaves the user inside the macro they were editing (instead of
  // resetting back to root). Defaults to ['root'] on first-ever mount.
  const [currentScope, setCurrentScope] = useState<string[]>(() => savedCurrentScope.slice());
  // Seed from the persisted module globals so the toggles survive modeler
  // remounts (tab switches) AND page reloads (graphState write-through).
  const [showGrid, setShowGrid] = useState(showGridGlobal);
  const [snapEnabled, setSnapEnabled] = useState(snapEnabledGlobal);
  // The last Organize style, seeded from the persisted view-settings block (the
  // editor unmounts on every Modeler ↔ Simulator switch). It is what the bare
  // `O` shortcut applies; picking a leaf from the submenu updates both.
  const [organizeStyleState, setOrganizeStyleState] = useState<OrganizeStyle>(organizeStyleGlobal);
  const [portLabelsVisible, setPortLabelsVisible] = useState(showPortLabelsGlobal);
  // Theme-reactive canvas colors (Background grid + MiniMap). Defaults match
  // the Blender values so they're correct even before the tokens resolve.
  const [
    gridColor = '#1a2538',
    minimapBg = '#0d1117',
    minimapNode = '#2d4059',
    minimapNodeGroup = 'rgba(45, 64, 89, 0.5)',
    minimapViewport = 'rgba(230, 230, 230, 0.90)',
  ] = useThemeTokens(CANVAS_TOKENS);
  /** MiniMap fill per node — the node's REAL canvas color, faded (see the
   *  MINIMAP_* block above). Memoised: React Flow calls this once per node per
   *  minimap render, and the theme tokens are the only inputs. */
  const minimapNodeColor = useCallback((n: Node) => {
    const d = (n.data ?? {}) as Record<string, unknown>;
    switch (n.type) {
      case 'groupNode':
        return fadeColor((d.groupColor as string) || MINIMAP_GROUP_DEFAULT, MINIMAP_ALPHA_GROUP, minimapNodeGroup);
      case 'commentNode':
        return fadeColor((d.color as string) || MINIMAP_COMMENT_DEFAULT, MINIMAP_ALPHA_COMMENT, minimapNode);
      case 'rerouteNode':
        return fadeColor(
          d.portCategory === 'flow'
            ? MINIMAP_REROUTE_FLOW
            : d.dataType === 'neighborIndex' ? MINIMAP_REROUTE_NI : MINIMAP_REROUTE_VALUE,
          MINIMAP_ALPHA_NODE, minimapNode,
        );
      default:
        return fadeColor(getNodeDef(d.nodeType as string)?.color, MINIMAP_ALPHA_NODE, minimapNode);
    }
  }, [minimapNode, minimapNodeGroup]);
  const rfInstance = useRef<ReactFlowInstance | null>(null);
  // Wrapper around <ReactFlow/> — used by the RMB-pass-through-edges effect
  // below to delegate right-button pointerdowns from edges to the pane.
  const editorWrapperRef = useRef<HTMLDivElement>(null);


  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const { deleteElements, getNodes, updateNodeData, getInternalNode, getViewport, setCenter } = useReactFlow();
  // Nudged after a MORPH: the two formula twins keep the very same handle ids,
  // so CaNode's port-signature effect would not fire on its own.
  const updateNodeInternals = useUpdateNodeInternals();
  const rfStore = useStoreApi();

  // Ref for paste position (flow coords of last right-click or viewport center for Ctrl+V)
  const pasteFlowPos = useRef<{ x: number; y: number } | null>(null);
  // Live cursor in flow coords — populated by mousemove on the pane, used as fallback paste anchor for Ctrl+V
  const lastFlowMousePos = useRef<{ x: number; y: number } | null>(null);
  // Last cursor SCREEN position over the pane — used to place the Spacebar
  // quick-add menu at the cursor (flow pos alone can't position the popup).
  const lastClientMousePos = useRef<{ x: number; y: number } | null>(null);

  // Refs for debounced sync
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The shown graph as the editor and the model last AGREED on it (loaded from
  // the model, or written back to it), plus every array this editor wrote: a
  // model graph that is not one of those was changed by the reducer.
  const syncedNodesRef = useRef(initialGraph.nodes);
  const syncedEdgesRef = useRef(initialGraph.edges);
  const ownWritesRef = useRef(new WeakSet<GraphNode[] | GraphEdge[]>());
  const noteWriteBack = useCallback((gn: GraphNode[], ge: GraphEdge[]) => {
    syncedNodesRef.current = gn;
    syncedEdgesRef.current = ge;
    ownWritesRef.current.add(gn).add(ge);
  }, []);
  // Latest-ref for the model — the connection-drag callbacks resolve a port's
  // config-derived COMPOSITE type (a picked vector attribute / variable) and must
  // not close over a stale model. Assigned during render, before any handler runs.
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);

  // Group drag state: captured on onNodeDragStart, applied per-tick inside
  // handleNodesChange. Membership is frozen at drag-start so dragging a group
  // translates exactly the set of nodes that were inside its rectangle when
  // the drag began — moving over other nodes mid-drag doesn't capture them.
  const groupDragRef = useRef<{
    groupId: string;
    startPos: { x: number; y: number };
    snapAccum: { x: number; y: number };
    members: Array<{ id: string; startX: number; startY: number }>;
  } | null>(null);

  // Ctrl-held alignment snapping. `ctrlHeldRef` tracks the modifier during a
  // drag (the mouse-move events React Flow hands us don't carry modifier
  // state, so we read it from a document-level key listener). `alignGuides`
  // drives the dashed overlay; `alignGuidesRef` mirrors it so the per-tick
  // `handleNodesChange` can diff without a stale-closure read.
  const ctrlHeldRef = useRef(false);
  const [alignGuides, setAlignGuides] = useState<AlignGuides | null>(null);
  const alignGuidesRef = useRef<AlignGuides | null>(null);
  const clearAlignGuides = useCallback(() => {
    if (alignGuidesRef.current) {
      alignGuidesRef.current = null;
      setAlignGuides(null);
    }
  }, []);

  // Track Ctrl/Cmd during drags (and clear guides the moment it's released or
  // the window loses focus). Capture phase + window scope so it sees the key
  // regardless of focus target. ctrlKey/metaKey covers Windows/Linux + Mac.
  useEffect(() => {
    const sync = (e: KeyboardEvent) => {
      const held = e.ctrlKey || e.metaKey;
      ctrlHeldRef.current = held;
      if (!held) clearAlignGuides();
    };
    const reset = () => { ctrlHeldRef.current = false; clearAlignGuides(); };
    // Safety net: a drag that aborts without a `dragging:false` tick or an
    // onNodeDragStop (node deleted mid-drag, multitouch cancel) would otherwise
    // leave guides on screen until the next Ctrl release. Any pointer release
    // clears them (a no-op when none are showing).
    const onUp = () => clearAlignGuides();
    window.addEventListener('keydown', sync, true);
    window.addEventListener('keyup', sync, true);
    window.addEventListener('blur', reset);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      window.removeEventListener('keydown', sync, true);
      window.removeEventListener('keyup', sync, true);
      window.removeEventListener('blur', reset);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [clearAlignGuides]);

  // Snapshot of the currently selected node ids, captured on RMB mousedown in
  // the capture phase BEFORE React Flow's internal handlers can collapse a
  // multi-selection. Read by onNodeContextMenu / openContextMenu to keep the
  // "Selection (N)" context menu and outline consistent.
  const preSelectionRef = useRef<string[]>([]);

  // Box-select modifier state. Plain LMB-drag on the pane runs React Flow's
  // default "replace selection with intersected nodes" behavior. When the
  // user starts the drag with Shift or Ctrl held, `handleNodesChange`
  // intercepts the per-tick select changes so the final selection is
  // pre ∪ box (Shift = add) or pre \ box (Ctrl = remove). Captured on the
  // capture-phase pointerdown listener so React Flow's own handlers can't
  // observe the modifier and steer behavior themselves.
  const boxSelectModeRef = useRef<'replace' | 'add' | 'remove'>('replace');
  const boxSelectActiveRef = useRef(false);
  const preBoxSelectionRef = useRef<Set<string>>(new Set());

  // True while LMB is held after pressing on the pane (a potential box-select
  // drag). Used by `handleEdgesChange` to drop edge `select` changes so the
  // box-select doesn't auto-highlight edges connected to the boxed nodes —
  // an edge has two endpoints, so "is the edge selected when only one end is"
  // has no good answer. Box-select is nodes-only; edges respond only to
  // direct edge interactions (click, double-click).
  const paneBoxDragRef = useRef(false);
  // Set true when a box-select was initiated INSIDE a group's body (our
  // capture-phase handler re-dispatches the pointerdown to the pane).
  // handleNodesChange uses this to strip groupNode selects from the box —
  // user clearly intended to box-select inner nodes, not the surrounding
  // group(s). A box-select that starts on the empty pane keeps the default
  // behaviour: groups intersecting the rect are selected normally.
  const boxFromGroupRef = useRef(false);
  // Client-coord bounds of an in-progress native pane box-select. Lets
  // handleNodesChange re-verify each box-(de)selected node's real on-screen
  // rect against the box and drop "phantom" selects that React Flow's
  // getNodesInside force-includes for nodes whose handle bounds aren't measured
  // yet (forceInitialRender) — e.g. nodes re-created by a model sync after a
  // group drag, which a position-only change never re-measures.
  const paneBoxRectRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  // Perf: maintain a graph-level map of connected input handles per node so each CaNode can
  // subscribe once via useSyncExternalStore instead of scanning all edges on every store event.
  // useLayoutEffect runs before paint so CaNodes reading the map never observe a stale frame.
  // We also recompute connection-kind hazards (e.g. list-position int wired into a NeighborIndex
  // port) here, hence the [nodes, edges] deps — recomputing on drag is wasted work but the
  // diff-aware setConnectionHazards skips downstream re-renders when the hazard map is unchanged.
  useLayoutEffect(() => {
    setConnectedHandlesFromEdges(edges);

    const nodeById = new Map<string, typeof nodes[number]>();
    for (const n of nodes) nodeById.set(n.id, n);
    const hazards = new Map<string, readonly string[]>();
    for (const e of edges) {
      if (!e.source || !e.target) continue;
      const srcNode = nodeById.get(e.source);
      const tgtNode = nodeById.get(e.target);
      if (!srcNode || !tgtNode) continue;
      const srcType = (srcNode.data as Record<string, unknown> | undefined)?.nodeType as string | undefined;
      const tgtType = (tgtNode.data as Record<string, unknown> | undefined)?.nodeType as string | undefined;
      if (!srcType || !tgtType) continue;
      const srcParsed = parseHandleId(e.sourceHandle ?? '');
      const tgtParsed = parseHandleId(e.targetHandle ?? '');
      if (!srcParsed || !tgtParsed) continue;
      const hazard = detectEdgeHazard(srcType, srcParsed.portId, tgtType, tgtParsed.portId);
      if (hazard) {
        const list = (hazards.get(e.target) ?? []) as string[];
        list.push(hazard);
        hazards.set(e.target, list);
      }
    }
    setConnectionHazards(hazards);
  }, [edges, nodes]);

  const currentScopeRef = useRef(currentScope);
  useEffect(() => { currentScopeRef.current = currentScope; }, [currentScope]);

  // =========================================================================
  // RULE TRACE (P4) — THE IMPERATIVE HIGHLIGHTER
  // =========================================================================
  // A trace lands up to ~30×/s. Driving the lit path through React Flow's
  // `nodes` / `edges` state would re-render the whole node layer that often —
  // invariant I5 / impact-map Trap 6. So ONE subscriber recomputes three sets
  // and writes a `data-trace` ATTRIBUTE straight onto the DOM; no React state
  // is touched, `setNodes` / `setEdges` are never called, and `CaNode` is never
  // re-rendered by a trace (it subscribes only to the BREAKPOINT set, which is
  // static between user actions).
  //
  // WHY AN ATTRIBUTE AND NOT A CLASS: React Flow rebuilds the wrapper's
  // `className` from `cc([... , { selected, draggable, … }])` on every render,
  // so a class added imperatively is wiped the next time any of those flags
  // flips. Selecting a lit node would drop its glow — permanently, if the run
  // is paused. React writes no unknown attribute. See GraphEditor.module.css
  // for the token list and what each one means.
  //
  // THE FOUR INPUTS that re-light: a new trace, a cursor move, a selection /
  // origin-table change (all three arrive on `subscribeTrace`), and the SCOPE /
  // graph kind the editor is showing (React deps below).

  /** The per-hover view the tooltip reads. A REF, not state — it is replaced on
   *  every trace and a state write here would defeat the whole exercise. */
  const traceViewRef = useRef<TraceGraphView | null>(null);
  const [traceHover, setTraceHover] = useState<TraceHoverTarget | null>(null);
  /** Elements already located, so a trace (or a hover) costs a Map hit rather
   *  than a `querySelector` per marked element. `isConnected` catches a remount.
   *  ⚠ SHARED by the trace highlighter and the HOVER HIGHLIGHT below (the cache
   *  is about the DOM, not about either feature); each keeps its OWN marked-set,
   *  so neither can clear the other's attribute. Scoped to `editorWrapperRef`,
   *  hence per editor instance — which is what makes Live's second mounted
   *  editor safe. */
  const markElsRef = useRef(new Map<string, HTMLElement>());
  /** What currently carries a `data-trace`, so it can be cleared. */
  const traceMarkedRef = useRef<{ nodes: Set<string>; edges: Set<string> }>({ nodes: new Set(), edges: new Set() });
  /** The wire index, rebuilt only when the GRAPH changes (never per trace).
   *  Keyed on the edge array identity + the node COUNT: a node drag replaces the
   *  node array 60×/s but changes neither wiring nor which nodes are reroutes. */
  const traceIndexRef = useRef<{ edges: unknown; nodeCount: number; index: EditorTraceIndex } | null>(null);
  /** loweredId → the node of the OPEN SCOPE it lights (null = not visible here),
   *  keyed by everything that can invalidate it. */
  const traceResolveRef = useRef<{ key: string; map: Map<string, ResolvedTraceRecord | null> }>({ key: '', map: new Map() });
  /** DEV measurement for the perf gate (see `window.__tracePerf`). */
  const tracePerfRef = useRef({ n: 0, total: 0, max: 0 });
  /** A pending re-apply and how many are left. See the MOUNT RACE note in
   *  `applyTraceMarks`. */
  const traceRetryRef = useRef<{ raf: number | null; left: number }>({ raf: null, left: 3 });
  /** A node drag is in flight — the trace tooltip stands down for it. Set from
   *  `onNodeDragStart` / `onNodeDragStop` (which fire for every node, unlike the
   *  group-drag bookkeeping inside them). */
  const nodeDragActiveRef = useRef(false);

  // HOVER HIGHLIGHT — the state, declared HERE (beside the trace's) because the
  // unmount cleanup below clears both features' marks in one pass over the
  // SHARED element cache. The behaviour lives further down, in the
  // § HOVER HIGHLIGHT block.
  /** What currently carries a `data-hover`, so it can be cleared. Kept apart
   *  from `traceMarkedRef` — the two features mark the same elements with
   *  different attributes and must never clear each other. */
  const hoverMarkedRef = useRef<{ nodes: Set<string>; edges: Set<string> }>({ nodes: new Set(), edges: new Set() });
  /** The live gesture. `zone` is the last zone the ratio resolved to (fed back
   *  into `zoneForRatio` for the hysteresis); `lit` says the DWELL has elapsed,
   *  so a later third-switch applies at once. NO React state — a mouse moves
   *  60–120×/s.
   *
   *  `kind` says what `originId` names: a NODE (the thirds, P1) or an EDGE (the
   *  wire hover, I2). `port` / `portNode` mirror the `hoveredPort` channel — the
   *  handle under the cursor, which OVERRIDES the third while it is set (I1).
   *  They are kept even across a `clearHover`, because the channel (not this
   *  ref) owns that state: a stand-down that lifted while the cursor never left
   *  the handle then resumes port-precise instead of falling back to a third the
   *  user is not pointing at. `portNode` is what makes a stale value inert — the
   *  override applies only while it equals `originId`. */
  const hoverStateRef = useRef<{
    originId: string | null;
    kind: 'node' | 'edge';
    zone: HoverZone | null;
    port: string | null;
    portNode: string | null;
    lit: boolean;
    dwell: ReturnType<typeof setTimeout> | null;
  }>({ originId: null, kind: 'node', zone: null, port: null, portNode: null, lit: false, dwell: null });

  /** Every macro INSTANCE in this model → the DEF it instantiates. The trace's
   *  `macroPath` is in INSTANCE ids, the editor's scope stack is in DEF ids —
   *  see the header of `src/trace/traceGraphMap.ts`. Published to the store so
   *  `breakpointLoweredIds` resolves a def-scoped breakpoint the same way. */
  const macroDefIndex = useMemo(() => buildMacroDefIndex([
    model.graphNodes,
    model.agentGraphNodes,
    model.overseerGraphNodes,
    ...(model.macroDefs ?? []).map(d => d.nodes),
  ]), [model]);
  useEffect(() => { setMacroDefIndex(macroDefIndex); }, [macroDefIndex]);
  /** def id → which of the instance's OUTPUT ports carries which inner port. */
  const macroOutputMap = useMemo(() => buildMacroOutputMap(model.macroDefs), [model.macroDefs]);

  const markElFor = useCallback((id: string, kind: 'node' | 'edge'): HTMLElement | null => {
    const key = `${kind}:${id}`;
    const cache = markElsRef.current;
    const hit = cache.get(key);
    if (hit && hit.isConnected) return hit;
    const root = editorWrapperRef.current;
    if (!root) return null;
    const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
    const el = root.querySelector(
      kind === 'node' ? `.react-flow__node[data-id="${esc}"]` : `.react-flow__edge[data-id="${esc}"]`,
    ) as HTMLElement | null;
    if (el) cache.set(key, el); else cache.delete(key);
    return el;
  }, []);

  const applyTraceMarks = useCallback((isRetry = false) => {
    // P7b / F8 — the highlighter's own cost is a DEV probe (`__traceMarkPerf`).
    // `import.meta.env.DEV` is a compile-time constant, so a production build
    // drops both `performance.now()` calls and the accumulator writes.
    const t0 = import.meta.env.DEV ? performance.now() : 0;
    // A fresh (non-retry) invocation restores the retry budget; a retry spends
    // from the one the invocation that scheduled it left behind.
    if (!isRetry) traceRetryRef.current.left = 3;
    const kind: TraceGraphKind | null =
      activeGraph === 'agents' ? 'agents' : activeGraph === 'cells' ? 'cells' : null;
    const entry = kind ? selectedEntry(kind) : null;

    /** node id → the `data-trace` token string it should carry. */
    const nextNodes = new Map<string, string>();
    const nextEdges = new Map<string, string>();
    let view: TraceGraphView | null = null;

    if (entry && kind) {
      const session = getTraceSession();
      // The editor's stack carries a leading 'root' sentinel that names no def.
      const scope = currentScopeRef.current.filter(s => s && s !== 'root');
      const nodesNow = nodesRef.current;
      const edgesNow = edgesRef.current;

      let ix = traceIndexRef.current;
      if (!ix || ix.edges !== edgesNow || ix.nodeCount !== nodesNow.length) {
        ix = { edges: edgesNow, nodeCount: nodesNow.length, index: buildEditorTraceIndex(nodesNow, edgesNow) };
        traceIndexRef.current = ix;
      }
      const index = ix.index;

      const rkey = `${session.originVersion}|${kind}|${scope.join('/')}`;
      if (traceResolveRef.current.key !== rkey) traceResolveRef.current = { key: rkey, map: new Map() };
      const rcache = traceResolveRef.current.map;
      const defOf = (instanceId: string) => macroDefIndex.get(instanceId) ?? instanceId;
      const resolve = (loweredId: string): ResolvedTraceRecord | null => {
        const cached = rcache.get(loweredId);
        if (cached !== undefined) return cached;
        const origin = resolveRecordOrigin(loweredId, kind);
        let out: ResolvedTraceRecord | null = null;
        // A synthesized linked-colour pass has no user node to light at all.
        if (!isLinkedOrigin(origin)) {
          const here = originInEditorScope(origin, scope, defOf);
          if (here.visible) {
            out = {
              nodeId: here.nodeId,
              portId: origin.portId,
              component: origin.component,
              depth: (origin.macroPath ?? []).length,
              innerNodeId: origin.nodeId,
            };
          }
        }
        rcache.set(loweredId, out);
        return out;
      };

      const cursorIdx = cursorEventIndex(entry, session.cursor);
      const end = cursorIdx === null
        ? entry.events.length - 1
        : Math.min(cursorIdx, entry.events.length - 1);

      const viewNodes = new Map<string, TraceNodeView>();
      const flowHit = new Set<string>();
      // THE ROOT NODE ITSELF — now a FALLBACK. Since P7b the trace build emits a
      // real `_tr.f(<rootId>)` (+ its taken DO port) at the head of every root
      // wrapper, so the root is normally flow event 0 like any other node and is
      // lit by the loop above. This is kept for the cases the record cannot
      // cover: a root whose id does not resolve through the origin table (a
      // synthesized linked-mapping colour pass), and any trace produced before
      // the emit landed. It is IDEMPOTENT — `flowCount` is only forced to 1 when
      // no record set it, so the root never double-counts.
      // Only at the top scope: a root cannot live inside a macro.
      const rootNodeId = scope.length === 0 ? traceRootNodeId(entry.root, nodesNow) : null;
      const valueHit = new Set<string>();
      /** `<editorNodeId>:<portId>` — flow ports taken, value ports recorded. */
      const takenPorts = new Set<string>();
      const recordedPorts = new Set<string>();
      const nodeView = (id: string): TraceNodeView => {
        let v = viewNodes.get(id);
        if (!v) { v = { flowCount: 0, taken: [], ports: new Map() }; viewNodes.set(id, v); }
        return v;
      };

      for (let i = 0; i <= end; i++) {
        const ev = entry.events[i]!;
        if (ev[0] === 'q') continue;              // a stubbed host call, not a node
        const r = resolve(ev[1]);
        if (!r) continue;
        const nv = nodeView(r.nodeId);
        if (ev[0] === 'f') { flowHit.add(r.nodeId); nv.flowCount++; continue; }
        if (ev[0] === 'o') {
          // A branch port only means something on the node that OWNS it: a
          // record rolled up to a macro instance names an INNER port.
          if (r.depth === scope.length) {
            if (!nv.taken.includes(ev[2])) nv.taken.push(ev[2]);
            takenPorts.add(`${r.nodeId}:${ev[2]}`);
          }
          continue;
        }
        valueHit.add(r.nodeId);
        const userPort = r.portId ?? ev[2];
        // Which port(s) of the node IN THIS SCOPE does this record name? Its own
        // when the record lives here; one level up, the macro instance's output
        // ports that the def's `macroOutput` bridge maps this inner port onto.
        let keys: readonly string[];
        if (r.depth === scope.length) keys = [userPort];
        else if (r.depth === scope.length + 1) {
          const defId = macroDefIndex.get(r.nodeId);
          keys = (defId ? macroOutputMap.get(defId)?.get(`${r.innerNodeId}:${userPort}`) : undefined) ?? [];
        } else keys = [];
        for (const k of keys) {
          let rec = nv.ports.get(k);
          if (!rec) { rec = {}; nv.ports.set(k, rec); }
          if (r.component) {
            if (!rec.components) rec.components = {};
            rec.components[r.component] = ev[3];
          } else {
            rec.value = ev[3];
          }
          recordedPorts.add(`${r.nodeId}:${k}`);
        }
      }

      if (rootNodeId) {
        flowHit.add(rootNodeId);
        const rv = nodeView(rootNodeId);
        if (rv.flowCount === 0) rv.flowCount = 1;
      }

      // WHAT IS LIT (decision D3). With no cursor: everything with a record —
      // the whole trace. With a cursor at flow event k: every flow node that ran
      // up to k, plus the VALUE CONE of those nodes (a value with a record that
      // nothing executed has consumed yet stays dark — and it matters, because
      // the JS compiler hoists values ABOVE the flow, so nearly every value
      // record precedes the first flow record in the log).
      let litNodes: Set<string>;
      if (cursorIdx === null) {
        litNodes = new Set(viewNodes.keys());
      } else {
        litNodes = new Set(flowHit);
        const cone = valueConeFrom(flowHit, index);
        for (const id of valueHit) if (cone.has(id)) litNodes.add(id);
      }

      let currentId: string | null = null;
      if (cursorIdx !== null) {
        const ev = entry.events[cursorIdx];
        if (ev && ev[0] === 'f') currentId = resolve(ev[1])?.nodeId ?? null;
      }

      for (const id of litNodes) nextNodes.set(id, id === currentId ? 'hit current' : 'hit');

      const valueWireLit = (nodeId: string, portId: string): boolean =>
        litNodes.has(nodeId) && recordedPorts.has(`${nodeId}:${portId}`);

      // REROUTES are editor-only relays with no record of their own: a dot lights
      // when the value (or the flow port) it RELAYS did.
      for (const [rid, o] of index.rerouteOrigin) {
        const lit = o.category === 'value'
          ? valueWireLit(o.nodeId, o.portId)
          : takenPorts.has(`${o.nodeId}:${o.portId}`);
        if (lit && !nextNodes.has(rid)) nextNodes.set(rid, 'hit');
      }

      for (const e of edgesNow) {
        const o = index.edgeOrigin.get(e.id);
        if (!o) continue;
        if (o.category === 'value') {
          if (valueWireLit(o.nodeId, o.portId)) nextEdges.set(e.id, 'value');
        } else if (takenPorts.has(`${o.nodeId}:${o.portId}`) || o.nodeId === rootNodeId) {
          // A taken branch whose body has not been reached yet stays dark — that
          // is what makes `]` walk the chain one wire at a time.
          const targets = index.edgeTargets.get(e.id) ?? [];
          if (targets.some(t => flowHit.has(t))) nextEdges.set(e.id, 'flow');
        }
      }

      // `dark` = in this graph, no record in THIS trace. Written for the DOM
      // signal only; the plan is explicit that the trace ADDS light and never
      // greys the rest, so the token carries no visual style.
      for (const n of nodesNow) {
        if (nextNodes.has(n.id) || index.reroutes.has(n.id)) continue;
        const t = (n.data as { nodeType?: string } | undefined)?.nodeType;
        // Comments / groups have no def; the macro INTERFACE nodes emit no code.
        if (!t || t === 'macroInput' || t === 'macroOutput' || !getNodeDef(t)) continue;
        nextNodes.set(n.id, 'dark');
      }

      view = {
        gen: entry.gen,
        approximate: entry.approximate,
        nodes: viewNodes,
        edgeOrigin: index.edgeOrigin,
        valueInputOrigin: index.valueInputOrigin,
      };
    }

    traceViewRef.current = view;

    // --- write the DOM ---------------------------------------------------
    const marked = traceMarkedRef.current;
    for (const id of marked.nodes) if (!nextNodes.has(id)) markElFor(id, 'node')?.removeAttribute('data-trace');
    for (const id of marked.edges) if (!nextEdges.has(id)) markElFor(id, 'edge')?.removeAttribute('data-trace');
    // Applied UNCONDITIONALLY for every current member rather than only for the
    // diff's additions: React Flow can remount an element (which drops the
    // attribute) without the set changing, and `setAttribute` on an unchanged
    // value is free.
    let missing = 0;
    for (const [id, tok] of nextNodes) {
      const el = markElFor(id, 'node');
      if (!el) { missing++; continue; }
      if (el.getAttribute('data-trace') !== tok) el.setAttribute('data-trace', tok);
    }
    for (const [id, tok] of nextEdges) {
      const el = markElFor(id, 'edge');
      if (!el) { missing++; continue; }
      if (el.getAttribute('data-trace') !== tok) el.setAttribute('data-trace', tok);
    }
    traceMarkedRef.current = { nodes: new Set(nextNodes.keys()), edges: new Set(nextEdges.keys()) };

    // ⚠ THE MOUNT RACE, and it is not theoretical — it was the one real defect
    // the live run surfaced. Entering a macro is TWO passive effects in one
    // flush: this one (declared earlier, so it runs FIRST and sees `currentScope`
    // already changed) and the scope effect that actually calls `setNodes`. So
    // the marks for the new scope are computed correctly and written to elements
    // that do not exist yet, and while the simulation is PAUSED no further trace
    // ever arrives to write them again — the inner path stayed dark until the
    // user stepped. One rAF (bounded, so a genuinely absent id cannot spin)
    // closes it, and it covers a React Flow remount for free.
    const retry = traceRetryRef.current;
    if (missing > 0 && retry.raf === null && retry.left > 0) {
      retry.left--;
      retry.raf = requestAnimationFrame(() => {
        traceRetryRef.current.raf = null;
        applyTraceMarksRef.current(true);
      });
    }

    if (import.meta.env.DEV) {
      const dt = performance.now() - t0;
      const p = tracePerfRef.current;
      p.n++; p.total += dt; if (dt > p.max) p.max = dt;
    }
  }, [activeGraph, macroDefIndex, macroOutputMap, markElFor]);

  const applyTraceMarksRef = useRef(applyTraceMarks);
  applyTraceMarksRef.current = applyTraceMarks;

  // ONE subscription to BOTH channels — a new trace, a cursor step, a pinned
  // selection and an origin-table swap all re-light.
  useEffect(() => {
    applyTraceMarks();
    return subscribeTrace(applyTraceMarks);
  }, [applyTraceMarks, currentScope]);

  // The GRAPH changed under a live trace (a node added, a wire drawn): re-light
  // without re-subscribing. Deliberately NOT keyed on the node array identity —
  // that is replaced on every drag tick and nothing about the marks moves.
  useEffect(() => { applyTraceMarksRef.current(); }, [nodes.length, edges]);

  // Leave no mark behind: the editor unmounts on every Modeler → Simulator tab
  // switch, and React Flow would otherwise reuse a marked element.
  useEffect(() => () => {
    const retry = traceRetryRef.current;
    if (retry.raf !== null) { cancelAnimationFrame(retry.raf); retry.raf = null; }
    // The element cache is SHARED with the hover highlighter, so one pass drops
    // every imperative mark this editor ever wrote — a React Flow remount would
    // otherwise reuse a marked element.
    for (const el of markElsRef.current.values()) {
      if (!el.isConnected) continue;
      el.removeAttribute('data-trace');
      el.removeAttribute('data-hover');
      el.style.removeProperty('--hover-c');
      el.style.removeProperty('--hover-c-soft');
    }
    markElsRef.current.clear();
    traceMarkedRef.current = { nodes: new Set(), edges: new Set() };
    hoverMarkedRef.current = { nodes: new Set(), edges: new Set() };
    if (hoverStateRef.current.dwell !== null) clearTimeout(hoverStateRef.current.dwell);
    hoverStateRef.current = {
      originId: null, kind: 'node', zone: null, port: null, portNode: null, lit: false, dwell: null,
    };
    // The hovered-PORT channel is a MODULE GLOBAL and outlives this editor, so a
    // Modeler → Simulator → Modeler round-trip would otherwise come back holding
    // a handle of a node that no longer exists.
    setHoveredPort(null);
    traceViewRef.current = null;
  }, []);

  // DEV hooks: the marks live in the DOM and the view in a ref, so a probe has
  // no other way in (the `__getOpenMacroScope` precedent).
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const w = window as unknown as Record<string, unknown>;
    w.__traceMarks = () => ({
      nodes: [...traceMarkedRef.current.nodes].map(id => ({ id, tok: markElFor(id, 'node')?.getAttribute('data-trace') ?? null })),
      edges: [...traceMarkedRef.current.edges].map(id => ({ id, tok: markElFor(id, 'edge')?.getAttribute('data-trace') ?? null })),
    });
    w.__traceView = () => {
      const v = traceViewRef.current;
      return v && {
        gen: v.gen,
        approximate: v.approximate,
        nodes: [...v.nodes].map(([id, nv]) => ({
          id, flowCount: nv.flowCount, taken: nv.taken, ports: [...nv.ports].map(([p, r]) => [p, r]),
        })),
      };
    };
    w.__tracePerf = (reset?: boolean) => {
      const p = tracePerfRef.current;
      const out = { n: p.n, mean: p.n ? p.total / p.n : 0, max: p.max };
      if (reset) { p.n = 0; p.total = 0; p.max = 0; }
      return out;
    };
    return () => { delete w.__traceMarks; delete w.__traceView; delete w.__tracePerf; };
  }, [markElFor]);

  /** The hovered node's data, for the tooltip (which never touches RF's store). */
  const traceLookupNode = useCallback((id: string): TraceHoverNode | null => {
    const n = nodesRef.current.find(x => x.id === id);
    const d = n?.data as { nodeType?: string; config?: Record<string, unknown>; label?: string } | undefined;
    if (!d?.nodeType) return null;
    return {
      nodeType: d.nodeType,
      config: d.config ?? {},
      ...(typeof d.label === 'string' && d.label ? { label: d.label } : {}),
    };
  }, []);

  /** Hover is offered ONLY while a trace is on screen for this graph, and never
   *  during a drag or a connection (a tooltip under a wire being dragged is in
   *  the way, and React Flow keeps firing enter/leave through both). */
  const traceHoverAllowed = useCallback(
    () => traceViewRef.current !== null && !isConnectingGlobal && !nodeDragActiveRef.current, []);
  const onTraceNodeEnter = useCallback((event: React.MouseEvent, node: Node) => {
    if (!traceHoverAllowed()) return;
    setTraceHover({ kind: 'node', id: node.id, x: event.clientX, y: event.clientY });
  }, [traceHoverAllowed]);
  const onTraceEdgeEnter = useCallback((event: React.MouseEvent, edge: Edge) => {
    if (!traceHoverAllowed()) return;
    setTraceHover({ kind: 'edge', id: edge.id, x: event.clientX, y: event.clientY });
  }, [traceHoverAllowed]);
  const onTraceHoverLeave = useCallback(() => setTraceHover(null), []);

  // =========================================================================
  // HOVER HIGHLIGHT (P1) — the node, its wires, its neighbours
  // =========================================================================
  // Plan: docs/PLAN_HOVER_HIGHLIGHT.md. Hovering a node rings the node; the
  // LEFT third additionally lights every wire INTO it (through reroute chains,
  // dots included) and the real producer at the far end of each, the RIGHT third
  // does the same downstream, the MIDDLE third is "just looking".
  //
  // ⚠ THE MECHANISM IS THE RULE TRACE'S, FOR A STRONGER REASON. A trace lands
  // ≤30×/s; a mouse moves 60–120×/s. So: no React state, `setNodes`/`setEdges`
  // are never called, `CaNode` never re-renders because of a hover, and the mark
  // is a `data-hover` ATTRIBUTE (never a class — React Flow rebuilds `className`
  // on every render and would wipe it the moment the node was selected).
  //
  // COLOUR — user decision D1, which OVERRODE the plan's §3.2: every element
  // glows in its OWN colour, not in one hue per gesture. So the colour cannot
  // live in the stylesheet: it is written per element as an inline custom
  // property `--hover-c` (+ `--hover-c-soft` for the translucent halo). React
  // Flow renders only ITS OWN style keys on the node wrapper and no style at all
  // on the edge `<g>`, so a custom property set imperatively survives every
  // re-render (verified live — plan §2.10).

  /** Adjacency, rebuilt only when the GRAPH changes. Keyed exactly like
   *  `traceIndexRef` (edge array identity + node COUNT) — a node drag replaces
   *  the node array 60×/s while changing neither the wiring nor the reroutes. */
  const hoverIndexRef = useRef<{ edges: unknown; nodeCount: number; index: HoverIndex } | null>(null);
  /** DEV measurement of the DOM writer (see `window.__hoverPerf`). */
  const hoverPerfRef = useRef({ n: 0, total: 0, max: 0 });
  /** A rubber-band selection owns the pointer — React Flow still fires
   *  `onNodeMouseEnter` as the band crosses a node. */
  const boxSelectingRef = useRef(false);
  /** A context menu is up. Mirrored into a ref because the stand-down has to
   *  IGNORE later enters too, not just clear once when the menu opened. */
  const contextMenuOpenRef = useRef(false);

  const hoverIndexNow = useCallback((): HoverIndex => {
    const nodesNow = nodesRef.current;
    const edgesNow = edgesRef.current;
    let ix = hoverIndexRef.current;
    if (!ix || ix.edges !== edgesNow || ix.nodeCount !== nodesNow.length) {
      ix = { edges: edgesNow, nodeCount: nodesNow.length, index: buildHoverIndex(nodesNow, edgesNow) };
      hoverIndexRef.current = ix;
    }
    return ix.index;
  }, []);

  /** The glow colour of ONE marked element (decision D1). A node glows in its
   *  own category colour — `def.color`, LIGHTENED, because the raw fills are
   *  deliberately dark and a ring in the node's own border colour reads as no
   *  change (plan §2.3). A reroute dot and a wire glow in their wire's category
   *  colour, lifted further (a stroke on the canvas, not a ring on a header). */
  const hoverColorFor = useCallback((
    kind: 'node' | 'edge', id: string, index: HoverIndex,
    nodeById: Map<string, Node>,
  ): string => {
    if (kind === 'edge') {
      const w = index.wireById.get(id);
      return hoverGlowColor(categoryBaseColor(w?.category ?? 'value'), HOVER_WIRE_GLOW_L);
    }
    const n = nodeById.get(id);
    const d = n?.data as { nodeType?: string; portCategory?: string } | undefined;
    if (index.reroutes.has(id)) {
      const cat = d?.portCategory === 'flow' ? 'flow' : 'value';
      return hoverGlowColor(categoryBaseColor(cat), HOVER_WIRE_GLOW_L);
    }
    return hoverGlowColor(getNodeDef(d?.nodeType ?? '')?.color ?? HOVER_FALLBACK_COLOR);
  }, []);

  /** THE ONE WRITER. Removes the attribute + both properties from everything no
   *  longer marked, then sets them UNCONDITIONALLY on every current member (the
   *  trace's discipline: React Flow can remount an element, dropping the
   *  attribute, without the set changing — and `setAttribute` on an unchanged
   *  value is free). */
  const applyHoverMarks = useCallback((marks: HoverMarks | null) => {
    const t0 = import.meta.env.DEV ? performance.now() : 0;
    const prev = hoverMarkedRef.current;
    const nextNodes = marks?.nodes;
    const nextEdges = marks?.edges;

    for (const id of prev.nodes) {
      if (nextNodes?.has(id)) continue;
      const el = markElFor(id, 'node');
      if (!el) continue;
      el.removeAttribute('data-hover');
      el.style.removeProperty('--hover-c');
      el.style.removeProperty('--hover-c-soft');
    }
    for (const id of prev.edges) {
      if (nextEdges?.has(id)) continue;
      const el = markElFor(id, 'edge');
      if (!el) continue;
      el.removeAttribute('data-hover');
      el.style.removeProperty('--hover-c');
      el.style.removeProperty('--hover-c-soft');
    }

    if (marks && nextNodes && nextEdges) {
      const index = hoverIndexNow();
      // One pass over the node array per APPLY (a zone change, not a mouse
      // move), so the per-element colour lookup is a Map hit.
      const nodeById = new Map(nodesRef.current.map(n => [n.id, n]));
      const write = (el: HTMLElement, tok: string, colour: string) => {
        if (el.getAttribute('data-hover') !== tok) el.setAttribute('data-hover', tok);
        el.style.setProperty('--hover-c', colour);
        el.style.setProperty('--hover-c-soft', hoverSoftColor(colour));
      };
      for (const [id, tok] of nextNodes) {
        const el = markElFor(id, 'node');
        if (el) write(el, tok, hoverColorFor('node', id, index, nodeById));
      }
      for (const [id, tok] of nextEdges) {
        const el = markElFor(id, 'edge');
        if (el) write(el, tok, hoverColorFor('edge', id, index, nodeById));
      }
      hoverMarkedRef.current = { nodes: new Set(nextNodes.keys()), edges: new Set(nextEdges.keys()) };
    } else {
      hoverMarkedRef.current = { nodes: new Set(), edges: new Set() };
    }

    if (import.meta.env.DEV) {
      const dt = performance.now() - t0;
      const p = hoverPerfRef.current;
      p.n++; p.total += dt; if (dt > p.max) p.max = dt;
    }
  }, [hoverColorFor, hoverIndexNow, markElFor]);

  /** Clear everything and disarm the dwell. Every stand-down routes here.
   *  `port` / `portNode` are deliberately NOT reset — see `hoverStateRef`. */
  const clearHover = useCallback(() => {
    const st = hoverStateRef.current;
    if (st.dwell !== null) { clearTimeout(st.dwell); st.dwell = null; }
    st.originId = null; st.kind = 'node'; st.zone = null; st.lit = false;
    if (hoverMarkedRef.current.nodes.size > 0 || hoverMarkedRef.current.edges.size > 0) {
      applyHoverMarks(null);
    }
  }, [applyHoverMarks]);
  /** A ref so the stand-downs that live in effects with their own dep lists
   *  (the scope effect) do not have to take `clearHover` as a dependency. */
  const clearHoverRef = useRef(clearHover);
  clearHoverRef.current = clearHover;

  /** Recompute + write for the CURRENT gesture. `neighbourhood` is false until
   *  the dwell elapses, which is what makes the node's own ring immediate and
   *  the wires patient.
   *
   *  THE PRECEDENCE, in one place: an EDGE subject has no "self" half at all (a
   *  wire IS its own neighbourhood), so before the dwell it shows nothing; a
   *  hovered HANDLE on the current node OUTRANKS the third (I1 refines the
   *  coarse default), and the third resumes the moment the handle is left
   *  because `st.zone` has been tracked all along. */
  const paintHover = useCallback((neighbourhood: boolean) => {
    const st = hoverStateRef.current;
    if (!st.originId) return;
    const index = hoverIndexNow();

    if (st.kind === 'edge') {
      if (!neighbourhood) {
        if (hoverMarkedRef.current.nodes.size > 0 || hoverMarkedRef.current.edges.size > 0) {
          applyHoverMarks(null);
        }
        return;
      }
      applyHoverMarks(computeHoverMarks(index, { kind: 'edge', id: st.originId }));
      return;
    }

    if (neighbourhood && st.port && st.portNode === st.originId) {
      applyHoverMarks(computeHoverMarks(index, {
        kind: 'port', nodeId: st.originId, handleId: st.port,
      }));
      return;
    }

    const zone: HoverZone = neighbourhood ? (st.zone ?? 'self') : 'self';
    applyHoverMarks(computeHoverMarks(index, { kind: 'node', id: st.originId, zone }));
  }, [applyHoverMarks, hoverIndexNow]);

  /** The stand-down list (plan §2.7). A wire drag owns the canvas with its own
   *  magenta compatibility glow; a node drag and a rubber band own the pointer;
   *  a context menu means the user has stopped pointing at things. */
  const hoverAllowed = useCallback(
    () => !isConnectingGlobal && !nodeDragActiveRef.current
      && !boxSelectingRef.current && !contextMenuOpenRef.current, []);

  const onHoverNodeEnter = useCallback((event: React.MouseEvent, node: Node) => {
    if (!hoverAllowed()) return;
    const index = hoverIndexNow();
    const kind = index.kindOf.get(node.id);
    // Groups and comments are skipped BY TYPE: they carry no wires, so there is
    // nothing to light and a group-header hover must do nothing.
    if (!kind || kind === 'other') { clearHover(); return; }
    const st = hoverStateRef.current;
    if (st.dwell !== null) clearTimeout(st.dwell);
    st.originId = node.id;
    st.kind = 'node';
    // A 16 px dot has no thirds (`computeHoverMarks` enforces `both` for it).
    st.zone = kind === 'reroute' ? 'both' : zoneForRatio(ratioWithin(event), null);
    st.lit = false;
    paintHover(false);
    st.dwell = setTimeout(() => {
      const s = hoverStateRef.current;
      s.dwell = null;
      if (!s.originId) return;
      s.lit = true;
      paintHover(true);
    }, HOVER_DWELL_MS);
  }, [clearHover, hoverAllowed, hoverIndexNow, paintHover]);

  const onHoverNodeMove = useCallback((event: React.MouseEvent, node: Node) => {
    const st = hoverStateRef.current;
    if (st.originId !== node.id || st.kind !== 'node') {
      // React Flow fires `mousemove` on a node we never got an enter for when
      // the gesture was stood down and the blocker is gone again (a node drag
      // that ended with the cursor still on the node).
      if (hoverAllowed()) onHoverNodeEnter(event, node);
      return;
    }
    if (!hoverAllowed()) { clearHover(); return; }
    if (st.zone === 'both') return;             // a dot: no thirds to switch
    const next = zoneForRatio(ratioWithin(event), st.zone);
    if (next === st.zone) return;               // ⚠ ONE layout read, and the DOM
    st.zone = next;                             //   is written ONLY on a change
    if (st.lit) paintHover(true);
  }, [clearHover, hoverAllowed, onHoverNodeEnter]);

  const onHoverNodeLeave = useCallback(() => { clearHover(); }, [clearHover]);

  // --- I2: hovering a WIRE -------------------------------------------------
  // The whole reroute chain the wire belongs to lights, in both directions, and
  // ends at the real producer upstream + every real consumer downstream. There
  // are no thirds on a 2 px stroke, and no "self" half either: a wire IS the
  // answer, so the ENTIRE set waits the one `HOVER_DWELL_MS` (a cursor crossing
  // a bundle of wires on the way somewhere else must not strobe each of them).
  const onHoverEdgeEnter = useCallback((_event: React.MouseEvent, edge: Edge) => {
    if (!hoverAllowed()) return;
    const index = hoverIndexNow();
    // A wire React Flow is rendering but the index has not seen (mid-update)
    // would light nothing; clearing is the honest answer.
    if (!index.wireById.has(edge.id)) { clearHover(); return; }
    const st = hoverStateRef.current;
    if (st.dwell !== null) clearTimeout(st.dwell);
    st.originId = edge.id;
    st.kind = 'edge';
    st.zone = null;
    st.lit = false;
    paintHover(false);
    st.dwell = setTimeout(() => {
      const s = hoverStateRef.current;
      s.dwell = null;
      if (!s.originId) return;
      s.lit = true;
      paintHover(true);
    }, HOVER_DWELL_MS);
  }, [clearHover, hoverAllowed, hoverIndexNow, paintHover]);

  /** The wire twin of `onHoverNodeMove` — and it earns its keep for a reason the
   *  node path does not have: a pointerdown on a wire (the link-splice
   *  press-and-hold) clears the hover while the cursor is STILL on that wire, so
   *  without a move-driven re-arm the wire would stay dark until the user left
   *  it and came back. */
  const onHoverEdgeMove = useCallback((event: React.MouseEvent, edge: Edge) => {
    const st = hoverStateRef.current;
    if (st.originId === edge.id && st.kind === 'edge') {
      if (!hoverAllowed()) clearHover();
      return;
    }
    if (hoverAllowed()) onHoverEdgeEnter(event, edge);
  }, [clearHover, hoverAllowed, onHoverEdgeEnter]);

  // --- I1: hovering a PORT -------------------------------------------------
  // ONE subscription to the `hoveredPort` channel CaNode's handles publish on
  // (see graphState.ts § HOVER HIGHLIGHT). Never React state: this fires on
  // every handle the cursor crosses, and a `setState` here would re-render the
  // node layer for a mark that is written imperatively anyway.
  //
  // The handle lives INSIDE the node wrapper, so React Flow's node-level enter
  // has already fired by the time this does: the sequence is node-enter →
  // port-enter → port-leave → node-move… → node-leave. That is why this only
  // ever repaints — it never arms the dwell, and never becomes the subject on
  // its own.
  useEffect(() => {
    const onPortChange = () => {
      const st = hoverStateRef.current;
      const p = hoveredPort;
      st.port = p ? p.handleId : null;
      st.portNode = p ? p.nodeId : null;
      // Nothing to repaint unless the set is already on screen for THIS node.
      if (!st.lit || st.kind !== 'node' || !st.originId) return;
      if (p && p.nodeId !== st.originId) return;
      if (!hoverAllowed()) { clearHover(); return; }
      paintHover(true);
    };
    return subscribeHoveredPort(onPortChange);
  }, [clearHover, hoverAllowed, paintHover]);

  // The composed seams. The trace tooltip and the hover highlight both live on
  // `onNodeMouseEnter` / `onNodeMouseLeave` (and on the two edge twins); neither
  // can be dropped in favour of the other, and each keeps its own gate rather
  // than sharing one.
  const onNodeMouseEnterCombined = useCallback((event: React.MouseEvent, node: Node) => {
    onTraceNodeEnter(event, node);
    onHoverNodeEnter(event, node);
  }, [onHoverNodeEnter, onTraceNodeEnter]);
  const onNodeMouseLeaveCombined = useCallback(() => {
    onTraceHoverLeave();
    onHoverNodeLeave();
  }, [onHoverNodeLeave, onTraceHoverLeave]);
  const onEdgeMouseEnterCombined = useCallback((event: React.MouseEvent, edge: Edge) => {
    onTraceEdgeEnter(event, edge);
    onHoverEdgeEnter(event, edge);
  }, [onHoverEdgeEnter, onTraceEdgeEnter]);
  const onEdgeMouseLeaveCombined = useCallback(() => {
    onTraceHoverLeave();
    clearHover();
  }, [clearHover, onTraceHoverLeave]);
  const onSelectionStartCombined = useCallback(() => {
    boxSelectingRef.current = true;
    clearHover();
  }, [clearHover]);
  const onSelectionEndCombined = useCallback(() => { boxSelectingRef.current = false; }, []);

  // A context menu (any of them — pane, node, selection, connection-drop,
  // link-splice) stands the hover down. ONE effect rather than a line at every
  // `setContextMenu` site, and it also covers risk R7: with a menu over the
  // node, `mouseleave` may never fire, so the mark would otherwise stick.
  useEffect(() => {
    contextMenuOpenRef.current = !!contextMenu;
    if (contextMenu) clearHoverRef.current();
  }, [contextMenu]);

  // The hovered node can vanish under the cursor (Delete with no `mouseleave`),
  // and a wire can be drawn or cut while the set is lit — including the HOVERED
  // wire itself (the link splice replaces it with two). Deliberately NOT keyed
  // on the node array identity — that is replaced on every drag tick.
  useEffect(() => {
    const st = hoverStateRef.current;
    if (!st.originId) return;
    const alive = st.kind === 'edge'
      ? edgesRef.current.some(e => e.id === st.originId)
      : nodesRef.current.some(n => n.id === st.originId);
    if (!alive) { clearHoverRef.current(); return; }
    if (st.lit) paintHover(true);
  }, [nodes.length, edges, paintHover]);

  // DEV hooks. `window.__hoverSet` exists because React Flow IGNORES synthetic
  // mouse events (the standing Key Patterns gotcha), so the real-UI pass drives
  // the gesture with a REAL hover and uses these only to READ what it produced.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const w = window as unknown as Record<string, unknown>;
    const readBack = (id: string, kind: 'node' | 'edge') => {
      const el = markElFor(id, kind);
      return {
        id,
        tok: el?.getAttribute('data-hover') ?? null,
        c: el?.style.getPropertyValue('--hover-c') || null,
        soft: el?.style.getPropertyValue('--hover-c-soft') || null,
      };
    };
    w.__hoverMarks = () => ({
      origin: hoverStateRef.current.originId,
      kind: hoverStateRef.current.kind,
      zone: hoverStateRef.current.zone,
      port: hoverStateRef.current.portNode === hoverStateRef.current.originId
        ? hoverStateRef.current.port : null,
      lit: hoverStateRef.current.lit,
      nodes: [...hoverMarkedRef.current.nodes].map(id => readBack(id, 'node')),
      edges: [...hoverMarkedRef.current.edges].map(id => readBack(id, 'edge')),
    });
    w.__hoverPerf = (reset?: boolean) => {
      const p = hoverPerfRef.current;
      const out = { n: p.n, mean: p.n ? p.total / p.n : 0, max: p.max };
      if (reset) { p.n = 0; p.total = 0; p.max = 0; }
      return out;
    };
    w.__hoverSet = (nodeId: string | null, zone?: HoverZone, handleId?: string) => {
      if (!nodeId) { clearHoverRef.current(); return null; }
      const st = hoverStateRef.current;
      if (st.dwell !== null) { clearTimeout(st.dwell); st.dwell = null; }
      st.originId = nodeId;
      st.kind = 'node';
      st.zone = zone ?? 'self';
      // The port override, for a probe that wants I1 without a real handle
      // crossing. `undefined` leaves whatever the channel published alone.
      if (handleId !== undefined) {
        st.port = handleId || null;
        st.portNode = handleId ? nodeId : null;
      }
      st.lit = true;
      paintHover(true);
      return (w.__hoverMarks as () => unknown)();
    };
    w.__hoverSetEdge = (edgeId: string | null) => {
      if (!edgeId) { clearHoverRef.current(); return null; }
      const st = hoverStateRef.current;
      if (st.dwell !== null) { clearTimeout(st.dwell); st.dwell = null; }
      st.originId = edgeId;
      st.kind = 'edge';
      st.zone = null;
      st.lit = true;
      paintHover(true);
      return (w.__hoverMarks as () => unknown)();
    };
    return () => {
      delete w.__hoverMarks; delete w.__hoverPerf; delete w.__hoverSet;
      delete w.__hoverSetEdge;
    };
  }, [markElFor, paintHover]);

  // --- Browser "back" exits the macro view instead of leaving the site ---
  // One same-document pushState entry per macro level currently entered,
  // RECONCILED from currentScope: entering a level pushes, a UI exit
  // (breadcrumb / Undo Macro / graph swap) consumes our entries via ONE
  // history.go(), and a user back (mouse back button / Alt+Left / gesture)
  // pops exactly one level. suppressPopRef counts pending history.go() calls
  // WE issued so their popstate can't double-exit. At root the handler
  // no-ops, so normal browser history behaviour applies. Entries orphaned by
  // an unmount mid-macro (Modeler→Simulator tab switch) are harmless: a later
  // back over a same-document state entry the app ignores changes nothing
  // visible, and a remount re-pushes fresh entries for the restored scope.
  const historyDepthRef = useRef(0);
  const suppressPopRef = useRef(0);
  const changeScopeRef = useRef<(next: (scope: string[]) => string[]) => void>(() => {});
  useEffect(() => {
    const desired = currentScope.length - 1;
    const have = historyDepthRef.current;
    if (desired > have) {
      for (let i = have; i < desired; i++) window.history.pushState({ gcaMacroDepth: i + 1 }, '');
      historyDepthRef.current = desired;
    } else if (desired < have) {
      suppressPopRef.current++;
      historyDepthRef.current = desired;
      window.history.go(desired - have);
    }
  }, [currentScope]);
  useEffect(() => {
    const onPop = () => {
      if (suppressPopRef.current > 0) { suppressPopRef.current--; return; }
      if (currentScopeRef.current.length > 1) {
        // The browser already consumed one of our entries — mirror it in the
        // depth counter BEFORE the scope change so the reconcile effect sees
        // desired === have and doesn't issue a redundant history.go().
        historyDepthRef.current = Math.max(0, historyDepthRef.current - 1);
        changeScopeRef.current(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // LIVE (Phase 3) — the write-back DEBOUNCE STRETCH.
  //
  // In Live every write-back reaches the running worker (model → recompile), so
  // an edit that ticks continuously recompiles continuously. ⚠ The gesture that
  // does that is NOT a node drag: `needsSync` (below) fires on `remove`,
  // position **drag-END**, `dimensions` and `replace`, so a position drag syncs
  // exactly ONCE, at release. What actually storms is a HELD INLINE WIDGET (a
  // number field / slider inside a node) and a COMMENT/GROUP RESIZE, whose
  // `dimensions` changes tick every frame. So the stretch is scoped to "a
  // pointer is down inside the graph editor", not to dragging.
  //
  // Gated on Live: the Modeler tab's feel is unchanged (nothing downstream of a
  // write-back is running there).
  const graphPointerDownRef = useRef(false);
  /** Write the canvas to the graph it shows, now. Before the canvas shows another one,
   *  or the edits still waiting for the debounce would be lost, or land in that one. */
  const writeShownGraph = useCallback(() => {
    if (syncTimer.current) { clearTimeout(syncTimer.current); syncTimer.current = null; }
    const scopeId = innermost(currentScopeRef.current);
    if (diagramOfScope(scopeId)) return; // the canvas behind a diagram is empty
    const gn = toGraphNodes(nodesRef.current);
    const ge = toGraphEdges(edgesRef.current);
    noteWriteBack(gn, ge);
    // The root is the ACTIVE graph; a macro is the same one from every graph.
    if (scopeId) updateMacro(scopeId, { nodes: gn, edges: ge });
    else if (activeGraphRef.current === 'agents') setAgentGraph(gn, ge);
    else if (activeGraphRef.current === 'overseer') setOverseerGraph(gn, ge);
    else setGraph(gn, ge);
  }, [setGraph, setAgentGraph, setOverseerGraph, updateMacro, noteWriteBack]);
  const scheduleSync = useCallback(() => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    const delay = getLiveShown() && graphPointerDownRef.current
      ? SYNC_DEBOUNCE_HELD_MS : SYNC_DEBOUNCE_MS;
    syncTimer.current = setTimeout(writeShownGraph, delay);
  }, [writeShownGraph]);

  // The pointer-held signal the stretch above reads, plus the COLLAPSE on
  // release: a pending write-back armed at 400 ms is re-armed at the normal
  // 100 ms the moment the gesture ends, so letting go of a slider applies
  // promptly instead of after the long window. Listeners are on `document`
  // (capture) because a widget can capture the pointer and the `pointerup` then
  // never reaches the wrapper; the DOWN is scoped to the editor wrapper so a
  // press in the simulator pane does not count as a graph gesture.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const w = editorWrapperRef.current;
      if (!w || !(e.target instanceof globalThis.Node) || !w.contains(e.target)) return;
      graphPointerDownRef.current = true;
    };
    const onUp = () => {
      if (!graphPointerDownRef.current) return;
      graphPointerDownRef.current = false;
      if (syncTimer.current) scheduleSync();   // re-arm at the short debounce
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
    };
  }, [scheduleSync]);

  // The editor is UNMOUNTED on every non-Modeler/non-Live tab, and React Flow
  // emits no `dragging: false` for a gesture interrupted by that unmount — so
  // clear the skip-blit flag here or the viewport could be left never blitting.
  useEffect(() => () => setLiveGraphDragging(false), []);

  const setActiveGraph = useCallback((g: ActiveGraphKind) => {
    if (g === activeGraphRef.current) return;
    writeShownGraph();
    setActiveGraphState(g);
  }, [writeShownGraph]);

  /** Every change of scope goes through here. */
  const changeScope = useCallback((next: (scope: string[]) => string[]) => {
    writeShownGraph();
    setCurrentScope(next);
  }, [writeShownGraph]);
  changeScopeRef.current = changeScope;
  /** A diagram is always one step below the rules, wherever it is opened from. */
  const openDiagram = useCallback((attrId: string) => changeScope(() => ['root', diagramScopeId(attrId)]), [changeScope]);
  useEffect(() => {
    setOpenScope((graph, scope) => { setActiveGraph(graph); changeScope(() => scope); });
    return () => setOpenScope(null);
  }, [setActiveGraph, changeScope]);

  // =========================================================================
  // RULE TRACE (P8) — THE CANVAS FOLLOWS THE CURSOR
  // =========================================================================
  // The store REQUESTS ("show node X of scope Y of graph Z"), the editor
  // PERFORMS — it is the only side that knows what is mounted, where it sits
  // and how far the viewport is from it. Requests arrive on the store's third
  // channel (`subscribeTraceFocus`), which carries an EVENT: `takeTraceFocus()`
  // clears it, so one request pans once.
  //
  // Three rules, and each of them exists because its absence is worse:
  //   • ENTER THE SCOPE FIRST, through the editor's own `setCurrentScope` — the
  //     scope effect is what swaps the nodes, restores the saved viewport,
  //     mirrors `setOpenMacroScope` and reconciles the history stack. A node
  //     inside a macro is not on the canvas until that has happened.
  //   • DO NOT MOVE A NODE THAT IS ALREADY FULLY VISIBLE. Stepping `]` along a
  //     chain of neighbours must not jitter the canvas under the user.
  //   • NEVER ZOOM OUT, and never steal the canvas mid-gesture (a node drag or
  //     a connection in flight — the trace tooltip's own stand-down rule).
  //
  // ⚠ WHY A RETRY LOOP. A scope / graph change re-mounts every node, and the
  // scope effect restores the viewport on a 50 ms timeout of its own — centring
  // before that lands would be overwritten a frame later. So a focus that
  // changed the scope waits out `TRACE_FOCUS_SETTLE_MS` and then retries per
  // frame until React Flow has MEASURED the node (this is P4's mount race
  // wearing a different hat), bounded so an id that is simply not in this graph
  // cannot spin.
  const traceFocusPendingRef = useRef<{ req: TraceFocusRequest; frames: number; notBefore: number } | null>(null);
  const traceFocusRafRef = useRef<number | null>(null);
  /** DEV: what the last request did (see `window.__traceFocus`). */
  const traceFocusLastRef = useRef<unknown>(null);

  const traceFocusStep = useCallback(() => {
    traceFocusRafRef.current = null;
    const pend = traceFocusPendingRef.current;
    if (!pend) return;
    const again = (): void => {
      if (pend.frames-- <= 0) { traceFocusPendingRef.current = null; return; }
      traceFocusRafRef.current = requestAnimationFrame(() => traceFocusStepRef.current());
    };
    if (performance.now() < pend.notBefore) { again(); return; }
    // React Flow's INTERNAL node: `positionAbsolute` (a node inside a group has
    // a parent-relative `position`, which would centre on the wrong place) and
    // the MEASURED size, which is only there once the element has laid out.
    const internal = getInternalNode(pend.req.nodeId);
    const w = internal?.measured.width;
    const h = internal?.measured.height;
    if (!internal || !w || !h) { again(); return; }
    const paneEl = editorWrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!paneEl || paneEl.clientWidth === 0 || paneEl.clientHeight === 0) { again(); return; }
    traceFocusPendingRef.current = null;
    const vp = getViewport();
    const box = {
      x: internal.internals.positionAbsolute.x,
      y: internal.internals.positionAbsolute.y,
      width: w, height: h,
    };
    const inView = nodeFullyInView(
      box, vp, { width: paneEl.clientWidth, height: paneEl.clientHeight }, TRACE_FOCUS_MARGIN,
    );
    if (import.meta.env.DEV) {
      traceFocusLastRef.current = {
        seq: pend.req.seq, nodeId: pend.req.nodeId, reason: pend.req.reason,
        macroPath: pend.req.macroPath, graphKind: pend.req.graphKind, moved: !inView,
      };
    }
    if (inView) return;
    // Keep the user's zoom unless it is too far out to read a node; NEVER zoom
    // out. `prefers-reduced-motion` gets the jump without the animation.
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    void setCenter(box.x + w / 2, box.y + h / 2, {
      zoom: Math.max(vp.zoom, TRACE_FOCUS_MIN_ZOOM),
      duration: reduced ? 0 : TRACE_FOCUS_DURATION_MS,
    });
  }, [getInternalNode, getViewport, setCenter]);
  const traceFocusStepRef = useRef(traceFocusStep);
  traceFocusStepRef.current = traceFocusStep;

  useEffect(() => {
    const onFocusRequest = (): void => {
      const req = takeTraceFocus();
      if (!req) return;
      // Mid-gesture the canvas belongs to the user: a pan under a node being
      // dragged or a wire being pulled would drop it. DROP the request (the
      // cursor still moved; the next step will pan).
      if (nodeDragActiveRef.current || isConnectingGlobal) return;
      let settle = 0;
      if (req.graphKind !== activeGraphRef.current) {
        // The agent graph's node ids never appear in the cells graph, so a
        // request for the other kind means the sub-tab, not a missing node.
        setActiveGraph(req.graphKind);
        settle = TRACE_FOCUS_SETTLE_MS;
      }
      const scopeNow = currentScopeRef.current.filter(s => s && s !== 'root');
      const want = req.macroPath;
      const sameScope = scopeNow.length === want.length && scopeNow.every((s, i) => s === want[i]);
      if (!sameScope) {
        // The scope stack is set to the WHOLE path in one go rather than pushed
        // level by level: the scope effect and the history reconciler are both
        // written against the final array (the reconciler already pushes one
        // entry per missing level), and N intermediate renders would each swap
        // the node set and fire a viewport restore for a scope nobody sees.
        changeScope(() => ['root', ...want]);
        settle = TRACE_FOCUS_SETTLE_MS;
      }
      traceFocusPendingRef.current = {
        req, frames: TRACE_FOCUS_MAX_FRAMES, notBefore: performance.now() + settle,
      };
      if (traceFocusRafRef.current === null) {
        traceFocusRafRef.current = requestAnimationFrame(() => traceFocusStepRef.current());
      }
    };
    return subscribeTraceFocus(onFocusRequest);
  }, [setActiveGraph, changeScope]);

  useEffect(() => () => {
    if (traceFocusRafRef.current !== null) cancelAnimationFrame(traceFocusRafRef.current);
    traceFocusRafRef.current = null;
    traceFocusPendingRef.current = null;
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const w = window as unknown as Record<string, unknown>;
    w.__traceFocus = () => traceFocusLastRef.current;
    return () => { delete w.__traceFocus; };
  }, []);

  useEffect(() => {
    return () => { if (syncTimer.current) clearTimeout(syncTimer.current); };
  }, []);

  // --- Undo / Redo ---
  const lastSnapshotTime = useRef(0);

  const pushCurrentSnapshot = useCallback(() => {
    const scope = currentScopeRef.current, id = innermost(scope);
    if (diagramOfScope(id)) return;
    pushSnapshot({ graph: activeGraphRef.current, scope }, toGraphNodes(nodesRef.current), toGraphEdges(edgesRef.current),
      id ? modelRef.current.macroDefs?.find(m => m.id === id) : undefined);
    lastSnapshotTime.current = Date.now();
  }, []);

  useEffect(() => {
    setTakeSnapshot(pushCurrentSnapshot);
    return () => setTakeSnapshot(null);
  }, [pushCurrentSnapshot]);

  /** Push snapshot only if enough time has passed (for debounced config changes) */
  const pushDebouncedSnapshot = useCallback(() => {
    if (Date.now() - lastSnapshotTime.current > 300) {
      pushCurrentSnapshot();
    }
  }, [pushCurrentSnapshot]);

  // One history for every graph and diagram: a step made elsewhere takes the user there.
  // The scope effect below then loads the canvas from the model.
  const step = useCallback((way: 'undo' | 'redo') => {
    writeShownGraph();
    const to = travel(way, getModel());
    if (!to) return;
    restoreModel(to.model);
    setActiveGraphState(to.place.graph);
    setCurrentScope([...to.place.scope]); // a new array: the same place is loaded again too
  }, [writeShownGraph, getModel, restoreModel]);
  const handleUndo = useCallback(() => step('undo'), [step]);
  const handleRedo = useCallback(() => step('redo'), [step]);

  // RMB on edges AND groupNode bodies should pan the canvas (same as RMB on
  // the empty pane), not be swallowed by React Flow's node/edge handlers.
  // Group bodies have `pointer-events: auto` so they catch LMB clicks (needed
  // for selection because children render as siblings, not DOM-nested), which
  // would otherwise let an RMB-drag started over a group fall into RF's node
  // drag/context-menu path. We catch right-button pointerdowns in capture
  // phase, stop propagation so React Flow's listeners don't claim the
  // gesture, then re-dispatch the event from .react-flow__pane so d3-zoom's
  // pan-on-drag starts as if the user had pressed on empty canvas. LMB is
  // untouched — edges remain selectable / double-click-deletable, groups
  // remain selectable / resizable.
  useEffect(() => {
    const wrapper = editorWrapperRef.current;
    if (!wrapper) return;
    const handler = (e: PointerEvent) => {
      if (e.button !== 2) return;
      const target = e.target as Element | null;
      if (!target) return;
      const onEdge = !!target.closest('.react-flow__edge');
      const onGroup = !!target.closest('.react-flow__node-groupNode');
      if (!onEdge && !onGroup) return;
      e.stopPropagation();
      const pane = wrapper.querySelector('.react-flow__pane') as HTMLElement | null;
      if (!pane) return;
      // d3-zoom listens for pointerdown + mousedown; fire both for safety.
      pane.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        button: e.button,
        buttons: e.buttons,
        clientX: e.clientX,
        clientY: e.clientY,
        bubbles: true,
        cancelable: true,
      }));
      pane.dispatchEvent(new MouseEvent('mousedown', {
        button: e.button,
        buttons: e.buttons,
        clientX: e.clientX,
        clientY: e.clientY,
        bubbles: true,
        cancelable: true,
        view: window,
      }));
    };
    wrapper.addEventListener('pointerdown', handler, true);
    return () => wrapper.removeEventListener('pointerdown', handler, true);
  }, []);

  // CONNECTION-DRAG PAN — while a wire is being dragged (LMB held from a port),
  // a RIGHT-button drag pans the canvas, and the right button opens NO context
  // menu. The user's case: connect two nodes that are far apart — start the
  // wire, zoom out (already possible: the wheel is let through), right-drag to
  // the consumer, release LMB on its port.
  //
  // Why React Flow does not do this itself: its pan/zoom FILTER refuses every
  // non-wheel event while `connectionInProgress` (a d3-zoom gesture never
  // starts), so the RMB press fell through to `contextmenu` and opened our menu
  // instead — and the menu is pointless there, the connection-drop menu already
  // offers Reroute / add-and-connect on a canvas release.
  //
  // ⚠ MOUSE events, not pointer events. A second button pressed while the first
  // is held is a CHORD: the Pointer Events spec fires NO `pointerdown` /
  // `pointerup` for it (only a `pointermove` with `button` set), while the
  // compatibility `mousedown` / `mouseup` DO fire per button. XYHandle itself
  // tracks the wire on `document` `mousemove` / `mouseup` for the same reason.
  //
  // ⚠ XYHandle ends the connection on ANY document `mouseup` — it never looks at
  // `event.button` — so the right button's release is swallowed at document
  // CAPTURE while a wire is held (stopPropagation there keeps the event from
  // ever reaching XYHandle's bubble-phase listener); the left button's release
  // is untouched and completes the connection exactly as before. The pan is
  // `panBy` per move (a delta), so React Flow's own edge auto-pan composes with
  // it instead of fighting a re-based viewport.
  useEffect(() => {
    const wrapper = editorWrapperRef.current;
    if (!wrapper) return;
    const store = rfStore;
    let pan: { x: number; y: number } | null = null;
    // Set on the right button's press during a wire drag, consumed by the
    // `contextmenu` that follows its release (Windows fires it on mouseup). A
    // stale flag — the release happened outside the wrapper — is cleared by the
    // next press, so it can never swallow an unrelated menu later.
    let suppressMenu = false;
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 2) { return; }
      if (!isConnectingGlobal) { suppressMenu = false; return; }
      pan = { x: e.clientX, y: e.clientY };
      suppressMenu = true;
      e.stopPropagation();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!pan) return;
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      pan = { x: e.clientX, y: e.clientY };
      if (dx !== 0 || dy !== 0) store.getState().panBy({ x: dx, y: dy });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 2) return;
      const wasPanning = pan !== null;
      pan = null;
      // While the wire is still held, XYHandle must not see this release.
      if (wasPanning || isConnectingGlobal) e.stopPropagation();
    };
    const onContextMenu = (e: MouseEvent) => {
      if (!suppressMenu && !isConnectingGlobal) return;
      suppressMenu = false;
      e.preventDefault();
      e.stopPropagation();
    };
    wrapper.addEventListener('mousedown', onMouseDown, true);
    wrapper.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('mouseup', onMouseUp, true);
    return () => {
      wrapper.removeEventListener('mousedown', onMouseDown, true);
      wrapper.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('mousemove', onMouseMove, true);
      document.removeEventListener('mouseup', onMouseUp, true);
    };
  }, [rfStore]);

  // Dismiss the context menu on ANY pointer-press outside it. The menu only
  // closed on a synthesized `click`, which never fires when the user instead
  // starts a box-select (LMB drag) or pan (RMB drag) — so it lingered. A
  // capture-phase pointerdown on document closes it the moment a press lands
  // anywhere outside the menu, without preventDefault/stopPropagation so the
  // press still starts the drag/selection normally. The inside-menu guard
  // lets a menu item's own onClick run before the menu unmounts.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!contextMenuRef.current) return;
      if (contextMenuRef.current.contains(e.target as globalThis.Node)) return;
      setContextMenu(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);

  // LMB on a group's body (not the header drag-handle, not a resize handle,
  // not an interactive widget): users expect to box-select inner nodes, not
  // grab the group. We capture LMB pointerdown on the group body and stash
  // start position. On first pointermove past a small threshold, we drive
  // React Flow's box-select state directly through its Zustand store
  // (bypassing synthetic event delegation, which doesn't reliably transfer
  // pointer capture). On pointerup without movement, the gesture was a click
  // — we select the group ourselves (with Ctrl/Meta = toggle, Shift = add,
  // plain = replace). Header drags still move the group via React Flow's
  // normal dragHandle plumbing.
  useEffect(() => {
    const wrapper = editorWrapperRef.current;
    if (!wrapper) return;
    let drag: {
      groupId: string;
      startX: number;
      startY: number;
      pointerId: number;
      shiftKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
      handled: boolean;
      paneBounds: DOMRect | null;
      // Snapshot of node ids that were selected at gesture start. Needed for
      // modifier-aware box-select (Shift adds to it, Ctrl/Meta subtracts).
      preSelectedIds: Set<string>;
      // What this gesture has currently applied to the selection state.
      // Diff target for incremental change generation.
      appliedIds: Set<string>;
    } | null = null;

    // Compute the rect (pane-local coords), find intersecting non-group
    // nodes, compose the desired final selection per modifier mode, then
    // push the diff against `drag.appliedIds` through RF's store. Mirrors
    // the body of Pane.onPointerMove in @xyflow/react but reads coords from
    // our own document-level pointermove so we don't need pointer capture.
    const updateBoxSelect = (clientX: number, clientY: number) => {
      if (!drag?.paneBounds) return;
      const bounds = drag.paneBounds;
      const startXLocal = drag.startX - bounds.left;
      const startYLocal = drag.startY - bounds.top;
      const xLocal = clientX - bounds.left;
      const yLocal = clientY - bounds.top;
      const rect = {
        startX: startXLocal,
        startY: startYLocal,
        x: Math.min(xLocal, startXLocal),
        y: Math.min(yLocal, startYLocal),
        width: Math.abs(xLocal - startXLocal),
        height: Math.abs(yLocal - startYLocal),
      };
      const state = rfStore.getState();
      // getNodesInside force-includes any node whose handles aren't measured yet
      // (`forceInitialRender = !node.internals.handleBounds`), IGNORING the rect.
      // That's common right after loading a library model with many (often
      // collapsed) nodes — and made box-selecting inside a group grab the WHOLE
      // graph. Re-verify each candidate's ACTUAL on-screen rect against the drag
      // rectangle (both in client coords, straight from the DOM) so the box only
      // selects nodes it truly intersects.
      const dLeft = Math.min(drag.startX, clientX);
      const dTop = Math.min(drag.startY, clientY);
      const dRight = Math.max(drag.startX, clientX);
      const dBottom = Math.max(drag.startY, clientY);
      const boxIds = new Set(
        getNodesInside(state.nodeLookup, rect, state.transform, true, true)
          .filter(n => n.type !== 'groupNode')
          .filter(n => {
            const el = wrapper.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`);
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return !(r.right < dLeft || r.left > dRight || r.bottom < dTop || r.top > dBottom);
          })
          .map(n => n.id),
      );

      // Compose the desired final selection per modifier mode.
      let desired: Set<string>;
      if (drag.shiftKey) {
        // Shift: add boxed nodes to the pre-existing selection.
        desired = new Set(drag.preSelectedIds);
        for (const id of boxIds) desired.add(id);
      } else if (drag.ctrlKey || drag.metaKey) {
        // Ctrl/Meta: subtract boxed nodes from the pre-existing selection.
        desired = new Set(drag.preSelectedIds);
        for (const id of boxIds) desired.delete(id);
      } else {
        // Plain: replace selection with just the boxed nodes.
        desired = boxIds;
      }

      const current = drag.appliedIds;
      const changes: Array<{ id: string; type: 'select'; selected: boolean }> = [];
      for (const id of desired) if (!current.has(id)) changes.push({ id, type: 'select', selected: true });
      for (const id of current) if (!desired.has(id)) changes.push({ id, type: 'select', selected: false });
      drag.appliedIds = desired;
      rfStore.setState({ userSelectionRect: rect, userSelectionActive: true });
      if (changes.length > 0) state.triggerNodeChanges(changes);
    };

    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      if (!drag.handled) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        drag.handled = true;
        const pane = wrapper.querySelector('.react-flow__pane') as HTMLElement | null;
        drag.paneBounds = pane?.getBoundingClientRect() ?? null;
        // Plain mode wipes the pre-existing selection so the box replaces
        // it. Shift/Ctrl/Meta preserve it — preSelectedIds is the source of
        // truth for those modes (see updateBoxSelect's `desired` calc).
        if (!drag.shiftKey && !drag.ctrlKey && !drag.metaKey) {
          rfStore.getState().resetSelectedElements();
          drag.appliedIds = new Set();
        }
      }
      // Stop the event before it reaches React's root listener / Pane's
      // synthetic onPointerMove. With userSelectionActive=true in the store,
      // Pane.onPointerMove would otherwise run its own getSelectionChanges
      // pass with `mutateItem=true`, mutating internalNode.selected directly
      // on the groupNode even though our filter strips the user-prop change
      // — leaving the group invisibly "selected" so multi-node drag picks it
      // up. We own this gesture; nothing else should see its pointermoves.
      e.stopPropagation();
      updateBoxSelect(e.clientX, e.clientY);
    };

    const onUp = (e: PointerEvent) => {
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      boxFromGroupRef.current = false;
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.handled) {
        // Same reason as onMove: prevent Pane.onPointerUp from running its
        // own getSelectionChanges(...mutateItem=true) finalize pass that
        // would re-mutate internalNode.selected on the group.
        e.stopPropagation();
        // Finalize box-select: clear transient state. Selection changes were
        // pushed incrementally during onMove.
        rfStore.setState({ userSelectionRect: null, userSelectionActive: false });
        return;
      }
      // Click without movement → select the group with modifier semantics.
      const { groupId, shiftKey, ctrlKey, metaKey } = d;
      setNodes(nds => nds.map(n => {
        if (n.id === groupId) {
          if (ctrlKey || metaKey) return { ...n, selected: !n.selected };
          return n.selected ? n : { ...n, selected: true };
        }
        if (shiftKey || ctrlKey || metaKey) return n;
        return n.selected ? { ...n, selected: false } : n;
      }));
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (!target) return;
      const groupEl = target.closest('.react-flow__node-groupNode') as HTMLElement | null;
      if (!groupEl) return;
      // Header (drag handle) → let React Flow start a normal node drag.
      if (target.closest('[data-drag-handle="true"]')) return;
      // Resize handles → let NodeResizer handle.
      if (target.closest('.react-flow__resize-control')) return;
      // Interactive widgets opt out via the standard `nodrag` class. (We do
      // NOT check `.nopan` — RF adds it to every node wrapper by default, so
      // checking it would always early-return.)
      if (target.closest('.nodrag')) return;
      e.stopPropagation();
      // Activate the box-from-group filter immediately so handleNodesChange
      // strips any group `select: true` change during the entire gesture —
      // some RF/d3-drag path can otherwise select the group on pointerdown
      // even with dragHandle restricting drag-start to the header.
      boxFromGroupRef.current = true;
      // Snapshot current selection so Shift / Ctrl / Meta can compose
      // against it (read from the RF store's internal lookup so we see the
      // freshest state, not the user-prop nodes which may lag a render).
      const preSelectedIds = new Set<string>();
      for (const [id, n] of rfStore.getState().nodeLookup) {
        if (n.selected) preSelectedIds.add(id);
      }
      drag = {
        groupId: groupEl.getAttribute('data-id') || '',
        startX: e.clientX,
        startY: e.clientY,
        pointerId: e.pointerId,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        handled: false,
        paneBounds: null,
        preSelectedIds,
        appliedIds: new Set(preSelectedIds),
      };
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
    };

    // IMPORTANT: this listener lives on `document`, not on the editor
    // wrapper. With Shift held, React Flow's `Pane.onPointerDownCapture`
    // (a synthetic listener that fires from React's root delegation at
    // <div id="root">) treats Shift as the selectionKey and intercepts the
    // pointerdown — it calls setPointerCapture on the pane and starts a
    // native RF box-select that includes the group via getSelectionChanges
    // with mutateItem=true. An editor-wrapper listener is deeper than the
    // React root in capture-phase order, so it fires too late. document is
    // above the React root, so our listener fires first and the
    // stopPropagation prevents React's root delegation from ever seeing the
    // event.
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
    };
  }, [setNodes, rfStore]);

  // A scope that is gone (its macro or diagram was deleted, or another model was opened)
  // is left for the nearest one that is still there.
  const liveScope = useMemo(() => {
    const at = currentScope.findIndex((id, i) => i > 0 && !(diagramOfScope(id)
      ? attributeOf(model, diagramOfScope(id)!)?.diagram : model.macroDefs?.some(m => m.id === id)));
    return at < 0 ? currentScope : currentScope.slice(0, at);
  }, [currentScope, model]);
  useEffect(() => { if (liveScope !== currentScope) setCurrentScope(liveScope); }, [liveScope, currentScope]);
  const scopeVersionRef = useRef(modelVersion);
  useEffect(() => {
    if (scopeVersionRef.current === modelVersion) return;
    scopeVersionRef.current = modelVersion;
    setCurrentScope(prev => (prev.length > 1 ? ['root'] : prev));
  }, [modelVersion]);

  /** The view the canvas mounts with: the user's last pan/zoom of the scope (each has its own).
   *  Decided ONCE. Never `fitView` here: React Flow then fits at the first node it measures,
   *  and shows that node alone. The effect below fits when every node is measured, and places
   *  the scopes opened later. */
  const [openingView] = useState(() => {
    const saved = getSavedGraphViewport(currentScope[currentScope.length - 1] ?? 'root');
    return saved ? { defaultViewport: saved } : {};
  });

  /** What the canvas showed last: its scope, for the graphs opened and left empty, and a
   *  key that says whether the view has to move. */
  const shownRef = useRef<{ scope: string[]; key: string }>({ scope: [], key: '' });
  // Switch displayed graph when scope OR the active graph (Cells/Agents) changes, and load
  // it again after an undo or a redo.
  useEffect(() => {
    // EXPLICIT CONTROLS (R10) — a pick armed against a def that is no longer on
    // screen is a DEAD MODE, and a stranded one would bind into the WRONG def.
    // This ONE line covers all three cancel triggers the design requires: a
    // scope change, a graph swap, AND a model load (`modelVersion` is in this
    // effect's deps). Unmount is covered by the cleanup below.
    setControlPick(null);
    // HOVER HIGHLIGHT (R6) — a scope change, a Cells/Agents swap and a model
    // load all re-mount the node set, so a mark written for the old one would be
    // stranded on a reused element. The hovered-PORT channel is a module global
    // and must be dropped with it: it would otherwise name a handle of a node
    // that is no longer on the canvas.
    clearHoverRef.current();
    setHoveredPort(null);
    // EXPLICIT CONTROLS (R7) — mirror the open scope so a CLOSED INSTANCE of a
    // def that is open for editing renders its controls DISABLED instead of
    // letting an instance-side write be clobbered by the next debounce tick.
    setOpenMacroScope(currentScope);
    setCurrentPlace({ graph: activeGraph, scope: currentScope });
    const scopeId = currentScope[currentScope.length - 1] ?? 'root';
    const shown = shownGraphOf(model, scopeId, activeGraph);
    if (shown) {
      if (syncTimer.current) { clearTimeout(syncTimer.current); syncTimer.current = null; }
      const rfNodes = toRFNodes(shown.nodes), rfEdges = toRFEdges(shown.edges);
      syncedNodesRef.current = shown.nodes;
      syncedEdgesRef.current = shown.edges;
      nodesRef.current = rfNodes; // a write-back may come before the next render
      edgesRef.current = rfEdges;
      setNodes(rfNodes);
      setEdges(rfEdges);
    }
    // Persist the scope so a Modeler ↔ Simulator round-trip lands the user
    // back in the same scope they were editing. If we have a saved viewport
    // for the scope we're switching INTO, restore it; otherwise auto-fit.
    // Using setViewport (not setting `defaultViewport`) because the component
    // is already mounted — `defaultViewport` is initial-render only.
    setSavedCurrentScope(currentScope);
    const before = shownRef.current, key = [modelVersion, activeGraph, ...currentScope].join('/');
    shownRef.current = { scope: currentScope, key };
    const left = before.scope.filter(id => !currentScope.includes(id));
    if (left.length > 0) editModel(m => left.reduce(dropUntouched, m), { quiet: true });
    // Not over a state diagram: a fit of the empty canvas would wait for the first node of
    // the next graph, and show that one alone.
    if (key === before.key || diagramOfScope(scopeId)) return;
    const saved = getSavedGraphViewport(scopeId);
    const empty = !shownGraphOf(model, scopeId, activeGraph)?.nodes.length;
    const place = (tries: number): void => {
      const rf = rfInstance.current;
      if (shownRef.current.key !== key) return;
      if (rf && saved) { rf.setViewport(saved); return; }
      // Nothing to fit, or moved while it waited, by the user or by a jump to a node.
      if (!saved && (empty || getSavedGraphViewport(scopeId))) return;
      // The canvas may not have started, and a fit asked for too early shows only the
      // first node that is measured.
      const ready = rf && rf.getNodes().length > 0 && rf.getNodes().every(n => n.hidden || n.measured?.width);
      if (!ready && tries > 0) { setTimeout(place, 50, tries - 1); return; }
      void rf?.fitView(ownedGraph(model, scopeId) ? { maxZoom: 1 } : undefined); // often two or three nodes
    };
    setTimeout(place, 50, 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentScope, modelVersion, activeGraph]);

  // THE CANVAS FOLLOWS THE REDUCER. A model edit can rewrite node settings and
  // wires (a deleted tag option shifts every stored index); the canvas holds its own
  // copy and its next write-back would silently restore the old ones. Runs AFTER the
  // effect above, so a scope / graph / model swap has already re-based and is a
  // no-op here, as is this editor's own write-back.
  const shownScopeId = currentScope[currentScope.length - 1] ?? 'root';
  const shownGraph = shownGraphOf(model, shownScopeId, activeGraph);
  const shownModelNodes = shownGraph?.nodes, shownModelEdges = shownGraph?.edges;
  useEffect(() => {
    const baseNodes = syncedNodesRef.current, baseEdges = syncedEdgesRef.current;
    // What the MODEL changed; an array this editor wrote is not that.
    const nextNodes = shownModelNodes && !ownWritesRef.current.has(shownModelNodes) ? shownModelNodes : baseNodes;
    const nextEdges = shownModelEdges && !ownWritesRef.current.has(shownModelEdges) ? shownModelEdges : baseEdges;
    if (nextNodes === baseNodes && nextEdges === baseEdges) return;
    syncedNodesRef.current = nextNodes;
    syncedEdgesRef.current = nextEdges;
    // The refs too, not only the state: a write-back timer may fire before the
    // re-render that would refresh them.
    nodesRef.current = adoptModelConfigs(nodesRef.current, baseNodes, nextNodes);
    edgesRef.current = adoptModelEdges(edgesRef.current, baseEdges, nextEdges);
    setNodes(nds => adoptModelConfigs(nds, baseNodes, nextNodes));
    setEdges(eds => adoptModelEdges(eds, baseEdges, nextEdges));
  }, [shownModelNodes, shownModelEdges, setNodes, setEdges]);

  // EXPLICIT CONTROLS — Esc cancels pick mode, and the editor is torn down with
  // it cancelled (R10). ONE listener here rather than one per CaNode; it is
  // CAPTURE-phase on `document` with `stopPropagation` so it cannot also reach
  // the editor's own Escape handling (the KeyboardShortcutsOverlay precedent),
  // and it does nothing at all unless a pick is actually armed.
  //
  // DEV hook: React Flow ignores synthetic pointer events, so `__setControlPick`
  // is the only way to drive pick mode from a probe (the
  // `__openConnectionDropMenu` precedent).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !getControlPick()) return;
      e.stopPropagation();
      e.preventDefault();
      setControlPick(null);
    };
    document.addEventListener('keydown', onKey, true);
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__setControlPick = setControlPick;
      (window as unknown as Record<string, unknown>).__getControlPick = getControlPick;
      // R7 — the open-scope mirror drives whether a closed instance's controls
      // are writable. Only observable from a probe through a hook.
      (window as unknown as Record<string, unknown>).__getOpenMacroScope = getOpenMacroScope;
    }
    return () => {
      document.removeEventListener('keydown', onKey, true);
      setControlPick(null);
      // R7 — no editor, no open scope. Leaving a stale def id here would keep a
      // macro instance's controls disabled on a canvas that is no longer shown.
      setOpenMacroScope([]);
    };
  }, []);

  // Bond-Graph Agents: keep the active sub-tab on a graph that actually exists —
  // if Agents is turned off while on the Agents tab → back to Cells; if Grid Cells
  // is turned off (agents-only) while on the Cells tab → to Agents. The hidden pill
  // would otherwise strand the user on an empty/irrelevant graph. Mirrors the
  // variegated V-tab auto-switch.
  useEffect(() => {
    if (activeGraph === 'agents' && !model.topologyMode?.agents) setActiveGraph('cells');
    else if (activeGraph === 'overseer' && !model.overseerConfig?.enabled) {
      // Overseer turned off while its tab was active → fall back to a graph
      // that exists (Cells, or Agents for an agents-only model).
      setActiveGraph(model.topologyMode?.gridCells === false && model.topologyMode?.agents ? 'agents' : 'cells');
    }
    else if (activeGraph === 'cells' && model.topologyMode?.gridCells === false && model.topologyMode?.agents) setActiveGraph('agents');
  }, [activeGraph, model.topologyMode?.agents, model.topologyMode?.gridCells, model.overseerConfig?.enabled, setActiveGraph]);

  // Capture-phase mousedown on the viewport: snapshot the current multi-node
  // selection BEFORE React Flow's internal handlers run, so onNodeContextMenu
  // can decide whether to show the "Selection (N)" menu even when RF has
  // already collapsed the selection by the time `contextmenu` fires.
  // (mousedown precedes contextmenu in the DOM event order.)
  //
  // The same listener also detects modifier-held LMB-drags that start on the
  // pane and primes `boxSelectActiveRef` / `boxSelectModeRef` so that the
  // intercept inside `handleNodesChange` can convert React Flow's default
  // "replace" box-select into "add" (Shift) or "remove" (Ctrl/Meta).
  useEffect(() => {
    const el = document.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    // Live pointer position (client coords) tracked ONLY while a pane
    // box-select is in progress (the listener is added in downHandler and
    // removed in upHandler — there is NO always-on pointermove listener).
    // handleNodesChange reads it to test real DOM intersection. Capture phase
    // → runs before RF's synthetic onPointerMove that generates the box-select
    // changes, so the rect is current when those land.
    const moveHandler = (e: PointerEvent) => {
      const r = paneBoxRectRef.current;
      if (r) { r.x2 = e.clientX; r.y2 = e.clientY; }
    };
    const downHandler = (e: PointerEvent) => {
      // RMB: snapshot selection for the context-menu preservation fix.
      if (e.button === 2) {
        preSelectionRef.current = nodesRef.current
          .filter(n => n.selected)
          .map(n => n.id);
        return;
      }
      // LMB on the pane: detect modifier for box-select add/remove.
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      // Box-select only starts when the LMB-down lands on the pane itself
      // (not a node, edge, or any inner element). React Flow's own
      // selection-on-drag uses the same test.
      if (!target || !target.classList.contains('react-flow__pane')) {
        boxSelectActiveRef.current = false;
        boxSelectModeRef.current = 'replace';
        paneBoxDragRef.current = false;
        paneBoxRectRef.current = null;
        return;
      }
      paneBoxDragRef.current = true;
      paneBoxRectRef.current = { x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY };
      // Track the pointer ONLY for this gesture (removed in upHandler).
      document.addEventListener('pointermove', moveHandler, true);
      if (e.shiftKey) {
        boxSelectModeRef.current = 'add';
        boxSelectActiveRef.current = true;
      } else if (e.ctrlKey || e.metaKey) {
        boxSelectModeRef.current = 'remove';
        boxSelectActiveRef.current = true;
      } else {
        boxSelectModeRef.current = 'replace';
        boxSelectActiveRef.current = false;
      }
      if (boxSelectActiveRef.current) {
        preBoxSelectionRef.current = new Set(
          nodesRef.current.filter(n => n.selected).map(n => n.id),
        );
      }
    };
    const upHandler = () => {
      boxSelectActiveRef.current = false;
      paneBoxDragRef.current = false;
      paneBoxRectRef.current = null;
      document.removeEventListener('pointermove', moveHandler, true);
    };
    el.addEventListener('pointerdown', downHandler, true);
    // Listen on document so we catch releases outside the React Flow element.
    document.addEventListener('pointerup', upHandler, true);
    return () => {
      el.removeEventListener('pointerdown', downHandler, true);
      document.removeEventListener('pointermove', moveHandler, true);
      document.removeEventListener('pointerup', upHandler, true);
    };
  }, []);

  // (Removed: one-shot parentId scrub effect.) Even when it returned `nds`
  // unchanged, the setNodes call invalidated React Flow's internal
  // handleBounds for every node — which caused box-select to inadvertently
  // include any not-yet-remeasured node (including legitimate non-targets)
  // via `forceInitialRender = !handleBounds`. LOAD_MODEL migration + the
  // data.parentId strip in toRFNodes already handle fresh loads; legacy
  // HMR state can be recovered by a page reload.

  // --- Connection validation ---
  const isValidConnection = useCallback(
    (connection: Connection) => {
      // Prevent self-connections
      if (connection.source === connection.target) return false;

      // Parse handle categories
      const srcParsed = parseHandleId(connection.sourceHandle ?? '');
      const tgtParsed = parseHandleId(connection.targetHandle ?? '');
      if (!srcParsed || !tgtParsed) return false;

      // Prevent flow↔value cross-category connections
      if (srcParsed.category !== tgtParsed.category) return false;

      const currentEdges = edgesRef.current;

      // A reroute relays exactly ONE output, so its single input accepts at most
      // one incoming wire — for BOTH value and flow (flow inputs are otherwise
      // multi-occupancy, but a reroute is not a merge point: extra incoming wires
      // would be silently dropped at compile time). Reject a second incoming.
      const tgtNode = nodesRef.current.find(n => n.id === connection.target);
      if ((tgtNode?.data as Record<string, unknown> | undefined)?.nodeType === 'reroute') {
        const occupied = currentEdges.some(
          e => e.target === connection.target && e.targetHandle === connection.targetHandle,
        );
        if (occupied) return false;
      }

      // Prevent connecting to an already-connected value input (unless port is isArray).
      // Also enforce NeighborIndex type compatibility: a NI port may only connect to
      // another NI port or to an `any`-typed port. This is the only data-type rule
      // currently enforced by the connection validator (other types remain unchecked
      // for back-compat); it exists to prevent the silent list-position vs coord-idx
      // hazards that previously surfaced as wrong-cell lookups at runtime.
      if (tgtParsed.category === 'value') {
        const targetNode = nodesRef.current.find(n => n.id === connection.target);
        const targetNodeType = (targetNode?.data as Record<string, unknown> | undefined)?.nodeType as string | undefined;
        const targetDef = targetNodeType ? getNodeDef(targetNodeType) : undefined;
        const targetPort = targetDef?.ports.find(p => p.id === tgtParsed.portId);
        const isArrayPort = targetPort?.isArray;
        if (!isArrayPort) {
          const alreadyConnected = currentEdges.some(
            e => e.target === connection.target && e.targetHandle === connection.targetHandle,
          );
          if (alreadyConnected) return false;
        }

        // NeighborIndex compatibility check
        const sourceNode = nodesRef.current.find(n => n.id === connection.source);
        const sourceNodeType = (sourceNode?.data as Record<string, unknown> | undefined)?.nodeType as string | undefined;
        const sourceDef = sourceNodeType ? getNodeDef(sourceNodeType) : undefined;
        const sourcePort = sourceDef?.ports.find(p => p.id === srcParsed.portId);
        // Effective dataType — Get/Set Attribute + Get/Set Variable expose a `vector`
        // value port when the picked attr/var is a vector (the unified type-driven
        // port; shared with effectivePorts + CaNode via vectorPortDims). So a vector
        // attr read wires straight into a vector input (e.g. Break Vector).
        const srcCfg = (sourceNode?.data as { config?: Record<string, unknown> } | undefined)?.config;
        const tgtCfg = (targetNode?.data as { config?: Record<string, unknown> } | undefined)?.config;
        // Multi-attribute extra slots (`value_${i}`) resolve their vector-ness per
        // slot via slotVectorDims — the port-aware sibling of vectorPortDims — so a
        // vector attribute in an extra slot wires vector↔vector like the primary.
        const srcIsVec = (srcParsed.portId === 'value' && vectorPortDims(sourceNodeType ?? '', srcCfg, model))
          || slotVectorDims(sourceNodeType ?? '', srcParsed.portId, srcCfg, model);
        const tgtIsVec = (tgtParsed.portId === 'value' && vectorPortDims(targetNodeType ?? '', tgtCfg, model))
          || slotVectorDims(targetNodeType ?? '', tgtParsed.portId, tgtCfg, model);
        const srcType = srcIsVec ? 'vector' : sourcePort?.dataType;
        const tgtType = tgtIsVec ? 'vector' : targetPort?.dataType;
        // COMPOSITE RELAY resolution (valueSwitch): a relay's `result` carries a
        // composite when BOTH branches do, so the effective source type has to be
        // resolved through the wiring, not read off the static port. Built here
        // (per validation call, over the live nodes/edges) so it always sees the
        // current graph. See compositeRelay.ts — the compiler's `expandComposites`
        // uses the SAME resolver, so editor and lowering cannot disagree.
        const liveNodes = nodesRef.current;
        const nodeById = (id: string) => liveNodes.find(n => n.id === id);
        const typeOfNode = (id: string) =>
          ((nodeById(id)?.data as { nodeType?: string } | undefined)?.nodeType);
        const cfgOfNode = (id: string) =>
          ((nodeById(id)?.data as { config?: Record<string, unknown> } | undefined)?.config);
        const resolveComposite = makeCompositeTypeResolver({
          nodeTypeOf: typeOfNode,
          portCompositeType: (id, port) => {
            // A reroute is not a registry node — it carries the relayed wire's
            // own dataType in `node.data`, and `collapseReroutes` erases it long
            // before any lowering, so a rerouted composite is legal and must
            // resolve here (otherwise a vector could be rerouted but the reroute
            // could never be wired onward).
            return rerouteCompositeType(nodeById(id)?.data)
              ?? editorPortCompositeType(typeOfNode(id), port, 'output', cfgOfNode(id), model);
          },
          sourceOf: (id, port) => {
            const e = currentEdges.find(x => x.target === id && x.targetHandle === `input_value_${port}`);
            return e ? { nodeId: e.source, portId: (e.sourceHandle ?? '').replace(/^output_value_/, '') } : undefined;
          },
        });
        // Effective composite type of each side. The SOURCE resolves through
        // relays; the TARGET is composite either by its own type or, for a relay
        // BRANCH, by whatever the SIBLING branch already carries (undefined =
        // "still free", so the first composite wired in decides).
        const srcComposite = srcType === 'vector' || srcType === 'color'
          ? srcType
          : resolveComposite(connection.source!, srcParsed.portId);
        const siblingComposite = targetPort?.compositeCapable
          ? (() => {
            const other = RELAY_BRANCH_PORTS.find(bp => bp !== tgtParsed.portId);
            if (!other) return null;
            const e = currentEdges.find(x => x.target === connection.target && x.targetHandle === `input_value_${other}`);
            return e ? resolveComposite(e.source, (e.sourceHandle ?? '').replace(/^output_value_/, '')) : null;
          })()
          : null;
        const tgtIsNI = tgtType === 'neighborIndex';
        const srcIsNI = srcType === 'neighborIndex';
        if (tgtIsNI && sourcePort && srcType !== 'neighborIndex' && srcType !== 'any') {
          return false;
        }
        if (srcIsNI && targetPort && tgtType !== 'neighborIndex' && tgtType !== 'any') {
          return false;
        }
        // Composite-type (vector / color) compatibility — a composite port may
        // ONLY connect to the SAME composite type, never to a scalar or 'any'
        // port. A scalar into a vector (or a vector into a scalar/'any' sink) has
        // no meaning, and `expandComposites` can only lower vector→vector /
        // color→color wiring — so the editor must forbid the rest up front.
        for (const ct of ['vector', 'color'] as const) {
          // A composite source may ALSO feed a `compositeCapable` relay branch —
          // but only while the sibling branch is free or already carries the SAME
          // composite, so a relay can never end up with mismatched branches.
          if (srcComposite === ct && tgtType !== ct) {
            if (!targetPort?.compositeCapable) return false;
            if (siblingComposite && siblingComposite !== ct) return false;
            continue;
          }
          if (tgtType === ct && srcComposite !== ct) return false;
          // A SCALAR into a relay branch whose sibling already carries a composite
          // would make the relay's two branches disagree — refuse it here rather
          // than let the lowering meet a shape it cannot select component-wise.
          if (!srcComposite && siblingComposite === ct) return false;
        }
      }

      // Prevent duplicate connections (same source+target+handles)
      const hasDuplicate = currentEdges.some(
        e => e.source === connection.source && e.sourceHandle === connection.sourceHandle
          && e.target === connection.target && e.targetHandle === connection.targetHandle,
      );
      if (hasDuplicate) return false;

      // Cycle detection: BFS from target to see if it can reach source
      const visited = new Set<string>();
      const queue = [connection.target!];
      while (queue.length > 0) {
        const nodeId = queue.shift()!;
        if (nodeId === connection.source) return false; // cycle!
        if (visited.has(nodeId)) continue;
        visited.add(nodeId);
        for (const e of currentEdges) {
          if (e.source === nodeId && !visited.has(e.target)) {
            queue.push(e.target);
          }
        }
      }

      return true;
    },
    [model],  // model: vectorPortDims resolves a picked vector attr/var to a vector port
  );

  // --- Connection handler (no stealing — isValidConnection handles all checks) ---
  const onConnect = useCallback(
    (connection: Connection) => {
      pushCurrentSnapshot();
      setEdges(eds => addEdge(
        {
          ...connection,
          // Our own id: React Flow's default is built from the PORT names, and a
          // wire can move to another port of its node (adoptModelEdges).
          id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          style: { stroke: (connection.sourceHandle?.includes('flow') ? '#66bb6a' : '#4cc9f0'), strokeWidth: 2 },
        },
        eds,
      ));
      scheduleSync();
    },
    [setEdges, scheduleSync],
  );

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      // LIVE (Phase 4) — publish the node-DRAG gesture for the skip-blit guard.
      // React Flow's own `dragging` flag on the position changes is the signal
      // (true on every move tick, false exactly once on release), so there is
      // nothing to detect and nothing that can latch on: a drag that ends
      // outside the canvas still emits its `dragging: false`. While it is true
      // `SimulatorView` stops COMPOSITING the board (the worker keeps stepping
      // at full cadence) and draws once on the falling edge, so the drag stays
      // smooth beside a running simulation and the board is never left stale.
      // Published unconditionally — the consumer gates it on `live`, and a
      // module flag nobody reads costs nothing.
      {
        const posChanges = changes.filter(c => c.type === 'position') as Array<{ dragging?: boolean }>;
        if (posChanges.length > 0) {
          if (posChanges.some(c => c.dragging === true)) setLiveGraphDragging(true);
          else if (posChanges.some(c => c.dragging === false)) setLiveGraphDragging(false);
        }
      }
      // Block deletion of MacroInput/MacroOutput boundary nodes inside macro scope
      if (currentScopeRef.current.length > 1) {
        changes = changes.filter(c => {
          if (c.type === 'remove') {
            const node = nodesRef.current.find(n => n.id === c.id);
            const nt = (node?.data as Record<string, unknown> | undefined)?.nodeType;
            return nt !== 'macroInput' && nt !== 'macroOutput';
          }
          return true;
        });
      }

      // When the user starts a gesture INSIDE a group body, strip any group
      // SELECT-true changes — they're acting on inner content, not the
      // group. Deselects pass through so resetSelectedElements at threshold
      // crossing can clear any prior group selection. Box-selects started on
      // the empty pane keep RF's default behaviour (groups intersecting the
      // rect are selected normally).
      if (boxFromGroupRef.current) {
        changes = changes.filter(c => {
          if (c.type !== 'select' || !c.selected) return true;
          const node = nodesRef.current.find(n => n.id === c.id);
          return node?.type !== 'groupNode';
        });
      }

      // Native pane box-select: getNodesInside force-includes nodes whose
      // handle bounds aren't measured (forceInitialRender), IGNORING the rect —
      // so e.g. nodes re-created by the model sync after a group drag (a
      // position-only change never re-measures them) get spuriously selected by
      // an unrelated empty-canvas box-select. Re-verify each box-selected node's
      // real on-screen rect against the box and FLIP phantom select-TRUEs to
      // select-FALSE. We flip rather than drop because RF's
      // getSelectionChanges(mutateItem=true) already pre-mutated the internal
      // lookup; emitting a real select:false overrides it with a fresh ref (see
      // the modifier-intercept CRITICAL note below). Mirrors the in-group path.
      const boxRect = paneBoxRectRef.current;
      if (boxRect && paneBoxDragRef.current && changes.some(c => c.type === 'select' && c.selected)) {
        const wrapper = editorWrapperRef.current;
        if (wrapper) {
          const left = Math.min(boxRect.x1, boxRect.x2);
          const right = Math.max(boxRect.x1, boxRect.x2);
          const top = Math.min(boxRect.y1, boxRect.y2);
          const bottom = Math.max(boxRect.y1, boxRect.y2);
          changes = changes.map(c => {
            if (c.type !== 'select' || !c.selected) return c;
            const el = wrapper.querySelector(`.react-flow__node[data-id="${CSS.escape(c.id)}"]`);
            const r = el?.getBoundingClientRect();
            const hit = !!r && !(r.right < left || r.left > right || r.bottom < top || r.top > bottom);
            return hit ? c : { ...c, selected: false };
          });
        }
      }

      // Box-select modifier intercept. When the user started the LMB-drag on
      // the pane with Shift or Ctrl/Meta held, React Flow's default behavior
      // ("replace selection with intersected") is rewritten to:
      //   - Shift → pre ∪ box  (add intersected to existing selection)
      //   - Ctrl  → pre \ box  (remove intersected from existing selection)
      // The intercept runs on every per-tick batch of select changes so the
      // visible selection during the drag already reflects the modifier (no
      // flicker of the pre-existing selection during the drag).
      //
      // CRITICAL: React Flow's `getSelectionChanges(..., mutateItem=true)`
      // mutates the internal `nodeLookup` BEFORE these changes are dispatched
      // — every node RF emits a change for has its `internalNode.selected`
      // pre-mutated. If we drop or override one of those changes without
      // emitting a NEW select change for the same id, `applyNodeChanges`
      // won't create a new user-node reference for that id, and the next
      // `adoptUserNodes` pass will preserve the corrupted (mutated) internal
      // entry via its `checkEquality` shortcut. The visible state (from the
      // user-prop nodes) and the lookup (used by node drag, NodesSelection,
      // arrow-key move, etc.) drift apart, and only the most recently
      // touched nodes actually move on a subsequent drag. So we ALWAYS
      // emit a fresh select change for every id RF touched, with our
      // desired final value — guarantees a new ref → forced rebuild.
      if (boxSelectActiveRef.current && changes.some(c => c.type === 'select')) {
        const mode = boxSelectModeRef.current;
        const preSelected = preBoxSelectionRef.current;
        // boxSet = nodes RF wants selected after this tick's changes apply.
        // Compute by starting from the pre-tick state (nodesRef, which is
        // still on the previous render's data) and overlaying the changes.
        const boxSet = new Set<string>();
        for (const n of nodesRef.current) if (n.selected) boxSet.add(n.id);
        const touchedIds = new Set<string>();
        for (const c of changes) {
          if (c.type !== 'select') continue;
          touchedIds.add(c.id);
          if (c.selected) boxSet.add(c.id);
          else boxSet.delete(c.id);
        }
        // Desired final selection per mode.
        const finalSet = new Set<string>();
        if (mode === 'add') {
          preSelected.forEach(id => finalSet.add(id));
          boxSet.forEach(id => finalSet.add(id));
        } else if (mode === 'remove') {
          preSelected.forEach(id => { if (!boxSet.has(id)) finalSet.add(id); });
        }
        const nonSelect = changes.filter(c => c.type !== 'select');
        const newSelect: typeof changes = [];
        // (1) For every id RF touched, emit a select with our desired value
        //     even if it matches RF's value or the previous state — see the
        //     CRITICAL comment above. The new ref guarantees a clean rebuild.
        touchedIds.forEach(id => {
          newSelect.push({ type: 'select', id, selected: finalSet.has(id) });
        });
        // (2) For ids RF did NOT touch but where our desired state differs
        //     from the pre-tick state, emit our own select change. RF didn't
        //     mutate the lookup for these, so a normal diff is sufficient.
        for (const n of nodesRef.current) {
          if (touchedIds.has(n.id)) continue;
          const desired = finalSet.has(n.id);
          if (!!n.selected !== desired) {
            newSelect.push({ type: 'select', id: n.id, selected: desired });
          }
        }
        changes = [...nonSelect, ...newSelect];
      }

      // Ctrl-held alignment snap (PowerPoint-style). Runs BEFORE the group-drag
      // intercept so a snapped group position propagates to its members, and
      // overrides the 20px grid snap on whichever axis it engages. Anchors on
      // the UNION bbox of the moving node(s), so dragging a multi-selection
      // aligns the selection's outer edges/centers to nearby static nodes.
      if (ctrlHeldRef.current) {
        type PosChange = { type: 'position'; id: string; position: { x: number; y: number }; dragging?: boolean };
        const posChanges = changes.filter(
          c => c.type === 'position' && (c as PosChange).position,
        ) as PosChange[];
        const isDrag = posChanges.some(c => c.dragging === true);
        const isDragEnd = posChanges.some(c => c.dragging === false);
        if (posChanges.length > 0 && (isDrag || isDragEnd)) {
          const movingIds = new Set(posChanges.map(c => c.id));
          // Union bbox of the moving node(s) at their NEW (already-grid-snapped) positions.
          let uMinX = Infinity, uMinY = Infinity, uMaxX = -Infinity, uMaxY = -Infinity;
          for (const c of posChanges) {
            const n = nodesRef.current.find(nn => nn.id === c.id);
            const { w, h } = n ? nodeSize(n) : { w: 200, h: 100 };
            if (c.position.x < uMinX) uMinX = c.position.x;
            if (c.position.y < uMinY) uMinY = c.position.y;
            if (c.position.x + w > uMaxX) uMaxX = c.position.x + w;
            if (c.position.y + h > uMaxY) uMaxY = c.position.y + h;
          }
          if (uMinX !== Infinity) {
            const zoom = rfInstance.current?.getViewport().zoom ?? 1;
            const thr = ALIGN_SNAP_PX / Math.max(zoom, 0.05); // screen px → flow units
            // During a group drag the members translate WITH the group but
            // aren't in this tick's `movingIds` yet (the group-drag intercept
            // injects their changes below). Exclude them so the group can't
            // snap its edges to a child that's moving along with it.
            const groupMemberIds = groupDragRef.current
              ? new Set(groupDragRef.current.members.map(m => m.id))
              : null;
            const targets: AlignTarget[] = [];
            for (const n of nodesRef.current) {
              if (movingIds.has(n.id) || n.type === 'rerouteNode' || groupMemberIds?.has(n.id)) continue;
              const { w, h } = nodeSize(n);
              targets.push({ x: n.position.x, y: n.position.y, w, h });
            }
            const { dx, dy, guides } = computeAlignmentSnap(
              { minX: uMinX, minY: uMinY, maxX: uMaxX, maxY: uMaxY },
              targets,
              thr,
            );
            if (dx !== 0 || dy !== 0) {
              changes = changes.map(c =>
                c.type === 'position' && (c as PosChange).position && movingIds.has(c.id)
                  ? { ...c, position: { x: (c as PosChange).position.x + dx, y: (c as PosChange).position.y + dy } }
                  : c,
              ) as typeof changes;
            }
            if (isDrag && !sameGuides(alignGuidesRef.current, guides)) {
              alignGuidesRef.current = guides;
              setAlignGuides(guides);
            }
          }
        }
        if (isDragEnd) clearAlignGuides();
      }

      // Group drag intercept: when a group is being dragged, translate every
      // node whose center was inside the group's rect at drag-start by the
      // same per-tick delta. Membership is frozen for the drag duration so
      // nodes outside the rect at drag-start don't get sucked in mid-drag.
      const dragState = groupDragRef.current;
      if (dragState) {
        const groupChange = changes.find(
          c => c.type === 'position' && c.id === dragState.groupId && c.position,
        ) as { type: 'position'; id: string; position: { x: number; y: number } } | undefined;
        if (groupChange) {
          // Compute total delta from drag-start, NOT per-tick delta. nodesRef is
          // updated by a useEffect that fires after re-render, so during fast
          // pointer-move bursts it lags behind by one tick. Using
          // `member.start + totalDelta` (instead of `nodesRef.position + dx`)
          // makes each tick self-correcting against a stable reference and
          // keeps inner nodes locked to the group regardless of render timing.
          let totalDx = groupChange.position.x - dragState.startPos.x;
          let totalDy = groupChange.position.y - dragState.startPos.y;
          // Skip grid rounding while Ctrl alignment is engaged — the group's
          // position change was already alignment-snapped above, and members
          // must follow that exact (off-grid) delta.
          if (snapEnabled && !ctrlHeldRef.current) {
            totalDx = Math.round(totalDx / 20) * 20;
            totalDy = Math.round(totalDy / 20) * 20;
          }
          if (totalDx !== dragState.snapAccum.x || totalDy !== dragState.snapAccum.y) {
            dragState.snapAccum = { x: totalDx, y: totalDy };
            const alreadyMoving = new Set<string>();
            for (const c of changes) {
              if (c.type === 'position' && c.position) alreadyMoving.add(c.id);
            }
            const extra = dragState.members
              .filter(m => !alreadyMoving.has(m.id))
              .map(m => ({
                type: 'position' as const,
                id: m.id,
                position: { x: m.startX + totalDx, y: m.startY + totalDy },
                dragging: true,
              }));
            if (extra.length > 0) changes = [...changes, ...extra];
          }
        }
      }

      // Push undo snapshot for significant changes (before applying)
      const hasPositionEndChange = changes.some(
        c => c.type === 'position' && 'dragging' in c && !c.dragging,
      );
      const hasRemove = changes.some(c => c.type === 'remove');
      if (hasPositionEndChange || hasRemove) {
        pushCurrentSnapshot();
      }

      onNodesChange(changes);

      const needsSync = changes.some(
        c => c.type === 'remove' ||
             (c.type === 'position' && 'dragging' in c && !c.dragging) ||
             c.type === 'dimensions' ||
             c.type === 'replace',
      );
      if (needsSync) scheduleSync();
    },
    [onNodesChange, scheduleSync, snapEnabled, clearAlignGuides],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      // Box-select is nodes-only. During a pane-initiated LMB drag, React
      // Flow's box-select pointermove also generates select changes for every
      // edge connected to a boxed node (see @xyflow/react: it iterates the
      // connectionLookup and unions edges into `selectedEdgeIds`). The
      // semantics are awkward — an edge has two endpoints and there's no
      // sensible answer to "is the edge selected when only one end is" — so
      // we drop edge select changes for the duration of the pane drag.
      // Direct edge interactions (click, double-click) are unaffected because
      // their pointerdown lands on the edge, not the pane.
      if (paneBoxDragRef.current) {
        changes = changes.filter(c => c.type !== 'select');
      }
      if (changes.some(c => c.type === 'remove')) pushCurrentSnapshot();
      onEdgesChange(changes);
      if (changes.some(c => c.type === 'remove')) scheduleSync();
    },
    [onEdgesChange, scheduleSync, pushCurrentSnapshot],
  );

  // Group drag: snapshot contained nodes at drag-start so the handleNodesChange
  // intercept can translate them in lock-step with the group. Membership is
  // frozen for the drag duration — nodes whose center wasn't inside the rect
  // at drag-start won't be picked up mid-drag.
  const onNodeDragStart = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      // RULE TRACE (P4) — before the group-only early return: the trace tooltip
      // stands down for EVERY node drag, not just a group's.
      nodeDragActiveRef.current = true;
      setTraceHover(null);
      // HOVER HIGHLIGHT — same position, same reason: the stand-down must be
      // BEFORE the group-only early return, so it covers every node drag.
      clearHoverRef.current();
      if (node.type !== 'groupNode') return;
      const members: Array<{ id: string; startX: number; startY: number }> = [];
      for (const n of nodesRef.current) {
        if (n.id === node.id) continue;
        // Include nested group nodes too: a smaller group whose center sits
        // inside this group's rect should translate with it. Its own children
        // are collected independently (their centers are inside this rect as
        // well), so arbitrarily-deep nesting moves in lock-step without
        // recursion. Membership stays purely geometric — groups have no
        // parentId — matching how caNodes are already gathered.
        //
        // ⚠ The predicate itself lives in `autoLayout.ts` (`rectContainsCentre`)
        // because Organize's group contraction has to decide EXACTLY the same
        // set: it re-fits the group's rect around its members, and a rect fitted
        // to one set while the drag carries another is the group-desync bug
        // (risk R2 / decision G1). Pinned by verify-auto-layout section B.
        if (rectContainsCentre(layoutRectOf(node), layoutRectOf(n))) {
          members.push({ id: n.id, startX: n.position.x, startY: n.position.y });
        }
      }
      groupDragRef.current = {
        groupId: node.id,
        startPos: { x: node.position.x, y: node.position.y },
        snapAccum: { x: 0, y: 0 },
        members,
      };
      // Snapshot covers both group AND contained nodes so undo restores
      // everything in one step.
      pushCurrentSnapshot();
    },
    [],
  );

  const onNodeDragStop = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      nodeDragActiveRef.current = false;
      if (groupDragRef.current?.groupId === node.id) {
        groupDragRef.current = null;
      }
      clearAlignGuides();
    },
    [clearAlignGuides],
  );

  // --- Unified context menu ---
  // Compute the "logical" selection at menu-open time. The capture-phase
  // mousedown listener (see effect above) has already stashed the pre-RMB
  // selection into preSelectionRef BEFORE React Flow had a chance to collapse
  // it. Prefer that ref when it indicates a multi-selection containing the
  // right-clicked node; otherwise fall back to React Flow's live state.
  const resolveSelectionForMenu = useCallback(
    (rfSelected: Node[], nodeId: string | undefined): Node[] => {
      const pre = preSelectionRef.current;
      if (pre.length >= 2) {
        // RMB happened on or near a multi-selection. If a specific node was
        // clicked, only honour the snapshot when that node was part of it —
        // RMB on a node outside the selection should still target that node.
        if (!nodeId || pre.includes(nodeId)) {
          const map = new Map(nodesRef.current.map(n => [n.id, n]));
          const resolved = pre.map(id => map.get(id)).filter((n): n is Node => !!n);
          if (resolved.length >= 2) return resolved;
        }
      }
      return rfSelected;
    },
    [],
  );

  const openContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent, nodeId?: string) => {
      event.preventDefault();
      const bounds = (event.target as HTMLElement).closest('.react-flow')?.getBoundingClientRect();
      const rf = rfInstance.current;
      if (!bounds || !rf) return;
      const position = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });

      const selectedNodes = resolveSelectionForMenu(
        getNodes().filter(n => n.selected),
        nodeId,
      );

      let target: ContextMenuState['target'];

      if (nodeId) {
        // Right-clicked on a specific node
        if (selectedNodes.length >= 2 && selectedNodes.some(n => n.id === nodeId)) {
          // Node is part of a multi-selection
          target = { type: 'selection', nodeIds: selectedNodes.map(n => n.id) };
        } else {
          const node = getNodes().find(n => n.id === nodeId);
          const nodeData = node?.data as Record<string, unknown> | undefined;
          target = {
            type: 'node',
            nodeId,
            nodeType: (nodeData?.nodeType as string) || node?.type || '',
            isMacro: (nodeData?.nodeType as string) === 'macro',
            isGroup: node?.type === 'groupNode',
          };
        }
      } else if (selectedNodes.length >= 2) {
        // Right-clicked on pane with multi-selection active
        target = { type: 'selection', nodeIds: selectedNodes.map(n => n.id) };
      } else {
        target = { type: 'pane' };
      }

      pasteFlowPos.current = { x: position.x, y: position.y };
      setContextMenu({
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
        flowX: position.x,
        flowY: position.y,
        target,
      });
    },
    [getNodes, resolveSelectionForMenu],
  );

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => openContextMenu(event),
    [openContextMenu],
  );

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.stopPropagation();
      // Group nodes: RMB on the header strip opens the group menu; RMB anywhere
      // in the body opens the regular pane menu (Add Node / Comment / Group /
      // Macro / Paste …) so the user can build the graph while working inside a
      // group. The header is the only `[data-drag-handle]` within the group DOM.
      if (
        node.type === 'groupNode' &&
        !(event.target as HTMLElement).closest('[data-drag-handle="true"]')
      ) {
        openContextMenu(event);
        return;
      }
      // If React Flow's internal mousedown collapsed the multi-selection by
      // the time contextmenu fires, re-assert it from preSelectionRef so the
      // outline redraws on every previously-selected node and the menu uses
      // the same logical target. The preSelectionRef snapshot was taken in
      // the capture-phase mousedown listener BEFORE RF could modify state.
      const pre = preSelectionRef.current;
      if (pre.length >= 2 && pre.includes(node.id)) {
        const keep = new Set(pre);
        setNodes(nds => nds.map(n => (keep.has(n.id)
          ? (n.selected ? n : { ...n, selected: true })
          : (n.selected ? { ...n, selected: false } : n))));
      }
      openContextMenu(event, node.id);
    },
    [openContextMenu, setNodes],
  );

  // --- Clamp context menu to viewport bounds + submenu direction ---
  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) { setMenuPos(null); return; }
    const el = contextMenuRef.current;
    const parent = el.parentElement;
    if (!parent) return;
    const pw = parent.clientWidth;
    const ph = parent.clientHeight;
    const mw = el.offsetWidth;
    const mh = el.offsetHeight;
    let x = contextMenu.x;
    let y = contextMenu.y;
    if (x + mw > pw) x = Math.max(0, pw - mw - 4);
    if (y + mh > ph) y = Math.max(0, ph - mh - 4);
    // Signal submenu to flip direction if main menu is near edge
    const submenuWidth = 190; // min-width + border
    if (x + mw + submenuWidth > pw) {
      el.setAttribute('data-submenu-left', '');
    } else {
      el.removeAttribute('data-submenu-left');
    }
    if (y + 400 > ph) { // 400 = submenu max-height
      el.setAttribute('data-submenu-up', '');
    } else {
      el.removeAttribute('data-submenu-up');
    }
    setMenuPos({ x, y });
  }, [contextMenu]);

  // --- Context menu actions ---

  /** Core helper: insert a new node of `nodeType` at the given flow position.
   *  Config overrides are merged with the node type's defaultConfig.
   *  Optional `label` is shown above the header (matches the userLabel pattern used by
   *  Create-Macro-from-Selection). Returns the new node id, or null if blocked
   *  (e.g., Step singleton). Callers that only care about success/failure can
   *  treat any truthy return as success.
   *  `configOverrides` as a function is called after the snapshot for undo is taken: what it
   *  adds to the model (an imported macro) then goes and comes back with the node.
   *  Shared between the "Add Node" context menu and palette drag-drop. */
  const addNodeAtPosition = useCallback(
    (
      nodeType: string,
      position: { x: number; y: number },
      configOverrides?: Record<string, string | number | boolean> | (() => Record<string, string | number | boolean>),
      label?: string,
    ): string | null => {
      const def = getNodeDef(nodeType);
      if (!def || whyNotHere(nodeType, modelRef.current)) return null;
      // Singleton event roots — only one per graph (the compiler takes the first;
      // a duplicate Behaviour Step would be silently dead).
      if (SINGLETON_NODE_TYPES.has(nodeType)) {
        const dup = nodesRef.current.some(
          n => (n.data as Record<string, unknown>)?.nodeType === nodeType,
        );
        if (dup) return null;
      }
      pushCurrentSnapshot();
      const newId = generateNodeId(nodesRef.current);
      // Seed _port_<id> with each inline-widget port's defaultValue so the
      // collapsed-node title renders the correct default from t=0 (instead of
      // the hardcoded '0' fallback in CaNode.tsx). Compiler's getInlineValue
      // already falls back to port.defaultValue, so this is display-only —
      // but it also makes .gcaproj files self-contained.
      const seededConfig: Record<string, string | number | boolean> = { ...def.defaultConfig };
      for (const port of def.ports) {
        if (port.inlineWidget && port.defaultValue !== undefined) {
          const key = `_port_${port.id}`;
          if (seededConfig[key] === undefined) seededConfig[key] = port.defaultValue;
        }
      }
      const data: Record<string, unknown> = {
        nodeType: def.type,
        config: { ...seededConfig, ...(typeof configOverrides === 'function' ? configOverrides() : configOverrides) },
      };
      if (label) data.label = label;
      const newNode: Node = {
        id: newId,
        type: 'caNode',
        position,
        data,
      };
      setNodes(nds => [...nds, newNode]);
      scheduleSync();
      return newId;
    },
    [setNodes, scheduleSync],
  );

  /** Create a node / macro instance from a palette payload at a flow position.
   *  Shared by the palette drag-drop path (onPaletteDrop) and the Spacebar
   *  quick-add path (registered as the quickAddApi in graphState). */
  const spawnPalettePayload = useCallback(
    (payload: QuickAddPayload, pos: { x: number; y: number }) => {
      if (payload.kind === 'node' && typeof payload.nodeType === 'string') {
        addNodeAtPosition(payload.nodeType, pos);
      } else if (payload.kind === 'macro-project' && typeof payload.macroDefId === 'string') {
        const def = (model.macroDefs || []).find(m => m.id === payload.macroDefId);
        addNodeAtPosition('macro', pos, { macroDefId: payload.macroDefId }, def?.name);
      } else if (payload.kind === 'macro-default' && typeof payload.file === 'string') {
        // Default macros ship as static .gcamacro files — fetch, then import a
        // fresh-id clone into the model before instancing.
        const base = (import.meta.env.BASE_URL || '/');
        const file = payload.file;
        fetch(`${base}macros/${file}`)
          .then(r => (r.ok ? r.json() : null))
          .then(parsed => {
            if (!parsed?.macroDef) return;
            addNodeAtPosition('macro', pos, () => ({ macroDefId: importMacro(parsed.macroDef) }), parsed.macroDef.name);
          })
          .catch(() => { /* swallow — network/parse failure */ });
      }
    },
    [addNodeAtPosition, importMacro, model.macroDefs],
  );

  /** A diagram covers the canvas: nothing may be added to, or pasted into, what is behind it. */
  const onDiagram = useCallback(() => !!diagramOfScope(innermost(currentScopeRef.current)), []);

  // Register the Spacebar quick-add API (consumed by ModelerView + Palette).
  useEffect(() => {
    setQuickAddApi({
      getCursorFlowPos: () => {
        if (lastFlowMousePos.current) return lastFlowMousePos.current;
        const rect = editorWrapperRef.current?.getBoundingClientRect();
        const centre = rect
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
        return rfInstance.current?.screenToFlowPosition(centre) ?? { x: 0, y: 0 };
      },
      addFromPalette: (payload, pos) => { if (!onDiagram()) spawnPalettePayload(payload, pos); },
      // Spacebar: open the unified quick-add menu (options + focused search +
      // node list) at the cursor — same menu as a blank-canvas right-click.
      openQuickAddMenu: () => {
        const rf = rfInstance.current;
        const bounds = editorWrapperRef.current?.getBoundingClientRect();
        if (!rf || !bounds || onDiagram()) return;
        const client = lastClientMousePos.current ?? {
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        };
        const flow = rf.screenToFlowPosition(client);
        setContextMenu({
          x: client.x - bounds.left,
          y: client.y - bounds.top,
          flowX: flow.x,
          flowY: flow.y,
          target: { type: 'pane' },
        });
      },
    });
    return () => setQuickAddApi(null);
  }, [spawnPalettePayload, onDiagram]);

  /** Create a new node AND an edge connecting it to the connection-drop origin.
   *  Used by the connection-drop context menu (drag a link onto empty canvas →
   *  pick a node → spawn + auto-wire). */
  const addNodeAndConnect = useCallback(
    (
      nodeType: string,
      position: { x: number; y: number },
      origin: ConnectionOrigin,
      configOverrides?: Record<string, string | number | boolean>,
    ): string | null => {
      const def = getNodeDef(nodeType);
      if (!def || whyNotHere(nodeType, modelRef.current)) return null;
      if (SINGLETON_NODE_TYPES.has(nodeType)) {
        const dup = nodesRef.current.some(
          n => (n.data as Record<string, unknown>)?.nodeType === nodeType,
        );
        if (dup) return null;
      }
      // Resolved config drives effective ports for nodes whose port set depends
      // on config (e.g., GetModelAttribute r/g/b vs value via isColorAttr).
      const resolvedCfg: Record<string, unknown> = { ...def.defaultConfig, ...(configOverrides ?? {}) };
      // A node can be offered as compatible because SOME configuration exposes a
      // matching port (e.g. Get Random's Options input only exists in 'options'
      // mode) while its DEFAULT config hides it. Don't silently refuse the click
      // in that case — add the node unwired and let the user configure it.
      const targetPort = pickCompatiblePort(def, origin, resolvedCfg);
      pushCurrentSnapshot();
      const newId = generateNodeId(nodesRef.current);
      const seededConfig: Record<string, string | number | boolean> = { ...def.defaultConfig };
      for (const port of def.ports) {
        if (port.inlineWidget && port.defaultValue !== undefined) {
          const key = `_port_${port.id}`;
          if (seededConfig[key] === undefined) seededConfig[key] = port.defaultValue;
        }
      }
      const data: Record<string, unknown> = {
        nodeType: def.type,
        config: { ...seededConfig, ...(configOverrides || {}) },
      };
      const newNode: Node = { id: newId, type: 'caNode', position, data };
      setNodes(nds => [...nds, newNode]);

      if (!targetPort) {
        // No port compatible under the default config — node added without a wire.
        scheduleSync();
        return newId;
      }

      // Build the edge. origin.kind tells us which side the drag started from:
      // - kind === 'output': origin is the SOURCE, new node's port is the TARGET (input).
      // - kind === 'input':  new node's port is the SOURCE (output), origin is the TARGET.
      const sourceNodeId = origin.kind === 'output' ? origin.nodeId : newId;
      const targetNodeId = origin.kind === 'output' ? newId : origin.nodeId;
      const sourcePortId = origin.kind === 'output' ? origin.portId : targetPort.id;
      const targetPortId = origin.kind === 'output' ? targetPort.id : origin.portId;
      const sourceHandle = handleId({ id: sourcePortId, kind: 'output', category: origin.category });
      const targetHandle = handleId({ id: targetPortId, kind: 'input', category: origin.category });
      const edgeId = `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      const newEdge: Edge = {
        id: edgeId,
        source: sourceNodeId,
        target: targetNodeId,
        sourceHandle,
        targetHandle,
        style: { stroke: origin.category === 'flow' ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
      };
      // When the drag started FROM a single-connection value input that already
      // holds a wire, the new node's output must REPLACE it — a non-array value
      // input accepts only one connection (the limit isValidConnection enforces
      // for direct drops). This path bypasses isValidConnection (it builds the
      // edge directly), so strip any existing wire into the same target handle
      // first; otherwise the recommended-nodes menu silently double-connects.
      const replacingSingleInput =
        origin.kind === 'input' && origin.category === 'value' && !origin.isArray;
      setEdges(eds => addEdge(
        newEdge,
        replacingSingleInput
          ? eds.filter(e => !(e.target === targetNodeId && e.targetHandle === targetHandle))
          : eds,
      ));
      scheduleSync();
      return newId;
    },
    [setNodes, setEdges, scheduleSync],
  );

  // --- Reroute relay points -------------------------------------------------
  // A reroute is an editor-only dot on a wire (collapsed away at compile time,
  // see rerouteCollapse.ts). It always relays an OUTPUT, so it has one input
  // (the relayed wire) and any number of outputs. Built typed from the wire it
  // sits on; it's a normal draggable node (moves alone and within a multi-
  // selection). The press-and-hold gesture only CREATES one on a wire.

  const edgeStrokeFor = (category: 'flow' | 'value') =>
    category === 'flow' ? '#66bb6a' : '#4cc9f0';

  /** Build a fresh reroute RF node typed for the given wire category. */
  const makeRerouteNode = useCallback(
    (category: 'flow' | 'value', dataType: string | undefined, pos: { x: number; y: number }, label?: string): Node => ({
      id: generateNodeId(nodesRef.current),
      type: 'rerouteNode',
      position: { x: pos.x, y: pos.y },
      // The default label = the relayed port's name (or the upstream reroute's
      // label) — computed by the caller via defaultRerouteLabel. Rename can
      // change or clear it like any node label.
      data: { nodeType: 'reroute', portCategory: category, ...(dataType ? { dataType } : {}), ...(label ? { label } : {}), config: {} },
      selected: true,
    }),
    [],
  );

  /** Split an existing edge by inserting a reroute at `pos`. Returns the new
   *  reroute id (for the hold-drag to grab), or null if the edge is gone. The
   *  reroute relays the edge's source output, so chains form naturally when the
   *  split edge's source is itself a reroute. */
  const insertRerouteOnEdge = useCallback(
    (edgeId: string, pos: { x: number; y: number }): string | null => {
      const edge = edgesRef.current.find(e => e.id === edgeId);
      if (!edge || !edge.sourceHandle || !edge.targetHandle) return null;
      const sh = parseHandleId(edge.sourceHandle);
      if (!sh) return null;
      const category = sh.category;
      const srcNode = nodesRef.current.find(n => n.id === edge.source);
      const dataType = srcNode ? getOriginPortInfo(srcNode, sh.portId, modelRef.current)?.dataType : undefined;
      const reroute = makeRerouteNode(category, dataType, pos,
        defaultRerouteLabel(nodesRef.current, edgesRef.current, edge.source, sh.portId));
      const ts = Date.now().toString(36);
      const rnd = () => Math.random().toString(36).slice(2, 5);
      const inEdge: Edge = {
        id: `e_${ts}_ri_${rnd()}`,
        source: edge.source,
        target: reroute.id,
        sourceHandle: edge.sourceHandle,
        targetHandle: handleId({ id: 'in', kind: 'input', category }),
        style: { stroke: edgeStrokeFor(category), strokeWidth: 2 },
      };
      const outEdge: Edge = {
        id: `e_${ts}_ro_${rnd()}`,
        source: reroute.id,
        target: edge.target,
        sourceHandle: handleId({ id: 'out', kind: 'output', category }),
        targetHandle: edge.targetHandle,
        style: { stroke: edgeStrokeFor(category), strokeWidth: 2 },
      };
      // A freshly created reroute becomes the SOLE selection: deselect every
      // other node (and edge) so the reposition drag that immediately follows the
      // press-and-hold moves ONLY the reroute — not whatever the user happened to
      // have selected before starting the gesture (which pressing on a wire does
      // not otherwise clear).
      setNodes(nds => [...nds.map(n => (n.selected ? { ...n, selected: false } : n)), reroute]);
      setEdges(eds => [
        ...eds.filter(e => e.id !== edgeId).map(e => (e.selected ? { ...e, selected: false } : e)),
        inEdge,
        outEdge,
      ]);
      return reroute.id;
    },
    [makeRerouteNode, setNodes, setEdges],
  );

  /** Create a reroute from a connection-drop origin (drag a wire off an OUTPUT
   *  port, release on empty canvas, pick "Reroute"). Wires origin.out → R.in;
   *  the user continues wiring from R.out. */
  const addRerouteAndConnect = useCallback(
    (origin: ConnectionOrigin, pos: { x: number; y: number }) => {
      if (origin.kind !== 'output') return; // reroutes relay outputs only
      pushCurrentSnapshot();
      const category = origin.category;
      const reroute = makeRerouteNode(category, origin.dataType, pos,
        defaultRerouteLabel(nodesRef.current, edgesRef.current, origin.nodeId, origin.portId));
      const newEdge: Edge = {
        id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        source: origin.nodeId,
        target: reroute.id,
        sourceHandle: handleId({ id: origin.portId, kind: 'output', category }),
        targetHandle: handleId({ id: 'in', kind: 'input', category }),
        style: { stroke: edgeStrokeFor(category), strokeWidth: 2 },
      };
      // Freshly created reroute is the sole selection (see insertRerouteOnEdge).
      setNodes(nds => [...nds.map(n => (n.selected ? { ...n, selected: false } : n)), reroute]);
      setEdges(eds => addEdge(newEdge, eds));
      scheduleSync();
    },
    [makeRerouteNode, pushCurrentSnapshot, scheduleSync, setNodes, setEdges],
  );

  /** The `ConnectionOrigin` describing an edge's CONSUMER side (the port the wire
   *  lands on). The link-splice commit asks it whether the freshly inserted node
   *  has an OUTPUT that can take over the downstream connection — building it as
   *  a `kind: 'input'` origin is what makes `portsCompatible` apply its
   *  category / dataType / isArray / composite rules in the right orientation.
   *
   *  `getOriginPortInfo` answers null for a port with no static def (a macro
   *  instance's dynamic ports); fall back to the HANDLE's own category with an
   *  `any` dataType — the editor's permissive default — rather than refusing to
   *  reconnect at all. */
  /** The `ConnectionOrigin` describing an edge's SOURCE side (the port the wire
   *  leaves). The mirror of `consumerOriginOf`; same null-info fallback (a macro
   *  instance's dynamic ports have no static def, so fall back to the HANDLE's
   *  own category with an `any` dataType rather than refusing). */
  const sourceOriginOf = useCallback((edge: Edge): ConnectionOrigin | null => {
    const sh = edge.sourceHandle ? parseHandleId(edge.sourceHandle) : null;
    if (!sh) return null;
    const srcNode = nodesRef.current.find(n => n.id === edge.source);
    const info = srcNode ? getOriginPortInfo(srcNode, sh.portId, modelRef.current) : null;
    return {
      nodeId: edge.source,
      portId: sh.portId,
      kind: 'output',
      category: info?.category ?? sh.category,
      dataType: info?.dataType,
      isArray: info?.isArray,
      arrayCapable: info?.arrayCapable,
      compositeCapable: info?.compositeCapable,
    };
  }, []);

  const consumerOriginOf = useCallback((edge: Edge): ConnectionOrigin | null => {
    const th = edge.targetHandle ? parseHandleId(edge.targetHandle) : null;
    if (!th) return null;
    const tgtNode = nodesRef.current.find(n => n.id === edge.target);
    const info = tgtNode ? getOriginPortInfo(tgtNode, th.portId, modelRef.current) : null;
    return {
      nodeId: edge.target,
      portId: th.portId,
      kind: 'input',
      category: info?.category ?? th.category,
      dataType: info?.dataType,
      isArray: info?.isArray,
      arrayCapable: info?.arrayCapable,
      compositeCapable: info?.compositeCapable,
    };
  }, []);

  /** LINK SPLICE — insert a new node INTO an existing wire `S.out → T.in`
   *  (press-and-hold the wire, pick a node). Three edge changes + one node, under
   *  ONE undo snapshot, so Ctrl+Z restores the original wire AND removes the node
   *  in a single step:
   *    1. `S.out → N.<in>`  — `<in>` chosen by `pickCompatiblePort`, the SAME rule
   *       `addNodeAndConnect` uses for the connection-drop menu.
   *    2. the ORIGINAL edge is removed. It goes even when step 3 finds nothing —
   *       "splice in" means the old consumer is detached either way.
   *    3. `N.<out> → T.in` when N has an output compatible with the consumer's
   *       port. For a FLOW link that lands on `next` (DONE/NEXT), which every def
   *       lists BEFORE its branch ports — i.e. the documented pass-through
   *       semantics (`do → N`, `N.next → old target`) falls out of the same rule.
   *
   *  No cycle / duplicate check is needed: N is brand new, so neither new edge can
   *  duplicate an existing one, and `N → T` can only close a cycle if T could
   *  already reach S — which the pre-existing `S → T` edge rules out. The value
   *  input at T is single-occupancy again because the original edge is dropped in
   *  the same updater. A stale `edgeId` (the wire was deleted while the menu was
   *  open) is a no-op that pushes no snapshot. */
  const spliceNodeIntoEdge = useCallback(
    (edgeId: string, nodeType: string, pos: { x: number; y: number }) => {
      const def = getNodeDef(nodeType);
      if (!def) return;
      const edge = edgesRef.current.find(e => e.id === edgeId);
      if (!edge || !edge.sourceHandle || !edge.targetHandle) return;
      if (SINGLETON_NODE_TYPES.has(nodeType)
        && nodesRef.current.some(n => (n.data as Record<string, unknown>)?.nodeType === nodeType)) return;

      const origin = sourceOriginOf(edge);
      if (!origin) return;
      // Resolved config drives effective ports for nodes whose port set depends on
      // config (hiddenPorts, GetModelAttribute's r/g/b, …) — same as addNodeAndConnect.
      const resolvedCfg: Record<string, unknown> = { ...def.defaultConfig };
      const inPort = pickCompatiblePort(def, origin, resolvedCfg);
      const consumer = consumerOriginOf(edge);
      const outPort = consumer ? pickCompatiblePort(def, consumer, resolvedCfg) : null;

      pushCurrentSnapshot();
      const newId = generateNodeId(nodesRef.current);
      const seededConfig: Record<string, string | number | boolean> = { ...def.defaultConfig };
      for (const port of def.ports) {
        if (port.inlineWidget && port.defaultValue !== undefined) {
          const key = `_port_${port.id}`;
          if (seededConfig[key] === undefined) seededConfig[key] = port.defaultValue;
        }
      }
      // Drop the node so its INCOMING port lands on the held point, keeping the
      // wire visually continuous through the splice.
      const nodeY = inPort ? pos.y - estimateNewNodePortY(def, inPort) : pos.y;
      const newNode: Node = {
        id: newId,
        type: 'caNode',
        position: { x: pos.x, y: nodeY },
        data: { nodeType: def.type, config: seededConfig },
        // Sole selection, like a freshly inserted reroute: the node the user just
        // asked for is what a drag right afterwards moves.
        selected: true,
      };
      setNodes(nds => [...nds.map(n => (n.selected ? { ...n, selected: false } : n)), newNode]);

      const ts = Date.now().toString(36);
      const rnd = () => Math.random().toString(36).slice(2, 5);
      const added: Edge[] = [];
      if (inPort) {
        added.push({
          id: `e_${ts}_si_${rnd()}`,
          source: edge.source,
          target: newId,
          sourceHandle: edge.sourceHandle,
          targetHandle: handleId({ id: inPort.id, kind: 'input', category: origin.category }),
          style: { stroke: edgeStrokeFor(origin.category), strokeWidth: 2 },
        });
      }
      if (outPort && consumer) {
        added.push({
          id: `e_${ts}_so_${rnd()}`,
          source: newId,
          target: edge.target,
          sourceHandle: handleId({ id: outPort.id, kind: 'output', category: consumer.category }),
          targetHandle: edge.targetHandle,
          style: { stroke: edgeStrokeFor(consumer.category), strokeWidth: 2 },
        });
      }
      setEdges(eds => [
        ...eds.filter(e => e.id !== edgeId).map(e => (e.selected ? { ...e, selected: false } : e)),
        ...added,
      ]);
      scheduleSync();
    },
    [consumerOriginOf, sourceOriginOf, pushCurrentSnapshot, scheduleSync, setNodes, setEdges],
  );

  /** DISSOLVE reroutes — remove the dots but KEEP the wiring (Blender's term for
   *  the same operation). The editor-level inverse of the press-and-hold insert
   *  gesture: every consumer of a dissolved reroute's output is rewired straight
   *  to its upstream source, then the reroute and its now-dead edges go.
   *
   *  Only the SELECTED reroutes dissolve — a consumer lands on the nearest
   *  upstream source that is NOT itself dissolving, so the walk is transitive
   *  over the dissolved SET, exactly like the compiler's `collapseReroutes` is
   *  over all reroutes. With `A → R1 → R2 → B`: dissolve both ⇒ `A → B`;
   *  dissolve R1 alone ⇒ `A → R2 → B` (it stops at the surviving R2). That
   *  second case is the single-node reading of "dissolve this dot", which is why
   *  `dissolveReroute` below is just this with a one-element set.
   *
   *  BATCH SEMANTICS (the multi-selection menu's "Dissolve Reroutes"): ONE undo
   *  snapshot, ONE edge rewrite, ONE sync — never a loop over the single form,
   *  which would push a snapshot per reroute and read possibly-stale React state
   *  between them. Order-independent by construction: nothing is mutated while
   *  resolving, and the whole rewrite happens inside ONE setEdges updater over a
   *  consistent snapshot of the edge list.
   *
   *  Degenerate shapes fall out: a reroute with NO inbound edge just deletes
   *  (its consumers were relaying nothing — dangling through it — so their edges
   *  go too, exactly as `collapseReroutes` drops them), and one with no outbound
   *  edges likewise just deletes.
   *
   *  Duplicate suppression: a flow input accepts several incoming edges, so a
   *  consumer already wired BOTH directly from the source and through the
   *  reroute would end up with two identical edges. The rewritten edge is
   *  dropped when an identical (source, sourceHandle, target, targetHandle)
   *  already exists — the compiled result is unchanged either way, and a value
   *  input can't hit this at all (single-occupancy, enforced by
   *  `isValidConnection`). */
  const dissolveReroutes = useCallback((nodeIds: readonly string[]) => {
    // Only genuine reroutes dissolve — a mixed selection leaves every other node
    // (and its wiring) untouched.
    const targets = new Set<string>();
    for (const id of nodeIds) {
      const n = nodesRef.current.find(nn => nn.id === id);
      if (n && (n.data as Record<string, unknown> | undefined)?.nodeType === 'reroute') targets.add(id);
    }
    if (targets.size === 0) return;
    pushCurrentSnapshot();
    const ts = Date.now().toString(36);
    let seq = 0;
    setEdges(cur => {
      // Each dissolved reroute's single inbound edge names its upstream source
      // (first wins — reroute inputs are single-occupancy; defensive against a
      // hand-edited file with a stray extra wire, same rule as collapseReroutes).
      const inboundOf = new Map<string, Edge>();
      for (const e of cur) {
        if (targets.has(e.target) && !inboundOf.has(e.target)) inboundOf.set(e.target, e);
      }
      // Walk back through DISSOLVED reroutes to the first source that survives.
      // Memoized over the whole walked path; cycle-guarded (editor validation
      // prevents cycles, but a hand-edited file might not).
      type Src = { source: string; sourceHandle: Edge['sourceHandle'] };
      const memo = new Map<string, Src | null>();
      const resolve = (startId: string): Src | null => {
        const cached = memo.get(startId);
        if (cached !== undefined) return cached;
        const path: string[] = [];
        const seenIds = new Set<string>();
        let curId = startId;
        let result: Src | null = null;
        for (;;) {
          if (seenIds.has(curId)) { result = null; break; }        // cycle
          seenIds.add(curId);
          path.push(curId);
          const inb = inboundOf.get(curId);
          if (!inb) { result = null; break; }                      // nothing feeds it
          if (!targets.has(inb.source)) {                          // survives: stop here
            result = { source: inb.source, sourceHandle: inb.sourceHandle };
            break;
          }
          const next = memo.get(inb.source);                       // upstream already resolved?
          if (next !== undefined) { result = next; break; }
          curId = inb.source;                                      // keep walking the chain
        }
        for (const id of path) memo.set(id, result);
        return result;
      };

      const kept = cur.filter(e => !targets.has(e.source) && !targets.has(e.target));
      const seen = new Set(
        kept.map(e => `${e.source} ${e.sourceHandle ?? ''} ${e.target} ${e.targetHandle ?? ''}`),
      );
      const rewired: Edge[] = [];
      for (const e of cur) {
        if (!targets.has(e.source)) continue;  // not an outbound wire of a dissolved reroute
        if (targets.has(e.target)) continue;   // internal to the dissolved set: it just goes
        const real = resolve(e.source);
        if (!real) continue;                   // fed by nothing: the consumer edge goes too
        const key = `${real.source} ${real.sourceHandle ?? ''} ${e.target} ${e.targetHandle ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rewired.push({
          ...e,
          id: `e_${ts}_rd${seq++}_${Math.random().toString(36).slice(2, 5)}`,
          source: real.source,
          sourceHandle: real.sourceHandle,
          selected: false,
        });
      }
      return [...kept, ...rewired];
    });
    setNodes(nds => nds.filter(n => !targets.has(n.id)));
    scheduleSync();
  }, [pushCurrentSnapshot, scheduleSync, setNodes, setEdges]);

  /** Single-reroute dissolve (the node context-menu item + double-click on the
   *  dot). The one-element case of the batch: with nothing else in the set the
   *  transitive walk stops at the IMMEDIATE upstream source, which is exactly
   *  the historical single-node semantics. */
  const dissolveReroute = useCallback((nodeId: string) => {
    dissolveReroutes([nodeId]);
  }, [dissolveReroutes]);

  /** DISSOLVE NODE — the generalisation of "Dissolve Reroute" to an ordinary
   *  node: remove it, and reconnect each of its consumers straight to whatever
   *  fed it, wherever a COMPATIBLE pairing exists.
   *
   *  THE PAIRING RULE, stated once because everything else falls out of it —
   *  for each consumer of an output port, the pass-through source is the FIRST
   *  wired INPUT port whose source the editor would let you wire to that
   *  consumer, ordered: a port whose declared dataType matches the OUTPUT port
   *  the consumer was reading first, then declaration order. The dataType
   *  preference is what makes a Value Switch relay its BRANCH rather than its
   *  bool condition; for FLOW it never fires (neither side has a dataType), so a
   *  flow output pairs with `do` — i.e. the node is spliced OUT of the chain,
   *  the exact inverse of the press-and-hold link splice.
   *
   *  Compatibility is the editor's own `portsCompatible`, applied
   *  endpoint-to-endpoint (`endpointsCompatible`), so a pair it accepts is a
   *  pair `isValidConnection` would accept too. A consumer with NO compatible
   *  pairing is simply LEFT UNWIRED — never repointed onto a merely plausible
   *  source (the project's drop-never-repoint rule). Dissolving a node whose
   *  inputs are all unwired therefore degrades to a plain delete.
   *
   *  MULTIPLICITY: a FLOW consumer (or an `isArray` value consumer) takes EVERY
   *  compatible source of the chosen port — `A.next → N`, `B.next → N`,
   *  `N.next → C` dissolves to `A → C` AND `B → C`. A plain value consumer is
   *  single-occupancy, so it takes the FIRST compatible source only.
   *
   *  EVERY output port relinks, not just the main one. Dissolving a Conditional
   *  therefore makes its THEN and ELSE chains unconditional successors of
   *  whatever ran it, rather than orphaning them — "remove this node from the
   *  flow; everything it would have run now runs directly".
   *
   *  No cycle can be created: `S → T` replaces `S → N → T`, and if T could reach
   *  S the graph already had a cycle (which the connection validator prevents).
   *  Duplicate suppression + the value-input occupancy guard mirror
   *  `dissolveReroutes`. ONE undo snapshot, ONE edge rewrite, ONE sync. */
  const dissolveNode = useCallback((nodeId: string) => {
    const node = nodesRef.current.find(n => n.id === nodeId);
    if (!node || node.type !== 'caNode') return;
    const nd = node.data as { nodeType?: string; config?: Record<string, unknown> } | undefined;
    const nodeType = nd?.nodeType;
    if (!nodeType || !canDissolveNodeType(nodeType)) return;

    // Effective (post-hiddenPorts / dynamic) ports: a hidden port is not a
    // candidate pass-through, and its dataType is what the ordering reads.
    const eff = getEffectivePorts(nodeType, nd?.config, modelRef.current);
    const outPortById = new Map(eff.outputs.map(p => [p.id, p] as const));

    pushCurrentSnapshot();
    const ts = Date.now().toString(36);
    let seq = 0;
    setEdges(cur => {
      // Sources feeding each INPUT port, in edge order. Resolved from
      // `nodesRef` (untouched — the node is removed by the setNodes below).
      const sourcesByPort = new Map<string, { edge: Edge; origin: ConnectionOrigin }[]>();
      for (const e of cur) {
        if (e.target !== nodeId || !e.targetHandle) continue;
        const th = parseHandleId(e.targetHandle);
        const origin = th ? sourceOriginOf(e) : null;
        if (!th || !origin) continue;
        const list = sourcesByPort.get(th.portId);
        if (list) list.push({ edge: e, origin });
        else sourcesByPort.set(th.portId, [{ edge: e, origin }]);
      }

      const kept = cur.filter(e => e.source !== nodeId && e.target !== nodeId);
      const seen = new Set(
        kept.map(e => `${e.source} ${e.sourceHandle ?? ''} ${e.target} ${e.targetHandle ?? ''}`),
      );
      // Non-array VALUE inputs are single-occupancy. The dissolved node's own
      // edge into such a port is gone, so the slot is free — this guard only
      // bites a hand-edited file, or two of the node's outputs feeding one port.
      const occupied = new Set(
        kept.filter(e => e.targetHandle?.startsWith('input_value_'))
          .map(e => `${e.target} ${e.targetHandle}`),
      );

      const rewired: Edge[] = [];
      for (const e of cur) {
        if (e.source !== nodeId || e.target === nodeId) continue;
        const consumer = consumerOriginOf(e);
        if (!consumer) continue;
        const sh = e.sourceHandle ? parseHandleId(e.sourceHandle) : null;
        const outPort = sh ? outPortById.get(sh.portId) : undefined;
        const candidates = eff.inputs
          .filter(p => (sourcesByPort.get(p.id)?.length ?? 0) > 0)
          // Stable sort (ES2019+), so equal ranks keep declaration order.
          .sort((a, b) => rankPassThrough(a, outPort) - rankPassThrough(b, outPort));

        let chosen: { edge: Edge; origin: ConnectionOrigin }[] | null = null;
        for (const p of candidates) {
          const compatible = (sourcesByPort.get(p.id) ?? [])
            .filter(s => endpointsCompatible(s.origin, consumer));
          if (compatible.length > 0) { chosen = compatible; break; }
        }
        if (!chosen) continue;   // no compatible pairing — leave the consumer unwired

        const multi = consumer.category === 'flow' || consumer.isArray === true;
        for (const s of (multi ? chosen : chosen.slice(0, 1))) {
          if (s.origin.nodeId === e.target) continue;   // would be a self-connection
          const key = `${s.origin.nodeId} ${s.edge.sourceHandle ?? ''} ${e.target} ${e.targetHandle ?? ''}`;
          if (seen.has(key)) continue;
          const occKey = `${e.target} ${e.targetHandle ?? ''}`;
          if (!multi && consumer.category === 'value' && occupied.has(occKey)) continue;
          seen.add(key);
          if (!multi && consumer.category === 'value') occupied.add(occKey);
          rewired.push({
            ...e,
            id: `e_${ts}_dn${seq++}_${Math.random().toString(36).slice(2, 5)}`,
            source: s.origin.nodeId,
            sourceHandle: s.edge.sourceHandle,
            selected: false,
          });
        }
      }
      return [...kept, ...rewired];
    });
    setNodes(nds => nds.filter(n => n.id !== nodeId));
    scheduleSync();
  }, [consumerOriginOf, sourceOriginOf, pushCurrentSnapshot, scheduleSync, setNodes, setEdges]);

  /** MORPH INTO — retype a node IN PLACE (same id, position and user rename),
   *  mapping its config and re-pointing its wires through the spec's port maps.
   *  The table of what may become what — and how each config maps — lives in
   *  `nodeMorph.ts`; this is the engine every spec relies on:
   *
   *    - EVERY re-pointed edge is validated against the NEW node's EFFECTIVE
   *      ports with `portsCompatible`. An unmapped port, a port the new config
   *      hides, or an incompatible type ⇒ the edge is DROPPED, never repointed
   *      onto something merely plausible. (This is what makes Compare → Math
   *      safe: the result goes `bool` → `any`, so consumers survive, while
   *      Math → Compare narrows `any` → `bool` and a float consumer is dropped.)
   *    - An inline `_port_<old>` is carried to `_port_<new>` ONLY when the two
   *      ports' `inlineWidget` KINDS match — a number carried into a bool select
   *      renders blank and is one click from being lost.
   *    - Every remaining inline port is seeded with its `defaultValue`
   *      (`addNodeAtPosition`'s rule), so the morphed node is self-contained.
   *
   *  `updateNodeInternals` is nudged afterwards: two of the morphs (the two
   *  formula twins) keep the very same handle ids, so CaNode's port-signature
   *  effect would not fire, and the node's own size change is the only thing
   *  that would otherwise re-measure it. ONE undo snapshot, ONE sync. */
  const morphNode = useCallback((nodeId: string, spec: MorphSpec) => {
    const node = nodesRef.current.find(n => n.id === nodeId);
    if (!node || node.type !== 'caNode') return;
    const built = buildMorphContext(node, edgesRef.current);
    const newDef = getNodeDef(spec.to);
    if (!built || !newDef) return;
    if (!isNodeAvailable(newDef, modelRef.current) || whyNotHere(spec.to, modelRef.current)) return;
    if (SINGLETON_NODE_TYPES.has(spec.to)
      && nodesRef.current.some(n => n.id !== nodeId && (n.data as Record<string, unknown>)?.nodeType === spec.to)) return;
    const res = spec.build(built.ctx);
    if (!res) return;

    const newConfig: Record<string, string | number | boolean> = { ...res.config };
    const oldPortById = new Map(built.oldDef.ports.map(p => [p.id, p] as const));
    const newPortById = new Map(newDef.ports.map(p => [p.id, p] as const));
    for (const [oldId, newId] of Object.entries(res.inputMap)) {
      const key = `_port_${newId}`;
      if (newConfig[key] !== undefined) continue;          // the spec's own value wins
      const op = oldPortById.get(oldId);
      const np = newPortById.get(newId);
      if (!op?.inlineWidget || !np?.inlineWidget || op.inlineWidget !== np.inlineWidget) continue;
      const v = built.ctx.config[`_port_${oldId}`];
      if (v !== undefined) newConfig[key] = v;
    }
    for (const p of newDef.ports) {
      if (p.inlineWidget && p.defaultValue !== undefined && newConfig[`_port_${p.id}`] === undefined) {
        newConfig[`_port_${p.id}`] = p.defaultValue;
      }
    }

    const eff = getEffectivePorts(spec.to, newConfig, modelRef.current);
    const newIn = new Map(eff.inputs.map(p => [p.id, p] as const));
    const newOut = new Map(eff.outputs.map(p => [p.id, p] as const));

    pushCurrentSnapshot();
    const oldData = (node.data ?? {}) as Record<string, unknown>;
    // The user's rename (`data.label`) survives — only the type + config change.
    const newData: Record<string, unknown> = { ...oldData, nodeType: spec.to, config: newConfig };
    setNodes(nds => nds.map(n => (n.id === nodeId ? { ...n, data: newData } : n)));
    setEdges(cur => {
      const claimedIn = new Set<string>();
      const next: Edge[] = [];
      for (const e of cur) {
        const asTarget = e.target === nodeId;
        const asSource = e.source === nodeId;
        if (!asTarget && !asSource) { next.push(e); continue; }
        let edge = e;
        if (asTarget) {
          const th = e.targetHandle ? parseHandleId(e.targetHandle) : null;
          const mapped = th ? res.inputMap[th.portId] : undefined;
          const port = mapped ? newIn.get(mapped) : undefined;
          const src = port ? sourceOriginOf(e) : null;
          if (!port || !src) continue;
          if (!portsCompatible(src.category, 'output', src.dataType, src.isArray, src.arrayCapable, port, src.compositeCapable)) continue;
          const handle = handleId({ id: port.id, kind: 'input', category: port.category });
          if (port.category === 'value' && !port.isArray) {
            if (claimedIn.has(handle)) continue;           // two old ports → one new port
            claimedIn.add(handle);
          }
          edge = { ...edge, targetHandle: handle, style: { stroke: edgeStrokeFor(port.category), strokeWidth: 2 } };
        }
        if (asSource) {
          const sh = e.sourceHandle ? parseHandleId(e.sourceHandle) : null;
          const mapped = sh ? res.outputMap[sh.portId] : undefined;
          const port = mapped ? newOut.get(mapped) : undefined;
          const dst = port ? consumerOriginOf(e) : null;
          if (!port || !dst) continue;
          if (!portsCompatible(port.category, 'output', port.dataType, port.isArray, port.arrayCapable, originAsPort(dst), port.compositeCapable)) continue;
          edge = {
            ...edge,
            sourceHandle: handleId({ id: port.id, kind: 'output', category: port.category }),
            style: { stroke: edgeStrokeFor(port.category), strokeWidth: 2 },
          };
        }
        next.push(edge);
      }
      return next;
    });
    scheduleSync();
    requestAnimationFrame(() => updateNodeInternals(nodeId));
  }, [consumerOriginOf, sourceOriginOf, pushCurrentSnapshot, scheduleSync, setNodes, setEdges, updateNodeInternals]);

  /** The morphs offered for a node right now: those whose target type this model
   *  / graph can run, that would not duplicate a singleton, and whose `build`
   *  accepts the node's CURRENT config (Compare → Logical Expression declines a
   *  NeighborIndex comparison, for instance). Called from the context-menu
   *  render, so it reads the live `nodes` / `edges` state rather than the refs. */
  const morphOptionsFor = (nodeId: string): { spec: MorphSpec; label: string }[] => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node || node.type !== 'caNode') return [];
    const nodeType = (node.data as { nodeType?: string } | undefined)?.nodeType;
    const specs = nodeType ? NODE_MORPHS[nodeType] : undefined;
    if (!specs || specs.length === 0) return [];
    const built = buildMorphContext(node, edges);
    if (!built) return [];
    const out: { spec: MorphSpec; label: string }[] = [];
    for (const spec of specs) {
      const def = getNodeDef(spec.to);
      if (!def || !isNodeAvailable(def, model) || whyNotHere(spec.to, model)) continue;
      if (SINGLETON_NODE_TYPES.has(spec.to)
        && nodes.some(n => n.id !== nodeId && (n.data as Record<string, unknown>)?.nodeType === spec.to)) continue;
      if (!spec.build(built.ctx)) continue;
      out.push({ spec, label: displayNodeLabel(def) });
    }
    return out;
  };
  // Latest-ref so the DEV hook (registered once) never reads a stale graph.
  const morphOptionsForRef = useRef(morphOptionsFor);
  morphOptionsForRef.current = morphOptionsFor;

  /** Latest-ref for the link-splice menu opener. The press-and-hold listener is
   *  registered ONCE (empty dep array, so a gesture can never be interrupted by a
   *  re-registration mid-hold) and must not close over a stale opener; the real
   *  implementation is installed next to the context-menu machinery below and
   *  returns whether the menu actually opened. */
  const openLinkSpliceMenuRef = useRef<(edgeId: string, x: number, y: number) => boolean>(() => false);

  // Press-and-hold gesture to SPLICE a node into a wire: LMB-press on a wire and
  // hold ~0.55s to open the searchable add-node menu, filtered to the nodes
  // compatible with that wire's SOURCE (plus the Reroute entry). Picking one
  // wires it INTO the link; picking Reroute is the historical split-with-a-dot.
  // A quick click / drag below the hold threshold is left untouched, so wire
  // double-click-delete, edge selection, and RMB-pan all keep working.
  // Repositioning an EXISTING reroute is just a normal node drag (the node is
  // draggable), so it also moves as part of a multi-selection — the gesture
  // deliberately only targets edges, never reroute nodes. Mirrors the
  // capture-phase pattern of the RMB-through-edges handler above.
  useEffect(() => {
    const wrapper = editorWrapperRef.current;
    if (!wrapper) return;
    const HOLD_MS = 550;
    const MOVE_TOL = 6; // px; movement beyond this before the hold fires cancels

    type Gesture = {
      edgeId: string;           // the wire being split
      startX: number; startY: number;
      timer: number;
    };
    let g: Gesture | null = null;

    function teardownListeners() {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    }
    function cancel() {
      if (g) window.clearTimeout(g.timer);
      g = null;
      teardownListeners();
    }
    function fire(cx: number, cy: number) {
      if (!g) return;
      const edgeId = g.edgeId;
      // The gesture is done the moment the menu opens — the pointer is still
      // down, but everything from here is menu interaction. Its pointerup would
      // otherwise reach the wrapper's onClick and close the menu we just opened,
      // hence the suppression flag (same as the connection-drop menu).
      cancel();
      if (!openLinkSpliceMenuRef.current(edgeId, cx, cy)) return;
      suppressNextEditorClickRef.current = true;
    }
    function onMove(e: PointerEvent) {
      if (!g) return;
      const dx = e.clientX - g.startX, dy = e.clientY - g.startY;
      if (dx * dx + dy * dy > MOVE_TOL * MOVE_TOL) cancel();
    }
    function onUp() {
      cancel();
    }
    function onDown(e: PointerEvent) {
      if (e.button !== 0 || g) return; // LMB only; ignore re-entrancy
      const target = e.target as Element | null;
      if (!target) return;
      // Only wires trigger the hold. Existing reroutes use normal node drag, so
      // we never intercept them here (that's what lets a selection carry them).
      const edgeEl = target.closest('.react-flow__edge');
      if (!edgeEl) return;
      const edgeId = edgeEl.getAttribute('data-id');
      if (!edgeId) return;
      // HOVER HIGHLIGHT stand-down: the press either selects the wire (whose red
      // stroke outranks the hover by `:not(.selected)`) or opens the splice menu
      // over it, and `mouseleave` may never come. The wire is re-lit by
      // `onHoverEdgeMove` as soon as the pointer moves on it again.
      clearHoverRef.current();
      g = {
        edgeId,
        startX: e.clientX,
        startY: e.clientY,
        timer: window.setTimeout(() => fire(e.clientX, e.clientY), HOLD_MS),
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
      // No stopPropagation here: let React Flow handle selection during the hold.
    }
    wrapper.addEventListener('pointerdown', onDown, true);
    return () => { wrapper.removeEventListener('pointerdown', onDown, true); cancel(); };
  }, []);

  /** After a snap-to-port node has been added, schedule a one-shot
   *  `requestAnimationFrame` that measures the actual port positions in the
   *  DOM (the heuristic estimate may have been a few px off vertically or
   *  horizontally, e.g. when the new node has unusual port layout / non-
   *  standard width) and applies a precise correction to the node's position.
   *  Visually this typically arrives within one frame of the spawn so the
   *  user sees an aligned wire from the start. */
  const scheduleSnapRefinement = useCallback(
    (newNodeId: string, snap: ConnectionOrigin, matchPort: PortDef) => {
      requestAnimationFrame(() => {
        const targetScreen = getPortScreenCentre(snap.nodeId, snap.portId, snap.kind, snap.category);
        const newPortScreen = getPortScreenCentre(
          newNodeId,
          matchPort.id,
          matchPort.kind,
          matchPort.category,
        );
        if (!targetScreen || !newPortScreen) return;
        const screenToFlow = (p: { x: number; y: number }) =>
          rfInstance.current?.screenToFlowPosition(p) ?? p;
        // Desired SCREEN position of the new node's port: a small gap from
        // the target port on the correct side, same vertical y.
        const gapScreen = SNAP_GAP_FLOW; // ~px at zoom=1; close enough at other zooms
        const desiredX = snap.kind === 'input'
          ? targetScreen.x - gapScreen
          : targetScreen.x + gapScreen;
        const desiredY = targetScreen.y;
        // Convert both the desired-port-position and the actual-port-position
        // to flow coords, take the delta, and apply it to the node's current
        // flow position. This avoids having to know the node's top-left
        // relative to its measured rect (which depends on RF transforms).
        const desiredFlow = screenToFlow({ x: desiredX, y: desiredY });
        const actualFlow = screenToFlow(newPortScreen);
        const dx = desiredFlow.x - actualFlow.x;
        const dy = desiredFlow.y - actualFlow.y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
        setNodes(nds => nds.map(n =>
          n.id === newNodeId
            ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
            : n,
        ));
        scheduleSync();
      });
    },
    [setNodes, scheduleSync],
  );

  // --- Palette drag-drop handlers ---

  const onPaletteDragOver = useCallback((e: React.DragEvent) => {
    const types = e.dataTransfer.types;
    if (onDiagram()) return;
    if (!types.includes('application/genesisca-palette') && !types.includes(MODEL_ELEMENT_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, [onDiagram]);

  const onPaletteDrop = useCallback((e: React.DragEvent) => {
    // Model element drag (Attributes/Neighborhoods/Mappings/Indicators panels)
    // takes priority — opens a categorized context menu of related nodes.
    const elemRaw = e.dataTransfer.getData(MODEL_ELEMENT_DRAG_MIME);
    if (elemRaw) {
      e.preventDefault();
      let payload: ModelElementDragPayload | null = null;
      try { payload = JSON.parse(elemRaw) as ModelElementDragPayload; } catch { /* swallow */ }
      if (!payload) {
        setCurrentModelElementDrag(null);
        return;
      }
      const flowPos = rfInstance.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      if (!flowPos) {
        setCurrentModelElementDrag(null);
        return;
      }
      const bounds = (e.currentTarget as HTMLElement).getBoundingClientRect();
      pasteFlowPos.current = { x: flowPos.x, y: flowPos.y };
      // Snap-to-port: if the drop landed within the snap radius of any
      // currently-highlighted handle, capture it so the menu can filter to
      // nodes that can auto-connect there.
      const snapTarget = findNearestCompatibleHandle(
        compatibleHandlesForDrag,
        e.clientX, e.clientY,
        PANEL_DRAG_SNAP_RADIUS_PX,
      );
      let snapToPort: ConnectionOrigin | undefined;
      if (snapTarget) {
        // Resolve dataType + isArray by looking up the live node's effective ports.
        const node = nodesRef.current.find(n => n.id === snapTarget.nodeId);
        const nd = node?.data as { nodeType?: string; config?: Record<string, unknown> } | undefined;
        if (nd?.nodeType) {
          const eff = getEffectivePorts(nd.nodeType, nd.config ?? {});
          const port = [...eff.inputs, ...eff.outputs].find(p => p.id === snapTarget.portId && p.kind === snapTarget.kind && p.category === snapTarget.category);
          if (port) {
            snapToPort = {
              nodeId: snapTarget.nodeId,
              portId: snapTarget.portId,
              kind: snapTarget.kind,
              category: snapTarget.category,
              dataType: port.dataType,
              isArray: port.isArray,
              arrayCapable: port.arrayCapable,
            };
          }
        }
      }

      // Pre-compute the resolved-candidate list. If snap is present and only
      // one related-node candidate would survive the compatibility filter,
      // skip the menu entirely and create the node directly — the menu would
      // just be a single-button click anyway.
      const resolved = resolveDropCandidates(payload, snapToPort, model);
      if (snapToPort && resolved.length === 1 && !resolved[0]!.why) {
        const { entry, def, matchPort } = resolved[0]!;
        const cfg: Record<string, string | number | boolean> = {
          [entry.configKey]: payloadElementId(payload),
          ...(entry.extraConfig ?? {}),
        };
        if (payload.kind === 'model-attribute') cfg.isColorAttr = payload.isColor;
        const screenToFlow = (p: { x: number; y: number }) =>
          rfInstance.current?.screenToFlowPosition(p) ?? p;
        const targetScreen = getPortScreenCentre(
          snapToPort.nodeId, snapToPort.portId, snapToPort.kind, snapToPort.category,
        );
        const pos = matchPort
          ? computeSnapPosition(snapToPort, targetScreen, def, matchPort, screenToFlow, flowPos)
          : flowPos;
        const newId = addNodeAndConnect(def.type, pos, snapToPort, cfg);
        if (newId && matchPort) {
          scheduleSnapRefinement(newId, snapToPort, matchPort);
        }
        setCurrentModelElementDrag(null);
        return;
      }

      setContextMenu({
        x: e.clientX - bounds.left,
        y: e.clientY - bounds.top,
        flowX: flowPos.x,
        flowY: flowPos.y,
        target: { type: 'model-element-drop', element: payload, snapToPort },
      });
      // Clear the highlight state — the drop is done.
      setCurrentModelElementDrag(null);
      return;
    }

    const raw = e.dataTransfer.getData('application/genesisca-palette');
    if (!raw) return;
    e.preventDefault();
    let payload: { kind: string; [k: string]: unknown };
    try { payload = JSON.parse(raw); } catch { return; }

    const pos = rfInstance.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    if (!pos) return;

    spawnPalettePayload(payload as QuickAddPayload, pos);
  }, [addNodeAtPosition, addNodeAndConnect, scheduleSnapRefinement, spawnPalettePayload]);

  // --- Macro export / import ---

  /** Pending macro export — the collected references awaiting the opt-out dialog. */
  const [macroExport, setMacroExport] = useState<
    { def: MacroDef; nested: MacroDef[]; collected: CollectedReferences } | null
  >(null);

  /** Write the `.gcamacro`. `selected` (absent ⇒ everything carryable) picks
   *  which collected elements ride along; the rest dangle on import, which is
   *  exactly the pre-feature behaviour. */
  const writeMacroFile = useCallback((
    def: MacroDef, nested: MacroDef[], collected: CollectedReferences | null, selected?: Set<string>,
  ) => {
    const references = collected ? buildReferenceBundle(collected, selected) : undefined;
    // The graphs of a state diagram stay behind with their tag.
    const travelling = defsWithDiagramsOf([def, ...nested], id => !selected || selected.has(id)).slice(1);
    const file = buildMacroFile(def, { nested: travelling, references, origin: macroOriginOf(model) });
    const safeName = def.name.trim().replace(/[^a-z0-9-_ ]+/gi, '').replace(/\s+/g, '-').toLowerCase() || 'macro';
    void downloadMacroFile(file, `${safeName}.gcamacro`)
      .catch(err => console.error('Macro export failed', err));
  }, [model]);

  /** Export the macro referenced by the right-clicked macro node as a .gcamacro
   *  file, carrying every model element its subgraph references (+ the nested
   *  defs it instantiates, and the graphs of the state diagrams it runs or asks). References the user unchecks are simply left out. */
  const exportMacro = useCallback(() => {
    if (!contextMenu || contextMenu.target.type !== 'node' || !contextMenu.target.isMacro) return;
    const node = nodesRef.current.find(n => n.id === (contextMenu.target as { nodeId: string }).nodeId);
    const cfg = (node?.data as { config?: Record<string, unknown> } | undefined)?.config;
    const macroDefId = cfg?.macroDefId as string | undefined;
    const def = (model.macroDefs || []).find(m => m.id === macroDefId);
    if (!def) { setContextMenu(null); return; }
    setContextMenu(null);

    const { defs, model: from } = collectMacroExport(def, model);
    const nested = defs.slice(1);
    const collected = collectMacroReferences(defs, from);
    // Nothing to decide ⇒ no dialog, and (with no nested defs either) the file
    // is byte-identical to the one this app has always written.
    if (collected.refs.length === 0) { writeMacroFile(def, nested, null); return; }
    setMacroExport({ def, nested, collected });
  }, [contextMenu, model, writeMacroFile]);

  /** Hidden file input that the "Import Macro..." menu item triggers. */
  const importMacroInputRef = useRef<HTMLInputElement>(null);
  const pendingImportPos = useRef<{ x: number; y: number } | null>(null);

  const triggerImportMacro = useCallback(() => {
    if (!contextMenu) return;
    pendingImportPos.current = { x: contextMenu.flowX, y: contextMenu.flowY };
    setContextMenu(null);
    // Defer click so the context menu state finishes resetting first
    setTimeout(() => importMacroInputRef.current?.click(), 0);
  }, [contextMenu]);

  /** Pending macro import — the resolution plan awaiting the dialog. */
  const [macroImportState, setMacroImportState] = useState<
    { plan: ImportPlan; pos: { x: number; y: number } } | null
  >(null);

  /** Apply a resolved plan: ONE atomic dispatch carrying the rewritten defs AND
   *  the elements they now name, then instance the macro. The new top-level def
   *  id is `defs[0].id`, so nothing is read back out of state. */
  const commitMacroImport = useCallback((
    plan: ImportPlan, rows: ImportRow[], pos: { x: number; y: number },
  ) => {
    const applied = applyImportPlan({ ...plan, rows }, model);
    const top = applied.defs[0]!;
    addNodeAtPosition('macro', pos, () => {
      importMacroBundle(applied.defs, applied.elements);
      return { macroDefId: top.id };
    }, top.name);
    // D8 — whatever a remap could not carry over by NAME is REPORTED, never
    // guessed at. The compile gate + the amber badges are the other half.
    if (applied.notices.length > 0) console.warn(`Macro import — ${applied.notices.join('; ')}`);
  }, [model, importMacroBundle, addNodeAtPosition]);

  /** THE one macro-import path: read → parse → plan → (dialog | straight
   *  through). Shared by the "Import Macro…" file picker AND an OS drag-and-drop
   *  of a `.gcamacro` onto the app, so the two behave identically. */
  const importMacroFile = useCallback((file: File, pos: { x: number; y: number }) => {
    file.text().then(text => {
      // ONE reader for the format (`parseMacroFile`), which never gates on
      // `schemaVersion` and drops any malformed optional field.
      let parsed: ReturnType<typeof parseMacroFile>;
      try {
        parsed = parseMacroFile(text);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Invalid .gcamacro file');
        return;
      }
      const plan = planImport(parsed, model);
      // NO unresolved reference ⇒ NO dialog. The import is exactly today's — and
      // this is what keeps every existing `.gcamacro` (and a re-import into the
      // model the macro came from) on the historical path.
      if (!planNeedsDialog(plan)) { commitMacroImport(plan, plan.rows, pos); return; }
      setMacroImportState({ plan, pos });
    });
  }, [model, commitMacroImport]);

  const handleMacroFileSelected = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const finalPos = pendingImportPos.current ?? { x: 0, y: 0 };
    pendingImportPos.current = null;
    importMacroFile(file, finalPos);
  }, [importMacroFile]);

  // A `.gcamacro` dropped anywhere on the app (App.tsx routes every OS file
  // drop). App.tsx stashes it in a module-level slot and switches to the
  // Modeler, so this drains BOTH on mount (the editor did not exist when the
  // drop happened) and from the event (it did). `takePendingMacroImport` clears
  // the slot, so whichever runs first wins and the other is a no-op.
  const macroDrainRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drainPendingMacroImport = useCallback((attempt = 0) => {
    if (macroDrainRetry.current !== null) { clearTimeout(macroDrainRetry.current); macroDrainRetry.current = null; }
    // PEEK, never consume, until we can actually place a node. On a FRESH mount
    // (the drop happened on another tab) React Flow has not run its own init
    // yet, so `rfInstance` is null / the wrapper measures 0 — consuming here
    // would drop the macro at flow (0,0) instead of the viewport centre. Retry
    // for ~40 frames, then place it wherever we can rather than lose the file.
    if (!hasPendingMacroImport()) return;
    const rf = rfInstance.current;
    const bounds = editorWrapperRef.current?.getBoundingClientRect();
    if ((!rf || !bounds || bounds.width === 0) && attempt < MACRO_DRAIN_MAX_ATTEMPTS) {
      macroDrainRetry.current = setTimeout(() => {
        macroDrainRetry.current = null;
        drainPendingMacroImportRef.current(attempt + 1);
      }, 16);
      return;
    }
    const pending = takePendingMacroImport();
    if (!pending) return;
    // Coords are carried only for a drop made while the Modeler was already
    // active; honour them when they really land on the canvas, else drop the
    // macro at the graph's viewport centre.
    const inside = pending.clientX !== undefined && pending.clientY !== undefined && bounds
      && pending.clientX >= bounds.left && pending.clientX <= bounds.right
      && pending.clientY >= bounds.top && pending.clientY <= bounds.bottom;
    const client = inside
      ? { x: pending.clientX!, y: pending.clientY! }
      : bounds && bounds.width > 0
        ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    importMacroFile(pending.file, rf?.screenToFlowPosition(client) ?? { x: 0, y: 0 });
  }, [importMacroFile]);

  // Latest-ref so the once-registered listener never acts on a stale closure.
  const drainPendingMacroImportRef = useRef(drainPendingMacroImport);
  drainPendingMacroImportRef.current = drainPendingMacroImport;
  useEffect(() => {
    const onImportMacroFile = () => drainPendingMacroImportRef.current();
    window.addEventListener('genesis-import-macro-file', onImportMacroFile);
    // Mount drain: the drop that armed this happened on another tab, so the
    // event fired before this editor existed.
    const t = setTimeout(() => drainPendingMacroImportRef.current(), 0);
    return () => {
      window.removeEventListener('genesis-import-macro-file', onImportMacroFile);
      clearTimeout(t);
      if (macroDrainRetry.current !== null) { clearTimeout(macroDrainRetry.current); macroDrainRetry.current = null; }
    };
  }, []);

  const duplicateNode = useCallback((linked = false) => {
    if (!contextMenu || contextMenu.target.type !== 'node') return;
    const targetNodeId = contextMenu.target.type === 'node' ? contextMenu.target.nodeId : '';
    const sourceNode = nodes.find(n => n.id === targetNodeId);
    if (!sourceNode) return;
    // Singleton: don't duplicate Step nodes
    const srcType = (sourceNode.data as Record<string, unknown>)?.nodeType;
    if (srcType === 'step') { setContextMenu(null); return; }
    pushCurrentSnapshot();

    // Macro instances: plain Duplicate (linked === false) clones the MacroDef
    // with fresh IDs so the copy is INDEPENDENT — editing one no longer affects
    // the other, and Undo Macro on one can't remove a def the other relies on.
    // "Duplicate Linked" (linked === true) keeps the same macroDefId, producing
    // a mirror copy: editing one's internals updates all linked instances.
    // (undoMacro ref-counts before removing a def, so shared defs are safe.)
    let clonedMacroDefId: string | undefined;
    if (srcType === 'macro' && !linked) {
      const srcConfig = (sourceNode.data as Record<string, unknown>).config as Record<string, unknown> | undefined;
      const srcMacroDefId = srcConfig?.macroDefId as string | undefined;
      const srcDef = srcMacroDefId
        ? (model.macroDefs || []).find(m => m.id === srcMacroDefId)
        : undefined;
      if (srcDef) {
        clonedMacroDefId = importMacro(srcDef);
      }
    }

    setNodes(nds => {
      const id = generateNodeId(nds);
      const dupData = JSON.parse(JSON.stringify(sourceNode.data)) as Record<string, unknown>;
      if (clonedMacroDefId) {
        const cfg = (dupData.config as Record<string, unknown> | undefined) ?? {};
        dupData.config = { ...cfg, macroDefId: clonedMacroDefId };
      }
      const newNode: Node = {
        id,
        type: sourceNode.type,
        position: { x: sourceNode.position.x + 30, y: sourceNode.position.y + 30 },
        data: dupData,
      };
      if (sourceNode.type === 'groupNode') {
        const d = sourceNode.data as Record<string, unknown>;
        newNode.style = { width: (d.width as number) || 300, height: (d.height as number) || 200 };
        newNode.zIndex = -1;
        newNode.dragHandle = '[data-drag-handle="true"]';
      }
      return [...nds, newNode];
    });
    scheduleSync();
    setContextMenu(null);
  }, [contextMenu, nodes, setNodes, scheduleSync, importMacro, model.macroDefs]);

  // Perform the deletion of a known node-id list. Extracted from
  // `deleteSelection` so the ConfirmDialog's onConfirm can call it without
  // re-deriving the IDs from a possibly-cleared context menu.
  const performDeleteNodes = useCallback((nodeIds: string[]) => {
    if (nodeIds.length === 0) return;
    pushCurrentSnapshot();
    deleteElements({ nodes: nodeIds.map(id => ({ id })) });
    scheduleSync();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteElements, scheduleSync]);

  const deleteSelection = useCallback(() => {
    if (!contextMenu) return;
    let nodeIds: string[] = [];
    if (contextMenu.target.type === 'selection') {
      nodeIds = contextMenu.target.nodeIds;
    } else if (contextMenu.target.type === 'node') {
      nodeIds = [contextMenu.target.nodeId];
    }
    // Filter out undeletable MacroInput/MacroOutput boundary nodes
    nodeIds = nodeIds.filter(nid => {
      const node = nodes.find(n => n.id === nid);
      const nt = (node?.data as Record<string, unknown> | undefined)?.nodeType;
      return nt !== 'macroInput' && nt !== 'macroOutput';
    });
    if (nodeIds.length === 0) { setContextMenu(null); return; }
    setContextMenu(null);
    if (nodeIds.length > 1) {
      setPendingMultiDelete(nodeIds);
      return;
    }
    performDeleteNodes(nodeIds);
  }, [contextMenu, nodes, performDeleteNodes]);

  // --- Copy / Paste / Cut ---

  const handleCopy = useCallback(() => {
    const selected = nodes.filter(n => n.selected);
    if (selected.length === 0) return;
    const selectedIds = new Set(selected.map(n => n.id));
    // Strip macroInput/macroOutput from clipboard (they are auto-generated)
    const copyNodes = toGraphNodes(
      selected.filter(n => {
        const nt = (n.data as Record<string, unknown>)?.nodeType;
        return nt !== 'macroInput' && nt !== 'macroOutput';
      }),
    );
    const copyEdges = toGraphEdges(
      edges.filter(e => selectedIds.has(e.source) && selectedIds.has(e.target)),
    );
    // Bundle the MacroDefs the copied instances reference (transitively) so a
    // paste in ANOTHER tab — whose model has never seen them — can import them.
    const bundle = collectMacroDefBundle(copyNodes, model.macroDefs || []);
    writeGraphClipboard({
      kind: activeGraphRef.current,
      nodes: copyNodes,
      edges: copyEdges,
      macroDefs: bundle.length > 0 ? bundle : undefined,
    });
  }, [nodes, edges, model.macroDefs]);

  const handlePaste = useCallback(() => {
    // The fresher of this tab's clipboard and the one shared through
    // localStorage — so a selection copied in another tab (another model)
    // pastes here.
    const clip = readGraphClipboard();
    if (!clip || clip.payload.nodes.length === 0) return;
    // Bond-Graph Agents: reject a cross-graph paste — the lattice + agent node
    // sets are disjoint, so a lattice node pasted into the Agents graph (or vice
    // versa) would carry a validation badge and fail to compile.
    if (clip.payload.kind !== activeGraphRef.current) return;
    let clipNodes = clip.payload.nodes;
    const clipEdges = clip.payload.edges;
    // Singleton event roots — drop any clipboard copy of one already present in
    // the current graph (step/initEvent on Cells; behaviourStep/divisionEvent/
    // agentInit on Agents).
    for (const singleton of SINGLETON_NODE_TYPES) {
      const present = nodesRef.current.some(
        n => (n.data as Record<string, unknown>)?.nodeType === singleton,
      );
      if (present) {
        clipNodes = clipNodes.filter(n => (n.data as Record<string, unknown>)?.nodeType !== singleton);
        // Historical behaviour: the in-memory clipboard permanently loses the
        // dropped singleton. A payload read from storage belongs to another tab
        // and is left alone.
        if (clip.source === 'memory') setMemoryClipboardNodes(clipNodes);
        if (clipNodes.length === 0) return;
      }
    }
    pushCurrentSnapshot();

    // Compute clipboard top-left corner — paste anchors top-left at cursor
    let cx = 0, cy = 0;
    if (clipNodes.length > 0) {
      let minX = Infinity, minY = Infinity;
      for (const n of clipNodes) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
      }
      cx = minX;
      cy = minY;
    }

    // Determine paste target position — prefer right-click menu pos, then live cursor, then viewport center
    let target: { x: number; y: number };
    if (pasteFlowPos.current) {
      target = pasteFlowPos.current;
      pasteFlowPos.current = null;
    } else if (lastFlowMousePos.current) {
      target = lastFlowMousePos.current;
    } else {
      const rf = rfInstance.current;
      if (rf) {
        const bounds = document.querySelector('.react-flow')?.getBoundingClientRect();
        if (bounds) {
          target = rf.screenToFlowPosition({ x: bounds.width / 2, y: bounds.height / 2 });
        } else {
          target = { x: cx + 30, y: cy + 30 };
        }
      } else {
        target = { x: cx + 30, y: cy + 30 };
      }
    }
    const offsetX = target.x - cx;
    const offsetY = target.y - cy;

    // Build old → new ID mapping
    const idMap = new Map<string, string>();
    const existingIds = new Set(nodes.map(n => n.id));
    for (const n of clipNodes) {
      let newId = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      while (existingIds.has(newId) || idMap.has(newId)) {
        newId = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      }
      idMap.set(n.id, newId);
      existingIds.add(newId);
    }

    // Macro instances. A def THIS model already has is cloned once per pasted
    // node, so each copy gets its own independent definition (multiple pastes of
    // the same source macro likewise) — without that, Undo Macro on a pasted
    // instance would remove the shared def and silently break the original.
    // A def this model has never seen — a paste from another tab's model — comes
    // from the payload's bundle instead: the defs nested INSIDE the bundle are
    // imported once and shared by this paste, then the directly-referenced def is
    // cloned per node, mirroring the local rule.
    const localDefs = model.macroDefs || [];
    const bundleById = new Map((clip.payload.macroDefs ?? []).map(d => [d.id, d]));
    const macroNodes = clipNodes.filter(n => (n.data as Record<string, unknown>)?.nodeType === 'macro');
    const defIdOf = (n: GraphNode): string | undefined => {
      const cfg = (n.data as Record<string, unknown>).config as Record<string, unknown> | undefined;
      const id = cfg?.macroDefId;
      return typeof id === 'string' && id ? id : undefined;
    };
    const nestedRemap = new Map<string, string>(); // bundled def id → imported def id
    const hasForeign = macroNodes.some(n => {
      const id = defIdOf(n);
      return !!id && !localDefs.some(m => m.id === id) && bundleById.has(id);
    });
    if (hasForeign) {
      const fresh: MacroDef[] = [];
      for (const id of nestedMacroDefIds([...bundleById.values()])) {
        if (localDefs.some(m => m.id === id)) { nestedRemap.set(id, id); continue; } // already here
        const src = bundleById.get(id);
        if (!src) continue;
        const clone = cloneMacroWithFreshIds(src);
        nestedRemap.set(id, clone.id);
        fresh.push(clone);
      }
      // Second pass — a nested def can itself nest another, so every id must be
      // registered before the references are retargeted.
      for (const d of fresh) addMacro(remapNestedMacroRefs(d, nestedRemap));
    }

    const macroDefRemap = new Map<string, string>(); // pasted node id → new def id
    for (const n of macroNodes) {
      const oldDefId = defIdOf(n);
      if (!oldDefId) continue;
      const srcDef = localDefs.find(m => m.id === oldDefId);
      if (srcDef) {
        // Key by the per-node old id so multiple pasted copies of the same source
        // macro instance each get their own def (importMacro called once per node).
        macroDefRemap.set(n.id, importMacro(srcDef));
        continue;
      }
      const foreign = bundleById.get(oldDefId);
      if (!foreign) continue; // def unavailable — the instance keeps its stale id and badges
      const clone = remapNestedMacroRefs(cloneMacroWithFreshIds(foreign), nestedRemap);
      addMacro(clone);
      macroDefRemap.set(n.id, clone.id);
    }

    const pastedRFNodes: Node[] = clipNodes.map(n => {
      const clonedData = JSON.parse(JSON.stringify(n.data)) as Record<string, unknown>;
      delete clonedData.parentId; // legacy hygiene — groups no longer own children
      const newDefId = macroDefRemap.get(n.id);
      if (newDefId) {
        const cfg = (clonedData.config as Record<string, unknown> | undefined) ?? {};
        clonedData.config = { ...cfg, macroDefId: newDefId };
      }
      return {
        id: idMap.get(n.id)!,
        type: n.type === 'groupNode' ? 'groupNode' : n.type === 'commentNode' ? 'commentNode' : n.type === 'rerouteNode' ? 'rerouteNode' : 'caNode',
        position: { x: n.position.x + offsetX, y: n.position.y + offsetY },
        data: clonedData,
        selected: true,
        ...(n.type === 'groupNode' ? { style: { width: (clonedData.width as number) || 300, height: (clonedData.height as number) || 200 }, zIndex: -1, dragHandle: '[data-drag-handle="true"]' } : {}),      };
    });

    const pasteTs = Date.now().toString(36);
    const pastedRFEdges: Edge[] = clipEdges
      .filter(e => idMap.has(e.source) && idMap.has(e.target))
      .map((e, i) => ({
        id: `e_${pasteTs}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        source: idMap.get(e.source)!,
        target: idMap.get(e.target)!,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        style: { stroke: e.sourceHandle.includes('flow') ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
      }));

    // Deselect existing nodes AND edges; otherwise a follow-up delete of the pasted
    // selection would also nuke the still-selected original edges.
    setNodes(nds => [...nds.map(n => ({ ...n, selected: false })), ...pastedRFNodes]);
    setEdges(eds => [...eds.map(e => ({ ...e, selected: false })), ...pastedRFEdges]);
    scheduleSync();
  }, [nodes, setNodes, setEdges, scheduleSync, importMacro, addMacro, model.macroDefs]);

  /** Duplicate the selection (or the explicit `ids` a duplicate-choice popover
   *  pinned). `linked` applies to every macro instance in the set: `false`
   *  (the default, and what a macro-free selection always gets) clones each
   *  macro's MacroDef so the copies are INDEPENDENT; `true` keeps the source
   *  `macroDefId` so the copies are LINKED mirrors. Callers that must ASK
   *  first go through `requestDuplicateSelection`. */
  const duplicateSelection = useCallback((linked = false, ids?: ReadonlySet<string>) => {
    const selected = ids ? nodes.filter(n => ids.has(n.id)) : nodes.filter(n => n.selected);
    if (selected.length === 0) return;
    pushCurrentSnapshot();
    const selectedIds = new Set(selected.map(n => n.id));
    const srcNodes = toGraphNodes(
      selected.filter(n => {
        const nt = (n.data as Record<string, unknown>)?.nodeType;
        return nt !== 'macroInput' && nt !== 'macroOutput';
      }),
    );
    const srcEdges = toGraphEdges(
      edges.filter(e => selectedIds.has(e.source) && selectedIds.has(e.target)),
    );
    if (srcNodes.length === 0) return;

    const idMap = new Map<string, string>();
    const existingIds = new Set(nodes.map(n => n.id));
    for (const n of srcNodes) {
      let newId = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      while (existingIds.has(newId) || idMap.has(newId)) {
        newId = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      }
      idMap.set(n.id, newId);
      existingIds.add(newId);
    }

    // Clone each macro instance's MacroDef so the duplicates don't share a def
    // with their originals (see handlePaste / duplicateNode for rationale) —
    // unless the user chose LINKED, in which case the copies keep the source
    // `macroDefId` and become mirror instances (the count badge appears).
    const macroDefRemap = new Map<string, string>();
    for (const n of srcNodes) {
      if (linked) break;
      const nt = (n.data as Record<string, unknown>)?.nodeType;
      if (nt !== 'macro') continue;
      const cfg = (n.data as Record<string, unknown>).config as Record<string, unknown> | undefined;
      const oldDefId = cfg?.macroDefId as string | undefined;
      if (!oldDefId) continue;
      const srcDef = (model.macroDefs || []).find(m => m.id === oldDefId);
      if (!srcDef) continue;
      const newDefId = importMacro(srcDef);
      macroDefRemap.set(n.id, newDefId);
    }

    const dupeNodes: Node[] = srcNodes.map(n => {
      const clonedData = JSON.parse(JSON.stringify(n.data)) as Record<string, unknown>;
      delete clonedData.parentId; // legacy hygiene — groups no longer own children
      const newDefId = macroDefRemap.get(n.id);
      if (newDefId) {
        const cfg = (clonedData.config as Record<string, unknown> | undefined) ?? {};
        clonedData.config = { ...cfg, macroDefId: newDefId };
      }

      return {
        id: idMap.get(n.id)!,
        type: n.type === 'groupNode' ? 'groupNode' : n.type === 'commentNode' ? 'commentNode' : n.type === 'rerouteNode' ? 'rerouteNode' : 'caNode',
        position: { x: n.position.x + 30, y: n.position.y + 30 },
        data: clonedData,
        selected: true,
        ...(n.type === 'groupNode' ? { style: { width: (clonedData.width as number) || 300, height: (clonedData.height as number) || 200 }, zIndex: -1, dragHandle: '[data-drag-handle="true"]' } : {}),      };
    });

    const ts = Date.now().toString(36);
    const dupeEdges: Edge[] = srcEdges
      .filter(e => idMap.has(e.source) && idMap.has(e.target))
      .map((e, i) => ({
        id: `e_${ts}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        source: idMap.get(e.source)!,
        target: idMap.get(e.target)!,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        style: { stroke: e.sourceHandle.includes('flow') ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
      }));

    setNodes(nds => [...nds.map(n => ({ ...n, selected: false })), ...dupeNodes]);
    setEdges(eds => [...eds.map(e => ({ ...e, selected: false })), ...dupeEdges]);
    scheduleSync();
  }, [nodes, edges, setNodes, setEdges, scheduleSync, importMacro, model.macroDefs]);

  /** Ctrl+D lands here. A selection with no macro instance duplicates at once
   *  (independent is the only meaning). One that holds a macro opens the
   *  DUPLICATE-CHOICE popover at the cursor — Linked or Independent — through
   *  the unified context menu, so it inherits the viewport clamp, the
   *  outside-press dismissal and `role="menu"`'s keyboard ownership. The
   *  cursor is the last screen position seen over the pane (the Spacebar
   *  quick-add precedent); with none yet, the pane centre. */
  const requestDuplicateSelection = useCallback(() => {
    const selected = nodes.filter(n => n.selected);
    if (selected.length === 0) return;
    const macroCount = selected.filter(n => (n.data as Record<string, unknown>)?.nodeType === 'macro').length;
    if (macroCount === 0) { duplicateSelection(false); return; }
    const bounds = editorWrapperRef.current?.getBoundingClientRect();
    if (!bounds) { duplicateSelection(false); return; }
    const client = lastClientMousePos.current ?? {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    };
    const flow = rfInstance.current?.screenToFlowPosition(client) ?? { x: 0, y: 0 };
    setContextMenu({
      x: client.x - bounds.left,
      y: client.y - bounds.top,
      flowX: flow.x,
      flowY: flow.y,
      target: { type: 'duplicate-choice', nodeIds: selected.map(n => n.id), macroCount },
    });
  }, [nodes, duplicateSelection]);

  const handleCut = useCallback(() => {
    handleCopy();
    pushCurrentSnapshot();
    // Delete selected (but not macroInput/macroOutput)
    const selected = nodes.filter(n => n.selected);
    const deletableIds = selected
      .filter(n => {
        const nt = (n.data as Record<string, unknown>)?.nodeType;
        return nt !== 'macroInput' && nt !== 'macroOutput';
      })
      .map(n => n.id);
    if (deletableIds.length > 0) {
      deleteElements({ nodes: deletableIds.map(id => ({ id })) });
      scheduleSync();
    }
  }, [handleCopy, nodes, deleteElements, scheduleSync]);

  // Keyboard shortcuts for copy/paste
  //
  // --- Organize (auto-layout) -----------------------------------------------
  // The pane menu's `Organize ›`, the selection menu's `Organize Selection ›`
  // and the bare `O` shortcut all land here. Plan + risk map:
  // docs/PLAN_AUTO_ORGANIZE.md (§6 is this function).
  //
  // Discipline, in order: read the LIVE refs (never a render closure — the same
  // source `handleNodesChange` reads), one `pushCurrentSnapshot()` BEFORE one
  // `setNodes` that changes only `position`, one `scheduleSync()`. No
  // `fitView` (the canvas must not jump under a Ctrl+Z), no
  // `updateNodeInternals` (a position change moves no handle offset), and no
  // select changes at all, so `selected` / `measured` / `data` identity all
  // survive.
  const organizeIds = useCallback((idsIn: Set<string> | null, style: OrganizeStyle): boolean => {
    const all = nodesRef.current;
    // SELECTION MODE — a selected GROUP brings its members (decision G1). The
    // alternative ("lay the group out with whatever members happen to be
    // selected") would move the rect away from nodes it still geometrically
    // contains, which is exactly the group-desync this feature exists not to
    // do; and it would be inconsistent with a group DRAG, which always carries
    // everything inside it. The expansion repeats to a fixed point so a nested
    // group comes along with its own contents.
    let ids = idsIn;
    if (ids) {
      const grown = new Set(ids);
      for (let pass = 0; pass < 8; pass++) {
        let added = false;
        for (const g of all) {
          if (g.type !== 'groupNode' || !grown.has(g.id)) continue;
          const rect = layoutRectOf(g);
          for (const n of all) {
            if (n.id === g.id || grown.has(n.id)) continue;
            if (rectContainsCentre(rect, layoutRectOf(n))) { grown.add(n.id); added = true; }
          }
        }
        if (!added) break;
      }
      ids = grown;
    }
    const subject = ids ? all.filter(n => ids.has(n.id)) : all;
    const boxes = subject.filter(n => layoutKindOf(n) === 'node');
    if (subject.filter(n => layoutKindOf(n) !== 'comment' && layoutKindOf(n) !== 'group').length < 2) return false;
    if (boxes.length === 0) return false;

    // R4 — THE MEASUREMENT GATE. `measured` is populated only after React Flow
    // lays out, so right after a scope switch or a fresh model load every
    // caNode can still be at the 200×100 fallback and a layout on those sizes
    // produces real overlaps. Defer a frame and retry, bounded; then proceed on
    // the documented fallbacks rather than refusing to do anything.
    const attempt = (frame: number): void => {
      const live = nodesRef.current;
      const subj = ids ? live.filter(n => ids.has(n.id)) : live;
      const ca = subj.filter(n => n.type === 'caNode');
      const unmeasured = ca.filter(n => !(n as { measured?: { height?: number } }).measured?.height).length;
      if (ca.length > 0 && unmeasured > 0.2 * ca.length && frame < 3) {
        requestAnimationFrame(() => attempt(frame + 1));
        return;
      }

      // every handle that carries a wire, per node — the collapsed fan needs it
      const own = new Map<string, Set<string>>();
      const addHandle = (nodeId: string, h: string | null | undefined) => {
        if (!h) return;
        const s = own.get(nodeId);
        if (s) s.add(h); else own.set(nodeId, new Set([h]));
      };
      for (const e of edgesRef.current) { addHandle(e.source, e.sourceHandle); addHandle(e.target, e.targetHandle); }

      const layoutNodes: LayoutNodeIn[] = subj.map(n => {
        const kind = layoutKindOf(n);
        const { w, h } = nodeSize(n);
        const d = n.data as Record<string, unknown> | undefined;
        const portY = kind === 'node'
          ? portYOffsets(d?.nodeType as string, d?.config as Record<string, unknown> | undefined, model, {
            label: !!d?.label,
            collapsed: !!d?.isCollapsed,
            height: h,
            connectedHandles: own.get(n.id),
          })
          : {};
        return {
          id: n.id, kind, x: n.position.x, y: n.position.y, w, h, portY,
          rootRank: ORGANIZE_ROOT_RANK[d?.nodeType as string],
        };
      });
      const layoutEdges: LayoutEdgeIn[] = edgesRef.current.map(e => ({
        id: e.id,
        source: e.source, sourceHandle: e.sourceHandle ?? '',
        target: e.target, targetHandle: e.targetHandle ?? '',
      }));

      // The anchor is the bbox top-left of the laid-out NODE boxes — the same
      // set `computeAutoLayout` measures its result over (a reroute rides its
      // wire and must not define the origin). Keeping them in step is what
      // makes Organize-twice a no-op.
      const boxNow = subj.filter(n => layoutKindOf(n) === 'node');
      const anchor = {
        x: Math.min(...boxNow.map(n => n.position.x)),
        y: Math.min(...boxNow.map(n => n.position.y)),
      };
      if (!Number.isFinite(anchor.x)) return;

      const result = computeAutoLayout(layoutNodes, layoutEdges, {
        style,
        ...STYLE_PADDING[style],
        // Match the canvas's own drag behaviour: React Flow rounds a DRAG to 20
        // only while the snap toggle is on, and a programmatic setNodes is never
        // snapped by React Flow at all, so the layout does it itself.
        grid: snapEnabled ? 20 : 0,
        anchor,
        groupPad: 24,
        commentPad: 16,
      });

      pushCurrentSnapshot();          // BEFORE the mutation, OUTSIDE the updater
      setNodes(nds => nds.map(n => {
        const p = result.positions[n.id];
        const b = result.boxes[n.id];
        const moved = p && (n.position.x !== p.x || n.position.y !== p.y);
        if (!moved && !b) return n;
        // Spread the node so `selected` / `data` / `measured` survive; only the
        // position (and, for a re-fitted group / comment, the size) changes.
        //
        // ⚠ THE SIZE WRITE-BACK MIRRORS WHAT A MANUAL RESIZE WRITES, all four
        // places. React Flow's own `applyChange` for a NodeResizer drag sets
        // `measured` AND the top-level `width`/`height` (`setAttributes`), the
        // resizer's `onResizeEnd` writes `data.width/height`, and `toRFNodes`
        // seeds `style` on load. `toGraphNodes` then serialises
        // `measured.width ?? width ?? style.width` — so writing ONLY `style`
        // would be swallowed by the stale `measured` and the new rect would be
        // lost on save. Setting all four keeps the node byte-equivalent to one
        // the user had dragged to that size.
        const next: Node = { ...n };
        if (p) next.position = p;
        if (b) {
          (next as { width?: number; height?: number }).width = b.w;
          (next as { height?: number }).height = b.h;
          (next as { measured?: { width: number; height: number } }).measured = { width: b.w, height: b.h };
          next.style = { ...n.style, width: b.w, height: b.h };
          next.data = { ...(n.data as Record<string, unknown>), width: b.w, height: b.h };
        }
        return next;
      }));
      scheduleSync();
    };
    attempt(0);
    return true;
  }, [model, snapEnabled, setNodes, scheduleSync, pushCurrentSnapshot]);

  /** How many nodes in the current scope Organize would actually move — the
   *  pane entry is HIDDEN below 2 (doctrine: a control that structurally cannot
   *  do anything is not shown greyed). */
  const organizeEligibleCount = useMemo(
    () => nodes.filter(n => layoutKindOf(n) === 'node' || layoutKindOf(n) === 'reroute').length,
    [nodes],
  );

  const organize = useCallback((scopeSel: 'scope' | 'selection', style: OrganizeStyle) => {
    // The selection ids are captured BEFORE the menu closes — `contextMenu` is
    // null by the time a later frame runs.
    const ids = scopeSel === 'selection' && contextMenu?.target.type === 'selection'
      ? new Set(contextMenu.target.nodeIds)
      : null;
    setOrganizeStyle(style);
    setOrganizeStyleState(style);
    organizeIds(ids, style);
    setContextMenu(null);
  }, [contextMenu, organizeIds]);

  // ⚠ LIVE (Phase 4) — `Ctrl+C/V/X` USED TO BE BOUND TWICE: here and in
  // `SimulatorView`'s main handler, both bubble-phase on `document`, neither
  // stopping propagation. On the Modeler tab the simulator's arm mostly no-ops
  // (the grid cursor is null once the pointer leaves its canvas) but on a 3D
  // model it fires an invisible toast + a state update; in LIVE, where both
  // surfaces are on screen, a `Ctrl+V` meant for the node graph ALSO pasted a
  // cell region into the running grid. The resolution: in Live each side
  // consults the focus owner, so exactly one acts. (The simulator's arm is
  // additionally `visibleRef`-gated now, which alone removes the Modeler-side
  // misfire.) UNDO / REDO / DUPLICATE are NOT focus-gated — the run is not
  // undoable, so the graph owns `Ctrl+Z/Y/D` from either pane.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Skip if user is typing in an input
      const ae = document.activeElement as HTMLElement | null;
      const tag = ae?.tagName;
      const mod = e.ctrlKey || e.metaKey;
      // A dropdown or a checkbox keeps the focus after a choice, and has no undo of its own.
      const noText = tag === 'SELECT' || (tag === 'INPUT' && ['checkbox', 'radio'].includes((ae as HTMLInputElement).type));
      if (!noText && isTypingTarget(ae)) return;
      if (mod && e.key === 'z' && !e.shiftKey) { handleUndo(); e.preventDefault(); return; }
      if (mod && e.key === 'z' && e.shiftKey) { handleRedo(); e.preventDefault(); return; }
      if (mod && e.key === 'y') { handleRedo(); e.preventDefault(); return; }
      if (noText) return;
      if (onDiagram()) return; // the diagram has its own keys
      const clipboardKey = mod && (e.key === 'c' || e.key === 'v' || e.key === 'x');
      if (clipboardKey && getLiveShown() && getLiveFocus() !== 'graph') return;
      if (mod && e.key === 'c') { handleCopy(); e.preventDefault(); }
      if (mod && e.key === 'v') { handlePaste(); e.preventDefault(); }
      if (mod && e.key === 'x') { handleCut(); e.preventDefault(); }
      if (mod && e.key === 'd') { requestDuplicateSelection(); e.preventDefault(); }

      // ORGANIZE — bare `O` (docs/PLAN_AUTO_ORGANIZE.md §3.3). It applies the
      // LAST-USED style to the selection when ≥2 nodes are selected, else to the
      // whole scope — the same rule the two menu entries express. Guards: the
      // field guard above, plus `overlayOwnsKeyboard()` (the context menu
      // carries `role="menu"`, and a bare letter must not fire while one is
      // open) and, in Live, the graph must own the focus.
      if (!mod && !e.altKey && (e.key === 'o' || e.key === 'O')) {
        if (overlayOwnsKeyboard()) return;
        if (getLiveShown() && getLiveFocus() !== 'graph') return;
        const selected = nodesRef.current.filter(n => n.selected).map(n => n.id);
        organizeIds(selected.length >= 2 ? new Set(selected) : null, organizeStyleGlobal);
        e.preventDefault();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [handleCopy, handlePaste, handleCut, requestDuplicateSelection, handleUndo, handleRedo, organizeIds, onDiagram]);

  const renameNode = useCallback(async () => {
    if (!contextMenu || contextMenu.target.type !== 'node') return;
    const nodeId = contextMenu.target.nodeId;
    const { x, y } = contextMenu;
    // Prefill with the node's current displayed name (custom label, else the
    // node type's default label) so the user can just edit/overtype.
    const node = nodes.find(n => n.id === nodeId);
    const data = (node?.data ?? {}) as Record<string, unknown>;
    const ntype = data.nodeType as string | undefined;
    const current = (data.label as string | undefined) ?? (ntype ? getNodeDef(ntype)?.label : undefined) ?? '';
    setContextMenu(null);
    // allowEmpty: clearing the field reverts to the default label (label || undefined).
    const name = await promptName({ title: 'Rename', fieldLabel: 'Name', initialValue: current, x, y, allowEmpty: true });
    if (name === null) return;
    pushCurrentSnapshot();
    setNodes(nds => nds.map(n =>
      n.id === nodeId ? { ...n, data: { ...n.data, label: name || undefined } } : n,
    ));
    scheduleSync();
  }, [contextMenu, nodes, setNodes, scheduleSync, promptName]);

  const addCommentNode = useCallback(() => {
    if (!contextMenu) return;
    pushCurrentSnapshot();
    setNodes(nds => {
      const id = generateNodeId(nds);
      return [...nds, {
        id,
        type: 'commentNode',
        position: { x: contextMenu.flowX, y: contextMenu.flowY - 40 },
        data: { text: 'Comment', autoEdit: true },
      }];
    });
    scheduleSync();
    setContextMenu(null);
  }, [contextMenu, setNodes, scheduleSync]);

  // --- Group actions ---
  // Groups are free-floating area markers — they don't own their children.
  // Creating a group just drops a rectangle around the selection's bbox; the
  // selected nodes stay where they are (no reparenting, no relative coords).
  // Dragging the group's header translates whichever nodes have their center
  // inside the rect AT DRAG-START (see onNodeDragStart). Deleting a group
  // only removes the rect — contained nodes stay put.

  // Shared helper: drop a groupNode rectangle into the graph at the given
  // flow-space `position`, sized to `width` × `height`. Returns the new
  // group's id. Used by both `createGroup` (around a selection's bbox) and
  // `createEmptyGroup` (free-standing rectangle at the cursor).
  const insertGroupNode = useCallback(
    (name: string, position: { x: number; y: number }, width: number, height: number): void => {
      pushCurrentSnapshot();
      setNodes(nds => {
        const groupId = generateNodeId(nds);
        const groupNode: Node = {
          id: groupId,
          type: 'groupNode',
          position,
          data: { label: name, width, height, nodeType: 'group', config: {} },
          style: { width, height },
          zIndex: -1,
          dragHandle: '[data-drag-handle="true"]',
        };
        // Insert BEFORE existing nodes so z-order (combined with zIndex: -1)
        // keeps the group visually behind any nodes that happen to overlap.
        return [groupNode, ...nds];
      });
      scheduleSync();
    },
    [setNodes, scheduleSync],
  );

  const createGroup = useCallback(async () => {
    if (!contextMenu || contextMenu.target.type !== 'selection') return;
    const { x, y } = contextMenu;
    const selectedIds = new Set(contextMenu.target.nodeIds);
    const selectedNodes = nodes.filter(n => selectedIds.has(n.id));
    setContextMenu(null);
    if (selectedNodes.length < 2) return;

    // Compute bounding box around the selected nodes using their actual
    // rendered dimensions where available.
    const pad = 40;
    const topPad = pad + 20;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of selectedNodes) {
      const { w, h } = nodeSize(n);
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + w);
      maxY = Math.max(maxY, n.position.y + h);
    }
    const name = await promptName({ title: 'Create Group', fieldLabel: 'Group name', initialValue: 'Group', x, y });
    if (!name) return;
    insertGroupNode(
      name,
      { x: minX - pad, y: minY - topPad },
      maxX - minX + pad * 2,
      maxY - minY + pad + topPad,
    );
  }, [contextMenu, nodes, insertGroupNode, promptName]);

  // Pane-menu "Add Group": drop an empty group rectangle at the cursor.
  // No selection required.
  const createEmptyGroup = useCallback(async () => {
    if (!contextMenu) return;
    const { x, y, flowX, flowY } = contextMenu;
    setContextMenu(null);
    const name = await promptName({ title: 'Add Group', fieldLabel: 'Group name', initialValue: 'Group', x, y });
    if (!name) return;
    const DEFAULT_W = 300;
    const DEFAULT_H = 200;
    insertGroupNode(
      name,
      { x: flowX - DEFAULT_W / 2, y: flowY - 20 },
      DEFAULT_W,
      DEFAULT_H,
    );
  }, [contextMenu, insertGroupNode, promptName]);

  // --- Align / Distribute (multi-selection only) ---
  // Node width/height approximation matches resizeGroupsToFit.
  const NODE_W = 200;
  const NODE_H = 100;

  type AlignMode = 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom';

  const alignNodes = useCallback((mode: AlignMode) => {
    if (!contextMenu || contextMenu.target.type !== 'selection') return;
    const selectedIds = new Set(contextMenu.target.nodeIds);
    const sel = nodes.filter(n => selectedIds.has(n.id));
    if (sel.length < 2) { setContextMenu(null); return; }
    pushCurrentSnapshot();
    // Horizontal alignment uses x (left edge) or x + NODE_W/2 (center) or x + NODE_W (right).
    // Vertical alignment uses y / y + NODE_H/2 / y + NODE_H.
    let target = 0;
    if (mode === 'left')    target = Math.min(...sel.map(n => n.position.x));
    if (mode === 'right')   target = Math.max(...sel.map(n => n.position.x + NODE_W));
    if (mode === 'centerH') target = sel.reduce((s, n) => s + (n.position.x + NODE_W / 2), 0) / sel.length;
    if (mode === 'top')     target = Math.min(...sel.map(n => n.position.y));
    if (mode === 'bottom')  target = Math.max(...sel.map(n => n.position.y + NODE_H));
    if (mode === 'centerV') target = sel.reduce((s, n) => s + (n.position.y + NODE_H / 2), 0) / sel.length;

    setNodes(nds => nds.map(n => {
      if (!selectedIds.has(n.id)) return n;
      if (mode === 'left')    return { ...n, position: { ...n.position, x: target } };
      if (mode === 'right')   return { ...n, position: { ...n.position, x: target - NODE_W } };
      if (mode === 'centerH') return { ...n, position: { ...n.position, x: target - NODE_W / 2 } };
      if (mode === 'top')     return { ...n, position: { ...n.position, y: target } };
      if (mode === 'bottom')  return { ...n, position: { ...n.position, y: target - NODE_H } };
      if (mode === 'centerV') return { ...n, position: { ...n.position, y: target - NODE_H / 2 } };
      return n;
    }));
    scheduleSync();
    setContextMenu(null);
  }, [contextMenu, nodes, setNodes, scheduleSync]);

  const distributeNodes = useCallback((axis: 'h' | 'v') => {
    if (!contextMenu || contextMenu.target.type !== 'selection') return;
    const selectedIds = new Set(contextMenu.target.nodeIds);
    const sel = nodes.filter(n => selectedIds.has(n.id));
    if (sel.length < 3) { setContextMenu(null); return; }
    pushCurrentSnapshot();
    // Sort by axis position. Keep first (leftmost / topmost) and last (rightmost /
    // bottommost) fixed; distribute the inner nodes so the inter-node gap between
    // successive nodes' trailing/leading edges is equal.
    const key = axis === 'h' ? 'x' : 'y';
    const size = axis === 'h' ? NODE_W : NODE_H;
    const sorted = [...sel].sort((a, b) => a.position[key] - b.position[key]);
    const firstPos = sorted[0]!.position[key];
    const lastPos = sorted[sorted.length - 1]!.position[key];
    const totalSpan = (lastPos + size) - firstPos;
    const sumSizes = sorted.length * size;
    const gap = (totalSpan - sumSizes) / (sorted.length - 1);

    const newPosByIdx = new Map<string, number>();
    let cursor = firstPos;
    for (let i = 0; i < sorted.length; i++) {
      newPosByIdx.set(sorted[i]!.id, cursor);
      cursor += size + gap;
    }
    setNodes(nds => nds.map(n => {
      const np = newPosByIdx.get(n.id);
      if (np === undefined) return n;
      if (axis === 'h') return { ...n, position: { x: np, y: n.position.y } };
      return { ...n, position: { x: n.position.x, y: np } };
    }));
    scheduleSync();
    setContextMenu(null);
  }, [contextMenu, nodes, setNodes, scheduleSync]);

  // --- Macro actions ---

  const createMacroFromSelection = useCallback(async () => {
    if (!contextMenu || contextMenu.target.type !== 'selection') return;
    const { x, y } = contextMenu;
    // The start and end of the graph on screen stay in it.
    const boundary = new Set(nodes.filter(n => ['macroInput', 'macroOutput'].includes(String(n.data.nodeType))).map(n => n.id));
    const selectedIds = new Set(contextMenu.target.nodeIds.filter(id => !boundary.has(id)));
    const selectedNodes = nodes.filter(n => selectedIds.has(n.id) && n.type !== 'commentNode' && n.type !== 'groupNode');
    if (selectedNodes.length < 2) {
      alert('Select at least 2 nodes to create a macro.');
      setContextMenu(null);
      return;
    }
    setContextMenu(null);
    const name = await promptName({ title: 'Create Macro', fieldLabel: 'Macro name', initialValue: 'New Macro', x, y });
    if (!name) return;
    pushCurrentSnapshot();

    const internalEdges = edges.filter(e => selectedIds.has(e.source) && selectedIds.has(e.target));
    const externalInputEdgesRaw = edges.filter(e => !selectedIds.has(e.source) && selectedIds.has(e.target));
    const externalOutputEdgesRaw = edges.filter(e => selectedIds.has(e.source) && !selectedIds.has(e.target));

    // --- Sort exposed-port order to match the vertical layout of the connected internal ports.
    // Without this the order is whatever the React Flow edges array happens to contain, which
    // produces apparently-arbitrary port orderings and unnecessary edge crossings on the new
    // MacroInput/MacroOutput boundary nodes.
    const portSortKey = (
      internalNodeId: string,
      handleStr: string,
      kind: 'input' | 'output',
    ): number => {
      const node = nodes.find(n => n.id === internalNodeId);
      if (!node) return 0;
      const parsed = parseHandleId(handleStr);
      const nodeData = node.data as Record<string, unknown>;
      const nodeType = nodeData?.nodeType as string;
      let portIdx = 0;
      if (parsed) {
        const def = getNodeDef(nodeType);
        if (def && def.ports.length > 0) {
          const ports = def.ports.filter(p => p.kind === kind);
          const idx = ports.findIndex(p => p.id === parsed.portId);
          if (idx >= 0) portIdx = idx;
        } else if (nodeType === 'macro') {
          // Dynamic-port nodes: look up the MacroDef's exposed-port order
          const cfg = nodeData.config as Record<string, unknown> | undefined;
          const macroDefId = cfg?.macroDefId as string | undefined;
          const md = (model.macroDefs || []).find(m => m.id === macroDefId);
          if (md) {
            const ports = kind === 'input' ? md.exposedInputs : md.exposedOutputs;
            const idx = ports.findIndex(p => p.portId === parsed.portId);
            if (idx >= 0) portIdx = idx;
          }
        }
      }
      // Node Y dominates; port index within the node breaks ties.
      return node.position.y * 1000 + portIdx;
    };

    // --- ONE exposed port per CONNECTED COMPONENT of the crossing edges, not
    // one per external edge. `groupCrossingEdges` (macroMoveScope — the ONE
    // definition of the rule, shared with the move-across-a-boundary gesture)
    // treats the crossing edges as a BIPARTITE graph over (source port) x (target
    // port) and returns one group per connected component:
    //   inputs  — a component spans the OUTER source ports and the INTERNAL
    //             target ports they reach. One outer port feeding N selected
    //             nodes is ONE port fanning out INSIDE the macro; N outer FLOW
    //             sources converging on one internal flow input is ONE port they
    //             all converge on OUTSIDE it.
    //   outputs — the mirror: fan-IN inside (one bridge per internal source),
    //             fan-OUT outside (one edge per outer consumer).
    //
    // For a VALUE port this is provably the SAME grouping as by SOURCE alone: a
    // value input is single-occupancy (`isValidConnection`), so on the input side
    // every internal target has degree 1 and every component is a star centred on
    // ONE outer source, and on the output side every outer value target has
    // degree 1, so every component is a star centred on ONE internal source.
    // Only FLOW, being multi-occupancy on its inputs, can put several sources in
    // one component — and merging those is exactly the convergence that
    // source-grouping could not express. The helper additionally refuses to merge
    // a component that is not COMPLETE bipartite, which would invent a wire that
    // was never drawn; see its own comment.
    //
    // Category is uniform within a component: every edge is flow->flow or
    // value->value (validation rejects the mix) and two edges only ever join the
    // same component by SHARING a port, so the category propagates across it. It
    // is therefore read once, from the first member, exactly as the pre-grouping
    // code read it per edge.
    type PortGroup = { category: 'value' | 'flow'; sortKey: number; group: CrossingGroup<Edge> };
    const asPortGroups = (
      groups: Array<CrossingGroup<Edge>>,
      categoryOf: (e: Edge) => 'value' | 'flow',
      sortKeyOf: (e: Edge) => number,
    ): PortGroup[] =>
      groups
        .map(group => ({
          category: categoryOf(group.edges[0]!),
          // A group's order key is the MINIMUM of its members', so the resulting
          // port order still follows the visual top-to-bottom order of the
          // internal ports involved (and is identical for one-member groups).
          sortKey: group.edges.reduce((m, e) => Math.min(m, sortKeyOf(e)), Infinity),
          group,
        }))
        // Stable sort keeps insertion (= raw edge) order for equal keys, matching
        // the original `[...raw].sort(...)`.
        .sort((a, b) => a.sortKey - b.sortKey);

    // NUL separators — a handle can never contain one, so two distinct ports can
    // never collide into one key.
    const edgeSrcKey = (e: Edge): string => `${e.source} ${e.sourceHandle ?? ''}`;
    const edgeTgtKey = (e: Edge): string => `${e.target} ${e.targetHandle ?? ''}`;

    const inputPortGroups = asPortGroups(
      groupCrossingEdges(externalInputEdgesRaw, edgeSrcKey, edgeTgtKey),
      e => (parseHandleId(e.targetHandle ?? '')?.category || 'value') as 'value' | 'flow',
      e => portSortKey(e.target, e.targetHandle ?? '', 'input'),
    );
    const outputPortGroups = asPortGroups(
      groupCrossingEdges(externalOutputEdgesRaw, edgeSrcKey, edgeTgtKey),
      e => (parseHandleId(e.sourceHandle ?? '')?.category || 'value') as 'value' | 'flow',
      e => portSortKey(e.source, e.sourceHandle ?? '', 'output'),
    );

    const macroId = `macro_${Date.now().toString(36)}`;

    // Bounding box of the selection using FULL node extents (right/bottom edges
    // = position + measured width/height), not just the top-left corners. The
    // previous version used bare `position.x`, so `maxX + 100` for the
    // MacroOutput landed ON TOP of the rightmost node whenever that node was
    // wider than 100px (i.e. nearly always). We want MacroInput clear to the
    // LEFT of the whole selection and MacroOutput clear to the RIGHT.
    let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
    for (const n of selectedNodes) {
      const { w, h } = nodeSize(n);
      bMinX = Math.min(bMinX, n.position.x);
      bMinY = Math.min(bMinY, n.position.y);
      bMaxX = Math.max(bMaxX, n.position.x + w);
      bMaxY = Math.max(bMaxY, n.position.y + h);
    }
    const midY = (bMinY + bMaxY) / 2;

    // Centroid of the selection. Internal node positions in the MacroDef are
    // stored RELATIVE to this centroid (subtracting avgX/avgY before saving),
    // and the MacroNode instance is placed AT (avgX, avgY) on the parent graph.
    // On Undo Macro, the offset is re-added so:
    //   (a) If undone immediately, nodes restore to their original positions.
    //   (b) If the macro instance was moved (or this is a duplicate), nodes
    //       expand around wherever the macro instance currently sits — not
    //       far off at the original creation coordinates.
    const avgX = selectedNodes.reduce((s, n) => s + n.position.x, 0) / selectedNodes.length;
    const avgY = selectedNodes.reduce((s, n) => s + n.position.y, 0) / selectedNodes.length;

    // Create MacroInput and MacroOutput boundary node IDs
    const macroInputNodeId = `mi_${macroId}`;
    const macroOutputNodeId = `mo_${macroId}`;

    // Build exposed ports — internalNodeId/PortId point to the boundary nodes
    const exposedInputs: MacroPort[] = inputPortGroups.map((g, i) => ({
      portId: `in_${i}`,
      label: `Input ${i + 1}`,
      dataType: 'any',
      category: g.category,
      internalNodeId: macroInputNodeId,
      internalPortId: `in_${i}`,
    }));
    const exposedOutputs: MacroPort[] = outputPortGroups.map((g, i) => ({
      portId: `out_${i}`,
      label: `Output ${i + 1}`,
      dataType: 'any',
      category: g.category,
      internalNodeId: macroOutputNodeId,
      internalPortId: `out_${i}`,
    }));

    // Build bridging edges: MacroInput outputs -> original internal targets.
    // ONE port, one edge per DISTINCT internal consumer — an input port's
    // fan-OUT lives INSIDE the macro. (Ids: the first keeps the historical one,
    // so a port with a single consumer is byte-identical to before.)
    const bridgingInputEdges: GraphEdge[] = inputPortGroups.flatMap((g, i) =>
      g.group.targetReps.map((e, j) => ({
        id: j === 0 ? `bridge_in_${macroId}_${i}` : `bridge_in_${macroId}_${i}_${j}`,
        source: macroInputNodeId,
        sourceHandle: handleId({ id: `in_${i}`, kind: 'output', category: g.category }),
        target: e.target,
        targetHandle: e.targetHandle ?? '',
      })),
    );

    // Build bridging edges: original internal sources -> MacroOutput inputs.
    // One per DISTINCT internal source — an output port's fan-IN lives INSIDE
    // the macro (several selected flow nodes converging on one outer flow input),
    // while its fan-OUT to the outer consumers happens OUTSIDE.
    const bridgingOutputEdges: GraphEdge[] = outputPortGroups.flatMap((g, i) =>
      g.group.sourceReps.map((e, j) => ({
        id: j === 0 ? `bridge_out_${macroId}_${i}` : `bridge_out_${macroId}_${i}_${j}`,
        source: e.source,
        sourceHandle: e.sourceHandle ?? '',
        target: macroOutputNodeId,
        targetHandle: handleId({ id: `out_${i}`, kind: 'input', category: g.category }),
      })),
    );

    // MacroInput/MacroOutput boundary nodes — positions also stored relative
    // to the centroid so navigating into the macro view doesn't dump them at
    // arbitrary far-off coordinates. The boundary nodes aren't rendered yet, so
    // estimate their size to clear the selection: MacroInput's RIGHT edge sits a
    // gap to the left of the selection's left edge; MacroOutput's LEFT edge sits
    // a gap to the right of the selection's right edge. Both are vertically
    // centred on the selection.
    const BOUNDARY_GAP = 120;     // clear horizontal gap from the selection
    const EST_BOUNDARY_W = 200;   // typical boundary-node width (not yet measured)
    // Boundary-node height grows with its exposed ports (~22px per port row +
    // header/padding), so estimate per side for accurate vertical centring.
    const estBoundaryH = (portCount: number) => 46 + Math.max(1, portCount) * 22;
    const macroInputGraphNode: GraphNode = {
      id: macroInputNodeId,
      type: 'caNode',
      position: {
        x: (bMinX - BOUNDARY_GAP - EST_BOUNDARY_W) - avgX,
        y: (midY - estBoundaryH(exposedInputs.length) / 2) - avgY,
      },
      data: { nodeType: 'macroInput', config: { macroDefId: macroId } },
    };
    const macroOutputGraphNode: GraphNode = {
      id: macroOutputNodeId,
      type: 'caNode',
      position: {
        x: (bMaxX + BOUNDARY_GAP) - avgX,
        y: (midY - estBoundaryH(exposedOutputs.length) / 2) - avgY,
      },
      data: { nodeType: 'macroOutput', config: { macroDefId: macroId } },
    };

    // Internal nodes are stored relative to the centroid so Undo Macro can
    // expand them around the current macro instance position (see the avgX/avgY
    // comment above for why).
    const internalGraphNodes = toGraphNodes(selectedNodes).map(n => ({
      ...n,
      position: { x: n.position.x - avgX, y: n.position.y - avgY },
    }));

    addMacro({
      id: macroId, name,
      nodes: [...internalGraphNodes, macroInputGraphNode, macroOutputGraphNode],
      edges: [...toGraphEdges(internalEdges), ...bridgingInputEdges, ...bridgingOutputEdges],
      exposedInputs, exposedOutputs,
    });

    // Generate macro node ID before updating nodes
    const macroNodeId = generateNodeId(nodes.filter(n => !selectedIds.has(n.id)));

    // Reconnect external edges to the new MacroNode's exposed ports
    const reconnectedEdges: Edge[] = [
      // One outer edge per DISTINCT outer source — an input port's fan-IN lives
      // OUTSIDE: several outer FLOW sources converge on the macro's one input.
      // (A value component always has exactly one source, so this is the single
      // historical wire there.)
      ...inputPortGroups.flatMap((g, i) =>
        g.group.sourceReps.map((e, j) => ({
          id: j === 0 ? `${macroNodeId}_ein_${i}` : `${macroNodeId}_ein_${i}_${j}`,
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: macroNodeId,
          targetHandle: handleId({ id: `in_${i}`, kind: 'input', category: g.category }),
          style: { stroke: g.category === 'flow' ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
        })),
      ),
      // One outer edge per DISTINCT consumer — the macro's output port fans out.
      ...outputPortGroups.flatMap((g, i) =>
        g.group.targetReps.map((e, j) => ({
          id: j === 0 ? `${macroNodeId}_eout_${i}` : `${macroNodeId}_eout_${i}_${j}`,
          source: macroNodeId,
          sourceHandle: handleId({ id: `out_${i}`, kind: 'output', category: g.category }),
          target: e.target,
          targetHandle: e.targetHandle,
          style: { stroke: g.category === 'flow' ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
        })),
      ),
    ];

    setNodes(nds => {
      const remaining = nds.filter(n => !selectedIds.has(n.id));
      return [...remaining, {
        id: macroNodeId,
        type: 'caNode',
        position: { x: avgX, y: avgY },
        data: { nodeType: 'macro', config: { macroDefId: macroId }, label: name },
      }];
    });
    setEdges(eds => {
      const remaining = eds.filter(e => !selectedIds.has(e.source) && !selectedIds.has(e.target));
      return [...remaining, ...reconnectedEdges];
    });
    scheduleSync();
    setContextMenu(null);
  }, [contextMenu, nodes, edges, addMacro, setNodes, setEdges, scheduleSync, promptName]);

  // Track whether a connection is being dragged (for hover-to-uncollapse)
  const isConnecting = useRef(false);
  // Snapshot of the origin port at connect-start. Used by onConnectEnd's
  // pane-drop branch (popups the filtered Add Node menu + auto-connect) since
  // `connectingFrom` is cleared the moment onConnectEnd fires.
  const connectionOriginRef = useRef<ConnectionOrigin | null>(null);
  // Set in onConnectEnd when the connection-drop menu is just opened, so the
  // editor's outer `onClick={() => setContextMenu(null)}` (which fires on the
  // same LMB-up via the synthesized click event) doesn't immediately close it.
  const suppressNextEditorClickRef = useRef(false);

  // --- Canvas click closes the modeler's DETAIL (second left) panel ----------
  // Attention moved to the graph, so the editor for a model element gets out of
  // the way. Two guards make this a CLICK and not a gesture:
  //   1) the pointerdown position, so a DRAG never closes it. The browser still
  //      dispatches `click` after a drag whose down/up share a target (a node
  //      drag, a box-select, an RMB pan), and React Flow's own onPaneClick
  //      suppression does not stop the event bubbling to this wrapper — so the
  //      distance test is what actually discriminates, not xyflow.
  //   2) an ACCEPT-list of canvas targets (pane / node / edge). A deny-list
  //      would silently swallow every overlay added later; this way the graph
  //      pills, the view toggles, the minimap, the context menu and the
  //      connection-drop menu are all excluded by construction.
  const clearDetailSelections = useClearDetailSelections();
  const clickDownRef = useRef<{ x: number; y: number; primary: boolean } | null>(null);

  // --- Connection-drop menu search (quick-add style): drag a wire onto empty
  // canvas → the compatible-nodes menu opens with a focused search box; type
  // to filter, ↑/↓ to move the always-present selection, Enter adds + wires.
  const [dropMenuSearch, setDropMenuSearch] = useState('');
  const [dropMenuSelIdx, setDropMenuSelIdx] = useState(0);
  const dropSearchRef = useRef<HTMLInputElement>(null);
  // The duplicate-choice popover's first button — focused on the same 50 ms
  // timer as the search input (see below), so Enter / I / L / Escape reach it.
  const dupChoiceFirstRef = useRef<HTMLButtonElement>(null);

  const dropMenuItems = useMemo<DropMenuItem[]>(() => {
    // Shared by the connection-drop menu, the LINK-SPLICE menu (press-and-hold a
    // wire) AND the pane quick-add menu (Spacebar / right-click on blank canvas).
    // The only differences: the pane menu has no wire origin, so it offers no
    // Reroute and applies no port-compatibility filter — it lists every node
    // available to the model. A link splice carries the split edge's own SOURCE
    // output as its origin, so it gets the identical filter + Reroute entry.
    const target = contextMenu?.target;
    const targetType = target?.type;
    if (targetType !== 'connection-drop' && targetType !== 'pane' && targetType !== 'link-splice') return [];
    const origin = target && (target.type === 'connection-drop' || target.type === 'link-splice')
      ? target.origin
      : null;
    const q = dropMenuSearch.trim().toLowerCase();
    const textMatch = (label: string, desc?: string): boolean =>
      !q || label.toLowerCase().includes(q) || (desc ?? '').toLowerCase().includes(q);
    const items: DropMenuItem[] = [];
    if (origin && origin.kind === 'output' && textMatch('Reroute', 'relay')) {
      items.push({ key: '__reroute', label: 'Reroute', kind: 'reroute' });
    }
    // Same availability + singleton filter the Add-Node menu always used, plus
    // the text filter; the compatibility filter applies only with a wire origin.
    const placedSingletons = new Set<string>();
    for (const n of nodesRef.current) {
      const t = (n.data as Record<string, unknown>)?.nodeType as string | undefined;
      if (t && SINGLETON_NODE_TYPES.has(t)) placedSingletons.add(t);
    }
    const matches = getAllNodeDefs().filter(d => {
      if (HIDDEN_FROM_DROP_MENU.has(d.type)) return false;
      if (placedSingletons.has(d.type)) return false;
      if (!isNodeAvailable(d, model)) return false;
      if (origin && !nodeHasCompatiblePort(d, origin)) return false;
      return textMatch(displayNodeLabel(d), displayNodeDescription(d));
    });
    // Preserve the menu's visual order: registry order, grouped by category.
    const grouped = new Map<string, NodeTypeDef[]>();
    for (const d of matches) {
      const list = grouped.get(d.category) ?? [];
      list.push(d);
      grouped.set(d.category, list);
    }
    for (const [, defs] of grouped) {
      for (const d of defs) items.push({ key: d.type, label: displayNodeLabel(d), kind: 'node', def: d, why: whyNotHere(d.type, model) });
    }
    return items;
  }, [contextMenu, model, dropMenuSearch]);

  const dropItemsRef = useRef(dropMenuItems);
  dropItemsRef.current = dropMenuItems;

  // Reset + focus when the menu (re)opens. The 50ms delay matters: the menu's
  // first frame renders visibility:hidden for viewport clamping, and focusing
  // a hidden element silently no-ops (same gotcha as NameInputDialog).
  useEffect(() => {
    setDropMenuSearch('');
    setDropMenuSelIdx(0);
    const t = contextMenu?.target.type;
    if (t === 'connection-drop' || t === 'pane' || t === 'link-splice') {
      const timer = setTimeout(() => dropSearchRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
    if (t === 'duplicate-choice') {
      const timer = setTimeout(() => dupChoiceFirstRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [contextMenu]);

  // On every filter change, re-anchor the selection to the best match, as the Palette does.
  useEffect(() => { setDropMenuSelIdx(bestMatch(dropItemsRef.current, dropMenuSearch)); }, [dropMenuSearch]);

  // Keep the keyboard selection visible while arrowing through a long menu.
  useEffect(() => {
    const t = contextMenu?.target.type;
    if (t !== 'connection-drop' && t !== 'pane' && t !== 'link-splice') return;
    const key = dropItemsRef.current[dropMenuSelIdx]?.key;
    if (!key) return;
    contextMenuRef.current?.querySelector(`[data-drop-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [dropMenuSelIdx, contextMenu]);

  const commitDropMenuItem = useCallback((item: DropMenuItem) => {
    if (!contextMenu || (item.kind === 'node' && item.why)) return;
    const pos = { x: contextMenu.flowX, y: contextMenu.flowY };
    if (contextMenu.target.type === 'connection-drop') {
      const origin = contextMenu.target.origin;
      if (item.kind === 'reroute') addRerouteAndConnect(origin, pos);
      else addNodeAndConnect(item.def.type, pos, origin);
    } else if (contextMenu.target.type === 'link-splice') {
      // LINK SPLICE (press-and-hold a wire). Reroute reproduces the historical
      // gesture exactly — split the wire with a dot at the hold point; any other
      // node is spliced in (source → node → old consumer).
      const { edgeId } = contextMenu.target;
      if (item.kind === 'reroute') {
        // Pre-check so a stale edge (deleted / undone while the menu was open)
        // can't push an empty undo snapshot.
        if (edgesRef.current.some(e => e.id === edgeId)) {
          pushCurrentSnapshot();
          insertRerouteOnEdge(edgeId, pos);
          scheduleSync();
        }
      } else {
        spliceNodeIntoEdge(edgeId, item.def.type, pos);
      }
    } else if (contextMenu.target.type === 'pane') {
      // Pane quick-add (Spacebar / right-click): plain node creation, no wiring.
      if (item.kind === 'node') addNodeAtPosition(item.def.type, pos);
    }
    setContextMenu(null);
  }, [contextMenu, addRerouteAndConnect, addNodeAndConnect, addNodeAtPosition,
    insertRerouteOnEdge, spliceNodeIntoEdge, pushCurrentSnapshot, scheduleSync]);

  /** Open the LINK-SPLICE menu for `edgeId` at a client point. Returns false (and
   *  opens nothing) when the edge or its source port can't be resolved. Shared by
   *  the press-and-hold gesture and the DEV hook; installed into the latest-ref
   *  the gesture listener reads. */
  const openLinkSpliceMenu = useCallback((edgeId: string, x: number, y: number): boolean => {
    const edge = edgesRef.current.find(e => e.id === edgeId);
    if (!edge || !edge.sourceHandle) return false;
    const sh = parseHandleId(edge.sourceHandle);
    if (!sh) return false;
    const srcNode = nodesRef.current.find(n => n.id === edge.source);
    const info = srcNode ? getOriginPortInfo(srcNode, sh.portId, modelRef.current) : null;
    const origin: ConnectionOrigin = {
      nodeId: edge.source,
      portId: sh.portId,
      kind: 'output',
      category: info?.category ?? sh.category,
      dataType: info?.dataType,
      isArray: info?.isArray,
      arrayCapable: info?.arrayCapable,
      compositeCapable: info?.compositeCapable,
    };
    const rf = rfInstance.current;
    const flowPos = rf ? rf.screenToFlowPosition({ x, y }) : { x: 0, y: 0 };
    const bounds = editorWrapperRef.current?.getBoundingClientRect();
    setContextMenu({
      x: x - (bounds?.left ?? 0),
      y: y - (bounds?.top ?? 0),
      flowX: flowPos.x,
      flowY: flowPos.y,
      target: { type: 'link-splice', origin, edgeId },
    });
    return true;
  }, []);
  openLinkSpliceMenuRef.current = openLinkSpliceMenu;

  // DEV-only test hook: React Flow edges can't be driven by synthetic pointer
  // events (the press-and-hold never fires), so browser-eval tests open the
  // link-splice menu through this. Same precedent as __openConnectionDropMenu.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    (window as unknown as Record<string, unknown>).__openLinkSpliceMenu =
      (edgeId: string, x: number, y: number) => openLinkSpliceMenu(edgeId, x, y);
    return () => { delete (window as unknown as Record<string, unknown>).__openLinkSpliceMenu; };
  }, [openLinkSpliceMenu]);

  // DEV-only test hook: React Flow's connection drag ignores synthetic pointer
  // events (same limitation as box-select / ctrl-click — see CLAUDE.md), so
  // browser-eval tests open the connection-drop menu through this instead.
  // Same precedent as SimulatorView's window.__simWorker.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    (window as unknown as Record<string, unknown>).__openConnectionDropMenu =
      (origin: ConnectionOrigin, x: number, y: number) => {
        const rf = rfInstance.current;
        const flowPos = rf ? rf.screenToFlowPosition({ x, y }) : { x: 0, y: 0 };
        const bounds = editorWrapperRef.current?.getBoundingClientRect();
        setContextMenu({
          x: x - (bounds?.left ?? 0),
          y: y - (bounds?.top ?? 0),
          flowX: flowPos.x,
          flowY: flowPos.y,
          target: { type: 'connection-drop', origin },
        });
      };
    return () => { delete (window as unknown as Record<string, unknown>).__openConnectionDropMenu; };
  }, []);

  // DEV-only test hooks for the two node-context-menu edits. The MENU path is
  // drivable (a node right-click does fire via dispatchEvent), but the submenu
  // is CSS-hover-gated and the morph list is rebuilt per render, so a test that
  // wants to assert SEMANTICS drives the same functions the menu items call.
  // Same precedent as __moveSelectionToScope / __openSelectionMenu.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const w = window as unknown as Record<string, unknown>;
    w.__dissolveNode = (nodeId: string) => dissolveNode(nodeId);
    w.__morphOptions = (nodeId: string) => morphOptionsForRef.current(nodeId).map(o => o.spec.to);
    w.__morphNode = (nodeId: string, to: string) => {
      const spec = morphOptionsForRef.current(nodeId).find(o => o.spec.to === to)?.spec;
      if (!spec) return false;
      morphNode(nodeId, spec);
      return true;
    };
    // ORGANIZE — the submenu is CSS-hover-gated and a box-select cannot be
    // driven synthetically, so a browser-side check drives the same function the
    // menu item calls. `scopeSel: 'selection'` reads the live React Flow
    // selection rather than a context-menu payload, which is what a test can set.
    w.__organize = (scopeSel: 'scope' | 'selection', style: OrganizeStyle) => {
      const selected = nodesRef.current.filter(n => n.selected).map(n => n.id);
      return organizeIds(scopeSel === 'selection' ? new Set(selected) : null, style);
    };
    return () => { delete w.__dissolveNode; delete w.__morphOptions; delete w.__morphNode; delete w.__organize; };
  }, [dissolveNode, morphNode, organizeIds]);

  // DEV-only test hook: box-select multi-selection can't be driven by synthetic
  // events either (same limitation), so browser-eval tests open the selection
  // context menu (the one carrying "Create Macro from Selection") through this.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    (window as unknown as Record<string, unknown>).__openSelectionMenu =
      (nodeIds: string[], x: number, y: number) => {
        const rf = rfInstance.current;
        const flowPos = rf ? rf.screenToFlowPosition({ x, y }) : { x: 0, y: 0 };
        const bounds = editorWrapperRef.current?.getBoundingClientRect();
        setContextMenu({
          x: x - (bounds?.left ?? 0),
          y: y - (bounds?.top ?? 0),
          flowX: flowPos.x,
          flowY: flowPos.y,
          target: { type: 'selection', nodeIds },
        });
      };
    return () => { delete (window as unknown as Record<string, unknown>).__openSelectionMenu; };
  }, []);

  const onConnectStart: OnConnectStart = useCallback((_event, params) => {
    isConnecting.current = true;
    setIsConnecting(true);
    // HOVER HIGHLIGHT — a wire drag owns the canvas with the magenta handle
    // compatibility glow; two glows at once is noise (risk R8).
    clearHoverRef.current();
    connectionOriginRef.current = null;
    if (params.handleId && params.nodeId) {
      const parsed = parseHandleId(params.handleId);
      if (parsed) {
        const srcNode = nodesRef.current.find(n => n.id === params.nodeId);
        const info = srcNode ? getOriginPortInfo(srcNode, parsed.portId, modelRef.current) : null;
        const origin: ConnectionOrigin = {
          nodeId: params.nodeId,
          portId: parsed.portId,
          kind: parsed.kind,
          category: parsed.category,
          dataType: info?.dataType,
          isArray: info?.isArray,
          arrayCapable: info?.arrayCapable,
          compositeCapable: info?.compositeCapable,
        };
        connectionOriginRef.current = origin;
        setConnectingFrom({
          category: origin.category,
          kind: origin.kind,
          dataType: origin.dataType,
          isArray: origin.isArray,
          nodeId: origin.nodeId,
          portId: origin.portId,
        });
      }
    }
  }, []);
  const onConnectEnd: OnConnectEnd = useCallback((event, connectionState: FinalConnectionState) => {
    isConnecting.current = false;
    setIsConnecting(false);
    const origin = connectionOriginRef.current;
    connectionOriginRef.current = null;
    setConnectingFrom(null);
    if (!origin) return;
    // Skip ONLY when the release landed on a port (valid or invalid). For any
    // non-port release — empty pane, node body, controls, minimap overlay,
    // background — pop the compatible-nodes menu so the user gets the same
    // affordance regardless of where they let go inside the canvas.
    if (connectionState.toHandle) return;
    const me = event as MouseEvent;
    const clientX = typeof me.clientX === 'number'
      ? me.clientX
      : ((event as TouchEvent).changedTouches?.[0]?.clientX ?? 0);
    const clientY = typeof me.clientY === 'number'
      ? me.clientY
      : ((event as TouchEvent).changedTouches?.[0]?.clientY ?? 0);
    const rf = rfInstance.current;
    if (!rf) return;
    // Resolve the React Flow root for menu positioning. If the release happened
    // outside the canvas entirely (dragged into a sidebar), silently bail.
    const target = event.target as Element | null;
    const rfRoot = (target?.closest('.react-flow') as HTMLElement | null)
      ?? (document.querySelector('.react-flow') as HTMLElement | null);
    if (!rfRoot) return;
    const bounds = rfRoot.getBoundingClientRect();
    // If the release was outside the canvas bounds, also bail.
    if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return;
    const flowPos = rf.screenToFlowPosition({ x: clientX, y: clientY });
    pasteFlowPos.current = { x: flowPos.x, y: flowPos.y };
    setContextMenu({
      x: clientX - bounds.left,
      y: clientY - bounds.top,
      flowX: flowPos.x,
      flowY: flowPos.y,
      target: { type: 'connection-drop', origin },
    });
    // The same LMB-up that fired onConnectEnd will, a tick later, also fire a
    // synthesized `click` on the editor wrapper — which otherwise calls
    // `setContextMenu(null)` and closes the menu we just opened. Skip exactly
    // one click. (The RMB-during-LMB-drag case works without this because RMB
    // doesn't generate a click event.)
    suppressNextEditorClickRef.current = true;
  }, []);

  // Double-click: enter macro, dissolve a reroute, or toggle collapse
  const onNodeDoubleClick = useCallback((_event: React.MouseEvent, node: Node) => {
    const nodeData = node.data as Record<string, unknown>;
    if (nodeData.nodeType === 'macro') {
      const macroDefId = (nodeData.config as Record<string, unknown>)?.macroDefId as string;
      if (macroDefId) changeScope(prev => [...prev, macroDefId]);
    } else if (nodeData.nodeType === 'runStateMachine' && attributeOf(modelRef.current, String((nodeData.config as Record<string, unknown>).attributeId ?? ''))?.diagram) {
      openDiagram(String((nodeData.config as Record<string, unknown>).attributeId));
    } else if (node.type === 'rerouteNode') {
      // Reroutes had no double-click behaviour, and "double-click a wire element
      // to take it out" is already the editor's idiom (an edge double-click
      // deletes it). Dissolve keeps the connection, and Ctrl+Z restores the dot.
      dissolveReroute(node.id);
    } else if (node.type === 'caNode') {
      updateNodeData(node.id, { ...node.data, isCollapsed: !nodeData.isCollapsed });
      scheduleSync();
    }
  }, [updateNodeData, scheduleSync, dissolveReroute, changeScope, openDiagram]);

  // CANVAS PERF — the remaining `<ReactFlow>` callback props, each a stable
  // `useCallback` (see the RF_* constants block at module scope for why an
  // inline arrow here is not free: `onMove` is a store-tracked field and
  // `onEdgeDoubleClick` is a memo prop of the EdgeRenderer, so either one
  // re-rendered every edge on every GraphEditorInner render).
  const onRfInit = useCallback((instance: ReactFlowInstance) => { rfInstance.current = instance; }, []);
  const onRfMouseMove = useCallback((e: React.MouseEvent) => {
    const rf = rfInstance.current;
    if (!rf) return;
    lastClientMousePos.current = { x: e.clientX, y: e.clientY };
    lastFlowMousePos.current = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  }, []);
  const onRfMove = useCallback((_e: unknown, viewport: { x: number; y: number; zoom: number }) => {
    // Key the saved viewport by the scope the user is CURRENTLY in,
    // so root vs each macro keep independent pan/zoom.
    const scopeId = currentScope[currentScope.length - 1] ?? 'root';
    setSavedGraphViewport(scopeId, viewport);
  }, [currentScope]);
  const onEdgeDoubleClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    setEdges(eds => eds.filter(e => e.id !== edge.id));
    scheduleSync();
  }, [setEdges, scheduleSync]);

  const navigateToScope = useCallback((index: number) => {
    changeScope(prev => prev.slice(0, index + 1));
  }, [changeScope]);

  // --- state diagrams ---
  const openDiagramId = diagramOfScope(innermost(liveScope));
  const owned = ownedGraph(model, innermost(liveScope));
  const showAllAttributes = useShowAllAttributes();
  const openGraph = useCallback((defId: string) => changeScope(prev => [...prev, defId]), [changeScope]);
  const leaveScope = useCallback(() => changeScope(prev => (prev.length > 1 ? prev.slice(0, -1) : prev)), [changeScope]);
  /** Go to a node of the rules, selected and in view: once the canvas has loaded them. */
  const showNode = useCallback((nodeId: string) => {
    changeScope(() => ['root']);
    setTimeout(() => {
      setNodes(nds => nds.map(n => (!!n.selected === (n.id === nodeId) ? n : { ...n, selected: n.id === nodeId })));
      void rfInstance.current?.fitView({ nodes: [{ id: nodeId }], maxZoom: 1, duration: 200 });
    }, 120);
  }, [changeScope, setNodes]);

  /** "Agents rules › ◉ Type › Red cell: while here": each part goes there. */
  const path = liveScope.map((scopeId, i) => {
    const attr = attributeOf(model, diagramOfScope(scopeId) ?? ''), graph = ownedGraph(model, scopeId);
    const label = scopeId !== 'root' ? (attr ? `\u25C9 ${attr.name}` : graph ? ownedGraphName(graph.attr, graph.owner)
      : model.macroDefs?.find(m => m.id === scopeId)?.name || scopeId)
      : liveScope.some(diagramOfScope) ? (activeGraph === 'agents' ? 'Agents rules' : 'Cells rules') : 'Root';
    return (
      <span key={i}>
        {i > 0 && <span className={styles.breadcrumbSep}>&rsaquo;</span>}
        <button
          className={`${styles.breadcrumbItem} ${i === liveScope.length - 1 ? styles.breadcrumbActive : ''}`}
          onClick={() => navigateToScope(i)}
        >
          {label}
        </button>
      </span>
    );
  });

  // Undo Macro — restore subgraph inline
  const undoMacro = useCallback(() => {
    if (!contextMenu || contextMenu.target.type !== 'node' || !contextMenu.target.isMacro) return;
    pushCurrentSnapshot();
    const macroNodeId = contextMenu.target.nodeId;
    // Use getNodes() for fresh positions (avoids stale closure)
    const freshNodes = getNodes();
    const macroNode = freshNodes.find(n => n.id === macroNodeId);
    if (!macroNode) { setContextMenu(null); return; }

    const nodeData = macroNode.data as Record<string, unknown>;
    const macroDefId = (nodeData.config as Record<string, unknown>)?.macroDefId as string;
    const macroDef = (model.macroDefs || []).find(m => m.id === macroDefId);
    if (!macroDef) { setContextMenu(null); return; }

    // Identify boundary nodes
    const boundaryNodeIds = new Set(
      macroDef.nodes
        .filter(n => {
          const nt = (n.data as Record<string, unknown>).nodeType;
          return nt === 'macroInput' || nt === 'macroOutput';
        })
        .map(n => n.id),
    );

    // Restore subgraph nodes centered on the macro node (excluding boundary
    // nodes). Internal positions can't be assumed relative to (0,0): that only
    // holds for macros built via Create-from-Selection. Macros created by
    // import (.gcamacro) or palette drop carry absolute coords, so naively
    // adding macroNode.position flung them far away. Instead, align the
    // internal cluster's bounding-box center to the macro node's center —
    // origin-independent, so the dissolved nodes land where the macro was.
    const internalNodes = macroDef.nodes.filter(n => !boundaryNodeIds.has(n.id));
    let offsetX = macroNode.position.x;
    let offsetY = macroNode.position.y;
    if (internalNodes.length > 0) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of internalNodes) {
        const d = n.data as Record<string, unknown> | undefined;
        const w = typeof d?.width === 'number' ? (d.width as number) : 200;
        const h = typeof d?.height === 'number'
          ? (d.height as number)
          : (d?.isCollapsed ? 32 : 100);
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
      }
      const clusterCx = (minX + maxX) / 2;
      const clusterCy = (minY + maxY) / 2;
      const { w: mw, h: mh } = nodeSize(macroNode);
      offsetX = (macroNode.position.x + mw / 2) - clusterCx;
      offsetY = (macroNode.position.y + mh / 2) - clusterCy;
    }
    const restoredRFNodes: Node[] = macroDef.nodes
      .filter(n => !boundaryNodeIds.has(n.id))
      .map(n => ({
        id: n.id,
        type: n.type === 'groupNode' ? 'groupNode' : n.type === 'commentNode' ? 'commentNode' : n.type === 'rerouteNode' ? 'rerouteNode' : 'caNode',
        position: { x: n.position.x + offsetX, y: n.position.y + offsetY },
        data: n.data,
        selected: true,
        ...(n.type === 'groupNode' ? { dragHandle: '[data-drag-handle="true"]' } : {}),      }));

    // Restore only internal edges (exclude bridging edges touching boundary nodes)
    const restoredRFEdges: Edge[] = macroDef.edges
      .filter(e => !boundaryNodeIds.has(e.source) && !boundaryNodeIds.has(e.target))
      .map(e => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        style: { stroke: e.sourceHandle.includes('flow') ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
      }));

    // Reconnect external edges: trace through boundary nodes to find actual internal targets.
    // For inputs: MacroNode input port -> MacroInput output port -> bridging edge -> actual internal node
    // For outputs: actual internal node -> bridging edge -> MacroOutput input port -> MacroNode output port
    const edgesToMacro = edges.filter(e => e.target === macroNodeId);
    const edgesFromMacro = edges.filter(e => e.source === macroNodeId);

    const reconnectedInputEdges: Edge[] = edgesToMacro.flatMap(e => {
      const parsed = parseHandleId(e.targetHandle ?? '');
      const portId = parsed?.portId || '';
      const exposedPort = macroDef.exposedInputs.find(p => p.portId === portId);
      if (!exposedPort) return [];
      // Trace: find EVERY bridging edge from the MacroInput port to an internal
      // node. A single boundary port legitimately fans out to several internal
      // consumers (Create Macro emits exactly that when one outer source feeds
      // several selected nodes), so `.find` would silently drop all but the
      // first and undoing the macro would lose those wires.
      const bridgeHandle = handleId({ id: exposedPort.portId, kind: 'output', category: exposedPort.category });
      const bridgingEdges = macroDef.edges.filter(
        be => be.source === exposedPort.internalNodeId && be.sourceHandle === bridgeHandle,
      );
      return bridgingEdges.map((be, j) => ({
        ...e,
        id: j === 0 ? `restored_${e.id}` : `restored_${e.id}_${j}`,
        target: be.target,
        targetHandle: be.targetHandle,
      }));
    });

    const reconnectedOutputEdges: Edge[] = edgesFromMacro.flatMap(e => {
      const parsed = parseHandleId(e.sourceHandle ?? '');
      const portId = parsed?.portId || '';
      const exposedPort = macroDef.exposedOutputs.find(p => p.portId === portId);
      if (!exposedPort) return [];
      // Trace: find EVERY bridging edge from an internal node into the MacroOutput
      // port — the exact mirror of the input direction above, and `.filter` for
      // the same reason. A MacroOutput input port is a FLOW input when its
      // component had several internal sources converging on one outer consumer
      // (Create Macro emits exactly that), so `.find` returned only the first and
      // Undo Macro silently lost every other internal source's wire. A value port
      // always has exactly one, so it is unchanged.
      const bridgeHandle = handleId({ id: exposedPort.portId, kind: 'input', category: exposedPort.category });
      const bridgingEdges = macroDef.edges.filter(
        be => be.target === exposedPort.internalNodeId && be.targetHandle === bridgeHandle,
      );
      return bridgingEdges.map((be, j) => ({
        ...e,
        id: j === 0 ? `restored_${e.id}` : `restored_${e.id}_${j}`,
        source: be.source,
        sourceHandle: be.sourceHandle,
      }));
    });

    // Remove macro node and its edges, add restored subgraph (select restored, deselect others)
    setNodes(nds => [
      ...nds.filter(n => n.id !== macroNodeId).map(n => ({ ...n, selected: false })),
      ...restoredRFNodes,
    ]);
    setEdges(eds => [
      ...eds.filter(e => e.source !== macroNodeId && e.target !== macroNodeId),
      ...restoredRFEdges,
      ...reconnectedInputEdges,
      ...reconnectedOutputEdges,
    ]);

    // Remove macro definition, but only if no OTHER macro instance still
    // references it. Duplicating a macro clones its def by default (so each
    // instance has its own), but Duplicate LINKED, a Project-Macro palette drop
    // and older saved files all share a def across instances. Keeping the def
    // alive while references remain prevents Undo Macro on one from silently
    // breaking the others.
    //
    // TWO sources, deliberately. `freshNodes` is the LIVE canvas (the model copy
    // of the graph being edited can lag by one debounced sync), and
    // `countMacroInstances` is THE model-wide walk -- Cells + Agents + Overseer +
    // every macro subgraph. Before it was widened this check saw only the Cells
    // graph and `macroDefs`, so undoing the last CELLS instance deleted a def a
    // linked instance on the Agents or Overseer graph was still using.
    //
    // `macroNodeId` is excluded because the model may still hold the very node
    // being undone. Adding the model-wide term can therefore only ever make
    // `otherInstanceExists` MORE true -- it can only KEEP a def, never delete
    // one -- so any residual staleness is harmless (an unreferenced def is
    // hidden from the palette anyway; see the documented Undo asymmetry).
    const otherInstanceExists =
      freshNodes.some(n =>
        n.id !== macroNodeId
        && (n.data as Record<string, unknown>)?.nodeType === 'macro'
        && ((n.data as Record<string, unknown>).config as Record<string, unknown> | undefined)?.macroDefId === macroDefId,
      )
      || countMacroInstances(model, macroDefId, macroNodeId) > 0;
    if (!otherInstanceExists) {
      removeMacro(macroDefId);
    }
    scheduleSync();
    setContextMenu(null);
  // `model` (whole) rather than `model.macroDefs`: the ref-check is now the
  // model-wide `countMacroInstances`, which reads every graph store too.
  }, [contextMenu, getNodes, edges, model, removeMacro, setNodes, setEdges, scheduleSync]);


  // =========================================================================
  // MOVE A SELECTION ACROSS A MACRO BOUNDARY
  //
  // Drag a selected node by the grip in its HEADER onto a macro INSTANCE to
  // move the whole selection INSIDE that macro — or, while editing a macro,
  // onto either BOUNDARY node to move it OUT. Every crossing connection is
  // preserved; the rewiring itself lives in the pure `macroMoveScope` module,
  // which the DEV hook drives through this SAME function.
  //
  // ⚠ UNDO COVERS THE CANVAS HALF ONLY: a snapshot holds one graph, so Ctrl+Z puts
  // back the graph on screen, not the other side of the move. Same shape as the
  // documented "Make Independent Copy" undo asymmetry.
  // =========================================================================

  const [scopeNotice, setScopeNotice] = useState<{ text: string; warn: boolean } | null>(null);
  const scopeNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** An in-app notice, never `window.alert` — a modal dialog blocks the render
   *  loop (and every browser-eval verification harness with it). */
  const showScopeNotice = useCallback((text: string, warn = true) => {
    if (scopeNoticeTimer.current) clearTimeout(scopeNoticeTimer.current);
    setScopeNotice({ text, warn });
    scopeNoticeTimer.current = setTimeout(() => setScopeNotice(null), 6000);
  }, []);
  useEffect(() => () => { if (scopeNoticeTimer.current) clearTimeout(scopeNoticeTimer.current); }, []);

  /** Write the CURRENT scope's graph to the model NOW (the routing
   *  `scheduleSync` uses, minus the 100 ms debounce). A cross-scope move
   *  dispatches several actions that must see a consistent model, so the open
   *  canvas cannot be left 100 ms behind. */
  const writeScopeNow = useCallback((gn: GraphNode[], ge: GraphEdge[]) => {
    if (syncTimer.current) { clearTimeout(syncTimer.current); syncTimer.current = null; }
    const scopeId = currentScopeRef.current[currentScopeRef.current.length - 1];
    if (!scopeId || scopeId === 'root') {
      if (activeGraphRef.current === 'agents') setAgentGraph(gn, ge);
      else if (activeGraphRef.current === 'overseer') setOverseerGraph(gn, ge);
      else setGraph(gn, ge);
    } else {
      updateMacro(scopeId, { nodes: gn, edges: ge });
    }
  }, [setGraph, setAgentGraph, setOverseerGraph, updateMacro]);

  /** A port that VANISHED invalidates that handle at every OTHER instance, in
   *  every graph and every nested def. Dispatched AFTER the writes above so the
   *  reducer prunes over fresh arrays. */
  const pruneRemovedPorts = useCallback((defId: string, removedIn: string[], removedOut: string[], def: MacroDef) => {
    // Guard against a re-issued id: a port removed here whose id the SAME move
    // then handed to a NEW port must not be pruned.
    const live = new Set([...def.exposedInputs, ...def.exposedOutputs].map(p => p.portId));
    const handles: string[] = [];
    for (const p of removedIn) if (!live.has(p)) handles.push(`input_value_${p}`, `input_flow_${p}`);
    for (const p of removedOut) if (!live.has(p)) handles.push(`output_value_${p}`, `output_flow_${p}`);
    if (handles.length > 0) pruneMacroInstanceEdges(defId, handles);
  }, [pruneMacroInstanceEdges]);

  /**
   * THE ONE CODE PATH the drop and the DEV hook both run.
   * `targetNodeId` decides the direction: a `macro` node means move IN, a
   * `macroInput`/`macroOutput` boundary node means move OUT.
   */
  const performScopeMove = useCallback((movingIdsIn: string[], targetNodeId: string): boolean => {
    const graphNodes = toGraphNodes(getNodes());
    const graphEdges = toGraphEdges(edgesRef.current);
    const target = graphNodes.find(n => n.id === targetNodeId);
    if (!target) { showScopeNotice('That drop target is no longer on the canvas.'); return false; }

    const movingIds = filterMovableIds(graphNodes, movingIdsIn).filter(id => id !== targetNodeId);
    if (movingIds.length === 0) {
      showScopeNotice('Nothing in that selection can cross a macro boundary (boundary nodes and event roots stay put).');
      return false;
    }
    const scopeId = currentScopeRef.current[currentScopeRef.current.length - 1];
    const insideDefId = scopeId && scopeId !== 'root' ? scopeId : null;
    const targetType = target.data?.nodeType;

    // ---------------- MOVE IN -------------------------------------------
    if (targetType === 'macro') {
      const childDefId = (target.data.config as Record<string, unknown> | undefined)?.macroDefId as string | undefined;
      const childDef = (model.macroDefs || []).find(m => m.id === childDefId);
      if (!childDef) { showScopeNotice('That macro instance has no definition to move into.'); return false; }
      const r = moveIntoMacro({ def: childDef, parentNodes: graphNodes, parentEdges: graphEdges, instanceNodeId: targetNodeId, movingIds });
      if (!r.ok) { showScopeNotice(r.error); return false; }
      pushCurrentSnapshot();

      // A control in the PARENT def targeting a node that just moved into the
      // child would resolve to a node that def no longer owns.
      if (insideDefId) {
        const parentDef = (model.macroDefs || []).find(m => m.id === insideDefId);
        if (parentDef) {
          const stripped = stripControlsForNodes(parentDef, new Set(movingIds));
          if (stripped !== parentDef) updateMacro(insideDefId, { controls: stripped.controls });
        }
      }
      writeScopeNow(r.parentNodes, r.parentEdges);
      setNodes(toRFNodes(r.parentNodes));
      setEdges(toRFEdges(r.parentEdges));
      updateMacro(childDef.id, {
        nodes: r.def.nodes, edges: r.def.edges,
        exposedInputs: r.def.exposedInputs, exposedOutputs: r.def.exposedOutputs,
      });
      pruneRemovedPorts(childDef.id, r.removedInputPortIds, r.removedOutputPortIds, r.def);
      // Adding a port is safe for the other instances (they grow an unconnected
      // port); REMOVING one drops their wires into it, so say so.
      const siblings = countInstancesEverywhere(model, childDef.id) - 1;
      const cascade = siblings > 0 && (r.removedInputPortIds.length + r.removedOutputPortIds.length) > 0
        ? ` Wires into the removed port(s) at ${siblings} other linked instance${siblings === 1 ? '' : 's'} were dropped.`
        : '';
      showScopeNotice(
        `Moved ${r.movedIds.length} node${r.movedIds.length === 1 ? '' : 's'} into "${childDef.name}". ${r.notes.join(' ')}${cascade}`.trim(),
        false,
      );
      return true;
    }

    // ---------------- MOVE OUT ------------------------------------------
    if (targetType === 'macroInput' || targetType === 'macroOutput') {
      if (ownedGraph(model, insideDefId ?? undefined)) { showScopeNotice('Around this graph is a diagram, which holds no nodes.'); return false; }
      if (!insideDefId) { showScopeNotice('A boundary node only accepts a drop while you are editing its macro.'); return false; }
      const modelDef = (model.macroDefs || []).find(m => m.id === insideDefId);
      if (!modelDef) { showScopeNotice('This macro definition is missing.'); return false; }

      // ⚠ LINKED INSTANCES: pulling a node out would silently strip that
      // computation from every OTHER instance too. Refuse, and name the way out
      // (the link badge's "Make Independent Copy").
      const instances = countInstancesEverywhere(model, insideDefId);
      if (instances > 1) {
        showScopeNotice(`"${modelDef.name}" has ${instances} linked instances — moving a node out would change all of them. Open the instance's link badge and pick "Make Independent Copy" first.`);
        return false;
      }
      const loc = locateMacroInstance(model, insideDefId);
      if (!loc) { showScopeNotice(`"${modelDef.name}" has no instance in any graph, so there is nowhere to move the nodes to.`); return false; }

      // The def on screen is authoritative (its edits may not have synced yet);
      // its ports and controls come from the model.
      const liveDef: MacroDef = { ...modelDef, nodes: graphNodes, edges: graphEdges };
      const r = moveOutOfMacro({ def: liveDef, parentNodes: loc.nodes, parentEdges: loc.edges, instanceNodeId: loc.instanceId, movingIds });
      if (!r.ok) { showScopeNotice(r.error); return false; }
      pushCurrentSnapshot();

      if (loc.store === 'macro') updateMacro(loc.defId, { nodes: r.parentNodes, edges: r.parentEdges });
      else if (loc.store === 'agents') setAgentGraph(r.parentNodes, r.parentEdges);
      else if (loc.store === 'overseer') setOverseerGraph(r.parentNodes, r.parentEdges);
      else setGraph(r.parentNodes, r.parentEdges);

      if (syncTimer.current) { clearTimeout(syncTimer.current); syncTimer.current = null; }
      updateMacro(insideDefId, {
        nodes: r.def.nodes, edges: r.def.edges,
        exposedInputs: r.def.exposedInputs, exposedOutputs: r.def.exposedOutputs,
        controls: r.def.controls,
      });
      setNodes(toRFNodes(r.def.nodes));
      setEdges(toRFEdges(r.def.edges));
      pruneRemovedPorts(insideDefId, r.removedInputPortIds, r.removedOutputPortIds, r.def);
      showScopeNotice(
        `Moved ${r.movedIds.length} node${r.movedIds.length === 1 ? '' : 's'} out to the parent graph. ${r.notes.join(' ')}`.trim(),
        false,
      );
      return true;
    }

    showScopeNotice('Drop a selection onto a MACRO instance to move it in, or onto a Macro Input / Macro Output node to move it out.');
    return false;
  }, [getNodes, model, showScopeNotice, pushCurrentSnapshot, updateMacro, writeScopeNow, setNodes, setEdges, setGraph, setAgentGraph, setOverseerGraph, pruneRemovedPorts]);

  // --- the gesture ---------------------------------------------------------
  const scopeDragRef = useRef<{ movingIds: string[]; targetIds: Set<string>; hoverId: string | null } | null>(null);

  const endScopeDrag = useCallback((commit: boolean) => {
    const st = scopeDragRef.current;
    scopeDragRef.current = null;
    setScopeDrag(null);
    if (commit && st && st.hoverId) performScopeMove(st.movingIds, st.hoverId);
  }, [performScopeMove]);

  const beginScopeDrag = useCallback((nodeId: string, e: ScopeDragPointer): boolean => {
    if (scopeDragRef.current) return false;
    const rfNodes = getNodes();
    const graphNodes = toGraphNodes(rfNodes);
    const selected = rfNodes.filter(n => n.selected).map(n => n.id);
    const wanted = selected.includes(nodeId) ? selected : [nodeId];
    const movingIds = filterMovableIds(graphNodes, wanted);
    if (movingIds.length === 0) {
      showScopeNotice('Boundary nodes and event roots cannot cross a macro boundary.');
      return false;
    }
    const moving = new Set(movingIds);
    const scopeId = currentScopeRef.current[currentScopeRef.current.length - 1];
    const insideMacro = !!scopeId && scopeId !== 'root' && !ownedGraph(modelRef.current, scopeId);
    const targetIds = new Set<string>();
    for (const n of graphNodes) {
      if (moving.has(n.id)) continue;
      const t = n.data?.nodeType;
      if (t === 'macro') targetIds.add(n.id);
      else if (insideMacro && (t === 'macroInput' || t === 'macroOutput')) targetIds.add(n.id);
    }
    if (targetIds.size === 0) {
      showScopeNotice(insideMacro
        ? 'Nothing to drop onto — this macro has no boundary node and no nested macro instance.'
        : 'Nothing to drop onto — add a macro instance to this graph first.');
      return false;
    }

    scopeDragRef.current = { movingIds, targetIds, hoverId: null };
    setScopeDrag({ movingIds: moving, targetIds, hoverId: null });

    // FLOW coordinates, never `document.elementFromPoint` — that does not
    // hit-test React Flow's transformed viewport in a hidden/occluded pane,
    // which would make the whole gesture unverifiable.
    const hitTest = (clientX: number, clientY: number): string | null => {
      const rf = rfInstance.current;
      if (!rf) return null;
      const p = rf.screenToFlowPosition({ x: clientX, y: clientY });
      let hit: string | null = null;
      for (const n of getNodes()) {
        if (!targetIds.has(n.id)) continue;
        const { w, h } = nodeSize(n);
        if (p.x >= n.position.x && p.x <= n.position.x + w && p.y >= n.position.y && p.y <= n.position.y + h) {
          hit = n.id;   // last match wins — later in the array paints on top
        }
      }
      return hit;
    };

    const setHover = (clientX: number, clientY: number) => {
      const st = scopeDragRef.current;
      if (!st) return;
      const hover = hitTest(clientX, clientY);
      if (hover === st.hoverId) return;
      st.hoverId = hover;
      setScopeDrag({ movingIds: moving, targetIds, hoverId: hover });
    };
    const onMove = (ev: PointerEvent) => setHover(ev.clientX, ev.clientY);
    const onUp = () => { cleanup(); endScopeDrag(true); };
    const onCancel = () => { cleanup(); endScopeDrag(false); };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      cleanup();
      endScopeDrag(false);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    setHover(e.clientX, e.clientY);
    return true;
  }, [getNodes, showScopeNotice, endScopeDrag]);

  useEffect(() => {
    setScopeMoveApi({ beginScopeDrag });
    return () => setScopeMoveApi(null);
  }, [beginScopeDrag]);

  // A scope drag must never outlive the graph it started in.
  useEffect(() => {
    if (getScopeDrag()) { scopeDragRef.current = null; setScopeDrag(null); }
  }, [currentScope, activeGraph, modelVersion]);

  // DEV-only test hook: React Flow node drags (and therefore the grip's own
  // pointer gesture) cannot be driven by synthetic pointer events — the same
  // limitation as box-select and the connection drag. Browser-eval tests run
  // the move through the SAME `performScopeMove` the drop calls.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    (window as unknown as Record<string, unknown>).__moveSelectionToScope =
      (nodeIds: string[], dropTargetNodeId: string) => performScopeMove(nodeIds, dropTargetNodeId);
    return () => { delete (window as unknown as Record<string, unknown>).__moveSelectionToScope; };
  }, [performScopeMove]);

  // Sync on node data changes (config edits via inline widgets)
  const onNodeDataChange = useCallback(() => {
    pushDebouncedSnapshot();
    scheduleSync();
  }, [scheduleSync, pushDebouncedSnapshot]);

  // Panel-drag highlight: when the user starts dragging a side-panel item,
  // light up every existing canvas port that a to-be-spawned related node
  // could connect to. CaNode reads `compatibleHandlesForDrag` and applies the
  // existing `handleCompatible` glow. Recomputed whenever the drag payload
  // OR the nodes/edges list changes mid-drag (rare but cheap to handle).
  useEffect(() => {
    const recompute = () => {
      const payload = currentModelElementDrag as ModelElementDragPayload | null;
      if (!payload) { clearCompatibleHandlesForDrag(); return; }
      // Build the occupied-inputs set so we don't suggest snapping to a
      // value-input that already has an edge.
      const occupied = new Set<string>();
      for (const e of edgesRef.current) {
        if (!e.targetHandle) continue;
        const parsed = parseHandleId(e.targetHandle);
        if (parsed && parsed.kind === 'input' && parsed.category === 'value') {
          occupied.add(`${e.target}|${parsed.portId}`);
        }
      }
      const compatible = computeCompatibleHandlesForDrag(payload, nodesRef.current, occupied);
      setCompatibleHandlesForDrag(compatible);
    };
    const unsub = subscribeCurrentModelElementDrag(recompute);
    recompute();
    return () => { unsub(); clearCompatibleHandlesForDrag(); };
  }, []);

  // Shared search + keyboard-navigable node list, rendered by BOTH the
  // connection-drop menu and the pane quick-add menu (Spacebar / right-click on
  // blank canvas). `dropMenuItems` already encodes the right filter per target
  // (compatible nodes for connection-drop; every available node for pane).
  const renderQuickAddSearch = (placeholder: string, emptyText: string) => {
    const mt = contextMenu?.target;
    const origin = mt && (mt.type === 'connection-drop' || mt.type === 'link-splice') ? mt.origin : null;
    const effIdx = usableFrom(dropMenuItems, Math.min(dropMenuSelIdx, dropMenuItems.length - 1));
    // Flat keyboard-selectable rows with category headers interleaved (the flat
    // index drives ↑/↓).
    const rows: React.ReactNode[] = [];
    let lastCat: string | null = null;
    dropMenuItems.forEach((item, i) => {
      if (item.kind === 'node' && item.def.category !== lastCat) {
        lastCat = item.def.category;
        rows.push(<div key={`cat-${lastCat}`} className={styles.contextCategory}>{lastCat}</div>);
      }
      rows.push(
        <button
          key={item.key}
          data-drop-key={item.key}
          className={`${styles.contextItem} ${i === effIdx ? styles.contextItemSelected : ''}`}
          disabled={item.kind === 'node' && !!item.why}
          title={item.kind === 'node'
            ? item.why ?? item.def.description
            : 'Insert a reroute relay that carries this output to a new spot (drag from it to fan out)'}
          onMouseMove={() => { if (i !== effIdx) setDropMenuSelIdx(i); }}
          onClick={e => { e.stopPropagation(); commitDropMenuItem(item); }}
        >
          <span
            className={styles.contextDot}
            style={{ background: item.kind === 'node' ? item.def.color : (origin?.category === 'flow' ? '#4caf50' : '#4cc9f0') }}
          />
          {item.label}
        </button>,
      );
    });
    return (
      <>
        <input
          ref={dropSearchRef}
          className={styles.contextSearch}
          type="text"
          placeholder={placeholder}
          value={dropMenuSearch}
          onChange={e => setDropMenuSearch(e.target.value)}
          onClick={e => e.stopPropagation()}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              if (effIdx >= 0) setDropMenuSelIdx(usableFrom(dropMenuItems, effIdx + step, step));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const item = effIdx >= 0 ? dropMenuItems[effIdx] : undefined;
              if (item) commitDropMenuItem(item);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setContextMenu(null);
            }
          }}
        />
        {dropMenuItems.length === 0 && (
          <div style={{ padding: '6px 10px', fontSize: '0.7rem', color: '#8090a0', fontStyle: 'italic' }}>
            {emptyText}
          </div>
        )}
        <div className={styles.dropList}>{rows}</div>
      </>
    );
  };

  return (
    <div
      ref={editorWrapperRef}
      className={styles.editor}
      onPointerDownCapture={e => {
        // Capture phase so a child that stops propagation (an inline widget, a
        // menu item) can't hide the gesture's origin from the click test below.
        clickDownRef.current = { x: e.clientX, y: e.clientY, primary: e.button === 0 };
      }}
      onClick={e => {
        if (suppressNextEditorClickRef.current) {
          suppressNextEditorClickRef.current = false;
          return;
        }
        setContextMenu(null);
        // Close the modeler's detail (second left) panel — but only for a real
        // LMB CLICK on the canvas itself. See CANVAS_CLICK_TARGETS above.
        const down = clickDownRef.current;
        clickDownRef.current = null;
        if (!down || !down.primary) return;
        if (Math.abs(e.clientX - down.x) > CANVAS_CLICK_SLOP_PX
          || Math.abs(e.clientY - down.y) > CANVAS_CLICK_SLOP_PX) return;
        if (!(e.target as Element | null)?.closest?.(CANVAS_CLICK_TARGETS)) return;
        clearDetailSelections();
      }}
      onChangeCapture={onNodeDataChange}
      onDragOver={onPaletteDragOver}
      onDrop={onPaletteDrop}
    >
      {/* Hidden file input triggered by the "Import Macro..." menu item */}
      <input
        ref={importMacroInputRef}
        type="file"
        accept=".gcamacro,application/json"
        style={{ display: 'none' }}
        onChange={handleMacroFileSelected}
      />
      {/* Bond-Graph Agents — Cells / Agents sub-tab strip. Only when the Agents
          topology is on; pills shown only for CHECKED topologies. Switching at
          root scope swaps the edited graph; inside a macro it pops to root first
          (the macro is shared, but the swap targets the root graph). */}
      {(agentsTopo || overseerOn) && currentScope.length <= 1 && (
        <div className={styles.graphTabs}>
          {model.topologyMode?.gridCells && (
            <button
              className={`${styles.graphTab} ${activeGraph === 'cells' ? styles.graphTabActive : ''}`}
              onClick={() => setActiveGraph('cells')}
              title="The lattice cellular automaton (the field)"
            >
              <span className={styles.graphTabDot} style={{ background: '#4cc9f0' }} />
              Cells
            </button>
          )}
          {model.topologyMode?.agents && (
            <button
              className={`${styles.graphTab} ${activeGraph === 'agents' ? styles.graphTabActive : ''}`}
              onClick={() => setActiveGraph('agents')}
              title="The off-lattice agent behaviour rule (Bond-Graph Agents)"
            >
              <span className={styles.graphTabDot} style={{ background: '#7e57c2' }} />
              Agents
            </button>
          )}
          {overseerOn && (
            <button
              className={`${styles.graphTab} ${activeGraph === 'overseer' ? styles.graphTabActive : ''}`}
              onClick={() => setActiveGraph('overseer')}
              title="The experiment orchestration graph (loops over runs, parameter sweeps, statistics)"
            >
              <span className={styles.graphTabDot} style={{ background: '#e8a13a' }} />
              Overseer
            </button>
          )}
        </div>
      )}
      {currentScope.length > 1 && !openDiagramId && (
        <div className={`${styles.breadcrumb} ${styles.breadcrumbFloating}`}>{path}</div>
      )}
      {owned && (
        <div className={`${styles.breadcrumb} ${styles.attributeScope}`}>
          <span>{showAllAttributes ? 'Showing all attributes' : `Showing what ${whoHas(owned)}`}</span>
          <button className={styles.breadcrumbItem} onClick={() => setShowAllAttributes(!showAllAttributes)}
            title="The lists of attributes in the nodes below">{showAllAttributes ? 'Only what it has' : 'Show all'}</button>
        </div>
      )}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection as IsValidConnection}
        onInit={onRfInit}
        onMouseMove={onRfMouseMove}
        onMove={onRfMove}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onNodeDoubleClick={onNodeDoubleClick}
        // TWO features share these six seams — the Rule Trace tooltip and the
        // HOVER HIGHLIGHT — so each prop is ONE composed callback and each
        // feature keeps its own gate (risk R14). `onNodeMouseMove` was an unused
        // React Flow seam until the hover's thirds needed it, and
        // `onEdgeMouseMove` until the wire hover needed a re-arm after the
        // link-splice press cleared it.
        onNodeMouseEnter={onNodeMouseEnterCombined}
        onNodeMouseMove={onHoverNodeMove}
        onNodeMouseLeave={onNodeMouseLeaveCombined}
        onEdgeMouseEnter={onEdgeMouseEnterCombined}
        onEdgeMouseMove={onHoverEdgeMove}
        onEdgeMouseLeave={onEdgeMouseLeaveCombined}
        // A rubber band owns the pointer, but React Flow keeps firing
        // `onNodeMouseEnter` as it crosses a node.
        onSelectionStart={onSelectionStartCombined}
        onSelectionEnd={onSelectionEndCombined}
        onEdgeDoubleClick={onEdgeDoubleClick}
        nodeTypes={nodeTypes}
        {...openingView}
        // Behind a diagram nothing here may answer: React Flow would take the Delete key.
        deleteKeyCode={openDiagramId ? null : RF_DELETE_KEY_CODES}
        inert={!!openDiagramId}
        snapToGrid={snapEnabled}
        snapGrid={RF_SNAP_GRID}
        panOnDrag={RF_PAN_ON_DRAG}
        selectionOnDrag
        selectionMode={'partial' as SelectionMode}
        multiSelectionKeyCode="Control"
        defaultEdgeOptions={RF_DEFAULT_EDGE_OPTIONS}
        proOptions={RF_PRO_OPTIONS}
      >
        {showGrid && <Background color={gridColor} gap={20} variant={BackgroundVariant.Lines} />}
        <AlignmentGuidesOverlay guides={alignGuides} />
        <Controls showInteractive={false} />
        {/* Canvas toggle buttons */}
        <div className={styles.canvasToggles}>
          <button
            className={`${styles.toggleButton} ${portLabelsVisible ? styles.toggleActive : ''}`}
            onClick={() => { setPortLabelsVisible(v => !v); setShowPortLabels(!portLabelsVisible); }}
            title="Toggle port labels"
          >
            Aa
          </button>
          <button
            className={`${styles.toggleButton} ${showGrid ? styles.toggleActive : ''}`}
            onClick={() => { setShowGrid(v => !v); setShowGridGlobal(!showGrid); }}
            title="Toggle grid"
          >
            #
          </button>
          <button
            className={`${styles.toggleButton} ${snapEnabled ? styles.toggleActive : ''}`}
            onClick={() => { setSnapEnabled(v => !v); setSnapEnabledGlobal(!snapEnabled); }}
            title="Toggle snap to grid"
          >
            &loz;
          </button>
          <button
            className={styles.toggleButton}
            // In LIVE this carries the SHARED collapse intent (both
            // workspaces act the same way on one press) — see
            // `dispatchCanvasFullscreen`. Outside Live it is the bare event
            // each view toggles on, exactly as before.
            onClick={() => dispatchCanvasFullscreen(getLiveShown())}
            title={getLiveShown()
              ? 'Fullscreen canvas — collapses both workspaces’ panels (F)'
              : 'Fullscreen canvas (F)'}
            aria-label="Toggle canvas fullscreen"
          >
            &#x26F6;
          </button>
        </div>
        <MiniMap
          nodeColor={minimapNodeColor}
          // The viewport is marked by a light STROKED rectangle, not by
          // darkening everything else — so the whole overview stays equally
          // readable. The mask path's two subpaths are the outer bounds (drawn
          // `offsetScale` px OUTSIDE the viewBox, so its stroke is clipped
          // away) and the viewport rect, so stroking the path draws only the
          // rectangle. maskStrokeWidth is in SCREEN px (React Flow multiplies
          // it by the view scale).
          maskColor="transparent"
          maskStrokeColor={minimapViewport}
          maskStrokeWidth={2}
          style={{ background: minimapBg }}
          pannable
          zoomable
          onClick={(_e, position) => {
            // Jump the viewport to the clicked spot; keep current zoom. The
            // zoom MUST be passed explicitly — React Flow's setCenter defaults
            // to maxZoom when it's omitted, which snapped the canvas to 2x on
            // every minimap click.
            const inst = rfInstance.current;
            if (inst) inst.setCenter(position.x, position.y, { zoom: inst.getZoom(), duration: 200 });
          }}
        />
      </ReactFlow>
      {openDiagramId && (
        <StateDiagramEditor
          attrId={openDiagramId} path={path} onUp={leaveScope} onShowNode={showNode}
          onOpen={openGraph}
        />
      )}

      {/* RULE TRACE (P4) — the hover tooltip. Rendered here but PORTALLED to
          document.body: a `position: fixed` surface born inside React Flow's
          transformed viewport is positioned against the transform. It is shown
          only while a trace is on screen for this graph (the handlers gate on
          it) and while the context menu is closed. */}
      {traceHover && !contextMenu && (
        <TraceTooltip
          hover={traceHover}
          viewRef={traceViewRef}
          lookupNode={traceLookupNode}
          model={model}
        />
      )}

      {/* Unified context menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className={styles.contextMenu}
          // ⚠ `role="menu"` is load-bearing beyond a11y: it is how every global
          // key handler knows a menu owns the keyboard right now
          // (`overlayOwnsKeyboard`). Without it the quick-add menu's `Enter`
          // would ALSO toggle play in Live — and it cannot be answered from
          // focus, because the search input is focused on a 50 ms timer.
          role="menu"
          style={{
            left: (menuPos ?? contextMenu).x,
            top: (menuPos ?? contextMenu).y,
            visibility: menuPos ? 'visible' : 'hidden',
          }}
        >
          {/* DUPLICATE-CHOICE popover (Ctrl+D on a selection holding a macro):
              Linked or Independent. Two buttons, the first focused (on the
              50 ms timer below — `autoFocus` no-ops on the clamp's hidden
              first frame) so Enter keeps the pre-popover meaning of Ctrl+D
              (independent); `I` / `L`
              answer directly, arrows move between the two, Escape cancels, a
              press outside dismisses (the shared pointerdown listener). */}
          {contextMenu.target.type === 'duplicate-choice' && (() => {
            const { nodeIds, macroCount } = contextMenu.target;
            const ids = new Set(nodeIds);
            const answer = (linked: boolean) => { setContextMenu(null); duplicateSelection(linked, ids); };
            return (
              <div
                onKeyDown={e => {
                  if (e.key === 'Escape') { e.stopPropagation(); setContextMenu(null); }
                  else if (e.key === 'i' || e.key === 'I') { e.stopPropagation(); e.preventDefault(); answer(false); }
                  else if (e.key === 'l' || e.key === 'L') { e.stopPropagation(); e.preventDefault(); answer(true); }
                  else if (e.key === 'Enter' || e.key === ' ') {
                    // Explicit, not left to the button's native activation:
                    // the focused button is the answer, the first one if the
                    // focus is anywhere else inside the popover.
                    e.stopPropagation(); e.preventDefault();
                    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
                    answer(items.indexOf(document.activeElement as HTMLButtonElement) === 1);
                  }
                  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
                    const i = items.indexOf(document.activeElement as HTMLButtonElement);
                    items[(i + 1) % items.length]?.focus();
                  }
                }}
              >
                <div className={styles.contextTitle}>
                  Duplicate {macroCount === 1 ? 'macro' : `${macroCount} macros`} as…
                </div>
                <button
                  ref={dupChoiceFirstRef}
                  className={styles.contextItem}
                  title="Each copy gets its own macro definition — editing one never affects the other"
                  onClick={e => { e.stopPropagation(); answer(false); }}
                >
                  <span><u>I</u>ndependent</span>
                  <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>own copy</span>
                </button>
                <button
                  className={styles.contextItem}
                  title="The copy shares the macro definition — editing the internals of either updates both (a count badge appears on each)"
                  onClick={e => { e.stopPropagation(); answer(true); }}
                >
                  <span><u>L</u>inked</span>
                  <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>mirror</span>
                </button>
              </div>
            );
          })()}

          {/* CONNECTION-DROP context menu (drag link to empty canvas → compatible nodes) */}
          {contextMenu.target.type === 'connection-drop' && (() => {
            const origin = contextMenu.target.origin;
            const titleText = origin.category === 'flow'
              ? `Flow ${origin.kind === 'output' ? 'output' : 'input'} → compatible node`
              : `${origin.dataType ?? 'value'} ${origin.kind === 'output' ? 'output' : 'input'} → compatible node`;
            return (
              <>
                <div className={styles.contextTitle}>{titleText}</div>
                {renderQuickAddSearch('Search… (Enter adds + wires)', `No compatible nodes${dropMenuSearch ? ' match' : ''}`)}
              </>
            );
          })()}

          {/* LINK-SPLICE context menu (press-and-hold a wire → insert a node INTO it) */}
          {contextMenu.target.type === 'link-splice' && (() => {
            const origin = contextMenu.target.origin;
            const titleText = origin.category === 'flow'
              ? 'Insert into link · flow'
              : `Insert into link · ${origin.dataType ?? 'value'}`;
            return (
              <>
                <div className={styles.contextTitle}>{titleText}</div>
                {renderQuickAddSearch(
                  'Search… (Enter inserts + rewires)',
                  `No compatible nodes${dropMenuSearch ? ' match' : ''}`,
                )}
              </>
            );
          })()}

          {/* MODEL-ELEMENT-DROP context menu (drag attribute/neighborhood/etc. from side panel) */}
          {contextMenu.target.type === 'model-element-drop' && (() => {
            const payload = contextMenu.target.element;
            const snap = contextMenu.target.snapToPort;
            // Shared helper: same filter used by `onPaletteDrop` to decide
            // whether to skip the menu (single-option short-circuit).
            const resolved = resolveDropCandidates(payload, snap, model);
            // Group by category
            const grouped = new Map<string, ResolvedDropCandidate[]>();
            for (const r of resolved) {
              const list = grouped.get(r.def.category) ?? [];
              list.push(r);
              grouped.set(r.def.category, list);
            }
            const elemId = payloadElementId(payload);
            const titleByKind: Record<ModelElementDragPayload['kind'], string> = {
              'cell-attribute': 'Cell attribute',
              'model-attribute': 'Model attribute',
              'neighborhood': 'Neighborhood',
              'mapping-a2c': 'Output mapping (A→C)',
              'mapping-c2a': 'Input mapping (C→A)',
              'agent-mapping': 'Agent view (A→C)',
              'agent-mapping-c2a': 'Agent input mapping (C→A)',
              'sprite': 'Sprite',
              'indicator': 'Indicator',
              'variable': 'Local variable',
            };
            const baseTitle = titleByKind[payload.kind];
            let title = baseTitle;
            if (snap) {
              const snapNode = nodesRef.current.find(n => n.id === snap.nodeId);
              const snapData = snapNode?.data as { nodeType?: string; config?: Record<string, unknown> } | undefined;
              const snapDef = snapData?.nodeType ? getNodeDef(snapData.nodeType) : null;
              const snapPortLabel = snapDef?.ports.find(p => p.id === snap.portId)?.label ?? snap.portId;
              title = `${baseTitle} → ${snapDef?.label ?? 'node'}.${snapPortLabel}`;
            }
            return (
              <>
                <div className={styles.contextTitle}>{title}</div>
                {resolved.length === 0 && (
                  <div style={{ padding: '6px 10px', fontSize: '0.7rem', color: '#8090a0', fontStyle: 'italic' }}>
                    {snap ? 'No related node can connect there' : 'No related nodes'}
                  </div>
                )}
                {Array.from(grouped.entries()).map(([cat, items]) => (
                  <div key={cat}>
                    <div className={styles.contextCategory}>{cat}</div>
                    {items.map(({ entry, def, matchPort, why }) => (
                      <button
                        key={def.type}
                        className={styles.contextItem}
                        disabled={!!why}
                        title={why ?? def.description}
                        onClick={e => {
                          e.stopPropagation();
                          const cfg: Record<string, string | number | boolean> = {
                            [entry.configKey]: elemId,
                            ...(entry.extraConfig ?? {}),
                          };
                          if (payload.kind === 'model-attribute') cfg.isColorAttr = payload.isColor;
                          if (snap) {
                            // Auto-connect path: snap-aligned spawn + wire.
                            const screenToFlow = (p: { x: number; y: number }) =>
                              rfInstance.current?.screenToFlowPosition(p) ?? p;
                            const targetScreen = getPortScreenCentre(
                              snap.nodeId, snap.portId, snap.kind, snap.category,
                            );
                            const flowFallback = { x: contextMenu.flowX, y: contextMenu.flowY };
                            const pos = matchPort
                              ? computeSnapPosition(snap, targetScreen, def, matchPort, screenToFlow, flowFallback)
                              : flowFallback;
                            const newId = addNodeAndConnect(def.type, pos, snap, cfg);
                            if (newId && matchPort) {
                              scheduleSnapRefinement(newId, snap, matchPort);
                            }
                          } else {
                            addNodeAtPosition(def.type, { x: contextMenu.flowX, y: contextMenu.flowY }, cfg);
                          }
                          setContextMenu(null);
                        }}
                      >
                        <span className={styles.contextDot} style={{ background: def.color }} />
                        {displayNodeLabel(def)}
                      </button>
                    ))}
                  </div>
                ))}
              </>
            );
          })()}

          {/* PANE context menu */}
          {contextMenu.target.type === 'pane' && (
            <>
              {(() => {
                // Consults BOTH transports, so Paste lights up in a tab that
                // never copied anything (the copy happened in another tab).
                const clip = readGraphClipboard();
                if (!clip || clip.payload.nodes.length === 0) return null;
                if (clip.payload.kind === activeGraphRef.current) {
                  return <button className={styles.contextItem} onClick={e => { e.stopPropagation(); handlePaste(); setContextMenu(null); }}>Paste</button>;
                }
                // Cross-graph clipboard: show WHY paste is unavailable instead
                // of a silently no-op'ing item (handlePaste rejects it anyway).
                const from = graphKindLabel(clip.payload.kind);
                return (
                  <button className={styles.contextItem} disabled title={`Copied from the ${from} graph — the node sets are separate`}>
                    Paste (from {from} graph)
                  </button>
                );
              })()}
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); addCommentNode(); }}>
                Add Comment
              </button>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); createEmptyGroup(); }}>
                Add Group
              </button>
              <button
                className={styles.contextItem}
                title="Load a macro from a .gcamacro file and add it at this position"
                onClick={e => { e.stopPropagation(); triggerImportMacro(); }}
              >
                Import Macro&hellip;
              </button>
              {/* ORGANIZE (auto-layout). Hidden — not greyed — below two
                  layout-eligible nodes: with nothing to arrange the user cannot
                  reach the working state from this menu, so a greyed row would
                  be pure clutter (the doctrine's "structurally impossible ⇒
                  HIDE" arm). Same hover-submenu shape as Align / Distribute /
                  Morph into: the TRIGGER has no onClick, the leaves do the work,
                  and every leaf explains itself (and the single-undo) in its
                  `title`. */}
              {organizeEligibleCount >= 2 && (
                <div className={styles.contextSubmenuTrigger}>
                  <button className={styles.contextItem}>
                    Organize
                    <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                  </button>
                  <div className={styles.contextSubmenu}>
                    {ORGANIZE_STYLES.map(s => (
                      <button
                        key={s}
                        className={styles.contextItem}
                        title={`${ORGANIZE_STYLE_TITLE[s]}${s === organizeStyleState ? ' Pressing O applies this one.' : ''}`}
                        onClick={e => { e.stopPropagation(); organize('scope', s); }}
                      >
                        {ORGANIZE_STYLE_LABEL[s]}
                        {s === organizeStyleState && (
                          <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>O</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />
              {renderQuickAddSearch('Search nodes… (Enter adds)', `No nodes${dropMenuSearch ? ' match' : ''}`)}
            </>
          )}

          {/* SINGLE NODE */}
          {contextMenu.target.type === 'node' && !contextMenu.target.isGroup && (
            <>
              <div className={styles.contextTitle}>{contextMenu.target.nodeType === 'reroute' ? 'Reroute' : 'Node'}</div>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); renameNode(); }}>Rename</button>
              {/* RULE TRACE (P4) — BREAKPOINT.
                  LIVE-ONLY, and hidden (not greyed) elsewhere: outside Live
                  there is no running simulation for a breakpoint to pause and
                  no graph pane beside it, so the user cannot reach the working
                  state from this menu — the doctrine's "structurally
                  impossible ⇒ HIDE" arm. Also hidden on the Overseer graph
                  (the experiment orchestrator is never traced) and on the node
                  types that emit no code to stop at. */}
              {getLiveShown() && activeGraph !== 'overseer'
                && canBreakpointNodeType(contextMenu.target.nodeType) && (() => {
                const nid = (contextMenu.target as { nodeId: string }).nodeId;
                const bpKind: TraceGraphKind = activeGraph === 'agents' ? 'agents' : 'cells';
                // The editor's scope names macro DEFS; so does a breakpoint's
                // key (see `src/trace/traceGraphMap.ts`). A mark set inside a
                // def therefore arms in every instance of that def, which is
                // the only thing a def-scoped editor can honestly promise.
                const bpScope = currentScope.filter(s => s && s !== 'root');
                const existing = hasBreakpoint(bpKind, bpScope, nid);
                return (
                  <button
                    className={styles.contextItem}
                    title={existing
                      ? 'Remove the breakpoint on this node'
                      : 'Pause the run just before the generation in which this node runs'}
                    onClick={e => {
                      e.stopPropagation();
                      setContextMenu(null);
                      toggleBreakpoint({ graphKind: bpKind, macroPath: bpScope, nodeId: nid });
                    }}
                  >
                    {existing ? '✓ Breakpoint' : 'Breakpoint'}
                  </button>
                );
              })()}
              {contextMenu.target.nodeType === 'reroute' && (
                <button
                  className={styles.contextItem}
                  title="Remove this reroute but keep the connections — its consumers rewire straight to whatever feeds it (double-click the dot does the same)"
                  onClick={e => {
                    e.stopPropagation();
                    const nid = (contextMenu.target as { nodeId: string }).nodeId;
                    setContextMenu(null);
                    dissolveReroute(nid);
                  }}
                >
                  Dissolve Reroute
                </button>
              )}
              {/* DISSOLVE NODE — the reroute item's generalisation. Offered for
                  every ordinary caNode (reroutes keep their own item above; the
                  macro interface and the singleton event roots are excluded). */}
              {contextMenu.target.nodeType !== 'reroute'
                && canDissolveNodeType(contextMenu.target.nodeType) && (
                <button
                  className={styles.contextItem}
                  title="Remove this node but keep the connections — each consumer rewires to the first compatible source feeding an input (a consumer with no compatible pairing is left unwired)"
                  onClick={e => {
                    e.stopPropagation();
                    const nid = (contextMenu.target as { nodeId: string }).nodeId;
                    setContextMenu(null);
                    dissolveNode(nid);
                  }}
                >
                  Dissolve Node
                </button>
              )}
              {/* MORPH INTO — convert to a closely-related type in place. Listed
                  only when at least one morph is available on THIS graph for
                  THIS node's config (see nodeMorph.ts for the table). */}
              {(() => {
                const nid = (contextMenu.target as { nodeId: string }).nodeId;
                const options = morphOptionsFor(nid);
                if (options.length === 0) return null;
                return (
                  <div className={styles.contextSubmenuTrigger}>
                    <button className={styles.contextItem}>
                      Morph into
                      <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                    </button>
                    <div className={styles.contextSubmenu}>
                      {options.map(({ spec, label }) => (
                        <button
                          key={spec.to}
                          className={styles.contextItem}
                          title={spec.title}
                          onClick={e => {
                            e.stopPropagation();
                            setContextMenu(null);
                            morphNode(nid, spec);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {contextMenu.target.isMacro ? (
                <div className={styles.contextSubmenuTrigger}>
                  <button className={styles.contextItem}>
                    Duplicate
                    <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                  </button>
                  <div className={styles.contextSubmenu}>
                    <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateNode(false); }}>Duplicate Independent</button>
                    <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateNode(true); }}>Duplicate Linked</button>
                  </div>
                </div>
              ) : (
                <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateNode(); }}>Duplicate</button>
              )}
              <button className={styles.contextItem} onClick={e => {
                e.stopPropagation();
                // Select this node then copy
                const nid = (contextMenu.target as { nodeId: string }).nodeId;
                setNodes(nds => nds.map(n => ({ ...n, selected: n.id === nid })));
                setTimeout(() => { handleCopy(); setContextMenu(null); }, 0);
              }}>Copy</button>
              <button className={styles.contextItem} onClick={e => {
                e.stopPropagation();
                const nid = (contextMenu.target as { nodeId: string }).nodeId;
                setNodes(nds => nds.map(n => ({ ...n, selected: n.id === nid })));
                setTimeout(() => { handleCut(); setContextMenu(null); }, 0);
              }}>Cut</button>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); addCommentNode(); }}>Add Comment</button>
              {contextMenu.target.isMacro && (
                <>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation();
                    const nd = nodes.find(n => n.id === (contextMenu.target as { nodeId: string }).nodeId)?.data as Record<string, unknown>;
                    const mId = (nd?.config as Record<string, unknown>)?.macroDefId as string;
                    if (mId) changeScope(prev => [...prev, mId]);
                    setContextMenu(null);
                  }}>Enter Macro</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); exportMacro(); }}>Export Macro&hellip;</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); undoMacro(); }}>Undo Macro</button>
                </>
              )}
              <button className={styles.contextItem} style={{ color: '#e05050' }} onClick={e => { e.stopPropagation(); deleteSelection(); }}>Delete</button>
            </>
          )}

          {/* GROUP NODE */}
          {contextMenu.target.type === 'node' && contextMenu.target.isGroup && (
            <>
              <div className={styles.contextTitle}>Group</div>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); renameNode(); }}>Rename</button>
              <button className={styles.contextItem} style={{ color: '#e05050' }} onClick={e => { e.stopPropagation(); deleteSelection(); }}>Delete</button>
            </>
          )}

          {/* SELECTION */}
          {contextMenu.target.type === 'selection' && (
            <>
              <div className={styles.contextTitle}>Selection ({contextMenu.target.nodeIds.length})</div>
              {/* Reroutes in the selection dissolve as ONE operation (one undo
                  step). Shown only when the selection actually holds one; a
                  mixed selection dissolves ONLY its reroutes and leaves every
                  other node untouched. */}
              {(() => {
                const ids = (contextMenu.target as { nodeIds: string[] }).nodeIds;
                const rerouteIds = ids.filter(id => {
                  const n = nodes.find(nn => nn.id === id);
                  return !!n && (n.data as Record<string, unknown> | undefined)?.nodeType === 'reroute';
                });
                if (rerouteIds.length === 0) return null;
                return (
                  <>
                    <button
                      className={styles.contextItem}
                      title="Remove the selected reroutes but keep the connections — each consumer rewires straight to the nearest source that is not being dissolved"
                      onClick={e => {
                        e.stopPropagation();
                        setContextMenu(null);
                        dissolveReroutes(rerouteIds);
                      }}
                    >
                      Dissolve Reroute{rerouteIds.length > 1 ? `s (${rerouteIds.length})` : ''}
                    </button>
                    <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />
                  </>
                );
              })()}
              {contextMenu.target.nodeIds.some(nid => (nodes.find(n => n.id === nid)?.data as Record<string, unknown> | undefined)?.nodeType === 'macro') ? (
                // The selection holds a macro instance: the same two-way choice
                // the single-node menu offers (and Ctrl+D asks for) — the copy
                // of a macro is either a LINKED mirror or an INDEPENDENT def.
                <div className={styles.contextSubmenuTrigger}>
                  <button className={styles.contextItem}>
                    Duplicate
                    <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                  </button>
                  <div className={styles.contextSubmenu}>
                    <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateSelection(false); setContextMenu(null); }}>Duplicate Independent</button>
                    <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateSelection(true); setContextMenu(null); }}>Duplicate Linked</button>
                  </div>
                </div>
              ) : (
                <button className={styles.contextItem} onClick={e => { e.stopPropagation(); duplicateSelection(false); setContextMenu(null); }}>Duplicate</button>
              )}
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); handleCopy(); setContextMenu(null); }}>Copy</button>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); handleCut(); setContextMenu(null); }}>Cut</button>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); handlePaste(); setContextMenu(null); }}>Paste</button>
              <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); createMacroFromSelection(); }}>Create Macro</button>
              <button className={styles.contextItem} onClick={e => { e.stopPropagation(); createGroup(); }}>Create Group</button>
              <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />
              {/* ORGANIZE SELECTION — the same three styles applied to the
                  selected nodes only. Edges to unselected nodes are ignored, so
                  the selection's roots are "nodes with no SELECTED flow
                  predecessor", and the result is anchored on the selection's own
                  bbox top-left. The `selection` menu target only exists at ≥2
                  nodes, so there is no hidden/greyed case to handle here. */}
              <div className={styles.contextSubmenuTrigger}>
                <button className={styles.contextItem}>
                  Organize Selection
                  <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                </button>
                <div className={styles.contextSubmenu}>
                  {ORGANIZE_STYLES.map(s => (
                    <button
                      key={s}
                      className={styles.contextItem}
                      title={`${ORGANIZE_STYLE_TITLE[s]}${s === organizeStyleState ? ' Pressing O applies this one.' : ''}`}
                      onClick={e => { e.stopPropagation(); organize('selection', s); }}
                    >
                      {ORGANIZE_STYLE_LABEL[s]}
                      {s === organizeStyleState && (
                        <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>O</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.contextSubmenuTrigger}>
                <button className={styles.contextItem}>
                  Align
                  <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                </button>
                <div className={styles.contextSubmenu}>
                  <div className={styles.contextCategory}>Horizontally</div>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('left'); }}>Left</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('centerH'); }}>Center</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('right'); }}>Right</button>
                  <div className={styles.contextCategory}>Vertically</div>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('top'); }}>Top</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('centerV'); }}>Center</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); alignNodes('bottom'); }}>Bottom</button>
                </div>
              </div>
              <div className={styles.contextSubmenuTrigger}>
                <button className={styles.contextItem}>
                  Distribute
                  <span style={{ marginLeft: 'auto', fontSize: '0.6rem', color: '#6080a0' }}>&rsaquo;</span>
                </button>
                <div className={styles.contextSubmenu}>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); distributeNodes('h'); }}>Horizontally</button>
                  <button className={styles.contextItem} onClick={e => { e.stopPropagation(); distributeNodes('v'); }}>Vertically</button>
                </div>
              </div>
              <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />
              <button className={styles.contextItem} style={{ color: '#e05050' }} onClick={e => { e.stopPropagation(); deleteSelection(); }}>
                Delete Selection
              </button>
            </>
          )}
        </div>
      )}
      {pendingMultiDelete && (
        <ConfirmDialog
          title={`Delete ${pendingMultiDelete.length} elements?`}
          message="The selected nodes and their connections will be removed from the graph."
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            const ids = pendingMultiDelete;
            setPendingMultiDelete(null);
            performDeleteNodes(ids);
          }}
          onCancel={() => setPendingMultiDelete(null)}
        />
      )}
      {/* Export Macro — the per-element opt-out. Rendered here (a child of the
          editor wrapper, NOT of `.react-flow__viewport`) so its `position:fixed`
          card is not re-based by the viewport's transform. */}
      {macroExport && (
        <MacroExportDialog
          macroName={macroExport.def.name}
          collected={macroExport.collected}
          onExport={sel => {
            writeMacroFile(macroExport.def, macroExport.nested, macroExport.collected, sel);
            setMacroExport(null);
          }}
          onCancel={() => setMacroExport(null)}
        />
      )}
      {/* Import Macro — the per-element resolution (Import as new / Remap /
          Discard). Same placement rationale as the export dialog above. */}
      {macroImportState && (
        <MacroImportDialog
          plan={macroImportState.plan}
          model={model}
          onImport={rows => {
            commitMacroImport(macroImportState.plan, rows, macroImportState.pos);
            setMacroImportState(null);
          }}
          onCancel={() => setMacroImportState(null)}
        />
      )}
      {/* MOVE ACROSS A MACRO BOUNDARY — the in-app notice. Never `window.alert`:
          a modal dialog blocks the render loop (and every browser-eval
          verification harness with it). `pointer-events: none` so it can never
          swallow a click on the canvas underneath. */}
      {scopeNotice && (
        <div className={`${styles.scopeNotice} ${scopeNotice.warn ? styles.scopeNoticeWarn : ''}`} data-scope-notice={scopeNotice.warn ? 'warn' : 'info'}>
          {scopeNotice.text}
        </div>
      )}
      {namePrompt && (() => {
        // namePrompt.x/y come from contextMenu, which stores coords relative to
        // the .react-flow element. The dialog is position:fixed, so add the
        // wrapper's viewport offset to anchor it at the true click point.
        const rfRect = document.querySelector('.react-flow')?.getBoundingClientRect();
        return (
          <NameInputDialog
            title={namePrompt.title}
            fieldLabel={namePrompt.fieldLabel}
            initialValue={namePrompt.initialValue}
            placeholder={namePrompt.placeholder}
            confirmLabel={namePrompt.confirmLabel}
            allowEmpty={namePrompt.allowEmpty}
            anchorX={namePrompt.x + (rfRect?.left ?? 0)}
            anchorY={namePrompt.y + (rfRect?.top ?? 0)}
            onConfirm={v => { namePrompt.resolve(v); setNamePrompt(null); }}
            onCancel={() => { namePrompt.resolve(null); setNamePrompt(null); }}
          />
        );
      })()}
    </div>
  );
}

export function GraphEditor() {
  return (
    <ReactFlowProvider>
      <GraphEditorInner />
    </ReactFlowProvider>
  );
}
