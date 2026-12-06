import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BatchItem,
  ExportSettings,
  SceneStyle,
  Step,
  TemplateType,
  VideoProject,
} from './types/algebra';
import {
  buildProjectFromTemplate,
  computeTimeline,
} from './math/projectBuilder';
import { slugifyRussian } from './math/presets';
import { exportCloudProjectBundle } from './export/bundleExporter';
import type { CloudAudioAsset } from './export/bundleExporter';
import { RenderModeApp } from './render/RenderModeApp';
import { TopBar } from './components/TopBar';
import type { StudioTab } from './components/TopBar';
import {
  applyBundledAudioToProject,
  BUNDLED_AUDIO_URL,
  BUNDLED_EXPRESSIONS,
  BUNDLED_TOPIC_TITLE,
  loadBundledAudioAssets,
  matchesBundledFullTopic,
  tryLoadRepoLessonAudio,
} from './audio/bundledAudio';
import { detectSilenceMarkers } from './audio/audioManager';
import { StudioPreview } from './components/StudioPreview';
import { ScenarioEditor } from './components/ScenarioEditor';
import { NarrationAudioPanel } from './components/NarrationAudioPanel';
import { ExportPanel } from './components/ExportPanel';
import { BatchPanel } from './components/BatchPanel';
import { TrainerPanel } from './components/TrainerPanel';

function isHeadlessRenderMode(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('render') === '1';
}

const INITIAL_BATCH: BatchItem[] = [
  {
    id: 'b-1',
    slug: '01-plus-pered-skobkoy',
    fileName: '01-plus-pered-skobkoy.mp4',
    topicTitle: 'Плюс перед скобкой',
    expression: '(2a + 3b) + (a - b)',
    status: 'pending',
  },
  {
    id: 'b-2',
    slug: '02-minus-v-nachale-skobki',
    fileName: '02-minus-v-nachale-skobki.mp4',
    topicTitle: 'Минус перед скобкой в начале',
    expression: '-(3x - 2)',
    status: 'pending',
  },
  {
    id: 'b-3',
    slug: '03-minus-pered-skobkoy',
    fileName: '03-minus-pered-skobkoy.mp4',
    topicTitle: 'Минус перед скобкой',
    expression: '5 - (3x - 2)',
    status: 'pending',
  },
  {
    id: 'b-4',
    slug: '04-umnozhenie-na-skobku',
    fileName: '04-umnozhenie-na-skobku.mp4',
    topicTitle: 'Умножение на скобку',
    expression: '-6(2t - 3) + 5(t + 7)',
    status: 'pending',
  },
];

export default function App() {
  if (isHeadlessRenderMode()) {
    return <RenderModeApp />;
  }
  return <StudioApp />;
}

function StudioApp() {
  const [activeTab, setActiveTab] = useState<StudioTab>('scenario');
  const [uiDarkMode, setUiDarkMode] = useState(false);
  const [project, setProject] = useState<VideoProject>(() =>
    applyBundledAudioToProject(
      buildProjectFromTemplate({
        id: 'full-topic-brackets',
        topicTitle: BUNDLED_TOPIC_TITLE,
        template: 'full_topic',
        expressions: BUNDLED_EXPRESSIONS,
      })
    )
  );
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [selectedStepIndex, setSelectedStepIndex] = useState(7); // focus on minus-before-bracket step by default
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [batchItems, setBatchItems] = useState<BatchItem[]>(INITIAL_BATCH);
  const [cloudBusy, setCloudBusy] = useState(false);

  const decodedAudioMapRef = useRef<Map<string, AudioBuffer>>(new Map());
  const rawAudioBlobsRef = useRef<Map<string, CloudAudioAsset>>(new Map());
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioSrcKeyRef = useRef<string | null>(null);
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTimeSec;

  const timeline = useMemo(() => computeTimeline(project), [project]);
  const fileBaseName = useMemo(
    () => slugifyRussian(project.topicTitle || 'algebra-urok'),
    [project.topicTitle]
  );

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (uiDarkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [uiDarkMode]);

  // Preload & decode the embedded WAV voiceover so waveform, preview, local export, and Kaggle bundle work immediately
  useEffect(() => {
    let cancelled = false;
    loadBundledAudioAssets()
      .then((loaded) => {
        if (cancelled) return;
        rawAudioBlobsRef.current.set('__single__', {
          fileName: loaded.fileName,
          blob: loaded.blob,
        });
        if (loaded.buffer) {
          decodedAudioMapRef.current.set('__single__', loaded.buffer);
        }
        if (loaded.peaks.length > 0) {
          setWaveformPeaks(loaded.peaks);
        }
        setProject((prev) => {
          if (prev.audio.singleAudioUrl !== BUNDLED_AUDIO_URL) return prev;
          return {
            ...prev,
            audio: {
              ...prev.audio,
              singleDurationSec: loaded.durationSec,
            },
          };
        });
      })
      .catch(() => {
        // Keep metadata markers even if audio decoding is blocked in a restricted environment
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Set initial preview playhead on the key step ("Минус перед скобкой") for instant visual clarity
  useEffect(() => {
    const minusIdx = project.steps.findIndex((s) => s.type === 'expand_minus');
    if (minusIdx >= 0 && timeline.entries[minusIdx]) {
      const e = timeline.entries[minusIdx];
      setSelectedStepIndex(minusIdx);
      setCurrentTimeSec(Number((e.startSec + e.durationSec * 0.56).toFixed(2)));
    }
    // Run only once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep HTMLAudioElement mute state synced immediately without restarting playback
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.muted = muted;
    }
  }, [muted]);

  // Playback loop (preview only; export and ?render=1 never use rAF)
  useEffect(() => {
    if (!isPlaying) {
      audioElRef.current?.pause();
      return;
    }

    const offsetSec = project.audio.offsetSec || 0;
    const hasSingleAudio = project.audio.mode === 'single' && Boolean(project.audio.singleAudioUrl);
    let audioEl: HTMLAudioElement | null = null;

    if (hasSingleAudio && project.audio.singleAudioUrl) {
      if (!audioElRef.current || audioSrcKeyRef.current !== project.audio.singleAudioUrl) {
        audioElRef.current?.pause();
        audioElRef.current = new Audio(project.audio.singleAudioUrl);
        audioElRef.current.preload = 'auto';
        audioSrcKeyRef.current = project.audio.singleAudioUrl;
      }
      audioEl = audioElRef.current;
      audioEl.muted = muted;
      const targetAudioTime = Math.max(0, currentTimeRef.current - offsetSec);
      audioEl.currentTime = Math.min(
        targetAudioTime,
        project.audio.singleDurationSec ?? timeline.totalDurationSec
      );
      audioEl.play().catch(() => {});
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;

      if (audioEl && !audioEl.paused && !audioEl.ended) {
        const syncedTime = audioEl.currentTime + offsetSec;
        if (syncedTime >= timeline.totalDurationSec) {
          setCurrentTimeSec(timeline.totalDurationSec);
          setIsPlaying(false);
          return;
        }
        setCurrentTimeSec(syncedTime);
      } else {
        setCurrentTimeSec((prev) => {
          const next = prev + dt;
          if (next >= timeline.totalDurationSec) {
            setIsPlaying(false);
            return timeline.totalDurationSec;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioElRef.current?.pause();
    };
  }, [isPlaying, timeline.totalDurationSec, project.audio.mode, project.audio.singleAudioUrl, project.audio.offsetSec, project.audio.singleDurationSec]);

  const handleLoadBundledAudio = useCallback(async () => {
    setIsPlaying(false);
    const loaded = await loadBundledAudioAssets();
    rawAudioBlobsRef.current.set('__single__', {
      fileName: loaded.fileName,
      blob: loaded.blob,
    });
    if (loaded.buffer) {
      decodedAudioMapRef.current.set('__single__', loaded.buffer);
    }
    if (loaded.peaks.length > 0) {
      setWaveformPeaks(loaded.peaks);
    }
    setProject((prev) => {
      const base = matchesBundledFullTopic(prev)
        ? prev
        : buildProjectFromTemplate({
            id: 'full-topic-brackets',
            topicTitle: BUNDLED_TOPIC_TITLE,
            template: 'full_topic',
            expressions: BUNDLED_EXPRESSIONS,
            style: { ...prev.style, aspectRatio: '16:9' },
            exportSettings: prev.exportSettings,
            customSpokenDict: prev.customSpokenDict,
          });
      return applyBundledAudioToProject(base, loaded.durationSec);
    });
    setCurrentTimeSec(0);
    setSelectedStepIndex(0);
  }, []);

  const handleRebuildProject = useCallback(
    (params: {
      topicTitle: string;
      template: TemplateType;
      expressions: string[];
      userWrongAnswer?: string;
    }) => {
      setIsPlaying(false);
      let next = buildProjectFromTemplate({
        topicTitle: params.topicTitle,
        template: params.template,
        expressions: params.expressions,
        userWrongAnswer: params.userWrongAnswer,
        style: {
          ...project.style,
          aspectRatio: params.template === 'short' ? '9:16' : '16:9',
        },
        exportSettings: project.exportSettings,
        customSpokenDict: project.customSpokenDict,
      });
      if (matchesBundledFullTopic(next)) {
        next = applyBundledAudioToProject(next);
      }
      const nextTl = computeTimeline(next);
      setProject(next);
      const keyIdx = next.steps.findIndex(
        (s) => s.type === 'expand_minus' || s.type === 'distribute' || s.type === 'collect_like'
      );
      const focusIdx = keyIdx >= 0 ? keyIdx : 0;
      setSelectedStepIndex(focusIdx);
      const e = nextTl.entries[focusIdx];
      setCurrentTimeSec(e ? Number((e.startSec + e.durationSec * 0.55).toFixed(2)) : 0);
    },
    [project.style, project.exportSettings, project.customSpokenDict]
  );

  const handleUpdateStyle = useCallback((patch: Partial<SceneStyle>) => {
    setProject((prev) => ({
      ...prev,
      style: { ...prev.style, ...patch },
      exportSettings:
        patch.aspectRatio === '9:16'
          ? { ...prev.exportSettings, resolution: '9:16-1080' }
          : patch.aspectRatio === '16:9' && prev.exportSettings.resolution === '9:16-1080'
            ? { ...prev.exportSettings, resolution: '1080p' }
            : prev.exportSettings,
    }));
  }, []);

  const handleUpdateExportSettings = useCallback((patch: Partial<ExportSettings>) => {
    setProject((prev) => {
      const nextExport = { ...prev.exportSettings, ...patch };
      const nextAspect =
        patch.resolution === '9:16-1080'
          ? '9:16'
          : patch.resolution === '1080p' || patch.resolution === '720p'
            ? '16:9'
            : prev.style.aspectRatio;
      return {
        ...prev,
        exportSettings: nextExport,
        style: { ...prev.style, aspectRatio: nextAspect },
      };
    });
  }, []);

  const handleUpdateStep = useCallback((stepIndex: number, patch: Partial<Step>) => {
    setProject((prev) => ({
      ...prev,
      steps: prev.steps.map((s, i) => (i === stepIndex ? { ...s, ...patch } : s)),
    }));
  }, []);

  const handleRegenerateNarrationVariant = useCallback(
    (variant: number, customDict: Record<string, string>) => {
      setProject((prev) => {
        const rebuilt = buildProjectFromTemplate({
          id: prev.id,
          name: prev.name,
          topicTitle: prev.topicTitle,
          template: prev.template,
          expressions: prev.expressions,
          userWrongAnswer: prev.userWrongAnswer,
          style: prev.style,
          exportSettings: { ...prev.exportSettings, narrationVariant: variant },
          customSpokenDict: customDict,
        });
        return { ...rebuilt, audio: prev.audio };
      });
    },
    []
  );

  const handleExportCloudBundle = useCallback(
    async (overrideBatch?: BatchItem[]) => {
      setCloudBusy(true);
      try {
        await exportCloudProjectBundle({
          project,
          timeline,
          rawAudioBlobs: rawAudioBlobsRef.current,
          batchItems: overrideBatch ?? batchItems,
          fileBaseName,
        });
      } finally {
        setCloudBusy(false);
      }
    },
    [project, timeline, batchItems, fileBaseName]
  );

  const handleSelectStepFromPreview = useCallback((idx: number) => {
    setSelectedStepIndex(idx);
  }, []);

  const handleSeek = useCallback((t: number) => {
    setCurrentTimeSec(t);
    if (audioElRef.current) {
      audioElRef.current.currentTime = Math.max(0, t - (project.audio.offsetSec || 0));
    }
  }, [project.audio.offsetSec]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onExportCloud={() => handleExportCloudBundle()}
        cloudBusy={cloudBusy}
      />

      <main className="flex-1">
        {activeTab === 'trainer' ? (
          <TrainerPanel
            onMakeVideoFromExercise={(topic, expr) => {
              handleRebuildProject({
                topicTitle: topic,
                template: 'single',
                expressions: [expr],
              });
              setActiveTab('scenario');
            }}
          />
        ) : (
          <div className="max-w-[1440px] mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Dominant Stage (~62% = 7/12 cols) */}
            <div className="lg:col-span-7 lg:sticky lg:top-20">
              <StudioPreview
                project={project}
                timeline={timeline}
                currentTimeSec={currentTimeSec}
                isPlaying={isPlaying}
                muted={muted}
                onTogglePlay={() => {
                  if (currentTimeSec >= timeline.totalDurationSec - 0.05) {
                    setCurrentTimeSec(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                onSeek={handleSeek}
                onToggleMute={() => setMuted((m) => !m)}
                onSelectStep={handleSelectStepFromPreview}
              />
            </div>

            {/* Right Control Deck (~38% = 5/12 cols) */}
            <div className="lg:col-span-5">
              {activeTab === 'scenario' && (
                <ScenarioEditor
                  key={`${project.id}-${project.template}-${project.expressions.join('|')}`}
                  project={project}
                  selectedStepIndex={selectedStepIndex}
                  uiDarkMode={uiDarkMode}
                  onToggleUiDarkMode={() => setUiDarkMode((d) => !d)}
                  onRebuildProject={handleRebuildProject}
                  onUpdateStyle={handleUpdateStyle}
                  onUpdateStep={handleUpdateStep}
                  onSelectStep={(idx) => {
                    setSelectedStepIndex(idx);
                    const e = timeline.entries[idx];
                    if (e) setCurrentTimeSec(Number((e.startSec + e.durationSec * 0.5).toFixed(2)));
                  }}
                />
              )}

              {activeTab === 'audio' && (
                <NarrationAudioPanel
                  project={project}
                  timeline={timeline}
                  waveformPeaks={waveformPeaks}
                  fileBaseName={fileBaseName}
                  decodedAudioMap={decodedAudioMapRef.current}
                  rawAudioBlobs={rawAudioBlobsRef.current}
                  onSetWaveformPeaks={setWaveformPeaks}
                  onUpdateProject={setProject}
                  onUpdateExportSettings={handleUpdateExportSettings}
                  onRegenerateNarrationVariant={handleRegenerateNarrationVariant}
                  onLoadBundledAudio={handleLoadBundledAudio}
                />
              )}

              {activeTab === 'export' && (
                <ExportPanel
                  project={project}
                  timeline={timeline}
                  fileBaseName={fileBaseName}
                  decodedAudioMap={decodedAudioMapRef.current}
                  onUpdateExportSettings={handleUpdateExportSettings}
                  onUpdateShowSubtitles={(show) => handleUpdateStyle({ showSubtitles: show })}
                  onLoadProject={(loaded) => {
                    setProject(loaded);
                    setCurrentTimeSec(0);
                    setSelectedStepIndex(0);
                  }}
                  onExportCloudBundle={() => handleExportCloudBundle()}
                  cloudBusy={cloudBusy}
                />
              )}

              {activeTab === 'batch' && (
                <BatchPanel
                  baseProject={project}
                  batchItems={batchItems}
                  onSetBatchItems={setBatchItems}
                  onExportCloudWithBatch={(items) => handleExportCloudBundle(items)}
                  onLoadLessonToStudio={(item) => {
                    const tpl = item.template ?? 'single';
                    const exprs =
                      item.expressions && item.expressions.length > 0
                        ? item.expressions
                        : [item.expression];
                    const keepAspect = project.style.aspectRatio;
                    handleRebuildProject({
                      topicTitle: item.topicTitle,
                      template: tpl,
                      expressions: exprs,
                    });
                    if (keepAspect === '9:16') {
                      handleUpdateStyle({ aspectRatio: '9:16' });
                    }
                    if (!item.hasBundledAudio) {
                      void tryLoadRepoLessonAudio(item.slug).then((loaded) => {
                        if (!loaded || loaded.durationSec <= 0) return;
                        rawAudioBlobsRef.current.set('__single__', {
                          fileName: loaded.fileName,
                          blob: loaded.blob,
                        });
                        if (loaded.buffer) {
                          decodedAudioMapRef.current.set('__single__', loaded.buffer);
                        }
                        if (loaded.peaks.length > 0) {
                          setWaveformPeaks(loaded.peaks);
                        }
                        setProject((prev) => {
                          const markers = loaded.buffer
                            ? detectSilenceMarkers(
                                loaded.buffer,
                                prev.steps.map((s) => s.id)
                              )
                            : prev.steps.map((s, idx) => ({
                                stepId: s.id,
                                timeSec: Number(
                                  (
                                    (loaded.durationSec * idx) /
                                    Math.max(1, prev.steps.length)
                                  ).toFixed(2)
                                ),
                              }));
                          return {
                            ...prev,
                            audio: {
                              ...prev.audio,
                              mode: 'single',
                              singleFileName: loaded.fileName,
                              singleAudioUrl: loaded.url,
                              singleDurationSec: Number(loaded.durationSec.toFixed(3)),
                              markers,
                              offsetSec: 0,
                            },
                          };
                        });
                      });
                    }
                  }}
                  onSetPreviewAspect={(aspect) => handleUpdateStyle({ aspectRatio: aspect })}
                />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
