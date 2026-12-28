/**
 * The Help: a list of pages on the left, one page on the right. The pages are in `topics/`,
 * what they are written with in `kit.tsx`. Loaded only when it is opened (App.tsx).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GROUPS, TOPICS } from './topics';
import { partsOf, type Part, type Topic } from './kit';
import { helpPlace, openHelp, OPEN_HELP_EVENT } from './openHelp';
import { searchable } from '../modeler/vpl/nodeSearch';
import styles from './HelpView.module.css';

interface Hit { topic: Topic; part: Part; score: number; before: string; found: string; after: string }

let index: Array<{ topic: Topic; parts: Part[] }> | null = null;
/** Every page as text, made at the first search. */
const allPages = (): Array<{ topic: Topic; parts: Part[] }> => (index ??= TOPICS.map(topic => ({ topic, parts: partsOf(topic) })));

/** All words must be in one part of a page. A title counts more than the text under it. */
function search(query: string): Hit[] {
  const words = searchable(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits: Hit[] = [];
  for (const { topic, parts } of allPages()) {
    for (const part of parts) {
      const title = (part.title ?? `${topic.title} ${topic.words ?? ''}`).toLowerCase(), text = part.text.replace(/\s+/g, ' ');
      const low = text.toLowerCase();
      if (!words.every(w => title.includes(w) || low.includes(w))) continue;
      const score = words.reduce((n, w) => n + (title.startsWith(w) ? 6 : title.includes(w) ? 4 : 0) + Math.min(3, low.split(w).length - 1), 0) + (part.title ? 0 : 1);
      const at = Math.max(0, low.indexOf(words.find(w => low.includes(w)) ?? '')), n = words.find(w => low.startsWith(w, at))?.length ?? 0;
      const start = at < 40 ? 0 : text.indexOf(' ', at - 34) + 1;
      hits.push({ topic, part, score, before: (start ? '… ' : '') + text.slice(start, at), found: text.slice(at, at + n), after: text.slice(at + n, at + n + 80) });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 40);
}

export function HelpView() {
  const [id, setId] = useState(helpPlace.topic);
  /** Goes up with every request to show a place, also the same one again. */
  const [asked, setAsked] = useState(0);
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const topic = TOPICS.find(t => t.id === id) ?? TOPICS[0]!;
  const heads = useMemo(() => partsOf(topic).filter(p => p.at), [topic]);
  const hits = useMemo(() => search(query), [query]);
  const place = TOPICS.indexOf(topic), before = TOPICS[place - 1], after = TOPICS[place + 1];

  useEffect(() => {
    const show = (): void => { setId(helpPlace.topic); setAsked(n => n + 1); setListOpen(false); };
    window.addEventListener(OPEN_HELP_EVENT, show);
    return () => window.removeEventListener(OPEN_HELP_EVENT, show);
  }, []);

  // To the heading that was asked for, else to where the reader was.
  useLayoutEffect(() => {
    const box = content.current!, el = helpPlace.at ? document.getElementById(helpPlace.at.startsWith('node-') ? helpPlace.at : `help-at-${helpPlace.at}`) : null;
    if (!el) { box.scrollTop = helpPlace.scroll; return; }
    const show = (): void => { box.scrollTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 16; };
    show();
    // Graphs above it get their height only when they are drawn.
    const later = [60, 250, 600].map(ms => setTimeout(show, ms));
    const stop = (): void => later.forEach(clearTimeout);
    box.addEventListener('wheel', stop, { passive: true, once: true });
    return () => { stop(); box.removeEventListener('wheel', stop); };
  }, [id, asked]);

  const onScroll = useCallback(() => { helpPlace.scroll = content.current?.scrollTop ?? 0; helpPlace.at = undefined; }, []);

  return (
    <div className={styles.layout}>
      <nav className={`${styles.side} ${listOpen ? styles.sideOpen : ''}`} aria-label="Help pages">
        <div className={styles.searchRow}>
          <input type="search" className={styles.search} placeholder="Search the Help" aria-label="Search the Help" value={query}
            onChange={e => { setQuery(e.target.value); setListOpen(true); }}
            onKeyDown={e => {
              if (e.key === 'Enter' && hits[0]) openHelp(hits[0].topic.id, hits[0].part.at);
              if (e.key === 'Escape') setQuery('');
            }} />
          <button type="button" className={styles.listButton} aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>Contents</button>
        </div>
        <div className={styles.list}>
          {query.trim() ? <>
            {hits.length === 0 && <p className={styles.none}>Nothing found. Try one word, such as the name of a button or a node.</p>}
            {hits.map(h => (
              <button key={`${h.topic.id} ${h.part.at ?? ''}`} type="button" className={styles.hit} onClick={() => openHelp(h.topic.id, h.part.at)}>
                <span>{h.topic.title}{h.part.title && ` › ${h.part.title}`}</span>
                <small>{h.before}<mark>{h.found}</mark>{h.after}</small>
              </button>
            ))}
          </> : GROUPS.map(g => (
            <div key={g.title} className={styles.group}>
              <div className={styles.groupTitle}>{g.title}</div>
              {g.topics.map(t => (
                <div key={t.id}>
                  <button type="button" className={`${styles.entry} ${t === topic ? styles.entryHere : ''}`} aria-current={t === topic ? 'page' : undefined}
                    onClick={() => openHelp(t.id)}>{t.title}</button>
                  {t === topic && heads.map(p => (
                    <button key={p.at} type="button" className={styles.sub} onClick={() => openHelp(t.id, p.at)}>{p.title}</button>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </nav>
      <div ref={content} className={styles.content} onScroll={onScroll} tabIndex={-1}>
        <article key={topic.id} className={styles.article}>
          <h1>{topic.title}</h1>
          <p className={styles.lead}>{topic.lead}</p>
          {topic.body()}
          <footer className={styles.turn}>
            {before ? <button type="button" onClick={() => openHelp(before.id)}><small>Before</small>{before.title}</button> : <span />}
            {after && <button type="button" onClick={() => openHelp(after.id)}><small>Next</small>{after.title}</button>}
          </footer>
        </article>
      </div>
    </div>
  );
}
