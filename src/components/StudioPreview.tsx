import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Timeline, VideoProject } from '../types/algebra';
import { getResolutionDimensions, getSceneAtTime } from '../math/projectBuilder';
import { challenge } from '../math/practice';
import { renderFrame } from '../canvas/renderFrame';

interface StudioPreviewProps {
  project: VideoProject;
  timeline: Timeline;
  currentTimeSec: number;
  isPlaying: boolean;
  muted: boolean;
  onTogglePlay: () => void;
  onSeek: (tSec: number) => void;
  onToggleMute: () => void;
  onSelectStep: (stepIndex: number) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}.${tenths}`;
}

export function StudioPreview({
  project,
  timeline,
  currentTimeSec,
  isPlaying,
  muted,
  onTogglePlay,
  onSeek,
  onToggleMute,
  onSelectStep,
}: StudioPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dims = getResolutionDimensions(project);
  const isVertical = dims.height > dims.width;

  const { scene, stepIndex } = getSceneAtTime(project, timeline, currentTimeSec);

  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState('');
  const questions = useMemo(() => project.steps.flatMap((step, i) => {
    const question = challenge(step);
    return question ? [{ ...question, expr: step.exprBefore, i }] : [];
  }), [project.steps]);
  const current = questions[index];
  const jump = (n: number) => {
    setChoice('');
    setIndex(n);
    const i = questions[n].i;
    onSeek(timeline.entries[i].startSec);
    onSelectStep(i);
  };

  // Pure deterministic canvas paint whenever project, timeline, or time changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let cancelled = false;
    const draw = () => {
      if (!cancelled) {
        renderFrame(ctx, project, timeline, currentTimeSec);
      }
    };
    draw();
    if (document.fonts.status === 'loading') document.fonts.ready.then(draw);
    return () => {
      cancelled = true;
    };
  }, [project, timeline, currentTimeSec, dims.width, dims.height]);

  const handlePrevStep = () => {
    const targetIdx = Math.max(0, stepIndex - 1);
    const entry = timeline.entries[targetIdx];
    if (entry) {
      onSeek(entry.startSec);
      onSelectStep(targetIdx);
    }
  };

  const handleNextStep = () => {
    const targetIdx = Math.min(timeline.entries.length - 1, stepIndex + 1);
    const entry = timeline.entries[targetIdx];
    if (entry) {
      onSeek(entry.startSec);
      onSelectStep(targetIdx);
    }
  };

  return (
    <section
      aria-label="Предпросмотр видеоурока"
      className="flex flex-col gap-4"
      data-testid="studio-preview"
    >
      {/* Stage Canvas Container */}
      <div className="bg-slate-900 dark:bg-black rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-center overflow-hidden">
        <div
          className={`relative w-full flex items-center justify-center ${
            isVertical ? 'max-h-[540px]' : ''
          }`}
        >
          <canvas
            ref={canvasRef}
            data-testid="preview-canvas"
            width={dims.width}
            height={dims.height}
            className={
              isVertical
                ? 'h-[520px] w-auto aspect-[9/16] rounded-lg shadow-sm bg-black'
                : 'w-full h-auto aspect-video rounded-lg shadow-sm bg-black'
            }
          />
        </div>
      </div>

      {questions.length > 0 && <>
        <button type="button" className="rounded-xl bg-indigo-600 text-white font-bold p-3"
          onClick={() => {
            if (isPlaying) onTogglePlay();
            const next = questions.findIndex(q => q.i >= stepIndex);
            jump(next < 0 ? 0 : next);
            dialog.current?.showModal();
          }}>Решить самому · вопросов в уроке {questions.length}</button>
        <dialog ref={dialog} aria-label="Самопроверка"
          className="m-auto w-[min(92vw,640px)] rounded-2xl p-7 bg-slate-950 text-white backdrop:bg-slate-950/95">
          {current && <div className="grid gap-5 text-center">
            <div className="text-sky-300">Вопрос {index + 1} из {questions.length}</div>
            <div className="text-3xl font-bold break-words">{current.expr}</div>
            <p className="text-xl">{current.prompt}</p>
            <div className="flex flex-wrap gap-3 justify-center">
              {current.options.map(value => <button key={value} type="button"
                aria-pressed={choice === value} onClick={() => setChoice(value)}
                className="rounded-xl border border-sky-400 px-6 py-3 text-2xl aria-pressed:bg-sky-800">{value}</button>)}
            </div>
            <p role="status" className="min-h-8">{choice && (choice === current.answer
              ? 'Верно! ' + current.reason : 'Пока не сходится. Попробуй ещё раз или посмотри разбор.')}</p>
            <div className="flex flex-wrap justify-center gap-4">
              <button type="button" onClick={() => dialog.current?.close()}>Закрыть</button>
              <button type="button" className="rounded-lg bg-indigo-600 px-4 py-2"
                onClick={() => { dialog.current?.close(); onTogglePlay(); }}>Смотреть разбор</button>
              {index + 1 < questions.length && <button type="button" onClick={() => jump(index + 1)}>Дальше →</button>}
            </div>
          </div>}
        </dialog>
      </>}

      {/* Transport & Scrubber Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести предпросмотр'}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 rounded-lg transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{isPlaying ? 'Пауза' : 'Смотреть'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrevStep}
              aria-label="Предыдущий шаг"
              className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleNextStep}
              aria-label="Следующий шаг"
              className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onSeek(0)}
              aria-label="В начало ролика"
              className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Включить звук' : 'Выключить звук'}
              className="p-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="font-mono text-slate-900 dark:text-slate-100 font-semibold">
              {formatTime(currentTimeSec)} / {formatTime(timeline.totalDurationSec)}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Кадр {Math.min(timeline.totalFrames - 1, Math.floor(currentTimeSec * timeline.fps))} / {timeline.totalFrames}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {dims.width}×{dims.height} · {timeline.fps} к/с
            </span>
          </div>
        </div>

        {/* Time Slider */}
        <div>
          <label htmlFor="timeline-scrubber" className="sr-only">
            Позиция воспроизведения по времени
          </label>
          <input
            id="timeline-scrubber"
            type="range"
            min={0}
            max={Math.max(0.1, timeline.totalDurationSec)}
            step={1 / timeline.fps}
            value={Math.min(currentTimeSec, timeline.totalDurationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="w-full accent-sky-600 cursor-pointer h-2"
          />
        </div>

        {/* Segmented Step Timeline Strip */}
        <div className="flex items-stretch gap-1 overflow-x-auto pb-1" role="list" aria-label="Таймлайн шагов">
          {timeline.entries.map((entry, idx) => {
            const widthPct = Math.max(
              6,
              (entry.durationSec / Math.max(0.1, timeline.totalDurationSec)) * 100
            );
            const active = idx === stepIndex;
            const step = project.steps[idx];
            return (
              <button
                key={entry.stepId}
                type="button"
                role="listitem"
                onClick={() => {
                  onSeek(entry.startSec + 0.02);
                  onSelectStep(idx);
                }}
                style={{ flexBasis: `${widthPct}%` }}
                title={`${idx + 1}. ${entry.title} (${entry.durationSec.toFixed(1)} с)`}
                className={`min-w-[84px] flex-1 px-2.5 py-2 rounded-lg text-left border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-500 text-sky-950 dark:text-sky-100'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400'
                }`}
              >
                <div className="text-[11px] font-semibold truncate">
                  {idx + 1}. {step?.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {entry.durationSec.toFixed(1)} с
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Step Quick Info (clean unboxed metadata) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Активный шаг: <strong className="text-slate-900 dark:text-slate-100">{scene.step.title}</strong>
          </span>
          <span>Правило: {scene.step.ruleName}</span>
        </div>
      </div>
    </section>
  );
}
