import type { ErrorDiagnosis, Expr, MistakeCompareAction, MistakeType } from '../types/algebra';
import { exprToString, parseExpr } from './parser';
import {
  absRat,
  addRat,
  formatRational,
  isNegative,
  isOne,
  isZero,
  makeRational,
} from './rational';
import {
  exprToPolynomial,
  formatMonomial,
  formatPolynomial,
  monomialDegree,
  monomialVarKey,
  verifyEquivalence,
} from './polynomial';

export interface MistakeCatalogEntry {
  type: MistakeType;
  title: string;
  wrongExpr: string;
  rightExpr: string;
  explanation: string;
  hint: string;
}

/**
 * Generates a realistic typical 7th-grade mistake for a given algebraic expression,
 * covering all 6 required mistake categories:
 * 1. partial_sign_flip (didn't change sign of second/subsequent term after minus before bracket)
 * 2. distribute_first_only (multiplied only the first term inside parentheses)
 * 3. multiply_sign_error (wrong sign when multiplying negatives: (-)*(-) wrongly written as -)
 * 4. combine_unlike_terms (added unlike terms like x + x^2 or 3x + 2)
 * 5. dropped_coeff_one (dropped coefficient 1 in x - 2x or 3x + x)
 * 6. x_plus_x_is_x2 (confused x + x = 2x with x * x = x^2)
 */
export function generateTypicalMistake(inputExpr: string | Expr): MistakeCompareAction {
  const expr = typeof inputExpr === 'string' ? parseExpr(inputExpr) : inputExpr;
  const rightPoly = exprToPolynomial(expr);
  const rightStr = formatPolynomial(rightPoly, true);
  const rawStr = exprToString(expr, { unicode: true });

  // Priority 1: Minus before bracket -> partial_sign_flip
  const minusMistake = tryPartialSignFlip(expr, rightStr);
  if (minusMistake) return minusMistake;

  // Priority 2: Multiplication by negative factor -> multiply_sign_error or distribute_first_only
  const distMistake = tryDistributeMistake(expr, rightStr);
  if (distMistake) return distMistake;

  // Priority 3: x + x -> x^2 mistake
  const xPlusXMistake = tryXPlusXIsX2(expr, rightStr);
  if (xPlusXMistake) return xPlusXMistake;

  // Priority 4: Dropped coefficient 1 (e.g. x - 2x = -2x or 3x + x = 3x)
  const droppedOne = tryDroppedCoeffOne(expr, rightStr);
  if (droppedOne) return droppedOne;

  // Priority 5: Combining unlike terms (e.g. x + x^2 -> 2x^2 or 3x + 2 -> 5x)
  const unlike = tryCombineUnlikeTerms(expr, rightStr);
  if (unlike) return unlike;

  // Fallback: sign error on last term
  if (rightPoly.terms.length >= 2) {
    const mutated = {
      terms: rightPoly.terms.map((t, i) =>
        i === rightPoly.terms.length - 1 ? { coeff: { num: -t.coeff.num, den: t.coeff.den }, vars: t.vars } : t
      ),
    };
    return {
      kind: 'mistake_compare',
      mistakeType: 'partial_sign_flip',
      mistakeTitle: 'Потеряли смену знака у последнего слагаемого',
      wrongExpr: formatPolynomial(mutated, true),
      rightExpr: rightStr,
      explanation: `В выражении ${rawStr} часто забывают поменять знак у последнего слагаемого. Проверяй знак каждого члена отдельно!`,
    };
  }

  return {
    kind: 'mistake_compare',
    mistakeType: 'x_plus_x_is_x2',
    mistakeTitle: 'Перепутали сложение и умножение степеней',
    wrongExpr: rightStr.includes('²') ? rightStr.replace('²', '³') : `${rightStr}²`,
    rightExpr: rightStr,
    explanation: 'При сложении подобных слагаемых показатели степеней не меняются — складываются только коэффициенты.',
  };
}

function tryPartialSignFlip(expr: Expr, rightStr: string): MistakeCompareAction | null {
  // Check standalone -(a - b)
  if (expr.kind === 'neg' && expr.expr.kind === 'group' && expr.expr.inner.kind === 'add') {
    const innerTerms = expr.expr.inner.terms;
    if (innerTerms.length >= 2) {
      // Mistake: only flipped first term, forgot to flip remaining terms!
      const wrongAst: Expr = {
        kind: 'add',
        terms: innerTerms.map((t, i) => ({
          sign: i === 0 ? ((t.sign === 1 ? -1 : 1) as 1 | -1) : t.sign,
          expr: t.expr,
        })),
      };
      const wrongStr = formatPolynomial(exprToPolynomial(wrongAst), true);
      if (wrongStr !== rightStr) {
        return {
          kind: 'mistake_compare',
          mistakeType: 'partial_sign_flip',
          mistakeTitle: 'Забыли поменять знак у второго слагаемого',
          wrongExpr: wrongStr,
          rightExpr: rightStr,
          explanation: 'Минус перед скобкой поменял знак только у первого слагаемого, а остальные переписали без изменений — так делать нельзя!',
        };
      }
    }
  }

  // Check Add with a negative group term like 5 - (3x - 2) or a - (b - c)
  if (expr.kind === 'add') {
    const idx = expr.terms.findIndex((t) => t.sign === -1 && t.expr.kind === 'group' && t.expr.inner.kind === 'add');
    if (idx !== -1) {
      const grp = expr.terms[idx].expr;
      if (grp.kind === 'group' && grp.inner.kind === 'add' && grp.inner.terms.length >= 2) {
        const wrongExpanded = grp.inner.terms.map((t, i) => ({
          sign: i === 0 ? ((t.sign === 1 ? -1 : 1) as 1 | -1) : t.sign,
          expr: t.expr,
        }));
        const wrongAst: Expr = {
          kind: 'add',
          terms: [
            ...expr.terms.slice(0, idx),
            ...wrongExpanded,
            ...expr.terms.slice(idx + 1),
          ],
        };
        const wrongStr = formatPolynomial(exprToPolynomial(wrongAst), true);
        if (wrongStr !== rightStr) {
          return {
            kind: 'mistake_compare',
            mistakeType: 'partial_sign_flip',
            mistakeTitle: 'Поменяли знак только у первого слагаемого в скобках',
            wrongExpr: wrongStr,
            rightExpr: rightStr,
            explanation: 'Знак «−» перед скобкой действует на КАЖДОЕ слагаемое внутри, а не только на первое.',
          };
        }
      }
    }
  }
  return null;
}

function tryDistributeMistake(expr: Expr, rightStr: string): MistakeCompareAction | null {
  const findTarget = (): { sign: 1 | -1; other: Expr[]; inner: Expr; prefixTerms: { sign: 1 | -1; expr: Expr }[]; suffixTerms: { sign: 1 | -1; expr: Expr }[] } | null => {
    if (expr.kind === 'neg' && expr.expr.kind === 'mul') {
      const gIdx = expr.expr.factors.findIndex((f) => f.kind === 'group');
      if (gIdx !== -1 && expr.expr.factors[gIdx].kind === 'group') {
        return {
          sign: -1,
          other: expr.expr.factors.filter((_, i) => i !== gIdx),
          inner: expr.expr.factors[gIdx].inner,
          prefixTerms: [],
          suffixTerms: [],
        };
      }
    }
    if (expr.kind === 'mul') {
      const gIdx = expr.factors.findIndex((f) => f.kind === 'group');
      if (gIdx !== -1 && expr.factors[gIdx].kind === 'group') {
        return {
          sign: 1,
          other: expr.factors.filter((_, i) => i !== gIdx),
          inner: expr.factors[gIdx].inner,
          prefixTerms: [],
          suffixTerms: [],
        };
      }
    }
    if (expr.kind === 'add') {
      for (let i = 0; i < expr.terms.length; i++) {
        const t = expr.terms[i];
        if (t.expr.kind === 'mul') {
          const gIdx = t.expr.factors.findIndex((f) => f.kind === 'group');
          if (gIdx !== -1 && t.expr.factors[gIdx].kind === 'group') {
            return {
              sign: t.sign,
              other: t.expr.factors.filter((_, k) => k !== gIdx),
              inner: t.expr.factors[gIdx].inner,
              prefixTerms: expr.terms.slice(0, i),
              suffixTerms: expr.terms.slice(i + 1),
            };
          }
        }
      }
    }
    return null;
  };

  const target = findTarget();
  if (!target || target.inner.kind !== 'add' || target.inner.terms.length < 2) return null;

  // If negative factor multiplying a bracket with a negative term -> multiply_sign_error
  if (target.sign === -1 && target.inner.terms.some((t) => t.sign === -1)) {
    const factorExpr: Expr = target.other.length === 1 ? target.other[0] : { kind: 'mul', factors: target.other };
    const wrongInner = target.inner.terms.map((t) => ({
      // Wrong: (-)*(-) kept as (-) instead of (+)
      sign: -1 as const,
      expr: { kind: 'mul' as const, factors: [factorExpr, t.expr] },
    }));
    const wrongAst: Expr = {
      kind: 'add',
      terms: [...target.prefixTerms, ...wrongInner, ...target.suffixTerms],
    };
    const wrongStr = formatPolynomial(exprToPolynomial(wrongAst), true);
    if (wrongStr !== rightStr) {
      return {
        kind: 'mistake_compare',
        mistakeType: 'multiply_sign_error',
        mistakeTitle: 'Ошибка знака: забыли, что «минус на минус даёт плюс»',
        wrongExpr: wrongStr,
        rightExpr: rightStr,
        explanation: 'При умножении отрицательного множителя на отрицательное слагаемое знак меняется на «+»!',
      };
    }
  }

  // Otherwise -> distribute_first_only
  const factorExpr: Expr = target.other.length === 1 ? target.other[0] : { kind: 'mul', factors: target.other };
  const wrongInner = target.inner.terms.map((t, idx) =>
    idx === 0
      ? { sign: (target.sign * t.sign) as 1 | -1, expr: { kind: 'mul' as const, factors: [factorExpr, t.expr] } }
      : { sign: t.sign, expr: t.expr }
  );
  const wrongAst: Expr = {
    kind: 'add',
    terms: [...target.prefixTerms, ...wrongInner, ...target.suffixTerms],
  };
  const wrongStr = formatPolynomial(exprToPolynomial(wrongAst), true);
  if (wrongStr !== rightStr) {
    return {
      kind: 'mistake_compare',
      mistakeType: 'distribute_first_only',
      mistakeTitle: 'Умножили только первое слагаемое в скобках',
      wrongExpr: wrongStr,
      rightExpr: rightStr,
      explanation: 'Множитель перед скобкой нужно умножить на КАЖДОЕ слагаемое внутри, а не только на первое.',
    };
  }
  return null;
}

function tryXPlusXIsX2(expr: Expr, rightStr: string): MistakeCompareAction | null {
  if (expr.kind !== 'add') return null;
  const polyTerms = expr.terms.map((t) => exprToPolynomial(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr));
  const monos = polyTerms.flatMap((p) => p.terms);
  // Check if there are >=2 positive terms with same single variable of degree 1
  const sameVarCounts = new Map<string, number>();
  for (const m of monos) {
    if (monomialDegree(m) === 1 && !isNegative(m.coeff)) {
      const k = monomialVarKey(m.vars);
      sameVarCounts.set(k, (sameVarCounts.get(k) ?? 0) + 1);
    }
  }
  for (const [varName, count] of sameVarCounts.entries()) {
    if (count >= 2 && monos.length === 2) {
      const wrongStr = `${varName}²`;
      if (wrongStr !== rightStr) {
        return {
          kind: 'mistake_compare',
          mistakeType: 'x_plus_x_is_x2',
          mistakeTitle: 'Перепутали сложение с умножением (x + x ≠ x²)',
          wrongExpr: wrongStr,
          rightExpr: rightStr,
          explanation: `Степень увеличивается только при умножении (${varName}·${varName} = ${varName}²). При сложении складываются коэффициенты!`,
        };
      }
    }
  }
  return null;
}

function tryDroppedCoeffOne(expr: Expr, rightStr: string): MistakeCompareAction | null {
  if (expr.kind !== 'add') return null;
  const monos = expr.terms.flatMap((t) =>
    exprToPolynomial(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr).terms
  );
  const hasImplicitOne = monos.some((m) => Object.keys(m.vars).length > 0 && isOne(absRat(m.coeff)));
  if (!hasImplicitOne) return null;

  // Drop the term with implicit 1 when summing coefficients
  const filtered = monos.filter((m) => !(Object.keys(m.vars).length > 0 && isOne(absRat(m.coeff))));
  if (filtered.length === 0) return null;
  const wrongStr = formatPolynomial({ terms: filtered }, true);
  if (wrongStr !== rightStr && wrongStr !== '0') {
    return {
      kind: 'mistake_compare',
      mistakeType: 'dropped_coeff_one',
      mistakeTitle: 'Забыли скрытый коэффициент 1 перед переменной',
      wrongExpr: wrongStr,
      rightExpr: rightStr,
      explanation: 'Перед одиночной буквой всегда стоит невидимая единица: x = 1x, а −x = −1x. Её обязательно нужно учитывать при счёте!',
    };
  }
  return null;
}

function tryCombineUnlikeTerms(expr: Expr, rightStr: string): MistakeCompareAction | null {
  const poly = exprToPolynomial(expr);
  if (poly.terms.length < 2) return null;
  const t0 = poly.terms[0];
  const t1 = poly.terms[1];
  const sumC = addRat(t0.coeff, t1.coeff);
  if (isZero(sumC)) return null;
  const wrongMono = { coeff: sumC, vars: t0.vars };
  const wrongStr = formatMonomial(wrongMono, { unicode: true });
  if (wrongStr !== rightStr) {
    return {
      kind: 'mistake_compare',
      mistakeType: 'combine_unlike_terms',
      mistakeTitle: 'Сложили неподобные слагаемые',
      wrongExpr: wrongStr,
      rightExpr: rightStr,
      explanation: `Слагаемые с разной буквенной частью или разными степенями складывать нельзя — например, ${formatMonomial(t0, { unicode: true })} и ${formatMonomial(t1, { unicode: true })} не являются подобными.`,
    };
  }
  return null;
}

/**
 * Generates an explicit example for each of the 6 mistake types (useful for tests and cheat sheets).
 */
export function getMistakeCatalog(): Record<MistakeType, MistakeCatalogEntry> {
  return {
    partial_sign_flip: {
      type: 'partial_sign_flip',
      title: 'Не поменяли знак у всех слагаемых в скобках',
      wrongExpr: '5 − 3x − 2 = 3 − 3x',
      rightExpr: '5 − 3x + 2 = −3x + 7',
      explanation: 'Минус перед скобкой меняет знак КАЖДОГО слагаемого внутри.',
      hint: 'Проверь знаки у каждого слагаемого после раскрытия скобок с минусом.',
    },
    distribute_first_only: {
      type: 'distribute_first_only',
      title: 'Умножили только первое слагаемое',
      wrongExpr: '3(x + 4) = 3x + 4',
      rightExpr: '3(x + 4) = 3x + 12',
      explanation: 'Множитель перед скобкой умножается на каждое слагаемое внутри.',
      hint: 'Проведи стрелку от множителя ко второму и последующим слагаемым.',
    },
    multiply_sign_error: {
      type: 'multiply_sign_error',
      title: 'Ошибка знака при умножении на отрицательное число',
      wrongExpr: '−6(2t − 3) = −12t − 18',
      rightExpr: '−6(2t − 3) = −12t + 18',
      explanation: 'При умножении двух отрицательных чисел получается плюс: (−6)·(−3) = +18.',
      hint: 'Вспомни таблицу знаков: (−)·(−) = +.',
    },
    combine_unlike_terms: {
      type: 'combine_unlike_terms',
      title: 'Сложили неподобные слагаемые',
      wrongExpr: 'x + x² = 2x²',
      rightExpr: 'x + x² (не упрощается)',
      explanation: 'У x и x² разные степени, поэтому они не подобны и не складываются.',
      hint: 'Сравни буквенную часть и степени: складывать можно только полностью одинаковые.',
    },
    dropped_coeff_one: {
      type: 'dropped_coeff_one',
      title: 'Потеряли коэффициент 1 перед буквой',
      wrongExpr: 'x − 2x = −2x',
      rightExpr: 'x − 2x = −x',
      explanation: 'x — это 1x, поэтому 1 − 2 = −1, а значит ответ −x.',
      hint: 'Допиши мысленно единицу перед буквой без числа.',
    },
    x_plus_x_is_x2: {
      type: 'x_plus_x_is_x2',
      title: 'Перепутали сложение и умножение (x + x = x²)',
      wrongExpr: 'x + x = x²',
      rightExpr: 'x + x = 2x',
      explanation: 'При сложении складываются коэффициенты (1 + 1 = 2), степень не меняется.',
      hint: 'x + x — это два икса (2x), а x² получается только при умножении x·x.',
    },
  };
}

/**
 * Diagnoses a student's own answer (for Template D «Разбор моей ошибки» and Trainer).
 */
export function diagnoseUserMistake(originalExprStr: string, userAnswerStr: string): ErrorDiagnosis {
  const origAst = parseExpr(originalExprStr);
  const userAst = parseExpr(userAnswerStr);
  const correctPoly = exprToPolynomial(origAst);
  const userPoly = exprToPolynomial(userAst);
  const correctStr = formatPolynomial(correctPoly, true);
  const userStr = exprToString(userAst, { unicode: true });

  if (verifyEquivalence(origAst, userAst, 20)) {
    return {
      isEquivalent: true,
      title: 'Выражения равносильны!',
      explanation: `Твой ответ «${userStr}» математически верен и совпадает с правильным результатом «${correctStr}».`,
      wrongExpr: userStr,
      correctExpr: correctStr,
      hint: 'Отличная работа! Знаки и коэффициенты посчитаны верно.',
    };
  }

  // Check against generated typical mistake first
  const typical = generateTypicalMistake(origAst);
  try {
    const typAst = parseExpr(typical.wrongExpr);
    if (verifyEquivalence(userAst, typAst, 10)) {
      return {
        isEquivalent: false,
        mistakeType: typical.mistakeType,
        title: typical.mistakeTitle,
        explanation: typical.explanation,
        wrongExpr: userStr,
        correctExpr: correctStr,
        hint: getMistakeCatalog()[typical.mistakeType].hint,
      };
    }
  } catch {
    // ignore parse issue
  }

  // Heuristic diagnosis by comparing polynomials
  // 1. Check x + x = x^2 (degree increased while original degree was lower)
  const maxOrigDeg = Math.max(0, ...correctPoly.terms.map(monomialDegree));
  const maxUserDeg = Math.max(0, ...userPoly.terms.map(monomialDegree));
  if (maxUserDeg > maxOrigDeg) {
    return {
      isEquivalent: false,
      mistakeType: 'x_plus_x_is_x2',
      title: 'Лишняя степень при сложении или умножении',
      explanation: `В твоём ответе «${userStr}» появилась степень ${maxUserDeg}, хотя в правильном ответе «${correctStr}» максимальная степень ${maxOrigDeg}. При сложении подобных степени не складываются!`,
      wrongExpr: userStr,
      correctExpr: correctStr,
      hint: 'Проверь, не сложил ли ты показатели степеней вместо коэффициентов.',
    };
  }

  // 2. Check if all variable parts match and magnitudes match, only sign differs -> sign error
  if (userPoly.terms.length === correctPoly.terms.length) {
    let signDiffs = 0;
    let sameVars = true;
    for (let i = 0; i < correctPoly.terms.length; i++) {
      const c = correctPoly.terms[i];
      const u = userPoly.terms[i];
      if (monomialVarKey(c.vars) !== monomialVarKey(u.vars)) {
        sameVars = false;
        break;
      }
      if (c.coeff.num === -u.coeff.num && c.coeff.den === u.coeff.den) {
        signDiffs++;
      }
    }
    if (sameVars && signDiffs > 0) {
      const hasMul = exprToString(origAst, { unicode: false }).includes('(');
      const mType: MistakeType = hasMul ? 'partial_sign_flip' : 'multiply_sign_error';
      return {
        isEquivalent: false,
        mistakeType: mType,
        title: 'Ошибка в знаке слагаемого',
        explanation: `Числа и буквы в ответе «${userStr}» почти верны, но у ${signDiffs === 1 ? 'одного слагаемого' : 'нескольких слагаемых'} перепутан знак. Правильный ответ: ${correctStr}.`,
        wrongExpr: userStr,
        correctExpr: correctStr,
        hint: 'Проверь раскрытие скобок со знаком «−» и правило «минус на минус даёт плюс».',
      };
    }
  }

  // 3. Check if user combined unlike terms (fewer terms than correct)
  if (userPoly.terms.length < correctPoly.terms.length) {
    return {
      isEquivalent: false,
      mistakeType: 'combine_unlike_terms',
      title: 'Пропало слагаемое или сложены неподобные',
      explanation: `В правильном ответе «${correctStr}» ${correctPoly.terms.length} слагаемых, а у тебя в «${userStr}» — ${userPoly.terms.length}. Возможно, ты сложил неподобные слагаемые или потерял одно из них.`,
      wrongExpr: userStr,
      correctExpr: correctStr,
      hint: 'Складывай только те слагаемые, у которых полностью одинаковая буквенная часть.',
    };
  }

  // 4. Coefficient mismatch (often dropped 1 or distributed only first term)
  const origStr = exprToString(origAst, { unicode: true });
  const isDroppedOne = origStr.includes('x') || origStr.includes('a') || origStr.includes('t');
  const diffDetails = correctPoly.terms
    .map((c) => {
      const match = userPoly.terms.find((u) => monomialVarKey(u.vars) === monomialVarKey(c.vars));
      if (!match) return `пропущено слагаемое ${formatMonomial(c, { unicode: true })}`;
      if (match.coeff.num * c.coeff.den !== c.coeff.num * match.coeff.den) {
        return `у ${monomialVarKey(c.vars) || 'числа'} должно быть ${formatRational(c.coeff)}, а получилось ${formatRational(match.coeff)}`;
      }
      return null;
    })
    .filter(Boolean)
    .join('; ');

  return {
    isEquivalent: false,
    mistakeType: isDroppedOne ? 'dropped_coeff_one' : 'distribute_first_only',
    title: 'Неверный коэффициент в ответе',
    explanation: `В ответе «${userStr}» допущена ошибка вычисления: ${diffDetails || `должно получиться ${correctStr}`}.`,
    wrongExpr: userStr,
    correctExpr: correctStr,
    hint: 'Перепроверь умножение каждого слагаемого и не забывай скрытый коэффициент 1 перед буквой.',
  };
}

export function makeRationalZero() {
  return makeRational(0);
}
