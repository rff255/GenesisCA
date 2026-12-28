/** Shows a page of the Help from anywhere in the app: the App switches to the Help tab, and
 *  HelpView opens the page. Kept here (and not in HelpView) because the Help is loaded only
 *  when it is opened. */
export const OPEN_HELP_EVENT = 'genesis-open-help';

/** The page the Help opens with. It stays between visits, as the Help is unmounted meanwhile. */
export const helpPlace: { topic: string; at?: string; scroll: number;
  /** There is a Help tab: true in the app, not in an exported simulation (src/viewer). */
  inApp: boolean } = { topic: 'welcome', scroll: 0, inApp: false };

export function openHelp(topic: string, at?: string): void {
  helpPlace.topic = topic;
  helpPlace.at = at;
  helpPlace.scroll = 0;
  window.dispatchEvent(new Event(OPEN_HELP_EVENT));
}
