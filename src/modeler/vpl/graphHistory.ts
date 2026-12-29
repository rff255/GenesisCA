import type { CAModel, GraphEdge, GraphNode, MacroDef } from '../../model/types';
import type { ActiveGraphKind } from './graphState';
import { revertEdit } from '../../model/revertEdit';
import { attributeOf } from '../../model/diagramEdits';
import { idsOf } from '../../model/stateMachine';

/**
 * ONE HISTORY for all that is drawn: the rules, every macro, state diagrams and the graphs
 * they own. An entry knows its PLACE, so an undo can go back to where the change was made.
 *
 * Two kinds. A `graph` entry is the nodes and wires of one graph before a change on the
 * canvas. A `model` entry is an edit of the model itself (a state deleted, an arrow
 * added): the model before and after it. Both models are immutable and share almost
 * everything, so holding them costs little. Some changes on the canvas do both: a pasted
 * macro brings its definition (`joinSnapshot`).
 *
 * Edits that are NOT recorded (most of the side panels) may still rewrite graphs: a
 * deleted tag option shifts stored positions. `replayInHistory` makes the same edit in
 * every entry, or an undo would bring the old positions back.
 */

/** `scope`: 'root', then the ids of the macros, diagrams and owned graphs entered. */
export interface Place { graph: ActiveGraphKind; scope: readonly string[] }

type Entry =
  /** `def`: the macro the graph is in. An action left empty is thrown away, and an undo
   *  must be able to fill it again. */
  | { kind: 'graph'; place: Place; nodes: GraphNode[]; edges: GraphEdge[]; def?: MacroDef; edit?: { before: CAModel; after: CAModel } }
  /** Without a place it is a setting of the model, which no graph shows. */
  | { kind: 'model'; place?: Place; before: CAModel; after: CAModel; key?: string; time: number };

/** Where the user is, for edits made in a side panel. Kept by the graph editor. */
let here: Place = { graph: 'cells', scope: ['root'] };
export const setCurrentPlace = (place: Place): void => { here = place; };
export const getCurrentPlace = (): Place => here;

const MAX_HISTORY = 50;
/** Edits of the same field in quick succession are one step (typing). */
const SAME_EDIT_MS = 1000;

let undoStack: Entry[] = [];
let redoStack: Entry[] = [];

const push = (entry: Entry): void => {
  undoStack.push(entry);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
};

export function clearHistory(): void {
  undoStack = [];
  redoStack = [];
}

/** The id of the macro or owned graph a place shows; undefined at the root. */
export const innermost = (scope: readonly string[]): string | undefined => {
  const id = scope[scope.length - 1];
  return id && id !== 'root' ? id : undefined;
};

// ---------------------------------------------------------------------------
// The graph at a place
// ---------------------------------------------------------------------------

const KEYS = {
  cells: ['graphNodes', 'graphEdges'], agents: ['agentGraphNodes', 'agentGraphEdges'], overseer: ['overseerGraphNodes', 'overseerGraphEdges'],
} as const;

export function graphAt(model: CAModel, { graph, scope }: Place): { nodes: GraphNode[]; edges: GraphEdge[] } | undefined {
  const id = innermost(scope);
  if (id) return model.macroDefs?.find(d => d.id === id);
  const [nodes, edges] = KEYS[graph];
  return { nodes: model[nodes] ?? [], edges: model[edges] ?? [] };
}

export function withGraphAt(model: CAModel, { graph, scope }: Place, g: { nodes: GraphNode[]; edges: GraphEdge[] }): CAModel {
  const id = innermost(scope);
  if (id) return { ...model, macroDefs: model.macroDefs.map(d => (d.id === id ? { ...d, nodes: g.nodes, edges: g.edges } : d)) };
  const [nodes, edges] = KEYS[graph];
  return { ...model, [nodes]: g.nodes, [edges]: g.edges };
}

/** `model` with the graph of the entry's place there to be filled; undefined when the
 *  macro, or what its owned graph belonged to, is gone. */
function ready(model: CAModel, entry: Extract<Entry, { kind: 'graph' }>): CAModel | undefined {
  const { def } = entry;
  if (graphAt(model, entry.place)) return model;
  const owner = def?.owner;
  const there = owner && idsOf(attributeOf(model, owner.attributeId)?.diagram).includes(owner.elementId);
  return there ? { ...model, macroDefs: [...model.macroDefs, def] } : undefined;
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

/** Before a change on the canvas: the graph as it is. */
export function pushSnapshot(place: Place, nodes: GraphNode[], edges: GraphEdge[], def?: MacroDef): void {
  push({ kind: 'graph', place, ...JSON.parse(JSON.stringify({ nodes, edges })) as { nodes: GraphNode[]; edges: GraphEdge[] }, def });
}

/** After an edit of the model that is part of the change on the canvas whose snapshot has
 *  just been taken: one step takes both back. Take the snapshot first. */
export function joinSnapshot(before: CAModel, after: CAModel): void {
  const last = undoStack[undoStack.length - 1];
  if (last?.kind !== 'graph') { pushModelEdit(here, before, after); return; }
  undoStack[undoStack.length - 1] = { ...last, edit: { before: last.edit?.before ?? before, after } };
}

/** After an edit of the model. `key` names the field: see `SAME_EDIT_MS`. Without a `place`
 *  an undo leaves the user where they are. */
export function pushModelEdit(place: Place | undefined, before: CAModel, after: CAModel, key?: string, time = Date.now()): void {
  const last = undoStack[undoStack.length - 1];
  if (last?.kind === 'model' && key && last.key === key && time - last.time < SAME_EDIT_MS) {
    // Something else may have changed the model in between: that is no part of this step.
    undoStack[undoStack.length - 1] = { ...last, before: revertEdit(before, last.after, last.before), after, time };
    redoStack = [];
  } else push({ kind: 'model', place, before, after, key, time });
}

/** Make an edit that is not recorded in every entry too, each in the model it belongs to.
 *  `model`: the model just before that edit. */
export function replayInHistory(model: CAModel, replay: (m: CAModel) => CAModel): void {
  const through = (stack: Entry[], side: 'before' | 'after'): Entry[] => {
    let around = model;
    const out: Entry[] = [];
    for (const entry of [...stack].reverse()) {
      if (entry.kind === 'model') {
        around = entry[side];
        out.unshift({ ...entry, before: replay(entry.before), after: replay(entry.after) });
        continue;
      }
      const there = ready(around, entry);
      const g = there && graphAt(replay(withGraphAt(there, entry.place, entry)), entry.place);
      const edit = entry.edit && { before: replay(entry.edit.before), after: replay(entry.edit.after) };
      out.unshift(g ? { ...entry, nodes: g.nodes, edges: g.edges, edit } : { ...entry, edit });
      if (entry.edit) around = entry.edit.before; // only the undo stack has these
    }
    return out;
  };
  undoStack = through(undoStack, 'before');
  redoStack = through(redoStack, 'after');
}

// ---------------------------------------------------------------------------
// Going back and forth
// ---------------------------------------------------------------------------

/**
 * One step. `model` must hold what is on the canvas. Returns the model after the step and
 * where the change was made; undefined when there is nothing to undo or redo. An entry
 * whose macro has been deleted is dropped, and the next one is taken.
 * `setting`: it has no place, and the user stays where they are.
 */
export function travel(way: 'undo' | 'redo', model: CAModel): { model: CAModel; place: Place; setting?: boolean } | undefined {
  const [from, to] = way === 'undo' ? [undoStack, redoStack] : [redoStack, undoStack];
  for (let entry = from.pop(); entry; entry = from.pop()) {
    if (entry.kind === 'model') {
      to.push(entry);
      const next = way === 'undo' ? revertEdit(model, entry.after, entry.before) : revertEdit(model, entry.before, entry.after);
      return { model: next, place: entry.place ?? here, setting: !entry.place };
    }
    const { place } = entry, there = ready(model, entry);
    if (!there) continue;
    if (entry.edit) {
      // Both sides are known from here on, so it goes on as an edit of the model.
      const next = withGraphAt(revertEdit(there, entry.edit.after, entry.edit.before), place, entry);
      to.push({ kind: 'model', place, before: next, after: there, time: 0 });
      return { model: next, place };
    }
    const now = graphAt(there, place)!, id = innermost(place.scope);
    to.push({ kind: 'graph', place, nodes: now.nodes, edges: now.edges, def: id ? there.macroDefs.find(d => d.id === id) : undefined });
    return { model: withGraphAt(there, place, entry), place };
  }
  return undefined;
}
