/**
 * BOOLEAN-expression parser for the Logical Expression node, and with it for the
 * formula of an arrow in a state diagram, which IS that node.
 *
 * The logic sibling of `parser.ts` (the math Expression node): a tokenizer +
 * recursive-descent parser producing a small target-agnostic AST that all six
 * emit surfaces (JS / WASM / WebGPU × cell + agent) walk through their own
 * emitter (`emitLogicJS` / `emitLogicWasm` / `emitLogicWgsl`).
 *
 * THE BOUNDARY BETWEEN THE TWO GRAMMARS IS **THE RESULT**: this one answers yes
 * or no, the math one gives a number. What stands on either side of a comparison
 * is a CALCULATION, and that is the math grammar's own tree (`ExprAst`), emitted
 * by the math emitters: the same functions, the same rules (`x / 0` is 0), one
 * source of truth. (Until 2026-12-28 there was no arithmetic here; an arrow then
 * needed a graph for `blue > red + waste`.) Two things differ from the math
 * node's text: `^` is XOR here, a power is `pow(x, 2)`; and there are no
 * constants `pi` / `e`.
 *
 * No dependencies, no `eval` / `new Function`. Imports nothing from the compiler
 * or the node layer (only the math grammar's tree and tables), so it is safe
 * to import from the modeler UI (nodeValidation, CaNode, the node definition) as
 * well as from the five compilers.
 *
 * Grammar:
 *   expr    := xorExpr ('OR' xorExpr)*          -- loosest
 *   xorExpr := andExpr ('XOR' andExpr)*
 *   andExpr := unary ('AND' unary)*
 *   unary   := 'NOT' unary | cmp
 *   cmp     := sum CMPOP sum | primary          -- NON-associative (no chaining)
 *   primary := 'true' | 'false' | '1' | '0' | NAME | '(' expr ')'
 *   sum     := term (('+' | '-') term)*
 *   term    := sign (('*' | '/' | '%') sign)*
 *   sign    := ('-' | '+') sign | atom
 *   atom    := NUMBER | NAME | FUNCTION '(' sum (',' sum)* ')' | '(' sum ')'
 *
 * Precedence: * / % > + - > CMP > NOT > AND > XOR > OR — Python's rule, so
 * `NOT a > b` is `NOT (a > b)` and `a > b + 2 AND c < 3` needs no parentheses.
 * All binary operators are left-associative; comparisons do NOT chain
 * (`a < b < c` is a parse error naming the fix, never a silent `(a < b) < c`).
 *
 * Word operators are case-insensitive (`and` ≡ `AND`), as are the literals
 * (`true` ≡ `TRUE`). Symbol forms: `!` = NOT, `&&` (or `&`) = AND, `^` = XOR,
 * `||` (or `|`) = OR. Comparison operators are `<` `<=` `>` `>=` `==` `!=`, with
 * a bare `=` accepted as an alias for `==` (there is no assignment in this
 * grammar, so nothing for it to be confused with).
 *
 * A NAME is dual-role: bare it is TRUTHY-tested (`alive`), in a calculation or a
 * comparison it is the raw number (`energy > 3`). A NAME is a FUNCTION only with
 * a `(` right after it, so an input called `max` keeps working beside `max(a, b)`.
 * Of the NUMBERS only `0` / `1` may also stand as a boolean literal; any other
 * number, and any calculation, has to be compared. `true` / `false` are booleans
 * only — compare against `1` / `0` instead.
 */

import type { NodeConfig } from '../../types';
import type { ExprAst, ExprFn } from './parser';
import { constantOf, FN_ARITY, RESERVED as FUNCTIONS, VISIBLE_PORT_IDS, MAX_VISIBLE, clampVisibleCount } from './parser';

// Re-exported so a consumer of the logic node only needs this one module.
export { VISIBLE_PORT_IDS, MAX_VISIBLE, clampVisibleCount };

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

export type LogicOp = 'and' | 'xor' | 'or';

/** The six comparison operators, in their CANONICAL spelling (`=` folds to
 *  `==`). Every emitter maps these to its own target's operator. */
export type CmpOp = '<' | '<=' | '>' | '>=' | '==' | '!=';

/**
 * A comparison OPERAND: the math grammar's own tree. In it a `var` is the raw
 * number, while a `var` of the `LogicAst` is truthy-tested; the two never stand in
 * the same place, so an emitter always knows which reading it has.
 * A negative number is folded into the constant: `neg` never stands over a `num`.
 */
export type LogicNumAst = ExprAst;

export type LogicAst =
  | { kind: 'lit'; value: boolean }
  | { kind: 'var'; portId: string }
  | { kind: 'not'; operand: LogicAst }
  | { kind: 'bin'; op: LogicOp; left: LogicAst; right: LogicAst }
  | { kind: 'cmp'; op: CmpOp; left: LogicNumAst; right: LogicNumAst };

/** Words that may not be used as a variable / port name: the operators and the
 *  literals. Compared lower-cased, since both are case-insensitive.
 *
 *  Comparing and calculating add NO entry here — their operators are SYMBOLS, and
 *  a function's name counts as one only before a `(` — so no existing port name
 *  can have been invalidated by them. */
export const RESERVED_LOGIC: ReadonlySet<string> = new Set<string>([
  'not', 'and', 'xor', 'or', 'true', 'false',
]);

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ---------------------------------------------------------------------------
// Variable map — user-facing names → port ids
// ---------------------------------------------------------------------------

export interface LogicVarMapResult {
  /** user-facing variable name → port id (one of VISIBLE_PORT_IDS). */
  map: Map<string, string>;
  /** Human-readable problems (invalid / duplicate / reserved names). */
  errors: string[];
}

/**
 * Build the name→portId map for a Logical Expression node from its config. Each
 * visible port's name is `config['_varName_' + portId]` (trimmed) or, if blank,
 * the port id itself — so a fresh node already works with `a AND b`.
 *
 * Mirrors the math node's `buildVarMap`, with its own reserved set: the logic
 * grammar reserves the operator words + literals rather than the function names.
 */
export function buildLogicVarMap(
  config: NodeConfig | undefined,
  visibleCount: number,
): LogicVarMapResult {
  const cfg = config ?? {};
  const map = new Map<string, string>();
  const errors: string[] = [];
  const n = clampVisibleCount(visibleCount);
  for (let i = 0; i < n; i++) {
    const portId = VISIBLE_PORT_IDS[i]!;
    const raw = cfg[`_varName_${portId}`];
    const name = (typeof raw === 'string' && raw.trim()) ? raw.trim() : portId;
    if (!IDENT_RE.test(name)) {
      errors.push(`Invalid variable name "${name}" on port ${portId.toUpperCase()}`);
      continue;
    }
    if (RESERVED_LOGIC.has(name.toLowerCase())) {
      errors.push(`Variable name "${name}" is reserved (it is an operator or a literal)`);
      continue;
    }
    if (map.has(name)) {
      errors.push(`Duplicate variable name "${name}"`);
      continue;
    }
    map.set(name, portId);
  }
  return { map, errors };
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokType = 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof';

interface Token {
  type: TokType;
  /** For an `op` token this is the CANONICAL form: a word operator
   *  ('not'/'and'/'xor'/'or'), a comparison operator (`CmpOp`), or one of
   *  + - * / %. */
  value: string;
  /** The text the user actually wrote (for error messages). */
  text: string;
  pos: number;
}

const CMP_OPS: ReadonlySet<string> = new Set<string>(['<', '<=', '>', '>=', '==', '!=']);
const isCmpTok = (t: Token): boolean => t.type === 'op' && CMP_OPS.has(t.value);
const isOp = (t: Token, ...ops: string[]): boolean => t.type === 'op' && ops.includes(t.value);
const isCalcTok = (t: Token): boolean => isOp(t, '+', '-', '*', '/', '%');

class LogicParseError extends Error {
  constructor(message: string, public readonly pos: number) {
    super(message);
    this.name = 'LogicParseError';
  }
}

/** `dx ^ 2 < 9` would otherwise be read as `dx XOR (2 < 9)`, without a word. */
const powerError = (t: Token): LogicParseError => new LogicParseError('"^" means XOR here — write a power as pow(x, 2)', t.pos);

function isDigit(c: string): boolean { return c >= '0' && c <= '9'; }
function isIdentStart(c: string): boolean {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_';
}
function isIdentPart(c: string): boolean { return isIdentStart(c) || isDigit(c); }

/** Word operators, lower-cased. Anything else that looks like an identifier is a
 *  variable or a literal. */
const WORD_OPS: Record<string, string> = { not: 'not', and: 'and', xor: 'xor', or: 'or' };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    const start = i;

    // Numbers. A plain decimal (`2`, `0.5`); no exponent form (`e` is an
    // identifier character, so `1e3` would read as `1` followed by a variable
    // `e3`). Whether the value is legal HERE is decided at parse time, not
    // here: `2` is a fine comparison operand and only a bad BOOLEAN, so the
    // "not a boolean" error belongs at the point of use.
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      let j = i;
      while (j < n && (isDigit(src[j]!) || src[j] === '.')) j++;
      const text = src.slice(i, j);
      if (!Number.isFinite(Number(text))) {
        throw new LogicParseError(`"${text}" is not a valid number`, start);
      }
      tokens.push({ type: 'num', value: text, text, pos: start });
      i = j;
      continue;
    }

    if (isIdentStart(c)) {
      let j = i;
      while (j < n && isIdentPart(src[j]!)) j++;
      const text = src.slice(i, j);
      const word = WORD_OPS[text.toLowerCase()];
      tokens.push(word
        ? { type: 'op', value: word, text, pos: start }
        : { type: 'ident', value: text, text, pos: start });
      i = j;
      continue;
    }

    // Symbol operators. `&&`/`||` are the canonical forms; the single-character
    // `&`/`|` are accepted as aliases — this grammar has no bitwise operator, so
    // there is nothing for them to be confused with. Likewise a bare `=` is an
    // alias for `==`: there is no assignment here.
    // `!=` MUST be tested before the bare `!` (NOT), and `<=`/`>=` before their
    // single-character forms.
    if (c === '!') {
      if (src[i + 1] === '=') { tokens.push({ type: 'op', value: '!=', text: '!=', pos: start }); i += 2; continue; }
      tokens.push({ type: 'op', value: 'not', text: '!', pos: start }); i++; continue;
    }
    if (c === '<' || c === '>') {
      const two = src[i + 1] === '=';
      const v = two ? `${c}=` : c;
      tokens.push({ type: 'op', value: v, text: v, pos: start });
      i += two ? 2 : 1;
      continue;
    }
    if (c === '=') {
      const two = src[i + 1] === '=';
      tokens.push({ type: 'op', value: '==', text: two ? '==' : '=', pos: start });
      i += two ? 2 : 1;
      continue;
    }
    if ('+-*/%'.includes(c)) { tokens.push({ type: 'op', value: c, text: c, pos: start }); i++; continue; }
    if (c === ',') { tokens.push({ type: 'comma', value: c, text: c, pos: start }); i++; continue; }
    if (c === '^') { tokens.push({ type: 'op', value: 'xor', text: '^', pos: start }); i++; continue; }
    if (c === '&') {
      const two = src[i + 1] === '&';
      tokens.push({ type: 'op', value: 'and', text: two ? '&&' : '&', pos: start });
      i += two ? 2 : 1;
      continue;
    }
    if (c === '|') {
      const two = src[i + 1] === '|';
      tokens.push({ type: 'op', value: 'or', text: two ? '||' : '|', pos: start });
      i += two ? 2 : 1;
      continue;
    }
    if (c === '(') { tokens.push({ type: 'lparen', value: c, text: c, pos: start }); i++; continue; }
    if (c === ')') { tokens.push({ type: 'rparen', value: c, text: c, pos: start }); i++; continue; }

    throw new LogicParseError(`Unexpected character "${c}"`, start);
  }
  tokens.push({ type: 'eof', value: '', text: '', pos: n });
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser (recursive descent — one level per precedence tier)
// ---------------------------------------------------------------------------

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[], private readonly varMap: Map<string, string>) {}

  private peek(): Token { return this.tokens[this.pos]!; }
  private next(): Token { return this.tokens[this.pos++]!; }

  parse(): LogicAst {
    const expr = this.parseOr();
    const t = this.peek();
    if (t.type !== 'eof') throw new LogicParseError(`Unexpected "${t.text}"`, t.pos);
    return expr;
  }

  /** One left-associative binary tier. */
  private parseBinary(op: LogicOp, nextTier: () => LogicAst): LogicAst {
    let left = nextTier();
    for (;;) {
      const t = this.peek();
      if (t.type !== 'op' || t.value !== op) break;
      this.next();
      if (t.text === '^' && this.peek().type === 'num' && Number(this.peek().text) > 1) throw powerError(t);
      left = { kind: 'bin', op, left, right: nextTier() };
    }
    return left;
  }

  private parseOr(): LogicAst { return this.parseBinary('or', () => this.parseXor()); }
  private parseXor(): LogicAst { return this.parseBinary('xor', () => this.parseAnd()); }
  private parseAnd(): LogicAst { return this.parseBinary('and', () => this.parseUnary()); }

  private parseUnary(): LogicAst {
    const t = this.peek();
    if (t.type === 'op' && t.value === 'not') {
      this.next();
      return { kind: 'not', operand: this.parseUnary() };
    }
    return this.parseCmp();
  }

  /**
   * The COMPARISON tier — tighter than NOT, so `NOT a > b` is `NOT (a > b)`.
   *
   * What a comparison compares is a NUMBER while everything above this tier is
   * yes or no, and the two readings share tokens (`a` is both, and `(` opens
   * both). Rather than guess, a calculation is read first, and the position
   * restored unless a comparison follows. That keeps `(a + b) * 2 > 3` and
   * `(a > b) AND c` working with one rule, and it never repeats itself inside a
   * calculation, so a long formula stays cheap.
   */
  private parseCmp(): LogicAst {
    const save = this.pos;
    const start = this.peek();
    const calls = start.type === 'ident' && this.tokens[this.pos + 1]!.type === 'lparen';
    let left: LogicNumAst | undefined;
    let numError: LogicParseError | undefined;
    try {
      left = this.parseSum();
    } catch (e) {
      if (!(e instanceof LogicParseError)) throw e;
      // Only a calculation starts with a sign or a function: nothing else to try.
      if (calls || isCalcTok(start)) throw e;
      numError = e;
    }

    if (left) {
      const opTok = this.peek();
      if (isCmpTok(opTok)) {
        this.next();
        const right = this.parseSum();
        const after = this.peek();
        if (isCmpTok(after)) {
          throw new LogicParseError(
            `Chained comparisons are not supported — write "x ${opTok.text} y AND y ${after.text} z"`,
            after.pos,
          );
        }
        return { kind: 'cmp', op: opTok.value as CmpOp, left, right };
      }
      if ((left.kind !== 'num' && left.kind !== 'var') || calls || isCalcTok(start)) {
        throw opTok.text === '^' ? powerError(opTok) : new LogicParseError(
          'This calculates a number, not yes or no — compare it with something (e.g. "a + b > 2")', start.pos,
        );
      }
    }
    this.pos = save;

    let bool: LogicAst;
    try {
      bool = this.parsePrimary();
    } catch (e) {
      // Neither reading works: the one that got further says what is wrong.
      throw numError && e instanceof LogicParseError && numError.pos > e.pos ? numError : e;
    }
    const t = this.peek();
    if (isCmpTok(t) || isCalcTok(t)) {
      if (numError && numError.pos > t.pos) throw numError;
      throw new LogicParseError(
        isCmpTok(t) ? `"${t.text}" compares numbers, and what stands before it is yes or no`
          : `"${t.text}" calculates with numbers, and what stands before it is yes or no`,
        t.pos,
      );
    }
    return bool;
  }

  // --- calculations: the same tree as the Math Expression node's --------------

  private parseSum(): LogicNumAst {
    let left = this.parseTerm();
    while (isOp(this.peek(), '+', '-')) {
      const op = this.next().value as '+' | '-';
      left = { kind: 'bin', op, left, right: this.parseTerm() };
    }
    return left;
  }

  private parseTerm(): LogicNumAst {
    let left = this.parseSign();
    while (isOp(this.peek(), '*', '/', '%')) {
      const op = this.next().value as '*' | '/' | '%';
      left = { kind: 'bin', op, left, right: this.parseSign() };
    }
    return left;
  }

  private parseSign(): LogicNumAst {
    if (!isOp(this.peek(), '+', '-')) return this.parseNumAtom();
    const minus = this.next().value === '-';
    const operand = this.parseSign();
    return !minus ? operand : operand.kind === 'num' ? { kind: 'num', value: -operand.value } : { kind: 'neg', operand };
  }

  private parseNumAtom(): LogicNumAst {
    const t = this.next();
    const after = this.peek();

    if (t.type === 'num') {
      if (after.type === 'ident' || after.type === 'lparen') {
        throw new LogicParseError(`"*" is missing between "${t.text}" and "${after.text}"`, after.pos);
      }
      return { kind: 'num', value: Number(t.text) };
    }

    if (t.type === 'ident') {
      if (after.type === 'lparen') return this.parseCall(t);
      const lower = t.value.toLowerCase();
      if (lower === 'true' || lower === 'false') {
        throw new LogicParseError(`"${t.text}" is a boolean, not a number — compare against 1 / 0`, t.pos);
      }
      return { kind: 'var', portId: this.portOf(t) };
    }

    if (t.type === 'lparen') {
      const inner = this.parseSum();
      this.closeParen();
      return inner;
    }

    throw new LogicParseError(
      `Expected a number or an input variable${t.type === 'eof' ? '' : ` but found "${t.text}"`}`,
      t.pos,
    );
  }

  /** A function, its name just read. */
  private parseCall(name: Token): LogicNumAst {
    if (!FUNCTIONS.has(name.value)) throw new LogicParseError(`Unknown function "${name.value}"`, name.pos);
    const fn = name.value as ExprFn, args: LogicNumAst[] = [];
    this.next(); // the "("
    if (this.peek().type !== 'rparen') {
      do args.push(this.parseSum()); while (this.peek().type === 'comma' && this.next());
    }
    this.closeParen();
    const arity = FN_ARITY[fn];
    if (args.length !== arity) {
      throw new LogicParseError(`${fn}() takes ${arity} argument${arity === 1 ? '' : 's'}, got ${args.length}`, name.pos);
    }
    const call: LogicNumAst = { kind: 'call', fn, args };
    // A shader that holds such a constant is refused as a whole. (32-bit, as the card has it.)
    const value = constantOf(call);
    if (value !== undefined && !Number.isFinite(Math.fround(value))) {
      throw new LogicParseError(`This ${fn}() has no value that can be used`, name.pos);
    }
    return call;
  }

  private portOf(t: Token): string {
    const portId = this.varMap.get(t.value);
    if (portId !== undefined) return portId;
    throw new LogicParseError(FUNCTIONS.has(t.value)
      ? `"${t.value}" is a function — write ${t.value}(...)`
      : `Unknown variable "${t.value}" — no input port is named that`, t.pos);
  }

  private closeParen(): void {
    const close = this.peek();
    if (close.type !== 'rparen') {
      throw new LogicParseError(
        `Expected ")"${close.type === 'eof' ? '' : ` but found "${close.text}"`}`, close.pos,
      );
    }
    this.next();
  }

  private parsePrimary(): LogicAst {
    const t = this.next();

    if (t.type === 'num') {
      // Only 0 / 1 double as boolean literals. Any other number reaching a
      // BOOLEAN position is a mistake: a comparison would have consumed it above.
      if (t.text === '0' || t.text === '1') return { kind: 'lit', value: t.text === '1' };
      throw new LogicParseError(
        `"${t.text}" is not a boolean — use true/false (or 1/0), or compare it (e.g. "x > ${t.text}")`,
        t.pos,
      );
    }

    if (t.type === 'lparen') {
      const inner = this.parseOr();
      this.closeParen();
      return inner;
    }

    if (t.type === 'ident') {
      const lower = t.value.toLowerCase();
      if (lower === 'true') return { kind: 'lit', value: true };
      if (lower === 'false') return { kind: 'lit', value: false };
      return { kind: 'var', portId: this.portOf(t) };
    }

    if (t.type === 'op') throw new LogicParseError(`"${t.text}" needs a value before it`, t.pos);

    throw new LogicParseError(
      `Unexpected ${t.type === 'eof' ? 'end of expression' : `"${t.text}"`}`,
      t.pos,
    );
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type LogicParseResult = { ast: LogicAst } | { error: string; position?: number };

/**
 * Parse a boolean-expression source string against a variable map. Returns
 * either `{ ast }` or `{ error, position? }`. Never throws.
 */
export function parseLogicExpression(src: string, varMap: Map<string, string>): LogicParseResult {
  if (!src.trim()) return { error: 'Expression is empty' };
  try {
    const tokens = tokenize(src);
    return { ast: new Parser(tokens, varMap).parse() };
  } catch (e) {
    if (e instanceof LogicParseError) return { error: e.message, position: e.pos };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
