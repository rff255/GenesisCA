// WHAT A TEST CASE ADDS. The harnesses make thousands of cases by combining lists, and most
// of them run the same lines of the compilers again. Here the code emitted for a case becomes
// a set of features: every line, without its numbers and the names the model gives; in
// WebAssembly, every three instructions in a row. `cover` chooses the cases: one is taken only
// if it has a feature that no chosen case has.

const lines = new Map();
/** `names`: the ids of the model's attributes, variables, mappings and so on. */
export function textFeatures(prefix, text, names, out) {
  const key = names.join();
  if (!lines.has(key)) lines.set(key, { own: new RegExp(`(?<![A-Za-z0-9])(${[...names].sort((a, b) => b.length - a.length).map(n => n.replace(/\W/g, '\\$&')).join('|')})(?![A-Za-z0-9])`, 'g'), known: new Map() });
  const { own, known } = lines.get(key);
  for (const raw of text.split('\n')) {
    let line = known.get(raw);
    // A name made of the id of a node (n12, and mmn12_.. for one that a macro or a machine brought) says nothing of what the line does.
    if (line === undefined) known.set(raw, line = raw.replace(/\/\/.*$/, '').trim().replace(own, 'N').replace(/\d+/g, '0').replace(/m*n0\w*?(?=(_count|_result|_vals|_len)?\b)/g, 'I'));
    if (line) out.add(`${prefix} ${line}`);
  }
}

const rows = new Map();
/** For a real card, whose driver knows no lines and no names: every three words or signs in a
 *  row, with the type of a variable in place of its name, and the bindings as they are. */
export function shaderFeatures(prefix, text, names, out) {
  const types = new Map([...text.matchAll(/\b(?:var|let|const)(?:\s*<[^>]*>)?\s+(_\w+)\s*:\s*(array<\w+|\w+)/g)].map(([, name, type]) => [name, type]));
  const all = new Set();
  textFeatures(prefix, text.replace(/\b_\w+/g, name => types.get(name) ?? 'L'), names, all);
  for (const line of all) {
    let row = rows.get(line);
    if (!row) {
      const words = line.slice(prefix.length + 1).match(/\w+|[^\w\s]+/g) ?? [];
      rows.set(line, row = Array.from({ length: Math.max(1, words.length - 2) }, (_, i) => `${prefix} ${words.slice(i, i + 3).join(' ')}`));
    }
    for (const f of row) out.add(f);
  }
  for (const [binding] of text.matchAll(/@group\(\d+\) @binding\(\d+\).*/g)) out.add(`${prefix} ${binding}`);
}

/** Numbers behind an instruction, in LEB128; the constants of floats have a fixed size. */
const LEBS = { 0x02: 1, 0x03: 1, 0x04: 1, 0x0c: 1, 0x0d: 1, 0x10: 1, 0x11: 2, 0x20: 1, 0x21: 1, 0x22: 1, 0x23: 1, 0x24: 1, 0x3f: 1, 0x40: 1, 0x41: 1, 0x42: 1 };
for (let op = 0x28; op <= 0x3e; op++) LEBS[op] = 2;
const BYTES = { 0x43: 4, 0x44: 8 };
export function wasmFeatures(prefix, bytes, out) {
  let at = 8;
  const leb = () => { let x = 0, shift = 0, b; do { b = bytes[at++]; x += (b & 127) * 2 ** shift; shift += 7; } while (b & 128); return x; };
  while (at < bytes.length) {
    const section = bytes[at++], end = leb() + at;
    if (section !== 10) { at = end; continue; }
    for (let bodies = leb(); bodies > 0; bodies--) {
      const stop = leb() + at;
      for (let groups = leb(); groups > 0; groups--) { leb(); at++; }
      let run = 0;
      while (at < stop) {
        const op = bytes[at++];
        let more = 0;
        if (op === 0x0e) for (let n = leb() + 1; n > 0; n--) leb();
        else if (op === 0xfc) { more = leb(); for (let n = more === 10 ? 2 : more >= 8 ? 1 : 0; n > 0; n--) leb(); }
        else { for (let n = LEBS[op] ?? 0; n > 0; n--) leb(); at += BYTES[op] ?? 0; }
        run = (run * 256 + op + more) % 2 ** 24;
        out.add(`${prefix} ${run}`);
      }
    }
  }
}

/** Which of `items` ({ features }) are needed for all features, first the one that brings most. `have`: those that are there already; it is filled. */
export function cover(items, have = new Set()) {
  const chosen = [], left = items.map(item => ({ item, gain: item.features.size }));
  for (;;) {
    // A gain only shrinks: one counted anew is the best if it beats what the others had before.
    left.sort((a, b) => b.gain - a.gain);
    let best = null;
    for (const x of left) {
      if (best && x.gain <= best.gain) break;
      x.gain = 0;
      for (const f of x.item.features) if (!have.has(f)) x.gain++;
      if (!best || x.gain > best.gain) best = x;
    }
    if (!best?.gain) return chosen;
    for (const f of best.item.features) have.add(f);
    chosen.push(best.item);
    left.splice(left.indexOf(best), 1);
  }
}

/** Keeps only the cases that brought something when they came, so that thousands fit in the memory; `cover` then chooses among them. */
export function gatherer() {
  const seen = new Set(), items = [];
  return { items, add(item) { const before = seen.size; for (const f of item.features) seen.add(f); if (seen.size > before) items.push(item); } };
}
