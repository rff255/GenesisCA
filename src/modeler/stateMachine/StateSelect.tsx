import type { Attribute } from '../../model/types';
import { elementName, outline } from '../../model/stateMachine';

/** The states and groups of a diagram, each under the group it is in. */
export function StateSelect({ tag, value, onChange, className }: { tag: Attribute | undefined; value: string; onChange: (id: string) => void; className?: string }) {
  const lines = tag?.diagram ? outline(tag.diagram) : [];
  return (
    <select className={className} value={value} onChange={e => onChange(e.target.value)} aria-label="State or group">
      {!lines.some(l => l.id === value) && <option value={value}>{value ? '(deleted)' : 'Choose a state...'}</option>}
      {lines.map(l => <option key={l.id} value={l.id}>{'\u2003'.repeat(l.depth)}{elementName(tag!, l.id)}{l.group ? ' (group)' : ''}</option>)}
    </select>
  );
}
