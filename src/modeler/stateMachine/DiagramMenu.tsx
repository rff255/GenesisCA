import { useLayoutEffect, useRef, useState } from 'react';
import type { DiagramArrow } from '../../model/types';
import { addArrow, moveOutOfGroup, reorderArrow, startIn } from '../../model/diagramEdits';
import { elementName, HOOK_NAMES, newId, type HOOKS } from '../../model/stateMachine';
import type { Point } from './arrowShapes';
import { select } from './diagramSelection';
import { hasBreakpoint, toggleBreakpoint } from '../../trace/traceState';
import { diagramScopeId } from '../vpl/graphState';
import { capital, newcomers, useDiagramLive, useDiagramTools, whyNoGraph } from './diagramTools';
import styles from '../vpl/GraphEditor.module.css';

export interface MenuPlace { x: number; y: number; at: Point; element?: string; arrow?: string }

/** The menu of whatever is under the pointer. */
export function DiagramMenu({ menu, close, newState, newGroup, newComment, fit, editArrow, addExitTo }: {
  menu: MenuPlace;
  close: () => void;
  newState: (at: Point, group?: string) => void;
  newGroup: (at: Point, parent?: string) => void;
  newComment: (at: Point, parent?: string) => void;
  fit: () => void;
  editArrow: (arrow: DiagramArrow) => void;
  addExitTo: (arrow: DiagramArrow) => void;
}) {
  const { model, attr, d, subject, edit, open, remove, setRenaming } = useDiagramTools(), { breakpoints } = useDiagramLive();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: menu.x, top: menu.y });
  // Keep it on the canvas.
  useLayoutEffect(() => {
    const el = box.current!, room = el.offsetParent as HTMLElement;
    setPlace({ left: Math.max(4, Math.min(menu.x, room.clientWidth - el.offsetWidth - 4)), top: Math.max(4, Math.min(menu.y, room.clientHeight - el.offsetHeight - 4)) });
  }, [menu]);

  const item = (text: string, run: () => void, off?: string) => (
    <button key={text} role="menuitem" className={styles.contextItem} disabled={!!off} title={off} onClick={() => { close(); run(); }}
      style={off ? { opacity: 0.45, cursor: 'default' } : undefined}>{text}</button>
  );
  /** Hidden in the Modeler, as on nodes: nothing can be traced there. */
  const breakpoint = (id: string, when: string) => {
    if (!breakpoints) return null;
    const graphKind = subject === 'agent' ? 'agents' : 'cells', macroPath = [diagramScopeId(attr.id)], on = !!hasBreakpoint(graphKind, macroPath, id);
    return (
      <button role="menuitem" className={styles.contextItem} title={on ? 'Remove the breakpoint' : `Pause the run ${when}`}
        onClick={() => { close(); toggleBreakpoint({ graphKind, macroPath, nodeId: id }); }}>{on ? '✓ Breakpoint' : 'Breakpoint'}</button>
    );
  };
  const line = <hr style={{ border: 'none', borderTop: '1px solid var(--color-border)', margin: '4px 0' }} />;

  const arrow = d.arrows.find(a => a.id === menu.arrow);
  const element = menu.element, state = d.states.find(s => s.id === element), group = d.groups.find(g => g.id === element);
  const hooks: Array<typeof HOOKS[number]> = ['enter', 'while', 'leave', ...(subject === 'agent' ? ['divided' as const] : [])];

  let title: string, items;
  if (arrow) {
    const same = d.arrows.filter(a => a.from === arrow.from), i = same.indexOf(arrow);
    title = `Arrow: ${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ')}`;
    items = <>
      {item('Edit check', () => editArrow(arrow))}
      {arrow.exits.map(x => item(arrow.exits.length > 1 ? `Edit action → ${elementName(attr, x.to)}` : 'Edit action', () => open('action', x.id)))}
      {same.length > 1 && <>
        {line}
        {item('Test earlier', () => edit(m => reorderArrow(m, attr.id, arrow.id, same[i - 1]!.id)), i === 0 ? 'It is tested first already' : undefined)}
        {item('Test later', () => edit(m => reorderArrow(m, attr.id, arrow.id, same[i + 2]?.id)), i === same.length - 1 ? 'It is tested last already' : undefined)}
      </>}
      {line}
      {breakpoint(arrow.id, `just before the generation in which the traced ${subject} takes this arrow`)}
      {item('Add exit', () => addExitTo(arrow), whyNoGraph(model, attr.id, arrow))}
      {item('Delete', () => remove([arrow.id]))}
    </>;
  } else if (state || group) {
    const id = element!, starts = state && d.states[Number(attr.defaultValue) || 0] === state;
    title = elementName(attr, id);
    items = <>
      {group && <>
        {item('Add state here', () => newState(menu.at, id))}
        {item('Add group here', () => newGroup(menu.at, id))}
        {item('Add comment here', () => newComment(menu.at, id))}
        {line}
      </>}
      {item('Rename', () => setRenaming(id))}
      {hooks.map(h => item(`Edit “${HOOK_NAMES[h]}”`, () => open(h, id)))}
      {line}
      {state && item(`Start ${newcomers(subject)} here`, () => edit(m => startIn(m, attr.id, id)), starts ? 'This is the start already' : undefined)}
      {item('Add self-arrow', () => { const arrow = newId('arrow'); edit(m => addArrow(m, attr.id, id, id, arrow)); select(attr.id, [arrow]); })}
      {(state?.groupId ?? group?.parentId) && item('Move out of group', () => edit(m => moveOutOfGroup(m, attr.id, id)))}
      {line}
      {breakpoint(id, `when the traced ${subject} has come ${group ? 'into this group' : 'into this state'}`)}
      {item('Delete', () => remove([id]))}
    </>;
  } else if (d.comments?.some(c => c.id === element)) {
    title = 'Comment';
    items = <>
      {item('Edit text', () => setRenaming(element))}
      {item('Delete', () => remove([element!]))}
    </>;
  } else {
    title = attr.name;
    items = <>
      {item('Add state', () => newState(menu.at))}
      {item('Add group', () => newGroup(menu.at))}
      {item('Add comment', () => newComment(menu.at))}
      {item('Fit', fit)}
    </>;
  }
  return (
    <div ref={box} role="menu" className={styles.contextMenu} style={place} onContextMenu={e => e.preventDefault()}>
      <div className={styles.contextTitle}>{capital(title)}</div>
      {items}
    </div>
  );
}
