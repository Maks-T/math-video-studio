import type { Rational } from '../types/algebra';

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

export function makeRational(num: number, den = 1): Rational {
  if (den === 0) {
    throw new Error('Деление на ноль недопустимо');
  }
  if (!Number.isFinite(num) || !Number.isFinite(den)) {
    throw new Error('Некорректное числовое значение');
  }
  // Convert decimals to exact rational fractions
  if (!Number.isInteger(num) || !Number.isInteger(den)) {
    const scale = 1000000;
    const sn = Math.round(num * scale);
    const sd = Math.round(den * scale);
    return makeRational(sn, sd);
  }
  if (num === 0) {
    return { num: 0, den: 1 };
  }
  const sign = den < 0 ? -1 : 1;
  const n = num * sign;
  const d = Math.abs(den);
  const g = gcd(n, d);
  return { num: n / g, den: d / g };
}

export function fromDecimalString(raw: string): Rational {
  const normalized = raw.replace(',', '.').trim();
  if (!normalized.includes('.')) {
    return makeRational(parseInt(normalized, 10), 1);
  }
  const [intPart, fracPart] = normalized.split('.');
  const den = Math.pow(10, fracPart.length);
  const sign = intPart.startsWith('-') ? -1 : 1;
  const absInt = Math.abs(parseInt(intPart || '0', 10));
  const frac = parseInt(fracPart || '0', 10);
  return makeRational(sign * (absInt * den + frac), den);
}

export function addRat(a: Rational, b: Rational): Rational {
  return makeRational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subRat(a: Rational, b: Rational): Rational {
  return makeRational(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function mulRat(a: Rational, b: Rational): Rational {
  return makeRational(a.num * b.num, a.den * b.den);
}

export function divRat(a: Rational, b: Rational): Rational {
  if (b.num === 0) {
    throw new Error('Деление на ноль недопустимо');
  }
  return makeRational(a.num * b.den, a.den * b.num);
}

export function negRat(a: Rational): Rational {
  return { num: -a.num, den: a.den };
}

export function absRat(a: Rational): Rational {
  return { num: Math.abs(a.num), den: a.den };
}

export function powRat(a: Rational, exp: number): Rational {
  if (exp === 0) return { num: 1, den: 1 };
  if (exp < 0) return makeRational(Math.pow(a.den, -exp), Math.pow(a.num, -exp));
  return makeRational(Math.pow(a.num, exp), Math.pow(a.den, exp));
}

export function isZero(a: Rational): boolean {
  return a.num === 0;
}

export function isOne(a: Rational): boolean {
  return a.num === 1 && a.den === 1;
}

export function isNegOne(a: Rational): boolean {
  return a.num === -1 && a.den === 1;
}

export function isNegative(a: Rational): boolean {
  return a.num < 0;
}

export function ratEq(a: Rational, b: Rational): boolean {
  return a.num * b.den === b.num * a.den;
}

export function toNumber(a: Rational): number {
  return a.num / a.den;
}

export function formatRational(r: Rational, asciiMinus = false): string {
  const minus = asciiMinus ? '-' : '−';
  if (r.num === 0) return '0';
  const sign = r.num < 0 ? minus : '';
  const absN = Math.abs(r.num);
  if (r.den === 1) {
    return `${sign}${absN}`;
  }
  return `${sign}${absN}/${r.den}`;
}
