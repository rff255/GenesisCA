import { colorAsView, colorStates } from '../../model/diagramEdits';
import { viewOfColors, viewsOf } from '../../model/stateColors';
import { useDiagramTools } from './diagramTools';
import styles from './StateDiagram.module.css';

/** Muted ones: they lie beside names, all day. */
const COLORS: ReadonlyArray<readonly [name: string, color: string]> = [
  ['Red', '#c0504d'], ['Orange', '#c77d3a'], ['Yellow', '#b8a03a'], ['Green', '#5a9e5a'],
  ['Teal', '#3a9aa0'], ['Blue', '#4a7fc1'], ['Purple', '#8a63b8'], ['Pink', '#b8608f'],
];

/** The colour of one state, or of all states among `ids`. */
export function StateColor({ ids }: { ids: readonly string[] }) {
  const { model, attr, d, edit } = useDiagramTools();
  const states = d.states.filter(s => ids.includes(s.id)), view = viewOfColors(model, attr);
  if (states.length === 0) return null;
  const same = states.every(s => s.color === states[0]!.color), now = states[0]!.color;
  const other = same && now && !COLORS.some(([, c]) => c === now) ? now : undefined;
  const pick = (color: string | undefined, key?: string): void => edit(m => colorStates(m, attr.id, ids, color), key);
  return (
    <div className={styles.section}>
      <div className={styles.heading}>Color</div>
      {view ? (
        <div className={styles.row}>
          <span className={styles.grow}>As in the view “{view.name}”</span>
          <button className={styles.button} onClick={() => edit(m => colorAsView(m, attr.id, undefined))} title="Every state gets the color you pick for it, or none, instead of the one of the view">Pick my own</button>
        </div>
      ) : <>
        <div className={styles.swatches}>
          <button className={`${styles.swatch} ${styles.noColor}`} aria-pressed={same && !now} aria-label="No color" title="No color" onClick={() => pick(undefined)} />
          {COLORS.map(([name, c]) => (
            <button key={c} className={styles.swatch} style={{ background: c }} aria-pressed={same && now === c} aria-label={name} title={name} onClick={() => pick(c)} />
          ))}
          <span className={styles.swatch} data-on={!!other} style={other ? { background: other } : undefined} title="Another color">
            {other ? '' : '…'}<input type="color" aria-label="Another color" value={now ?? '#808080'} onChange={e => pick(e.target.value, `state color ${ids.join()}`)} />
          </span>
        </div>
        <div className={styles.note}>Only for whoever reads the diagram: it changes nothing in the simulation.</div>
      </>}
    </div>
  );
}

/** Where the colours come from. Nothing to choose while no view paints the tag. */
export function ColorSource() {
  const { model, attr, edit } = useDiagramTools();
  const views = viewsOf(model, attr);
  if (views.length === 0) return null;
  return (
    <div className={styles.row}>
      <label htmlFor="state-colors">State colors</label>
      <select id="state-colors" className={styles.input} value={viewOfColors(model, attr)?.id ?? ''} onChange={e => edit(m => colorAsView(m, attr.id, e.target.value || undefined))}
        title="A view that paints this tag has a color for each state. The diagram can use the same ones">
        <option value="">Picked for each state</option>
        {views.map(v => <option key={v.id} value={v.id}>As in the view “{v.name}”</option>)}
      </select>
    </div>
  );
}
