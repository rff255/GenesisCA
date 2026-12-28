import { useEffect, useRef, useState } from 'react';

/** Text that is stored when the typing pauses, or when the field is left: the rule is built
 *  again on every change, and in Live it runs. */
export function useDraft(value: string, store: (text: string) => void): { text: string; set: (text: string) => void; flush: () => void } {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ text: string; timer: number } | null>(null);
  const save = useRef(store);
  save.current = store;
  const flush = (): void => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    save.current(p.text);
    setDraft(null);
  };
  const leave = useRef(flush);
  leave.current = flush;
  useEffect(() => () => leave.current(), []);
  return {
    text: draft ?? value,
    set: text => {
      if (pending.current) clearTimeout(pending.current.timer);
      setDraft(text);
      pending.current = { text, timer: window.setTimeout(() => leave.current(), 500) };
    },
    flush,
  };
}
