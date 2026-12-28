import { helpPlace, openHelp } from '../help/openHelp';
import styles from './HelpLink.module.css';

/** The small "?" in the header of a panel: opens the page of the Help about it.
 *  `npm run help:check` finds the ones whose page or heading is gone, so write both as plain text.
 *  A simulation exported as a file has no Help, and so none of these. */
export function HelpLink({ topic, at }: { topic: string; at?: string }) {
  if (!helpPlace.inApp) return null;
  return <button type="button" className={styles.link} title="Open the Help about this" aria-label="Open the Help about this" onClick={() => openHelp(topic, at)}>?</button>;
}
