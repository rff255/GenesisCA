import { useMemo, useState } from 'react';
import type { Attribute, CAModel } from '../../model/types';
import { useModel } from '../../model/ModelContext';
import { arrowOf, deleteElements, isAgentAttribute } from '../../model/diagramEdits';
import { deletionOf, deletionOfDiagram, isHarmless, type Deletion } from '../../model/deletion';
import { arrowName, elementName, idsOf, removeDiagram } from '../../model/stateMachine';
import { removeAttribute, removeWithOwned } from '../../model/attributeCascade';
import { DeletionDialog } from './DeletionDialog';
import { nodeLabel } from './diagramTools';

interface Question { title: string; confirmLabel?: string; deletion: Deletion; boards: boolean; edit: (m: CAModel, owned: 'delete' | 'keep') => CAModel; after?: () => void }

/** What an element is called in a question. */
function called(attr: Attribute, id: string): string {
  const d = attr.diagram!, arrow = arrowOf(d, id);
  if (arrow) return arrow.id === id ? `arrow ${arrowName(attr, arrow)}` : 'exit';
  return `${d.groups.some(g => g.id === id) ? 'group' : 'state'} “${elementName(attr, id)}”`;
}

/** Deletions around a diagram: done at once when nothing goes along, or after a dialog
 *  (`dialog`, to be drawn by the caller) that lists what does. Each is one step of undo. */
export function useAskedDeletions() {
  const { editModel, getModel } = useModel();
  const [asking, setAsking] = useState<(Question & { agents: boolean }) | null>(null);
  const deletions = useMemo(() => {
    const ask = (attr: Attribute, q: Question): void => {
      if (!isHarmless(q.deletion)) { setAsking({ ...q, agents: isAgentAttribute(getModel(), attr.id) }); return; }
      editModel(m => q.edit(m, 'delete'));
      q.after?.();
    };
    return {
      /** The attribute itself, with its diagram and what belongs to it. */
      deleteAttribute: (attr: Attribute, after: () => void): void => ask(attr, {
        title: `Delete the attribute “${attr.name}”?`, deletion: deletionOfDiagram(getModel(), attr.id, true, nodeLabel), boards: false, after,
        edit: (m, owned) => (owned === 'delete' ? removeWithOwned : removeAttribute)(m, attr.id),
      }),
      /** States, groups, arrows and exits of its diagram. */
      deleteFrom: (attr: Attribute, wanted: readonly string[]): void => {
        const there = new Set(idsOf(attr.diagram)), ids = wanted.filter(id => there.has(id));
        if (ids.length > 0) ask(attr, {
          title: ids.length === 1 ? `Delete the ${called(attr, ids[0]!)}?` : `Delete these ${ids.length} things?`,
          deletion: deletionOf(getModel(), attr.id, ids, nodeLabel), boards: attr.diagram!.states.some(s => ids.includes(s.id)),
          edit: (m, owned) => deleteElements(m, attr.id, ids, owned),
        });
      },
      dropDiagram: (attr: Attribute): void => ask(attr, {
        title: `Remove the diagram of “${attr.name}”?`, confirmLabel: 'Remove',
        deletion: deletionOfDiagram(getModel(), attr.id, false, nodeLabel), boards: false, edit: m => removeDiagram(m, attr.id),
      }),
      /** `change` stores the new type. That ends the diagram by itself: one step of undo. */
      changeType: (attr: Attribute, type: Attribute['type'], change: () => void): void => {
        if (type === attr.type) { change(); return; }
        ask(attr, {
          title: `Change the type of “${attr.name}”?${attr.diagram ? ' Its diagram is removed.' : ''}`, confirmLabel: 'Change the type',
          deletion: deletionOfDiagram(getModel(), attr.id, false, nodeLabel, type), boards: false, edit: m => m, after: change,
        });
      },
    };
  }, [editModel, getModel]);
  return {
    ...deletions,
    dialog: asking && (
      <DeletionDialog
        title={asking.title} confirmLabel={asking.confirmLabel} deletion={asking.deletion} everyone={asking.agents ? 'agent' : 'cell'} boards={asking.boards}
        onCancel={() => setAsking(null)}
        onConfirm={owned => { editModel(m => asking.edit(m, owned)); asking.after?.(); setAsking(null); }}
      />
    ),
  };
}
