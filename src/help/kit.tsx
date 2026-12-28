/**
 * What the pages of the Help are written with. See docs/areas/help.md.
 *
 * Names of the app are never typed as plain text: `<Ui>`, `<Node>`, `<Model>` and `<To>` mark
 * them, so that `scripts/check-help.mjs` can find one that is gone. A component that shows
 * more than its children says so in `textOf`, for the search and the headings list.
 */
import { Children, Fragment, isValidElement, useEffect, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getAllNodeDefs, getNodeDef } from '../modeler/vpl/nodes/registry';
import { PICTURES, type PictureId } from './pictures.gen';
import { openHelp } from './openHelp';
import styles from './HelpView.module.css';

// --- the page ---------------------------------------------------------------

export interface Topic {
  id: string;
  /** In the list of contents and as the title of the page. */
  title: string;
  /** One sentence under the title: what this is for. */
  lead: string;
  /** More words to be found by. */
  words?: string;
  body: () => ReactNode;
}

/** A heading. `at` is its address: `<To topic="…" at="…">`. */
export function H({ at, children }: { at: string; children: ReactNode }) {
  return <h2 id={`help-at-${at}`} className={styles.h}>{children}</h2>;
}

/** Details that not every reader needs. */
export function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className={styles.more}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  );
}
More.textOf = (p: { title: string }) => p.title;

export function Tip({ care, children }: { care?: boolean; children: ReactNode }) {
  return <div className={`${styles.tip} ${care ? styles.care : ''}`}>{children}</div>;
}

// --- names -------------------------------------------------------------------

/** A name as the app shows it: a button, a tab, a setting. Checked against the source. */
export function Ui({ children }: { children: string }) {
  return <b className={styles.ui}>{children}</b>;
}

export function Key({ children }: { children: string }) {
  return <kbd className={styles.kbd}>{children}</kbd>;
}

/** The name of a model of the Library. Checked against public/models. */
export function Model({ children }: { children: string }) {
  return <b className={styles.ui}>{children}</b>;
}

/** Black or white, whichever reads better on a node's colour. */
export function inkOn(hex: string): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 153 ? '#1e2a3a' : '#fff';
}
const nodeName = (p: { type: string; agents?: boolean }): string => {
  const def = getNodeDef(p.type);
  return (p.agents && def?.agentLabel) || def?.label || p.type;
};
/** The name of a node in its own colour; a click leads to its entry in the node reference. */
export function Node(p: { type: string; agents?: boolean }) {
  const def = getNodeDef(p.type), color = def?.color ?? '#555555';
  return (
    <button type="button" className={styles.node} style={{ background: color, color: inkOn(color) }} title={def?.description}
      onClick={() => openHelp('nodes', `node-${p.type}`)}>{nodeName(p)}</button>
  );
}
Node.textOf = nodeName;

export function To({ topic, at, children }: { topic: string; at?: string; children: ReactNode }) {
  return <button type="button" className={styles.link} onClick={() => openHelp(topic, at)}>{children}</button>;
}

const SIGNS: Record<string, string> = { deg: '°', amp: '&', lt: '<', gt: '>', times: '×', minus: '−', rarr: '→', mdash: '—', ndash: '–', middot: '·', pi: 'π' };
/** The sentence that the catalogue has for a node. */
export function nodeSays(def: { description?: string; agentDescription?: string }, agents?: boolean): string {
  return ((agents && def.agentDescription) || def.description || '').replace(/&(\w+);/g, (all, name: string) => SIGNS[name] ?? all);
}

/** Words that come from the app itself while the page is drawn, and not from its author. */
export function Said({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** Every node of the catalogue that `of` accepts, with the sentence the app shows for it. */
export function NodeList({ of, agents }: { of: (def: ReturnType<typeof getAllNodeDefs>[number]) => boolean; agents?: boolean }) {
  return (
    <table>
      <tbody>
        {getAllNodeDefs().filter(of).map(d => (
          <tr key={d.type}>
            <td><Node type={d.type} agents={agents} /></td>
            <td>{nodeSays(d, agents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

NodeList.textOf = (p: { of: (def: ReturnType<typeof getAllNodeDefs>[number]) => boolean }) =>
  getAllNodeDefs().filter(p.of).map(d => `${d.label}. ${nodeSays(d)}`).join(' ');

// --- pictures ---------------------------------------------------------------

function subscribeTheme(changed: () => void): () => void {
  const o = new MutationObserver(changed);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => o.disconnect();
}
const theme = (): string => (document.documentElement.dataset.theme === 'blender' ? 'blender' : 'nocturne');

const still = '(prefers-reduced-motion: reduce)';

/** On screen now. */
function useInView(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = new IntersectionObserver(all => setSeen(!!all[all.length - 1]?.isIntersecting), { threshold: 0.3 });
    o.observe(el);
    return () => o.disconnect();
  }, [ref]);
  return seen;
}

/**
 * A picture or an animation of the app, made by `npm run help:pictures` in both themes. An
 * animation plays while it is in view, can be stopped, and waits for a click where the
 * system asks for less motion.
 *
 * `alt` says what is to be seen for somebody who cannot see it; the children are the caption.
 */
export function Pic({ id, alt, side, children }: { id: PictureId; alt: string; side?: boolean; children?: ReactNode }) {
  const { w, h, clip } = PICTURES[id] as { w: number; h: number; clip?: boolean };
  const inTheme = useSyncExternalStore(subscribeTheme, theme);
  const frame = useRef<HTMLElement>(null);
  const seen = useInView(frame);
  const [on, setOn] = useState(() => !window.matchMedia(still).matches);
  const [large, setLarge] = useState(false);
  const url = (name: string): string => `${import.meta.env.BASE_URL}help/${name}.webp`;
  const src = clip && !(on && seen) ? url(`${id}.${inTheme}.still`) : url(`${id}.${inTheme}`);
  return (
    <figure ref={frame} className={`${styles.pic} ${side ? styles.picSide : ''}`} style={{ '--pic-w': `${w}px` } as React.CSSProperties}>
      <div className={styles.picBox}>
        <button type="button" className={styles.picButton} onClick={() => setLarge(true)} title="Show it larger">
          <img src={src} alt={alt} width={w} height={h} loading="lazy" decoding="async" draggable={false} />
        </button>
        {clip && (
          <button type="button" className={styles.play} onClick={() => setOn(!on)} aria-pressed={on} title={on ? 'Stop the animation' : 'Play the animation'}>
            {on ? '❚❚' : '▶'}
          </button>
        )}
      </div>
      {children && <figcaption>{children}</figcaption>}
      {large && <Large src={src} alt={alt} w={w} h={h} close={() => setLarge(false)} />}
    </figure>
  );
}

function Large({ src, alt, w, h, close }: { src: string; alt: string; w: number; h: number; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus();
  }, []);
  return createPortal(
    <div ref={box} role="dialog" aria-modal="true" aria-label={alt} tabIndex={-1} className={styles.large} onClick={close}
      onKeyDown={e => { if (e.key === 'Escape' || e.key === 'Enter') { e.stopPropagation(); close(); } }}>
      <img src={src} alt={alt} style={{ aspectRatio: `${w} / ${h}` }} />
    </div>, document.body);
}

// --- reading a page without drawing it ----------------------------------------

type WithText = { textOf?: (props: never) => string };

/** The parts of a page: what stands before the first heading, then one part per heading. */
export interface Part { at?: string; title?: string; text: string }

export function partsOf(topic: Topic): Part[] {
  const parts: Part[] = [{ text: topic.lead }];
  const walk = (node: ReactNode): void => {
    if (typeof node === 'string' || typeof node === 'number') { parts[parts.length - 1]!.text += node; return; }
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isValidElement(node)) return;
    const { type, props } = node as ReactElement<{ at?: string; children?: ReactNode }>;
    if (type === H) { parts.push({ at: props.at, title: plain(props.children), text: '' }); return; }
    const own = typeof type === 'function' ? (type as WithText).textOf?.(props as never) : undefined;
    if (own) parts[parts.length - 1]!.text += `${own} `;
    Children.forEach(props.children, walk);
    if (typeof type === 'string' && type !== 'b' && type !== 'code' && type !== 'i') parts[parts.length - 1]!.text += ' ';
  };
  walk(<Fragment>{topic.body()}</Fragment>);
  return parts;
}
function plain(node: ReactNode): string {
  let out = '';
  Children.forEach(node, n => {
    if (typeof n === 'string' || typeof n === 'number') out += n;
    else if (isValidElement(n)) out += (n.type as WithText).textOf?.(n.props as never) ?? plain((n.props as { children?: ReactNode }).children);
  });
  return out;
}
