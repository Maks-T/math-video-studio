import type { Expr, NarrationBlock, Step, Timeline } from '../types/algebra';
import { parseExpr } from './parser';

export const DEFAULT_LETTER_DICT: Record<string, string> = {
  a: 'а',
  b: 'бэ',
  c: 'цэ',
  d: 'дэ',
  e: 'е',
  f: 'эф',
  g: 'жэ',
  h: 'аш',
  i: 'и',
  j: 'жи',
  k: 'ка',
  l: 'эль',
  m: 'эм',
  n: 'эн',
  o: 'о',
  p: 'пэ',
  q: 'ку',
  r: 'эр',
  s: 'эс',
  t: 'тэ',
  u: 'у',
  v: 'вэ',
  w: 'дубль-вэ',
  x: 'икс',
  y: 'игрек',
  z: 'зэт',
};

const ONES_MASC = [
  'ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять',
  'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать',
  'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать',
];

const ONES_FEM = [
  'ноль', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять',
  'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать',
  'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать',
];

const TENS = [
  '', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят',
  'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто',
];

const HUNDREDS = [
  '', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот',
  'шестьсот', 'семьсот', 'восемьсот', 'девятьсот',
];

const DENOM_SINGULAR: Record<number, string> = {
  2: 'вторая',
  3: 'третья',
  4: 'четвёртая',
  5: 'пятая',
  6: 'шестая',
  7: 'седьмая',
  8: 'восьмая',
  9: 'девятая',
  10: 'десятая',
  12: 'двенадцатая',
  100: 'сотая',
};

const DENOM_PLURAL: Record<number, string> = {
  2: 'вторых',
  3: 'третьих',
  4: 'четвёртых',
  5: 'пятых',
  6: 'шестых',
  7: 'седьмых',
  8: 'восьмых',
  9: 'девятых',
  10: 'десятых',
  12: 'двенадцатых',
  100: 'сотых',
};

const ORDINAL_POW: Record<number, string> = {
  2: 'в квадрате',
  3: 'в кубе',
  4: 'в четвёртой степени',
  5: 'в пятой степени',
  6: 'в шестой степени',
  7: 'в седьмой степени',
  8: 'в восьмой степени',
  9: 'в девятой степени',
  10: 'в десятой степени',
};

export function integerToRussian(n: number, feminine = false): string {
  if (!Number.isFinite(n)) return 'число';
  const sign = n < 0 ? 'минус ' : '';
  let val = Math.abs(Math.trunc(n));
  if (val === 0) return 'ноль';

  const parts: string[] = [];
  if (val >= 1000) {
    const thousands = Math.floor(val / 1000);
    val = val % 1000;
    const tWord = integerToRussian(thousands, true);
    const mod10 = thousands % 10;
    const mod100 = thousands % 100;
    let unit = 'тысяч';
    if (mod10 === 1 && mod100 !== 11) unit = 'тысяча';
    else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) unit = 'тысячи';
    parts.push(`${tWord} ${unit}`);
  }

  if (val >= 100) {
    parts.push(HUNDREDS[Math.floor(val / 100)]);
    val %= 100;
  }
  if (val >= 20) {
    parts.push(TENS[Math.floor(val / 10)]);
    val %= 10;
  }
  if (val > 0) {
    parts.push((feminine ? ONES_FEM : ONES_MASC)[val]);
  }
  return sign + parts.filter(Boolean).join(' ');
}

export function rationalToRussian(num: number, den: number): string {
  if (den === 1) {
    return integerToRussian(num, false);
  }
  const sign = num < 0 ? 'минус ' : '';
  const absN = Math.abs(num);
  const numWords = integerToRussian(absN, true);
  const isOne = absN % 10 === 1 && absN % 100 !== 11;
  const denWord = isOne
    ? DENOM_SINGULAR[den] ?? `на ${integerToRussian(den)}`
    : DENOM_PLURAL[den] ?? `разделить на ${integerToRussian(den)}`;
  if (denWord.startsWith('на ') || denWord.startsWith('разделить')) {
    return `${sign}${integerToRussian(absN)} разделить на ${integerToRussian(den)}`;
  }
  return `${sign}${numWords} ${denWord}`;
}

export function spokenVar(name: string, dict: Record<string, string>): string {
  const lower = name.toLowerCase();
  return dict[lower] ?? DEFAULT_LETTER_DICT[lower] ?? lower;
}

function exprAstToSpoken(expr: Expr, dict: Record<string, string>): string {
  switch (expr.kind) {
    case 'number':
      return rationalToRussian(expr.value.num, expr.value.den);
    case 'var':
      return spokenVar(expr.name, dict);
    case 'pow': {
      const baseText =
        expr.base.kind === 'add' || expr.base.kind === 'mul' || expr.base.kind === 'neg'
          ? `скобка, ${exprAstToSpoken(expr.base, dict)}, закрывающая скобка`
          : exprAstToSpoken(expr.base, dict);
      if (expr.exp === 1) return baseText;
      const powText = ORDINAL_POW[expr.exp] ?? `в степени ${integerToRussian(expr.exp)}`;
      return `${baseText} ${powText}`;
    }
    case 'neg': {
      if (expr.expr.kind === 'group') {
        return `минус, ${exprAstToSpoken(expr.expr, dict)}`;
      }
      return `минус ${exprAstToSpoken(expr.expr, dict)}`;
    }
    case 'group':
      return `скобка, ${exprAstToSpoken(expr.inner, dict)}, закрывающая скобка`;
    case 'div': {
      if (expr.num.kind === 'number' && expr.den.kind === 'number' && expr.num.value.den === 1 && expr.den.value.den === 1) {
        return rationalToRussian(expr.num.value.num, expr.den.value.num);
      }
      return `${exprAstToSpoken(expr.num, dict)} разделить на ${exprAstToSpoken(expr.den, dict)}`;
    }
    case 'mul': {
      const parts: string[] = [];
      for (let i = 0; i < expr.factors.length; i++) {
        const cur = expr.factors[i];
        const curText = exprAstToSpoken(cur, dict);
        if (i === 0) {
          parts.push(curText);
        } else {
          const prev = expr.factors[i - 1];
          const needsMultiplyWord =
            cur.kind === 'number' ||
            cur.kind === 'group' ||
            prev.kind === 'group' ||
            cur.kind === 'neg';
          if (needsMultiplyWord) {
            parts.push(`умножить на ${curText}`);
          } else {
            parts.push(curText);
          }
        }
      }
      return parts.join(' ');
    }
    case 'add': {
      if (expr.terms.length === 0) return 'ноль';
      return expr.terms
        .map((t, idx) => {
          const body = exprAstToSpoken(t.expr, dict);
          if (idx === 0) {
            if (t.sign === -1) {
              return t.expr.kind === 'group' ? `минус, ${body}` : `минус ${body}`;
            }
            return body;
          }
          if (t.sign === -1) {
            return t.expr.kind === 'group' ? `минус, ${body}` : `минус ${body}`;
          }
          return t.expr.kind === 'group' ? `плюс, ${body}` : `плюс ${body}`;
        })
        .join(' ');
    }
  }
}

/**
 * Converts an algebraic expression (or equation containing '=') into natural spoken Russian
 * with zero raw mathematical symbols (−, ·, ², ³, =, x, *, ^, (, )).
 */
export function spokenMath(input: string | Expr, customDict: Record<string, string> = {}): string {
  const dict = { ...DEFAULT_LETTER_DICT, ...customDict };
  if (typeof input !== 'string') {
    return sanitizeSpokenText(exprAstToSpoken(input, dict), dict);
  }

  const trimmed = input.trim();
  if (!trimmed) return '';

  // Handle equations like "3 + 4 - 6 = 1" or "A = ..."
  if (trimmed.includes('=')) {
    const sides = trimmed.split('=').map((s) => spokenMath(s.trim(), customDict));
    return sanitizeSpokenText(sides.join(' равно '), dict);
  }

  try {
    const ast = parseExpr(trimmed);
    return sanitizeSpokenText(exprAstToSpoken(ast, dict), dict);
  } catch {
    return sanitizeSpokenText(trimmed, dict);
  }
}

export function sanitizeSpokenText(text: string, dict: Record<string, string> = DEFAULT_LETTER_DICT): string {
  let s = text;
  s = s.replace(/²/g, ' в квадрате ');
  s = s.replace(/³/g, ' в кубе ');
  s = s.replace(/⁴/g, ' в четвёртой степени ');
  s = s.replace(/−/g, ' минус ');
  s = s.replace(/=/g, ' равно ');
  s = s.replace(/[·•×*]/g, ' умножить на ');
  s = s.replace(/\+/g, ' плюс ');
  s = s.replace(/\^(\d+)/g, (_, d: string) => ` ${ORDINAL_POW[Number(d)] ?? `в степени ${integerToRussian(Number(d))}`} `);
  // Replace number+variable tokens like "1x", "2ab" before standalone digits/letters
  s = s.replace(/\b(\d+)([a-zA-Z]{1,4})\b/g, (_, d: string, vars: string) => {
    const varWords = vars
      .split('')
      .map((ch) => spokenVar(ch, dict))
      .join(' ');
    return `${integerToRussian(Number(d))} ${varWords}`;
  });
  // Replace remaining standalone ASCII digits
  s = s.replace(/\b(\d+)\b/g, (_, d: string) => integerToRussian(Number(d)));
  // Replace remaining isolated Latin variable clusters (e.g. x, ab, xy)
  s = s.replace(/\b([a-zA-Z]{1,4})\b/g, (_, vars: string) =>
    vars
      .split('')
      .map((ch) => spokenVar(ch, dict))
      .join(' ')
  );
  s = s.replace(/[()]/g, '');
  s = s.replace(/\s+,/g, ',');
  s = s.replace(/,\s*,/g, ',');
  s = s.replace(/\s{2,}/g, ' ').trim();
  return s;
}

export function estimateSpeechDurationSec(text: string, wpm = 130, pauseSec = 1.4): number {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && w !== '...').length;
  const effectiveWpm = Math.max(70, Math.min(240, wpm));
  const speechSec = (words / effectiveWpm) * 60;
  return Math.max(2.5, Number((speechSec + pauseSec).toFixed(2)));
}

export function buildNarrationBlocks(steps: Step[], timeline: Timeline): NarrationBlock[] {
  return steps.map((step, idx) => {
    const entry = timeline.entries[idx];
    return {
      stepId: step.id,
      stepIndex: idx,
      label: `Шаг ${idx + 1} — ${step.title.toLowerCase()}`,
      text: step.narration,
      estimatedDurationSec: entry ? entry.durationSec : step.durationSec,
      startSec: entry ? entry.startSec : 0,
      endSec: entry ? entry.endSec : step.durationSec,
    };
  });
}

export function formatNarrationTxt(blocks: NarrationBlock[], includeLabels = true): string {
  return blocks
    .map((b) => (includeLabels ? `[${b.label}]\n${b.text}` : b.text))
    .join('\n\n');
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export function formatNarrationSrt(blocks: NarrationBlock[]): string {
  const cues: string[] = [];
  let cueIndex = 1;

  for (const block of blocks) {
    const sentences = block.text
      .split(/(?<=[.!?…])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length === 0) continue;

    const totalChars = sentences.reduce((acc, s) => acc + s.length, 0) || 1;
    let cursor = block.startSec;
    const dur = Math.max(0.5, block.endSec - block.startSec);

    sentences.forEach((sentence, i) => {
      const share = sentence.length / totalChars;
      const end = i === sentences.length - 1 ? block.endSec : Math.min(block.endSec, cursor + dur * share);
      cues.push(
        `${cueIndex}\n${formatSrtTimestamp(cursor)} --> ${formatSrtTimestamp(end)}\n${sentence}`
      );
      cueIndex++;
      cursor = end;
    });
  }

  return cues.join('\n\n');
}

export function formatNarrationJson(blocks: NarrationBlock[]): string {
  const payload = blocks.map((b) => ({
    stepId: b.stepId,
    stepNumber: b.stepIndex + 1,
    label: b.label,
    text: b.text,
    estimatedDurationSec: Number(b.estimatedDurationSec.toFixed(2)),
    startSec: Number(b.startSec.toFixed(2)),
    endSec: Number(b.endSec.toFixed(2)),
  }));
  return JSON.stringify(payload, null, 2);
}

export function formatChaptersTxt(timeline: Timeline): string {
  return timeline.entries
    .map((e) => {
      const totalSec = Math.max(0, Math.floor(e.startSec));
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      const stamp = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      return `${stamp} ${e.title}`;
    })
    .join('\n');
}
