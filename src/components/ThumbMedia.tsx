import type { CSSProperties } from 'react';
import { isVideoThumbnail } from '../model/thumbnail';

interface ThumbMediaProps {
  /** Data URL (embedded thumbnail) or sidecar URL (Models Library). */
  src: string;
  alt?: string;
  className?: string;
  style?: CSSProperties;
  /** `false` ⇒ a clip loads its first frame only and does not play (a Library
   *  card: dozens are on screen at once). Has no effect on an image. */
  playing?: boolean;
}

/**
 * Renders a model thumbnail — a still image via `<img>`, a WebM clip via a
 * silently auto-looping `<video>`. ONE component so the branch can't drift
 * between the render sites (Info panel preview, Models Library preview panel and
 * cards, standalone viewer About panel); the caller's `className`/`style`
 * apply identically to both elements, so sizing/fit rules are shared.
 *
 * The video is `muted` + `playsInline` (both REQUIRED for autoplay to be
 * allowed without a user gesture), `loop`, and `preload="auto"` so a short clip
 * starts immediately in a hover popover. `controls` is deliberately absent — a
 * thumbnail is decoration, not a player.
 */
export function ThumbMedia({ src, alt = '', className, style, playing = true }: ThumbMediaProps) {
  if (isVideoThumbnail(src)) {
    return (
      <video
        src={src}
        className={className}
        style={style}
        autoPlay={playing}
        loop
        muted
        playsInline
        preload={playing ? 'auto' : 'metadata'}
        aria-label={alt || undefined}
      />
    );
  }
  return <img src={src} alt={alt} className={className} style={style} />;
}
