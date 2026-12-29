// RUNS A COMPUTE SHADER OF THIS PROJECT WITHOUT A GRAPHICS CARD.
//
// The WebGPU compilers emit text that Node cannot run, so a harness could only look for
// words in it. The part of WGSL they use is close enough to JavaScript to be rewritten line
// by line; then a rule can be compared by VALUE on all three engines. It is a translation
// for tests, not WGSL: it does not check types, and it says nothing about what a driver
// accepts. For that, the same models run on a real card (state-machine-gpu-page.mjs).
//
// What it does not know it refuses (a name it cannot find is a ReferenceError, which is
// also how a value declared in the wrong block shows). Whole numbers stay exact; a decimal
// is rounded to f32 where the shader names a type. With `rough` EVERY step is rounded, and a
// division or a root may be a little off, as WGSL allows a card: use it where a border counts.
import ts from 'typescript';

const word = new DataView(new ArrayBuffer(4));
const HELPERS = {
  i32: x => Math.trunc(Number(x)) | 0, u32: x => Math.trunc(Number(x)) >>> 0, f32: x => Math.fround(Number(x)), bool: x => !!x,
  bits_i32: x => { word.setInt32(0, x); return x | 0; }, bits_u32: x => x >>> 0,
  bitsToFloat: x => { word.setUint32(0, x >>> 0); return word.getFloat32(0); },
  floatToBits: x => { word.setFloat32(0, x); return word.getUint32(0); },
  select: (no, yes, test) => (test ? yes : no), clamp: (x, low, high) => Math.min(Math.max(x, low), high),
  round: x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; }, // to even
  addTo: (list, i, by) => { const old = list[i]; list[i] += by; return old; },
  orTo: (list, i, by) => { const old = list[i]; list[i] |= by; return old; }, andTo: (list, i, by) => { const old = list[i]; list[i] &= by; return old; },
  swapIf: (list, i, was, now) => { const old_value = list[i], exchanged = old_value === was; if (exchanged) list[i] = now; return { old_value, exchanged }; },
  pow: (x, y) => (x < 0 || (x === 0 && y === 0) ? NaN : Math.pow(x, y)), // as a card gives it; WGSL leaves it open
  fract: x => x - Math.floor(x), copy: x => (ArrayBuffer.isView(x) ? x.slice() : x),
  ...Object.fromEntries(['abs', 'min', 'max', 'floor', 'ceil', 'trunc', 'sqrt', 'sin', 'cos', 'tan', 'tanh', 'exp', 'log', 'atan2', 'sign'].map(f => [f, Math[f]])),
};

const whole = Number.isInteger, F = Math.fround;
/** 2 units in the last place up or down, by chance but always the same for the same numbers. */
const off = (x, a, b) => {
  word.setFloat32(0, x); if (x === 0 || !Number.isFinite(x)) return x;
  const bits = word.getInt32(0), by = ((Math.imul(Math.floor(Math.abs(a) * 1000), 31) + Math.floor(Math.abs(b) * 1000)) >>> 0) % 5 - 2;
  word.setInt32(0, bits + by); return word.getFloat32(0);
};
const ROUGH = {
  _add: (a, b) => (whole(a) && whole(b) ? a + b : F(F(a) + F(b))), _sub: (a, b) => (whole(a) && whole(b) ? a - b : F(F(a) - F(b))), _mul: (a, b) => (whole(a) && whole(b) ? a * b : F(F(a) * F(b))),
  _div: (a, b) => off(F(F(a) / F(b)), a, b), sqrt: x => off(F(Math.sqrt(F(x))), x, 0),
};
const STEPS = { '+': '_add', '-': '_sub', '*': '_mul', '/': '_div' };
/** The same JavaScript with a function in place of every + - * /. A division between whole numbers (inside Math.trunc) stays. */
function inSteps(js) {
  const file = ts.createSourceFile('shader.js', js, ts.ScriptTarget.Latest, true);
  const text = (n, exact) => {
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.getText(), [a, b] = [text(n.left), text(n.right)];
      if (STEPS[op] && !(exact && op === '/')) return `${STEPS[op]}(${a}, ${b})`;
      if (STEPS[op[0]] && op[1] === '=') return ts.isIdentifier(n.left) ? `${a} = ${STEPS[op[0]]}(${a}, ${b})` : `${a} ${op} ${b}`;
      return `${a} ${op} ${b}`;
    }
    const trunc = ts.isCallExpression(n) && n.expression.getText() === 'Math.trunc';
    let out = '', at = n.getStart();
    ts.forEachChild(n, c => { out += js.slice(at, c.getStart()) + text(c, trunc || (exact && ts.isParenthesizedExpression(n))); at = c.end; });
    return out + js.slice(at, n.end);
  };
  return text(file);
}

/** `entry` of `shader` as a JavaScript function of its buffers, `gid.x` and `gid.y`. `buffers`:
 *  every binding by name; a `u32` buffer holds the bits, an `f32` one the numbers, and a single
 *  atomic is a list of one. `groups`: into how many workgroups the work is divided. A shader
 *  whose workgroup shares a list and waits for itself (`workgroupBarrier`) answers with a
 *  generator that stops at every barrier: run all of the group to one before going on. */
export function shaderOnCpu(shader, entry, buffers, groups = { x: 1, y: 1, z: 1 }, rough = false) {
  const isDecimal = name => new RegExp(`\\b${name}: f32\\b`).test(shader);
  const zero = type => {
    const list = /^array<(\w+), *(\d+)u?>$/.exec(type);
    return list ? `new ${{ i32: 'Int32Array', u32: 'Uint32Array', f32: 'Float32Array' }[list[1]]}(${list[2]})` : type === 'bool' ? 'false' : '0';
  };
  const js = shader.replace(/\/\/[^\n]*/g, '')
    .replace(/&(\w+)(?=[,)])/g, '&$1[0]')
    .replace(/&(\w+)\.(\w+)(?=[,)])/g, "&$1['$2']") // an atomic field of a struct
    // The random numbers: whole numbers without a sign, from which every product keeps its
    // lowest 32 bits. In JavaScript's own numbers they would be rounded.
    .replace(/\bfn \w+\(\w+: u32\) -> u32 \{[^}]*\}/g, f => f.replace(/ >> /g, ' >>> ')
      .replace(/= ([^;]*) \* (\d+)u([^;]*);/g, '= u32(Math.imul($1, $2)$3);').replace(/return ([^;]*);/g, 'return u32($1);'))
    .replace(/struct \w+ \{[^}]*\};?/g, '')
    .replace(/@group\(\d+\) @binding\(\d+\) var<[^;]*;/g, '')
    .replace(/@compute @workgroup_size\([^)]*\)/g, '')
    .replace(/\bvar<workgroup> (\w+) *: ([^;]+);/g, (_, name, type) => `const ${name} = ${zero(type.trim())};`)
    .replace(/\bworkgroupBarrier\(\);/g, 'yield;')
    .replace(/@builtin\(\w+\) /g, '')
    .replace(/\bfn (\w+)\(([^)]*)\)\s*(?:-> [\w<>, ]+)?\s*\{/g, (_, name, list) => `function${name === entry && shader.includes('workgroupBarrier') ? '*' : ''} ${name}(${list.replace(/:\s*(?:vec\d<\w+>|\w+)/g, '')}) {`)
    .replace(/\b(\d+)u\b/g, '$1').replace(/\b(0x[\da-fA-F]+)u\b/g, '$1')
    .replace(/\bloop \{/g, 'while (true) {')
    .replace(/bitcast<([iu]32)>\((\w+)\)/g, (same, _, name) => (isDecimal(name) ? `floatToBits(${name})` : same))
    .replace(/bitcast<u32>\((\()(\w+)(?= [-+] )/g, (same, open, name) => (isDecimal(name) ? `floatToBits(${open}${name}` : same))
    .replace(/bitcast<f32>\(/g, 'bitsToFloat(').replace(/bitcast<u32>\((?=f32\(|select\(0\.0, )/g, 'floatToBits(').replace(/bitcast<(\w+)>\(/g, 'bits_$1(')
    .replace(/\batomicStore\(&(\w+\[[^;]*?\]), /g, '($1 = ').replace(/\batomicLoad\(&/g, '(')
    .replace(/\batomicAdd\(&(\w+)\[([^;]*?)\], /g, 'addTo($1, $2, ').replace(/\batomic(Or|And)\(&(\w+)\[([^;]*?)\], /g, (_, op, list, i) => `${op.toLowerCase()}To(${list}, ${i}, `)
    .replace(/\batomicCompareExchangeWeak\(&(\w+)\[([^;]*?)\], /g, 'swapIf($1, $2, ')
    .replace(/\b(?:let|var(?:<function>)?) (\w+)(?: ?: ([\w<>, ]+?))? = ([^;]*);/g, (_, name, type, value) => `let ${name} = ${type === 'f32' ? `f32(${value})` : type === 'i32' || type === 'u32' ? `Math.trunc(${value})` : value};`) // / between whole numbers drops the rest
    // An array is copied where it is assigned. Where it is declared (`var b = a;`) it should be too, but cards were seen that then
    // read `a`, so here it stays the same one.
    .replace(/^(\s*\w+) = (\w+);/gm, '$1 = copy($2);')
    .replace(/\bvar(?:<function>)? (\w+): ([^;=]+);/g, (_, name, type) => `let ${name} = ${zero(type.trim())};`);
  const helpers = rough ? { ...HELPERS, ...ROUGH } : HELPERS;
  const run = new Function(...Object.keys(helpers), ...Object.keys(buffers), `${rough ? inSteps(js) : js}\nreturn ${entry};`)(...Object.values(helpers), ...Object.values(buffers));
  return (x, y = 0) => run({ x, y, z: 0 }, groups);
}
