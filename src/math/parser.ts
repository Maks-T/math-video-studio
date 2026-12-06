import type { Expr, SignedTerm } from '../types/algebra';
import { formatRational, fromDecimalString, makeRational, toNumber } from './rational';

export class ParseError extends Error {
  position: number;
  constructor(message: string, position: number) {
    super(message);
    this.name = 'ParseError';
    this.position = position;
  }
}

type TokenType = 'NUMBER' | 'VAR' | 'PLUS' | 'MINUS' | 'MUL' | 'DIV' | 'POW' | 'LPAREN' | 'RPAREN' | 'EOF';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
};

const CYRILLIC_LOOKALIKES: Record<string, string> = {
  'а': 'a',
  'в': 'b',
  'с': 'c',
  'е': 'e',
  'к': 'k',
  'м': 'm',
  'о': 'o',
  'р': 'p',
  'т': 't',
  'х': 'x',
  'у': 'y',
  'А': 'a',
  'В': 'b',
  'С': 'c',
  'Е': 'e',
  'К': 'k',
  'М': 'm',
  'О': 'o',
  'Р': 'p',
  'Т': 't',
  'Х': 'x',
  'У': 'y',
};

function normalizeInput(raw: string): string {
  let s = raw.trim();
  // Replace unicode minus / en-dash / em-dash with ASCII minus
  s = s.replace(/[−–—]/g, '-');
  // Replace multiplication dots / crosses with *
  s = s.replace(/[·•×]/g, '*');
  // Replace unicode superscripts like x² -> x^2
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (SUPERSCRIPT_MAP[ch]) {
      let digits = '';
      while (i < s.length && SUPERSCRIPT_MAP[s[i]]) {
        digits += SUPERSCRIPT_MAP[s[i]];
        i++;
      }
      out += `^${digits}`;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function tokenize(input: string): Token[] {
  const s = normalizeInput(input);
  const tokens: Token[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      let numStr = '';
      let hasDot = false;
      while (i < s.length && (/[0-9]/.test(s[i]) || ((s[i] === '.' || s[i] === ',') && !hasDot))) {
        if (s[i] === '.' || s[i] === ',') {
          hasDot = true;
        }
        numStr += s[i];
        i++;
      }
      if (numStr.endsWith('.') || numStr.endsWith(',')) {
        throw new ParseError(`Неполная десятичная дробь «${numStr}» (позиция ${start + 1}).`, start);
      }
      tokens.push({ type: 'NUMBER', value: numStr, pos: start });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      tokens.push({ type: 'VAR', value: ch.toLowerCase(), pos: i });
      i++;
      continue;
    }
    if (CYRILLIC_LOOKALIKES[ch]) {
      // Friendly automatic hint or conversion? Let's inform clearly or map?
      // Wait: students often type Cyrillic 'х' instead of Latin 'x', let's raise a helpful Russian error OR normalize?
      // Actually raising a clear message only for non-math Cyrillic, while normalizing common Cyrillic x/a/b?
      // Wait: prompt says "переменные a–z ... Ошибки ввода — понятным русским текстом."
      // If someone types Cyrillic 'х' accidentally, better to tell them clearly or convert? Let's check:
      // If someone types Cyrillic words like "привет", that MUST be an error!
      throw new ParseError(
        `Обнаружена русская буква «${ch}» на позиции ${i + 1}. Используйте латинские переменные (a–z, например x, y, a, b).`,
        i
      );
    }
    if (ch === '+') {
      tokens.push({ type: 'PLUS', value: '+', pos: i++ });
      continue;
    }
    if (ch === '-') {
      tokens.push({ type: 'MINUS', value: '-', pos: i++ });
      continue;
    }
    if (ch === '*') {
      tokens.push({ type: 'MUL', value: '*', pos: i++ });
      continue;
    }
    if (ch === '/' || ch === ':') {
      tokens.push({ type: 'DIV', value: '/', pos: i++ });
      continue;
    }
    if (ch === '^') {
      tokens.push({ type: 'POW', value: '^', pos: i++ });
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i++ });
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i++ });
      continue;
    }
    throw new ParseError(`Непонятный символ «${ch}» на позиции ${i + 1}.`, i);
  }

  tokens.push({ type: 'EOF', value: '', pos: s.length });
  return tokens;
}

class Parser {
  private tokens: Token[];
  private idx = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.idx];
  }

  private next(): Token {
    return this.tokens[this.idx++];
  }

  parse(): Expr {
    if (this.peek().type === 'EOF') {
      throw new ParseError('Введите алгебраическое выражение (например: 5 - (3x - 2)).', 0);
    }
    const expr = this.parseAdd();
    if (this.peek().type !== 'EOF') {
      const tok = this.peek();
      if (tok.type === 'RPAREN') {
        throw new ParseError(`Лишняя закрывающая скобка «)» на позиции ${tok.pos + 1}.`, tok.pos);
      }
      throw new ParseError(`Неожиданный элемент «${tok.value}» на позиции ${tok.pos + 1}.`, tok.pos);
    }
    return expr;
  }

  private parseAdd(): Expr {
    const terms: SignedTerm[] = [];

    // First term may have leading unary + or -
    let firstSign: 1 | -1 = 1;
    while (this.peek().type === 'PLUS' || this.peek().type === 'MINUS') {
      const t = this.next();
      if (t.type === 'MINUS') {
        firstSign = firstSign === 1 ? -1 : 1;
      }
    }
    const firstTerm = this.parseMul();
    terms.push({ sign: firstSign, expr: firstTerm });

    while (this.peek().type === 'PLUS' || this.peek().type === 'MINUS') {
      let sign: 1 | -1 = 1;
      let count = 0;
      while (this.peek().type === 'PLUS' || this.peek().type === 'MINUS') {
        const t = this.next();
        count++;
        if (count > 2) {
          throw new ParseError(`Слишком много знаков подряд на позиции ${t.pos + 1}.`, t.pos);
        }
        if (t.type === 'MINUS') {
          sign = sign === 1 ? -1 : 1;
        }
      }
      const rhs = this.parseMul();
      terms.push({ sign, expr: rhs });
    }

    if (terms.length === 1) {
      return terms[0].sign === -1 ? { kind: 'neg', expr: terms[0].expr } : terms[0].expr;
    }
    return { kind: 'add', terms };
  }

  private canStartImplicitMul(tok: Token): boolean {
    return tok.type === 'VAR' || tok.type === 'LPAREN';
  }

  private parseMul(): Expr {
    const factors: Expr[] = [this.parseDivAndPow()];

    while (true) {
      const tok = this.peek();
      if (tok.type === 'MUL') {
        this.next();
        // Allow unary minus right after explicit * like 2 * -3? Usually parentheses, handle safely:
        if (this.peek().type === 'MINUS') {
          this.next();
          factors.push({ kind: 'neg', expr: this.parseDivAndPow() });
        } else {
          factors.push(this.parseDivAndPow());
        }
      } else if (tok.type === 'DIV') {
        this.next();
        const den = this.parsePow();
        if (den.kind === 'number' && den.value.num === 0) {
          throw new ParseError('Деление на ноль недопустимо.', tok.pos);
        }
        const prev = factors.pop()!;
        factors.push({ kind: 'div', num: prev, den });
      } else if (this.canStartImplicitMul(tok)) {
        factors.push(this.parsePow());
      } else {
        break;
      }
    }

    if (factors.length === 1) {
      return factors[0];
    }
    return { kind: 'mul', factors };
  }

  private parseDivAndPow(): Expr {
    let left = this.parsePow();
    while (this.peek().type === 'DIV') {
      const tok = this.next();
      const right = this.parsePow();
      if (right.kind === 'number' && right.value.num === 0) {
        throw new ParseError('Деление на ноль недопустимо.', tok.pos);
      }
      left = { kind: 'div', num: left, den: right };
    }
    return left;
  }

  private parsePow(): Expr {
    const base = this.parsePrimary();
    if (this.peek().type === 'POW') {
      const powTok = this.next();
      const expTok = this.peek();
      if (expTok.type !== 'NUMBER' || expTok.value.includes('.') || expTok.value.includes(',')) {
        throw new ParseError(
          `После знака степени «^» должно стоять натуральное число (позиция ${powTok.pos + 1}).`,
          powTok.pos
        );
      }
      this.next();
      const exp = parseInt(expTok.value, 10);
      if (exp < 0 || exp > 12) {
        throw new ParseError(`Степень ${exp} выходит за допустимые пределы (0–12).`, expTok.pos);
      }
      return { kind: 'pow', base, exp };
    }
    return base;
  }

  private parsePrimary(): Expr {
    const tok = this.peek();
    if (tok.type === 'NUMBER') {
      this.next();
      return { kind: 'number', value: fromDecimalString(tok.value) };
    }
    if (tok.type === 'VAR') {
      this.next();
      return { kind: 'var', name: tok.value };
    }
    if (tok.type === 'LPAREN') {
      const openTok = this.next();
      this.depth++;
      if (this.depth > 4) {
        throw new ParseError('Слишком глубокая вложенность скобок (поддерживается до 3–4 уровней).', openTok.pos);
      }
      if (this.peek().type === 'RPAREN') {
        throw new ParseError(`Пустые скобки «()» на позиции ${openTok.pos + 1}.`, openTok.pos);
      }
      const inner = this.parseAdd();
      if (this.peek().type !== 'RPAREN') {
        throw new ParseError(
          `Не закрыта скобка, открытая на позиции ${openTok.pos + 1}.`,
          openTok.pos
        );
      }
      this.next();
      this.depth--;
      return { kind: 'group', inner };
    }
    if (tok.type === 'EOF') {
      throw new ParseError('Выражение оборвано: ожидалось число, переменная или скобка.', tok.pos);
    }
    throw new ParseError(
      `Ожидалось число, переменная или «(», но встречено «${tok.value}» (позиция ${tok.pos + 1}).`,
      tok.pos
    );
  }
}

export function parseExpr(input: string): Expr {
  const tokens = tokenize(input);
  const parser = new Parser(tokens);
  return parser.parse();
}

export function validateExpr(input: string): { ok: true; expr: Expr } | { ok: false; error: string } {
  try {
    const expr = parseExpr(input);
    return { ok: true, expr };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Не удалось разобрать выражение.',
    };
  }
}

export function evaluateExpr(expr: Expr, env: Record<string, number>): number {
  switch (expr.kind) {
    case 'number':
      return toNumber(expr.value);
    case 'var':
      return env[expr.name] ?? 0;
    case 'pow':
      return Math.pow(evaluateExpr(expr.base, env), expr.exp);
    case 'neg':
      return -evaluateExpr(expr.expr, env);
    case 'group':
      return evaluateExpr(expr.inner, env);
    case 'mul':
      return expr.factors.reduce((acc, f) => acc * evaluateExpr(f, env), 1);
    case 'div': {
      const d = evaluateExpr(expr.den, env);
      if (Math.abs(d) < 1e-12) return NaN;
      return evaluateExpr(expr.num, env) / d;
    }
    case 'add':
      return expr.terms.reduce((acc, t) => acc + t.sign * evaluateExpr(t.expr, env), 0);
  }
}

export function collectVars(expr: Expr, out = new Set<string>()): Set<string> {
  switch (expr.kind) {
    case 'number':
      return out;
    case 'var':
      out.add(expr.name);
      return out;
    case 'pow':
      return collectVars(expr.base, out);
    case 'neg':
      return collectVars(expr.expr, out);
    case 'group':
      return collectVars(expr.inner, out);
    case 'mul':
      expr.factors.forEach((f) => collectVars(f, out));
      return out;
    case 'div':
      collectVars(expr.num, out);
      collectVars(expr.den, out);
      return out;
    case 'add':
      expr.terms.forEach((t) => collectVars(t.expr, out));
      return out;
  }
}

const SUP_DIGITS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
};

export function toSuperscript(n: number): string {
  return String(n)
    .split('')
    .map((d) => SUP_DIGITS[d] ?? d)
    .join('');
}

export interface FormatOptions {
  unicode?: boolean; // true: −, ·, ² ; false: -, *, ^2
}

function needsExplicitMul(prev: Expr, next: Expr): boolean {
  if (next.kind === 'number') return true;
  if (prev.kind === 'div' && next.kind === 'div') return true;
  if (next.kind === 'neg') return true;
  return false;
}

export function exprToString(expr: Expr, opts: FormatOptions = { unicode: true }): string {
  const unicode = opts.unicode !== false;
  const minus = unicode ? '−' : '-';
  const mulDot = unicode ? '·' : '*';

  switch (expr.kind) {
    case 'number':
      return formatRational(expr.value, !unicode);
    case 'var':
      return expr.name;
    case 'pow': {
      const baseStr =
        expr.base.kind === 'add' || expr.base.kind === 'mul' || expr.base.kind === 'neg' || expr.base.kind === 'div'
          ? `(${exprToString(expr.base, opts)})`
          : exprToString(expr.base, opts);
      if (expr.exp === 1) return baseStr;
      return unicode ? `${baseStr}${toSuperscript(expr.exp)}` : `${baseStr}^${expr.exp}`;
    }
    case 'neg': {
      const innerStr = exprToString(expr.expr, opts);
      return `${minus}${innerStr}`;
    }
    case 'group':
      return `(${exprToString(expr.inner, opts)})`;
    case 'div': {
      const n = exprToString(expr.num, opts);
      const d = exprToString(expr.den, opts);
      return `${n}/${d}`;
    }
    case 'mul': {
      let result = '';
      for (let i = 0; i < expr.factors.length; i++) {
        const f = expr.factors[i];
        let part = exprToString(f, opts);
        if (f.kind === 'neg' && i > 0) {
          part = `(${part})`;
        } else if (f.kind === 'add') {
          part = `(${part})`;
        }
        if (i === 0) {
          result = part;
        } else {
          const prev = expr.factors[i - 1];
          const sep = needsExplicitMul(prev, f) ? ` ${mulDot} ` : '';
          result += sep + part;
        }
      }
      return result;
    }
    case 'add': {
      if (expr.terms.length === 0) return '0';
      return expr.terms
        .map((t, i) => {
          const body = exprToString(t.expr, opts);
          if (i === 0) {
            return t.sign === -1 ? `${minus}${body}` : body;
          }
          return t.sign === -1 ? ` ${minus} ${body}` : ` + ${body}`;
        })
        .join('');
    }
  }
}

export function cloneExpr<T extends Expr>(expr: T): T {
  return JSON.parse(JSON.stringify(expr)) as T;
}

export function makeNumExpr(n: number, d = 1): Expr {
  return { kind: 'number', value: makeRational(n, d) };
}
