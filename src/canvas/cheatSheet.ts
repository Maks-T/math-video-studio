import { drawMathExpression, drawRoundedRect, wrapCanvasText } from './mathDraw';

/**
 * Generates a high-resolution downloadable PNG cheat sheet with all 7th-grade algebra rules
 * (Belarus curriculum «Народная асвета»).
 */
export function renderCheatSheetCanvas(canvas: HTMLCanvasElement): void {
  const W = 1600;
  const H = 1120;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Crisp notebook-editorial background
  ctx.fillStyle = '#fbfaf5';
  ctx.fillRect(0, 0, W, H);

  // Subtle graph grid
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 32; x < W; x += 32) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
  }
  for (let y = 32; y < H; y += 32) {
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 44px "Manrope", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Шпаргалка по алгебре · 7 класс', 64, 86);

  ctx.fillStyle = '#475569';
  ctx.font = '600 22px "Manrope", sans-serif';
  ctx.fillText('Раскрытие скобок, подобные слагаемые, одночлены и многочлены (учебник «Народная асвета»)', 64, 126);

  const cards: Array<{
    title: string;
    color: string;
    bg: string;
    formula: string;
    example: string;
    tip: string;
  }> = [
    {
      title: '1. Плюс перед скобкой',
      color: '#15803d',
      bg: 'rgba(21, 128, 61, 0.08)',
      formula: 'a + (b − c) = a + b − c',
      example: '(2a + 3b) + (a − b) = 3a + 2b',
      tip: 'Просто убираем скобки — все знаки внутри сохраняются.',
    },
    {
      title: '2. Минус перед скобкой (главная ловушка!)',
      color: '#dc2626',
      bg: 'rgba(220, 38, 38, 0.08)',
      formula: 'a − (b − c) = a − b + c',
      example: '5 − (3x − 2) = 5 − 3x + 2 = 7 − 3x',
      tip: 'Меняются ВСЕ знаки внутри, включая скрытый «+» у первого слагаемого.',
    },
    {
      title: '3. Умножение на скобку и таблица знаков',
      color: '#0284c7',
      bg: 'rgba(2, 132, 199, 0.08)',
      formula: '−k(a − b) = −ka + kb',
      example: '−6(2t − 3) = −12t + 18',
      tip: '(−)·(+) = −   |   (−)·(−) = +   |   Умножай на КАЖДОЕ слагаемое.',
    },
    {
      title: '4. Одночлен на многочлен',
      color: '#7c3aed',
      bg: 'rgba(124, 58, 237, 0.08)',
      formula: '−5a(2a² − 3ab) = −10a³ + 15a²b',
      example: '3ab(a + 2b + c) = 3a²b + 6ab² + 3abc',
      tip: 'Коэффициенты перемножаем, показатели степеней одинаковых букв складываем.',
    },
    {
      title: '5. Подобные слагаемые',
      color: '#b45309',
      bg: 'rgba(180, 83, 9, 0.08)',
      formula: '3x + 4x − 6x = x   |   x − 2x = −x',
      example: 'x + x² — НЕ подобные (разные степени!)',
      tip: 'Складывай только слагаемые с полностью одинаковой буквенной частью.',
    },
    {
      title: '6. Типичные ошибки — проверяй себя!',
      color: '#be123c',
      bg: 'rgba(190, 18, 60, 0.08)',
      formula: '✗ x + x = x²     ✓ x + x = 2x',
      example: '✗ 5 − (3x − 2) = 3 − 3x   ✓ 7 − 3x',
      tip: 'Всегда помни про скрытый коэффициент 1 перед одиночной буквой.',
    },
  ];

  const cols = 2;
  const padX = 64;
  const startY = 166;
  const gapX = 36;
  const gapY = 30;
  const cardW = (W - padX * 2 - gapX) / cols;
  const cardH = 282;

  cards.forEach((c, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = padX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    drawRoundedRect(ctx, x, y, cardW, cardH, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = c.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Header band
    drawRoundedRect(ctx, x + 20, y + 18, cardW - 40, 44, 12);
    ctx.fillStyle = c.bg;
    ctx.fill();

    ctx.fillStyle = c.color;
    ctx.font = '800 22px "Manrope", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(c.title, x + 36, y + 47);

    // Formula
    drawMathExpression(ctx, c.formula, x + cardW / 2, y + 124, cardW - 56, {
      fontSize: 34,
      weight: 800,
      color: '#0f172a',
      highlightSigns: true,
      minusColor: '#dc2626',
      plusColor: '#15803d',
    });

    // Example
    drawMathExpression(ctx, c.example, x + cardW / 2, y + 190, cardW - 56, {
      fontSize: 24,
      weight: 600,
      color: '#334155',
    });

    // Tip (wrapped so it never touches card edges)
    ctx.fillStyle = '#475569';
    ctx.font = '600 17px "Manrope", sans-serif';
    ctx.textAlign = 'center';
    const tipLines = wrapCanvasText(ctx, c.tip, cardW - 56).slice(0, 2);
    tipLines.forEach((line, li) => {
      const ty = tipLines.length === 1 ? y + 248 : y + 236 + li * 23;
      ctx.fillText(line, x + cardW / 2, ty);
    });
  });
}

export function downloadCheatSheetPng(): void {
  const canvas = document.createElement('canvas');
  renderCheatSheetCanvas(canvas);
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = 'algebra-7-klass-shpargalka.png';
  a.click();
}
