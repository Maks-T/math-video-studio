import { describe, expect, it } from 'vitest';
import { parseExpr, validateExpr } from './parser';
import { exprToPolynomial, formatPolynomial, verifyEquivalence } from './polynomial';
import { generateAlgebraSteps } from './stepGenerator';
import { spokenMath } from './spokenMath';
import { diagnoseUserMistake, generateTypicalMistake, getMistakeCatalog } from './mistakes';
import { buildProjectFromTemplate, computeTimeline, getSceneAtTime } from './projectBuilder';
import {
  applyBundledAudioToProject,
  BUNDLED_AUDIO_DURATION_SEC,
  BUNDLED_EXPRESSIONS,
  BUNDLED_FULL_TOPIC_MARKERS,
  BUNDLED_TOPIC_TITLE,
} from '../audio/bundledAudio';
import {
  buildCourseLessonProject,
  buildCourseManifest,
  buildFullCourseCatalog,
  buildKaggleCourseSnippet,
} from './courseBuilder';

describe('Алгебраическое ядро (7 класс, «Народная асвета»)', () => {
  const requiredCases: Array<[string, string]> = [
    ['a - (b - c)', 'a - b + c'],
    ['-(3x - 2)', '-3x + 2'],
    ['5 - (3x - 2)', '7 - 3x'],
    ['-6(2t - 3) + 5(t + 7)', '-7t + 53'],
    ['(2a + 3b) + (a - b)', '3a + 2b'],
    ['-5a(2a^2 - 3ab)', '-10a^3 + 15a^2b'],
    ['3ab(a + 2b + c)', '3a^2b + 6ab^2 + 3abc'],
    ['3x + 4x - 6x', 'x'],
    ['x - 2x', '-x'],
    ['x + x^2', 'x^2 + x'],
  ];

  for (const [input, expected] of requiredCases) {
    it(`упрощает «${input}» до эквивалентного «${expected}»`, () => {
      const solved = generateAlgebraSteps(input, { strictInvariant: true });
      expect(verifyEquivalence(solved.finalExpr, expected, 20)).toBe(true);
      expect(verifyEquivalence(input, solved.finalExpr, 20)).toBe(true);

      // Every single step preserves algebraic equivalence across 20 random points
      for (const step of solved.steps) {
        expect(verifyEquivalence(step.exprBefore, step.exprAfter, 20)).toBe(true);
      }
    });
  }

  it('не складывает неподобные x + x^2 и оставляет 2 слагаемых', () => {
    const poly = exprToPolynomial(parseExpr('x + x^2'));
    expect(poly.terms.length).toBe(2);
    expect(formatPolynomial(poly, false)).toBe('x^2 + x');
  });

  it('точно решает задачу из учебника: -A + B - C для A, B, C с x^2y и x^2y^2', () => {
    const expr = '-(5x^2y + 7x^2y^2 - 3x^2y - 2y) + (-3x^2y^2 + 5x^2y + 4y) - (7x^2y - 7x^2y^2)';
    const solved = generateAlgebraSteps(expr, { strictInvariant: true });
    // Hand verification:
    // A = 2x^2y + 7x^2y^2 - 2y -> -A = -7x^2y^2 - 2x^2y + 2y
    // + B = -3x^2y^2 + 5x^2y + 4y
    // - C = +7x^2y^2 - 7x^2y
    // Sum: (-7 - 3 + 7)x^2y^2 + (-2 + 5 - 7)x^2y + (2 + 4)y = -3x^2y^2 - 4x^2y + 6y
    expect(verifyEquivalence(solved.finalExpr, '-3x^2y^2 - 4x^2y + 6y', 20)).toBe(true);
    expect(formatPolynomial(exprToPolynomial(parseExpr(expr)), false)).toBe('-3x^2y^2 - 4x^2y + 6y');
    expect(solved.steps.length).toBeGreaterThanOrEqual(3);
  });

  it('раскрывает вложенные скобки изнутри наружу', () => {
    const solved = generateAlgebraSteps('4x - (2x - (x - 3))', { strictInvariant: true });
    expect(verifyEquivalence(solved.finalExpr, '3x - 3', 20)).toBe(true);
    expect(solved.steps[0].title).toContain('внутренние скобки');
  });

  it('отслеживает смену знака по каждому слагаемому при минусе перед скобкой, включая скрытый «+»', () => {
    const solved = generateAlgebraSteps('5 - (3x - 2)', { strictInvariant: true });
    const minusStep = solved.steps.find((s) => s.type === 'expand_minus');
    expect(minusStep).toBeDefined();
    expect(minusStep!.actions.length).toBe(2);
    const first = minusStep!.actions[0];
    expect(first.kind).toBe('sign_flip');
    if (first.kind === 'sign_flip') {
      expect(first.hadHiddenPlus).toBe(true);
      expect(first.newSign).toBe('−');
    }
    const second = minusStep!.actions[1];
    if (second.kind === 'sign_flip') {
      expect(second.originalSign).toBe('−');
      expect(second.newSign).toBe('+');
    }
  });

  it('поддерживает дроби и десятичные числа', () => {
    const solved = generateAlgebraSteps('0.5x + (1/2)x - 1.5', { strictInvariant: true });
    expect(verifyEquivalence(solved.finalExpr, 'x - 3/2', 20)).toBe(true);
  });

  it('возвращает понятные русские ошибки парсера', () => {
    const r1 = validateExpr('5 - (3x - 2');
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toMatch(/Не закрыта скобка/i);

    const r2 = validateExpr('3х + 1'); // Cyrillic х
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toMatch(/русская буква/i);

    const r3 = validateExpr('');
    expect(r3.ok).toBe(false);
  });
});

describe('spokenMath — озвучка формул словами (>= 30 примеров, ноль сырых символов)', () => {
  const FORBIDDEN = /[−·²³⁴=^*()a-zA-Z0-9]/;

  const samples: Array<[string, RegExp]> = [
    ['3x^2 - 2x', /три икс в квадрате минус два икс/],
    ['x^3', /икс в кубе/],
    ['x^4', /икс в четвёртой степени/],
    ['-(a - b)', /минус, скобка, а минус бэ, закрывающая скобка/],
    ['a - (b - c)', /а минус, скобка, бэ минус цэ, закрывающая скобка/],
    ['5 - (3x - 2)', /пять минус, скобка, три икс минус два, закрывающая скобка/],
    ['-3', /минус три/],
    ['-6(2t - 3)', /минус шесть умножить на скобка, два тэ минус три, закрывающая скобка/],
    ['5(t + 7)', /пять умножить на скобка, тэ плюс семь, закрывающая скобка/],
    ['-5a(2a^2 - 3ab)', /минус пять а умножить на скобка, два а в квадрате минус три а бэ, закрывающая скобка/],
    ['3ab(a + 2b + c)', /три а бэ умножить на скобка/],
    ['3x + 4x - 6x = x', /равно икс/],
    ['x - 2x = -x', /икс минус два икс равно минус икс/],
    ['x + x^2', /икс плюс икс в квадрате/],
    ['m + n', /эм плюс эн/],
    ['y^2 - 4y + 4', /игрек в квадрате минус четыре игрек плюс четыре/],
    ['1/2', /одна вторая/],
    ['3/4', /три четвёртых/],
    ['2*3', /два умножить на три/],
    ['-10a^3 + 15a^2b', /минус десять а в кубе плюс пятнадцать а в квадрате бэ/],
    ['-7t + 53', /минус семь тэ плюс пятьдесят три/],
    ['3a + 2b', /три а плюс два бэ/],
    ['(2x - 3)(x + 4)', /умножить на скобка/],
    ['0', /ноль/],
    ['100x', /сто икс/],
    ['21a - 14b', /двадцать один а минус четырнадцать бэ/],
    ['-x^5', /минус икс в пятой степени/],
    ['7 - 3x', /семь минус три икс/],
    ['a^2b^2', /а в квадрате бэ в квадрате/],
    ['-3x^2y^2 - 4x^2y + 6y', /минус три икс в квадрате игрек в квадрате/],
    ['2c + 5d - k', /два цэ плюс пять дэ минус ка/],
    ['3 + 4 - 6 = 1', /три плюс четыре минус шесть равно один/],
  ];

  it('проверяет не менее 30 примеров на корректное произношение и отсутствие символов формул', () => {
    expect(samples.length).toBeGreaterThanOrEqual(30);
    for (const [expr, expectedRegex] of samples) {
      const spoken = spokenMath(expr);
      expect(spoken, `spokenMath("${expr}") -> "${spoken}"`).toMatch(expectedRegex);
      expect(FORBIDDEN.test(spoken), `Запрещённый символ в "${spoken}" (из "${expr}")`).toBe(false);
    }
  });
});

describe('Модуль типичных ошибок и диагностики', () => {
  it('покрывает все 6 типов ошибок в каталоге и генераторе', () => {
    const catalog = getMistakeCatalog();
    expect(Object.keys(catalog).sort()).toEqual([
      'combine_unlike_terms',
      'distribute_first_only',
      'dropped_coeff_one',
      'multiply_sign_error',
      'partial_sign_flip',
      'x_plus_x_is_x2',
    ]);

    expect(generateTypicalMistake('5 - (3x - 2)').mistakeType).toBe('partial_sign_flip');
    expect(generateTypicalMistake('3(x + 4)').mistakeType).toBe('distribute_first_only');
    expect(generateTypicalMistake('-6(2t - 3)').mistakeType).toBe('multiply_sign_error');
    expect(generateTypicalMistake('x + x').mistakeType).toBe('x_plus_x_is_x2');
    expect(generateTypicalMistake('x - 2x').mistakeType).toBe('dropped_coeff_one');
    expect(generateTypicalMistake('x + x^2').mistakeType).toBe('combine_unlike_terms');
  });

  it('диагностирует ошибку ученика (Шаблон D / Тренажёр)', () => {
    const diag = diagnoseUserMistake('5 - (3x - 2)', '3 - 3x');
    expect(diag.isEquivalent).toBe(false);
    expect(diag.mistakeType).toBe('partial_sign_flip');

    const okDiag = diagnoseUserMistake('5 - (3x - 2)', '7 - 3x');
    expect(okDiag.isEquivalent).toBe(true);
  });
});

describe('Таймлайн, шаблоны и детерминированность', () => {
  it('сумма длительностей шагов точно равна длительности ролика', () => {
    const proj = buildProjectFromTemplate({
      topicTitle: 'Минус перед скобкой',
      template: 'single',
      expressions: ['5 - (3x - 2)'],
    });
    const timeline = computeTimeline(proj);
    const sum = timeline.entries.reduce((acc, e) => acc + e.durationSec, 0);
    expect(Math.abs(sum - timeline.totalDurationSec)).toBeLessThan(0.02);
    expect(timeline.totalFrames).toBe(Math.round(timeline.totalDurationSec * timeline.fps));

    // Deterministic getSceneAtTime
    const s1 = getSceneAtTime(proj, timeline, 12.5);
    const s2 = getSceneAtTime(proj, timeline, 12.5);
    expect(s1.stepIndex).toBe(s2.stepIndex);
    expect(s1.localT).toBe(s2.localT);
    expect(s1.scene.step.id).toBe(s2.scene.step.id);
  });

  it('строит все 4 шаблона (A, B, C, D) и сохраняет чистую озвучку без символов', () => {
    const FORBIDDEN = /[−·²³⁴=^*()a-zA-Z]/;
    for (const template of ['single', 'full_topic', 'short', 'my_mistake'] as const) {
      const proj = buildProjectFromTemplate({
        topicTitle: 'Раскрытие скобок',
        template,
        expressions: ['5 - (3x - 2)', '-6(2t - 3) + 5(t + 7)'],
        userWrongAnswer: '3 - 3x',
      });
      expect(proj.steps.length).toBeGreaterThanOrEqual(3);
      if (template === 'short') {
        expect(proj.style.aspectRatio).toBe('9:16');
      }
      for (const s of proj.steps) {
        expect(FORBIDDEN.test(s.narration), `Символ в озвучке (${template}/${s.id}): ${s.narration}`).toBe(false);
      }
    }
  });
});

describe('Встроенная озвучка шаблона B («Тема целиком»)', () => {
  it('точно сопоставляет все 22 шага с маркерами WAV-дорожки (311.83 с)', () => {
    const base = buildProjectFromTemplate({
      topicTitle: BUNDLED_TOPIC_TITLE,
      template: 'full_topic',
      expressions: BUNDLED_EXPRESSIONS,
    });
    expect(base.steps.length).toBe(BUNDLED_FULL_TOPIC_MARKERS.length);

    const synced = applyBundledAudioToProject(base);
    expect(synced.audio.mode).toBe('single');
    expect(synced.audio.singleDurationSec).toBe(BUNDLED_AUDIO_DURATION_SEC);

    const tl = computeTimeline(synced);
    expect(Math.abs(tl.totalDurationSec - BUNDLED_AUDIO_DURATION_SEC)).toBeLessThan(0.05);

    // Spot-check key sections against real audio timestamps
    expect(getSceneAtTime(synced, tl, 5).scene.step.id).toBe('topic-intro');
    expect(getSceneAtTime(synced, tl, 80).scene.step.id).toBe('ex-2-step-1');
    expect(getSceneAtTime(synced, tl, 185).scene.step.id).toBe('ex-3-step-2');
    expect(getSceneAtTime(synced, tl, 245).scene.step.id).toBe('ex-4-step-1');
    expect(getSceneAtTime(synced, tl, 275).scene.step.id).toBe('topic-summary');
    expect(getSceneAtTime(synced, tl, 298).scene.step.id).toBe('topic-quiz');
    expect(getSceneAtTime(synced, tl, 309).scene.step.id).toBe('topic-outro');
  });
});

describe('Полный курс для Kaggle (13 уроков × 16:9 и 9:16)', () => {
  it('формирует 13 уникальных уроков (12 тем + обзор) с привязкой к учебнику и PDF-материалам', () => {
    const catalog = buildFullCourseCatalog();
    expect(catalog.length).toBe(13);

    const slugs = catalog.map((l) => l.slug);
    expect(new Set(slugs).size).toBe(13);
    expect(slugs[0]).toBe('01-minus-pered-skobkoy-bazovyy');
    expect(slugs[12]).toBe('13-tema-celikom');
    expect(catalog[12].template).toBe('full_topic');
    expect(catalog[12].hasBundledAudio).toBe(true);

    for (const lesson of catalog) {
      expect(lesson.sources.textbookPdf).toMatch(/^output\/algebra_7\/.+\.pdf$/);
      expect(lesson.sources.conspectPdf).toMatch(/^output\/algebra_conspect_7\/.+\.pdf$/);
      expect(lesson.sources.controlPdf).toMatch(/^output\/algebra_control_7\/.+\.pdf$/);
    }
  });

  it('гарантирует идентичное число шагов и длительность для 16:9 и 9:16 каждого урока', () => {
    const FORBIDDEN = /[−·²³⁴=^*()a-zA-Z]/;
    const catalog = buildFullCourseCatalog();
    for (const lesson of catalog) {
      const desktop = buildCourseLessonProject(lesson, 'desktop');
      const mobile = buildCourseLessonProject(lesson, 'mobile');
      const dTl = computeTimeline(desktop);
      const mTl = computeTimeline(mobile);

      expect(desktop.style.aspectRatio).toBe('16:9');
      expect(mobile.style.aspectRatio).toBe('9:16');
      expect(desktop.steps.length).toBe(mobile.steps.length);
      expect(Math.abs(dTl.totalDurationSec - mTl.totalDurationSec)).toBeLessThan(0.01);

      for (const step of desktop.steps) {
        expect(FORBIDDEN.test(step.narration), `Символ в озвучке (${lesson.slug}/${step.id}): ${step.narration}`).toBe(false);
      }
    }
  });

  it('строит course.json на 26 видео и корректную 1-ячеечную команду Kaggle', () => {
    const manifest = buildCourseManifest({ formats: ['desktop', 'mobile'] });
    expect(manifest.lessonCount).toBe(13);
    expect(manifest.totalVideos).toBe(26);
    expect(manifest.bookRepoUrl).toContain('Maks-T/pdf-book-splitter');

    const snippet = buildKaggleCourseSnippet({
      formats: ['desktop', 'mobile'],
      lessonsRange: '1-7',
      skipWithoutAudio: true,
    });
    expect(snippet).toContain('Maks-T/math-video-studio.git');
    expect(snippet).toContain('ALGEBRA_MODE');
    expect(snippet).toContain('desktop,mobile');
    expect(snippet).toContain('1-7');
    expect(snippet).toContain('"1"');
  });
});


