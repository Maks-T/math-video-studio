import { describe, expect, it } from 'vitest';
import { parseExpr } from '../math/parser';
import { exprToPolynomial, polynomialsEqual } from '../math/polynomial';
import { episodes } from './episodes';

describe('Короткие уроки', () => {
  it('содержат все 13 выпусков', () => expect(episodes).toHaveLength(13));
  for (const [title, question, wrong, , , middle, , answer] of episodes) {
    it(title, () => {
      const polynomial = (s: string) => exprToPolynomial(parseExpr(s));
      const expected = polynomial(question);
      expect(polynomialsEqual(expected, polynomial(middle))).toBe(true);
      expect(polynomialsEqual(expected, polynomial(answer))).toBe(true);
      expect(polynomialsEqual(expected, polynomial(wrong))).toBe(false);
    });
  }
});
