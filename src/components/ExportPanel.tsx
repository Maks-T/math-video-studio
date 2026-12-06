import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  Film,
  FolderOpen,
  Save,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type { ExportSettings, Timeline, VideoProject } from '../types/algebra';
import { runPreExportChecklist } from '../math/projectBuilder';
import { formatChaptersTxt } from '../math/spokenMath';
import { decodeAudioFile, mixProjectAudioBuffer } from '../audio/audioManager';
import {
  exportProjectVideo,
  supportsWebCodecsMp4,
  triggerBlobDownload,
  triggerTextDownload,
} from '../export/videoExporter';
import type { ExportProgress, VideoExportResult } from '../export/videoExporter';
import { exportFullDeliverableZip } from '../export/bundleExporter';
import { deleteProjectFromDb, listProjectsFromDb, saveProjectToDb } from '../storage/projectStore';

interface ExportPanelProps {
  project: VideoProject;
  timeline: Timeline;
  fileBaseName: string;
  decodedAudioMap: Map<string, AudioBuffer>;
  onUpdateExportSettings: (patch: Partial<ExportSettings>) => void;
  onUpdateShowSubtitles: (show: boolean) => void;
  onLoadProject: (proj: VideoProject) => void;
  onExportCloudBundle: () => void;
  cloudBusy: boolean;
}

export function ExportPanel({
  project,
  timeline,
  fileBaseName,
  decodedAudioMap,
  onUpdateExportSettings,
  onUpdateShowSubtitles,
  onLoadProject,
  onExportCloudBundle,
  cloudBusy,
}: ExportPanelProps) {
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exporting, setExporting] = useState(false);
  const [lastResult, setLastResult] = useState<VideoExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [savedProjects, setSavedProjects] = useState<VideoProject[]>([]);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [kaggleCopied, setKaggleCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const kaggleCloneSnippet = [
    'import os, subprocess, sys',
    'from pathlib import Path',
    '',
    'REPO_URL = "https://github.com/Maks-T/math-video-studio.git"',
    'BRANCH = "main"',
    'REPO_DIR = Path("/kaggle/working/math-video-studio")',
    '',
    'if REPO_DIR.exists():',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "fetch", "origin", BRANCH])',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "checkout", BRANCH])',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "reset", "--hard", f"origin/{BRANCH}"])',
    'else:',
    '    subprocess.check_call(["git", "clone", "--depth", "1", "--branch", BRANCH, REPO_URL, str(REPO_DIR)])',
    '',
    'os.chdir(REPO_DIR)',
    'subprocess.check_call([sys.executable, str(REPO_DIR / "kaggle" / "run_kaggle.py")])',
  ].join('\n');

  const checklist = runPreExportChecklist(project, timeline);
  const chaptersText = formatChaptersTxt(timeline);
  const webCodecsReady = supportsWebCodecsMp4();

  useEffect(() => {
    listProjectsFromDb().then(setSavedProjects);
  }, []);

  const handleStartExport = async () => {
    setExportError(null);
    setLastResult(null);
    setExporting(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (
        project.audio.mode === 'single' &&
        project.audio.singleAudioUrl &&
        !decodedAudioMap.has('__single__')
      ) {
        const resp = await fetch(project.audio.singleAudioUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          const decoded = await decodeAudioFile(blob);
          decodedAudioMap.set('__single__', decoded.buffer);
        }
      }
      const mixedAudio = await mixProjectAudioBuffer(project, timeline, decodedAudioMap);
      const effectiveProject: VideoProject = {
        ...project,
        style: {
          ...project.style,
          showSubtitles:
            project.exportSettings.subtitleMode === 'burned' ||
            project.exportSettings.subtitleMode === 'both',
        },
      };

      const res = await exportProjectVideo({
        project: effectiveProject,
        timeline,
        mixedAudio,
        fileBaseName,
        signal: controller.signal,
        onProgress: setProgress,
      });

      setLastResult(res);
      triggerBlobDownload(res.blob, res.fileName);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportError('Экспорт остановлен.');
      } else {
        setExportError(err instanceof Error ? err.message : 'Не удалось экспортировать видео.');
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    abortRef.current?.abort();
  };

  const handleDownloadZip = async () => {
    await exportFullDeliverableZip({
      project,
      timeline,
      videoBlob: lastResult?.blob,
      videoFileName: lastResult?.fileName,
      fileBaseName,
    });
  };

  const handleSaveIndexedDb = async () => {
    try {
      await saveProjectToDb(project);
      const list = await listProjectsFromDb();
      setSavedProjects(list);
      setSaveFeedback('Проект сохранён в IndexedDB браузера.');
      setTimeout(() => setSaveFeedback(null), 2500);
    } catch {
      setSaveFeedback('Не удалось сохранить проект в IndexedDB.');
    }
  };

  const handleDeleteSaved = async (id: string) => {
    await deleteProjectFromDb(id);
    setSavedProjects(await listProjectsFromDb());
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as VideoProject;
      if (!parsed.steps || !Array.isArray(parsed.steps)) {
        throw new Error('Неверный формат файла проекта.');
      }
      onLoadProject(parsed);
      setSaveFeedback(`Загружен проект «${parsed.name}».`);
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : 'Ошибка импорта JSON.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Automatic Pre-Export Checklist */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          Чек-лист перед экспортом
        </h2>
        <ul className="flex flex-col gap-2">
          {checklist.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-2.5 text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50"
            >
              {item.severity === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : item.severity === 'warn' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">{item.label}</div>
                <div className="text-slate-600 dark:text-slate-400 mt-0.5">{item.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* 2. Video Export Settings & Deterministic Renderer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Параметры видео и экспорт
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {webCodecsReady ? 'WebCodecs MP4 доступен' : 'Запасной режим WebM'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="flex flex-col gap-1">
            <label htmlFor="export-format" className="font-semibold text-slate-700 dark:text-slate-300">
              Формат
            </label>
            <select
              id="export-format"
              value={project.exportSettings.format}
              onChange={(e) => onUpdateExportSettings({ format: e.target.value as 'mp4' | 'webm' })}
              className="px-2.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="mp4">MP4 (H.264 + AAC)</option>
              <option value="webm">WebM (VP9 + Opus)</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="export-resolution" className="font-semibold text-slate-700 dark:text-slate-300">
              Разрешение (30 fps)
            </label>
            <select
              id="export-resolution"
              value={project.exportSettings.resolution}
              onChange={(e) =>
                onUpdateExportSettings({
                  resolution: e.target.value as ExportSettings['resolution'],
                })
              }
              className="px-2.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="1080p">1080p · 1920×1080 (16:9)</option>
              <option value="720p">720p · 1280×720 (16:9)</option>
              <option value="9:16-1080">Шорт · 1080×1920 (9:16)</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="export-subtitles" className="font-semibold text-slate-700 dark:text-slate-300">
              Субтитры
            </label>
            <select
              id="export-subtitles"
              value={project.exportSettings.subtitleMode}
              onChange={(e) => {
                const mode = e.target.value as ExportSettings['subtitleMode'];
                onUpdateExportSettings({ subtitleMode: mode });
                onUpdateShowSubtitles(mode === 'burned' || mode === 'both');
              }}
              className="px-2.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="both">Вшитые + файл .srt</option>
              <option value="burned">Только вшитые в кадр</option>
              <option value="srt">Только отдельный .srt</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="export-bitrate" className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
              Битрейт: {project.exportSettings.videoBitrateMbps} Мбит/с
            </label>
            <input
              id="export-bitrate"
              type="range"
              min={2}
              max={16}
              step={1}
              value={project.exportSettings.videoBitrateMbps}
              onChange={(e) => onUpdateExportSettings({ videoBitrateMbps: Number(e.target.value) })}
              className="accent-sky-600 mt-1.5"
            />
          </div>
        </div>

        {/* Progress Bar */}
        {exporting && progress && (
          <div className="p-3 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-lg flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-semibold text-sky-900 dark:text-sky-100 tabular-nums">
              <span>
                Кадр {progress.frame} / {progress.totalFrames} ({progress.percent}%)
              </span>
              <span>Осталось ~{Math.ceil(progress.etaSec)} с · {progress.encoderUsed}</span>
            </div>
            <div className="w-full h-2 bg-sky-200 dark:bg-sky-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-600 transition-all duration-150"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            <button
              type="button"
              onClick={handleCancelExport}
              className="self-end px-3 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 rounded-md cursor-pointer"
            >
              Отменить рендер
            </button>
          </div>
        )}

        {exportError && (
          <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-400">
            {exportError}
          </p>
        )}

        {lastResult && (
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-900 dark:text-emerald-100 flex items-center justify-between gap-2">
            <span>
              Готово: <strong>{lastResult.fileName}</strong> ({(lastResult.blob.size / (1024 * 1024)).toFixed(2)} МБ ·{' '}
              {lastResult.encoderUsed})
            </span>
            <button
              type="button"
              onClick={() => triggerBlobDownload(lastResult.blob, lastResult.fileName)}
              className="px-2.5 py-1 font-semibold bg-emerald-600 text-white rounded-md cursor-pointer shrink-0"
            >
              Скачать ещё раз
            </button>
          </div>
        )}

        {/* Primary Export Actions */}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={handleStartExport}
            className="inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <Film className="w-4 h-4" />
            <span>{exporting ? 'Идёт покадровый рендер…' : 'Экспортировать видео в браузере'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={cloudBusy}
              onClick={onExportCloudBundle}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-lg cursor-pointer"
            >
              <CloudUpload className="w-4 h-4" />
              <span>Для облака (Kaggle ZIP)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
            >
              <Archive className="w-4 h-4" />
              <span>Архив проекта (.zip)</span>
            </button>
          </div>
        </div>

        {/* Kaggle GitHub Clone One-Cell Script */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Скрипт для Kaggle (клон Maks-T/math-video-studio · main)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(kaggleCloneSnippet);
                    setKaggleCopied(true);
                    setTimeout(() => setKaggleCopied(false), 1800);
                  } catch {
                    // ignore clipboard failure
                  }
                }}
                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                {kaggleCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{kaggleCopied ? 'Скопировано' : 'Копировать'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerTextDownload(kaggleCloneSnippet, 'kaggle_clone_and_render.py')}
                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.py</span>
              </button>
            </div>
          </div>
          <pre
            data-testid="kaggle-clone-script"
            className="p-2.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 max-h-36 overflow-y-auto"
          >
            {kaggleCloneSnippet}
          </pre>
        </div>

        {/* YouTube Chapters preview & download */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Главы для YouTube (chapters.txt)</span>
            <button
              type="button"
              onClick={() => triggerTextDownload(chaptersText, `${fileBaseName}-chapters.txt`)}
              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Скачать</span>
            </button>
          </div>
          <pre className="p-2.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 max-h-28 overflow-y-auto">
            {chaptersText}
          </pre>
        </div>
      </div>

      {/* 3. IndexedDB & JSON Project Persistence */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Проекты (IndexedDB и JSON)
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSaveIndexedDb}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Сохранить</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  JSON.stringify(project, null, 2),
                  `${fileBaseName}-project.json`,
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.json</span>
            </button>
            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Импорт</span>
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImportJson(f);
                }}
              />
            </label>
          </div>
        </div>

        {saveFeedback && (
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{saveFeedback}</p>
        )}

        {savedProjects.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Сохранённых проектов пока нет. Нажмите «Сохранить», чтобы держать ролики локально в браузере без интернета.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
            {savedProjects.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/60 rounded-lg"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    {p.steps.length} шагов · {new Date(p.updatedAt).toLocaleDateString('ru-RU')}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLoadProject(p)}
                    aria-label={`Открыть проект ${p.name}`}
                    className="p-1.5 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 rounded cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSaved(p.id)}
                    aria-label={`Удалить проект ${p.name}`}
                    className="p-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/40 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
