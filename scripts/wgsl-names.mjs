// Names a WGSL shader uses outside the block that declares them. A real graphics card
// rejects such a shader ("unresolved value '_arr…'") and the model falls back to another
// engine; Node has no WebGPU, so without this the harnesses only see that a shader came out.
const TOKENS = /\/\/[^\n]*|\b(?:var(?:\s*<[^>]*>)?|let|const|fn|override|struct|alias)\s+(\w+)|\b(\w+)\s*:\s*(?=[a-z])|[{};]|\b(_\w+)\b/g;

/** Values stored as they are in a variable of another type, which a card rejects too ("cannot
 *  assign 'i32' to 'f32'"): `a = b;` and `a = b[..];`, for the generated names. */
export function wrongTypes(code) {
  const types = new Map(), bad = [];
  for (const [, name, type] of code.matchAll(/\b(?:var|let)(?:\s*<[^>]*>)?\s+(_\w+)\s*:\s*(array<\w+|\w+)/g)) types.set(name, type.replace('array<', ''));
  for (const [text, to, from] of code.matchAll(/\b(_\w+)(?:\[[^\]=]*\]|\s*:\s*\w+)?\s*=\s*(_\w+)(?:\[[^\]]*\])?;/g)) if (types.has(to) && types.has(from) && types.get(to) !== types.get(from)) bad.push(text);
  return bad;
}

/** Every generated name (they start with `_`) with no declaration in reach, each once. */
export function unresolvedNames(code) {
  const scopes = [new Set()], bad = new Set();
  let header = new Set(); // what `for (var i …` and `fn f(a: …` declare belongs to the block that follows
  // Functions and globals may be used before the line that declares them.
  for (const m of code.matchAll(/\bfn\s+(\w+)|^(?:@[^\n]*?)?(?:var(?:\s*<[^>]*>)?|const|override)\s+(\w+)/gm)) scopes[0].add(m[1] ?? m[2]);
  let inFor = 0, last = 0;
  for (const m of code.matchAll(TOKENS)) {
    const [t, declared, field, used] = m;
    if (/^\s*for\s*\($/.test(code.slice(code.lastIndexOf('\n', m.index) + 1, m.index))) inFor = 1;
    last = m.index;
    if (t === '{') { scopes.push(header); header = new Set(); inFor = 0; }
    else if (t === '}') { if (scopes.length > 1) scopes.pop(); }
    else if (declared) (inFor ? header : scopes.at(-1)).add(declared);
    else if (field) { if (scopes.length === 1) header.add(field); else scopes.at(-1).add(field); }
    else if (used && !header.has(used) && !scopes.some(s => s.has(used))) bad.add(used);
  }
  return [...bad];
}
