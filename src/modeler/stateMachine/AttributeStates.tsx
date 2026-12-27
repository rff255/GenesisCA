import type { Attribute } from '../../model/types';
import { useModel } from '../../model/ModelContext';
import { addDiagram, isAgentAttribute, possibleOwners, setBelongs, setOwner, siblingsOf } from '../../model/diagramEdits';
import { elementName, groupPath, outline } from '../../model/stateMachine';
import { typeDisplayName } from '../../model/typeLabels';
import { vectorComponentLabels } from '../vpl/compiler/vectorAttr';
import { openDiagram } from '../vpl/ownedGraph';
import { InlineNumberInput, NumberField } from '../vpl/widgets/InlineWidgets';
import { NeighborIndexDefaultEditor } from '../panels/NeighborIndexDefaultEditor';
import styles from '../panels/PanelContent.module.css';

/** The parts of the Attributes panel that have to do with states: the diagram of a tag, and
 *  the states an attribute belongs to. */

// ---------------------------------------------------------------------------
// The diagram of a tag
// ---------------------------------------------------------------------------

export function DiagramSection({ attr, onRemove }: { attr: Attribute; onRemove: () => void }) {
  const { model, editModel } = useModel();
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel}>State diagram</label>
      <div className={styles.buttonRow}>
        {attr.diagram ? <>
          <button className={styles.addButton} onClick={() => openDiagram(model, attr.id)} title="Show the diagram in place of the rules">◉ Open diagram</button>
          <button className={styles.addButton} onClick={onRemove} title="The attribute and its options stay">Remove diagram…</button>
        </> : (
          <button className={styles.addButton} title="Draw which option follows which, and when. Every option becomes a state"
            onClick={() => { editModel(m => addDiagram(m, attr.id)); openDiagram(model, attr.id); }}>Add diagram</button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Belongs to
// ---------------------------------------------------------------------------

/** Which cells or agents have the attribute: all, or those in some states of a tag. */
export function BelongsTo({ attr, onChange, is3d }: { attr: Attribute; onChange: (changes: Partial<Attribute>) => void; is3d: boolean }) {
  const { model, editModel } = useModel();
  const list = siblingsOf(model, attr.id), one = isAgentAttribute(model, attr.id) ? 'agent' : 'cell';
  const { owners, loops } = possibleOwners(list, attr);
  const owner = list.find(a => a.id === attr.parentAttributeId);
  const nothing = (attr.parentValues ?? []).length + (attr.parentGroups ?? []).length === 0;
  const own = (id: string | undefined): void => editModel(m => setOwner(m, attr.id, id));
  const name = (a: Attribute): string => `${a.diagram ? '◉ ' : ''}${a.name}${a.type === 'tag' ? '' : ` (${typeDisplayName(a.type)})`}`;
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel}>Belongs to</label>
      <select className={styles.selectInput} value={owner ? 'some' : 'every'} disabled={!owner && owners.length === 0}
        title={!owner && owners.length === 0 ? `There is no tag or Binary attribute of the ${one}s that it could belong to` : `Which ${one}s have this attribute`}
        onChange={e => own(e.target.value === 'some' ? (owners.find(a => a.diagram) ?? owners[0]!).id : undefined)}>
        <option value="every">Every {one}</option>
        <option value="some">Some states of…</option>
      </select>
      {owner && <>
        <select className={styles.selectInput} value={owner.id} onChange={e => own(e.target.value)} aria-label="Of which attribute">
          {!owners.includes(owner) && <option value={owner.id}>{owner.name}, which belongs to this one</option>}
          {owners.map(a => <option key={a.id} value={a.id}>{name(a)}</option>)}
        </select>
        <States owner={owner} attr={attr} />
        {nothing && <p className={styles.sectionHelp} style={{ color: 'var(--color-warning)', margin: 0 }}>It belongs to no state yet, so it is treated as shared.</p>}
        <label className={styles.fieldLabel}>Read from {one === 'agent' ? 'an agent' : 'a cell'} that does not have it</label>
        <select className={styles.selectInput} value={attr.undefinedValue === undefined ? 'default' : 'other'}
          onChange={e => onChange({ undefinedValue: e.target.value === 'other' ? attr.defaultValue : undefined })}>
          <option value="default">The default value</option>
          <option value="other">Another value</option>
        </select>
        {attr.undefinedValue !== undefined && (attr.type === 'neighborIndex'
          ? <NeighborIndexDefaultEditor attribute={attr} onChange={onChange} neighborhoods={model.neighborhoods} mode="undefined" is3d={is3d} />
          : <ValueField attr={attr} value={attr.undefinedValue} onChange={undefinedValue => onChange({ undefinedValue })} />)}
      </>}
      {loops.map(({ attribute, via }) => (
        <p key={attribute.id} className={styles.sectionHelp} style={{ margin: 0 }}>
          Not listed: {attribute.name}, because it belongs to {via === attribute ? attr.name : `${via.name}, which belongs to ${attr.name}`}.
        </p>
      ))}
    </div>
  );
}

/** A box for each state and group of the owner, or for each value of one without a diagram. */
function States({ owner, attr }: { owner: Attribute; attr: Attribute }) {
  const { editModel } = useModel();
  const d = owner.diagram, chosen = attr.parentGroups ?? [];
  const lines = d ? outline(d).map(l => {
    const at = d.states.findIndex(s => s.id === l.id);
    const around = groupPath(d, l.group ? d.groups.find(g => g.id === l.id)?.parentId : d.states[at]?.groupId);
    return { value: l.group ? l.id : String(at), text: `${elementName(owner, l.id)}${l.group ? ' (group)' : ''}`, depth: l.depth, group: l.group, by: around.find(g => chosen.includes(g.id)) };
  }) : (owner.type === 'bool' ? ['false', 'true'] : (owner.tagOptions ?? []).map((_, i) => String(i)))
    .map(value => ({ value, text: owner.tagOptions?.[Number(value)] ?? value, depth: 0, group: false, by: undefined }));
  if (lines.length === 0) return <p className={styles.sectionHelp} style={{ margin: 0 }}>{owner.name} has no options yet.</p>;
  return <>{lines.map(({ value, text, depth, group, by }) => (
    <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', paddingLeft: 16 * depth, opacity: by ? 0.6 : 1 }} title={by && `Included by ${by.name}`}>
      <input type="checkbox" disabled={!!by} checked={!!by || (group ? chosen : attr.parentValues ?? []).includes(value)}
        onChange={e => { const on = e.target.checked; editModel(m => setBelongs(m, attr.id, value, on)); }} />
      <span>{text}</span>
      {by && <span className={styles.sectionHelp} style={{ margin: 0 }}>included by {by.name}</span>}
    </label>
  ))}</>;
}

/** A value of the attribute's own type, stored as text. */
function ValueField({ attr, value, onChange }: { attr: Attribute; value: string; onChange: (value: string) => void }) {
  switch (attr.type) {
    case 'bool': return (
      <select className={styles.selectInput} value={value === 'true' ? 'true' : 'false'} onChange={e => onChange(e.target.value)}>
        <option value="false">false</option><option value="true">true</option>
      </select>
    );
    case 'tag': return (
      <select className={styles.selectInput} value={value || '0'} onChange={e => onChange(e.target.value)}>
        {(attr.tagOptions ?? []).map((o, i) => <option key={i} value={String(i)}>{o}</option>)}
        {!attr.tagOptions?.length && <option value="0">(no options yet)</option>}
      </select>
    );
    case 'vector': {
      const parts = vectorComponentLabels(attr.vectorDims === 3 ? 3 : 2).map((label, i) => ({ label, text: (value.split(',')[i] ?? '0').trim() }));
      return (
        <div style={{ display: 'flex', gap: 6 }}>
          {parts.map((p, i) => (
            <label key={p.label} className={styles.sectionHelp} style={{ flex: 1, margin: 0 }}>{p.label}
              <InlineNumberInput className={styles.numberInput} value={p.text} onChange={next => onChange(parts.map((x, k) => (k === i ? next : x.text)).join(','))} />
            </label>
          ))}
        </div>
      );
    }
    case 'integer': return <NumberField className={styles.numberInput} integer value={value} onNumber={n => onChange(String(n))} />;
    default: return <InlineNumberInput className={styles.numberInput} value={value} onChange={onChange} />;
  }
}
