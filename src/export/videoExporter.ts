import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { Timeline, VideoProject } from '../types/algebra';
import { getResolutionDimensions } from '../math/projectBuilder';
import { renderFrame } from '../canvas/renderFrame';

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'audio' | 'muxing' | 'done';
  frame: number;
  totalFrames: number;
  percent: number;
  etaSec: number;
  encoderUsed: string;
}

export interface VideoExportResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  encoderUsed: string;
  durationSec: number;
  elapsedSec: number;
}

export function supportsWebCodecsMp4(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

/**
 * Deterministic frame-by-frame video export.
 * Primary path: WebCodecs VideoEncoder (H.264) + optional AudioEncoder (AAC) + mp4-muxer.
 * Fallback path: MediaRecorder WebM when WebCodecs or MP4 format isn't supported.
 */
export async function exportProjectVideo(params: {
  project: VideoProject;
  timeline: Timeline;
  mixedAudio: AudioBuffer | null;
  fileBaseName: string;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}): Promise<VideoExportResult> {
  const { project, timeline, mixedAudio, fileBaseName, signal, onProgress } = params;
  const { width, height } = getResolutionDimensions(project);
  const fps = project.exportSettings.fps || 30;
  const totalFrames = timeline.totalFrames;
  const startWall = performance.now();

  if (project.exportSettings.format === 'mp4' && supportsWebCodecsMp4()) {
    try {
      return await exportViaWebCodecsMp4({
        project,
        timeline,
        mixedAudio,
        width,
        height,
        fps,
        totalFrames,
        fileBaseName,
        startWall,
        signal,
        onProgress,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fallback gracefully to WebM if H.264 WebCodecs config is rejected by browser
      return await exportViaMediaRecorderWebM({
        project,
        timeline,
        mixedAudio,
        width,
        height,
        fps,
        totalFrames,
        fileBaseName,
        startWall,
        signal,
        onProgress,
      });
    }
  }

  return await exportViaMediaRecorderWebM({
    project,
    timeline,
    mixedAudio,
    width,
    height,
    fps,
    totalFrames,
    fileBaseName,
    startWall,
    signal,
    onProgress,
  });
}

async function exportViaWebCodecsMp4(opts: {
  project: VideoProject;
  timeline: Timeline;
  mixedAudio: AudioBuffer | null;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  fileBaseName: string;
  startWall: number;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}): Promise<VideoExportResult> {
  const { project, timeline, mixedAudio, width, height, fps, totalFrames, fileBaseName, startWall, signal, onProgress } = opts;

  onProgress?.({
    phase: 'preparing',
    frame: 0,
    totalFrames,
    percent: 0,
    etaSec: 0,
    encoderUsed: 'WebCodecs H.264 (MP4)',
  });

  await document.fonts.ready;

  // Test supported H.264 codec profile
  const candidateCodecs = ['avc1.640028', 'avc1.4d002a', 'avc1.42001f'];
  let chosenCodec = 'avc1.42001f';
  const bitrate = Math.max(1_500_000, Math.round((project.exportSettings.videoBitrateMbps || 8) * 1_000_000));

  for (const c of candidateCodecs) {
    const support = await VideoEncoder.isConfigSupported({
      codec: c,
      width,
      height,
      bitrate,
      framerate: fps,
    });
    if (support.supported) {
      chosenCodec = c;
      break;
    }
  }

  const canEncodeAudio =
    Boolean(mixedAudio) &&
    typeof AudioEncoder !== 'undefined' &&
    typeof AudioData !== 'undefined';

  let audioSupported = false;
  if (canEncodeAudio && mixedAudio) {
    const aSup = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: mixedAudio.sampleRate,
      numberOfChannels: mixedAudio.numberOfChannels,
      bitrate: 192_000,
    });
    audioSupported = Boolean(aSup.supported);
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio: audioSupported && mixedAudio
      ? {
          codec: 'aac',
          sampleRate: mixedAudio.sampleRate,
          numberOfChannels: mixedAudio.numberOfChannels,
        }
      : undefined,
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeError = e instanceof Error ? e : new Error(String(e));
    },
  });

  videoEncoder.configure({
    codec: chosenCodec,
    width,
    height,
    bitrate,
    framerate: fps,
  });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Не удалось инициализировать 2D Canvas для экспорта.');

  const frameDurationUs = Math.round(1_000_000 / fps);

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      videoEncoder.close();
      throw new DOMException('Экспорт отменён пользователем', 'AbortError');
    }
    if (encodeError) throw encodeError;

    const tSec = i / fps;
    renderFrame(ctx, project, timeline, tSec);

    const frame = new VideoFrame(canvas, {
      timestamp: i * frameDurationUs,
      duration: frameDurationUs,
    });

    const isKeyFrame = i % (fps * 2) === 0;
    videoEncoder.encode(frame, { keyFrame: isKeyFrame });
    frame.close();

    // Backpressure management + UI responsiveness every 3 frames
    if (videoEncoder.encodeQueueSize > 8 || i % 3 === 0) {
      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 8));
      }
      const elapsedSec = (performance.now() - startWall) / 1000;
      const doneRatio = (i + 1) / totalFrames;
      const etaSec = doneRatio > 0.01 ? (elapsedSec / doneRatio) * (1 - doneRatio) : 0;
      onProgress?.({
        phase: 'rendering',
        frame: i + 1,
        totalFrames,
        percent: Math.round(doneRatio * (audioSupported ? 88 : 96)),
        etaSec,
        encoderUsed: `WebCodecs ${chosenCodec}`,
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  await videoEncoder.flush();
  videoEncoder.close();

  // Encode AAC audio track if present
  if (audioSupported && mixedAudio) {
    onProgress?.({
      phase: 'audio',
      frame: totalFrames,
      totalFrames,
      percent: 91,
      etaSec: 2,
      encoderUsed: `WebCodecs ${chosenCodec} + AAC`,
    });

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => {
        encodeError = e instanceof Error ? e : new Error(String(e));
      },
    });

    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate: mixedAudio.sampleRate,
      numberOfChannels: mixedAudio.numberOfChannels,
      bitrate: 192_000,
    });

    const chunkFrames = 1024;
    const chCount = mixedAudio.numberOfChannels;
    const sr = mixedAudio.sampleRate;

    for (let offset = 0; offset < mixedAudio.length; offset += chunkFrames) {
      const count = Math.min(chunkFrames, mixedAudio.length - offset);
      const planar = new Float32Array(count * chCount);
      for (let ch = 0; ch < chCount; ch++) {
        const channelData = mixedAudio.getChannelData(ch);
        planar.set(channelData.subarray(offset, offset + count), ch * count);
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: sr,
        numberOfFrames: count,
        numberOfChannels: chCount,
        timestamp: Math.round((offset / sr) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(audioData);
      audioData.close();
    }

    await audioEncoder.flush();
    audioEncoder.close();
  }

  onProgress?.({
    phase: 'muxing',
    frame: totalFrames,
    totalFrames,
    percent: 98,
    etaSec: 0,
    encoderUsed: `WebCodecs ${chosenCodec}`,
  });

  muxer.finalize();
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  const elapsedSec = (performance.now() - startWall) / 1000;

  onProgress?.({
    phase: 'done',
    frame: totalFrames,
    totalFrames,
    percent: 100,
    etaSec: 0,
    encoderUsed: `WebCodecs ${chosenCodec}`,
  });

  return {
    blob,
    fileName: `${fileBaseName}.mp4`,
    mimeType: 'video/mp4',
    encoderUsed: `WebCodecs ${chosenCodec}${audioSupported ? ' + AAC' : ''}`,
    durationSec: timeline.totalDurationSec,
    elapsedSec,
  };
}

async function exportViaMediaRecorderWebM(opts: {
  project: VideoProject;
  timeline: Timeline;
  mixedAudio: AudioBuffer | null;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  fileBaseName: string;
  startWall: number;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
}): Promise<VideoExportResult> {
  const { project, timeline, mixedAudio, width, height, fps, totalFrames, fileBaseName, startWall, signal, onProgress } = opts;
  await document.fonts.ready;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Не удалось создать Canvas 2D для экспорта WebM.');

  const stream = canvas.captureStream(fps);

  // Attach audio stream if mixedAudio provided
  let audioCtx: AudioContext | null = null;
  if (mixedAudio) {
    audioCtx = new AudioContext({ sampleRate: mixedAudio.sampleRate });
    const dest = audioCtx.createMediaStreamDestination();
    const src = audioCtx.createBufferSource();
    src.buffer = mixedAudio;
    src.connect(dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    src.start(0);
  }

  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: Math.max(1_500_000, Math.round((project.exportSettings.videoBitrateMbps || 8) * 1_000_000)),
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  recorder.start(250);
  const frameMs = 1000 / fps;

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      recorder.stop();
      audioCtx?.close();
      throw new DOMException('Экспорт отменён пользователем', 'AbortError');
    }
    const targetTime = performance.now() + frameMs;
    renderFrame(ctx, project, timeline, i / fps);

    if (i % 5 === 0) {
      const elapsedSec = (performance.now() - startWall) / 1000;
      const ratio = (i + 1) / totalFrames;
      onProgress?.({
        phase: 'rendering',
        frame: i + 1,
        totalFrames,
        percent: Math.round(ratio * 96),
        etaSec: ratio > 0.01 ? (elapsedSec / ratio) * (1 - ratio) : 0,
        encoderUsed: 'MediaRecorder WebM',
      });
    }

    const wait = Math.max(0, targetTime - performance.now());
    await new Promise((r) => setTimeout(r, wait));
  }

  recorder.stop();
  await stopped;
  audioCtx?.close();

  const blob = new Blob(chunks, { type: 'video/webm' });
  const elapsedSec = (performance.now() - startWall) / 1000;

  onProgress?.({
    phase: 'done',
    frame: totalFrames,
    totalFrames,
    percent: 100,
    etaSec: 0,
    encoderUsed: 'MediaRecorder WebM',
  });

  return {
    blob,
    fileName: `${fileBaseName}.webm`,
    mimeType: 'video/webm',
    encoderUsed: 'MediaRecorder WebM',
    durationSec: timeline.totalDurationSec,
    elapsedSec,
  };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function triggerTextDownload(text: string, fileName: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  triggerBlobDownload(blob, fileName);
}
