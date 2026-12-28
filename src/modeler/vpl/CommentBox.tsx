import { useEffect, useRef } from 'react';
import { NodeResizer } from '@xyflow/react';
import styles from './CommentBox.module.css';

export const COMMENT_COLOR = '#2d4059';

function channels(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

export interface CommentRect { x: number; y: number; w: number; h: number }

/** The box of a comment, on the rule graphs (`CommentNodeComponent`) and on state diagrams.
 *  Who draws it stores the text, the colour and the size. It must be inside a React Flow node. */
export function CommentBox({ text, color = COMMENT_COLOR, selected, editing, setEditing, selectAll, onFocused, onText, onTextLeft, onColor, onResize, onResizeEnd }: {
  text: string;
  color?: string;
  selected: boolean;
  /** The text is inert, so that the box can be dragged by it, until a double-click. While
   *  editing, `nodrag` gives the mouse to the field, so that text can be selected in it. */
  editing: boolean;
  setEditing: (on: boolean) => void;
  /** Select the whole text when the writing starts: a new comment. */
  selectAll?: boolean;
  onFocused?: () => void;
  onText: (text: string) => void;
  onTextLeft?: () => void;
  onColor: (color: string) => void;
  onResize?: (rect: CommentRect) => void;
  onResizeEnd: (rect: CommentRect) => void;
}) {
  const colorInput = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) return;
    // React Flow renders a freshly-added node visibility:hidden until it has
    // measured handle bounds, and a `focus()` during that pre-measure frame
    // silently no-ops (the NameInputDialog gotcha) — a single rAF isn't enough
    // because the measure can span several frames. Retry across frames until
    // the textarea is laid out AND focus actually sticks. Capped so it can't
    // spin forever.
    let cancelled = false;
    let attempts = 0;
    const tryFocus = () => {
      if (cancelled) return;
      const ta = field.current;
      if (ta && ta.offsetParent !== null) {
        ta.focus();
        if (document.activeElement === ta) {
          if (selectAll) ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length);
          onFocused?.();
          return;
        }
      }
      if (++attempts < 30) requestAnimationFrame(tryFocus);
    };
    requestAnimationFrame(tryFocus);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const rgb = channels(color);
  // A little lighter, for the border.
  const border = `rgb(${rgb.map(c => Math.min(255, Math.round(c + 25.5))).join(', ')})`;
  const rect = (p: { x: number; y: number; width: number; height: number }): CommentRect => ({ x: p.x, y: p.y, w: p.width, h: p.height });

  return (
    <div className={styles.comment} style={{ background: `rgba(${rgb.join(', ')}, 0.6)`, borderColor: border }}>
      <NodeResizer
        isVisible={selected}
        minWidth={120}
        minHeight={50}
        lineStyle={{ borderColor: border }}
        handleStyle={{ width: 6, height: 6, background: border, borderRadius: 2 }}
        onResize={onResize && ((_, p) => onResize(rect(p)))}
        onResizeEnd={(_, p) => onResizeEnd(rect(p))}
      />
      {selected && (
        <>
          <button
            className={styles.colorSwatch}
            style={{ background: color, borderColor: border }}
            title="Change comment color"
            onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
            onClick={e => { e.stopPropagation(); colorInput.current?.click(); }}
          />
          <input ref={colorInput} type="color" value={color} onChange={e => onColor(e.target.value)} className={styles.hiddenColorInput} tabIndex={-1} />
        </>
      )}
      <div className={styles.textWrap} onDoubleClick={() => setEditing(true)}>
        <textarea
          ref={field}
          className={editing ? `${styles.textArea} nodrag` : styles.textArea}
          style={editing ? undefined : { pointerEvents: 'none' }}
          value={text}
          readOnly={!editing}
          onChange={e => onText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}
          onBlur={() => { onTextLeft?.(); setEditing(false); }}
          placeholder="Add a comment..."
        />
      </div>
    </div>
  );
}
