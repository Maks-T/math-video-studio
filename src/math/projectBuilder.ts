import type {
  ChecklistItem,
  ExportSettings,
  Scene,
  SceneStyle,
  Step,
  TemplateType,
  Timeline,
  TimelineEntry,
  VideoProject,
} from '../types/algebra';
import { exprToString, parseExpr } from './parser';
import { generateTypicalMistake, diagnoseUserMistake } from './mistakes';
import { buildSubstitutionCheck, generateAlgebraSteps } from './stepGenerator';
import { estimateSpeechDurationSec, sanitizeSpokenText, spokenMath } from './spokenMath';

export function createDefaultStyle(aspectRatio: '16:9' | '9:16' = '16:9'): SceneStyle {
  return {
    preset: 'chalkboard',
    darkMode: true,
    aspectRatio,
    enableZoom: true,
    watermarkText: 'Алгебра 7 класс',
    introSubtitle: 'Учебник «Народная асвета» · Пошаговый разбор',
    outroText: 'Подпишись и реши ещё пару примеров в тренажёре!',
    showSubtitles: true,
    showHistoryRibbon: true,
    showSubstitutionCheck: true,
    accentColor: '#38bdf8',
  };
}

export function createDefaultExportSettings(aspectRatio: '16:9' | '9:16' = '16:9'): ExportSettings {
  return {
    format: 'mp4',
    resolution: aspectRatio === '9:16' ? '9:16-1080' : '1080p',
    fps: 30,
    videoBitrateMbps: 8,
    subtitleMode: 'both',
    speechWpm: 130,
    includeLabelsInTxt: true,
    narrationVariant: 0,
  };
}

export function buildProjectFromTemplate(params: {
  id?: string;
  name?: string;
  topicTitle: string;
  template: TemplateType;
  expressions: string[];
  userWrongAnswer?: string;
  style?: Partial<SceneStyle>;
  exportSettings?: Partial<ExportSettings>;
  customSpokenDict?: Record<string, string>;
}): VideoProject {
  const template = params.template;
  const aspectRatio: '16:9' | '9:16' = template === 'short' ? '9:16' : (params.style?.aspectRatio ?? '16:9');
  const style: SceneStyle = { ...createDefaultStyle(aspectRatio), ...params.style, aspectRatio };
  const exportSettings: ExportSettings = {
    ...createDefaultExportSettings(aspectRatio),
    ...params.exportSettings,
    resolution:
      aspectRatio === '9:16'
        ? '9:16-1080'
        : params.exportSettings?.resolution === '9:16-1080'
          ? '1080p'
          : (params.exportSettings?.resolution ?? '1080p'),
  };
  const dict = params.customSpokenDict ?? {};
  const wpm = exportSettings.speechWpm;
  const variant = exportSettings.narrationVariant;

  const cleanExprs = params.expressions.map((e) => e.trim()).filter(Boolean);
  const mainExpr = cleanExprs[0] || '5 - (3x - 2)';

  let steps: Step[] = [];
  if (template === 'single') {
    steps = buildSingleExampleSteps(mainExpr, params.topicTitle, wpm, variant, dict, style);
  } else if (template === 'short') {
    steps = buildShortSteps(mainExpr, params.topicTitle, wpm, variant, dict);
  } else if (template === 'full_topic') {
    const list = cleanExprs.length >= 2 ? cleanExprs : [mainExpr, 'a - (b - c)', '-6(2t - 3) + 5(t + 7)'];
    steps = buildFullTopicSteps(list, params.topicTitle, wpm, variant, dict, style);
  } else if (template === 'my_mistake') {
    const wrong = params.userWrongAnswer?.trim() || generateTypicalMistake(mainExpr).wrongExpr;
    steps = buildMyMistakeSteps(mainExpr, wrong, params.topicTitle, wpm, variant, dict, style);
  }

  const now = new Date().toISOString();
  return {
    id: params.id ?? `proj-${Date.now()}`,
    name: params.name ?? `${params.topicTitle}: ${exprToString(parseExpr(mainExpr), { unicode: true })}`,
    topicTitle: params.topicTitle,
    template,
    expressions: cleanExprs.length > 0 ? cleanExprs : [mainExpr],
    userWrongAnswer: params.userWrongAnswer,
    steps,
    style,
    exportSettings,
    audio: {
      mode: 'none',
      stepFiles: {},
      markers: [],
      offsetSec: 0,
      bgmVolume: 0.2,
      bgmDuckVolume: 0.06,
    },
    customSpokenDict: dict,
    createdAt: now,
    updatedAt: now,
  };
}

function buildSingleExampleSteps(
  exprStr: string,
  topicTitle: string,
  wpm: number,
  variant: number,
  dict: Record<string, string>,
  style: SceneStyle
): Step[] {
  const solved = generateAlgebraSteps(exprStr, { wpm, narrationVariant: variant, customDict: dict });
  const prettyOrig = exprToString(solved.ast, { unicode: true });
  const spokenOrig = spokenMath(solved.ast, dict);
  const spokenFinal = spokenMath(solved.finalExpr, dict);
  const mistake = generateTypicalMistake(solved.ast);
  const subCheck = buildSubstitutionCheck(solved.ast, solved.finalAst);

  const titleNarration = sanitizeSpokenText(
    `Привет! Сегодня разберём тему: ${topicTitle}. Упростим выражение: ${spokenOrig}.`,
    dict
  );

  const ruleNarration = sanitizeSpokenText(
    `Запомни главное правило. ${solved.primaryRuleShort} Если не торопиться и проверять каждый знак, ошибок не будет.`,
    dict
  );

  const finalNarration = sanitizeSpokenText(
    `Готово! Итоговый ответ: ${spokenFinal}. ${
      style.showSubstitutionCheck && Object.keys(subCheck.assignments).length > 0
        ? `Можем быстро проверить подстановкой: оба выражения дают ${spokenMath(subCheck.afterVal, dict)}.`
        : ''
    }`,
    dict
  );

  const mistakeNarration = sanitizeSpokenText(
    `А теперь — типичная ошибка! ${mistake.mistakeTitle}. Многие пишут ${spokenMath(mistake.wrongExpr, dict)}, но правильно — ${spokenMath(mistake.rightExpr, dict)}. ${mistake.explanation}`,
    dict
  );

  const outroNarration = sanitizeSpokenText(
    `Отличная работа! Попробуй закрепить правило на похожем примере самостоятельно.`,
    dict
  );

  const steps: Step[] = [
    {
      id: 'step-title',
      type: 'title',
      title: 'Вступление',
      ruleName: topicTitle,
      ruleShort: style.introSubtitle,
      exprBefore: prettyOrig,
      exprAfter: prettyOrig,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.ast,
      actions: [],
      narration: titleNarration,
      animation: 'title_card',
      durationSec: Math.max(3.5, Math.min(5.5, estimateSpeechDurationSec(titleNarration, wpm, 0.8))),
    },
    {
      id: 'step-rule',
      type: 'rule',
      title: 'Запомни правило',
      ruleName: solved.primaryRuleName,
      ruleShort: solved.primaryRuleShort,
      exprBefore: prettyOrig,
      exprAfter: prettyOrig,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.ast,
      actions: [],
      narration: ruleNarration,
      animation: 'rule_card',
      durationSec: Math.max(8, estimateSpeechDurationSec(ruleNarration, wpm, 1.5)),
    },
    ...solved.steps,
    {
      id: 'step-final',
      type: 'final',
      title: 'Итоговый ответ',
      ruleName: 'Ответ в стандартном виде',
      ruleShort: 'Все скобки раскрыты, подобные слагаемые приведены.',
      exprBefore: prettyOrig,
      exprAfter: solved.finalExpr,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.finalAst,
      actions: [],
      narration: finalNarration,
      animation: 'final_box',
      durationSec: Math.max(4.5, estimateSpeechDurationSec(finalNarration, wpm, 1.2)),
      checkSubstitution: subCheck,
    },
    {
      id: 'step-mistake',
      type: 'typical_mistake',
      title: 'Типичная ошибка',
      ruleName: 'Не попадись в ловушку!',
      ruleShort: mistake.mistakeTitle,
      exprBefore: prettyOrig,
      exprAfter: mistake.rightExpr,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.finalAst,
      actions: [mistake],
      narration: mistakeNarration,
      animation: 'mistake_split',
      durationSec: Math.max(10, estimateSpeechDurationSec(mistakeNarration, wpm, 1.8)),
    },
    {
      id: 'step-outro',
      type: 'outro',
      title: 'Финальный титр',
      ruleName: 'Урок завершён',
      ruleShort: style.outroText,
      exprBefore: solved.finalExpr,
      exprAfter: solved.finalExpr,
      actions: [],
      narration: outroNarration,
      animation: 'outro_card',
      durationSec: 3.5,
    },
  ];

  return steps;
}

function buildShortSteps(
  exprStr: string,
  topicTitle: string,
  wpm: number,
  variant: number,
  dict: Record<string, string>
): Step[] {
  const solved = generateAlgebraSteps(exprStr, { wpm: Math.max(wpm, 145), narrationVariant: variant, customDict: dict });
  const prettyOrig = exprToString(solved.ast, { unicode: true });
  const hookNarration = sanitizeSpokenText(
    `Почему здесь ошибаются почти все? Разбираем ${spokenMath(solved.ast, dict)} за полминуты! ${solved.primaryRuleShort}`,
    dict
  );
  const finalNarration = sanitizeSpokenText(
    `Ответ: ${spokenMath(solved.finalExpr, dict)}. Сохрани это правило, чтобы не терять знаки!`,
    dict
  );

  return [
    {
      id: 'short-hook',
      type: 'rule',
      title: 'Правило за 5 секунд',
      ruleName: topicTitle,
      ruleShort: solved.primaryRuleShort,
      exprBefore: prettyOrig,
      exprAfter: prettyOrig,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.ast,
      actions: [],
      narration: hookNarration,
      animation: 'rule_card',
      durationSec: Math.max(4.5, estimateSpeechDurationSec(hookNarration, Math.max(wpm, 145), 0.7)),
    },
    ...solved.steps.map((s) => ({
      ...s,
      durationSec: Math.max(3.5, Number((s.durationSec * 0.85).toFixed(2))),
    })),
    {
      id: 'short-final',
      type: 'final',
      title: 'Готовый ответ',
      ruleName: 'Итог',
      ruleShort: 'Запомни этот приём!',
      exprBefore: prettyOrig,
      exprAfter: solved.finalExpr,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.finalAst,
      actions: [],
      narration: finalNarration,
      animation: 'final_box',
      durationSec: Math.max(3.5, estimateSpeechDurationSec(finalNarration, Math.max(wpm, 145), 0.8)),
    },
  ];
}

function buildFullTopicSteps(
  expressions: string[],
  topicTitle: string,
  wpm: number,
  variant: number,
  dict: Record<string, string>,
  style: SceneStyle
): Step[] {
  const steps: Step[] = [];
  const introText = sanitizeSpokenText(
    `Привет! Сегодня разбираем всю тему целиком: ${topicTitle}. Пройдём ${expressions.length} примеров от простого к сложному, а в конце проверим себя мини-викториной.`,
    dict
  );
  steps.push({
    id: 'topic-intro',
    type: 'title',
    title: 'Вступление к теме',
    ruleName: topicTitle,
    ruleShort: `От простого к сложному: ${expressions.length} примера + шпаргалка + мини-викторина`,
    exprBefore: exprToString(parseExpr(expressions[0]), { unicode: true }),
    exprAfter: exprToString(parseExpr(expressions[0]), { unicode: true }),
    actions: [],
    narration: introText,
    animation: 'title_card',
    durationSec: estimateSpeechDurationSec(introText, wpm, 1.2),
  });

  expressions.forEach((raw, idx) => {
    const solved = generateAlgebraSteps(raw, { wpm, narrationVariant: variant + idx, customDict: dict });
    const pretty = exprToString(solved.ast, { unicode: true });
    const leadNarration = sanitizeSpokenText(
      `Пример номер ${idx + 1}. Разбираем выражение: ${spokenMath(solved.ast, dict)}. Главный приём здесь — ${solved.primaryRuleName.toLowerCase()}.`,
      dict
    );
    steps.push({
      id: `ex-${idx + 1}-intro`,
      type: 'rule',
      title: `Пример ${idx + 1}: ${solved.primaryRuleName}`,
      ruleName: `Пример ${idx + 1} из ${expressions.length}`,
      ruleShort: solved.primaryRuleShort,
      exprBefore: pretty,
      exprAfter: pretty,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.ast,
      actions: [],
      narration: leadNarration,
      animation: 'rule_card',
      durationSec: estimateSpeechDurationSec(leadNarration, wpm, 1.2),
    });

    solved.steps.forEach((s, sIdx) => {
      steps.push({
        ...s,
        id: `ex-${idx + 1}-step-${sIdx + 1}`,
        title: `Пример ${idx + 1}: ${s.title}`,
      });
    });

    const ansNarration = sanitizeSpokenText(
      `Ответ в примере номер ${idx + 1}: ${spokenMath(solved.finalExpr, dict)}.`,
      dict
    );
    steps.push({
      id: `ex-${idx + 1}-final`,
      type: 'final',
      title: `Ответ (пример ${idx + 1})`,
      ruleName: `Итог примера ${idx + 1}`,
      ruleShort: 'Переходим к следующему уровню сложности.',
      exprBefore: pretty,
      exprAfter: solved.finalExpr,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.finalAst,
      actions: [],
      narration: ansNarration,
      animation: 'final_box',
      durationSec: estimateSpeechDurationSec(ansNarration, wpm, 1.0),
    });
  });

  // Summary cheat sheet
  const summaryNarration = sanitizeSpokenText(
    'Подведём итог и соберём шпаргалку. Первое: плюс перед скобкой — знаки сохраняются. Второе: минус перед скобкой — меняем все знаки внутри. Третье: при умножении на скобку умножаем на каждое слагаемое и помним, что минус на минус даёт плюс. Четвёртое: складываем только подобные слагаемые с одинаковой буквенной частью.',
    dict
  );
  steps.push({
    id: 'topic-summary',
    type: 'summary',
    title: 'Шпаргалка по теме',
    ruleName: 'Главные правила 7 класса',
    ruleShort: 'Запомни эти 4 правила — и ошибок со знаками не будет.',
    exprBefore: '',
    exprAfter: '',
    extraLines: [
      '1. +(a − b) = a − b — знаки не меняются',
      '2. −(a − b) = −a + b — меняются ВСЕ знаки внутри',
      '3. −k(a − b) = −ka + kb — умножаем каждый член; (−)·(−) = +',
      '4. Подобные: одинаковые буквы и степени (3x + 4x = 7x, но x + x² не складывается)',
    ],
    actions: [],
    narration: summaryNarration,
    animation: 'summary_sheet',
    durationSec: estimateSpeechDurationSec(summaryNarration, wpm, 1.5),
  });

  // Mini quiz with 5-second pause
  const quizExpr = '7 - (2x - 5)';
  const quizSolved = generateAlgebraSteps(quizExpr, { wpm, customDict: dict });
  const quizNarration = sanitizeSpokenText(
    `Мини-викторина! Попробуй сам упростить выражение: ${spokenMath(quizExpr, dict)}. Даю пять секунд на размышление... ... Проверяем ответ: ${spokenMath(quizSolved.finalExpr, dict)}!`,
    dict
  );
  steps.push({
    id: 'topic-quiz',
    type: 'quiz_pause',
    title: 'Попробуй сам (пауза 5 с)',
    ruleName: 'Мини-викторина',
    ruleShort: 'Успей упростить за 5 секунд, потом сверим ответ!',
    exprBefore: exprToString(quizSolved.ast, { unicode: true }),
    exprAfter: quizSolved.finalExpr,
    exprBeforeAst: quizSolved.ast,
    exprAfterAst: quizSolved.finalAst,
    actions: [],
    narration: quizNarration,
    animation: 'quiz_timer',
    quizCountdownSec: 5,
    durationSec: Math.max(10, estimateSpeechDurationSec(quizNarration, wpm, 5)),
  });

  steps.push({
    id: 'topic-outro',
    type: 'outro',
    title: 'Финальный титр',
    ruleName: 'Тема пройдена!',
    ruleShort: style.outroText,
    exprBefore: '',
    exprAfter: '',
    actions: [],
    narration: sanitizeSpokenText('Молодец! Вся тема разобрана. До встречи на следующем уроке!', dict),
    animation: 'outro_card',
    durationSec: 3.5,
  });

  return steps;
}

function buildMyMistakeSteps(
  exprStr: string,
  userWrongStr: string,
  topicTitle: string,
  wpm: number,
  variant: number,
  dict: Record<string, string>,
  style: SceneStyle
): Step[] {
  const solved = generateAlgebraSteps(exprStr, { wpm, narrationVariant: variant, customDict: dict });
  const diag = diagnoseUserMistake(exprStr, userWrongStr);
  const prettyOrig = exprToString(solved.ast, { unicode: true });

  const introNarration = sanitizeSpokenText(
    `Разбираем твою попытку в примере: ${spokenMath(solved.ast, dict)}. У тебя получилось ${spokenMath(diag.wrongExpr, dict)}. Давай найдём, где именно закралась ошибка.`,
    dict
  );

  const diagNarration = sanitizeSpokenText(
    diag.isEquivalent
      ? `Хорошая новость: твой ответ ${spokenMath(diag.wrongExpr, dict)} верный! Проверим решение шаг за шагом, чтобы убедиться.`
      : `Вот в чём дело: ${diag.title}. ${diag.explanation} Подсказка: ${diag.hint}`,
    dict
  );

  const finalNarration = sanitizeSpokenText(
    `Сравним ещё раз: вместо ${spokenMath(diag.wrongExpr, dict)} правильный ответ — ${spokenMath(diag.correctExpr, dict)}. Теперь ты точно не ошибёшься!`,
    dict
  );

  return [
    {
      id: 'err-title',
      type: 'title',
      title: 'Разбор моей ошибки',
      ruleName: topicTitle || 'Поиск ошибки',
      ruleShort: `Исходное выражение и твоё решение`,
      exprBefore: prettyOrig,
      exprAfter: diag.wrongExpr,
      exprBeforeAst: solved.ast,
      actions: [],
      narration: introNarration,
      animation: 'title_card',
      durationSec: estimateSpeechDurationSec(introNarration, wpm, 1.0),
    },
    {
      id: 'err-compare',
      type: 'typical_mistake',
      title: 'Где была ошибка',
      ruleName: diag.isEquivalent ? 'Ошибки нет!' : 'Найдена ошибка',
      ruleShort: diag.title,
      exprBefore: prettyOrig,
      exprAfter: diag.correctExpr,
      actions: [
        {
          kind: 'mistake_compare',
          mistakeType: diag.mistakeType ?? 'partial_sign_flip',
          mistakeTitle: diag.title,
          wrongExpr: diag.wrongExpr,
          rightExpr: diag.correctExpr,
          explanation: diag.explanation,
        },
      ],
      narration: diagNarration,
      animation: 'mistake_split',
      durationSec: Math.max(8, estimateSpeechDurationSec(diagNarration, wpm, 1.5)),
    },
    ...solved.steps,
    {
      id: 'err-final',
      type: 'final',
      title: 'Верный ответ',
      ruleName: 'Правильное решение',
      ruleShort: diag.hint,
      exprBefore: prettyOrig,
      exprAfter: solved.finalExpr,
      exprBeforeAst: solved.ast,
      exprAfterAst: solved.finalAst,
      actions: [],
      narration: finalNarration,
      animation: 'final_box',
      durationSec: Math.max(4.5, estimateSpeechDurationSec(finalNarration, wpm, 1.2)),
      checkSubstitution: buildSubstitutionCheck(solved.ast, solved.finalAst),
    },
    {
      id: 'err-outro',
      type: 'outro',
      title: 'Итог разбора',
      ruleName: 'Ошибка разобрана',
      ruleShort: style.outroText,
      exprBefore: solved.finalExpr,
      exprAfter: solved.finalExpr,
      actions: [],
      narration: sanitizeSpokenText('Отлично разобрали! Попробуй решить ещё один похожий пример.', dict),
      animation: 'outro_card',
      durationSec: 3.2,
    },
  ];
}

/**
 * Single source of truth for timeline computation (used by preview, local export, and Kaggle render mode).
 * Step durations come from audio files / markers when attached, or customDurationSec, or text-estimated durationSec.
 */
export function computeTimeline(project: VideoProject): Timeline {
  const fps = project.exportSettings.fps || 30;
  const entries: TimelineEntry[] = [];
  let cursor = 0;

  // If single audio track has manual/auto markers matching steps
  const markerMap = new Map<string, number>();
  if (project.audio.mode === 'single' && project.audio.markers.length > 0) {
    for (const m of project.audio.markers) {
      markerMap.set(m.stepId, m.timeSec);
    }
  }

  for (let i = 0; i < project.steps.length; i++) {
    const step = project.steps[i];
    let dur = step.customDurationSec ?? step.durationSec;

    if (project.audio.mode === 'per_step') {
      const fileInfo = project.audio.stepFiles[step.id];
      if (fileInfo && fileInfo.durationSec > 0.3) {
        dur = Number((fileInfo.durationSec + 0.35).toFixed(2));
      }
    } else if (project.audio.mode === 'single' && project.audio.singleDurationSec) {
      const startMarker = markerMap.get(step.id);
      if (startMarker !== undefined) {
        const nextStep = project.steps[i + 1];
        const nextMarker = nextStep ? markerMap.get(nextStep.id) : project.audio.singleDurationSec;
        if (nextMarker !== undefined && nextMarker > startMarker + 0.3) {
          dur = Number((nextMarker - startMarker).toFixed(2));
        }
      }
    }

    dur = Math.max(1.0, Number(dur.toFixed(3)));
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + dur).toFixed(3));
    entries.push({
      stepId: step.id,
      stepIndex: i,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(3)),
      title: step.title,
    });
    cursor = endSec;
  }

  const totalDurationSec = Number(cursor.toFixed(3));
  const totalFrames = Math.max(1, Math.round(totalDurationSec * fps));

  return {
    entries,
    totalDurationSec,
    fps,
    totalFrames,
  };
}

/**
 * Pure deterministic mapping from time `t` (seconds) to active Scene + local progress `localT` in [0, 1].
 */
export function getSceneAtTime(
  project: VideoProject,
  timeline: Timeline,
  tSec: number
): { scene: Scene; localT: number; stepIndex: number; entry: TimelineEntry } {
  const clampedT = Math.max(0, Math.min(tSec, Math.max(0, timeline.totalDurationSec - 0.0001)));
  let idx = timeline.entries.findIndex((e) => clampedT >= e.startSec && clampedT < e.endSec);
  if (idx === -1) {
    idx = Math.max(0, timeline.entries.length - 1);
  }
  const entry = timeline.entries[idx];
  const step = project.steps[idx];
  const localT =
    entry && entry.durationSec > 0
      ? Math.max(0, Math.min(1, (clampedT - entry.startSec) / entry.durationSec))
      : 0;

  // Build history ribbon lines (previous distinct algebraic expressions, max 4 prior + 1 current = 5)
  const historyLines: string[] = [];
  for (let i = 0; i < idx; i++) {
    const prev = project.steps[i];
    if (prev.animation === "rule_card" || prev.animation === "final_box") historyLines.length = 0;
    if (
      prev.type === 'expand_minus' ||
      prev.type === 'expand_plus' ||
      prev.type === 'distribute' ||
      prev.type === 'multiply_monomials' ||
      prev.type === 'collect_like' ||
      prev.type === 'sort_standard'
    ) {
      if (historyLines.length === 0 && prev.exprBefore) {
        historyLines.push(prev.exprBefore);
      }
      if (prev.exprAfter && historyLines[historyLines.length - 1] !== prev.exprAfter) {
        historyLines.push(prev.exprAfter);
      }
    }
  }
  const trimmedHistory = historyLines.slice(-4);

  return {
    scene: {
      step,
      index: idx,
      totalSteps: project.steps.length,
      historyLines: trimmedHistory,
      style: project.style,
    },
    localT,
    stepIndex: idx,
    entry,
  };
}

export function getResolutionDimensions(project: VideoProject): { width: number; height: number } {
  if (project.style.aspectRatio === '9:16' || project.exportSettings.resolution === '9:16-1080') {
    return { width: 1080, height: 1920 };
  }
  if (project.exportSettings.resolution === '720p') {
    return { width: 1280, height: 720 };
  }
  return { width: 1920, height: 1080 };
}

/**
 * Automatic pre-export checklist verifying narration completeness, formula width fit,
 * step duration sanity, and audio-video duration sync.
 */
export function runPreExportChecklist(project: VideoProject, timeline: Timeline): ChecklistItem[] {
  const items: ChecklistItem[] = [];

  // 1. Empty narration check
  const emptySteps = project.steps.filter((s) => !s.narration || s.narration.trim().length < 4);
  items.push({
    id: 'narration-empty',
    severity: emptySteps.length > 0 ? 'warn' : 'ok',
    label: 'Текст озвучки на всех шагах',
    detail:
      emptySteps.length > 0
        ? `Без текста: ${emptySteps.map((s) => s.title).join(', ')}`
        : `Все ${project.steps.length} шагов содержат текст озвучки`,
  });

  // 2. Raw math symbols in narration check
  const rawSymbolRegex = /[−·²³=^*/]|(?<![а-яА-ЯёЁ])[a-zA-Z](?![а-яА-ЯёЁ])/;
  const dirtyNarration = project.steps.filter((s) => rawSymbolRegex.test(s.narration));
  items.push({
    id: 'narration-clean',
    severity: dirtyNarration.length > 0 ? 'warn' : 'ok',
    label: 'Формулы в озвучке записаны словами',
    detail:
      dirtyNarration.length > 0
        ? `Найдены символы формул в шагах: ${dirtyNarration.map((s) => s.title).join(', ')}`
        : 'Нет символов −, ·, ², ³, = и латинских букв в тексте озвучки',
  });

  // 3. Long formula fit check
  const maxLen = project.style.aspectRatio === '9:16' ? 36 : 58;
  const wideSteps = project.steps.filter(
    (s) => s.exprBefore.length > maxLen || s.exprAfter.length > maxLen
  );
  items.push({
    id: 'formula-fit',
    severity: wideSteps.length > 0 ? 'warn' : 'ok',
    label: 'Формулы помещаются в кадр',
    detail:
      wideSteps.length > 0
        ? `Длинная формула (включено автомасштабирование): ${wideSteps[0].title}`
        : 'Все выражения комфортно помещаются по ширине с крупным шрифтом',
  });

  // 4. Step duration sanity check
  const tooLong = timeline.entries.filter((e) => e.durationSec > 50);
  items.push({
    id: 'step-duration',
    severity: tooLong.length > 0 ? 'warn' : 'ok',
    label: 'Ровная длительность шагов',
    detail:
      tooLong.length > 0
        ? `Слишком длинный шаг (>50 с): ${tooLong.map((e) => `${e.title} (${e.durationSec.toFixed(1)} с)`).join(', ')}`
        : `Общая длительность ${timeline.totalDurationSec.toFixed(1)} с (${timeline.totalFrames} кадров)`,
  });

  // 5. Audio sync check
  if (project.audio.mode === 'single' && project.audio.singleDurationSec) {
    const diff = Math.abs(project.audio.singleDurationSec - timeline.totalDurationSec);
    items.push({
      id: 'audio-sync',
      severity: diff > 1.5 ? 'warn' : 'ok',
      label: 'Синхронизация аудио и видео',
      detail:
        diff > 1.5
          ? `Длительность аудио (${project.audio.singleDurationSec.toFixed(1)} с) отличается от видео (${timeline.totalDurationSec.toFixed(1)} с) на ${diff.toFixed(1)} с`
          : `Аудио и видео согласованы (разница ${diff.toFixed(2)} с)`,
    });
  } else if (project.audio.mode === 'per_step') {
    const missing = project.steps.filter((s) => !project.audio.stepFiles[s.id]);
    items.push({
      id: 'audio-sync',
      severity: missing.length > 0 ? 'warn' : 'ok',
      label: 'Пошаговая озвучка',
      detail:
        missing.length > 0
          ? `Загружено ${project.steps.length - missing.length} из ${project.steps.length} аудиофайлов`
          : 'Аудиофайлы загружены для каждого шага',
    });
  } else {
    items.push({
      id: 'audio-sync',
      severity: 'ok',
      label: 'Режим без озвучки (субтитры)',
      detail: 'Тайминг рассчитан автоматически по скорости речи; субтитры будут вшиты в кадр',
    });
  }

  return items;
}
