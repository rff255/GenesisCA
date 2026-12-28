import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { CAModel, DiagramArrow } from '../../model/types';
import { useModel } from '../../model/ModelContext';
import {
  addExit, addGraph, addRunNode, attributeOf, openAsGraph, rulesOf, subjectOf,
} from '../../model/diagramEdits';
import { newId, ownedDef } from '../../model/stateMachine';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { formulaAsGraph } from '../vpl/compiler/stateMachines';
import { hasWhenDivided, machineProblems, runsOf } from '../vpl/compiler/machineProblems';
import { useAskedDeletions } from './askedDeletions';
import { DiagramPanel } from './DiagramPanel';
import { StateDiagramCanvas } from './StateDiagramCanvas';
import { select, useDiagramSelection } from './diagramSelection';
import { DiagramLiveContext, DiagramToolsContext, type DiagramTools } from './diagramTools';
import { LiveBar, useLiveDiagram } from './liveDiagram';
import styles from './StateDiagram.module.css';

/** Below this the panel lies over the diagram, which keeps at least 360 px. */
const ROOM_FOR_BOTH = 660;

/** The state diagram of a tag attribute, in the place of the rules canvas. */
export function StateDiagramEditor({ attrId, path, onOpen, onUp, onShowNode }: {
  attrId: string;
  /** The breadcrumb. */
  path: React.ReactNode;
  /** Open one of the diagram's graphs. */
  onOpen: (defId: string) => void;
  onUp: () => void;
  /** Go to a node of the rules that run the diagram. */
  onShowNode: (nodeId: string) => void;
}) {
  const { model, editModel, getModel } = useModel();
  const attr = attributeOf(model, attrId), d = attr?.diagram;
  const [renaming, setRenaming] = useState<string | undefined>();
  /** The arrow that needs a graph before it can have another exit. */
  const [forExit, setForExit] = useState<DiagramArrow | null>(null);
  const { deleteFrom, dropDiagram, dialog } = useAskedDeletions();
  const { ids, shown } = useDiagramSelection(attrId, d);
  const { live, notes, ...bar } = useLiveDiagram(model, attr);

  // --- room ---
  const root = useRef<HTMLDivElement>(null);
  /** Unknown until it is measured. The canvas waits for it: it is fitted once, to the room it has then. */
  const [narrow, setNarrow] = useState<boolean>();
  const [drawer, setDrawer] = useState(false);
  useLayoutEffect(() => {
    setNarrow(root.current!.clientWidth < ROOM_FOR_BOTH);
    const seen = new ResizeObserver(([e]) => setNarrow(e!.contentRect.width < ROOM_FOR_BOTH));
    seen.observe(root.current!);
    return () => seen.disconnect();
  }, []);
  // In a narrow window a selection opens the panel, and letting go of it closes it.
  // What Rule Trace shows, step after step, would lie under it.
  useEffect(() => { setDrawer(ids.length > 0 && !shown); }, [ids, shown]);

  // --- what is worth telling; it need not keep up with every keystroke ---
  const settled = useDeferredValue(model);
  const problems = useMemo(() => machineProblems(settled, attrId), [settled, attrId]);

  const edit = useCallback((fn: (m: CAModel) => CAModel, key?: string) => editModel(fn, { key }), [editModel]);

  /** A graph that is only opened is no edit: it is dropped again when it is left empty. */
  const open = useCallback<DiagramTools['open']>((role, elementId) => {
    const id = ownedDef(getModel(), attrId, role, elementId)?.id ?? newId('graph');
    editModel(m => addGraph(m, { attributeId: attrId, elementId, role }, id), { quiet: true });
    onOpen(id);
  }, [attrId, editModel, getModel, onOpen]);

  /** The formula of an arrow becomes nodes. The buttons are grey while it cannot (`whyNoGraph`). */
  const asGraph = useCallback((m: CAModel, arrow: DiagramArrow, id: string): CAModel => {
    const body = formulaAsGraph(m, attrId, arrow.id, id);
    return body.error ? m : openAsGraph(m, attrId, arrow.id, body, id);
  }, [attrId]);
  const openCheck = useCallback((arrow: DiagramArrow) => {
    if (arrow.check.kind === 'graph') { open('check', arrow.id); return; }
    const id = newId('graph');
    edit(m => asGraph(m, arrow, id));
    onOpen(id);
  }, [asGraph, edit, onOpen, open]);

  /** To a state it does not lead to yet; the user says which in the panel. */
  const withExit = useCallback((arrow: DiagramArrow) => (m: CAModel): CAModel => {
    const states = attributeOf(m, attrId)!.diagram!.states;
    const to = states.find(s => s.id !== arrow.from && !arrow.exits.some(x => x.to === s.id)) ?? states[0]!;
    return addExit(m, attrId, arrow.id, to.id);
  }, [attrId]);
  const addExitTo = useCallback((arrow: DiagramArrow) => {
    select(attrId, [arrow.id]);
    if (arrow.check.kind === 'graph') edit(withExit(arrow));
    else setForExit(arrow);
  }, [attrId, edit, withExit]);

  /** Show the check of an arrow: its formula in the panel, or its graph. */
  const editArrow = useCallback((arrow: DiagramArrow) => {
    if (arrow.check.kind === 'graph') { open('check', arrow.id); return; }
    select(attrId, [arrow.id]);
    setDrawer(true);
    setTimeout(() => root.current?.querySelector<HTMLTextAreaElement>(`[data-formula="${arrow.id}"]`)?.focus(), 50);
  }, [attrId, open]);

  const tools = useMemo((): DiagramTools | null => (attr && d ? {
    model, attr, d, subject: subjectOf(model, attrId), problems, edit, renaming, setRenaming, open, remove: ids => deleteFrom(attr, ids),
  } : null), [attr, attrId, d, deleteFrom, edit, model, open, problems, renaming]);
  if (!tools || !attr || !d) return null; // the editor leaves a scope that is gone

  return (
    <DiagramToolsContext.Provider value={tools}>
      <div ref={root} className={styles.editor}>
        <div className={styles.main}>
          <div className={styles.bar}>{path}<LiveBar {...bar} /></div>
          <Banner attrId={attrId} onShowNode={onShowNode} />
          {narrow !== undefined && (
            <ReactFlowProvider key={attrId}>
              <DiagramLiveContext.Provider value={live}>
                <StateDiagramCanvas onUp={onUp} onEditArrow={editArrow} onAddExit={addExitTo} />
              </DiagramLiveContext.Provider>
            </ReactFlowProvider>
          )}
          {notes.length > 0 && <div className={styles.liveNotes}>{notes.map(text => <div key={text}>{text}</div>)}</div>}
        </div>
        {(!narrow || drawer) && (
          <DiagramPanel drawer={!!narrow} onClose={() => setDrawer(false)} openCheck={openCheck} addExitTo={addExitTo}
            onRemoveDiagram={() => dropDiagram(attr)} />
        )}
        {narrow && !drawer && <button className={`${styles.button} ${styles.opener}`} onClick={() => setDrawer(true)} title="Show the panel">‹</button>}
      </div>
      {dialog}
      {forExit && (
        <ConfirmDialog
          title="Open the check as a graph?" confirmLabel="Open as graph and add exit"
          message="Only a graph can choose between several exits. The formula becomes nodes that give the same answer."
          onCancel={() => setForExit(null)}
          onConfirm={() => {
            edit(m => withExit(forExit)(asGraph(m, forExit, newId('graph'))));
            setForExit(null);
          }}
        />
      )}
    </DiagramToolsContext.Provider>
  );
}

/** Says that nothing runs the diagram, and offers to add the node that does. */
function Banner({ attrId, onShowNode }: { attrId: string; onShowNode: (nodeId: string) => void }) {
  const { model, editModel, getModel } = useModel();
  const attr = attributeOf(model, attrId)!, agents = rulesOf(model, attrId) === 'agents';
  const runs = useMemo(() => runsOf(model, attr), [model, attr]);
  const add = (event: 'step' | 'divided'): void => {
    const id = newId('n');
    editModel(m => addRunNode(m, attrId, event, id));
    const now = getModel();
    if (runsOf(now, attributeOf(now, attrId)!)[event] === 0) onShowNode(id); // its event is taken: the user connects it
  };
  // One that is there and leads nowhere yet is shown, not added again.
  const loose = (agents ? model.agentGraphNodes : model.graphNodes)?.find(n => n.data.nodeType === 'runStateMachine' && n.data.config.attributeId === attrId
    && !(agents ? model.agentGraphEdges : model.graphEdges)?.some(e => e.target === n.id));
  const line = (event: 'step' | 'divided', text: string) => (
    <div className={styles.banner} role="status">
      <span>{text}</span>
      {loose ? <button className={styles.button} onClick={() => onShowNode(loose.id)}>Show the node to connect</button>
        : <button className={styles.button} onClick={() => add(event)}>Add Run State Machine</button>}
    </div>
  );
  return <>
    {runs.step === 0 && line('step', loose ? 'The node that runs this diagram is not connected, so nothing happens yet.' : 'No node runs this diagram, so nothing happens yet.')}
    {subjectOf(model, attrId) === 'agent' && runs.divided === 0 && hasWhenDivided(model, attrId) && line('divided', 'No node under Division Event runs this diagram, so “when divided” never happens.')}
  </>;
}
