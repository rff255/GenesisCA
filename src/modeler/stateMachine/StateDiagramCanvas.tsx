import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, Controls, ReactFlow, useReactFlow, ViewportPortal,
  type Node, type NodeChange, type NodeProps, type SelectionMode,
} from '@xyflow/react';
import type { DiagramArrow, StateDiagram } from '../../model/types';
import {
  addArrow, addComment, addGroup, addState, arrowOf, attributeOf, changeComment, moveArrowEnd, moveElements, moved, renameElement, resizeGroup,
} from '../../model/diagramEdits';
import {
  centerOf, COMMENT_SIZE, contains, fitGroups, GROUP_BAR, GROUP_MIN, groupAt, insideOf, rectOf, STATE_H, STATE_W, freeSpot,
} from '../../model/diagramGeometry';
import { elementName, groupPath, newId } from '../../model/stateMachine';
import { checkText, shortened } from '../../model/diagramText';
import { pipelineOpen } from '../pipeline/pipelineState';
import { getLiveFocus, getLiveShown, setLiveGraphDragging } from '../../live/liveState';
import { isTypingTarget, overlayOwnsKeyboard } from '../../live/liveKeyboard';
import { useThemeTokens } from '../../styles/useThemeTokens';
import { diagramScopeId, getSavedGraphViewport, setSavedGraphViewport, showGridGlobal, snapEnabledGlobal } from '../vpl/graphState';
import { CommentBox, type CommentRect } from '../vpl/CommentBox';
import { arrowShapes, type ArrowShape, type Point } from './arrowShapes';
import { select, useDiagramSelection } from './diagramSelection';
import { capital, newcomers, useDiagramLive, useDiagramTools } from './diagramTools';
import { DiagramMenu, type MenuPlace } from './DiagramMenu';
import { BreakpointDot, Count } from './liveDiagram';
import { NameField } from './NameField';
import { useDraft } from './useDraft';
import styles from './StateDiagram.module.css';

/** An arrow being drawn, or an end of one being moved. */
interface Pull {
  /** Absent for a new arrow; the arrow's id for its start, an exit's id for its end. */
  end?: string;
  /** The element at the other end, which stays. */
  other: string;
  at: Point;
  over: Target;
}
/** What an arrow would lead to: a state or group, or the background of a group (or of the
 *  canvas), where a new state is made. */
interface Target { element?: string; group?: string }

type BoxData = {
  hot: boolean;
  pull: (e: React.PointerEvent, id: string) => void;
  resize: (e: React.PointerEvent, id: string) => void;
  /** A comment gets this place and size; `done` when the edge is let go. */
  resizeComment: (id: string, rect: CommentRect, done: boolean) => void;
};

const PAN_BUTTONS = [2];
const PRO = { hideAttribution: true } as const;
const SNAP: [number, number] = [20, 20];
// Not 'group': React Flow draws its own box around a node type of that name.
const NODE_TYPES = { state: StateBox, stateGroup: GroupBox, diagramComment: Comment };
const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Follow the pointer until it is let go. Escape gives up. */
function follow(e: React.PointerEvent, on: { move: (e: PointerEvent) => void; end: (e: PointerEvent | null) => void }): void {
  e.preventDefault();
  e.stopPropagation();
  // That also keeps the focus where it is: a name being typed would stay open.
  (document.activeElement as HTMLElement | null)?.blur();
  const stop = (last: PointerEvent | null): void => {
    window.removeEventListener('pointermove', on.move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    on.end(last);
  };
  const up = (ev: PointerEvent): void => stop(ev);
  const cancel = (): void => stop(null);
  const key = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(null); } };
  window.addEventListener('pointermove', on.move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

/** The edge of a box, where an arrow is drawn from: four strips, each with its handle. */
function Edges({ id, pull }: { id: string; pull: BoxData['pull'] }) {
  return <>{SIDES.map(side => (
    <span key={side} className={`nodrag ${styles.edge} ${styles[side]}`} onPointerDown={e => { if (e.button === 0) pull(e, id); }} title="Drag to draw an arrow">
      <span className={styles.handle} />
    </span>
  ))}</>;
}

function Badge({ id }: { id: string }) {
  const { problems, d } = useDiagramTools();
  // A problem of an exit shows on its arrow.
  const mine = problems.filter(p => p.at === id || d.arrows.some(a => a.id === id && a.exits.some(x => x.id === p.at)));
  if (mine.length === 0) return null;
  const wrong = mine.some(p => !p.warning);
  return <span className={`${styles.badge} ${wrong ? styles.badgeWrong : ''}`} title={mine.map(p => capital(p.text)).join('\n')}>!</span>;
}

function BoxName({ id }: { id: string }) {
  const { attr, edit, renaming, setRenaming } = useDiagramTools();
  const name = elementName(attr, id);
  if (renaming !== id) return <span className={styles.boxName} onDoubleClick={() => setRenaming(id)} title={name}>{name}</span>;
  return (
    <span className="nodrag nopan nokey">
      <NameField attr={attr} elementId={id} autoFocus className={styles.renameInput}
        onRename={n => edit(m => renameElement(m, attr.id, id, n))} onDone={() => setRenaming(undefined)} />
    </span>
  );
}

function StateBox({ id, data }: NodeProps<Node<BoxData>>) {
  const { attr, d, subject, colors } = useDiagramTools(), { counts, trace } = useDiagramLive();
  const color = colors[d.states.findIndex(s => s.id === id)];
  const start = d.states[Number(attr.defaultValue) || 0]?.id === id;
  const of = d.groups.filter(g => g.initialStateId === id).map(g => g.name);
  return (
    <div
      className={`${styles.state} ${color ? styles.colored : ''} ${data.hot ? styles.hot : ''}`} style={{ '--state-color': color } as React.CSSProperties} data-trace={trace?.at === id ? 'at' : trace?.to === id ? 'to' : undefined}
      title={trace?.at === id ? (subject === 'model' ? 'The model is in this state now' : `The traced ${subject} is here`) : trace?.to === id ? `The traced ${subject} comes here in generation ${trace.gen}` : undefined}
    >
      <BreakpointDot id={id} />
      {start && <span className={styles.startDot} title={`${capital(newcomers(subject))} ${subject === 'model' ? 'starts' : 'start'} here`} />}
      {counts ? <span className={styles.nameAndCount}><BoxName id={id} /><Count id={id} /></span> : <BoxName id={id} />}
      {of.length > 0 && <span className={styles.groupStart} title={`An arrow to ${of.join(' or ')} arrives here`}>▸</span>}
      <Badge id={id} />
      <Edges id={id} pull={data.pull} />
    </div>
  );
}

function GroupBox({ id, data }: NodeProps<Node<BoxData>>) {
  return (
    <div className={`${styles.group} ${data.hot ? styles.hot : ''}`}>
      <div className={styles.groupBar} style={{ height: GROUP_BAR }}><BreakpointDot id={id} /><BoxName id={id} /><Count id={id} /><Badge id={id} /></div>
      <Edges id={id} pull={data.pull} />
      <span className={`nodrag ${styles.corner}`} onPointerDown={e => { if (e.button === 0) data.resize(e, id); }} title="Drag to resize" />
    </div>
  );
}

function Comment({ id, data, selected }: NodeProps<Node<BoxData>>) {
  const { attr, d, edit, renaming, setRenaming } = useDiagramTools();
  const c = d.comments?.find(x => x.id === id);
  const { text, set, flush } = useDraft(c?.text ?? '', next => edit(m => changeComment(m, attr.id, id, { text: next }), `comment ${id}`));
  if (!c) return null;
  return (
    <CommentBox
      text={text} color={c.color} selected={!!selected} selectAll={c.text === 'Comment'}
      editing={renaming === id} setEditing={on => setRenaming(on ? id : undefined)}
      onText={set} onTextLeft={flush}
      onColor={color => edit(m => changeComment(m, attr.id, id, { color }), `comment color ${id}`)}
      onResize={r => data.resizeComment(id, r, false)} onResizeEnd={r => data.resizeComment(id, r, true)}
    />
  );
}

// ---------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------

function Arrow({ shape, label, order, selected, bad, onSelect, onMenu, onEdit }: {
  shape: ArrowShape; label: string; order?: number; selected: boolean; bad: boolean;
  onSelect: (e: React.MouseEvent, id: string) => void;
  onMenu: (e: React.MouseEvent, id: string) => void;
  onEdit: (arrow: DiagramArrow) => void;
}) {
  const { attr } = useDiagramTools(), { trace } = useDiagramLive();
  const { arrow, trunk, diamond, ways, label: at } = shape;
  const text = checkText(arrow.check), w = 6.4 * label.length + 12;
  const unfinished = arrow.check.kind === 'formula' && !arrow.check.expression.trim();
  const paths = [...(trunk ? [trunk] : []), ...ways.map(x => x.path)];
  const name = `${elementName(attr, arrow.from)} → ${arrow.exits.map(x => elementName(attr, x.to)).join(' / ')}`;
  const asked = trace?.arrows.get(arrow.id), lit = (exitId: string): 'taken' | undefined => (trace?.exits.has(exitId) ? 'taken' : undefined);
  const answer = asked ? `\nGeneration ${trace!.gen}: ${asked.fired ? 'fires' : 'no'}${asked.why && ` (${asked.why})`}` : '';
  return (
    <g
      data-trace={asked?.fired ? 'taken' : undefined}
      className={`${styles.arrow} ${selected ? styles.arrowSelected : ''} ${unfinished ? styles.arrowUnfinished : ''} ${bad ? styles.arrowBad : ''}`}
      onClick={e => onSelect(e, arrow.id)}
      onDoubleClick={() => onEdit(arrow)}
      onContextMenu={e => onMenu(e, arrow.id)}
    >
      <title>{`${name}\n${text}${answer}`}</title>
      {paths.map((p, i) => <path key={`hit${i}`} d={p} className={styles.arrowHit} />)}
      {trunk && <path d={trunk} className={styles.arrowLine} data-trace={asked?.fired ? 'taken' : undefined} />}
      {ways.map(x => <path key={`line${x.exitId}`} d={x.path} className={styles.arrowLine} data-trace={lit(x.exitId)} />)}
      {ways.map(x => <polygon key={x.exitId} points={x.head} className={styles.arrowHead} data-trace={lit(x.exitId)} />)}
      {diamond && <rect x={diamond.x - 6.5} y={diamond.y - 6.5} width={13} height={13} transform={`rotate(45 ${diamond.x} ${diamond.y})`} className={styles.diamond} />}
      <rect x={at.x - w / 2} y={at.y - 9} width={w} height={18} rx={3} className={styles.labelBox} />
      <text x={at.x} y={at.y + 4} className={styles.label}>{label}</text>
      {order !== undefined && <>
        <circle cx={shape.order.x} cy={shape.order.y} r={8} className={styles.order} />
        <text x={shape.order.x} y={shape.order.y + 3.5} className={styles.orderText}>{order}</text>
      </>}
    </g>
  );
}

/** The ends of a selected arrow, to drag to another state. Not of the others: they would lie
 *  over the edges of the states, where a new arrow starts. */
function Grips({ shape, onPullEnd }: { shape: ArrowShape; onPullEnd: (e: React.PointerEvent, end: string) => void }) {
  return <>{[{ id: shape.arrow.id, p: shape.start }, ...shape.ways.map(x => ({ id: x.exitId, p: x.end }))].map(({ id, p }) => (
    <g key={id} className={styles.grip} onPointerDown={e => { if (e.button === 0) onPullEnd(e, id); }}>
      <title>Drag to another state</title>
      <circle cx={p.x} cy={p.y} r={12} fill="transparent" stroke="none" />
      <circle cx={p.x} cy={p.y} r={6} />
    </g>
  ))}</>;
}

// ---------------------------------------------------------------------------
// The canvas
// ---------------------------------------------------------------------------

export function StateDiagramCanvas({ onUp, onEditArrow, onAddExit }: {
  /** Leave the diagram, one level up. */
  onUp: () => void;
  /** Show the check of an arrow, ready to edit. */
  onEditArrow: (arrow: DiagramArrow) => void;
  onAddExit: (arrow: DiagramArrow) => void;
}) {
  const { attr, d, problems, edit, setRenaming, remove } = useDiagramTools();
  const { ids: chosen, reveal } = useDiagramSelection(attr.id, d);
  const rf = useReactFlow();
  const [grid] = useThemeTokens(['--color-canvas-grid']);
  const root = useRef<HTMLDivElement>(null);

  // --- what is being dragged ---
  const [drag, setDrag] = useState<{ at: Record<string, Point>; into?: string } | null>(null);
  const [size, setSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [commentAt, setCommentAt] = useState<{ id: string; rect: CommentRect } | null>(null);
  const [pull, setPull] = useState<Pull | null>(null);
  const [menu, setMenu] = useState<MenuPlace | null>(null);
  /** The diagram as it is on screen, half way through a gesture included. */
  const shown = useMemo((): StateDiagram => {
    const sized = size ? fitGroups({ ...d, groups: d.groups.map(g => (g.id === size.id ? { ...g, w: size.w, h: size.h } : g)) })
      : commentAt ? { ...d, comments: d.comments?.map(c => (c.id === commentAt.id ? { ...c, ...commentAt.rect } : c)) } : d;
    return drag ? moved(sized, drag.at) : sized;
  }, [d, drag, size, commentAt]);
  const now = useRef({ d, chosen, shown, menu });
  now.current = { d, chosen, shown, menu };

  const pick = useCallback((ids: readonly string[]) => select(attr.id, ids), [attr.id]);
  const flowAt = useCallback((e: { clientX: number; clientY: number }): Point =>
    rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }), [rf]);

  // --- arrows: drawing one, moving an end ---
  const targetAt = useCallback((p: Point, other: string): Target => {
    const { d: now_ } = now.current;
    const state = now_.states.find(s => contains({ x: s.x - 6, y: s.y - 6, w: STATE_W + 12, h: STATE_H + 12 }, p));
    if (state) return { element: state.id };
    const group = groupAt(now_, p);
    // Inside a group that the arrow comes from inside of, only the bar means the group.
    if (!group || group === other || !insideOf(now_, group).has(other)) return { element: group };
    return p.y <= now_.groups.find(g => g.id === group)!.y + GROUP_BAR ? { element: group } : { group };
  }, []);

  const startPull = useCallback((e: React.PointerEvent, other: string, end?: string) => {
    const from = { x: e.clientX, y: e.clientY };
    let far = false;
    follow(e, {
      move: ev => {
        far ||= Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > 10;
        const at = flowAt(ev);
        if (far) setPull({ end, other, at, over: targetAt(at, other) });
      },
      end: ev => {
        setPull(null);
        if (!ev || !far) return;
        const at = flowAt(ev), { element, group } = targetAt(at, other);
        if (end) {
          if (element) edit(m => moveArrowEnd(m, attr.id, end, element));
          return;
        }
        const arrow = newId('arrow');
        if (element) {
          edit(m => addArrow(m, attr.id, other, element, arrow));
          pick([arrow]);
          return;
        }
        const state = newId('state');
        edit(m => addArrow(addState(m, attr.id, { x: at.x - STATE_W / 2, y: at.y - STATE_H / 2 }, group, state), attr.id, other, state, arrow));
        pick([state]);
        setRenaming(state);
      },
    });
  }, [attr.id, edit, flowAt, pick, setRenaming, targetAt]);

  const pullNew = useCallback((e: React.PointerEvent, id: string) => startPull(e, id), [startPull]);
  const pullEnd = useCallback((e: React.PointerEvent, end: string) => {
    const arrow = arrowOf(now.current.d, end)!;
    pick([arrow.id]);
    startPull(e, end === arrow.id ? arrow.exits[0]!.to : arrow.from, end);
  }, [pick, startPull]);

  const resize = useCallback((e: React.PointerEvent, id: string) => {
    const g = now.current.d.groups.find(x => x.id === id)!, from = flowAt(e);
    let last = { w: g.w, h: g.h };
    follow(e, {
      move: ev => {
        const p = flowAt(ev);
        last = { w: Math.max(GROUP_MIN.w, g.w + p.x - from.x), h: Math.max(GROUP_MIN.h, g.h + p.y - from.y) };
        setSize({ id, ...last });
      },
      end: ev => {
        setSize(null);
        if (ev) edit(m => resizeGroup(m, attr.id, id, last));
      },
    });
  }, [attr.id, edit, flowAt]);

  const resizeComment = useCallback((id: string, rect: CommentRect, done: boolean) => {
    setCommentAt(done ? null : { id, rect });
    if (done) edit(m => changeComment(m, attr.id, id, rect));
  }, [attr.id, edit]);

  // --- boxes ---
  const lit = pull?.over.element ?? pull?.over.group ?? drag?.into;
  const nodes = useMemo((): Array<Node<BoxData>> => {
    const box = (id: string, type: string, w: number, h: number, x: number, y: number, zIndex: number): Node<BoxData> => ({
      id, type, position: { x, y }, width: w, height: h, measured: { width: w, height: h }, zIndex, selected: chosen.includes(id),
      // The inside of a group belongs to the background: only its bar and edges can be grabbed.
      style: { width: w, height: h, ...(type === 'stateGroup' ? { pointerEvents: 'none' as const } : {}) },
      data: { hot: lit === id, pull: pullNew, resize, resizeComment },
    });
    return [
      ...shown.groups.map(g => box(g.id, 'stateGroup', g.w, g.h, g.x, g.y, groupPath(shown, g.id).length)),
      // Above the groups, below the arrows (100, `.arrows`) and the states: never in their way.
      ...(shown.comments ?? []).map(c => box(c.id, 'diagramComment', c.w, c.h, c.x, c.y, 50)),
      ...shown.states.map(s => box(s.id, 'state', STATE_W, STATE_H, s.x, s.y, 200)),
    ];
  }, [shown, chosen, lit, pullNew, resize, resizeComment]);

  /** Where the pointer went down, for a box selection that starts inside a group: that
   *  group, and those around it, are not what the user is selecting. */
  const boxFrom = useRef<ReadonlySet<string>>(new Set());
  const adding = useRef(false);
  const onNodesChange = useCallback((changes: NodeChange<Node<BoxData>>[]) => {
    const at: Record<string, Point> = {};
    const ids = new Set(now.current.chosen);
    let selection = false;
    for (const c of changes) {
      if (c.type === 'position' && c.dragging && c.position) at[c.id] = c.position;
      if (c.type === 'select' && !(c.selected && boxFrom.current.has(c.id))) {
        selection = true;
        if (c.selected) ids.add(c.id); else ids.delete(c.id);
      }
    }
    if (selection) {
      const { d: now_ } = now.current;
      pick([...ids].filter(id => adding.current || !now_.arrows.some(a => a.id === id)));
    }
    if (Object.keys(at).length === 0) return;
    // Dropped where its middle is, as the user sees it.
    const { d: before } = now.current;
    const after = moved(before, at), taken = new Set(Object.keys(at).flatMap(id => [id, ...insideOf(before, id)]));
    const first = Object.keys(at).find(id => ![...insideOfAll(before, at)].includes(id))!;
    setDrag({ at, into: groupAt(before, centerOf(rectOf(after, first)!), taken) });
  }, [pick]);

  const onDragStop = useCallback((_e: unknown, _n: Node, all: Node[]) => {
    setDrag(null);
    setLiveGraphDragging(false);
    const at = Object.fromEntries(all.map(n => [n.id, n.position]));
    edit(m => {
      const before = attributeOf(m, attr.id)?.diagram;
      if (!before) return m;
      const after = moved(before, at), inner = insideOfAll(before, at), taken = new Set([...Object.keys(at), ...inner]);
      const into = Object.fromEntries(Object.keys(at).filter(id => !inner.has(id)).map(id => [id, groupAt(before, centerOf(rectOf(after, id)!), taken)]));
      return moveElements(m, attr.id, at, into);
    });
  }, [attr.id, edit]);

  // --- arrows on screen ---
  const labels = useMemo(() => new Map(d.arrows.map(a => [a.id, shortened(checkText(a.check))])), [d.arrows]);
  const shapes = useMemo(() => arrowShapes(shown, labels), [shown, labels]);
  const pulled = pull && pullLine(shown, pull);

  const onArrowClick = useCallback((e: React.MouseEvent, id: string) => {
    const { chosen: ids } = now.current;
    pick(e.ctrlKey || e.metaKey ? (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]) : [id]);
  }, [pick]);

  // --- menus ---
  const menuAt = useCallback((e: { clientX: number; clientY: number }, of: { element?: string; arrow?: string }) => {
    const box = root.current!.getBoundingClientRect();
    setMenu({ x: e.clientX - box.left, y: e.clientY - box.top, at: flowAt(e), ...of });
    const id = of.element ?? of.arrow;
    if (!id) pick([]); else if (!now.current.chosen.includes(id)) pick([id]);
  }, [flowAt, pick]);
  const onArrowMenu = useCallback((e: React.MouseEvent, id: string) => { e.preventDefault(); e.stopPropagation(); menuAt(e, { arrow: id }); }, [menuAt]);

  const newState = useCallback((at: Point | undefined, group?: string) => {
    const id = newId('state');
    edit(m => addState(m, attr.id, at ?? freeSpot(now.current.d, viewCorner(root.current!, rf)), group, id));
    select(attr.id, [id], { reveal: true });
    setRenaming(id);
  }, [attr.id, edit, rf, setRenaming]);
  const newGroup = useCallback((at: Point | undefined, parent?: string) => {
    const id = newId('group');
    edit(m => addGroup(m, attr.id, at ?? freeSpot(now.current.d, viewCorner(root.current!, rf), GROUP_MIN), parent, id));
    select(attr.id, [id], { reveal: true });
    setRenaming(id);
  }, [attr.id, edit, rf, setRenaming]);
  const newComment = useCallback((at?: Point, parent?: string) => {
    const id = newId('comment'), g = now.current.d.groups.find(x => x.id === parent);
    // Inside the group it was asked for, so that it moves with it.
    if (at && g) at = { x: Math.max(g.x + 8, Math.min(at.x, g.x + g.w - COMMENT_SIZE.w - 8)), y: Math.max(g.y + 32, Math.min(at.y, g.y + g.h - COMMENT_SIZE.h - 8)) };
    edit(m => addComment(m, attr.id, at ?? freeSpot(now.current.d, viewCorner(root.current!, rf), COMMENT_SIZE), id));
    select(attr.id, [id], { reveal: true });
    setRenaming(id);
  }, [attr.id, edit, rf, setRenaming]);
  const fit = useCallback(() => { void rf.fitView({ padding: 0.15, maxZoom: 1, duration: 200 }); }, [rf]);

  // --- the keyboard ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (pipelineOpen()) return; // it covers the diagram
      if (e.defaultPrevented || isTypingTarget() || document.activeElement?.tagName === 'SELECT') return;
      if (getLiveShown() && getLiveFocus() !== 'graph') return;
      if (e.key === 'Escape' && now.current.menu) { setMenu(null); e.preventDefault(); return; }
      if (overlayOwnsKeyboard()) return;
      const { d: now_, chosen: ids } = now.current;
      if (e.key === 'Delete' || e.key === 'Backspace') { if (ids.length > 0) remove(ids); }
      else if (e.key === 'Escape') { if (ids.length > 0) pick([]); else onUp(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'a') pick([...now_.states, ...now_.groups, ...now_.arrows, ...(now_.comments ?? [])].map(x => x.id));
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onUp, pick, remove]);

  // Bring what is new, or was selected elsewhere, into view; also when the diagram was opened for it.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready || revealed === reveal) return;
    const id = now.current.chosen[0], box = id && rectOf(now.current.d, id);
    const at = box ? centerOf(box) : shapes.find(s => s.arrow.id === id)?.label;
    if (!at) return; // it may be on another diagram, which is just being opened
    revealed = reveal;
    const view = root.current!.getBoundingClientRect(), p = rf.flowToScreenPosition(at);
    const seenNow = p.x > view.left + 100 && p.x < view.right - 100 && p.y > view.top + 60 && p.y < view.bottom - 60;
    if (!seenNow) void rf.setCenter(at.x, at.y, { zoom: rf.getZoom(), duration: 200 });
  }, [ready, reveal, rf, shapes]);

  /** The view it opens with. Decided once: React Flow would fit again when `fitView` turns
   *  true, and the first state would jump away from where it was put. */
  const [opening] = useState(() => {
    const saved = getSavedGraphViewport(diagramScopeId(attr.id));
    return saved ? { defaultViewport: saved } : { fitView: d.states.length > 0, fitViewOptions: { padding: 0.15, maxZoom: 1 } };
  });
  // Also when it was never moved: a new fit after a visit to a rule would shift everything.
  // A LAYOUT effect: when the others are cleaned up, React Flow has already gone back to its start.
  useLayoutEffect(() => () => setSavedGraphViewport(diagramScopeId(attr.id), rf.getViewport()), [attr.id, rf]);

  const rank = (a: DiagramArrow): number | undefined => {
    const same = d.arrows.filter(x => x.from === a.from);
    return same.length > 1 ? same.indexOf(a) + 1 : undefined;
  };

  return (
    <div
      ref={root}
      className={styles.canvas}
      onPointerDownCapture={e => {
        adding.current = e.ctrlKey || e.metaKey;
        setMenu(m => (m && !(e.target as Element).closest('[role="menu"]') ? null : m));
        const inside = groupAt(now.current.d, flowAt(e));
        boxFrom.current = new Set(onPane(e) ? groupPath(now.current.d, inside).map(g => g.id) : []);
      }}
      onDoubleClick={e => {
        if (!onPane(e)) return;
        const p = flowAt(e);
        newState({ x: p.x - STATE_W / 2, y: p.y - STATE_H / 2 }, groupAt(d, p));
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={NO_EDGES}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => { setMenu(null); setLiveGraphDragging(true); }}
        onNodeDragStop={onDragStop}
        onNodeContextMenu={(e, n) => { e.preventDefault(); menuAt(e, { element: n.id }); }}
        onPaneContextMenu={e => {
          e.preventDefault();
          // React Flow also calls this for what lies on the pane, before that gets its own
          // event, which would then go to the menu that has just opened under the pointer.
          if (onPane(e)) menuAt(e, { element: groupAt(d, flowAt(e)) });
        }}
        onPaneClick={e => { const g = groupAt(d, flowAt(e)); pick(g ? [g] : []); }}
        onMove={(_e, v) => setSavedGraphViewport(diagramScopeId(attr.id), v)}
        {...opening}
        onInit={() => setReady(true)}
        snapToGrid={snapEnabledGlobal}
        snapGrid={SNAP}
        nodesConnectable={false}
        disableKeyboardA11y
        deleteKeyCode={null}
        zoomOnDoubleClick={false}
        elevateNodesOnSelect={false}
        panOnDrag={PAN_BUTTONS}
        selectionOnDrag
        selectionMode={'partial' as SelectionMode}
        multiSelectionKeyCode="Control"
        minZoom={0.2}
        proOptions={PRO}
      >
        {showGridGlobal && <Background color={grid} gap={20} variant={BackgroundVariant.Lines} />}
        <Controls showInteractive={false} />
        <ViewportPortal>
          <svg className={styles.arrows}>
            {shapes.map(s => (
              <Arrow key={s.arrow.id} shape={s} label={labels.get(s.arrow.id)!} order={rank(s.arrow)} selected={chosen.includes(s.arrow.id)}
                bad={problems.some(p => !p.warning && (p.at === s.arrow.id || s.arrow.exits.some(x => x.id === p.at)))}
                onSelect={onArrowClick} onMenu={onArrowMenu} onEdit={onEditArrow} />
            ))}
            {pulled && <path d={`M ${pulled.a.x} ${pulled.a.y} L ${pulled.b.x} ${pulled.b.y}`} className={styles.pulled} />}
          </svg>
          <svg className={`${styles.arrows} ${styles.grips}`}>
            {shapes.map(s => chosen.includes(s.arrow.id) && <Grips key={s.arrow.id} shape={s} onPullEnd={pullEnd} />)}
          </svg>
          {shapes.map(s => (
            <span key={s.arrow.id} className={styles.arrowBadge} style={{ left: s.label.x + 3.2 * labels.get(s.arrow.id)!.length + 6, top: s.label.y - 15 }}><Badge id={s.arrow.id} /></span>
          ))}
          {shapes.map(s => (
            <span key={s.arrow.id} className={styles.arrowBreakpoint} style={{ left: s.label.x - 3.2 * labels.get(s.arrow.id)!.length - 20, top: s.label.y - 5 }}><BreakpointDot id={s.arrow.id} /></span>
          ))}
        </ViewportPortal>
      </ReactFlow>
      <div className={styles.toolbar}>
        <button className={styles.button} onClick={() => newState(undefined)} title="Add a state (or double-click the background)">+ State</button>
        <button className={styles.button} onClick={() => newGroup(undefined)} title="Add a group. Drag states into it">+ Group</button>
        <button className={styles.button} onClick={() => newComment()} title="Add a comment for whoever reads the diagram">+ Comment</button>
        <button className={styles.button} onClick={fit} title="Show the whole diagram">Fit</button>
      </div>
      {d.states.length === 0 && <div className={styles.empty}>Double-click to add the first state.</div>}
      {menu && <DiagramMenu menu={menu} close={() => setMenu(null)} newState={newState} newGroup={newGroup} newComment={newComment} fit={fit} editArrow={onEditArrow} addExitTo={onAddExit} />}
    </div>
  );
}

const NO_EDGES: never[] = [];
const onPane = (e: { target: EventTarget | null }): boolean => (e.target as Element).classList.contains('react-flow__pane');
/** The last request to bring something into view that was done. */
let revealed = 0;

/** All that lies inside something that is dragged: it comes along. */
function insideOfAll(d: StateDiagram, at: Readonly<Record<string, Point>>): Set<string> {
  return new Set(Object.keys(at).flatMap(id => [...insideOf(d, id)]));
}

/** The line of an arrow that is being drawn, from what stays to the pointer. */
function pullLine(d: StateDiagram, pull: Pull): { a: Point; b: Point } | undefined {
  const box = rectOf(d, pull.other);
  if (!box) return undefined;
  const c = centerOf(box), dx = pull.at.x - c.x, dy = pull.at.y - c.y;
  const t = contains(box, pull.at) ? 0 : Math.min(dx ? box.w / 2 / Math.abs(dx) : 1, dy ? box.h / 2 / Math.abs(dy) : 1);
  return { a: { x: c.x + dx * t, y: c.y + dy * t }, b: pull.at };
}

/** A place in the visible part of the canvas, clear of the bar at the top. */
function viewCorner(el: HTMLElement, rf: ReturnType<typeof useReactFlow>): Point {
  const box = el.getBoundingClientRect();
  return rf.screenToFlowPosition({ x: box.left + box.width * 0.3, y: box.top + box.height * 0.35 });
}
