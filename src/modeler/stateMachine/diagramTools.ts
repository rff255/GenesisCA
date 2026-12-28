import { createContext, useContext } from 'react';
import type { Attribute, CAModel, DiagramArrow, MacroOwner, StateDiagram } from '../../model/types';
import { formulaAsGraph, type MachineProblem } from '../vpl/compiler/stateMachines';
import type { Subject } from '../../model/diagramEdits';
import type { DiagramTrace } from '../../trace/diagramTrace';
import { getNodeDef } from '../vpl/nodes/registry';
import { displayNodeLabel } from '../vpl/graphState';

/** What the canvas, its boxes and the side panel of one open diagram share. */
export interface DiagramTools {
  model: CAModel;
  attr: Attribute;
  d: StateDiagram;
  /** What the diagram runs for. */
  subject: Subject;
  problems: readonly MachineProblem[];
  /** The colour each state is drawn in, by its place in the diagram. */
  colors: ReadonlyArray<string | undefined>;
  /** One step of undo. `key`: typing in the same field is one step too. */
  edit: (fn: (m: CAModel) => CAModel, key?: string) => void;
  /** The element whose name is being typed on the canvas. */
  renaming: string | undefined;
  setRenaming: (id: string | undefined) => void;
  /** Open a graph of the diagram; it is made if it is not there yet. */
  open: (role: MacroOwner['role'], elementId: string) => void;
  /** Delete, after asking when something else goes with it. */
  remove: (ids: readonly string[]) => void;
}

/** What the simulation says about the diagram, in Live only. */
export interface DiagramLive {
  /** A breakpoint can be set on it. */
  breakpoints: boolean;
  /** How many are in each state, by state id; absent while they are not counted. */
  counts?: ReadonlyMap<string, number>;
  /** What the traced cell or agent does. */
  trace?: DiagramTrace;
}
export const DiagramLiveContext = createContext<DiagramLive>({ breakpoints: false });
export const useDiagramLive = (): DiagramLive => useContext(DiagramLiveContext);

export const DiagramToolsContext = createContext<DiagramTools | null>(null);
export function useDiagramTools(): DiagramTools {
  const tools = useContext(DiagramToolsContext);
  if (!tools) throw new Error('A part of the state diagram is drawn outside it.');
  return tools;
}

export const nodeLabel = (nodeType: string): string => {
  const def = getNodeDef(nodeType);
  return def ? displayNodeLabel(def) : nodeType;
};
/** Why the check of an arrow cannot become nodes; undefined when it can, or is a graph. */
export function whyNoGraph(model: CAModel, attrId: string, arrow: DiagramArrow): string | undefined {
  const { error } = formulaAsGraph(model, attrId, arrow.id, 'x');
  return error && `The formula has to be readable first: ${error}`;
}
/** Who starts in the start state: "new cells", "new agents" or "the model". */
export const newcomers = (subject: Subject): string => (subject === 'model' ? 'the model' : `new ${subject}s`);
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
