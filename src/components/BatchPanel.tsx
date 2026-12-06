import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Copy,
  Download,
  FileText,
  Film,
  Monitor,
  Plus,
  Smartphone,
  Trash2,
} from 'lucide-react';
import JSZip from 'jszip';
import type { AspectRatioMode, BatchItem, VideoProject } from '../types/algebra';
import { validateExpr } from '../math/parser';
import { slugifyRussian } from '../math/presets';
import { buildProjectFromTemplate, computeTimeline } from '../math/projectBuilder';
import {
  buildFullCourseCatalog,
  buildKaggleCourseSnippet,
  courseCatalogToBatchItems,
} from '../math/courseBuilder';
import type { CourseFormat } from '../math/courseBuilder';
import {
  buildNarrationBlocks,
  formatChaptersTxt,
  formatNarrationSrt,
  formatNarrationTxt,
} from '../math/spokenMath';
import {
  exportCloudCourseBundle,
  exportCourseNarrationScriptsZip,
} from '../export/bundleExporter';
import {
  exportProjectVideo,
  triggerBlobDownload,
  triggerTextDownload,
} from '../export/videoExporter';

interface BatchPanelProps {
  baseProject: VideoProject;
  batchItems: BatchItem[];
  onSetBatchItems: (items: BatchItem[]) => void;
  onExportCloudWithBatch: (items: BatchItem[]) => void;
  onLoadLessonToStudio: (item: BatchItem) => void;
  onSetPreviewAspect: (aspect: AspectRatioMode) => void;
}

export function BatchPanel({
  baseProject,
  batchItems,
  onSetBatchItems,
  onExportCloudWithBatch,
  onLoadLessonToStudio,
  onSetPreviewAspect,
}: BatchPanelProps) {
  const [newTopic, setNewTopic] = useState('Минус перед скобкой');
  const [newExpr, setNewExpr] = useState('');
  const [includeCombined, setIncludeCombined] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Full-course Kaggle dual-format settings
  const [includeDesktop, setIncludeDesktop] = useState(true);
  const [includeMobile, setIncludeMobile] = useState(true);
  const [lessonsRange, setLessonsRange] = useState('1-13');
  const [skipWithoutAudio, setSkipWithoutAudio] = useState(false);
  const [courseBusy, setCourseBusy] = useState<'scripts' | 'bundle' | null>(null);
  const [courseFeedback, setCourseFeedback] = useState<string | null>(null);
  const [courseCopied, setCourseCopied] = useState(false);

  // Per-topic voiceover copy & inline preview
  const [cleanTtsText, setCleanTtsText] = useState(true);
  const [copiedLessonId, setCopiedLessonId] = useState<string | null>(null);
  const [expandedLessonId, setExpandedLessonId] = useState<string | null>(null);

  const fullCourseCatalog = useMemo(() => buildFullCourseCatalog(), []);

  const copyToClipboard = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below for iframe clipboard restrictions
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  const getLessonScriptMeta = (item: BatchItem) => {
    const proj = buildProjectFromTemplate({
      topicTitle: item.topicTitle,
      template: item.template ?? 'single',
      expressions:
        item.expressions && item.expressions.length > 0 ? item.expressions : [item.expression],
      style: baseProject.style,
      exportSettings: baseProject.exportSettings,
      customSpokenDict: baseProject.customSpokenDict,
    });
    const tl = computeTimeline(proj);
    const blocks = buildNarrationBlocks(proj.steps, tl);
    const text = formatNarrationTxt(blocks, !cleanTtsText);
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    return {
      text,
      words,
      stepCount: proj.steps.length,
      durationSec: tl.totalDurationSec,
    };
  };

  const handleCopyLessonScript = async (item: BatchItem) => {
    const { text } = getLessonScriptMeta(item);
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedLessonId(item.id);
      setTimeout(() => {
        setCopiedLessonId((prev) => (prev === item.id ? null : prev));
      }, 2000);
    } else {
      setExpandedLessonId(item.id);
      setStatusLine('Браузер заблокировал буфер обмена — текст раскрыт ниже, скопируйте его вручную (Ctrl+C).');
    }
  };

  const selectedFormats = useMemo<CourseFormat[]>(() => {
    const fmts: CourseFormat[] = [];
    if (includeDesktop) fmts.push('desktop');
    if (includeMobile) fmts.push('mobile');
    return fmts;
  }, [includeDesktop, includeMobile]);

  const totalCourseVideos = fullCourseCatalog.length * selectedFormats.length;

  const isFullCourseLoaded = useMemo(() => {
    if (batchItems.length !== fullCourseCatalog.length) return false;
    return fullCourseCatalog.every((lesson, idx) => batchItems[idx]?.slug === lesson.slug);
  }, [batchItems, fullCourseCatalog]);

  const kaggleCourseSnippet = useMemo(
    () =>
      buildKaggleCourseSnippet({
        formats: selectedFormats.length > 0 ? selectedFormats : ['desktop', 'mobile'],
        lessonsRange,
        skipWithoutAudio,
        resumeFromInput: true,
      }),
    [selectedFormats, lessonsRange, skipWithoutAudio]
  );

  const rebuildNames = (items: BatchItem[]): BatchItem[] =>
    items.map((item, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const baseSlug = item.slug.replace(/^\d{2}-/, '') || slugifyRussian(item.topicTitle || `primer-${num}`);
      return {
        ...item,
        slug: `${num}-${baseSlug}`,
        fileName: `${num}-${baseSlug}.${baseProject.exportSettings.format}`,
      };
    });

  const handleLoadFullCourse = () => {
    const next = courseCatalogToBatchItems(fullCourseCatalog, baseProject.exportSettings.format);
    onSetBatchItems(next);
    setIncludeCombined(false);
    setCourseFeedback(
      `Загружен полный курс: ${next.length} уроков (12 тем учебника + 13-й обзорный урок со встроенной озвучкой 5:12).`
    );
  };

  const handleDownloadCourseScripts = async () => {
    setCourseBusy('scripts');
    setCourseFeedback(null);
    try {
      await exportCourseNarrationScriptsZip({
        lessons: fullCourseCatalog,
        baseProject,
        includeLabels: !cleanTtsText,
      });
      setCourseFeedback(
        `Скачан архив algebra-course-narration-scripts.zip (13 файлов .txt ${cleanTtsText ? 'без меток [Шаг N]' : 'с метками [Шаг N]'} + памятка README-AUDIO.txt).`
      );
    } finally {
      setCourseBusy(null);
    }
  };

  const handleDownloadCourseBundle = async () => {
    if (selectedFormats.length === 0) return;
    setCourseBusy('bundle');
    setCourseFeedback(null);
    try {
      await exportCloudCourseBundle({
        lessons: fullCourseCatalog,
        formats: selectedFormats,
        baseProject,
      });
      setCourseFeedback(
        `Скачан пакет course-bundle-kaggle.zip (${fullCourseCatalog.length} уроков · ${totalCourseVideos} видео).`
      );
    } finally {
      setCourseBusy(null);
    }
  };

  const handleAddItem = () => {
    const trimmed = newExpr.trim();
    const check = validateExpr(trimmed);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    const next = rebuildNames([
      ...batchItems,
      {
        id: `batch-${Date.now()}`,
        slug: slugifyRussian(newTopic.trim() || 'urok'),
        fileName: '',
        topicTitle: newTopic.trim() || 'Упрощение выражения',
        expression: trimmed,
        template: 'single',
        expressions: [trimmed],
        status: 'pending',
      },
    ]);
    onSetBatchItems(next);
    setNewExpr('');
  };

  const handleRemoveItem = (id: string) => {
    onSetBatchItems(rebuildNames(batchItems.filter((i) => i.id !== id)));
  };

  const handleRunBatchLocal = async () => {
    if (batchItems.length === 0) return;
    setRunning(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;

    const zip = new JSZip();
    const updated = [...batchItems];

    try {
      for (let i = 0; i < updated.length; i++) {
        if (controller.signal.aborted) break;
        const item = updated[i];
        updated[i] = { ...item, status: 'rendering' };
        onSetBatchItems([...updated]);
        setStatusLine(`Рендер ${i + 1} из ${updated.length}: ${item.fileName}…`);

        const proj = buildProjectFromTemplate({
          topicTitle: item.topicTitle,
          template: item.template ?? 'single',
          expressions: item.expressions && item.expressions.length > 0 ? item.expressions : [item.expression],
          style: baseProject.style,
          exportSettings: baseProject.exportSettings,
          customSpokenDict: baseProject.customSpokenDict,
        });
        const tl = computeTimeline(proj);
        const res = await exportProjectVideo({
          project: proj,
          timeline: tl,
          mixedAudio: null,
          fileBaseName: item.slug,
          signal: controller.signal,
        });

        const blocks = buildNarrationBlocks(proj.steps, tl);
        zip.file(res.fileName, res.blob);
        zip.file(`${item.slug}.srt`, formatNarrationSrt(blocks));
        zip.file(`${item.slug}-narration.txt`, formatNarrationTxt(blocks, true));
        zip.file(`${item.slug}-chapters.txt`, formatChaptersTxt(tl));

        updated[i] = { ...item, status: 'done', fileName: res.fileName };
        onSetBatchItems([...updated]);
      }

      if (includeCombined && !controller.signal.aborted && updated.length >= 2) {
        setStatusLine('Рендер общего ролика «Тема целиком»…');
        const combinedProj = buildProjectFromTemplate({
          topicTitle: baseProject.topicTitle || 'Тема целиком',
          template: 'full_topic',
          expressions: updated.map((u) => u.expression),
          style: baseProject.style,
          exportSettings: baseProject.exportSettings,
          customSpokenDict: baseProject.customSpokenDict,
        });
        const combinedTl = computeTimeline(combinedProj);
        const combinedRes = await exportProjectVideo({
          project: combinedProj,
          timeline: combinedTl,
          mixedAudio: null,
          fileBaseName: '00-tema-tselikom',
          signal: controller.signal,
        });
        const blocks = buildNarrationBlocks(combinedProj.steps, combinedTl);
        zip.file(combinedRes.fileName, combinedRes.blob);
        zip.file('00-tema-tselikom.srt', formatNarrationSrt(blocks));
        zip.file('00-tema-tselikom-chapters.txt', formatChaptersTxt(combinedTl));
      }

      if (!controller.signal.aborted) {
        setStatusLine('Упаковка серии в ZIP…');
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerBlobDownload(zipBlob, 'algebra-series-batch.zip');
        setStatusLine(`Готово! Скачан архив серии (${updated.length} роликов${includeCombined ? ' + Тема целиком' : ''}).`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatusLine('Пакетный рендер остановлен.');
      } else {
        setError(err instanceof Error ? err.message : 'Ошибка пакетного рендера.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Full Course Dual-Format Kaggle Pipeline */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Полный курс для Kaggle (16:9 + 9:16)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {fullCourseCatalog.length} уроков · {totalCourseVideos} видео
              {selectedFormats.length === 2
                ? ' (desktop-16x9 + mobile-9x16)'
                : selectedFormats[0] === 'desktop'
                  ? ' (только 16:9)'
                  : selectedFormats[0] === 'mobile'
                    ? ' (только 9:16)'
                    : ' (выберите формат)'}
            </p>
          </div>

          {/* Quick Preview Aspect Toggle */}
          <div
            role="group"
            aria-label="Формат предпросмотра"
            className="inline-flex border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden shrink-0"
          >
            <button
              type="button"
              onClick={() => onSetPreviewAspect('16:9')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                baseProject.style.aspectRatio === '16:9'
                  ? 'bg-slate-900 dark:bg-sky-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>16:9</span>
            </button>
            <button
              type="button"
              onClick={() => onSetPreviewAspect('9:16')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                baseProject.style.aspectRatio === '9:16'
                  ? 'bg-slate-900 dark:bg-sky-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>9:16</span>
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          Все 12 тем учебника «Народная асвета» и 13-й обзорный урок «Тема целиком» (со встроенной озвучкой 5:12).
          Положите аудиофайлы <code className="font-mono text-slate-800 dark:text-slate-200">01-….mp3/wav</code> в папку
          репозитория <code className="font-mono text-slate-800 dark:text-slate-200">public/assets/course-audio/</code> (или в Kaggle Dataset) —
          Kaggle подхватит их автоматически и сведёт сразу в 16:9 и 9:16 с возобновлением при обрыве сессии.
        </p>

        <button
          type="button"
          onClick={handleLoadFullCourse}
          className="inline-flex items-center justify-center gap-2 w-full px-3.5 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 rounded-lg transition-colors cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
          <span>
            {isFullCourseLoaded
              ? 'Полный курс загружен в очередь (13 уроков)'
              : 'Загрузить весь курс (12 тем + обзор)'}
          </span>
        </button>

        {/* Format & range controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 rounded-lg text-xs">
          <div className="flex flex-col gap-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Целевые форматы</span>
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeDesktop}
                onChange={(e) => setIncludeDesktop(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Десктоп 16:9 (1920×1080)</span>
            </label>
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeMobile}
                onChange={(e) => setIncludeMobile(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Телефон 9:16 (1080×1920)</span>
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="course-lessons-range" className="font-semibold text-slate-700 dark:text-slate-300">
              Диапазон уроков (напр. 1-13 или 1-7)
            </label>
            <input
              id="course-lessons-range"
              type="text"
              value={lessonsRange}
              onChange={(e) => setLessonsRange(e.target.value)}
              placeholder="1-13"
              className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={skipWithoutAudio}
                onChange={(e) => setSkipWithoutAudio(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Пропускать уроки без аудио</span>
            </label>
          </div>
        </div>

        {/* Course ZIP downloads */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={courseBusy !== null}
            onClick={handleDownloadCourseScripts}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>{courseBusy === 'scripts' ? 'Готовим .zip…' : 'Все тексты озвучки (.zip)'}</span>
          </button>

          <button
            type="button"
            disabled={courseBusy !== null || selectedFormats.length === 0}
            onClick={handleDownloadCourseBundle}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            <span>{courseBusy === 'bundle' ? 'Собираем пакет…' : 'Пакет курса Kaggle (.zip)'}</span>
          </button>
        </div>

        {courseFeedback && (
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{courseFeedback}</p>
        )}

        {/* One-cell Kaggle course clone & run script */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Команда запуска курса в Kaggle (1 ячейка)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(kaggleCourseSnippet);
                    setCourseCopied(true);
                    setTimeout(() => setCourseCopied(false), 1800);
                  } catch {
                    // ignore clipboard failure
                  }
                }}
                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                {courseCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{courseCopied ? 'Скопировано' : 'Копировать'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerTextDownload(kaggleCourseSnippet, 'kaggle_render_course.py')}
                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.py</span>
              </button>
            </div>
          </div>
          <pre
            data-testid="kaggle-course-script"
            className="p-2.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 max-h-40 overflow-y-auto"
          >
            {kaggleCourseSnippet}
          </pre>
        </div>
      </div>

      {/* 2. Queue & Local Batch Export */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Очередь уроков (серия)
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{batchItems.length} уроков</span>
        </div>

        {/* Add expression form */}
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <input
            type="text"
            aria-label="Название темы для пакетного ролика"
            value={newTopic}
            onChange={(e) => setNewTopic(e.target.value)}
            placeholder="Тема (для имени файла)"
            className="sm:col-span-2 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
          <input
            type="text"
            aria-label="Новое выражение в пакет"
            value={newExpr}
            onChange={(e) => setNewExpr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddItem();
            }}
            placeholder="Выражение, напр. 5 - (3x - 2)"
            className="sm:col-span-2 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={handleAddItem}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Добавить</span>
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={cleanTtsText}
              onChange={(e) => setCleanTtsText(e.target.checked)}
              className="accent-sky-600"
            />
            <span>Чистый текст для синтезатора (без меток [Шаг N])</span>
          </label>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Нажмите «Копировать» у нужной темы
          </span>
        </div>

        {/* Batch Queue */}
        <ul data-testid="batch-lesson-list" className="flex flex-col gap-2 max-h-[30rem] overflow-y-auto pr-0.5">
          {batchItems.map((item) => {
            const isExpanded = expandedLessonId === item.id;
            const isCopied = copiedLessonId === item.id;
            const previewMeta = isExpanded ? getLessonScriptMeta(item) : null;

            return (
              <li
                key={item.id}
                className="flex flex-col gap-2 px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onLoadLessonToStudio(item)}
                        className="font-mono font-bold text-slate-900 dark:text-slate-100 hover:text-sky-600 truncate cursor-pointer text-left"
                      >
                        {item.template === 'full_topic'
                          ? `Обзор (${item.expressions?.length ?? 4} примера)`
                          : item.expression}
                      </button>
                      {item.status === 'done' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                      {item.slug} · {item.topicTitle}
                      {item.hasBundledAudio ? ' · Встроенная озвучка 5:12' : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyLessonScript(item)}
                      aria-label={`Копировать текст озвучки ${item.slug}`}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                        isCopied
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-400 hover:text-sky-600'
                      }`}
                    >
                      {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{isCopied ? 'Скопировано' : 'Копировать'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExpandedLessonId(isExpanded ? null : item.id)}
                      aria-expanded={isExpanded}
                      aria-label={`Показать текст озвучки ${item.slug}`}
                      className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                    >
                      <span>Текст</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={running}
                      onClick={() => handleRemoveItem(item.id)}
                      aria-label={`Удалить ${item.slug} из пакета`}
                      className="p-1.5 text-slate-500 hover:text-rose-600 rounded cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {isExpanded && previewMeta && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {previewMeta.stepCount} шагов · {previewMeta.words} слов · ~
                        {Math.round(previewMeta.durationSec)} с · файл озвучки:{' '}
                        <code className="font-mono text-slate-700 dark:text-slate-300">
                          {item.slug}.wav
                        </code>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          triggerTextDownload(previewMeta.text, `${item.slug}-narration.txt`)
                        }
                        className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Скачать .txt</span>
                      </button>
                    </div>
                    <textarea
                      readOnly
                      aria-label={`Полный текст озвучки ${item.slug}`}
                      data-testid={`lesson-script-preview-${item.slug}`}
                      value={previewMeta.text}
                      onFocus={(e) => e.currentTarget.select()}
                      rows={6}
                      className="w-full p-2.5 text-xs leading-relaxed font-sans bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200 resize-y"
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={includeCombined}
            onChange={(e) => setIncludeCombined(e.target.checked)}
            className="accent-sky-600"
          />
          <span>Добавить общий ролик «Тема целиком» при локальном рендере</span>
        </label>

        {statusLine && (
          <p className="text-xs font-semibold text-sky-700 dark:text-sky-300">{statusLine}</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={running || batchItems.length === 0}
            onClick={handleRunBatchLocal}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Film className="w-4 h-4" />
            <span>{running ? 'Рендерим серию…' : 'Отрендерить локально (.zip)'}</span>
          </button>

          <button
            type="button"
            disabled={batchItems.length === 0}
            onClick={() => onExportCloudWithBatch(batchItems)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 border border-sky-200 dark:border-sky-800 rounded-lg cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            <span>Экспорт очереди (batch.json)</span>
          </button>
        </div>

        {running && (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="text-xs font-semibold text-rose-600 hover:underline self-end cursor-pointer"
          >
            Остановить пакетный рендер
          </button>
        )}
      </div>
    </div>
  );
}
