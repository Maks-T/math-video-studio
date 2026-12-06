import { challenge, workedCards, quizClock } from '../math/practice';
import type {
  DistributeArcAction,
  MistakeCompareAction,
  Scene,
  Timeline,
  VideoProject,
} from '../types/algebra';
import { getSceneAtTime } from '../math/projectBuilder';
import { drawMathExpression, drawRoundedRect, wrapCanvasText } from './mathDraw';

interface ThemePalette {
  bg: string;
  bgSecondary: string;
  gridColor?: string;
  marginLineColor?: string;
  surface: string;
  surfaceBorder: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  subtitleBg: string;
  subtitleText: string;
  groupColors: string[];
}

function getPalette(scene: Scene): ThemePalette {
  const { preset, darkMode, accentColor } = scene.style;

  if (preset === 'chalkboard') {
    return {
      bg: '#132420',
      bgSecondary: '#19302a',
      surface: 'rgba(255, 255, 255, 0.06)',
      surfaceBorder: 'rgba(255, 255, 255, 0.16)',
      textPrimary: '#f5f8f2',
      textSecondary: '#c7d8d1',
      textMuted: '#89a59b',
      accent: accentColor || '#38bdf8',
      danger: '#ff6b6b',
      dangerSoft: 'rgba(255, 107, 107, 0.16)',
      success: '#4ade80',
      successSoft: 'rgba(74, 222, 128, 0.16)',
      warning: '#fbbf24',
      subtitleBg: 'rgba(10, 20, 18, 0.86)',
      subtitleText: '#f8fafc',
      groupColors: ['#60a5fa', '#c084fc', '#4ade80', '#fbbf24'],
    };
  }

  if (preset === 'notebook') {
    return {
      bg: '#fbfaf5',
      bgSecondary: '#f3f1e8',
      gridColor: 'rgba(59, 130, 246, 0.12)',
      marginLineColor: 'rgba(220, 38, 38, 0.28)',
      surface: 'rgba(255, 255, 255, 0.88)',
      surfaceBorder: 'rgba(30, 58, 138, 0.16)',
      textPrimary: '#152238',
      textSecondary: '#3b4f6e',
      textMuted: '#64748b',
      accent: '#0284c7',
      danger: '#dc2626',
      dangerSoft: 'rgba(220, 38, 38, 0.11)',
      success: '#15803d',
      successSoft: 'rgba(21, 128, 61, 0.11)',
      warning: '#b45309',
      subtitleBg: 'rgba(21, 34, 56, 0.92)',
      subtitleText: '#f8fafc',
      groupColors: ['#2563eb', '#7c3aed', '#15803d', '#d97706'],
    };
  }

  // clean_white (supports light and dark toggle)
  if (darkMode) {
    return {
      bg: '#0f172a',
      bgSecondary: '#162033',
      surface: 'rgba(30, 41, 59, 0.85)',
      surfaceBorder: 'rgba(148, 163, 184, 0.22)',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
      textMuted: '#94a3b8',
      accent: accentColor || '#38bdf8',
      danger: '#f87171',
      dangerSoft: 'rgba(248, 113, 113, 0.16)',
      success: '#34d399',
      successSoft: 'rgba(52, 211, 153, 0.16)',
      warning: '#fbbf24',
      subtitleBg: 'rgba(2, 6, 23, 0.88)',
      subtitleText: '#f8fafc',
      groupColors: ['#38bdf8', '#c084fc', '#34d399', '#fbbf24'],
    };
  }

  return {
    bg: '#ffffff',
    bgSecondary: '#f8fafc',
    surface: '#f8fafc',
    surfaceBorder: '#e2e8f0',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    accent: '#0284c7',
    danger: '#dc2626',
    dangerSoft: 'rgba(220, 38, 38, 0.10)',
    success: '#059669',
    successSoft: 'rgba(5, 150, 105, 0.10)',
    warning: '#d97706',
    subtitleBg: 'rgba(15, 23, 42, 0.90)',
    subtitleText: '#f8fafc',
    groupColors: ['#0284c7', '#7c3aed', '#059669', '#d97706'],
  };
}

// Pure deterministic easing helpers
function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function subProgress(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  return clamp01((t - start) / (end - start));
}

function getActiveSubtitle(narration: string, localT: number): string {
  const sentences = narration
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return '';
  if (sentences.length === 1) return sentences[0];

  const totalLen = sentences.reduce((acc, s) => acc + s.length, 0) || 1;
  let acc = 0;
  for (let i = 0; i < sentences.length; i++) {
    const share = sentences[i].length / totalLen;
    if (localT <= acc + share || i === sentences.length - 1) {
      return sentences[i];
    }
    acc += share;
  }
  return sentences[sentences.length - 1];
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  pal: ThemePalette,
  preset: Scene['style']['preset']
) {
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  if (preset === 'chalkboard') {
    const grad = ctx.createRadialGradient(W * 0.52, H * 0.44, 60, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle wooden/chalkboard inner border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, W - 48, H - 48);
  } else if (preset === 'notebook') {
    const step = W > H ? 44 : 40;
    ctx.strokeStyle = pal.gridColor ?? 'rgba(59,130,246,0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = step; x < W; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = step; y < H; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    // Vertical notebook margin line
    if (pal.marginLineColor) {
      ctx.strokeStyle = pal.marginLineColor;
      ctx.lineWidth = 2.5;
      const mx = W > H ? 112 : 76;
      ctx.beginPath();
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx, H);
      ctx.stroke();
    }
  } else {
    // Clean subtle radial lighting
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, pal.bg);
    grad.addColorStop(1, pal.bgSecondary);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid).trimEnd() + ellipsis).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + ellipsis : ellipsis;
}

function drawTopProgressBar(
  ctx: CanvasRenderingContext2D,
  W: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const padX = isVertical ? 54 : 68;
  const topY = isVertical ? 52 : 42;

  // Thin full-width progress rail at very top
  const overallProgress = (scene.index + localT) / Math.max(1, scene.totalSteps);
  ctx.fillStyle = pal.surfaceBorder;
  ctx.fillRect(0, 0, W, 8);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, 0, W * clamp01(overallProgress), 8);

  ctx.save();
  ctx.textBaseline = 'middle';

  // Watermark top-right (measured first so left step title never collides on 1080px vertical frames)
  const watermark = scene.style.watermarkText.trim();
  let watermarkW = 0;
  if (watermark) {
    ctx.font = `600 ${isVertical ? 24 : 21}px "Manrope", sans-serif`;
    watermarkW = ctx.measureText(watermark).width;
    ctx.fillStyle = pal.textMuted;
    ctx.textAlign = 'right';
    ctx.fillText(watermark, W - padX, topY + 14);
  }

  // Step counter text ("Шаг 3 из 7 · ...") cleanly truncated to leave gap before watermark
  ctx.font = `700 ${isVertical ? 26 : 24}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textSecondary;
  ctx.textAlign = 'left';
  const maxLabelW = W - padX * 2 - (watermarkW > 0 ? watermarkW + 32 : 0);
  const fullLabel = `Шаг ${scene.index + 1} из ${scene.totalSteps}  ·  ${scene.step.title}`;
  ctx.fillText(truncateCanvasText(ctx, fullLabel, maxLabelW), padX, topY + 14);
  ctx.restore();
}

function drawLeftRuleColumn(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  scene: Scene,
  pal: ThemePalette,
  isVertical: boolean
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, 24);
  ctx.fillStyle = pal.surface;
  ctx.fill();
  ctx.strokeStyle = pal.surfaceBorder;
  ctx.lineWidth = 2;
  ctx.stroke();

  const pad = isVertical ? 28 : 34;
  let cy = y + pad + 18;

  // Semantic badge icon + rule title (never hue alone)
  const isMinus = scene.step.type === 'expand_minus';
  const isPlus = scene.step.type === 'expand_plus';
  const badgeColor = isMinus ? pal.danger : isPlus ? pal.success : pal.accent;
  const badgeIcon = isMinus ? '−  СМЕНА ЗНАКОВ' : isPlus ? '+  ЗНАКИ СОХРАНЯЮТСЯ' : '◆  ПРАВИЛО ШАГА';

  ctx.font = `700 ${isVertical ? 22 : 18}px "Manrope", sans-serif`;
  ctx.fillStyle = badgeColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeIcon, x + pad, cy);
  cy += isVertical ? 42 : 46;

  // Rule Name (allow up to 3 lines so Russian titles never clip)
  const titleFontSize = scene.step.ruleName.length > 22 ? (isVertical ? 28 : 26) : (isVertical ? 32 : 30);
  ctx.font = `800 ${titleFontSize}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  const titleLines = wrapCanvasText(ctx, scene.step.ruleName, w - pad * 2);
  for (const line of titleLines.slice(0, 3)) {
    ctx.fillText(line, x + pad, cy);
    cy += titleFontSize + 8;
  }
  cy += 10;

  // Rule Short Description
  ctx.font = `500 ${isVertical ? 25 : 23}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textSecondary;
  const descLines = wrapCanvasText(ctx, scene.step.ruleShort, w - pad * 2);
  for (const line of descLines.slice(0, isVertical ? 3 : 6)) {
    ctx.fillText(line, x + pad, cy);
    cy += isVertical ? 34 : 33;
  }

  // Mini Sign Table for negative multiplication inside rule panel (16:9 has ample height)
  if (!isVertical && scene.step.type === 'distribute') {
    const arcs = scene.step.actions.filter((a): a is DistributeArcAction => a.kind === 'distribute_arc');
    if (arcs.some((a) => a.factorSign === '−')) {
      const boxY = Math.max(cy + 24, y + h - 220);
      drawRoundedRect(ctx, x + pad, boxY, w - pad * 2, 180, 16);
      ctx.fillStyle = pal.dangerSoft;
      ctx.fill();
      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '700 20px "Manrope", sans-serif';
      ctx.fillStyle = pal.danger;
      ctx.fillText('Таблица знаков', x + pad + 20, boxY + 34);

      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillStyle = pal.textPrimary;
      ctx.fillText('(−) · (+) = −', x + pad + 20, boxY + 84);
      ctx.fillStyle = pal.success;
      ctx.fillText('(−) · (−) = +', x + pad + 20, boxY + 132);
    }
  }

  ctx.restore();
}

function drawSubtitlesBar(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  if (!scene.style.showSubtitles || !scene.step.narration.trim()) return;
  const narration = scene.step.narration;
  const split = scene.step.animation === 'quiz_timer' ? narration.search(/Проверяем ответ/i) : -1;
  const text = split < 0 ? getActiveSubtitle(narration, localT)
    : localT < .72 ? getActiveSubtitle(narration.slice(0, split), localT / .72)
    : getActiveSubtitle(narration.slice(split), (localT - .72) / .28);
  if (!text) return;

  ctx.save();
  const fontSize = isVertical ? 34 : 32;
  ctx.font = `600 ${fontSize}px "Manrope", sans-serif`;
  const maxW = W - (isVertical ? 120 : 280);
  const lines = wrapCanvasText(ctx, text, maxW).slice(0, 3);
  const lineH = Math.round(fontSize * 1.38);
  const padV = 22;
  const padH = 38;
  const boxH = lines.length * lineH + padV * 2;
  const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 240);
  const boxW = Math.min(W - 80, maxLineW + padH * 2);
  const boxX = (W - boxW) / 2;
  const boxY = H - boxH - (isVertical ? 64 : 40);

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 18);
  ctx.fillStyle = pal.subtitleBg;
  ctx.fill();

  ctx.fillStyle = pal.subtitleText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, idx) => {
    ctx.fillText(line, W / 2, boxY + padV + lineH * idx + lineH / 2);
  });
  ctx.restore();
}

function drawHistoryRibbon(
  ctx: CanvasRenderingContext2D,
  stageCx: number,
  topY: number,
  stageW: number,
  historyLines: string[],
  pal: ThemePalette,
  isVertical: boolean
) {
  if (historyLines.length === 0) return;
  const lines = historyLines.slice(-4);
  const lineGap = isVertical ? 62 : 56;
  const fontSize = isVertical ? 38 : 36;

  lines.forEach((expr, idx) => {
    const recency = (idx + 1) / lines.length; // older = dimmer, newer = brighter
    ctx.save();
    ctx.globalAlpha = 0.24 + recency * 0.34;
    drawMathExpression(ctx, expr, stageCx, topY + idx * lineGap, stageW - 80, {
      fontSize,
      weight: 600,
      color: pal.textSecondary,
    });
    ctx.restore();
  });
}

function drawTitleScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const enter = 0.85 + .15 * easeOutCubic(localT);
  const yOff = (1 - enter) * 32;

  ctx.save();
  ctx.globalAlpha = enter;

  // Topic kicker
  ctx.font = `700 ${isVertical ? 32 : 28}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ВИДЕОУРОК · АЛГЕБРА 7 КЛАСС', W / 2, H * (isVertical ? 0.26 : 0.24) + yOff);

  // Main title
  ctx.font = `800 ${isVertical ? 68 : 74}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  const titleLines = wrapCanvasText(ctx, scene.step.ruleName, W - 180);
  let ty = H * (isVertical ? 0.33 : 0.35) + yOff;
  titleLines.slice(0, 2).forEach((line) => {
    ctx.fillText(line, W / 2, ty);
    ty += isVertical ? 82 : 88;
  });

  // Big Expression Frame
  const boxW = Math.min(W - 140, isVertical ? 940 : 1280);
  const boxH = isVertical ? 230 : 210;
  const boxX = (W - boxW) / 2;
  const boxY = H * (isVertical ? 0.48 : 0.50) + yOff * 0.6;

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 28);
  ctx.fillStyle = pal.surface;
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  drawMathExpression(ctx, scene.step.exprBefore, W / 2, boxY + boxH / 2 + 24, boxW - 90, {
    fontSize: isVertical ? 76 : 86,
    weight: 800,
    color: pal.textPrimary,
    highlightSigns: true,
    minusColor: pal.danger,
    plusColor: pal.success,
  });

  // Intro subtitle (wrapped cleanly for narrow 9:16 vertical screens)
  ctx.font = `500 ${isVertical ? 30 : 28}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textSecondary;
  const subLines = wrapCanvasText(ctx, scene.step.ruleShort, W - 140).slice(0, 2);
  subLines.forEach((line, idx) => {
    ctx.fillText(line, W / 2, boxY + boxH + 58 + idx * (isVertical ? 42 : 38));
  });

  ctx.restore();
}

function drawRuleCardScene(
  nextAnimation: string,
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const enter = 0.85 + .15 * easeOutCubic(localT);
  const cardW = Math.min(W - 140, isVertical ? 940 : 1380);
  const cardH = isVertical ? 880 : 580;
  const cardX = (W - cardW) / 2;
  const cardY = (H - cardH) / 2 - (isVertical ? 40 : 70);

  ctx.save();
  ctx.globalAlpha = enter;

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fillStyle = pal.surface;
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Header
  ctx.font = `700 ${isVertical ? 30 : 26}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.accent;
  ctx.textAlign = 'center';
  ctx.fillText('★  ЗАПОМНИ ПРАВИЛО', W / 2, cardY + 68);

  const ruleTitleSize = isVertical && scene.step.ruleName.length > 26 ? 44 : isVertical ? 52 : 56;
  ctx.font = `800 ${ruleTitleSize}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  ctx.fillText(scene.step.ruleName, W / 2, cardY + 136, cardW - 100);

  // Rule body
  ctx.font = `600 ${isVertical ? 36 : 34}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textSecondary;
  const lines = wrapCanvasText(ctx, scene.step.ruleShort, cardW - 120);
  let ly = cardY + 216;
  lines.slice(0, 3).forEach((l) => {
    ctx.fillText(l, W / 2, ly);
    ly += 48;
  });

  // Visual Mini-Diagram illustrating the key rule (Minus before bracket vs Plus vs Distribute)
  const diagY = cardY + (isVertical ? 430 : 350);
  const diagW = cardW - 140;
  const diagH = isVertical ? 260 : 175;
  const diagX = cardX + 70;
  drawRoundedRect(ctx, diagX, diagY, diagW, diagH, 22);
  ctx.fillStyle = pal.dangerSoft;
  ctx.fill();
  ctx.strokeStyle = pal.danger;
  ctx.lineWidth = 2;
  ctx.stroke();

  const arrowP = easeInOutCubic(subProgress(localT, 0.25, 0.72));
  const examples: Record<string, [string, string]> = {
    plus_dissolve: ['+(a − b) = a − b', 'Оба знака сохраняются'],
    minus_fly_flip: ['−(a − b) = −a + b', 'Меняем знак каждого слагаемого'],
    distribute_arcs: ['k(a − b) = ka − kb', 'Умножаем на каждое слагаемое'],
    like_terms_slide: ['3x − x = (3 − 1)x = 2x', 'У слагаемого x коэффициент равен единице'],
  };
  const [diagramFormula, hint] = examples[nextAnimation] ?? [scene.step.exprBefore, 'Попробуй сделать первый шаг'];
  const visibleFormula = arrowP < .35 ? diagramFormula.split(' = ')[0] + (diagramFormula.includes(' = ') ? ' = ?' : '') : diagramFormula;
  drawMathExpression(ctx, visibleFormula, W / 2, diagY + diagH * 0.56, diagW - 60, {
    fontSize: isVertical ? 58 : 66,
    weight: 800,
    color: pal.textPrimary,
    highlightSigns: true,
    minusColor: pal.danger,
    plusColor: pal.success,
  });

  // Animated explanation tag below diagram
  ctx.globalAlpha = enter * arrowP;
  ctx.font = `700 ${isVertical ? 28 : 25}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.warning;
  ctx.fillText(hint, W / 2, diagY + diagH - 28, diagW - 48);

  ctx.restore();
}

// Keep the starting expression in place. Each operation has its own slot,
// so seeking, pausing and rendering separate segments show the same working.
function drawWorkedStep(ctx: CanvasRenderingContext2D, x: number, y: number, w: number,
  h: number, scene: Scene, t: number, pal: ThemePalette, vertical: boolean) {
  const step = scene.step;
  const cards = workedCards(step);
  const question = challenge(step);
  const cx = x + w / 2;
  ctx.save();
  ctx.textAlign = 'center';
  if (scene.style.showHistoryRibbon) {
    drawHistoryRibbon(ctx, cx, y + 56, w, scene.historyLines.filter(s => s !== step.exprBefore).slice(-1), pal, vertical);
  }
  const formula = (s: string, mid: number, baseline: number, width: number, size: number) =>
    drawMathExpression(ctx, s, mid, baseline, width, { fontSize: size, weight: 800,
      color: pal.textPrimary, highlightSigns: true, minusColor: pal.danger, plusColor: pal.success });
  formula(step.exprBefore, cx, y + h * .23, w - 72, 70);
  ctx.font = '800 38px Manrope, sans-serif';
  ctx.fillStyle = pal.accent;
  ctx.fillText(question?.prompt ?? 'Каким будет следующий шаг?', cx, y + h * .34, w - 64);
  const cols = Math.min(vertical ? 2 : 4, Math.max(1, cards.length));
  const rows = Math.max(1, Math.ceil(cards.length / cols));
  const gap = 16;
  const cw = Math.min(630, (w - 64 - gap * (cols - 1)) / cols);
  const ch = (h * .36 - gap * (rows - 1)) / rows;
  cards.forEach((card, i) => {
    const row = Math.floor(i / cols);
    const count = Math.min(cols, cards.length - row * cols);
    const mid = cx + (i % cols - (count - 1) / 2) * (cw + gap);
    const top = y + h * .39 + row * (ch + gap);
    const p = clamp01((t - .18) * cards.length / .56 - i);
    const reveal = easeOutCubic(subProgress(p, .26, .78));
    const color = pal.groupColors[i % pal.groupColors.length];
    ctx.save();
    drawRoundedRect(ctx, mid - cw / 2, top, cw, ch, 20);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.strokeStyle = p > 0 ? color : pal.surfaceBorder;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(mid - (cw - 44) / 2, top + ch * .48, (cw - 44) * p, 4);
    ctx.font = '700 31px Manrope, sans-serif';
    const detail = card.detail;
    if (card.text) ctx.fillText(card.from, mid, top + ch * .32, cw - 24);
    else formula(card.from, mid, top + ch * .32, cw - 30, Math.min(44, ch * .22));
    ctx.globalAlpha = 1 - reveal;
    ctx.fillText('?', mid, top + ch * .80);
    ctx.globalAlpha = reveal;
    const baseline = top + ch * (detail ? .89 : .81) + (1 - reveal) * 12;
    if (detail) {
      ctx.font = '700 23px Manrope, sans-serif';
      ctx.fillText(detail, mid, top + ch * .66, cw - 24);
    }
    if (card.text) ctx.fillText(card.to, mid, baseline, cw - 24);
    else formula(card.to, mid, baseline, cw - 30, Math.min(48, ch * .22));
    ctx.restore();
  });
  const p = easeOutCubic(subProgress(t, .75, .87));
  ctx.globalAlpha = p;
  const zoom = scene.style.enableZoom ? 1 + .04 * (1 - p) : 1;
  ctx.translate(cx, y + h * .91 + 16 * (1 - p));
  ctx.scale(zoom, zoom);
  formula(step.exprAfter, 0, 0, w - 80, 68);
  ctx.restore();
}

function drawGenericTransformScene(
  ctx: CanvasRenderingContext2D,
  stageX: number,
  stageY: number,
  stageW: number,
  stageH: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const cx = stageX + stageW / 2;
  if (scene.style.showHistoryRibbon) {
    drawHistoryRibbon(ctx, cx, stageY + 54, stageW, scene.historyLines, pal, isVertical);
  }
  const topY = stageY + stageH * 0.40;
  const botY = stageY + stageH * 0.66;
  const afterP = easeOutCubic(subProgress(localT, 0.35, 0.68));

  drawMathExpression(ctx, scene.step.exprBefore, cx, topY, stageW - 80, {
    fontSize: isVertical ? 58 : 66,
    weight: 700,
    color: pal.textSecondary,
  });

  ctx.save();
  ctx.globalAlpha = afterP;
  ctx.font = '700 32px "Manrope", sans-serif';
  ctx.fillStyle = pal.accent;
  ctx.textAlign = 'center';
  ctx.fillText('↓', cx, (topY + botY) / 2 - 14);

  drawMathExpression(ctx, scene.step.exprAfter, cx, botY, stageW - 80, {
    fontSize: isVertical ? 64 : 74,
    weight: 800,
    color: pal.textPrimary,
    highlightSigns: true,
    minusColor: pal.danger,
    plusColor: pal.success,
  });
  ctx.restore();
}

function drawFinalBoxScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const enter = 0.85 + .15 * easeOutCubic(localT);
  const cx = W / 2;
  const boxW = Math.min(W - 140, isVertical ? 940 : 1260);
  const boxH = isVertical ? 320 : 280;
  const boxX = (W - boxW) / 2;
  const boxY = H * (isVertical ? 0.30 : 0.28);

  ctx.save();
  ctx.globalAlpha = enter;

  ctx.font = `700 ${isVertical ? 34 : 30}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.success;
  ctx.textAlign = 'center';
  ctx.fillText('✓  ИТОГОВЫЙ ОТВЕТ', cx, boxY - 40);

  // Original expression above
  if (scene.step.exprBefore) {
    drawMathExpression(ctx, `${scene.step.exprBefore} =`, cx, boxY + 68, boxW - 100, {
      fontSize: isVertical ? 40 : 42,
      weight: 600,
      color: pal.textSecondary,
    });
  }

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 28);
  ctx.fillStyle = pal.successSoft;
  ctx.fill();
  ctx.strokeStyle = pal.success;
  ctx.lineWidth = 4;
  ctx.stroke();

  drawMathExpression(ctx, scene.step.exprAfter, cx, boxY + boxH * 0.68, boxW - 100, {
    fontSize: isVertical ? 78 : 92,
    weight: 800,
    color: pal.textPrimary,
    highlightSigns: true,
    minusColor: pal.danger,
    plusColor: pal.success,
  });

  // Optional substitution check card
  const sub = scene.step.checkSubstitution;
  if (scene.style.showSubstitutionCheck && sub && Object.keys(sub.assignments).length > 0) {
    const checkP = easeOutCubic(subProgress(localT, 0.35, 0.62));
    const checkY = boxY + boxH + 46;
    const assignStr = Object.entries(sub.assignments)
      .map(([k, v]) => `${k} = ${v}`)
      .join(', ');

    ctx.save();
    ctx.globalAlpha *= checkP;
    drawRoundedRect(ctx, boxX, checkY, boxW, 128, 20);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.strokeStyle = pal.surfaceBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `700 ${isVertical ? 26 : 24}px "Manrope", sans-serif`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(`Проверка подстановкой (${assignStr})`, cx, checkY + 42, boxW - 60);

    ctx.font = `700 ${isVertical ? 28 : 28}px "JetBrains Mono", monospace`;
    ctx.fillStyle = pal.success;
    ctx.fillText(`Исходное: ${sub.beforeVal}   =   Ответ: ${sub.afterVal}   ✓ Совпадает`, cx, checkY + 92, boxW - 60);
    ctx.restore();
  }

  ctx.restore();
}

function drawMistakeSplitScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const m = scene.step.actions.find((a): a is MistakeCompareAction => a.kind === 'mistake_compare');
  const cx = W / 2;
  const padX = isVertical ? 54 : 84;
  const topY = isVertical ? 140 : 122;

  ctx.save();
  ctx.font = `800 ${isVertical ? 48 : 48}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = 'center';
  ctx.fillText(scene.step.title, cx, topY + 20);

  if (scene.step.exprBefore) {
    drawMathExpression(ctx, scene.step.exprBefore, cx, topY + 94, W - 160, {
      fontSize: isVertical ? 48 : 50,
      weight: 700,
      color: pal.textSecondary,
    });
  }

  const wrongP = easeOutCubic(subProgress(localT, 0.05, 0.28));
  const rightP = easeOutCubic(subProgress(localT, 0.34, 0.58));

  const wrongExpr = m?.wrongExpr ?? '';
  const rightExpr = m?.rightExpr ?? scene.step.exprAfter;
  const explanation = m?.explanation ?? scene.step.ruleShort;

  if (isVertical) {
    const cardW = W - padX * 2;
    const cardH = 310;
    const y1 = topY + 154;
    const y2 = y1 + cardH + 34;

    // Red wrong box
    ctx.save();
    ctx.globalAlpha = wrongP;
    drawRoundedRect(ctx, padX, y1, cardW, cardH, 26);
    ctx.fillStyle = pal.dangerSoft;
    ctx.fill();
    ctx.strokeStyle = pal.danger;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = '800 32px "Manrope", sans-serif';
    ctx.fillStyle = pal.danger;
    ctx.fillText('✗  НЕВЕРНО (частая ошибка)', cx, y1 + 56);
    drawMathExpression(ctx, wrongExpr, cx, y1 + 184, cardW - 70, {
      fontSize: 64,
      weight: 800,
      color: pal.danger,
    });
    ctx.restore();

    // Green right box
    ctx.save();
    ctx.globalAlpha = rightP;
    drawRoundedRect(ctx, padX, y2, cardW, cardH, 26);
    ctx.fillStyle = pal.successSoft;
    ctx.fill();
    ctx.strokeStyle = pal.success;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = '800 32px "Manrope", sans-serif';
    ctx.fillStyle = pal.success;
    ctx.fillText('✓  ВЕРНО', cx, y2 + 56);
    drawMathExpression(ctx, rightExpr, cx, y2 + 184, cardW - 70, {
      fontSize: 64,
      weight: 800,
      color: pal.success,
    });
    ctx.restore();

    // Explanation footer
    ctx.font = '600 30px "Manrope", sans-serif';
    ctx.fillStyle = pal.textSecondary;
    const expLines = wrapCanvasText(ctx, explanation, cardW);
    expLines.slice(0, 3).forEach((l, i) => {
      ctx.fillText(l, cx, y2 + cardH + 62 + i * 42);
    });
  } else {
    const gap = 46;
    const cardW = (W - padX * 2 - gap) / 2;
    const cardH = 380;
    const cardY = topY + 148;

    // Left: Red Wrong
    ctx.save();
    ctx.globalAlpha = wrongP;
    drawRoundedRect(ctx, padX, cardY, cardW, cardH, 28);
    ctx.fillStyle = pal.dangerSoft;
    ctx.fill();
    ctx.strokeStyle = pal.danger;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.font = '800 32px "Manrope", sans-serif';
    ctx.fillStyle = pal.danger;
    ctx.fillText('✗  НЕВЕРНО', padX + cardW / 2, cardY + 62);

    drawMathExpression(ctx, wrongExpr, padX + cardW / 2, cardY + 218, cardW - 70, {
      fontSize: 68,
      weight: 800,
      color: pal.danger,
    });
    ctx.restore();

    // Right: Green Right
    const rx = padX + cardW + gap;
    ctx.save();
    ctx.globalAlpha = rightP;
    drawRoundedRect(ctx, rx, cardY, cardW, cardH, 28);
    ctx.fillStyle = pal.successSoft;
    ctx.fill();
    ctx.strokeStyle = pal.success;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.font = '800 32px "Manrope", sans-serif';
    ctx.fillStyle = pal.success;
    ctx.fillText('✓  ВЕРНО', rx + cardW / 2, cardY + 62);

    drawMathExpression(ctx, rightExpr, rx + cardW / 2, cardY + 218, cardW - 70, {
      fontSize: 68,
      weight: 800,
      color: pal.success,
    });
    ctx.restore();

    // Explanation below
    ctx.font = '600 28px "Manrope", sans-serif';
    ctx.fillStyle = pal.textPrimary;
    const expLines = wrapCanvasText(ctx, explanation, W - padX * 2);
    expLines.slice(0, 2).forEach((l, i) => {
      ctx.fillText(l, cx, cardY + cardH + 58 + i * 40);
    });
  }
  ctx.restore();
}

function drawSummarySheetScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const cx = W / 2;
  const padX = isVertical ? 56 : 110;
  const lines = scene.step.extraLines ?? [];

  ctx.save();
  ctx.font = `800 ${isVertical ? 52 : 54}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  ctx.textAlign = 'center';
  ctx.fillText(scene.step.ruleName, cx, isVertical ? 170 : 140);

  const startY = isVertical ? 260 : 220;
  const rowH = isVertical ? 190 : 132;
  const rowGap = 24;

  lines.forEach((line, idx) => {
    const p = easeOutCubic(subProgress(localT, idx * 0.14, idx * 0.14 + 0.18));
    if (p <= 0.01) return;
    const ry = startY + idx * (rowH + rowGap);
    ctx.save();
    ctx.globalAlpha = p;
    drawRoundedRect(ctx, padX, ry, W - padX * 2, rowH, 20);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.strokeStyle = pal.groupColors[idx % pal.groupColors.length];
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = `700 ${isVertical ? 32 : 30}px "Manrope", sans-serif`;
    ctx.fillStyle = pal.textPrimary;
    ctx.textAlign = 'left';
    const wrapped = wrapCanvasText(ctx, line, W - padX * 2 - 64);
    wrapped.slice(0, 2).forEach((wl, wi) => {
      ctx.fillText(wl, padX + 32, ry + (wrapped.length === 1 ? rowH / 2 + 6 : 52 + wi * 44));
    });
    ctx.restore();
  });
  ctx.restore();
}

function drawQuizTimerScene(
  duration: number,
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const cx = W / 2;
  const { progress: countdownProgress, seconds: secondsLeft } =
    quizClock(localT, duration, scene.step.quizCountdownSec ?? 5);
  const revealP = easeOutCubic(subProgress(localT, 0.72, 0.88));

  ctx.save();
  ctx.font = `800 ${isVertical ? 50 : 52}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.warning;
  ctx.textAlign = 'center';
  ctx.fillText('ПОПРОБУЙ САМ!', cx, isVertical ? 180 : 150);

  drawMathExpression(ctx, scene.step.exprBefore, cx, isVertical ? 360 : 300, W - 160, {
    fontSize: isVertical ? 74 : 84,
    weight: 800,
    color: pal.textPrimary,
    highlightSigns: true,
    minusColor: pal.danger,
    plusColor: pal.success,
  });

  // Circular countdown dial
  const dialY = isVertical ? 680 : 530;
  const radius = isVertical ? 110 : 96;

  if (revealP < 0.99) {
    ctx.save();
    ctx.globalAlpha = 1 - revealP;
    ctx.beginPath();
    ctx.arc(cx, dialY, radius, 0, Math.PI * 2);
    ctx.strokeStyle = pal.surfaceBorder;
    ctx.lineWidth = 14;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      cx,
      dialY,
      radius,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * (1 - countdownProgress)
    );
    ctx.strokeStyle = pal.warning;
    ctx.lineWidth = 14;
    ctx.stroke();

    ctx.font = `800 ${isVertical ? 82 : 76}px "JetBrains Mono", monospace`;
    ctx.fillStyle = pal.textPrimary;
    ctx.textBaseline = 'middle';
    ctx.fillText(String(secondsLeft), cx, dialY + 4);
    ctx.restore();
  }

  // Answer reveal after pause
  if (revealP > 0.01) {
    const boxW = Math.min(W - 140, 820);
    const boxH = 200;
    ctx.save();
    ctx.globalAlpha = revealP;
    ctx.textBaseline = "alphabetic";
    drawRoundedRect(ctx, cx - boxW / 2, dialY - boxH / 2, boxW, boxH, 26);
    ctx.fillStyle = pal.successSoft;
    ctx.fill();
    ctx.strokeStyle = pal.success;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.font = '700 28px "Manrope", sans-serif';
    ctx.fillStyle = pal.success;
    ctx.fillText('✓  ПРОВЕРЬ ОТВЕТ', cx, dialY - 56);

    drawMathExpression(ctx, scene.step.exprAfter, cx, dialY + 44, boxW - 80, {
      fontSize: 74,
      weight: 800,
      color: pal.textPrimary,
    });
    ctx.restore();
  }

  ctx.restore();
}

function drawOutroScene(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  localT: number,
  pal: ThemePalette,
  isVertical: boolean
) {
  const enter = 0.85 + .15 * easeOutCubic(localT);
  ctx.save();
  ctx.globalAlpha = enter;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `800 ${isVertical ? 66 : 74}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.textPrimary;
  ctx.fillText(scene.step.ruleName, W / 2, H * 0.42);

  ctx.font = `600 ${isVertical ? 36 : 36}px "Manrope", sans-serif`;
  ctx.fillStyle = pal.accent;
  const lines = wrapCanvasText(ctx, scene.step.ruleShort, W - 200);
  lines.forEach((l, i) => {
    ctx.fillText(l, W / 2, H * 0.54 + i * 50);
  });

  if (scene.style.watermarkText) {
    ctx.font = '600 26px "Manrope", sans-serif';
    ctx.fillStyle = pal.textMuted;
    ctx.fillText(scene.style.watermarkText, W / 2, H * 0.72);
  }
  ctx.restore();
}

/**
 * PURE DETERMINISTIC FRAME RENDERER: renderFrame(ctx, project, timeline, tSec).
 * Holds zero state between frames — identical `tSec` always produces a bit-for-bit identical canvas image.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: VideoProject,
  timeline: Timeline,
  tSec: number
): void {
  const isVertical = ctx.canvas.height > ctx.canvas.width;
  const W = isVertical ? 1080 : 1920;
  const H = isVertical ? 1920 : 1080;
  const { scene, localT, entry } = getSceneAtTime(project, timeline, tSec);
  const pal = getPalette(scene);

  // Full deterministic context reset so identical tSec always produces bit-for-bit identical pixels
  ctx.save();
  ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.height / H, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 1;

  drawBackground(ctx, W, H, pal, scene.style.preset);
  ctx.save();
  const entryProgress = clamp01(localT * entry.durationSec / .32);
  const anim = scene.step.animation;
  if (anim === 'title_card') {
    drawTitleScene(ctx, W, H, scene, entryProgress, pal, isVertical);
  } else if (anim === 'rule_card') {
    drawRuleCardScene(project.steps[scene.index + 1]?.animation ?? "", ctx, W, H, scene, localT, pal, isVertical);
  } else if (anim === 'final_box') {
    drawFinalBoxScene(ctx, W, H, scene, localT, pal, isVertical);
  } else if (anim === 'mistake_split') {
    drawMistakeSplitScene(ctx, W, H, scene, localT, pal, isVertical);
  } else if (anim === 'summary_sheet') {
    drawSummarySheetScene(ctx, W, H, scene, localT, pal, isVertical);
  } else if (anim === 'quiz_timer') {
    drawQuizTimerScene(entry.durationSec, ctx, W, H, scene, localT, pal, isVertical);
  } else if (anim === 'outro_card') {
    drawOutroScene(ctx, W, H, scene, entryProgress, pal, isVertical);
  } else {
    // Active algebraic step: Left rule column + Center/Right main math stage (or Top rule strip in 9:16)
    const padX = isVertical ? 54 : 68;
    const topSafe = isVertical ? 124 : 104;
    const bottomSafe = scene.style.showSubtitles ? (isVertical ? 268 : 230) : 64;

    let stageX: number;
    let stageY: number;
    let stageW: number;
    let stageH: number;

    if (isVertical) {
      const ruleH = 260;
      drawLeftRuleColumn(ctx, padX, topSafe, W - padX * 2, ruleH, scene, pal, true);
      stageX = padX;
      stageY = topSafe + ruleH + 28;
      stageW = W - padX * 2;
      stageH = H - stageY - bottomSafe;
    } else {
      const leftW = 470;
      const gap = 42;
      const availH = H - topSafe - bottomSafe;
      drawLeftRuleColumn(ctx, padX, topSafe, leftW, availH, scene, pal, false);
      stageX = padX + leftW + gap;
      stageY = topSafe;
      stageW = W - stageX - padX;
      stageH = availH;
    }

    // Subtle stage backdrop
    drawRoundedRect(ctx, stageX, stageY, stageW, stageH, 28);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.strokeStyle = pal.surfaceBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    if (['minus_fly_flip', 'plus_dissolve', 'distribute_arcs', 'like_terms_slide'].includes(anim)) {
      drawWorkedStep(ctx, stageX, stageY, stageW, stageH, scene, localT, pal, isVertical);
    } else {
      drawGenericTransformScene(ctx, stageX, stageY, stageW, stageH, scene, localT, pal, isVertical);
    }
  }

  ctx.restore();

  // Persistent chrome: top progress & step counter + bottom subtitles
  drawTopProgressBar(ctx, W, scene, localT, pal, isVertical);
  drawSubtitlesBar(ctx, W, H, scene, localT, pal, isVertical);
  ctx.restore();
}
