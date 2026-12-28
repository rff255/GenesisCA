import { useLayoutEffect, useState } from 'react';
import type { DiagramArrow } from '../../model/types';
import {
  addOwnedAttribute, moveArrowEnd, optionsWith, renameElement, reorderArrow, setCheck, siblingsOf, startIn, startOfGroup,
} from '../../model/diagramEdits';
import { arrivalOption, elementName, groupPath, HOOK_NAMES, newId, optionsIn, ownedDef, type HOOKS } from '../../model/stateMachine';
import { insideOf } from '../../model/diagramGeometry';
import { checkText, graphText, shortened, valueText } from '../../model/diagramText';
import { formulaProblem, type MachineProblem } from '../vpl/compiler/stateMachines';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useListReorder } from '../panels/useListReorder';
import { useOpenAttribute } from './openAttribute';
import { setDock } from './diagramDock';
import { select, useDiagramSelection } from './diagramSelection';
import { capital, newcomers, nodeLabel, useDiagramTools, whyNoGraph } from './diagramTools';
import { FormulaEditor } from './FormulaEditor';
import { NameField } from './NameField';
import { ColorSource, StateColor } from './StateColor';
import { StateSelect } from './StateSelect';
import styles from './StateDiagram.module.css';

/** What is selected on the diagram, or the diagram itself. */
export function DiagramPanel({ onRemoveDiagram, openCheck, addExitTo }: {
  onRemoveDiagram: () => void;
  openCheck: (arrow: DiagramArrow) => void;
  addExitTo: (arrow: DiagramArrow) => void;
}) {
  const { attr, d } = useDiagramTools();
  const { ids } = useDiagramSelection(attr.id, d);
  const id = ids.length === 1 ? ids[0]! : undefined, arrow = d.arrows.find(a => a.id === id), comment = d.comments?.find(c => c.id === id);
  const title = ids.length > 1 ? `${ids.length} selected`
    : arrow ? `Arrow: ${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ')}`
      : comment ? 'Comment' : id ? `${d.groups.some(g => g.id === id) ? 'Group' : 'State'}: ${elementName(attr, id)}` : `Diagram: ${attr.name}`;
  useLayoutEffect(() => { setDock({ title }); }, [title]);
  return (
    <div className={styles.panelBody} key={id ?? ids.length}>
      {ids.length > 1 ? <SeveralPanel ids={ids} />
        : arrow ? <ArrowPanel arrow={arrow} openCheck={openCheck} addExitTo={addExitTo} />
          : comment ? <CommentPanel id={comment.id} /> : id ? <ElementPanel id={id} /> : <WholePanel onRemoveDiagram={onRemoveDiagram} />}
    </div>
  );
}

function Problems({ of, except }: { of: readonly MachineProblem[]; except?: string }) {
  const list = of.filter(p => p.text !== except);
  return list.length === 0 ? null : (
    <div className={styles.section}>
      {list.map((p, i) => <div key={i} className={p.warning ? styles.note : styles.wrong}>{p.warning ? '⚠ ' : '✕ '}{capital(p.text)}</div>)}
    </div>
  );
}

function WholePanel({ onRemoveDiagram }: { onRemoveDiagram: () => void }) {
  const { attr, d, problems } = useDiagramTools();
  const openAttribute = useOpenAttribute();
  const about = (p: MachineProblem): string | undefined => {
    if (!p.at) return undefined;
    const arrow = d.arrows.find(a => a.id === p.at || a.exits.some(x => x.id === p.at));
    return arrow ? `${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ')}` : elementName(attr, p.at);
  };
  const errors = problems.filter(p => !p.warning), warnings = problems.filter(p => p.warning);
  return <>
    <div className={styles.section}>
      <div className={styles.heading}>{problems.length === 0 ? 'No problems' : errors.length > 0 ? 'Problems' : 'Worth a look'}</div>
      {errors.length > 0 && <div className={styles.note}>The rule cannot run until these are solved.</div>}
      {[...errors, ...warnings].map((p, i) => {
        const arrow = d.arrows.find(a => a.id === p.at || a.exits.some(x => x.id === p.at)), name = about(p);
        const text = <span className={`${styles.grow} ${styles.wraps}`}><span className={p.warning ? '' : styles.wrong}>{p.warning ? '⚠ ' : '✕ '}</span>{name && <b>{name}: </b>}{name ? p.text : capital(p.text)}</span>;
        return p.at ? <button key={i} className={styles.line} onClick={() => select(attr.id, [arrow?.id ?? p.at!], { reveal: true })}>{text}</button>
          : <div key={i} className={styles.row}>{text}</div>;
      })}
    </div>
    <div className={styles.section}>
      <div className={styles.heading}>How to draw</div>
      <div className={styles.note}>Double-click the background: a new state.</div>
      <div className={styles.note}>Drag from the edge of a state or group: an arrow. Drop it on the background to make a state there.</div>
      <div className={styles.note}>Drag a state into a group, or out of it.</div>
      <div className={styles.note}>Double-click a name: rename. Right-click: everything else.</div>
      <div className={styles.note}>+ Comment: a note for whoever reads the diagram.</div>
    </div>
    <div className={styles.section}>
      <div className={styles.heading}>Settings</div>
      <ColorSource />
      <button className={styles.button} onClick={() => openAttribute(attr.id)}>Open the attribute {attr.name}</button>
      <button className={styles.button} onClick={onRemoveDiagram}>Remove diagram…</button>
    </div>
  </>;
}

function CommentPanel({ id }: { id: string }) {
  const { remove, setRenaming } = useDiagramTools();
  return (
    <div className={styles.section}>
      <div className={styles.note}>Text for whoever reads the diagram. It changes nothing in the simulation.</div>
      <div className={styles.note}>Double-click it to write, drag its edges to resize it. The square in its corner is its color.</div>
      <div className={styles.row}>
        <button className={styles.button} onClick={() => setRenaming(id)}>Edit text</button>
        <button className={styles.button} onClick={() => remove([id])}>Delete</button>
      </div>
    </div>
  );
}

function SeveralPanel({ ids }: { ids: readonly string[] }) {
  const { remove, d } = useDiagramTools();
  const count = (list: ReadonlyArray<{ id: string }>, one: string): string[] => {
    const n = list.filter(x => ids.includes(x.id)).length;
    return n === 0 ? [] : [`${n} ${one}${n === 1 ? '' : 's'}`];
  };
  return <>
    <StateColor ids={ids} />
    <div className={styles.section}>
      <div className={styles.note}>{[...count(d.states, 'state'), ...count(d.groups, 'group'), ...count(d.arrows, 'arrow'), ...count(d.comments ?? [], 'comment')].join(', ')}</div>
      <button className={styles.button} onClick={() => remove(ids)}>Delete…</button>
    </div>
  </>;
}

function ElementPanel({ id }: { id: string }) {
  const { model, attr, d, subject, problems, edit, open, remove } = useDiagramTools();
  const openAttribute = useOpenAttribute();
  const at = d.states.findIndex(s => s.id === id), group = d.groups.find(g => g.id === id);
  const around = groupPath(d, group ? group.parentId : d.states[at]?.groupId).map(g => g.name);
  const options = optionsIn(d, id) ?? [];
  const owned = siblingsOf(model, attr.id).filter(a => { const o = optionsWith(attr, a); return o && options.length > 0 && options.every(i => o.includes(i)); });
  const direct = (a: typeof owned[number]): boolean => !!(group ? a.parentGroups?.includes(id) : a.parentValues?.includes(String(at)));
  const hooks: Array<typeof HOOKS[number]> = ['enter', 'while', 'leave', ...(subject === 'agent' ? ['divided' as const] : [])];
  const starts = at >= 0 && (Number(attr.defaultValue) || 0) === at;
  const first = arrivalOption(d, id);

  return <>
    <div className={styles.section}>
      <div className={styles.row}><label>Name</label><NameField attr={attr} elementId={id} className={styles.input} onRename={n => edit(m => renameElement(m, attr.id, id, n))} /></div>
      {around.length > 0 && <div className={styles.row}><span className={styles.rowName}>In group</span><span>{around.join(' › ')}</span></div>}
    </div>
    <Problems of={problems.filter(p => p.at === id)} />
    {/* An attribute of the model is there whatever the state. */}
    {subject !== 'model' && <div className={styles.section}>
      <div className={styles.heading}>Attributes of this {group ? 'group' : 'state'}</div>
      {owned.map(a => (
        <button key={a.id} className={styles.line} onClick={() => openAttribute(a.id)} title="Open this attribute">
          <span className={styles.grow}>{a.name} <span className={styles.quiet}>starts at {a.type === 'tag' ? valueText(a, a.defaultValue || '0') : a.defaultValue || '0'}{direct(a) ? '' : ', of a group around it'}</span></span>
        </button>
      ))}
      <button className={styles.button} onClick={() => { const a = newId('attribute'); edit(m => addOwnedAttribute(m, attr.id, id, a)); openAttribute(a); }}
        title={`A new attribute that only ${group ? 'the states of this group' : 'this state'} ${group ? 'have' : 'has'}`}>+ Attribute</button>
    </div>}
    <div className={styles.section}>
      <div className={styles.heading}>Rules of this {group ? 'group' : 'state'}</div>
      {hooks.map(h => {
        const text = graphText(ownedDef(model, attr.id, h, id), nodeLabel);
        return (
          <button key={h} className={styles.line} onClick={() => open(h, id)}>
            <span className={styles.rowName}>{capital(HOOK_NAMES[h])}</span><span className={`${styles.grow} ${text ? '' : styles.quiet}`}>{text ?? 'empty, add'}</span><span>›</span>
          </button>
        );
      })}
    </div>
    <ArrowsOut id={id} />
    {group && (
      <div className={styles.section}>
        <div className={styles.heading}>An arrow to this group arrives in</div>
        {options.length === 0 ? <div className={styles.note}>The group has no state yet. Drag one into it.</div> : (
          <select className={styles.input} value={d.states[first ?? 0]?.id} onChange={e => edit(m => startOfGroup(m, attr.id, id, e.target.value))}>
            {d.states.filter(s => insideOf(d, id).has(s.id)).map(s => <option key={s.id} value={s.id}>{elementName(attr, s.id)}</option>)}
          </select>
        )}
      </div>
    )}
    {!group && <StateColor ids={[id]} />}
    <div className={styles.section}>
      <div className={styles.heading}>Settings</div>
      <div className={styles.row}>
        {!group && <button className={styles.button} disabled={starts} title={starts ? 'This is the start already' : 'It becomes the default value of the attribute'} onClick={() => edit(m => startIn(m, attr.id, id))}>Start {newcomers(subject)} here</button>}
        <button className={styles.button} onClick={() => remove([id])}>Delete…</button>
      </div>
    </div>
  </>;
}

/** In the order they are tested: those of the groups around it first. */
function ArrowsOut({ id }: { id: string }) {
  const { attr, d, edit } = useDiagramTools();
  const outer = groupPath(d, d.states.find(s => s.id === id)?.groupId ?? d.groups.find(g => g.id === id)?.parentId);
  const own = d.arrows.filter(a => a.from === id);
  const { startDrag, dragState } = useListReorder(own, order => edit(m => order.reduceRight((acc, x, i) => reorderArrow(acc, attr.id, x, order[i + 1]), m)));
  const text = (a: DiagramArrow) => <>→ {a.exits.map(x => elementName(attr, x.to)).join(' / ')} <span className={styles.quiet}>{shortened(checkText(a.check), 30)}</span></>;
  return (
    <div className={styles.section}>
      <div className={styles.heading}>Arrows out, tested in this order</div>
      {outer.flatMap(g => d.arrows.filter(a => a.from === g.id).map(a => (
        <button key={a.id} className={`${styles.line} ${styles.quiet}`} onClick={() => select(attr.id, [a.id], { reveal: true })} title={`This arrow leaves the group ${g.name}. Its order is set there`}>
          <span className={styles.grow}>from {g.name}: {text(a)}</span>
        </button>
      )))}
      <div className={styles.section} data-reorder-list>
        {own.map((a, i) => (
          <div key={a.id} data-reorder-row className={styles.line} onClick={() => select(attr.id, [a.id], { reveal: true })}
            style={{ opacity: dragState?.id === a.id ? 0.4 : undefined, boxShadow: dragState?.overIdx === i ? 'inset 0 2px 0 0 var(--color-accent)' : dragState?.overIdx === own.length && i === own.length - 1 ? 'inset 0 -2px 0 0 var(--color-accent)' : undefined }}>
            {own.length > 1 && <b>{i + 1}</b>}
            <span className={styles.grow}>{text(a)}</span>
            {own.length > 1 && <span onPointerDown={startDrag(a.id)} onClick={e => e.stopPropagation()} title="Drag to change the order" style={{ cursor: 'grab' }}>⋮⋮</span>}
          </div>
        ))}
      </div>
      {own.length === 0 && <div className={styles.note}>None of its own. Drag from the edge of the {d.groups.some(g => g.id === id) ? 'group' : 'state'} to add one.</div>}
    </div>
  );
}

function ArrowPanel({ arrow, openCheck, addExitTo }: { arrow: DiagramArrow; openCheck: (arrow: DiagramArrow) => void; addExitTo: (arrow: DiagramArrow) => void }) {
  const { model, attr, problems, edit, open, remove } = useDiagramTools();
  const [leaving, setLeaving] = useState<'formula' | 'always' | null>(null);
  const { check } = arrow, several = arrow.exits.length > 1;
  const def = ownedDef(model, attr.id, 'check', arrow.id);
  const mine = problems.filter(p => p.at === arrow.id || arrow.exits.some(x => x.id === p.at));
  const turnTo = (kind: 'formula' | 'always'): void => edit(m => setCheck(m, attr.id, arrow.id, kind === 'always' ? { kind } : { kind, expression: '', inputs: [] }));
  const choose = (kind: 'formula' | 'always' | 'graph'): void => {
    if (kind === check.kind) return;
    if (kind === 'graph') openCheck(arrow);
    else if (check.kind === 'graph' && graphText(def, nodeLabel)) setLeaving(kind);
    else turnTo(kind);
  };
  const button = (kind: 'formula' | 'always' | 'graph', text: string, title: string) => {
    const off = kind === 'graph' ? noGraph : several ? 'Only a graph can choose between several exits' : undefined;
    return <button aria-pressed={check.kind === kind} disabled={!!off} title={off ?? title} onClick={() => choose(kind)}>{text}</button>;
  };
  // The formula's own error is under its field, where it also follows the typing.
  const unread = check.kind === 'formula' ? formulaProblem(check) : undefined;
  const noGraph = whyNoGraph(model, attr.id, arrow);
  return <>
    <Problems of={mine} except={unread} />
    <div className={styles.section}>
      <div className={styles.heading}>When</div>
      <div className={styles.choices}>
        {button('formula', 'Formula', 'Inputs and a line of text')}
        {button('always', 'Always', 'It fires every time it is tested')}
        {button('graph', 'Graph', 'Nodes answer whether it fires. The formula is turned into nodes')}
      </div>
    </div>
    {check.kind === 'formula' && <>
      <FormulaEditor key={arrow.id} arrow={arrow} check={check} />
      <button className={styles.button} disabled={!!noGraph} onClick={() => openCheck(arrow)} title={noGraph ?? 'Turn the inputs and the formula into nodes that give the same answer'}>Open as graph</button>
    </>}
    {check.kind === 'graph' && (
      <button className={styles.line} onClick={() => openCheck(arrow)}><span className={styles.rowName}>Check</span><span className={styles.grow}>{graphText(def, nodeLabel) ?? 'empty, add'}</span><span>›</span></button>
    )}
    <div className={styles.section}>
      <div className={styles.heading}>Then</div>
      {arrow.exits.map((x, i) => (
        <div key={x.id} className={several ? styles.card : styles.section}>
          <div className={styles.row}>
            <span className={styles.rowName}>{several ? `Exit ${i + 1} goes to` : 'Goes to'}</span>
            <StateSelect className={styles.input} tag={attr} value={x.to} onChange={to => edit(m => moveArrowEnd(m, attr.id, x.id, to))} />
            {several && <button className={styles.button} onClick={() => remove([x.id])} title="Delete this exit">✕</button>}
          </div>
          <button className={styles.line} onClick={() => open('action', x.id)}>
            <span className={styles.rowName}>Action</span>
            <span className={styles.grow}>{graphText(ownedDef(model, attr.id, 'action', x.id), nodeLabel) ?? <span className={styles.quiet}>empty, add</span>}</span><span>›</span>
          </button>
        </div>
      ))}
      <button className={styles.button} disabled={!!noGraph} onClick={() => addExitTo(arrow)} title={noGraph ?? 'One more state this arrow can lead to. Its graph chooses which'}>+ Exit</button>
    </div>
    <div className={styles.section}>
      <button className={styles.button} onClick={() => remove([arrow.id])}>Delete…</button>
    </div>
    {leaving && (
      <ConfirmDialog title={leaving === 'always' ? 'Always fire instead of asking the graph?' : 'Go back to a formula?'} danger confirmLabel="Remove the graph"
        message="The graph of this arrow is deleted, and the formula it was made from is not kept."
        onConfirm={() => { turnTo(leaving); setLeaving(null); }} onCancel={() => setLeaving(null)} />
    )}
  </>;
}
