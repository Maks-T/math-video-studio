import { useState } from 'react';
import { RefreshCw, Moon, Sun, AlertCircle } from 'lucide-react';
import type { SceneStyle, Step, TemplateType, VideoProject, VisualThemePreset } from '../types/algebra';
import { validateExpr } from '../math/parser';
import { FULL_TOPIC_SERIES, TEXTBOOK_PRESETS } from '../math/presets';

interface ScenarioEditorProps {
  project: VideoProject;
  selectedStepIndex: number;
  uiDarkMode: boolean;
  onToggleUiDarkMode: () => void;
  onRebuildProject: (params: {
    topicTitle: string;
    template: TemplateType;
    expressions: string[];
    userWrongAnswer?: string;
  }) => void;
  onUpdateStyle: (patch: Partial<SceneStyle>) => void;
  onUpdateStep: (stepIndex: number, patch: Partial<Step>) => void;
  onSelectStep: (stepIndex: number) => void;
}

const TEMPLATES: Array<{ id: TemplateType; label: string; hint: string }> = [
  { id: 'single', label: 'A. Один пример', hint: '60–120 с · 16:9 · титр, правило, шаги, итог, ошибка' },
  { id: 'full_topic', label: 'B. Тема целиком', hint: '4–8 мин · серия примеров + шпаргалка + викторина' },
  { id: 'short', label: 'C. Шорт 9:16', hint: '30–45 с · 1080×1920 · вертикальный формат' },
  { id: 'my_mistake', label: 'D. Моя ошибка', hint: 'Разбор неверного ответа ученика' },
];

const VISUAL_PRESETS: Array<{ id: VisualThemePreset; label: string }> = [
  { id: 'chalkboard', label: 'Классная доска' },
  { id: 'notebook', label: 'Тетрадь в клетку' },
  { id: 'clean_white', label: 'Чистый студийный' },
];

export function ScenarioEditor({
  project,
  selectedStepIndex,
  uiDarkMode,
  onToggleUiDarkMode,
  onRebuildProject,
  onUpdateStyle,
  onUpdateStep,
  onSelectStep,
}: ScenarioEditorProps) {
  const [template, setTemplate] = useState<TemplateType>(project.template);
  const [topicTitle, setTopicTitle] = useState<string>(project.topicTitle);
  const [exprInput, setExprInput] = useState<string>(project.expressions.join('\n'));
  const [wrongInput, setWrongInput] = useState<string>(project.userWrongAnswer ?? '3 - 3x');
  const [errorText, setErrorText] = useState<string | null>(null);

  const selectedStep = project.steps[selectedStepIndex] ?? project.steps[0];

  const handleApplyScenario = () => {
    const lines = exprInput
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setErrorText('Введите хотя бы одно алгебраическое выражение.');
      return;
    }

    for (const line of lines) {
      const check = validateExpr(line);
      if (!check.ok) {
        setErrorText(`Ошибка в «${line}»: ${check.error}`);
        return;
      }
    }

    if (template === 'my_mistake') {
      const wCheck = validateExpr(wrongInput);
      if (!wCheck.ok) {
        setErrorText(`Ошибка в поле «Ответ ученика»: ${wCheck.error}`);
        return;
      }
    }

    setErrorText(null);
    onRebuildProject({
      topicTitle: topicTitle.trim() || 'Упрощение выражений',
      template,
      expressions: lines,
      userWrongAnswer: template === 'my_mistake' ? wrongInput.trim() : undefined,
    });
  };

  const handleSelectPreset = (presetId: string) => {
    const p = TEXTBOOK_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setTopicTitle(p.topic);
    setExprInput(p.expression);
    setErrorText(null);
    onRebuildProject({
      topicTitle: p.topic,
      template: template === 'full_topic' ? 'single' : template,
      expressions: [p.expression],
      userWrongAnswer: template === 'my_mistake' ? wrongInput : undefined,
    });
    if (template === 'full_topic') setTemplate('single');
  };

  const handleSwitchTemplate = (nextTpl: TemplateType) => {
    setTemplate(nextTpl);
    if (nextTpl === 'full_topic' && exprInput.split('\n').filter(Boolean).length < 2) {
      const series = FULL_TOPIC_SERIES.join('\n');
      setExprInput(series);
      setTopicTitle('Раскрытие скобок и приведение подобных');
      setErrorText(null);
      onRebuildProject({
        topicTitle: 'Раскрытие скобок и приведение подобных',
        template: nextTpl,
        expressions: FULL_TOPIC_SERIES,
      });
      return;
    }

    const lines = exprInput.split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length > 0 && lines.every((l) => validateExpr(l).ok)) {
      onRebuildProject({
        topicTitle: topicTitle.trim() || project.topicTitle,
        template: nextTpl,
        expressions: lines,
        userWrongAnswer: nextTpl === 'my_mistake' ? wrongInput : undefined,
      });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Template & Expression Input Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            1. Шаблон и выражение
          </h2>
          <button
            type="button"
            onClick={onToggleUiDarkMode}
            aria-label={uiDarkMode ? 'Светлая тема интерфейса' : 'Тёмная тема интерфейса'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            {uiDarkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{uiDarkMode ? 'Светлая' : 'Тёмная'}</span>
          </button>
        </div>

        {/* Template Segmented Selector */}
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Шаблон ролика">
          {TEMPLATES.map((t) => {
            const active = template === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSwitchTemplate(t.id)}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-500 text-sky-950 dark:text-sky-100'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400'
                }`}
              >
                <div className="text-xs font-bold">{t.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                  {t.hint}
                </div>
              </button>
            );
          })}
        </div>

        {/* Textbook Presets Dropdown */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="textbook-preset-select"
            className="text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            Примеры из учебника 7 класса («Народная асвета»)
          </label>
          <select
            id="textbook-preset-select"
            defaultValue=""
            onChange={(e) => handleSelectPreset(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-sky-600"
          >
            <option value="" disabled>
              Выбрать готовый пример по теме…
            </option>
            {TEXTBOOK_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                [{p.topic}] {p.expression}
              </option>
            ))}
          </select>
        </div>

        {/* Topic Title */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="topic-title-input"
            className="text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            Название темы на титре
          </label>
          <input
            id="topic-title-input"
            type="text"
            value={topicTitle}
            onChange={(e) => setTopicTitle(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-sky-600"
          />
        </div>

        {/* Expression Input */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="expression-input"
            className="text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            {template === 'full_topic'
              ? 'Выражения (по одному в строке, 3–5 примеров)'
              : 'Алгебраическое выражение'}
          </label>
          {template === 'full_topic' ? (
            <textarea
              id="expression-input"
              rows={4}
              value={exprInput}
              onChange={(e) => setExprInput(e.target.value)}
              placeholder={'(2a + 3b) + (a - b)\n5 - (3x - 2)\n-6(2t - 3) + 5(t + 7)'}
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-sky-600"
            />
          ) : (
            <input
              id="expression-input"
              type="text"
              value={exprInput}
              onChange={(e) => setExprInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleApplyScenario();
              }}
              placeholder="Например: 5 - (3x - 2) или -6(2t - 3) + 5(t + 7)"
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-sky-600"
            />
          )}
        </div>

        {/* User Wrong Answer Input for Template D */}
        {template === 'my_mistake' && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="wrong-answer-input"
              className="text-xs font-semibold text-rose-700 dark:text-rose-400"
            >
              Ошибочный ответ ученика (для разбора)
            </label>
            <input
              id="wrong-answer-input"
              type="text"
              value={wrongInput}
              onChange={(e) => setWrongInput(e.target.value)}
              placeholder="Например: 3 - 3x"
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-rose-600"
            />
          </div>
        )}

        {errorText && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 text-xs font-medium text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-lg"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorText}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleApplyScenario}
          className="inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 rounded-lg transition-colors cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Построить сценарий</span>
        </button>
      </div>

      {/* 2. Visual Theme & Canvas Options */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          2. Оформление кадра
        </h2>

        <div className="grid grid-cols-3 gap-2">
          {VISUAL_PRESETS.map((vp) => {
            const active = project.style.preset === vp.id;
            return (
              <button
                key={vp.id}
                type="button"
                onClick={() =>
                  onUpdateStyle({
                    preset: vp.id,
                    darkMode: vp.id === 'chalkboard' ? true : vp.id === 'notebook' ? false : project.style.darkMode,
                  })
                }
                className={`px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-900 dark:text-sky-100'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {vp.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={project.style.showSubtitles}
              onChange={(e) => onUpdateStyle({ showSubtitles: e.target.checked })}
              className="rounded accent-sky-600"
            />
            <span>Субтитры в кадре</span>
          </label>
          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={project.style.enableZoom}
              onChange={(e) => onUpdateStyle({ enableZoom: e.target.checked })}
              className="rounded accent-sky-600"
            />
            <span>Зум на правило (1.15×)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={project.style.showSubstitutionCheck}
              onChange={(e) => onUpdateStyle({ showSubstitutionCheck: e.target.checked })}
              className="rounded accent-sky-600"
            />
            <span>Проверка подстановкой</span>
          </label>
          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={project.style.aspectRatio === '9:16'}
              onChange={(e) =>
                onUpdateStyle({ aspectRatio: e.target.checked ? '9:16' : '16:9' })
              }
              className="rounded accent-sky-600"
            />
            <span>Вертикальный 9:16</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="watermark-input" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Водяной знак
            </label>
            <input
              id="watermark-input"
              type="text"
              value={project.style.watermarkText}
              onChange={(e) => onUpdateStyle({ watermarkText: e.target.value })}
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="accent-color-input" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Акцентный цвет
            </label>
            <div className="flex items-center gap-2">
              <input
                id="accent-color-input"
                type="color"
                value={project.style.accentColor}
                onChange={(e) => onUpdateStyle({ accentColor: e.target.value })}
                className="w-9 h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent"
              />
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                {project.style.accentColor}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Selected Step Fine-Tuning */}
      {selectedStep && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              3. Редактор шага ({selectedStepIndex + 1}/{project.steps.length})
            </h2>
            <select
              aria-label="Выбрать шаг для редактирования"
              value={selectedStepIndex}
              onChange={(e) => onSelectStep(Number(e.target.value))}
              className="text-xs px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              {project.steps.map((s, i) => (
                <option key={s.id} value={i}>
                  {i + 1}. {s.title}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 flex flex-col gap-1">
              <label htmlFor="step-title-edit" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Заголовок шага
              </label>
              <input
                id="step-title-edit"
                type="text"
                value={selectedStep.title}
                onChange={(e) => onUpdateStep(selectedStepIndex, { title: e.target.value })}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="step-dur-edit" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Длит. (сек)
              </label>
              <input
                id="step-dur-edit"
                type="number"
                min={1}
                max={45}
                step={0.5}
                value={selectedStep.customDurationSec ?? selectedStep.durationSec}
                onChange={(e) =>
                  onUpdateStep(selectedStepIndex, {
                    customDurationSec: Math.max(1, Number(e.target.value) || 3),
                  })
                }
                className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="step-narration-edit" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Текст озвучки и субтитров (словами)
            </label>
            <textarea
              id="step-narration-edit"
              rows={3}
              value={selectedStep.narration}
              onChange={(e) => onUpdateStep(selectedStepIndex, { narration: e.target.value })}
              className="px-2.5 py-2 text-xs leading-relaxed bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
