import type { AudioMarker, Timeline, VideoProject } from '../types/algebra';

export interface DecodedAudioInfo {
  durationSec: number;
  peaks: number[]; // normalized 0..1 array for waveform visualization
  buffer: AudioBuffer;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export async function decodeAudioFile(file: File | Blob, numPeaks = 220): Promise<DecodedAudioInfo> {
  const arrayBuf = await file.arrayBuffer();
  const ctx = getAudioContext();
  const buffer = await ctx.decodeAudioData(arrayBuf.slice(0));
  const peaks = extractWaveformPeaks(buffer, numPeaks);
  return {
    durationSec: Number(buffer.duration.toFixed(3)),
    peaks,
    buffer,
  };
}

export function extractWaveformPeaks(buffer: AudioBuffer, numPeaks = 220): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / numPeaks));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < numPeaks; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(channel[j]);
      if (v > maxVal) maxVal = v;
    }
    peaks.push(maxVal);
    if (maxVal > maxPeak) maxPeak = maxVal;
  }

  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

/**
 * Automatically places step boundary markers on the longest silence gaps in a single narration audio track.
 */
export function detectSilenceMarkers(
  buffer: AudioBuffer,
  stepIds: string[],
  silenceThreshold = 0.035,
  minSilenceSec = 0.32
): AudioMarker[] {
  if (stepIds.length === 0) return [];
  if (stepIds.length === 1) return [{ stepId: stepIds[0], timeSec: 0 }];

  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const windowSamples = Math.max(1, Math.floor(sr * 0.025)); // 25ms RMS window
  const totalWindows = Math.floor(data.length / windowSamples);

  interface PauseRegion {
    startSec: number;
    endSec: number;
    midSec: number;
    durationSec: number;
  }

  const pauses: PauseRegion[] = [];
  let inSilence = false;
  let silenceStart = 0;

  for (let w = 0; w < totalWindows; w++) {
    let sumSq = 0;
    const offset = w * windowSamples;
    for (let i = 0; i < windowSamples; i++) {
      const s = data[offset + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / windowSamples);
    const t = (offset / sr);

    if (rms < silenceThreshold) {
      if (!inSilence) {
        inSilence = true;
        silenceStart = t;
      }
    } else if (inSilence) {
      const dur = t - silenceStart;
      if (dur >= minSilenceSec && silenceStart > 0.4 && t < buffer.duration - 0.4) {
        pauses.push({
          startSec: silenceStart,
          endSec: t,
          midSec: (silenceStart + t) / 2,
          durationSec: dur,
        });
      }
      inSilence = false;
    }
  }

  const neededSplits = stepIds.length - 1;
  let splitTimes: number[];

  if (pauses.length >= neededSplits) {
    // Pick the longest pauses, then sort chronologically
    splitTimes = [...pauses]
      .sort((a, b) => b.durationSec - a.durationSec)
      .slice(0, neededSplits)
      .map((p) => Number(p.midSec.toFixed(2)))
      .sort((a, b) => a - b);
  } else {
    // Blend detected pauses with uniform spacing fallback
    const uniform = Array.from({ length: neededSplits }, (_, i) =>
      Number(((buffer.duration * (i + 1)) / stepIds.length).toFixed(2))
    );
    splitTimes = uniform.map((u) => {
      const closest = pauses.find((p) => Math.abs(p.midSec - u) < buffer.duration / (stepIds.length * 1.5));
      return closest ? Number(closest.midSec.toFixed(2)) : u;
    });
  }

  const markers: AudioMarker[] = [{ stepId: stepIds[0], timeSec: 0 }];
  for (let i = 1; i < stepIds.length; i++) {
    markers.push({ stepId: stepIds[i], timeSec: splitTimes[i - 1] ?? (buffer.duration * i) / stepIds.length });
  }
  return markers;
}

/**
 * Offline mixes narration (single track or per-step tracks) + optional background music with automatic ducking
 * into a stereo 48kHz AudioBuffer matching the exact video duration.
 */
export async function mixProjectAudioBuffer(
  project: VideoProject,
  timeline: Timeline,
  decodedFiles: Map<string, AudioBuffer>
): Promise<AudioBuffer | null> {
  const hasVoice =
    (project.audio.mode === 'single' && project.audio.singleAudioUrl && decodedFiles.has('__single__')) ||
    (project.audio.mode === 'per_step' &&
      project.steps.some((s) => decodedFiles.has(s.id)));
  const hasBgm = Boolean(project.audio.bgmUrl && decodedFiles.has('__bgm__'));

  if (!hasVoice && !hasBgm) return null;

  const sampleRate = 48000;
  const totalSamples = Math.max(1, Math.ceil(timeline.totalDurationSec * sampleRate));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);

  const speechWindows: Array<{ start: number; end: number }> = [];

  if (project.audio.mode === 'single') {
    const buf = decodedFiles.get('__single__');
    if (buf) {
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.connect(offline.destination);
      const offset = project.audio.offsetSec || 0;
      if (offset >= 0) {
        src.start(offset, 0);
        speechWindows.push({ start: offset, end: Math.min(timeline.totalDurationSec, offset + buf.duration) });
      } else {
        src.start(0, Math.min(buf.duration, -offset));
        speechWindows.push({ start: 0, end: Math.min(timeline.totalDurationSec, buf.duration + offset) });
      }
    }
  } else if (project.audio.mode === 'per_step') {
    timeline.entries.forEach((entry) => {
      const buf = decodedFiles.get(entry.stepId);
      if (!buf) return;
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.connect(offline.destination);
      const startAt = Math.max(0, entry.startSec + (project.audio.offsetSec || 0));
      src.start(startAt, 0);
      speechWindows.push({ start: startAt, end: Math.min(timeline.totalDurationSec, startAt + buf.duration) });
    });
  }

  // Optional background music with automatic ducking during speech
  const bgmBuf = decodedFiles.get('__bgm__');
  if (bgmBuf) {
    const bgmSrc = offline.createBufferSource();
    bgmSrc.buffer = bgmBuf;
    bgmSrc.loop = true;
    const gain = offline.createGain();
    const baseVol = Math.max(0, Math.min(1, project.audio.bgmVolume ?? 0.2));
    const duckVol = Math.max(0, Math.min(baseVol, project.audio.bgmDuckVolume ?? 0.06));
    gain.gain.setValueAtTime(baseVol, 0);

    for (const w of speechWindows) {
      const s = Math.max(0, w.start);
      const e = Math.min(timeline.totalDurationSec, w.end);
      if (e <= s) continue;
      gain.gain.setValueAtTime(baseVol, Math.max(0, s - 0.15));
      gain.gain.linearRampToValueAtTime(duckVol, s + 0.12);
      gain.gain.setValueAtTime(duckVol, Math.max(s + 0.12, e - 0.12));
      gain.gain.linearRampToValueAtTime(baseVol, Math.min(timeline.totalDurationSec, e + 0.25));
    }

    bgmSrc.connect(gain);
    gain.connect(offline.destination);
    bgmSrc.start(0, 0, timeline.totalDurationSec);
  }

  return offline.startRendering();
}

/**
 * Draft voiceover preview via browser speechSynthesis (Russian voice).
 */
export function speakRussianDraft(
  text: string,
  rate = 1.0,
  onEnd?: () => void
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'ru-RU';
  utter.rate = Math.max(0.6, Math.min(1.8, rate));
  const voices = window.speechSynthesis.getVoices();
  const ruVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ru'));
  if (ruVoice) utter.voice = ruVoice;
  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utter);
  return true;
}

export function stopRussianDraft(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
