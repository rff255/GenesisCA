import { searchable } from './nodeSearch';

/** Which entry Enter takes, in the two lists that add a node by typing (the menu on the canvas
 *  and the Palette). An entry with a `why` is grey: it is never the one. */
interface Entry { label: string; why?: string }

/** The best LABEL match: the first that starts with the text, else the first that has it,
 *  else the first entry. The lists also hold matches by description, which would otherwise
 *  win by list order ("set" → Init Event through "...on simulator Reset"). */
export function bestMatch(items: readonly Entry[], text: string): number {
  const q = searchable(text.trim());
  if (!q) return 0;
  const first = (fits: (label: string) => boolean): number => items.findIndex(x => !x.why && fits(searchable(x.label)));
  const start = first(l => l.startsWith(q));
  return start >= 0 ? start : Math.max(0, first(l => l.includes(q)));
}

/** From `index` on, in steps of 1 or -1 and around the end, the first that is not grey; -1 when
 *  all are. */
export function usableFrom(items: readonly Entry[], index: number, step: 1 | -1 = 1): number {
  const n = items.length;
  for (let k = 0; k < n; k++) {
    const i = (((index + k * step) % n) + n) % n;
    if (!items[i]!.why) return i;
  }
  return -1;
}
