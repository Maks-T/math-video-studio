import type { Step } from '../types/algebra';

interface WorkedCard { from: string; to: string; text: boolean; detail?: string }

export function workedCards(step: Step): WorkedCard[] {
  if (step.animation === 'plus_dissolve') {
    return [{ from: 'Знаки внутри скобок', to: 'Сохраняются', text: true }];
  }
  return step.actions.flatMap(a => {
    switch (a.kind) {
      case 'sign_flip':
        return [{ from: a.originalSign + a.termLabel, to: a.newSign + a.termLabel, text: false }];
      case 'distribute_arc': {
        const rhs = a.targetSign === '−' ? '(−' + a.targetTermLabel + ')' : a.targetTermLabel;
        return [{ from: a.factorLabel + ' · ' + rhs, to: a.resultTerm, text: false }];
      }
      case 'like_group':
        return [{ from: a.coeffExpression.split('=')[0].trim(), to: a.resultTerm, text: false,
          detail: a.varPartLabel + '   /   сумма ' + a.coeffExpression.split('=').at(-1)?.trim() }];
      default: return [];
    }
  });
}

export function challenge(step: Step) {
  const cards = workedCards(step);
  const last = cards.at(-1);
  if (!last) return null;
  if (last.text) return {
    prompt: 'Что произойдёт со знаками при снятии этих скобок?',
    options: ['Изменятся', 'Сохранятся'], answer: 'Сохранятся', reason: step.ruleShort,
  };
  const action = step.actions.at(-1);
  if (action?.kind === 'like_group') {
    const [sum, value] = action.coeffExpression.split('=').map(s => s.trim());
    if (!value) return null;
    const opposite = value === '0' ? '1' : value.startsWith('−') ? value.slice(1) : '−' + value;
    return { prompt: 'Сложи коэффициенты (' + action.varPartLabel + ')   ' + sum + ' = ?',
      options: [value, opposite, '0', '−1'].filter((v,i,a) => a.indexOf(v) === i).sort(),
      answer: value, reason: action.coeffExpression + '   →   ' + action.resultTerm };
  }
  const flip = action?.kind === 'sign_flip';
  const answer = flip ? action.newSign : action?.kind === 'distribute_arc' ? action.resultSign : '';
  if (!answer) return null;
  return { prompt: flip ? 'Какой знак получит ' + last.from + ' после раскрытия?' :
    'Какой знак у произведения ' + last.from + '?',
    options: ['+', '−'], answer, reason: (flip ? '−(' + last.from + ')' : last.from) + ' = ' + last.to };
}

export function quizClock(t: number, duration: number, requested: number) {
  const end = duration * 0.72;
  const span = Math.max(0.001, Math.min(requested, end));
  const left = Math.min(span, Math.max(0, end - t * duration));
  return { progress: 1 - left / span, seconds: Math.max(0, Math.ceil(left - 1e-8)) };
}
