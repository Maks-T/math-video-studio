/**
 * Pure HTML5 Canvas 2D mathematical typesetting engine.
 * Renders superscript powers (x², a³), vertical fractions (3/4), proper minus (−),
 * multiplication dot (·), and dynamically sized parentheses without MathJax/KaTeX.
 */

export interface MathChunk {
  kind: 'text' | 'sup' | 'frac' | 'op' | 'paren';
  text?: string;
  base?: string;
  exp?: string;
  num?: string;
  den?: string;
  color?: string;
}

const SUP_TO_DIGIT: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
};

export function tokenizeMathDisplay(raw: string): MathChunk[] {
  const chunks: MathChunk[] = [];
  const s = raw.replace(/-/g, '−').replace(/\*/g, '·');
  let i = 0;

  while (i < s.length) {
    const ch = s[i];

    // Check for fraction like 1/2 or 15/4
    if (/[0-9]/.test(ch)) {
      const start = i;
      let num = '';
      while (i < s.length && /[0-9.,]/.test(s[i])) {
        num += s[i++];
      }
      if (i < s.length && s[i] === '/') {
        const slashIdx = i;
        i++;
        let den = '';
        while (i < s.length && /[0-9]/.test(s[i])) {
          den += s[i++];
        }
        if (den.length > 0) {
          chunks.push({ kind: 'frac', num, den });
          continue;
        } else {
          i = slashIdx;
        }
      }
      chunks.push({ kind: 'text', text: s.slice(start, i) });
      continue;
    }

    // Variable with optional ^exp or unicode superscript
    if (/[a-zA-Z]/.test(ch)) {
      const base = ch;
      i++;
      let exp = '';
      if (i < s.length && s[i] === '^') {
        i++;
        while (i < s.length && /[0-9]/.test(s[i])) {
          exp += s[i++];
        }
      } else {
        while (i < s.length && SUP_TO_DIGIT[s[i]]) {
          exp += SUP_TO_DIGIT[s[i++]];
        }
      }
      if (exp) {
        chunks.push({ kind: 'sup', base, exp });
      } else {
        chunks.push({ kind: 'text', text: base });
      }
      continue;
    }

    // Standalone superscript digits
    if (SUP_TO_DIGIT[ch]) {
      let exp = '';
      while (i < s.length && SUP_TO_DIGIT[s[i]]) {
        exp += SUP_TO_DIGIT[s[i++]];
      }
      chunks.push({ kind: 'sup', base: '', exp });
      continue;
    }

    // Operators
    if (ch === '+' || ch === '−' || ch === '=' || ch === '·') {
      chunks.push({ kind: 'op', text: ch });
      i++;
      continue;
    }

    if (ch === '(' || ch === ')') {
      chunks.push({ kind: 'paren', text: ch });
      i++;
      continue;
    }

    // Spaces or other text
    let buf = ch;
    i++;
    while (
      i < s.length &&
      !/[0-9a-zA-Z+−=·()⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(s[i])
    ) {
      buf += s[i++];
    }
    chunks.push({ kind: 'text', text: buf });
  }

  return chunks;
}

export interface MathDrawStyle {
  fontSize: number;
  fontFamily?: string;
  weight?: number;
  color: string;
  opColor?: string;
  parenColor?: string;
  parenAlpha?: number;
  highlightSigns?: boolean;
  plusColor?: string;
  minusColor?: string;
}

function setFont(ctx: CanvasRenderingContext2D, size: number, weight: number, italic: boolean, family: string) {
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`;
}

export function measureMathChunks(
  ctx: CanvasRenderingContext2D,
  chunks: MathChunk[],
  fontSize: number,
  weight = 700,
  family = '"Manrope", sans-serif'
): { width: number; hasFraction: boolean } {
  let width = 0;
  let hasFraction = false;
  const supSize = Math.round(fontSize * 0.58);
  const fracSize = Math.round(fontSize * 0.68);

  for (const c of chunks) {
    if (c.kind === 'text') {
      const isVar = /^[a-zA-Z]$/.test(c.text ?? '');
      setFont(ctx, fontSize, weight, isVar, family);
      width += ctx.measureText(c.text ?? '').width + (isVar ? fontSize * 0.04 : 0);
    } else if (c.kind === 'op') {
      setFont(ctx, fontSize, weight, false, family);
      width += ctx.measureText(c.text ?? '').width;
    } else if (c.kind === 'paren') {
      setFont(ctx, Math.round(fontSize * 1.12), 600, false, family);
      width += ctx.measureText(c.text ?? '').width + fontSize * 0.04;
    } else if (c.kind === 'sup') {
      setFont(ctx, fontSize, weight, true, family);
      const bw = c.base ? ctx.measureText(c.base).width : 0;
      setFont(ctx, supSize, weight, false, family);
      const ew = ctx.measureText(c.exp ?? '').width;
      width += bw + ew + fontSize * 0.05;
    } else if (c.kind === 'frac') {
      hasFraction = true;
      setFont(ctx, fracSize, weight, false, family);
      const nw = ctx.measureText(c.num ?? '').width;
      const dw = ctx.measureText(c.den ?? '').width;
      width += Math.max(nw, dw) + fontSize * 0.36;
    }
  }

  return { width, hasFraction };
}

export function drawMathExpression(
  ctx: CanvasRenderingContext2D,
  expr: string,
  centerX: number,
  baselineY: number,
  maxWidth: number,
  style: MathDrawStyle
): { width: number; usedFontSize: number } {
  const family = style.fontFamily ?? '"Manrope", sans-serif';
  const weight = style.weight ?? 700;
  const chunks = tokenizeMathDisplay(expr);

  // Auto-fit font size so formula NEVER overflows the frame
  let fontSize = style.fontSize;
  let measured = measureMathChunks(ctx, chunks, fontSize, weight, family);
  if (measured.width > maxWidth && maxWidth > 80) {
    const ratio = maxWidth / measured.width;
    fontSize = Math.max(22, Math.floor(fontSize * ratio));
    measured = measureMathChunks(ctx, chunks, fontSize, weight, family);
  }

  const supSize = Math.round(fontSize * 0.58);
  const fracSize = Math.round(fontSize * 0.68);
  let x = centerX - measured.width / 2;

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  for (const c of chunks) {
    if (c.kind === 'text') {
      const txt = c.text ?? '';
      const isVar = /^[a-zA-Z]$/.test(txt);
      setFont(ctx, fontSize, weight, isVar, family);
      ctx.fillStyle = c.color ?? style.color;
      ctx.fillText(txt, x, baselineY);
      x += ctx.measureText(txt).width + (isVar ? fontSize * 0.04 : 0);
    } else if (c.kind === 'op') {
      const txt = c.text ?? '';
      setFont(ctx, fontSize, weight, false, family);
      let col = style.opColor ?? style.color;
      if (style.highlightSigns) {
        if (txt === '−' && style.minusColor) col = style.minusColor;
        if (txt === '+' && style.plusColor) col = style.plusColor;
      }
      ctx.fillStyle = col;
      ctx.fillText(txt, x, baselineY);
      x += ctx.measureText(txt).width;
    } else if (c.kind === 'paren') {
      const txt = c.text ?? '';
      const pSize = Math.round(fontSize * (measured.hasFraction ? 1.38 : 1.12));
      setFont(ctx, pSize, 600, false, family);
      ctx.save();
      ctx.globalAlpha *= style.parenAlpha ?? 1;
      ctx.fillStyle = style.parenColor ?? style.color;
      ctx.fillText(txt, x, baselineY + (measured.hasFraction ? fontSize * 0.08 : 0));
      ctx.restore();
      x += ctx.measureText(txt).width + fontSize * 0.04;
    } else if (c.kind === 'sup') {
      setFont(ctx, fontSize, weight, true, family);
      ctx.fillStyle = c.color ?? style.color;
      let bw = 0;
      if (c.base) {
        ctx.fillText(c.base, x, baselineY);
        bw = ctx.measureText(c.base).width;
      }
      setFont(ctx, supSize, weight, false, family);
      ctx.fillText(c.exp ?? '', x + bw + fontSize * 0.02, baselineY - fontSize * 0.42);
      const ew = ctx.measureText(c.exp ?? '').width;
      x += bw + ew + fontSize * 0.05;
    } else if (c.kind === 'frac') {
      setFont(ctx, fracSize, weight, false, family);
      const nw = ctx.measureText(c.num ?? '').width;
      const dw = ctx.measureText(c.den ?? '').width;
      const boxW = Math.max(nw, dw) + fontSize * 0.24;
      const midX = x + boxW / 2 + fontSize * 0.06;
      const barY = baselineY - fontSize * 0.30;

      ctx.fillStyle = c.color ?? style.color;
      ctx.textAlign = 'center';
      ctx.fillText(c.num ?? '', midX, barY - fontSize * 0.14);
      ctx.fillRect(midX - boxW / 2, barY, boxW, Math.max(2, fontSize * 0.055));
      ctx.fillText(c.den ?? '', midX, barY + fracSize * 0.92);
      ctx.textAlign = 'left';
      x += boxW + fontSize * 0.12;
    }
  }

  ctx.restore();
  return { width: measured.width, usedFontSize: fontSize };
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}
