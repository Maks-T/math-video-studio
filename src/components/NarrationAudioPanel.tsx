import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Music,
  Upload,
  Volume2,
  Square,
  Wand2,
} from 'lucide-react';
import type { AudioMarker, ExportSettings, Timeline, VideoProject } from '../types/algebra';
import {
  buildNarrationBlocks,
  DEFAULT_LETTER_DICT,
  formatNarrationJson,
  formatNarrationSrt,
  formatNarrationTxt,
} from '../math/spokenMath';
import {
  decodeAudioFile,
  detectSilenceMarkers,
  speakRussianDraft,
  stopRussianDraft,
} from '../audio/audioManager';
import { triggerTextDownload } from '../export/videoExporter';
import { exportPerStepNarrationZip } from '../export/bundleExporter';
import type { CloudAudioAsset } from '../export/bundleExporter';

interface NarrationAudioPanelProps {
  project: VideoProject;
  timeline: Timeline;
  waveformPeaks: number[];
  fileBaseName: string;
  decodedAudioMap: Map<string, AudioBuffer>;
  rawAudioBlobs: Map<string, CloudAudioAsset>;
  onSetWaveformPeaks: (peaks: number[]) => void;
  onUpdateProject: (updater: (prev: VideoProject) => VideoProject) => void;
  onUpdateExportSettings: (patch: Partial<ExportSettings>) => void;
  onRegenerateNarrationVariant: (variant: number, customDict: Record<string, string>) => void;
  onLoadBundledAudio: () => Promise<void>;
}

export function NarrationAudioPanel({
  project,
  timeline,
  waveformPeaks,
  fileBaseName,
  decodedAudioMap,
  rawAudioBlobs,
  onSetWaveformPeaks,
  onUpdateProject,
  onUpdateExportSettings,
  onRegenerateNarrationVariant,
  onLoadBundledAudio,
}: NarrationAudioPanelProps) {
  const [formatView, setFormatView] = useState<'txt' | 'srt' | 'json'>('txt');
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioStatus, setAudioStatus] = useState<string | null>(null);
  const [dictOpen, setDictOpen] = useState(false);
  const [dictKey, setDictKey] = useState('x');
  const [dictVal, setDictVal] = useState(project.customSpokenDict.x ?? DEFAULT_LETTER_DICT.x);

  const blocks = buildNarrationBlocks(project.steps, timeline);
  const txtContent = formatNarrationTxt(blocks, project.exportSettings.includeLabelsInTxt);
  const srtContent = formatNarrationSrt(blocks);
  const jsonContent = formatNarrationJson(blocks);

  const activeText = formatView === 'txt' ? txtContent : formatView === 'srt' ? srtContent : jsonContent;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setAudioStatus('Не удалось скопировать в буфер обмена.');
    }
  };

  const handleDownloadScript = () => {
    if (formatView === 'txt') {
      triggerTextDownload(txtContent, `${fileBaseName}-narration.txt`);
    } else if (formatView === 'srt') {
      triggerTextDownload(srtContent, `${fileBaseName}.srt`);
    } else {
      triggerTextDownload(jsonContent, `${fileBaseName}-narration.json`, 'application/json;charset=utf-8');
    }
  };

  const handleBrowserTts = () => {
    if (speaking) {
      stopRussianDraft();
      setSpeaking(false);
      return;
    }
    const plain = formatNarrationTxt(blocks, false);
    const rate = project.exportSettings.speechWpm / 130;
    const ok = speakRussianDraft(plain, rate, () => setSpeaking(false));
    if (ok) {
      setSpeaking(true);
    } else {
      setAudioStatus('В этом браузере недоступен встроенный синтезатор речи (speechSynthesis).');
    }
  };

  const handleSingleAudioUpload = async (file: File) => {
    try {
      setAudioStatus('Декодируем аудиофайл…');
      const info = await decodeAudioFile(file);
      const url = URL.createObjectURL(file);
      decodedAudioMap.set('__single__', info.buffer);
      rawAudioBlobs.set('__single__', { fileName: file.name, blob: file });
      onSetWaveformPeaks(info.peaks);

      const autoMarkers = detectSilenceMarkers(
        info.buffer,
        project.steps.map((s) => s.id)
      );

      onUpdateProject((prev) => ({
        ...prev,
        audio: {
          ...prev.audio,
          mode: 'single',
          singleFileName: file.name,
          singleAudioUrl: url,
          singleDurationSec: info.durationSec,
          markers: autoMarkers,
        },
      }));
      setAudioStatus(`Загружено: ${file.name} (${info.durationSec.toFixed(1)} с). Границы шагов расставлены по паузам.`);
    } catch {
      setAudioStatus('Не удалось прочитать аудиофайл. Поддерживаются mp3, wav, m4a, ogg.');
    }
  };

  const handlePerStepAudioUpload = async (stepId: string, file: File) => {
    try {
      const info = await decodeAudioFile(file);
      const url = URL.createObjectURL(file);
      decodedAudioMap.set(stepId, info.buffer);
      rawAudioBlobs.set(stepId, { fileName: file.name, blob: file });

      onUpdateProject((prev) => ({
        ...prev,
        audio: {
          ...prev.audio,
          mode: 'per_step',
          stepFiles: {
            ...prev.audio.stepFiles,
            [stepId]: { fileName: file.name, url, durationSec: info.durationSec },
          },
        },
      }));
      setAudioStatus(`Озвучка шага загружена (${info.durationSec.toFixed(1)} с), тайминг пересчитан.`);
    } catch {
      setAudioStatus('Ошибка чтения аудиофайла для шага.');
    }
  };

  const handleMultiStepUpload = async (files: FileList) => {
    const sorted = Array.from(files).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (let i = 0; i < Math.min(sorted.length, project.steps.length); i++) {
      await handlePerStepAudioUpload(project.steps[i].id, sorted[i]);
    }
  };

  const handleBgmUpload = async (file: File) => {
    try {
      const info = await decodeAudioFile(file);
      const url = URL.createObjectURL(file);
      decodedAudioMap.set('__bgm__', info.buffer);
      rawAudioBlobs.set('__bgm__', { fileName: file.name, blob: file });
      onUpdateProject((prev) => ({
        ...prev,
        audio: {
          ...prev.audio,
          bgmFileName: file.name,
          bgmUrl: url,
        },
      }));
      setAudioStatus(`Фоновая музыка загружена: ${file.name} (авто-приглушение на речи включено).`);
    } catch {
      setAudioStatus('Не удалось загрузить фоновую музыку.');
    }
  };

  const handleAutoDetectPauses = () => {
    const buf = decodedAudioMap.get('__single__');
    if (!buf) return;
    const markers = detectSilenceMarkers(buf, project.steps.map((s) => s.id));
    onUpdateProject((prev) => ({
      ...prev,
      audio: { ...prev.audio, markers },
    }));
    setAudioStatus('Границы шагов автоматически выровнены по паузам в речи.');
  };

  const handleMarkerTimeChange = (stepId: string, timeSec: number) => {
    const maxT = project.audio.singleDurationSec ?? timeline.totalDurationSec;
    const clamped = Math.max(0, Math.min(maxT - 0.5, Number(timeSec.toFixed(2))));
    onUpdateProject((prev) => {
      const nextMarkers: AudioMarker[] = prev.audio.markers.map((m) =>
        m.stepId === stepId ? { ...m, timeSec: clamped } : m
      );
      return { ...prev, audio: { ...prev.audio, markers: nextMarkers } };
    });
  };

  const handleSaveDictEntry = () => {
    const k = dictKey.trim().toLowerCase();
    const v = dictVal.trim();
    if (!k || !v) return;
    const nextDict = { ...project.customSpokenDict, [k]: v };
    onRegenerateNarrationVariant(project.exportSettings.narrationVariant, nextDict);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Script Export (.txt / .srt / .json) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Текст для озвучки и субтитры
          </h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(['txt', 'srt', 'json'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatView(fmt)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer uppercase ${
                  formatView === fmt
                    ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                .{fmt}
              </button>
            ))}
          </div>
        </div>

        {/* Speech speed, labels toggle, phrasing variant */}
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="flex flex-col gap-1">
            <label htmlFor="wpm-slider" className="font-medium text-slate-600 dark:text-slate-400 tabular-nums">
              Скорость речи: {project.exportSettings.speechWpm} сл/мин
            </label>
            <input
              id="wpm-slider"
              type="range"
              min={95}
              max={175}
              step={5}
              value={project.exportSettings.speechWpm}
              onChange={(e) => onUpdateExportSettings({ speechWpm: Number(e.target.value) })}
              className="accent-sky-600"
            />
          </div>
          <div className="flex flex-col justify-between gap-1">
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={project.exportSettings.includeLabelsInTxt}
                onChange={(e) => onUpdateExportSettings({ includeLabelsInTxt: e.target.checked })}
                className="accent-sky-600"
              />
              <span>Метки [Шаг N] в .txt</span>
            </label>
            <button
              type="button"
              onClick={() =>
                onRegenerateNarrationVariant(
                  (project.exportSettings.narrationVariant + 1) % 3,
                  project.customSpokenDict
                )
              }
              className="text-left text-sky-600 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
            >
              Сменить формулировку (вариант {(project.exportSettings.narrationVariant % 3) + 1}/3)
            </button>
          </div>
        </div>

        <pre
          data-testid="narration-preview"
          className="max-h-56 overflow-y-auto p-3 text-xs leading-relaxed font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap"
        >
          {activeText}
        </pre>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Скопировано' : 'Копировать'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadScript}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Скачать .{formatView}</span>
          </button>

          <button
            type="button"
            onClick={() => exportPerStepNarrationZip(project, timeline, fileBaseName)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>По файлу на шаг (.zip)</span>
          </button>

          <button
            type="button"
            onClick={handleBrowserTts}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-lg transition-colors cursor-pointer"
          >
            {speaking ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{speaking ? 'Стоп черновик' : 'Прослушать черновик'}</span>
          </button>
        </div>

        {/* Editable spokenMath Dictionary */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => setDictOpen((v) => !v)}
            className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            {dictOpen ? '▾ Скрыть словарь произношения букв' : '▸ Редактировать словарь произношения букв'}
          </button>
          {dictOpen && (
            <div className="mt-2.5 flex items-center gap-2">
              <select
                aria-label="Переменная для словаря"
                value={dictKey}
                onChange={(e) => {
                  const k = e.target.value;
                  setDictKey(k);
                  setDictVal(project.customSpokenDict[k] ?? DEFAULT_LETTER_DICT[k] ?? k);
                }}
                className="px-2 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {Object.keys(DEFAULT_LETTER_DICT).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Произношение переменной"
                value={dictVal}
                onChange={(e) => setDictVal(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              <button
                type="button"
                onClick={handleSaveDictEntry}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg cursor-pointer"
              >
                Применить
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 2. Audio Return & Sync */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Возврат озвучки и синхронизация
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {project.audio.mode === 'none'
              ? 'Без озвучки (субтитры)'
              : project.audio.mode === 'single'
                ? 'Единый файл'
                : 'По файлу на шаг'}
          </span>
        </div>

        {/* Upload Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-dashed border-slate-300 dark:border-slate-600 rounded-lg cursor-pointer">
            <Upload className="w-4 h-4 text-sky-600" />
            <span>Один файл на весь ролик</span>
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleSingleAudioUpload(f);
              }}
            />
          </label>

          <label className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-dashed border-slate-300 dark:border-slate-600 rounded-lg cursor-pointer">
            <Upload className="w-4 h-4 text-emerald-600" />
            <span>Набор файлов по шагам</span>
            <input
              type="file"
              accept="audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleMultiStepUpload(e.target.files);
              }}
            />
          </label>
        </div>

        {/* Built-in Template B Voiceover Quick-Restore */}
        <button
          type="button"
          onClick={async () => {
            try {
              setAudioStatus('Загружаем и синхронизируем встроенную озвучку…');
              await onLoadBundledAudio();
              setAudioStatus('Встроенная озвучка (Тема целиком, 5:12) синхронизирована со всеми 22 шагами.');
            } catch {
              setAudioStatus('Не удалось загрузить встроенный аудиофайл.');
            }
          }}
          className="flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded-lg transition-colors cursor-pointer"
        >
          <Volume2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span>Вставить встроенную озвучку (Тема целиком · 5:12)</span>
        </button>

        {audioStatus && (
          <p className="text-xs text-sky-700 dark:text-sky-300 font-medium">{audioStatus}</p>
        )}

        {/* Waveform + Step Markers for Single File */}
        {project.audio.mode === 'single' && project.audio.singleDurationSec && (
          <div className="flex flex-col gap-3 p-3 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                {project.audio.singleFileName} ({project.audio.singleDurationSec.toFixed(1)} с)
              </span>
              <button
                type="button"
                onClick={handleAutoDetectPauses}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-100 dark:bg-sky-900/40 rounded-md cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Авто по паузам</span>
              </button>
            </div>

            {/* Waveform Bars */}
            <div className="relative h-14 flex items-center gap-[1px] overflow-hidden rounded bg-white dark:bg-slate-900 px-1 border border-slate-200 dark:border-slate-800">
              {(waveformPeaks.length > 0 ? waveformPeaks : Array.from({ length: 80 }, () => 0.25)).map(
                (peak, i) => (
                  <div
                    key={i}
                    className="flex-1 bg-sky-500/70 rounded-sm"
                    style={{ height: `${Math.max(8, Math.round(peak * 92))}%` }}
                  />
                )
              )}
              {project.audio.markers.map((m, idx) => {
                const pct = (m.timeSec / Math.max(0.1, project.audio.singleDurationSec!)) * 100;
                return (
                  <div
                    key={m.stepId}
                    title={`Шаг ${idx + 1}: ${m.timeSec.toFixed(1)} с`}
                    className="absolute inset-y-0 w-0.5 bg-rose-500 pointer-events-none"
                    style={{ left: `${pct}%` }}
                  />
                );
              })}
            </div>

            {/* Draggable/Editable Boundary Sliders */}
            <div className="grid grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
              {project.audio.markers.map((m, idx) => (
                <div key={m.stepId} className="flex items-center gap-2 text-[11px]">
                  <span className="font-semibold text-slate-600 dark:text-slate-400 w-12 shrink-0">
                    Шаг {idx + 1}
                  </span>
                  <input
                    type="range"
                    aria-label={`Начало шага ${idx + 1}`}
                    min={0}
                    max={project.audio.singleDurationSec!}
                    step={0.1}
                    value={m.timeSec}
                    disabled={idx === 0}
                    onChange={(e) => handleMarkerTimeChange(m.stepId, Number(e.target.value))}
                    className="flex-1 accent-rose-500"
                  />
                  <span className="font-mono tabular-nums w-10 text-right text-slate-700 dark:text-slate-300">
                    {m.timeSec.toFixed(1)}с
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Per-step audio slots */}
        {project.audio.mode === 'per_step' && (
          <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto pr-1">
            {project.steps.map((step, idx) => {
              const info = project.audio.stepFiles[step.id];
              return (
                <div
                  key={step.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/60 rounded-lg"
                >
                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                    {idx + 1}. {step.title}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {info ? `${info.durationSec.toFixed(1)} с` : 'нет файла'}
                    </span>
                    <label className="px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 rounded cursor-pointer">
                      Выбрать
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handlePerStepAudioUpload(step.id, f);
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Global Offset ± and Optional Background Music */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-col gap-1">
            <label htmlFor="audio-offset-slider" className="font-medium text-slate-600 dark:text-slate-400 tabular-nums">
              Сдвиг всей озвучки: {project.audio.offsetSec >= 0 ? '+' : ''}
              {project.audio.offsetSec.toFixed(2)} с
            </label>
            <input
              id="audio-offset-slider"
              type="range"
              min={-2}
              max={2}
              step={0.05}
              value={project.audio.offsetSec}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  audio: { ...prev.audio, offsetSec: Number(e.target.value) },
                }))
              }
              className="accent-sky-600"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-600 dark:text-slate-400">
                Фоновая музыка (приглушение)
              </span>
              <span className="font-mono tabular-nums text-slate-500">
                {Math.round(project.audio.bgmVolume * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg font-semibold cursor-pointer">
                <Music className="w-3.5 h-3.5 text-sky-600" />
                <span>{project.audio.bgmFileName ? 'Заменить' : 'Добавить фон'}</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleBgmUpload(f);
                  }}
                />
              </label>
              <input
                type="range"
                aria-label="Громкость фоновой музыки"
                min={0}
                max={0.5}
                step={0.02}
                value={project.audio.bgmVolume}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    audio: {
                      ...prev.audio,
                      bgmVolume: Number(e.target.value),
                      bgmDuckVolume: Number((Number(e.target.value) * 0.3).toFixed(2)),
                    },
                  }))
                }
                className="flex-1 accent-sky-600"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
