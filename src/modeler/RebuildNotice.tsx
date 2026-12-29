import { useEffect, useState, useSyncExternalStore } from 'react';
import { openModelerPanel, showSetting } from './panels/propertiesWidgets';
import { getRebuildNotice, setRebuildNotice, subscribeRebuildNotice } from './rebuildNoticeState';
import styles from './RebuildNotice.module.css';

const SHOWN_MS = 12000;
/** The rows that are not among those that follow from the rules. */
const LIMITS = ['maxAgents', 'maxBonds', 'bondRequestDepth'];

/** What the simulator has to say while the Modeler is open, over the canvas: what an edit of the rules
 *  changed about the model as a whole ("Motion becomes Force, because of Apply Force"), or that the world is full. It goes by itself, but not under the mouse. */
export function RebuildNotice() {
  const notice = useSyncExternalStore(subscribeRebuildNotice, getRebuildNotice);
  const [held, setHeld] = useState(false);
  useEffect(() => { setHeld(false); }, [notice]);
  useEffect(() => {
    if (!notice || held) return;
    const t = setTimeout(() => setRebuildNotice(null), SHOWN_MS);
    return () => clearTimeout(t);
  }, [notice, held]);
  if (!notice) return null;
  const { causes, restarted, setting } = notice;
  return (
    <div className={styles.notice} role="status" data-rebuild-notice onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <div>
        {causes.map((text, i) => <div key={i}>{text}</div>)}
        {restarted && <div>The simulation started again.</div>}
        {setting && (
          <button
            type="button" className={styles.link} title="Open Properties, Agents"
            onClick={() => { openModelerPanel('properties', 'agents'); setTimeout(() => showSetting(LIMITS.includes(setting) ? 'agents.limits' : 'agents.rules', setting)); setRebuildNotice(null); }}
          >Show in Properties ›</button>
        )}
      </div>
      <button type="button" className={styles.close} onClick={() => setRebuildNotice(null)} title="Close" aria-label="Close">✕</button>
    </div>
  );
}
