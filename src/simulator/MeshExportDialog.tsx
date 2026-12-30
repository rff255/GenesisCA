import { useEffect, useRef, useState } from 'react';
import { formatBytes, type SaveOutcome } from './CaptureReviewDialog';
import styles from './CaptureReviewDialog.module.css';
import { runExport } from './exportJob';
import { LARGE_MESH_BYTES, MAX_CELL_OBJECTS, MAX_OBJECT_COLORS, type MeshInput, type MeshResult } from './export/glb';

export interface MeshExportData {
  input: Omit<MeshInput, 'separateCells'>;
  filename: string;
  /** The 3D view at this moment. */
  picture: string | null;
  /** What the file does not hold, or holds in another way. */
  notes: string[];
}

interface Props {
  data: MeshExportData;
  onSave: (blob: Blob, filename: string) => Promise<SaveOutcome>;
  onCancel: () => void;
  onFinished: () => void;
}

const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** Export mesh (.glb): how the cells are written, and what the file will be. The file is built
 *  while the dialog is open, so its size is known before anything is saved. */
export function MeshExportDialog({ data, onSave, onCancel, onFinished }: Props) {
  const { input, filename, picture, notes } = data;
  const [separate, setSeparate] = useState(false);
  const [built, setBuilt] = useState<{ blob: Blob | null; result: Omit<MeshResult, 'bytes'> } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  savingRef.current = saving;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    setBuilt(null);
    setProblem(null);
    const { done, cancel } = runExport<'mesh'>({ kind: 'mesh', input: { ...input, separateCells: separate } });
    let gone = false;
    done.then(r => { if (!gone) setBuilt(r); }, (e: Error) => { if (!gone) setProblem(`The mesh could not be made: ${e.message}`); });
    return () => { gone = true; cancel(); };
  }, [input, separate]);

  // Escape closes this dialog and does not reset the simulation (as in CaptureReviewDialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (!savingRef.current) cancelRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const save = async () => {
    if (!built?.blob || saving) return;
    setSaving(true);
    setProblem(null);
    const outcome = await onSave(built.blob, filename);
    setSaving(false);
    if (outcome === 'saved') { onFinished(); return; }
    setProblem(outcome === 'cancelled' ? 'Save was canceled. The mesh is still here.' : 'Save failed. The mesh is still here, try again.');
  };

  const r = built?.result;
  const empty = !!r && !r.cells && !r.agents;
  const tooLarge = !!r && !built?.blob && !empty;
  const why = r?.noSeparateCells === 'many cells'
    ? `Up to ${MAX_CELL_OBJECTS.toLocaleString('en-US')} cells can be separate objects. This view shows ${r.cells.toLocaleString('en-US')}. A clip interval shows fewer.`
    : r?.noSeparateCells === 'many colors' ? `Separate cells can have up to ${MAX_OBJECT_COLORS} different colors. This view has more.` : null;

  return (
    <div className={styles.backdrop} data-capture-review>
      <div className={styles.dialog}>
        <div className={styles.title}>Export mesh</div>
        <div className={styles.body}>
          {picture && <div className={styles.preview}><img className={styles.media} src={picture} alt="The 3D view" /></div>}
          {input.colors && (
            <div className={styles.choice}>
              <span>Cells</span>
              <button type="button" aria-pressed={!separate} disabled={saving} onClick={() => setSeparate(false)}
                title="All cells are one object. Only the faces that can be seen from outside are in the file, so it is small and opens fast.">One mesh</button>
              <button type="button" aria-pressed={separate} disabled={saving || (!separate && (!r || !!why))} onClick={() => setSeparate(true)}
                title={why ?? 'Each cell is an object of its own that can be moved, also the cells inside. The file opens more slowly.'}>Separate cells</button>
            </div>
          )}
          <div className={styles.meta}>
            <span className={styles.metaItem}><span className={styles.metaKey}>Format</span>GLB (binary glTF)</span>
            {!r && !problem && <span className={styles.metaItem}>Making the mesh…</span>}
            {!!r?.cells && <span className={styles.metaItem}><span className={styles.metaKey}>Cells</span>{r.cells.toLocaleString('en-US')}</span>}
            {!!r?.agents && <span className={styles.metaItem}><span className={styles.metaKey}>Agents</span>{r.agents.toLocaleString('en-US')}</span>}
            {!!r?.bonds && <span className={styles.metaItem}><span className={styles.metaKey}>Bonds</span>{r.bonds.toLocaleString('en-US')}</span>}
            {built?.blob && <span className={styles.metaItem}><span className={styles.metaKey}>File</span>{formatBytes(built.blob.size)}</span>}
          </div>
          {empty && <div className={styles.warning}>There is nothing to export: this view shows no cells and no agents.</div>}
          {tooLarge && <div className={styles.warning}>This mesh would have more than {formatBytes(r!.size)}, too much for one file. Show less of it with the clip interval of the 3D view, then export again.</div>}
          {built?.blob && built.blob.size > LARGE_MESH_BYTES && <div className={styles.warning}>This is a large file. Other programs can be slow with it.</div>}
          {!!r?.agents && !r.agentObjects && <div className={styles.hint}>The {count(r.agents, 'agent')} are one mesh, because that many agents or colors would be slow as separate objects.</div>}
          {!!notes.length && <ul className={styles.notes}>{notes.map(n => <li key={n}>{n}</li>)}</ul>}
          {problem && <div className={styles.note}>{problem}</div>}
        </div>
        <div className={styles.actions}>
          <button className={styles.btnSecondary} disabled={saving} onClick={onCancel}>Cancel</button>
          <div className={styles.spacer} />
          <button className={styles.btnPrimary} disabled={!built?.blob || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Export…'}</button>
        </div>
      </div>
    </div>
  );
}
