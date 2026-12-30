import { useEffect, useRef } from 'react';

/**
 * DRAGGING A NUMBER FIELD, as in Blender: hold the left button on it and move sideways. A press
 * that does not move is a click, which opens the field for typing. The two number fields of
 * InlineWidgets.tsx use this, and so every number field of the app.
 */

export interface DragLimits {
  min?: number;
  max?: number;
  /** The value moves in whole steps from where it was. Without one, decimals get a step that
   *  suits the range, or the size of the number. */
  step?: number;
  integer?: boolean;
}

/** Less than this many pixels is a click. */
const THRESHOLD = 3;
/** A range is crossed in this many pixels, unless its steps are too many for that. */
const ACROSS = 200;
/** Large numbers grow by the factor e in this many pixels. */
const E_FOLD = 100;
/** While Shift is held. */
const FINE = 0.1;

const decimals = (n: number): number => {
  const [digits = '', exponent = '0'] = String(n).split('e');
  return Math.max(0, (digits.split('.')[1]?.length ?? 0) - Number(exponent));
};

/**
 * One drag from `start`. Give it each move in pixels, get the value.
 *
 * Even near zero, and faster the larger the number is, so that one gesture reaches both 3 and
 * 3000. A small range is crossed evenly. It stops at a limit and comes back from there at once.
 * The way back is the way there: the pointer where it started means the value it started with.
 */
export function dragFrom(start: number, { min = -Infinity, max = Infinity, step, integer }: DragLimits): (px: number, fine?: boolean) => number {
  const range = max - min, bounded = Number.isFinite(range) && range > 0;
  const fixed = step ?? (integer ? 1 : undefined);
  const size = start ? 10 ** Math.floor(Math.log10(Math.abs(start))) : 1;
  // Below `even`, one pixel is `even / E_FOLD`.
  let even = fixed ? fixed * (E_FOLD / 5) : size;
  let perPixel = even / E_FOLD;
  if (bounded && (!fixed || range / ACROSS <= perPixel)) { perPixel = range / ACROSS; even = Infinity; }
  const grid = fixed ?? 10 ** Math.floor(Math.log10(perPixel) + 1e-9);

  const toPixels = (v: number): number => (Math.abs(v) <= even ? v / perPixel : Math.sign(v) * (E_FOLD + E_FOLD * Math.log(Math.abs(v) / even)));
  const toValue = (p: number): number => (Math.abs(p) * perPixel <= even ? p * perPixel : Math.sign(p) * even * Math.exp(Math.abs(p) / E_FOLD - 1));
  const limit = (v: number): number => Math.min(max, Math.max(min, v));

  const first = toPixels(limit(start)), low = toPixels(min), high = toPixels(max);
  let at = first;
  return (px, fine = false) => {
    at = Math.min(high, Math.max(low, at + px * (fine ? FINE : 1)));
    if (Math.abs(at - first) < 1e-9) return limit(start);
    if (at === low) return min;
    if (at === high) return max;
    const unit = !fixed && fine ? grid * FINE : grid, from = fixed ? start : 0;
    const v = from + Math.round((toValue(at) - from) / unit) * unit;
    const tidy = Number(v.toFixed(Math.min(100, Math.max(decimals(unit), decimals(from)))));
    return limit(integer ? Math.round(tidy) : tidy) + 0;   // + 0: never "-0"
  };
}

/** Takes back the drag that is going on. */
let cancelDrag: (() => void) | null = null;
// Here for good and not for each drag: an open dialog listens for Escape too, and the one that
// came first is asked first.
if (typeof window !== 'undefined') window.addEventListener('keydown', e => {
  if (!cancelDrag || e.key !== 'Escape') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  cancelDrag();
}, true);

interface DragField extends DragLimits {
  disabled?: boolean;
  /** Commit while dragging, not once at the end. Only where a change is cheap. */
  live?: boolean;
  /** Show a value that is not committed; null: the committed one again. */
  show: (n: number | null) => void;
  commit: (n: number) => void;
}

/** Put the result on the `<input>`. `className` is for React Flow: neither the node, nor the
 *  canvas, nor a selection with Shift takes the gesture. */
export function useNumberDrag(field: DragField) {
  const latest = useRef(field);
  latest.current = field;
  const press = useRef<{ x: number; start: string; now: number; move?: (px: number, fine?: boolean) => number } | null>(null);
  const cancel = useRef(() => {
    const p = press.current;
    press.current = null;
    cancelDrag = null;
    if (!p?.move) return;
    if (latest.current.live && p.start !== '' && p.now !== Number(p.start)) latest.current.commit(Number(p.start));
    latest.current.show(null);
  }).current;
  useEffect(() => () => { if (cancelDrag === cancel) cancelDrag = null; }, [cancel]);

  return {
    className: 'nodrag nopan nokey',
    'data-number-drag': true,
    onPointerDown: (e: React.PointerEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      // Open for typing: the mouse selects text there. A finger scrolls the panel.
      if (e.button !== 0 || e.pointerType === 'touch' || field.disabled || document.activeElement === el) return;
      press.current = { x: e.clientX, start: el.value, now: NaN };
      try { el.setPointerCapture(e.pointerId); } catch { /* not a real pointer */ }
    },
    onMouseDown: (e: React.MouseEvent<HTMLInputElement>) => {
      if (!press.current) return;
      e.preventDefault();   // or the field opens, and text is selected, before it is known what this is
      (document.activeElement as HTMLElement | null)?.blur?.();   // a value typed elsewhere counts now
    },
    onPointerMove: (e: React.PointerEvent<HTMLInputElement>) => {
      const p = press.current, f = latest.current;
      if (!p) return;
      if (!p.move) {
        if (Math.abs(e.clientX - p.x) < THRESHOLD) return;
        p.start = e.currentTarget.value;
        p.now = p.start === '' ? NaN : Number(p.start);
        p.move = dragFrom(Number(p.start) || 0, f);
        cancelDrag = cancel;
        p.x = e.clientX;
        return;
      }
      const n = p.move(e.clientX - p.x, e.shiftKey);
      p.x = e.clientX;
      if (n === p.now) return;
      p.now = n;
      f.show(n);
      if (f.live) f.commit(n);
    },
    onPointerUp: (e: React.PointerEvent<HTMLInputElement>) => {
      const p = press.current;
      press.current = null;
      if (cancelDrag === cancel) cancelDrag = null;
      if (!p) return;
      if (!p.move) { e.currentTarget.focus(); e.currentTarget.select(); return; }
      if (latest.current.live || Number.isNaN(p.now)) return;
      if (p.start !== '' && p.now === Number(p.start)) latest.current.show(null);
      else latest.current.commit(p.now);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
  };
}
