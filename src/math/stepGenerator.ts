import type { Expr, SignFlipAction, Step, DistributeArcAction, LikeGroupAction } from '../types/algebra';
import { collectVars, evaluateExpr, exprToString, parseExpr } from './parser';
import { formatPolynomial, exprToPolynomial, verifyEquivalence } from './polynomial';
import { applyNextRule } from './rules';
import { estimateSpeechDurationSec, sanitizeSpokenText, spokenMath } from './spokenMath';

export interface StepGenOptions {
  wpm?: number;
  narrationVariant?: number;
  customDict?: Record<string, string>;
  strictInvariant?: boolean;
}

function buildStepNarration(
  step: Omit<Step, 'id' | 'durationSec' | 'narration'>,
  templates: string[],
  variant: number,
  customDict: Record<string, string>
): string {
  const lead = templates[Math.abs(variant) % templates.length] ?? '';
  const spokenAfter = spokenMath(step.exprAfter, customDict);

  if (step.type === 'expand_minus') {
    const flips = step.actions.filter((a): a is SignFlipAction => a.kind === 'sign_flip');
    const flipDetails = flips
      .map((f) => {
        const termSpoken = spokenMath(f.termLabel, customDict);
        if (f.hadHiddenPlus) {
          return `У первого слагаемого ${termSpoken} стоял скрытый плюс, значит оно становится минус ${termSpoken}.`;
        }
        return f.newSign === '+'
          ? `Минус ${termSpoken} меняется на плюс ${termSpoken}.`
          : `Плюс ${termSpoken} меняется на минус ${termSpoken}.`;
      })
      .join(' ');
    return sanitizeSpokenText(`${lead} ${flipDetails} Получаем: ${spokenAfter}.`, customDict);
  }

  if (step.type === 'expand_plus') {
    return sanitizeSpokenText(`${lead} Получаем: ${spokenAfter}.`, customDict);
  }

  if (step.type === 'distribute') {
    const arcs = step.actions.filter((a): a is DistributeArcAction => a.kind === 'distribute_arc');
    const arcDetails = arcs
      .slice(0, 4)
      .map((a) => {
        const fSpoken = spokenMath(a.factorLabel, customDict);
        const tSign = a.targetSign === '−' ? 'минус ' : '';
        const tSpoken = spokenMath(a.targetTermLabel, customDict);
        const rSpoken = spokenMath(a.resultTerm, customDict);
        const rawSentence = `${fSpoken} умножить на ${tSign}${tSpoken} — это ${rSpoken}.`;
        return rawSentence.charAt(0).toUpperCase() + rawSentence.slice(1);
      })
      .join(' ');
    return sanitizeSpokenText(`${lead} ${arcDetails} В итоге получаем: ${spokenAfter}.`, customDict);
  }

  if (step.type === 'collect_like') {
    const groups = step.actions.filter((a): a is LikeGroupAction => a.kind === 'like_group');
    const groupDetails = groups
      .map((g) => {
        const calcSpoken = spokenMath(g.coeffExpression, customDict);
        const resSpoken = spokenMath(g.resultTerm, customDict);
        if (g.groupKey === 'const') {
          return `Складываем числа: ${calcSpoken}.`;
        }
        const varSpoken = spokenMath(g.varPartLabel, customDict);
        return `Слагаемые с ${varSpoken}: ${calcSpoken}, получаем ${resSpoken}.`;
      })
      .join(' ');
    return sanitizeSpokenText(`${lead} ${groupDetails} Остаётся: ${spokenAfter}.`, customDict);
  }

  if (step.type === 'multiply_monomials') {
    return sanitizeSpokenText(`${lead} Получаем: ${spokenAfter}.`, customDict);
  }

  if (step.type === 'sort_standard') {
    return sanitizeSpokenText(`${lead} Итоговая запись: ${spokenAfter}.`, customDict);
  }

  return sanitizeSpokenText(`${lead} Получаем ${spokenAfter}.`, customDict);
}

export function buildSubstitutionCheck(beforeAst: Expr, afterAst: Expr): {
  assignments: Record<string, number>;
  beforeVal: string;
  afterVal: string;
} {
  const vars = Array.from(collectVars(beforeAst)).sort();
  const assignments: Record<string, number> = {};
  vars.forEach((v, idx) => {
    assignments[v] = idx === 0 ? 2 : idx === 1 ? 3 : idx + 2;
  });
  const bv = evaluateExpr(beforeAst, assignments);
  const av = evaluateExpr(afterAst, assignments);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : Number(n.toFixed(3)).toString()).replace('-', '−');
  return {
    assignments,
    beforeVal: fmt(bv),
    afterVal: fmt(av),
  };
}

/**
 * Generates pure algebraic transformation steps (from input expression to standard form),
 * enforcing the invariant exprBefore ≡ exprAfter via 20 random value substitutions on every step.
 */
export function generateAlgebraSteps(inputExpr: string, options: StepGenOptions = {}): {
  ast: Expr;
  finalAst: Expr;
  finalExpr: string;
  steps: Step[];
  primaryRuleName: string;
  primaryRuleShort: string;
} {
  const wpm = options.wpm ?? 130;
  const variant = options.narrationVariant ?? 0;
  const customDict = options.customDict ?? {};
  const strictInvariant = options.strictInvariant !== false;

  const initialAst = parseExpr(inputExpr);
  let current = initialAst;
  const steps: Step[] = [];
  let guard = 0;
  let primaryRuleName = 'Упрощение алгебраического выражения';
  let primaryRuleShort = 'Раскрываем скобки, приводим подобные слагаемые и записываем ответ в стандартном виде.';

  while (guard < 16) {
    guard++;
    const applied = applyNextRule(current);
    if (!applied) break;

    // INVARIANT CHECK: exprBefore ≡ exprAfter (20 points)
    const equivalent = verifyEquivalence(current, applied.nextExpr, 20);
    if (!equivalent) {
      const msg = `Нарушен математический инвариант на шаге «${applied.step.title}»: ${applied.step.exprBefore} ≠ ${applied.step.exprAfter}`;
      if (strictInvariant) {
        throw new Error(msg);
      }
      break;
    }

    if (steps.length === 0) {
      primaryRuleName = applied.rule.name;
      primaryRuleShort = applied.rule.shortRule;
    }

    const narration = buildStepNarration(applied.step, applied.rule.narrationTemplates, variant + steps.length, customDict);
    const pauseExtra =
      applied.step.type === 'expand_minus'
        ? Math.max(2.0, applied.step.actions.length * 0.9)
        : applied.step.type === 'distribute'
          ? Math.max(1.8, applied.step.actions.length * 0.7)
          : applied.step.type === 'collect_like'
            ? 1.8
            : 1.4;

    steps.push({
      ...applied.step,
      id: `alg-${steps.length + 1}-${applied.step.type}`,
      narration,
      durationSec: estimateSpeechDurationSec(narration, wpm, pauseExtra),
    });

    current = applied.nextExpr;
  }

  // Final verification against polynomial canonicalization
  const finalPoly = exprToPolynomial(initialAst);
  const finalExprStr = formatPolynomial(finalPoly, true);
  if (strictInvariant && !verifyEquivalence(initialAst, current, 20)) {
    throw new Error(`Итоговое выражение не эквивалентно исходному: ${inputExpr} ≠ ${exprToString(current)}`);
  }

  return {
    ast: initialAst,
    finalAst: current,
    finalExpr: finalExprStr,
    steps,
    primaryRuleName,
    primaryRuleShort,
  };
}
