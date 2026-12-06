import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { VideoProject } from '../types/algebra';
import { challenge, quizClock, workedCards } from './practice';

const course = JSON.parse(readFileSync('kaggle/default-course/course.json', 'utf8'));
describe('Самопроверка в готовом курсе', () => {
  for (const lesson of course.lessons) {
    it(lesson.slug, () => {
      for (const project of [lesson.desktopProject, lesson.mobileProject] as VideoProject[]) {
        const steps = project.steps.filter(s => workedCards(s).length);
        expect(steps.length).toBeGreaterThan(0);
        for (const step of steps) {
          const q = challenge(step)!;
          expect(q.options).toContain(q.answer);
          expect(new Set(q.options).size).toBeGreaterThan(1);
          expect(q.reason).not.toContain('undefined');
        }
      }
    });
  }
  it('разбирает все четыре произведения со знаками', () => {
    expect(workedCards(course.lessons[10].desktopProject.steps[2]).map(c => c.to))
      .toEqual(['2x²', '−3x', '8x', '−12']);
  });
  it('отсчитывает реальные секунды при разной длине записи', () => {
    for (const d of [10, 14.71, 24]) {
      expect(quizClock(.72 - 4 / d, d, 5).seconds).toBe(4);
      expect(quizClock(.72, d, 5).seconds).toBe(0);
    }
  });
});
