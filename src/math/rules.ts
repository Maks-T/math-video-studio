import type {
  DistributeArcAction,
  Expr,
  LikeGroupAction,
  Monomial,
  RuleDefinition,
  SignFlipAction,
  SignedTerm,
  Step,
} from '../types/algebra';
import { cloneExpr, exprToString } from './parser';
import {
  absRat,
  addRat,
  isNegative,
  isZero,
  makeRational,
} from './rational';
import {
  compareMonomialOrder,
  exprToPolynomial,
  extractMonomialFromSimpleExpr,
  formatCoeffSum,
  formatMonomial,
  formatVarPart,
  isSimpleMonomialExpr,
  monomialToExpr,
  monomialToUnsignedExpr,
  monomialVarKey,
  multiplyMonomials,
  polynomialToExpr,
} from './polynomial';

function toSignedTerms(expr: Expr): SignedTerm[] {
  if (expr.kind === 'add') return expr.terms;
  if (expr.kind === 'neg') return [{ sign: -1, expr: expr.expr }];
  return [{ sign: 1, expr }];
}

function fromSignedTerms(terms: SignedTerm[]): Expr {
  if (terms.length === 0) return { kind: 'number', value: makeRational(0) };
  if (terms.length === 1) {
    return terms[0].sign === -1 ? { kind: 'neg', expr: terms[0].expr } : terms[0].expr;
  }
  return { kind: 'add', terms };
}

function hasAnyGroup(expr: Expr): boolean {
  switch (expr.kind) {
    case 'group':
      return true;
    case 'neg':
      return hasAnyGroup(expr.expr);
    case 'pow':
      return hasAnyGroup(expr.base);
    case 'mul':
      return expr.factors.some(hasAnyGroup);
    case 'div':
      return hasAnyGroup(expr.num) || hasAnyGroup(expr.den);
    case 'add':
      return expr.terms.some((t) => hasAnyGroup(t.expr));
    default:
      return false;
  }
}

function isPureGroupOf(expr: Expr): Expr | null {
  return expr.kind === 'group' ? expr.inner : null;
}

function findMulWithGroup(expr: Expr): { otherFactors: Expr[]; groupIdx: number; groupInner: Expr } | null {
  if (expr.kind !== 'mul') return null;
  const groupIdx = expr.factors.findIndex((f) => f.kind === 'group');
  if (groupIdx === -1) return null;
  const g = expr.factors[groupIdx];
  if (g.kind !== 'group') return null;
  const otherFactors = expr.factors.filter((_, i) => i !== groupIdx);
  return { otherFactors, groupIdx, groupInner: g.inner };
}

function buildSignFlipActions(inner: Expr): { actions: SignFlipAction[]; expanded: SignedTerm[] } {
  const innerTerms = toSignedTerms(inner);
  const actions: SignFlipAction[] = [];
  const expanded: SignedTerm[] = [];

  innerTerms.forEach((t, idx) => {
    const bodyStr = exprToString(t.expr, { unicode: true });
    const origSign: '+' | '−' = t.sign === 1 ? '+' : '−';
    const newSignNum: 1 | -1 = t.sign === 1 ? -1 : 1;
    const newSign: '+' | '−' = newSignNum === 1 ? '+' : '−';
    const hadHiddenPlus = idx === 0 && t.sign === 1;
    actions.push({
      kind: 'sign_flip',
      termLabel: bodyStr,
      originalSign: origSign,
      hadHiddenPlus,
      newSign,
      resultTerm: `${newSign === '−' ? '−' : '+'}${bodyStr}`,
    });
    expanded.push({ sign: newSignNum, expr: cloneExpr(t.expr) });
  });

  return { actions, expanded };
}

function buildDistributeTerms(
  sign: 1 | -1,
  otherFactors: Expr[],
  groupInner: Expr
): { actions: DistributeArcAction[]; expanded: SignedTerm[]; factorLabel: string; hasNegFactor: boolean } {
  // Check if otherFactors form a single monomial (or negative monomial)
  const rawFactorExpr: Expr =
    otherFactors.length === 1 ? otherFactors[0] : { kind: 'mul', factors: otherFactors };
  const signedFactorExpr: Expr = sign === -1 ? { kind: 'neg', expr: rawFactorExpr } : rawFactorExpr;

  const monoFactor = extractMonomialFromSimpleExpr(signedFactorExpr);
  const innerTerms = toSignedTerms(groupInner);

  // Case 1: Monomial × Polynomial
  if (monoFactor) {
    const factorLabel = formatMonomial(monoFactor, { unicode: true });
    const factorSign: '+' | '−' = isNegative(monoFactor.coeff) ? '−' : '+';
    const actions: DistributeArcAction[] = [];
    const expanded: SignedTerm[] = [];

    for (const t of innerTerms) {
      const targetMono = extractMonomialFromSimpleExpr(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr);
      const targetSign: '+' | '−' = t.sign === -1 ? '−' : '+';
      const targetTermLabel = exprToString(t.expr, { unicode: true });

      if (targetMono) {
        const prod = multiplyMonomials(monoFactor, targetMono);
        const resSignNum: 1 | -1 = isNegative(prod.coeff) ? -1 : 1;
        const resSign: '+' | '−' = resSignNum === -1 ? '−' : '+';
        const resStr = formatMonomial(prod, { unicode: true });
        actions.push({
          kind: 'distribute_arc',
          factorLabel,
          factorSign,
          targetTermLabel,
          targetSign,
          resultSign: resSign,
          resultTerm: resStr,
        });
        if (!isZero(prod.coeff)) {
          expanded.push({ sign: resSignNum, expr: monomialToUnsignedExpr(prod) });
        }
      } else {
        const resSignNum: 1 | -1 = (isNegative(monoFactor.coeff) ? -1 : 1) * t.sign === -1 ? -1 : 1;
        const resSign: '+' | '−' = resSignNum === -1 ? '−' : '+';
        const absFactorExpr = monomialToUnsignedExpr({ coeff: absRat(monoFactor.coeff), vars: monoFactor.vars });
        const combined: Expr = { kind: 'mul', factors: [absFactorExpr, cloneExpr(t.expr)] };
        const resStr = `${resSign === '−' ? '−' : ''}${exprToString(combined, { unicode: true })}`;
        actions.push({
          kind: 'distribute_arc',
          factorLabel,
          factorSign,
          targetTermLabel,
          targetSign,
          resultSign: resSign,
          resultTerm: resStr,
        });
        expanded.push({ sign: resSignNum, expr: combined });
      }
    }

    return {
      actions,
      expanded,
      factorLabel,
      hasNegFactor: factorSign === '−',
    };
  }

  // Case 2: Polynomial × Polynomial — e.g. (a + b)(c + d)
  const firstFactor = otherFactors[0];
  const restOther = otherFactors.slice(1);
  const leftPolyExpr = firstFactor.kind === 'group' ? firstFactor.inner : firstFactor;
  const leftTerms = toSignedTerms(leftPolyExpr);
  const actions: DistributeArcAction[] = [];
  const expanded: SignedTerm[] = [];

  for (const lt of leftTerms) {
    const effLeftSign: 1 | -1 = (sign * lt.sign) as 1 | -1;
    const leftMono = extractMonomialFromSimpleExpr(
      effLeftSign === -1 ? { kind: 'neg', expr: lt.expr } : lt.expr
    );
    const leftLabel = leftMono
      ? formatMonomial(leftMono, { unicode: true })
      : `${effLeftSign === -1 ? '−' : ''}${exprToString(lt.expr, { unicode: true })}`;
    const leftSignStr: '+' | '−' = effLeftSign === -1 ? '−' : '+';

    for (const rt of innerTerms) {
      const rightMono = extractMonomialFromSimpleExpr(rt.sign === -1 ? { kind: 'neg', expr: rt.expr } : rt.expr);
      const rtSignStr: '+' | '−' = rt.sign === -1 ? '−' : '+';
      const rtLabel = exprToString(rt.expr, { unicode: true });

      if (leftMono && rightMono && restOther.length === 0) {
        const prod = multiplyMonomials(leftMono, rightMono);
        const resSignNum: 1 | -1 = isNegative(prod.coeff) ? -1 : 1;
        const resSign: '+' | '−' = resSignNum === -1 ? '−' : '+';
        const resStr = formatMonomial(prod, { unicode: true });
        actions.push({
          kind: 'distribute_arc',
          factorLabel: leftLabel,
          factorSign: leftSignStr,
          targetTermLabel: rtLabel,
          targetSign: rtSignStr,
          resultSign: resSign,
          resultTerm: resStr,
        });
        if (!isZero(prod.coeff)) {
          expanded.push({ sign: resSignNum, expr: monomialToUnsignedExpr(prod) });
        }
      } else {
        const resSignNum: 1 | -1 = (effLeftSign * rt.sign) as 1 | -1;
        const resSign: '+' | '−' = resSignNum === -1 ? '−' : '+';
        const prodExpr: Expr = {
          kind: 'mul',
          factors: [cloneExpr(lt.expr), cloneExpr(rt.expr), ...restOther.map(cloneExpr)],
        };
        actions.push({
          kind: 'distribute_arc',
          factorLabel: leftLabel,
          factorSign: leftSignStr,
          targetTermLabel: rtLabel,
          targetSign: rtSignStr,
          resultSign: resSign,
          resultTerm: `${resSign === '−' ? '−' : ''}${exprToString(prodExpr, { unicode: true })}`,
        });
        expanded.push({ sign: resSignNum, expr: prodExpr });
      }
    }
  }

  return {
    actions,
    expanded,
    factorLabel: exprToString(signedFactorExpr, { unicode: true }),
    hasNegFactor: sign === -1 || leftTerms.some((t) => t.sign === -1),
  };
}

/**
 * Recursively tries to simplify inside the deepest nested parentheses first (inside-out),
 * exactly as taught in the 7th grade algebra textbook.
 */
function tryApplyInsideNestedGroup(
  expr: Expr,
  applyDirect: (sub: Expr) => { nextExpr: Expr; step: Omit<Step, 'id' | 'durationSec' | 'narration'> } | null
): { nextExpr: Expr; step: Omit<Step, 'id' | 'durationSec' | 'narration'> } | null {
  if (expr.kind === 'group') {
    if (hasAnyGroup(expr.inner)) {
      const innerRes = tryApplyInsideNestedGroup(expr.inner, applyDirect) ?? applyDirect(expr.inner);
      if (innerRes) {
        const nextExpr: Expr = { kind: 'group', inner: innerRes.nextExpr };
        return {
          nextExpr,
          step: {
            ...innerRes.step,
            title: `${innerRes.step.title} (внутренние скобки)`,
            exprBefore: exprToString(expr, { unicode: true }),
            exprAfter: exprToString(nextExpr, { unicode: true }),
            exprBeforeAst: expr,
            exprAfterAst: nextExpr,
          },
        };
      }
    }
    return null;
  }
  if (expr.kind === 'neg') {
    const res = tryApplyInsideNestedGroup(expr.expr, applyDirect);
    if (res) {
      const nextExpr: Expr = { kind: 'neg', expr: res.nextExpr };
      return {
        nextExpr,
        step: {
          ...res.step,
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
        },
      };
    }
    return null;
  }
  if (expr.kind === 'mul') {
    for (let i = 0; i < expr.factors.length; i++) {
      const res = tryApplyInsideNestedGroup(expr.factors[i], applyDirect);
      if (res) {
        const nextFactors = expr.factors.map((f, idx) => (idx === i ? res.nextExpr : cloneExpr(f)));
        const nextExpr: Expr = { kind: 'mul', factors: nextFactors };
        return {
          nextExpr,
          step: {
            ...res.step,
            exprBefore: exprToString(expr, { unicode: true }),
            exprAfter: exprToString(nextExpr, { unicode: true }),
            exprBeforeAst: expr,
            exprAfterAst: nextExpr,
          },
        };
      }
    }
    return null;
  }
  if (expr.kind === 'add') {
    for (let i = 0; i < expr.terms.length; i++) {
      const res = tryApplyInsideNestedGroup(expr.terms[i].expr, applyDirect);
      if (res) {
        const nextTerms = expr.terms.map((t, idx) =>
          idx === i ? { sign: t.sign, expr: res.nextExpr } : { sign: t.sign, expr: cloneExpr(t.expr) }
        );
        const nextExpr: Expr = { kind: 'add', terms: nextTerms };
        return {
          nextExpr,
          step: {
            ...res.step,
            exprBefore: exprToString(expr, { unicode: true }),
            exprAfter: exprToString(nextExpr, { unicode: true }),
            exprBeforeAst: expr,
            exprAfterAst: nextExpr,
          },
        };
      }
    }
  }
  return null;
}

// Rule 1: Minus before parentheses
const expandMinusRule: RuleDefinition = {
  id: 'expand_minus',
  stepType: 'expand_minus',
  name: 'Минус перед скобкой',
  shortRule: 'Минус перед скобкой меняет знак каждого слагаемого внутри на противоположный.',
  sceneTemplate: 'minus_fly_flip',
  narrationTemplates: [
    'Смотри внимательно: перед скобкой стоит минус. Он меняет все знаки внутри на противоположные.',
    'Здесь перед скобкой минус — самый коварный момент! Меняем знак у каждого слагаемого внутри по очереди.',
    'Раскрываем скобки со знаком минус. Каждое слагаемое внутри меняет свой знак: плюс становится минусом, а минус — плюсом.',
  ],
  match(expr: Expr): boolean {
    if (expr.kind === 'neg' && expr.expr.kind === 'group') return true;
    if (expr.kind === 'add') {
      return expr.terms.some((t) => t.sign === -1 && t.expr.kind === 'group');
    }
    return false;
  },
  apply(expr: Expr) {
    if (expr.kind === 'neg' && expr.expr.kind === 'group') {
      const { actions, expanded } = buildSignFlipActions(expr.expr.inner);
      const nextExpr = fromSignedTerms(expanded);
      return {
        nextExpr,
        step: {
          type: 'expand_minus',
          title: 'Раскрываем скобки с минусом',
          ruleName: 'Минус перед скобкой',
          ruleShort: 'Меняем знак у каждого слагаемого внутри скобок (скрытый «+» у первого тоже становится «−»).',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions,
          animation: 'minus_fly_flip',
          zoomTarget: true,
        },
      };
    }

    if (expr.kind === 'add') {
      const idx = expr.terms.findIndex((t) => t.sign === -1 && t.expr.kind === 'group');
      if (idx === -1) return null;
      const target = expr.terms[idx];
      const inner = isPureGroupOf(target.expr)!;
      const { actions, expanded } = buildSignFlipActions(inner);
      const nextTerms: SignedTerm[] = [
        ...expr.terms.slice(0, idx).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
        ...expanded,
        ...expr.terms.slice(idx + 1).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
      ];
      const nextExpr = fromSignedTerms(nextTerms);
      return {
        nextExpr,
        step: {
          type: 'expand_minus',
          title: 'Раскрываем скобки с минусом',
          ruleName: 'Минус перед скобкой',
          ruleShort: 'Знак «−» перед скобкой меняет знак каждого слагаемого внутри на противоположный.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions,
          animation: 'minus_fly_flip',
          zoomTarget: true,
        },
      };
    }
    return null;
  },
};

// Rule 2: Plus before parentheses (or leading standalone group)
const expandPlusRule: RuleDefinition = {
  id: 'expand_plus',
  stepType: 'expand_plus',
  name: 'Плюс перед скобкой',
  shortRule: 'Если перед скобкой стоит плюс, просто убираем скобки — все знаки внутри сохраняются.',
  sceneTemplate: 'plus_dissolve',
  narrationTemplates: [
    'Перед скобкой стоит плюс, а значит, мы просто убираем скобки. Все знаки внутри остаются прежними.',
    'Раскрываем скобки с плюсом: знаки не меняются, слагаемые просто выходят из скобок.',
    'Здесь перед скобками плюс — ничего менять не нужно, переписываем все слагаемые с их знаками.',
  ],
  match(expr: Expr): boolean {
    if (expr.kind === 'group') return true;
    if (expr.kind === 'add') {
      return expr.terms.some((t) => t.sign === 1 && t.expr.kind === 'group');
    }
    return false;
  },
  apply(expr: Expr) {
    if (expr.kind === 'group') {
      const nextExpr = cloneExpr(expr.inner);
      return {
        nextExpr,
        step: {
          type: 'expand_plus',
          title: 'Убираем скобки с плюсом',
          ruleName: 'Плюс перед скобкой',
          ruleShort: 'Знаки внутри скобок не меняются.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions: [],
          animation: 'plus_dissolve',
        },
      };
    }
    if (expr.kind === 'add') {
      const idx = expr.terms.findIndex((t) => t.sign === 1 && t.expr.kind === 'group');
      if (idx === -1) return null;
      const inner = isPureGroupOf(expr.terms[idx].expr)!;
      const expanded = toSignedTerms(inner).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) }));
      const nextTerms: SignedTerm[] = [
        ...expr.terms.slice(0, idx).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
        ...expanded,
        ...expr.terms.slice(idx + 1).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
      ];
      const nextExpr = fromSignedTerms(nextTerms);
      return {
        nextExpr,
        step: {
          type: 'expand_plus',
          title: 'Раскрываем скобки с плюсом',
          ruleName: 'Плюс перед скобкой',
          ruleShort: 'Перед скобкой стоит плюс — убираем скобки, все знаки сохраняются.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions: [],
          animation: 'plus_dissolve',
        },
      };
    }
    return null;
  },
};

// Rule 3: Distribute factor (monomial or polynomial) over parentheses
const distributeRule: RuleDefinition = {
  id: 'distribute',
  stepType: 'distribute',
  name: 'Умножение на скобку',
  shortRule: 'Умножаем множитель на каждое слагаемое в скобках по очереди, внимательно следя за знаками.',
  sceneTemplate: 'distribute_arcs',
  narrationTemplates: [
    'Теперь умножаем множитель на каждое слагаемое внутри скобок по очереди. Не забывай про правило знаков!',
    'Применяем распределительное свойство: проводим дуги от множителя к каждому слагаемому в скобках.',
    'Раскрываем скобки умножением: каждый член в скобках умножаем на общий множитель.',
  ],
  match(expr: Expr): boolean {
    if (expr.kind === 'mul' && findMulWithGroup(expr) !== null) return true;
    if (expr.kind === 'neg' && expr.expr.kind === 'mul' && findMulWithGroup(expr.expr) !== null) return true;
    if (expr.kind === 'add') {
      return expr.terms.some((t) => findMulWithGroup(t.expr) !== null);
    }
    return false;
  },
  apply(expr: Expr) {
    if (expr.kind === 'mul') {
      const info = findMulWithGroup(expr);
      if (!info) return null;
      const { actions, expanded, hasNegFactor } = buildDistributeTerms(1, info.otherFactors, info.groupInner);
      const nextExpr = fromSignedTerms(expanded);
      return {
        nextExpr,
        step: {
          type: 'distribute',
          title: 'Умножаем на скобку',
          ruleName: 'Распределительное свойство',
          ruleShort: hasNegFactor
            ? 'Умножаем на каждое слагаемое. Помни: минус на минус даёт плюс, минус на плюс — минус.'
            : 'Умножаем множитель на каждое слагаемое внутри скобок по очереди.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions,
          animation: 'distribute_arcs',
          zoomTarget: true,
        },
      };
    }

    if (expr.kind === 'neg' && expr.expr.kind === 'mul') {
      const info = findMulWithGroup(expr.expr);
      if (!info) return null;
      const { actions, expanded } = buildDistributeTerms(-1, info.otherFactors, info.groupInner);
      const nextExpr = fromSignedTerms(expanded);
      return {
        nextExpr,
        step: {
          type: 'distribute',
          title: 'Умножаем на скобку (отрицательный множитель)',
          ruleName: 'Умножение с минусом',
          ruleShort: 'Отрицательный множитель умножается на каждое слагаемое: (−)·(+) = −, (−)·(−) = +.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions,
          animation: 'distribute_arcs',
          zoomTarget: true,
        },
      };
    }

    if (expr.kind === 'add') {
      const idx = expr.terms.findIndex((t) => findMulWithGroup(t.expr) !== null);
      if (idx === -1) return null;
      const target = expr.terms[idx];
      const info = findMulWithGroup(target.expr)!;
      const { actions, expanded, hasNegFactor } = buildDistributeTerms(
        target.sign,
        info.otherFactors,
        info.groupInner
      );
      const nextTerms: SignedTerm[] = [
        ...expr.terms.slice(0, idx).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
        ...expanded,
        ...expr.terms.slice(idx + 1).map((t) => ({ sign: t.sign, expr: cloneExpr(t.expr) })),
      ];
      const nextExpr = fromSignedTerms(nextTerms);
      return {
        nextExpr,
        step: {
          type: 'distribute',
          title: hasNegFactor ? 'Умножаем на скобку (со знаком минус)' : 'Умножаем на скобку',
          ruleName: hasNegFactor ? 'Умножение с отрицательным множителем' : 'Распределительное свойство',
          ruleShort: hasNegFactor
            ? 'Умножаем отрицательный множитель на каждое слагаемое: (−)·(+) = −, (−)·(−) = +.'
            : 'Умножаем множитель на каждое слагаемое в скобках.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions,
          animation: 'distribute_arcs',
          zoomTarget: true,
        },
      };
    }
    return null;
  },
};

// Rule 4: Multiply / simplify monomial products & powers of groups
function needsMonomialSimplification(term: Expr): boolean {
  if (term.kind === 'pow' && (term.base.kind === 'group' || term.base.kind === 'mul' || term.base.kind === 'number')) {
    return true;
  }
  if (term.kind === 'mul') {
    let numCount = 0;
    const seenVars = new Set<string>();
    for (const f of term.factors) {
      if (f.kind === 'number') {
        numCount++;
        if (numCount > 1) return true;
      } else if (f.kind === 'var') {
        if (seenVars.has(f.name)) return true;
        seenVars.add(f.name);
      } else if (f.kind === 'pow' && f.base.kind === 'var') {
        if (seenVars.has(f.base.name)) return true;
        seenVars.add(f.base.name);
      } else if (f.kind === 'neg' || f.kind === 'mul' || f.kind === 'pow') {
        return true;
      }
    }
  }
  return false;
}

const multiplyMonomialsRule: RuleDefinition = {
  id: 'multiply_monomials',
  stepType: 'multiply_monomials',
  name: 'Умножение одночленов',
  shortRule: 'Перемножаем числовые коэффициенты, а показатели степеней одинаковых переменных складываем.',
  sceneTemplate: 'monomial_combine',
  narrationTemplates: [
    'Упрощаем произведения одночленов: перемножаем числа и складываем показатели степеней одинаковых букв.',
    'Приводим одночлены к стандартному виду: коэффициенты перемножаются, а степени с одинаковым основанием складываются.',
  ],
  match(expr: Expr): boolean {
    if (expr.kind === 'pow' && expr.base.kind === 'group') return true;
    const terms = toSignedTerms(expr);
    return terms.some((t) => needsMonomialSimplification(t.expr));
  },
  apply(expr: Expr) {
    if (expr.kind === 'pow' && expr.base.kind === 'group') {
      const poly = exprToPolynomial(expr);
      const nextExpr = polynomialToExpr(poly);
      return {
        nextExpr,
        step: {
          type: 'multiply_monomials',
          title: 'Возводим в степень',
          ruleName: 'Степень одночлена / многочлена',
          ruleShort: 'Возводим множители в степень и перемножаем.',
          exprBefore: exprToString(expr, { unicode: true }),
          exprAfter: exprToString(nextExpr, { unicode: true }),
          exprBeforeAst: expr,
          exprAfterAst: nextExpr,
          actions: [],
          animation: 'monomial_combine',
        },
      };
    }

    const terms = toSignedTerms(expr);
    let changed = false;
    const nextTerms: SignedTerm[] = [];

    for (const t of terms) {
      if (needsMonomialSimplification(t.expr)) {
        const subPoly = exprToPolynomial(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr);
        for (const m of subPoly.terms) {
          nextTerms.push({
            sign: isNegative(m.coeff) ? -1 : 1,
            expr: monomialToUnsignedExpr(m),
          });
        }
        changed = true;
      } else {
        nextTerms.push({ sign: t.sign, expr: cloneExpr(t.expr) });
      }
    }

    if (!changed) return null;
    const nextExpr = fromSignedTerms(nextTerms);
    return {
      nextExpr,
      step: {
        type: 'multiply_monomials',
        title: 'Умножаем одночлены',
        ruleName: 'Умножение одночленов',
        ruleShort: 'Коэффициенты перемножаются, а показатели степеней одинаковых переменных складываются.',
        exprBefore: exprToString(expr, { unicode: true }),
        exprAfter: exprToString(nextExpr, { unicode: true }),
        exprBeforeAst: expr,
        exprAfterAst: nextExpr,
        actions: [],
        animation: 'monomial_combine',
      },
    };
  },
};

// Rule 5: Collect like terms
const LIKE_SHAPES: Array<'underline' | 'double' | 'wave' | 'box'> = ['underline', 'double', 'wave', 'box'];

const collectLikeRule: RuleDefinition = {
  id: 'collect_like',
  stepType: 'collect_like',
  name: 'Приведение подобных слагаемых',
  shortRule: 'Складываем коэффициенты у слагаемых с одинаковой буквенной частью (учитывая степени!).',
  sceneTemplate: 'like_terms_slide',
  narrationTemplates: [
    'Находим подобные слагаемые — те, у которых одинаковая буквенная часть и степени. Складываем их коэффициенты.',
    'Теперь приводим подобные слагаемые: объединяем группы с одинаковыми буквами и считаем коэффициенты.',
    'Группируем подобные слагаемые по буквенной части и складываем числа перед ними.',
  ],
  match(expr: Expr): boolean {
    if (hasAnyGroup(expr)) return false;
    if (expr.kind !== 'add') return false;
    const seen = new Set<string>();
    for (const t of expr.terms) {
      if (!isSimpleMonomialExpr(t.expr)) return false;
      const m = extractMonomialFromSimpleExpr(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr);
      if (!m) return false;
      const key = monomialVarKey(m.vars);
      if (seen.has(key)) return true;
      seen.add(key);
    }
    return false;
  },
  apply(expr: Expr) {
    if (expr.kind !== 'add') return null;

    interface Bucket {
      key: string;
      vars: Record<string, number>;
      monos: Monomial[];
      order: number;
    }

    const buckets = new Map<string, Bucket>();
    let orderCounter = 0;

    for (const t of expr.terms) {
      const m = extractMonomialFromSimpleExpr(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr);
      if (!m) return null;
      const key = monomialVarKey(m.vars);
      const existing = buckets.get(key);
      if (existing) {
        existing.monos.push(m);
      } else {
        buckets.set(key, { key, vars: { ...m.vars }, monos: [m], order: orderCounter++ });
      }
    }

    const actions: LikeGroupAction[] = [];
    const resultMonos: Monomial[] = [];
    let colorIdx = 0;

    const orderedBuckets = Array.from(buckets.values()).sort((a, b) => a.order - b.order);

    for (const b of orderedBuckets) {
      const sumCoeff = b.monos.reduce((acc, m) => addRat(acc, m.coeff), makeRational(0));
      const combined: Monomial = { coeff: sumCoeff, vars: b.vars };
      if (b.monos.length >= 2) {
        const varPartLabel = formatVarPart(b.vars, true) || 'числа';
        actions.push({
          kind: 'like_group',
          groupKey: b.key || 'const',
          varPartLabel,
          colorIndex: colorIdx,
          shape: LIKE_SHAPES[colorIdx % LIKE_SHAPES.length],
          terms: b.monos.map((m) => formatMonomial(m, { unicode: true })),
          coeffExpression: formatCoeffSum(b.monos.map((m) => m.coeff)),
          resultTerm: isZero(sumCoeff) ? '0' : formatMonomial(combined, { unicode: true }),
        });
        colorIdx++;
      }
      if (!isZero(sumCoeff)) {
        resultMonos.push(combined);
      }
    }

    if (actions.length === 0) return null;

    const nextExpr =
      resultMonos.length === 0
        ? ({ kind: 'number', value: makeRational(0) } as Expr)
        : resultMonos.length === 1
          ? monomialToExpr(resultMonos[0])
          : ({
              kind: 'add',
              terms: resultMonos.map((m) => ({
                sign: isNegative(m.coeff) ? -1 : 1,
                expr: monomialToUnsignedExpr(m),
              })),
            } as Expr);

    return {
      nextExpr,
      step: {
        type: 'collect_like',
        title: 'Приводим подобные слагаемые',
        ruleName: 'Подобные слагаемые',
        ruleShort: 'Одинаковая буквенная часть и степени — складываем коэффициенты. Разные степени не складываются!',
        exprBefore: exprToString(expr, { unicode: true }),
        exprAfter: exprToString(nextExpr, { unicode: true }),
        exprBeforeAst: expr,
        exprAfterAst: nextExpr,
        actions,
        animation: 'like_terms_slide',
      },
    };
  },
};

// Rule 6: Sort polynomial into standard form
const sortStandardRule: RuleDefinition = {
  id: 'sort_standard',
  stepType: 'sort_standard',
  name: 'Стандартный вид многочлена',
  shortRule: 'Записываем слагаемые в порядке убывания степеней, а при равных степенях — по алфавиту.',
  sceneTemplate: 'standard_sort',
  narrationTemplates: [
    'Запишем многочлен в стандартном виде — от старших степеней к младшим.',
    'Наводим порядок: ставим члены многочлена по убыванию степеней.',
  ],
  match(expr: Expr): boolean {
    if (hasAnyGroup(expr)) return false;
    if (expr.kind !== 'add') return false;
    const monos: Monomial[] = [];
    for (const t of expr.terms) {
      const m = extractMonomialFromSimpleExpr(t.sign === -1 ? { kind: 'neg', expr: t.expr } : t.expr);
      if (!m) return false;
      monos.push(m);
    }
    const sorted = [...monos].sort(compareMonomialOrder);
    for (let i = 0; i < monos.length; i++) {
      if (monomialVarKey(monos[i].vars) !== monomialVarKey(sorted[i].vars)) {
        return true;
      }
    }
    return false;
  },
  apply(expr: Expr) {
    const poly = exprToPolynomial(expr);
    const nextExpr = polynomialToExpr(poly);
    const beforeStr = exprToString(expr, { unicode: true });
    const afterStr = exprToString(nextExpr, { unicode: true });
    if (beforeStr === afterStr) return null;
    return {
      nextExpr,
      step: {
        type: 'sort_standard',
        title: 'Записываем в стандартном виде',
        ruleName: 'Стандартный вид многочлена',
        ruleShort: 'Сначала члены с большей степенью, в конце — свободное число.',
        exprBefore: beforeStr,
        exprAfter: afterStr,
        exprBeforeAst: expr,
        exprAfterAst: nextExpr,
        actions: [],
        animation: 'standard_sort',
      },
    };
  },
};

export const ALGEBRA_RULES: RuleDefinition[] = [
  expandMinusRule,
  expandPlusRule,
  distributeRule,
  multiplyMonomialsRule,
  collectLikeRule,
  sortStandardRule,
];

/**
 * Applies the next textbook rule to an expression, handling nested parentheses inside-out first.
 */
export function applyNextRule(
  expr: Expr
): { nextExpr: Expr; step: Omit<Step, 'id' | 'durationSec' | 'narration'>; rule: RuleDefinition } | null {
  const applyBracketRulesDirect = (sub: Expr) => {
    for (const rule of [expandMinusRule, expandPlusRule, distributeRule, multiplyMonomialsRule]) {
      if (rule.match(sub)) {
        const res = rule.apply(sub);
        if (res) return res;
      }
    }
    return null;
  };

  // 1. Inside-out: if any parenthesis contains nested parentheses, expand innermost first
  const nestedRes = tryApplyInsideNestedGroup(expr, applyBracketRulesDirect);
  if (nestedRes) {
    const matchedRule = ALGEBRA_RULES.find((r) => r.stepType === nestedRes.step.type) ?? expandMinusRule;
    return { ...nestedRes, rule: matchedRule };
  }

  // 2. Otherwise apply top-level rules in textbook order
  for (const rule of ALGEBRA_RULES) {
    if (rule.match(expr)) {
      const res = rule.apply(expr);
      if (res) {
        return { ...res, rule };
      }
    }
  }

  return null;
}
