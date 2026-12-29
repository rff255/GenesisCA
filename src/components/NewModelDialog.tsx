import { useEffect, useRef, useState } from 'react';
import { EMPTY_STARTS, MODEL_ARCHETYPES, type ArchetypeId, type EmptyStart } from '../model/archetypes';
import dlg from './SaveProjectDialog.module.css';
import styles from './NewModelDialog.module.css';

/** C7 (P6) — the cards behind `File ▾ → New`.
 *
 *  A card is a SEED, not a wizard: picking one dispatches ONE `NEW_MODEL`
 *  carrying a fully-formed model, and every field it set stays editable in the
 *  panel it belongs to. Only Empty has a question, in the line of the buttons.
 *
 *  Opened AFTER the unsaved-changes confirmation (FileMenu), so the destructive
 *  confirmation still guards the destructive act — and cancelling here keeps the
 *  current model even though the confirm was already accepted. */
export function NewModelDialog({ onCreate, onCancel }: {
  onCreate: (id: ArchetypeId, start: EmptyStart) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState<ArchetypeId>('ca2d');
  const [start, setStart] = useState<EmptyStart>('cells');
  const gridRef = useRef<HTMLDivElement>(null);
  const create = () => onCreate(selected, start);

  /** Selected and focused are always the same card, so the cards are one stop of the Tab key. */
  const select = (id: ArchetypeId) => {
    setSelected(id);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-archetype="${id}"]`)?.focus();
  };
  // Arrow keys and Enter work immediately.
  useEffect(() => select('ca2d'), []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); return; }
    const at = e.target instanceof Element ? e.target : null;
    if (e.key === 'Enter') {
      if (at?.closest('[data-cancel]')) return; // it presses Cancel
      e.preventDefault();
      if (!e.repeat) create(); // still held down from the menu that opened this
      return;
    }
    if (!e.key.startsWith('Arrow') || at?.closest('[data-start]')) return; // there the arrows change the choice
    e.preventDefault();
    const cards = [...(gridRef.current?.children ?? [])] as HTMLElement[], top = cards[0]?.offsetTop;
    const columns = cards.filter(c => c.offsetTop === top).length;
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key] ?? 0;
    const next = MODEL_ARCHETYPES[MODEL_ARCHETYPES.findIndex(a => a.id === selected) + by];
    if (next) select(next.id);
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  return (
    <div className={dlg.backdrop} role="dialog" aria-modal="true" aria-label="New model" onClick={onCancel} data-testid="new-model-dialog">
      <div className={`${dlg.dialog} ${styles.wide}`} onClick={e => e.stopPropagation()}>
        <div className={dlg.title}>
          New model
          <div className={styles.subtitle}>Each card opens with a small rule that works. Change it and see what happens.</div>
        </div>
        <div className={`${dlg.body} ${styles.cards}`}>
          <div className={styles.grid} ref={gridRef} role="radiogroup" aria-label="Cards">
            {MODEL_ARCHETYPES.map(a => (
              <button
                key={a.id}
                type="button"
                role="radio"
                data-archetype={a.id}
                className={`${styles.card} ${a.id === selected ? styles.selected : ''}`}
                onClick={() => select(a.id)}
                onDoubleClick={() => onCreate(a.id, start)}
                aria-checked={a.id === selected}
                tabIndex={a.id === selected ? 0 : -1}
              >
                <ArchetypeIcon id={a.id} />
                <span className={styles.name}>{a.label}</span>
                <span className={styles.desc}>{a.description}</span>
                <span className={styles.tags}>
                  {a.tags.map(t => <span key={t} className={styles.tag}>{t}</span>)}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className={dlg.actions}>
          {selected === 'empty' && (
            <div className={styles.start} role="radiogroup" aria-label="Start with" data-start>
              <span>Start with:</span>
              <span className={styles.choice}>
                {EMPTY_STARTS.map(s => (
                  <label key={s.id} title={s.title}>
                    <input type="radio" name="new-model-start" value={s.id} checked={s.id === start} onChange={() => setStart(s.id)} />
                    {s.label}
                  </label>
                ))}
              </span>
            </div>
          )}
          <button className={dlg.btnSecondary} onClick={onCancel} data-cancel>Cancel</button>
          <button className={dlg.btnPrimary} onClick={create}>Create</button>
        </div>
      </div>
    </div>
  );
}

/** Tiny inline schematics — no assets, theme-agnostic (currentColor-free so the
 *  accent reads the same on the selected card as on the rest). */
function ArchetypeIcon({ id }: { id: ArchetypeId }) {
  const A = 'var(--color-accent)';
  const c = { width: 46, height: 28, viewBox: '0 0 46 28', className: styles.icon, 'aria-hidden': true } as const;
  switch (id) {
    case 'ca2d': return (
      <svg {...c}>
        <g fill="none" stroke={A} strokeWidth="1" opacity=".45">
          <rect x="9" y="3" width="28" height="22" />
          <path d="M16 3v22M23 3v22M30 3v22M9 10h28M9 17h28" opacity=".6" />
        </g>
        <rect x="16" y="10" width="7" height="7" fill={A} opacity=".85" />
        <rect x="23" y="17" width="7" height="7" fill={A} opacity=".5" />
      </svg>
    );
    case 'ca3d': return (
      <svg {...c}>
        <path d="M23 2l12 6v12l-12 6-12-6V8zM11 8l12 6 12-6M23 14v12" fill="none" stroke={A} strokeWidth="1" opacity=".5" />
        <circle cx="23" cy="14" r="3.4" fill={A} opacity=".85" />
      </svg>
    );
    case 'particles': return (
      <svg {...c}>
        <g fill={A} opacity=".85">
          <circle cx="12" cy="9" r="3" /><circle cx="18" cy="12" r="3" /><circle cx="13" cy="15" r="3" />
          <circle cx="33" cy="20" r="3" /><circle cx="35" cy="6" r="3" />
        </g>
      </svg>
    );
    case 'flocking': return (
      <svg {...c}>
        <path d="M10 8q5-4 7 1q4-4 8 0q-5-1-8 5q-2-6-7-6zM24 18q4-3 6 1q3-3 7 0q-4-1-7 4q-2-5-6-5z" fill={A} opacity=".9" />
      </svg>
    );
    case 'tissue': return (
      <svg {...c}>
        <g fill={A} fillOpacity=".25" stroke={A} strokeWidth="1.2">
          <circle cx="17" cy="9.5" r="6" /><circle cx="28.5" cy="9.5" r="6" /><circle cx="22.7" cy="19.5" r="6" />
        </g>
      </svg>
    );
    case 'gra': return (
      <svg {...c}>
        <path d="M23 22V12L13 5M23 12l11-6M34 6l6 8" fill="none" stroke={A} strokeWidth="1" opacity=".55" />
        <g fill={A} opacity=".9">
          <circle cx="23" cy="22" r="2.8" /><circle cx="23" cy="12" r="2.8" /><circle cx="13" cy="5" r="2.8" />
          <circle cx="34" cy="6" r="2.8" /><circle cx="40" cy="14" r="2.8" />
        </g>
      </svg>
    );
    case 'caOnAgents': return (
      <svg {...c}>
        <g fill={A} opacity=".9">
          <circle cx="23" cy="14" r="3.8" /><circle cx="32" cy="14" r="3.8" /><circle cx="14" cy="14" r="3.8" />
          <circle cx="18.5" cy="6.2" r="3.8" /><circle cx="27.5" cy="6.2" r="3.8" /><circle cx="18.5" cy="21.8" r="3.8" /><circle cx="27.5" cy="21.8" r="3.8" />
        </g>
        <g fill="none" stroke={A} opacity=".5">
          <circle cx="9.5" cy="6.2" r="3.8" /><circle cx="36.5" cy="6.2" r="3.8" /><circle cx="9.5" cy="21.8" r="3.8" /><circle cx="36.5" cy="21.8" r="3.8" />
        </g>
      </svg>
    );
    case 'empty': default: return (
      <svg {...c}>
        <rect x="10" y="4" width="26" height="20" fill="none" stroke="var(--color-text-tertiary)"
          strokeWidth="1" strokeDasharray="3 3" opacity=".6" />
      </svg>
    );
  }
}
