import { episodes, reveal } from './episodes';
import {
  drawMathExpression,
  measureMathChunks,
  tokenizeMathDisplay,
} from '../canvas/mathDraw';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => 1 - (1 - clamp(v)) ** 3;
const mint = '#57f6bd',
  gold = '#ffcd61',
  white = '#f4f7ff',
  muted = '#abbcd6';
export function paint(c: CanvasRenderingContext2D, index: number, t: number) {
  const [hook, q, wrong, key, hint, line, why, answer] = episodes[index];
  const x = 492;
  const text = (
    s: string,
    y: number,
    size: number,
    color = white,
    at = x,
    w = 844,
  ) => {
    c.font = '800 ' + size + 'px Manrope';
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(s, at, y, w);
  };
  const math = (
    s: string,
    y: number,
    size: number,
    color = white,
    at = x,
    w = 796,
  ) => {
    return drawMathExpression(c, s, at, y + size * 0.25, w, {
      fontSize: size,
      weight: 800,
      color,
      highlightSigns: true,
      minusColor: '#ff909d',
      plusColor: mint,
    });
  };
  const box = (y: number, h: number, fill: string, border: string) => {
    c.beginPath();
    c.roundRect(60, y, 864, h, 32);
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = border;
    c.lineWidth = 3;
    c.stroke();
  };
  const bg = c.createLinearGradient(0, 0, 720, 1920);
  bg.addColorStop(0, '#17254a');
  bg.addColorStop(0.58, '#091325');
  bg.addColorStop(1, '#101831');
  c.fillStyle = bg;
  c.fillRect(0, 0, 1080, 1920);
  c.fillStyle = '#ffffff10';
  for (let i = 24; i < 1080; i += 48)
    for (let j = 24; j < 1920; j += 48) c.fillRect(i, j, 3, 3);
  text(
    'АЛГЕБРА     /     ' + String(index + 1).padStart(2, '0') + '   ИЗ   13',
    230,
    36,
    mint,
  );
  text(hook, 372, 74);
  math(q, 551, 106);
  const choices = key ? [wrong, answer] : [answer, wrong];
  const exit = ease((t - reveal) / 0.36);
  c.save();
  c.globalAlpha = 1 - exit;
  choices.forEach((s, i) => {
    const y = 725 + i * 204 - exit * 36;
    box(y, 168, '#172541', '#46577b');
    text(i ? 'Б' : 'А', y + 84, 54, gold, 141);
    math(s, y + 84, 78, white, 555, 674);
  });
  text('Выбери ответ', 1240, 53);
  c.fillStyle = '#344463';
  c.fillRect(105, 1330, 774, 12);
  c.fillStyle = gold;
  c.fillRect(105, 1330, 774 * clamp(1 - t / reveal), 12);
  text(String(Math.max(1, Math.ceil(reveal - t))), 1440, 80, gold);
  c.restore();
  const row = (
    start: number,
    y: number,
    label: string,
    s: string,
    final: boolean,
  ) => {
    const p = ease((t - start) / 0.48);
    if (!p) return;
    c.save();
    c.globalAlpha = p;
    c.translate(0, 42 * (1 - p));
    text(label, y, 46, final ? mint : gold);
    box(y + 65, 180, final ? '#103733' : '#172541', final ? mint : '#46577b');
    const { width, usedFontSize } = math(s, y + 154, 82, final ? mint : white);
    // Follow signed terms in reading order, using the same glyph metrics as the formula.
    const parts = s.split(/ (?=[+−] )/);
    const phase =
      clamp((t - start - 0.28) / (final ? 1.9 : 2.9)) * parts.length;
    const active = Math.min(parts.length - 1, Math.floor(phase));
    const before = parts.slice(0, active).join(' ') + (active ? ' ' : '');
    const measure = (value: string) =>
      measureMathChunks(c, tokenizeMathDisplay(value), usedFontSize, 800).width;
    const left = x - width / 2 + measure(before);
    const span = measure(parts[active]);
    const ink = final ? mint : gold;
    c.globalAlpha *= 1 - clamp((t - start - (final ? 2.3 : 3.35)) / 0.35);
    c.fillStyle = ink;
    c.fillRect(left, y + 217, span * ease(phase - active), 6);
    c.fillStyle = ink + '18';
    c.fillRect(left - 5, y + 95, span + 10, 119);
    c.restore();
  };
  row(6.25, 736, hint, line, false);
  row(10, 1090, why, answer, true);
  if (t >= 10) {
    c.save();
    c.globalAlpha = ease((t - 10) / 0.48);
    text('Верно  ·  ' + (key ? 'Б' : 'А'), 1430, 54, mint);
    c.restore();
    c.save();
    c.globalAlpha = ease((t - 12.5) / 0.45);
    text('У тебя получилось так же?', 1520, 39, muted);
    c.restore();
  }
}
