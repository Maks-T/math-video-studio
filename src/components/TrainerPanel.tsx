import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, RefreshCw, XCircle } from 'lucide-react';
import type { ErrorDiagnosis } from '../types/algebra';
import { validateExpr } from '../math/parser';
import { diagnoseUserMistake } from '../math/mistakes';
import { generateAlgebraSteps } from '../math/stepGenerator';
import { generateExerciseByLevel, LEVEL_DESCRIPTIONS } from '../math/presets';
import { downloadCheatSheetPng, renderCheatSheetCanvas } from '../canvas/cheatSheet';

interface TrainerPanelProps {
  onMakeVideoFromExercise: (topicTitle: string, expression: string) => void;
}

export function TrainerPanel({ onMakeVideoFromExercise }: TrainerPanelProps) {
  const [level, setLevel] = useState<1 | 2 | 3 | 4 | 5>(2);
  const [seed, setSeed] = useState(101);
  const [exercise, setExercise] = useState(() => generateExerciseByLevel(2, 101));
  const [studentInput, setStudentInput] = useState('');
  const [parseErr, setParseErr] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<ErrorDiagnosis | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const cheatCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const solved = generateAlgebraSteps(exercise, { strictInvariant: false });

  useEffect(() => {
    const c = cheatCanvasRef.current;
    if (!c) return;
    const draw = () => renderCheatSheetCanvas(c);
    draw();
    document.fonts.ready.then(draw);
  }, []);

  const handleGenerateNew = (nextLevel = level) => {
    const nextSeed = seed + 37;
    setLevel(nextLevel);
    setSeed(nextSeed);
    setExercise(generateExerciseByLevel(nextLevel, nextSeed));
    setStudentInput('');
    setDiagnosis(null);
    setParseErr(null);
    setShowSolution(false);
  };

  const handleCheckAnswer = () => {
    const trimmed = studentInput.trim();
    const check = validateExpr(trimmed);
    if (!check.ok) {
      setParseErr(check.error);
      setDiagnosis(null);
      return;
    }
    setParseErr(null);
    const diag = diagnoseUserMistake(exercise, trimmed);
    setDiagnosis(diag);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 7 cols: Interactive Step Trainer & 5-Level Generator */}
      <div className="lg:col-span-7 flex flex-col gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
                Тренажёр и генератор заданий (7 класс)
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Выбери уровень сложности, упрости выражение и проверь себя — если есть ошибка, система покажет, какая именно.
              </p>
            </div>
          </div>

          {/* 5-Level Selector */}
          <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Уровень сложности">
            {([1, 2, 3, 4, 5] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                role="radio"
                aria-checked={level === lvl}
                onClick={() => handleGenerateNew(lvl)}
                className={`py-2 px-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                  level === lvl
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-900 dark:text-sky-100'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                Уровень {lvl}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-400">
            {LEVEL_DESCRIPTIONS[level].name} · образец: <span className="font-mono">{LEVEL_DESCRIPTIONS[level].example}</span>
          </div>

          {/* Active Exercise Display */}
          <div className="p-6 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col items-center gap-4">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Упрости выражение и запиши следующий шаг или итог
            </span>
            <div
              data-testid="trainer-exercise"
              className="text-3xl font-extrabold font-mono text-slate-900 dark:text-white tracking-tight text-center"
            >
              {exercise}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleGenerateNew(level)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Новое задание</span>
              </button>
              <button
                type="button"
                onClick={() => onMakeVideoFromExercise(LEVEL_DESCRIPTIONS[level].name, exercise)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-lg hover:bg-sky-100 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Сделать из этого задания видео</span>
              </button>
            </div>
          </div>

          {/* Student Answer Form */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <label htmlFor="trainer-answer-input" className="sr-only">
              Ваш шаг или ответ
            </label>
            <input
              id="trainer-answer-input"
              type="text"
              value={studentInput}
              onChange={(e) => setStudentInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCheckAnswer();
              }}
              placeholder="Введи упрощённый вид (например: -3x + 7)"
              className="flex-1 px-4 py-2.5 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-sky-600"
            />
            <button
              type="button"
              onClick={handleCheckAnswer}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              Проверить
            </button>
          </div>

          {parseErr && (
            <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-400">
              {parseErr}
            </p>
          )}

          {/* Diagnosis Feedback */}
          {diagnosis && (
            <div
              data-testid="trainer-feedback"
              className={`p-4 rounded-xl border flex flex-col gap-2 ${
                diagnosis.isEquivalent
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-100'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                {diagnosis.isEquivalent ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                )}
                <span>{diagnosis.title}</span>
              </div>
              <p className="text-xs leading-relaxed">{diagnosis.explanation}</p>
              <p className="text-xs font-semibold">Подсказка: {diagnosis.hint}</p>
            </div>
          )}

          {/* Step-by-Step Solution Reveal */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => setShowSolution((v) => !v)}
              className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
            >
              {showSolution ? 'Скрыть пошаговое решение' : 'Показать пошаговое решение'}
            </button>
            {showSolution && (
              <ol className="mt-3 flex flex-col gap-2 text-xs">
                {solved.steps.map((s, idx) => (
                  <li
                    key={s.id}
                    className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-lg flex flex-col gap-1"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      {idx + 1}. {s.title}
                    </div>
                    <div className="font-mono text-slate-900 dark:text-white">
                      {s.exprBefore} → <strong>{s.exprAfter}</strong>
                    </div>
                  </li>
                ))}
                <li className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-lg font-mono font-bold text-emerald-900 dark:text-emerald-200">
                  Ответ: {solved.finalExpr}
                </li>
              </ol>
            )}
          </div>
        </div>
      </div>

      {/* Right 5 cols: Downloadable PNG Cheat Sheet */}
      <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Шпаргалка по правилам (PNG)
          </h2>
          <button
            type="button"
            onClick={downloadCheatSheetPng}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Скачать PNG</span>
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Все главные правила алгебры 7 класса на одном листе в высоком разрешении (1600×1120) — удобно распечатать или приложить к уроку.
        </p>
        <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-white">
          <canvas ref={cheatCanvasRef} className="w-full h-auto block" />
        </div>
      </div>
    </div>
  );
}
