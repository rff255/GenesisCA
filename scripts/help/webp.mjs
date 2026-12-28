// Animated WebP from single frames. `sharp` compresses each picture; the file around them is
// put together here, so that a frame holds only the part that changed. A clip of a pointer
// moving over a still window is then a few KB per second.
import sharp from 'sharp';

const le = (n, bytes) => { const b = Buffer.alloc(bytes); b.writeUIntLE(n, 0, bytes); return b; };
const chunk = (id, data) => Buffer.concat([Buffer.from(id), le(data.length, 4), data, Buffer.alloc(data.length & 1)]);
const raw = { channels: 3 };

/** Text stays sharp without loss; a shaded picture is smaller with a little loss. */
export async function encode(data, width, height) {
  const img = () => sharp(data, { raw: { ...raw, width, height } });
  const [exact, lossy] = await Promise.all([
    img().webp({ lossless: true, effort: 5 }).toBuffer(),
    img().webp({ quality: 84, effort: 5, smartSubsample: true }).toBuffer(),
  ]);
  return exact.length <= lossy.length * 1.25 ? exact : lossy;
}

export const pixels = async png => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};

/** The part of the picture that is different, on even places as the format wants. */
function changed(a, b, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 3;
    if (a.compare(b, row, row + w * 3, row, row + w * 3) === 0) continue;
    if (y < y0) y0 = y;
    y1 = y;
    for (let x = 0; x < w; x++) {
      const i = row + x * 3;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    }
  }
  if (x1 < 0) return null;
  x0 &= ~1; y0 &= ~1;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const cut = (d, w, r) => {
  const out = Buffer.alloc(r.w * r.h * 3);
  for (let y = 0; y < r.h; y++) d.copy(out, y * r.w * 3, ((r.y + y) * w + r.x) * 3, ((r.y + y) * w + r.x + r.w) * 3);
  return out;
};

/** Only the pixels that changed, the others see-through: what stands still inside the part costs nothing. */
async function onlyChanged(before, now, w, r) {
  const out = Buffer.alloc(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const i = ((r.y + y) * w + r.x + x) * 3, o = (y * r.w + x) * 4;
    if (before[i] === now[i] && before[i + 1] === now[i + 1] && before[i + 2] === now[i + 2]) continue;
    out[o] = now[i]; out[o + 1] = now[i + 1]; out[o + 2] = now[i + 2]; out[o + 3] = 255;
  }
  return sharp(out, { raw: { channels: 4, width: r.w, height: r.h } }).webp({ lossless: true, effort: 4 }).toBuffer();
}

/** `frames`: [{ data, ms }], all of one size, raw RGB. */
export async function animate(frames, w, h) {
  const parts = [];
  let shown = null;
  for (const f of frames) {
    const r = shown ? changed(shown, f.data, w, h) : { x: 0, y: 0, w, h };
    if (!r) { parts[parts.length - 1].ms += f.ms; continue; }
    parts.push({ r, ms: f.ms, now: f.data, before: shown });
    shown = f.data;
  }
  const body = [];
  for (const p of parts) {
    const [whole, part] = await Promise.all([encode(cut(p.now, w, p.r), p.r.w, p.r.h), p.before && onlyChanged(p.before, p.now, w, p.r)]);
    const file = part && part.length < whole.length ? part : whole;
    // The picture itself, without the header of the single file and without what is optional.
    let image = null;
    for (let o = 12; o < file.length;) {
      const id = file.toString('latin1', o, o + 4), size = file.readUInt32LE(o + 4), end = o + 8 + size + (size & 1);
      if (id === 'VP8 ' || id === 'VP8L') image = file.subarray(o, end);
      o = end;
    }
    body.push(chunk('ANMF', Buffer.concat([
      le(p.r.x / 2, 3), le(p.r.y / 2, 3), le(p.r.w - 1, 3), le(p.r.h - 1, 3), le(p.ms, 3), Buffer.from([file === part ? 0 : 2]), image, // 0: see-through pixels keep what is there
    ])));
  }
  const all = Buffer.concat([
    Buffer.from('WEBP'),
    chunk('VP8X', Buffer.concat([Buffer.from([0x12, 0, 0, 0]), le(w - 1, 3), le(h - 1, 3)])),
    chunk('ANIM', Buffer.from([0, 0, 0, 255, 0, 0])),
    ...body,
  ]);
  return Buffer.concat([Buffer.from('RIFF'), le(all.length, 4), all]);
}
