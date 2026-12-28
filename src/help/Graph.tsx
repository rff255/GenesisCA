/**
 * A rule graph in the Help, drawn by the app's own nodes: whatever changes on a node changes
 * here too, and the colours follow the theme.
 *
 * It is only a picture. The whole of it is `inert` (no focus, no key, no click), its model is
 * an example nobody can edit (`ExampleModelProvider`), and React Flow gets no keys of its own.
 *
 * ⚠ Two things the nodes read are single values for the whole app, not one per canvas: which
 * graph is shown (Cells or Agents) and which ports have a wire. The editor is not mounted
 * while the Help is open, so the Help may set them: the wires of ALL graphs on the page
 * together (ids are unique per example), and one kind of graph per page.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow, type Edge, type Node, type NodeTypes } from '@xyflow/react';
import { ExampleModelProvider } from '../model/ModelContext';
import { CaNode } from '../modeler/vpl/CaNode';
import { CommentNodeComponent } from '../modeler/vpl/CommentNodeComponent';
import { GroupNodeComponent } from '../modeler/vpl/GroupNodeComponent';
import { RerouteNodeComponent } from '../modeler/vpl/RerouteNodeComponent';
import { getActiveGraphKind, setActiveGraphKind, setConnectedHandlesFromEdges } from '../modeler/vpl/graphState';
import type { Example } from './examples';
import styles from './HelpView.module.css';

const NODE_TYPES: NodeTypes = { caNode: CaNode, commentNode: CommentNodeComponent, groupNode: GroupNodeComponent, rerouteNode: RerouteNodeComponent };
const NO_KEYS = { deleteKeyCode: null, selectionKeyCode: null, multiSelectionKeyCode: null, panActivationKeyCode: null, zoomActivationKeyCode: null } as const;
const PRO = { hideAttribution: true } as const;
const PAD = 14;
/** The names of the ports at the outside stand beside the nodes and are not part of their boxes. */
const SIDE = 64;

/** The wires of every graph on the page, for the nodes to know which of their ports have one. */
const wires = new Map<string, Edge[]>();
const tellWires = (): void => setConnectedHandlesFromEdges([...wires.values()].flat());

export function Graph({ of, alt, children }: { of: Example; alt: string; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ h: number } | null>(null);
  const id = useId();

  // Drawn when it comes near the screen, and taken away again: a page may have many.
  useEffect(() => {
    const o = new IntersectionObserver(all => setNear(!!all[all.length - 1]?.isIntersecting), { rootMargin: '400px' });
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const nodes = useMemo(() => of.nodes.map((n): Node => ({ ...n, id: id + n.id })), [of, id]);
  const edges = useMemo(() => of.edges.map((e): Edge => ({
    ...e, id: id + e.id, source: id + e.source, target: id + e.target,
    style: { stroke: e.sourceHandle.includes('flow') ? '#66bb6a' : '#4cc9f0', strokeWidth: 2 },
  })), [of, id]);

  useLayoutEffect(() => {
    if (!near) return;
    const before = getActiveGraphKind();
    setActiveGraphKind(of.kind);
    wires.set(id, edges);
    tellWires();
    return () => { wires.delete(id); tellWires(); setActiveGraphKind(before); };
  }, [near, edges, id, of.kind]);

  return (
    <figure className={styles.graph}>
      <div ref={box} className={styles.graphBox} style={{ height: size?.h ?? of.height }} role="img" aria-label={alt} inert>
        {near && (
          <ExampleModelProvider model={of.model}>
            <ReactFlowProvider>
              <ReactFlow
                defaultNodes={nodes} defaultEdges={edges} nodeTypes={NODE_TYPES}
                nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} disableKeyboardA11y
                panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling={false}
                minZoom={0.2} maxZoom={1} proOptions={PRO} {...NO_KEYS}
              >
                <Fit box={box} onHeight={h => setSize({ h })} />
              </ReactFlow>
            </ReactFlowProvider>
          </ExampleModelProvider>
        )}
      </div>
      {children && <figcaption>{children}</figcaption>}
    </figure>
  );
}

/** As large as the page allows, never larger than in the editor, and as high as it needs. */
function Fit({ box, onHeight }: { box: React.RefObject<HTMLDivElement | null>; onHeight: (h: number) => void }) {
  const rf = useReactFlow(), ready = useNodesInitialized();
  useEffect(() => {
    if (!ready || !box.current) return;
    const fit = (): void => {
      const b = rf.getNodesBounds(rf.getNodes()), room = box.current!.clientWidth;
      const zoom = Math.min(1, (room - 2 * SIDE) / b.width);
      void rf.setViewport({ x: (room - b.width * zoom) / 2 - b.x * zoom, y: PAD - b.y * zoom, zoom });
      onHeight(Math.round(b.height * zoom + 2 * PAD));
    };
    fit();
    const o = new ResizeObserver(fit);
    o.observe(box.current);
    return () => o.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return null;
}
