import { useRef, useState } from 'react';
import type { Attribute } from '../../model/types';
import { nameProblem } from '../../model/diagramEdits';
import { elementName } from '../../model/stateMachine';
import styles from './StateDiagram.module.css';

/** The name of a state or group. It is stored when the field is left or Enter is pressed;
 *  a name that is taken is refused, and the field says so. */
export function NameField({ attr, elementId, onDone, onRename, autoFocus, className }: {
  attr: Attribute;
  elementId: string;
  onRename: (name: string) => void;
  /** The user is finished, with or without a new name. */
  onDone?: () => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const name = elementName(attr, elementId);
  const [draft, setDraft] = useState<string | null>(null);
  const given = useRef(false); // Escape: leaving the field stores nothing
  const problem = draft === null ? undefined : nameProblem(attr, elementId, draft);
  return (
    <span className={styles.nameField}>
      <input
        className={`${className ?? ''} ${problem ? styles.fieldWrong : ''}`}
        value={draft ?? name}
        aria-label="Name"
        aria-invalid={!!problem}
        autoFocus={autoFocus}
        onFocus={e => { given.current = false; if (autoFocus) e.currentTarget.select(); }}
        onChange={e => setDraft(e.target.value)}
        onBlur={() => {
          if (!given.current && draft !== null && !problem) onRename(draft);
          setDraft(null);
          onDone?.();
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') { if (!problem) e.currentTarget.blur(); }
          else if (e.key === 'Escape') { given.current = true; e.currentTarget.blur(); }
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {problem && <span className={styles.nameProblem} role="alert">{problem}</span>}
    </span>
  );
}
