import type { AudioMarker, VideoProject } from '../types/algebra';
import { FULL_TOPIC_SERIES } from '../math/presets';
import { decodeAudioFile } from './audioManager';
import type { DecodedAudioInfo } from './audioManager';

export const BUNDLED_AUDIO_URL =
  '/assets/aistudio/Generated_Audio_December_06__2026_-_11_52AM_6834b124.wav';

export const BUNDLED_AUDIO_FILE_NAME =
  'Generated_Audio_December_06__2026_-_11_52AM_6834b124.wav';

export const BUNDLED_AUDIO_DURATION_SEC = 311.83;

export const BUNDLED_TOPIC_TITLE = 'Раскрытие скобок и приведение подобных';

export const BUNDLED_EXPRESSIONS: string[] = [...FULL_TOPIC_SERIES];

/**
 * Exact step start markers (seconds) aligned to silence boundaries of the uploaded
 * Template B («Тема целиком») Russian voiceover track (311.83 s).
 */
export const BUNDLED_FULL_TOPIC_MARKERS: AudioMarker[] = [
  { stepId: 'topic-intro', timeSec: 0 },
  { stepId: 'ex-1-intro', timeSec: 10.4 },
  { stepId: 'ex-1-step-1', timeSec: 22.68 },
  { stepId: 'ex-1-step-2', timeSec: 34.23 },
  { stepId: 'ex-1-step-3', timeSec: 43.75 },
  { stepId: 'ex-1-final', timeSec: 59.95 },
  { stepId: 'ex-2-intro', timeSec: 63.55 },
  { stepId: 'ex-2-step-1', timeSec: 74.03 },
  { stepId: 'ex-2-step-2', timeSec: 94.35 },
  { stepId: 'ex-2-step-3', timeSec: 106.4 },
  { stepId: 'ex-2-final', timeSec: 114.8 },
  { stepId: 'ex-3-intro', timeSec: 119.04 },
  { stepId: 'ex-3-step-1', timeSec: 136.0 },
  { stepId: 'ex-3-step-2', timeSec: 179.86 },
  { stepId: 'ex-3-step-3', timeSec: 198.5 },
  { stepId: 'ex-3-final', timeSec: 219.79 },
  { stepId: 'ex-4-intro', timeSec: 224.34 },
  { stepId: 'ex-4-step-1', timeSec: 237.75 },
  { stepId: 'ex-4-final', timeSec: 262.04 },
  { stepId: 'topic-summary', timeSec: 268.65 },
  { stepId: 'topic-quiz', timeSec: 292.58 },
  { stepId: 'topic-outro', timeSec: 307.29 },
];

export function matchesBundledFullTopic(project: VideoProject): boolean {
  if (project.template !== 'full_topic') return false;
  if (project.steps.length !== BUNDLED_FULL_TOPIC_MARKERS.length) return false;
  return BUNDLED_FULL_TOPIC_MARKERS.every((m, idx) => project.steps[idx]?.id === m.stepId);
}

/**
 * Pure helper attaching the bundled WAV audio metadata and synced markers to a project.
 */
export function applyBundledAudioToProject(
  project: VideoProject,
  durationSec = BUNDLED_AUDIO_DURATION_SEC
): VideoProject {
  const stepIds = new Set(project.steps.map((s) => s.id));
  const matchedMarkers = BUNDLED_FULL_TOPIC_MARKERS.filter((m) => stepIds.has(m.stepId));

  const markers: AudioMarker[] =
    matchedMarkers.length === project.steps.length
      ? matchedMarkers
      : project.steps.map((s, idx) => ({
          stepId: s.id,
          timeSec: Number(((durationSec * idx) / Math.max(1, project.steps.length)).toFixed(2)),
        }));

  return {
    ...project,
    audio: {
      ...project.audio,
      mode: 'single',
      singleFileName: BUNDLED_AUDIO_FILE_NAME,
      singleAudioUrl: BUNDLED_AUDIO_URL,
      singleDurationSec: Number(durationSec.toFixed(3)),
      markers,
      offsetSec: 0,
    },
  };
}

export interface LoadedBundledAudio {
  blob: Blob;
  fileName: string;
  url: string;
  durationSec: number;
  peaks: number[];
  buffer: AudioBuffer | null;
}

/**
 * Fetches the embedded WAV from /assets/aistudio/ and decodes waveform peaks + AudioBuffer.
 */
export async function loadBundledAudioAssets(numPeaks = 220): Promise<LoadedBundledAudio> {
  const res = await fetch(BUNDLED_AUDIO_URL);
  if (!res.ok) {
    throw new Error(`Не удалось загрузить встроенное аудио (${res.status}).`);
  }
  const blob = await res.blob();

  let decoded: DecodedAudioInfo | null = null;
  try {
    decoded = await decodeAudioFile(blob, numPeaks);
  } catch {
    decoded = null;
  }

  return {
    blob,
    fileName: BUNDLED_AUDIO_FILE_NAME,
    url: BUNDLED_AUDIO_URL,
    durationSec: decoded?.durationSec ?? BUNDLED_AUDIO_DURATION_SEC,
    peaks: decoded?.peaks ?? [],
    buffer: decoded?.buffer ?? null,
  };
}

let cachedRepoAudioIndex: Record<string, string> | null = null;

async function getRepoAudioIndex(): Promise<Record<string, string>> {
  if (cachedRepoAudioIndex) return cachedRepoAudioIndex;
  try {
    const res = await fetch('/assets/course-audio/index.json');
    if (!res.ok) return {};
    const data = (await res.json()) as { files?: Record<string, string> };
    cachedRepoAudioIndex = data.files ?? {};
    return cachedRepoAudioIndex;
  } catch {
    return {};
  }
}

/**
 * Checks if a lesson audio file has been committed into public/assets/course-audio/
 * (indexed in index.json) and decodes it for studio playback and sync.
 */
export async function tryLoadRepoLessonAudio(
  slug: string,
  numPeaks = 160
): Promise<LoadedBundledAudio | null> {
  const index = await getRepoAudioIndex();
  const url = index[slug];
  if (!url) return null;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null;

    const blob = await res.blob();
    const fileName = url.split('/').pop() || `${slug}.wav`;
    let decoded: DecodedAudioInfo | null = null;
    try {
      decoded = await decodeAudioFile(blob, numPeaks);
    } catch {
      decoded = null;
    }
    return {
      blob,
      fileName,
      url,
      durationSec: decoded?.durationSec ?? 0,
      peaks: decoded?.peaks ?? [],
      buffer: decoded?.buffer ?? null,
    };
  } catch {
    return null;
  }
}
