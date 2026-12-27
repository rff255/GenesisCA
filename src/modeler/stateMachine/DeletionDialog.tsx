import { useState } from 'react';
import type { Deletion } from '../../model/deletion';
import type { Subject } from '../../model/diagramEdits';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import styles from './StateDiagram.module.css';

/** Asks before a deletion that takes other things along, and lists them. */
export function DeletionDialog({ title, deletion, everyone, boards, confirmLabel = 'Delete', onConfirm, onCancel }: {
  title: string;
  deletion: Deletion;
  everyone: Subject;
  /** States go: say what happens to boards that hold one. */
  boards: boolean;
  confirmLabel?: string;
  onConfirm: (owned: 'delete' | 'keep') => void;
  onCancel: () => void;
}) {
  const [owned, setOwned] = useState<'delete' | 'keep'>('delete');
  const { also, owned: attributes, within, uses } = deletion;
  const names = attributes.map(a => a.name).join(', '), one = attributes.length === 1;
  const an = everyone === 'agent' ? 'An agent' : everyone === 'model' ? 'A diagram' : 'A cell';
  const choice = (value: 'delete' | 'keep', text: string) => (
    <label className={styles.dialogChoice}><input type="radio" name="owned" checked={owned === value} onChange={() => setOwned(value)} />{text}</label>
  );
  return (
    <ConfirmDialog
      title={title}
      danger
      confirmLabel={confirmLabel}
      onConfirm={() => onConfirm(owned)}
      onCancel={onCancel}
      body={<>
        {also.length > 0 && <><div>This also deletes or changes:</div><ul className={styles.dialogList}>{also.map(x => <li key={x}>{x}</li>)}</ul></>}
        {attributes.length > 0 && <>
          <div>{names} {one ? 'belongs' : 'belong'} only to what is deleted.</div>
          {choice('delete', `Delete ${one ? 'it' : 'them'}${within.length > 0 ? `, and what belongs to ${one ? 'it' : 'them'}: ${within.map(a => a.name).join(', ')}` : ''}`)}
          {choice('keep', `Keep ${one ? 'it' : 'them'}, for every ${everyone}`)}
          <br />
        </>}
        {uses.length > 0 && <><div>These name what is deleted, and will have to be set again:</div><ul className={styles.dialogList}>{uses.map(x => <li key={x}>{x}</li>)}</ul></>}
        {boards && <div>Saved boards are not changed. {an} whose saved state is gone does nothing until it gets another one.</div>}
      </>}
    />
  );
}
