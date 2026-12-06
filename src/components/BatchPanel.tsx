import { useRef, useState } from 'react';
import { CloudUpload, Film, Plus, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import JSZip from 'jszip';
import type { BatchItem, VideoProject } from '../types/algebra';
import { validateExpr } from '../math/parser';
import { slugifyRussian } from '../math/presets';
import { buildProjectFromTemplate, computeTimeline } from '../math/projectBuilder';
import {
  buildNarrationBlocks,
  formatChaptersTxt,
  formatNarrationSrt,
  formatNarrationTxt,
} from '../math/spokenMath';
import { exportProjectVideo, triggerBlobDownload } from '../export/videoExporter';

interface BatchPanelProps {
  baseProject: VideoProject;
  batchItems: BatchItem[];
  onSetBatchItems: (items: BatchItem[]) => void;
  onExportCloudWithBatch: (items: BatchItem[]) => void;
  onLoadExpressionToStudio: (topic: string, expr: string) => void;
}

export function BatchPanel({
  baseProject,
  batchItems,
  onSetBatchItems,
  onExportCloudWithBatch,
  onLoadExpressionToStudio,
}: BatchPanelProps) {
  const [newTopic, setNewTopic] = useState('Минус перед скобкой');
  const [newExpr, setNewExpr] = useState('');
  const [includeCombined, setIncludeCombined] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const rebuildNames = (items: BatchItem[]): BatchItem[] =>
    items.map((item, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const slug = slugifyRussian(item.topicTitle || `primer-${num}`);
      return {
        ...item,
        slug: `${num}-${slug}`,
        fileName: `${num}-${slug}.${baseProject.exportSettings.format}`,
      };
    });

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
        slug: '',
        fileName: '',
        topicTitle: newTopic.trim() || 'Упрощение выражения',
        expression: trimmed,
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
          template: 'single',
          expressions: [item.expression],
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
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          Пакетный режим (серия роликов)
        </h2>
        <span className="text-xs text-slate-500 tabular-nums">{batchItems.length} выражений</span>
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
        Сформируйте список выражений для одного запуска: приложение автоматически именует файлы (например,{' '}
        <code className="font-mono text-slate-800 dark:text-slate-200">03-minus-pered-skobkoy.mp4</code>) и может
        собрать общий выпуск «Тема целиком» локально или выгрузить <code className="font-mono">batch.json</code> в Kaggle.
      </p>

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

      {/* Batch Queue */}
      <ul className="flex flex-col gap-2 max-h-64 overflow-y-auto">
        {batchItems.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onLoadExpressionToStudio(item.topicTitle, item.expression)}
                  className="font-mono font-bold text-slate-900 dark:text-slate-100 hover:text-sky-600 truncate cursor-pointer"
                >
                  {item.expression}
                </button>
                {item.status === 'done' && (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {item.fileName} · {item.topicTitle}
              </div>
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => handleRemoveItem(item.id)}
              aria-label={`Удалить ${item.expression} из пакета`}
              className="p-1.5 text-slate-500 hover:text-rose-600 rounded cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ul>

      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={includeCombined}
          onChange={(e) => setIncludeCombined(e.target.checked)}
          className="accent-sky-600"
        />
        <span>Добавить общий ролик «Тема целиком» (00-tema-tselikom.mp4)</span>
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
          <span>{running ? 'Рендерим серию…' : 'Отрендерить серию локально (.zip)'}</span>
        </button>

        <button
          type="button"
          disabled={batchItems.length === 0}
          onClick={() => onExportCloudWithBatch(batchItems)}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 border border-sky-200 dark:border-sky-800 rounded-lg cursor-pointer"
        >
          <CloudUpload className="w-4 h-4" />
          <span>Пакет для облака (batch.json)</span>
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
  );
}
