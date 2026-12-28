import { useEffect, useRef, useState } from 'react';
import { ThumbMedia } from '../components/ThumbMedia';
import styles from './ModelsLibrary.module.css';

/** A card must stay in view this long before its animation loads: scrolling past
 *  would otherwise fetch all of them (~19 MB). */
const PLAY_DELAY_MS = 300;

/** The person, or their connection, asked for less: the cards keep their stills. */
function animationsUnwanted(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches || connection?.saveData === true;
}

interface CardPictureProps {
  /** The small still. Absent for a WebM clip, whose first frame stands in for it. */
  still?: string;
  /** The model's thumbnail: an animation, a picture or a clip. */
  thumbnail: string;
  /** Show it whole; otherwise it fills the area and is cropped. */
  whole?: boolean;
  /** Colour of the ground around a whole picture. */
  fill?: string;
  /** The still (or clip) did not load. */
  onFail: () => void;
}

/**
 * The picture of a Library card. The still shows first; while the card is in view
 * its animation plays over it, and goes away with the card, so only what is on
 * screen is loaded, decoded and kept in memory.
 */
export function CardPicture({ still, thumbnail, whole, fill, onFail }: CardPictureProps) {
  const root = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  /** Set once the animation can be drawn; 'cells' = it is enlarged. */
  const [shown, setShown] = useState<'' | 'smooth' | 'cells'>('');
  const animated = !still || /\.(gif|webp|webm)$/i.test(thumbnail); // a WebP may be

  useEffect(() => {
    const el = root.current;
    if (!el || !animated || animationsUnwanted()) return;
    let timer: number | undefined;
    const seen = new IntersectionObserver(entries => {
      const now = entries[entries.length - 1];
      window.clearTimeout(timer);
      if (!now?.isIntersecting) { setPlaying(false); setShown(''); return; }
      timer = window.setTimeout(() => setPlaying(true), PLAY_DELAY_MS);
    });
    seen.observe(el);
    return () => { window.clearTimeout(timer); seen.disconnect(); };
  }, [animated]);

  const media = `${styles.cardPicMedia} ${whole ? styles.cardPicWhole : ''}`;
  return (
    <div ref={root} className={styles.cardPic} style={fill ? { background: fill } : undefined}>
      {still
        ? <img src={still} alt="" className={`${media} ${shown ? styles.cardPicHidden : ''}`} loading="lazy" decoding="async" draggable={false} onError={onFail} />
        : <ThumbMedia src={thumbnail} className={media} playing={playing} />}
      {still && playing && (
        <img
          src={thumbnail}
          alt=""
          className={`${media} ${styles.cardPicLoop} ${shown ? '' : styles.cardPicHidden} ${shown === 'cells' ? styles.cardPicCells : ''}`}
          decoding="async"
          draggable={false}
          // A small board is enlarged: with sharp cells, as in its still.
          onLoad={e => {
            const { naturalWidth: w, naturalHeight: h, clientWidth: cw, clientHeight: ch } = e.currentTarget;
            const scale = whole ? Math.min(cw / w, ch / h) : Math.max(cw / w, ch / h);
            setShown(scale > 1 ? 'cells' : 'smooth');
          }}
          onError={() => setPlaying(false)}
        />
      )}
    </div>
  );
}
