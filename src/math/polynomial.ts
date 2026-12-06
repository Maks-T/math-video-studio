import type { Expr, Monomial, Polynomial, Rational, SignedTerm } from '../types/algebra';
import {
  absRat,
  addRat,
  divRat,
  formatRational,
  isNegative,
  isOne,
  isZero,
  makeRational,
  mulRat,
  negRat,
  powRat,
  ratEq,
  toNumber,
} from './rational';
import { collectVars, evaluateExpr, parseExpr, toSuperscript } from './parser';

export function monomialVarKey(vars: Record<string, number>): string {
  const entries = Object.entries(vars)
    .filter(([, e]) => e > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([v, e]) => (e === 1 ? v : `${v}^${e}`)).join('*');
}

export function monomialDegree(m: Monomial): number {
  return Object.values(m.vars).reduce((acc, e) => acc + e, 0);
}

export function formatVarPart(vars: Record<string, number>, unicode = true): string {
  const entries = Object.entries(vars)
    .filter(([, e]) => e > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries
    .map(([v, e]) => {
      if (e === 1) return v;
      return unicode ? `${v}${toSuperscript(e)}` : `${v}^${e}`;
    })
    .join('');
}

export function formatMonomial(m: Monomial, opts: { unicode?: boolean; showPlus?: boolean } = {}): string {
  const unicode = opts.unicode !== false;
  const minus = unicode ? '−' : '-';
  if (isZero(m.coeff)) return '0';
  const varPart = formatVarPart(m.vars, unicode);
  const absC = absRat(m.coeff);
  const sign = isNegative(m.coeff) ? minus : opts.showPlus ? '+' : '';
  if (!varPart) {
    return `${sign}${formatRational(absC, !unicode)}`;
  }
  if (isOne(absC)) {
    return `${sign}${varPart}`;
  }
  return `${sign}${formatRational(absC, !unicode)}${varPart}`;
}

export function multiplyMonomials(a: Monomial, b: Monomial): Monomial {
  const coeff = mulRat(a.coeff, b.coeff);
  if (isZero(coeff)) {
    return { coeff: makeRational(0), vars: {} };
  }
  const vars: Record<string, number> = { ...a.vars };
  for (const [v, e] of Object.entries(b.vars)) {
    vars[v] = (vars[v] ?? 0) + e;
  }
  return { coeff, vars };
}

export function compareMonomialOrder(a: Monomial, b: Monomial): number {
  const degDiff = monomialDegree(b) - monomialDegree(a);
  if (degDiff !== 0) return degDiff;
  const keysA = Object.keys(a.vars).filter((k) => a.vars[k] > 0).sort();
  const keysB = Object.keys(b.vars).filter((k) => b.vars[k] > 0).sort();
  const len = Math.min(keysA.length, keysB.length);
  for (let i = 0; i < len; i++) {
    if (keysA[i] !== keysB[i]) {
      return keysA[i].localeCompare(keysB[i]);
    }
    const expDiff = (b.vars[keysB[i]] ?? 0) - (a.vars[keysA[i]] ?? 0);
    if (expDiff !== 0) return expDiff;
  }
  return keysA.length - keysB.length;
}

export function normalizePolynomial(poly: Polynomial): Polynomial {
  const map = new Map<string, Monomial>();
  for (const term of poly.terms) {
    if (isZero(term.coeff)) continue;
    const cleanVars: Record<string, number> = {};
    for (const [k, v] of Object.entries(term.vars)) {
      if (v > 0) cleanVars[k] = v;
    }
    const key = monomialVarKey(cleanVars);
    const existing = map.get(key);
    if (existing) {
      existing.coeff = addRat(existing.coeff, term.coeff);
    } else {
      map.set(key, { coeff: term.coeff, vars: cleanVars });
    }
  }
  const terms = Array.from(map.values())
    .filter((t) => !isZero(t.coeff))
    .sort(compareMonomialOrder);
  return { terms };
}

export function addPolynomials(a: Polynomial, b: Polynomial): Polynomial {
  return normalizePolynomial({ terms: [...a.terms, ...b.terms] });
}

export function negPolynomial(p: Polynomial): Polynomial {
  return {
    terms: p.terms.map((t) => ({ coeff: negRat(t.coeff), vars: { ...t.vars } })),
  };
}

export function multiplyPolynomials(a: Polynomial, b: Polynomial): Polynomial {
  const terms: Monomial[] = [];
  for (const ta of a.terms) {
    for (const tb of b.terms) {
      terms.push(multiplyMonomials(ta, tb));
    }
  }
  return normalizePolynomial({ terms });
}

export function powPolynomial(p: Polynomial, exp: number): Polynomial {
  if (exp === 0) return { terms: [{ coeff: makeRational(1), vars: {} }] };
  let acc: Polynomial = { terms: [{ coeff: makeRational(1), vars: {} }] };
  for (let i = 0; i < exp; i++) {
    acc = multiplyPolynomials(acc, p);
  }
  return acc;
}

export function exprToPolynomial(expr: Expr): Polynomial {
  switch (expr.kind) {
    case 'number':
      return isZero(expr.value) ? { terms: [] } : { terms: [{ coeff: expr.value, vars: {} }] };
    case 'var':
      return { terms: [{ coeff: makeRational(1), vars: { [expr.name]: 1 } }] };
    case 'neg':
      return negPolynomial(exprToPolynomial(expr.expr));
    case 'group':
      return exprToPolynomial(expr.inner);
    case 'pow': {
      const basePoly = exprToPolynomial(expr.base);
      return powPolynomial(basePoly, expr.exp);
    }
    case 'mul':
      return expr.factors.reduce<Polynomial>(
        (acc, f) => multiplyPolynomials(acc, exprToPolynomial(f)),
        { terms: [{ coeff: makeRational(1), vars: {} }] }
      );
    case 'div': {
      const numP = exprToPolynomial(expr.num);
      const denP = exprToPolynomial(expr.den);
      if (denP.terms.length !== 1 || monomialDegree(denP.terms[0]) !== 0) {
        throw new Error('Деление на выражение с переменной не поддерживается в многочленах.');
      }
      const d = denP.terms[0].coeff;
      return {
        terms: numP.terms.map((t) => ({ coeff: divRat(t.coeff, d), vars: { ...t.vars } })),
      };
    }
    case 'add': {
      const all: Monomial[] = [];
      for (const t of expr.terms) {
        const sub = exprToPolynomial(t.expr);
        const signed = t.sign === -1 ? negPolynomial(sub) : sub;
        all.push(...signed.terms);
      }
      return normalizePolynomial({ terms: all });
    }
  }
}

export function monomialToUnsignedExpr(m: Monomial): Expr {
  const absC = absRat(m.coeff);
  const factors: Expr[] = [];
  const varEntries = Object.entries(m.vars)
    .filter(([, e]) => e > 0)
    .sort(([a], [b]) => a.localeCompare(b));

  if (varEntries.length === 0 || !isOne(absC)) {
    factors.push({ kind: 'number', value: absC });
  }
  for (const [v, e] of varEntries) {
    if (e === 1) {
      factors.push({ kind: 'var', name: v });
    } else {
      factors.push({ kind: 'pow', base: { kind: 'var', name: v }, exp: e });
    }
  }
  if (factors.length === 0) return { kind: 'number', value: makeRational(1) };
  if (factors.length === 1) return factors[0];
  return { kind: 'mul', factors };
}

export function monomialToExpr(m: Monomial): Expr {
  if (isZero(m.coeff)) return { kind: 'number', value: makeRational(0) };
  const body = monomialToUnsignedExpr(m);
  return isNegative(m.coeff) ? { kind: 'neg', expr: body } : body;
}

export function polynomialToExpr(poly: Polynomial): Expr {
  if (poly.terms.length === 0) {
    return { kind: 'number', value: makeRational(0) };
  }
  if (poly.terms.length === 1) {
    return monomialToExpr(poly.terms[0]);
  }
  const terms: SignedTerm[] = poly.terms.map((t) => ({
    sign: isNegative(t.coeff) ? -1 : 1,
    expr: monomialToUnsignedExpr(t),
  }));
  return { kind: 'add', terms };
}

export function formatPolynomial(poly: Polynomial, unicode = true): string {
  const minus = unicode ? '−' : '-';
  if (poly.terms.length === 0) return '0';
  return poly.terms
    .map((t, idx) => {
      const absBody = formatMonomial({ coeff: absRat(t.coeff), vars: t.vars }, { unicode });
      if (idx === 0) {
        return isNegative(t.coeff) ? `${minus}${absBody}` : absBody;
      }
      return isNegative(t.coeff) ? ` ${minus} ${absBody}` : ` + ${absBody}`;
    })
    .join('');
}

export function polynomialsEqual(a: Polynomial, b: Polynomial): boolean {
  const na = normalizePolynomial(a);
  const nb = normalizePolynomial(b);
  if (na.terms.length !== nb.terms.length) return false;
  for (let i = 0; i < na.terms.length; i++) {
    if (!ratEq(na.terms[i].coeff, nb.terms[i].coeff)) return false;
    if (monomialVarKey(na.terms[i].vars) !== monomialVarKey(nb.terms[i].vars)) return false;
  }
  return true;
}

// Deterministic LCG PRNG for reproducible 20-point equivalence check
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function verifyEquivalence(exprA: Expr | string, exprB: Expr | string, trials = 20): boolean {
  const a = typeof exprA === 'string' ? parseExpr(exprA) : exprA;
  const b = typeof exprB === 'string' ? parseExpr(exprB) : exprB;

  const vars = new Set<string>();
  collectVars(a, vars);
  collectVars(b, vars);
  const varList = Array.from(vars).sort();

  const rand = seededRandom(20260711);
  for (let t = 0; t < trials; t++) {
    const env: Record<string, number> = {};
    for (const v of varList) {
      // Values in [-5, 5] avoiding exact 0
      const raw = (rand() * 10 - 5);
      env[v] = Math.abs(raw) < 0.25 ? (raw < 0 ? -1.3 : 1.7) : Number(raw.toFixed(3));
    }
    const va = evaluateExpr(a, env);
    const vb = evaluateExpr(b, env);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return false;
    const scale = Math.max(1, Math.abs(va), Math.abs(vb));
    if (Math.abs(va - vb) > 1e-6 * scale) {
      return false;
    }
  }
  return true;
}

export function evaluateRational(m: Monomial, env: Record<string, number>): number {
  let val = toNumber(m.coeff);
  for (const [v, e] of Object.entries(m.vars)) {
    val *= Math.pow(env[v] ?? 0, e);
  }
  return val;
}

export function isSimpleMonomialExpr(expr: Expr): boolean {
  if (expr.kind === 'number' || expr.kind === 'var') return true;
  if (expr.kind === 'neg') return isSimpleMonomialExpr(expr.expr);
  if (expr.kind === 'div') return expr.num.kind === 'number' && expr.den.kind === 'number';
  if (expr.kind === 'pow') return (expr.base.kind === 'var' || expr.base.kind === 'number');
  if (expr.kind === 'mul') {
    return expr.factors.every((f) => f.kind !== 'group' && f.kind !== 'add' && isSimpleMonomialExpr(f));
  }
  return false;
}

export function extractMonomialFromSimpleExpr(expr: Expr): Monomial | null {
  if (!isSimpleMonomialExpr(expr)) return null;
  const p = exprToPolynomial(expr);
  if (p.terms.length === 0) return { coeff: makeRational(0), vars: {} };
  if (p.terms.length === 1) return p.terms[0];
  return null;
}

export function formatCoeffSum(coeffs: Rational[]): string {
  if (coeffs.length === 0) return '0';
  let sum = makeRational(0);
  const parts: string[] = [];
  coeffs.forEach((c, idx) => {
    sum = addRat(sum, c);
    const absStr = formatRational(absRat(c), false);
    if (idx === 0) {
      parts.push(isNegative(c) ? `−${absStr}` : absStr);
    } else {
      parts.push(isNegative(c) ? ` − ${absStr}` : ` + ${absStr}`);
    }
  });
  return `${parts.join('')} = ${formatRational(sum, false)}`;
}

export function powRationalValue(r: Rational, e: number): Rational {
  return powRat(r, e);
}
