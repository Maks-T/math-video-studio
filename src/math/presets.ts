export interface TextbookPreset {
  id: string;
  topic: string;
  level: 1 | 2 | 3 | 4 | 5;
  title: string;
  expression: string;
  slug: string;
  note?: string;
}

export const TEXTBOOK_PRESETS: TextbookPreset[] = [
  {
    id: 'minus-basic',
    topic: 'Минус перед скобкой',
    level: 1,
    title: 'Минус перед скобкой (базовый)',
    expression: 'a - (b - c)',
    slug: 'minus-pered-skobkoy-bazovyy',
  },
  {
    id: 'minus-unary',
    topic: 'Минус перед скобкой',
    level: 2,
    title: 'Минус перед скобкой в начале',
    expression: '-(3x - 2)',
    slug: 'minus-v-nachale-skobki',
  },
  {
    id: 'minus-with-num',
    topic: 'Минус перед скобкой',
    level: 2,
    title: 'Число минус скобка',
    expression: '5 - (3x - 2)',
    slug: 'minus-pered-skobkoy',
  },
  {
    id: 'plus-brackets',
    topic: 'Сложение многочленов',
    level: 1,
    title: 'Плюс перед скобкой',
    expression: '(2a + 3b) + (a - b)',
    slug: 'plus-pered-skobkoy',
  },
  {
    id: 'dist-neg-pos',
    topic: 'Умножение числа на скобку',
    level: 3,
    title: 'Отрицательный и положительный множители',
    expression: '-6(2t - 3) + 5(t + 7)',
    slug: 'umnozhenie-na-skobku-so-znakom',
  },
  {
    id: 'mono-poly-neg',
    topic: 'Одночлен на многочлен',
    level: 4,
    title: 'Отрицательный одночлен на многочлен',
    expression: '-5a(2a^2 - 3ab)',
    slug: 'odnochlen-na-mnogochlen-minus',
  },
  {
    id: 'mono-poly-3',
    topic: 'Одночлен на многочлен',
    level: 4,
    title: 'Умножение 3ab на трёхчлен',
    expression: '3ab(a + 2b + c)',
    slug: 'odnochlen-na-trehchlen',
  },
  {
    id: 'like-terms-1',
    topic: 'Подобные слагаемые',
    level: 1,
    title: 'Коэффициент 1 в ответе',
    expression: '3x + 4x - 6x',
    slug: 'podobnye-slagaemye-koeff-1',
  },
  {
    id: 'like-terms-neg1',
    topic: 'Подобные слагаемые',
    level: 1,
    title: 'Коэффициент −1 в ответе',
    expression: 'x - 2x',
    slug: 'podobnye-slagaemye-minus-x',
  },
  {
    id: 'nested-brackets',
    topic: 'Вложенные скобки',
    level: 5,
    title: 'Двойные скобки с минусом',
    expression: '4x - (2x - (x - 3))',
    slug: 'vlozhennye-skobki',
  },
  {
    id: 'poly-times-poly',
    topic: 'Умножение многочленов',
    level: 5,
    title: 'Многочлен на многочлен',
    expression: '(2x - 3)(x + 4)',
    slug: 'umnozhenie-mnogochlenov',
  },
  {
    id: 'textbook-abc',
    topic: 'Из учебника «Народная асвета»',
    level: 5,
    title: '−A + B − C (многочлены с x²y и x²y²)',
    expression: '-(5x^2y + 7x^2y^2 - 3x^2y - 2y) + (-3x^2y^2 + 5x^2y + 4y) - (7x^2y - 7x^2y^2)',
    slug: 'uchebnik-minus-a-plus-b-minus-c',
    note: 'A = 5x²y + 7x²y² − 3x²y − 2y, B = −3x²y² + 5x²y + 4y, C = 7x²y − 7x²y²',
  },
];

export const FULL_TOPIC_SERIES: string[] = [
  '(2a + 3b) + (a - b)',
  '5 - (3x - 2)',
  '-6(2t - 3) + 5(t + 7)',
  '-5a(2a^2 - 3ab)',
];

export const LEVEL_DESCRIPTIONS: Record<1 | 2 | 3 | 4 | 5, { name: string; example: string }> = {
  1: { name: 'Уровень 1 — Плюс перед скобкой и подобные', example: 'a + (b − c)' },
  2: { name: 'Уровень 2 — Минус перед скобкой', example: '5 − (3x − 2)' },
  3: { name: 'Уровень 3 — Число на скобку и знаки', example: '−6(2t − 3) + 5(t + 7)' },
  4: { name: 'Уровень 4 — Одночлен × многочлен', example: '−5a(2a² − 3ab)' },
  5: { name: 'Уровень 5 — Вложенные скобки и многочлен × многочлен', example: '4x − (2x − (x − 3))' },
};

function randInt(seedObj: { s: number }, min: number, max: number): number {
  seedObj.s = (1664525 * seedObj.s + 1013904223) >>> 0;
  return min + (seedObj.s % (max - min + 1));
}

function pick<T>(seedObj: { s: number }, arr: T[]): T {
  return arr[randInt(seedObj, 0, arr.length - 1)];
}

export function generateExerciseByLevel(level: 1 | 2 | 3 | 4 | 5, seed = Date.now()): string {
  const rng = { s: seed >>> 0 };
  const v = pick(rng, ['x', 'a', 't', 'y', 'm']);
  const v2 = v === 'a' ? 'b' : v === 'x' ? 'y' : 'n';

  switch (level) {
    case 1: {
      const a = randInt(rng, 2, 7);
      const b = randInt(rng, 1, 6);
      const c = randInt(rng, 2, 8);
      return pick(rng, [
        `${a}${v} + (${b}${v} - ${c})`,
        `(${a}${v} + ${b}${v2}) + (${v} - ${c}${v2})`,
        `${a}${v} + ${b}${v} - ${c}${v}`,
      ]);
    }
    case 2: {
      const a = randInt(rng, 3, 12);
      const b = randInt(rng, 2, 7);
      const c = randInt(rng, 1, 9);
      return pick(rng, [
        `${a} - (${b}${v} - ${c})`,
        `-(${b}${v} - ${c}) + ${a}${v}`,
        `${a}${v} - (${b}${v} + ${c})`,
      ]);
    }
    case 3: {
      const k1 = randInt(rng, 2, 7);
      const a = randInt(rng, 2, 5);
      const b = randInt(rng, 1, 6);
      const k2 = randInt(rng, 2, 6);
      const c = randInt(rng, 1, 8);
      return `-${k1}(${a}${v} - ${b}) + ${k2}(${v} + ${c})`;
    }
    case 4: {
      const k = randInt(rng, 2, 6);
      const a = randInt(rng, 2, 5);
      const b = randInt(rng, 2, 6);
      return pick(rng, [
        `-${k}${v}(${a}${v}^2 - ${b}${v}${v2})`,
        `${k}${v}${v2}(${v} + ${a}${v2} - ${b})`,
        `-${k}${v}^2(${a}${v} - ${b})`,
      ]);
    }
    case 5: {
      const a = randInt(rng, 2, 6);
      const b = randInt(rng, 1, 5);
      const c = randInt(rng, 1, 5);
      const d = randInt(rng, 2, 6);
      return pick(rng, [
        `${a + 2}${v} - (${a}${v} - (${v} - ${b}))`,
        `(${a}${v} - ${b})(${v} + ${c})`,
        `${d} - (3${v} - (${b}${v} + ${c}))`,
      ]);
    }
  }
}

const CYR_TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function slugifyRussian(text: string): string {
  return text
    .toLowerCase()
    .split('')
    .map((ch) => (CYR_TRANSLIT[ch] !== undefined ? CYR_TRANSLIT[ch] : ch))
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'urok';
}
