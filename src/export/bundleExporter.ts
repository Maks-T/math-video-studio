import JSZip from 'jszip';
import type { BatchItem, Timeline, VideoProject } from '../types/algebra';
import {
  buildNarrationBlocks,
  formatChaptersTxt,
  formatNarrationJson,
  formatNarrationSrt,
  formatNarrationTxt,
} from '../math/spokenMath';
import { buildProjectFromTemplate, computeTimeline, getResolutionDimensions } from '../math/projectBuilder';
import {
  buildCourseAudioReadme,
  buildCourseManifest,
} from '../math/courseBuilder';
import type { CourseFormat, CourseLessonSpec } from '../math/courseBuilder';
import { BUNDLED_AUDIO_URL } from '../audio/bundledAudio';
import { triggerBlobDownload } from './videoExporter';

export interface CloudAudioAsset {
  fileName: string;
  blob: Blob;
}

/**
 * Generates `project-bundle.zip` ready to upload as a Kaggle Dataset alongside `render-dist/`.
 * Contains:
 * - project-bundle/project.json
 * - project-bundle/audio/* + audio-map.json
 * - project-bundle/subtitles.srt
 * - project-bundle/narration.txt
 * - project-bundle/narration.json
 * - project-bundle/chapters.txt
 * - project-bundle/batch.json
 */
export async function exportCloudProjectBundle(params: {
  project: VideoProject;
  timeline: Timeline;
  rawAudioBlobs: Map<string, CloudAudioAsset>;
  batchItems?: BatchItem[];
  fileBaseName: string;
}): Promise<Blob> {
  const { project, timeline, rawAudioBlobs, batchItems, fileBaseName } = params;
  const zip = new JSZip();
  const root = zip.folder('project-bundle')!;

  const blocks = buildNarrationBlocks(project.steps, timeline);
  const dims = getResolutionDimensions(project);

  // Clean serializable project JSON (strips ephemeral blob: URLs)
  const cleanProject = {
    ...project,
    audio: {
      ...project.audio,
      singleAudioUrl: undefined,
      bgmUrl: undefined,
      stepFiles: Object.fromEntries(
        Object.entries(project.audio.stepFiles).map(([k, v]) => [
          k,
          { fileName: v.fileName, durationSec: v.durationSec, url: '' },
        ])
      ),
    },
    _meta: {
      schemaVersion: '1.0',
      width: dims.width,
      height: dims.height,
      fps: timeline.fps,
      totalFrames: timeline.totalFrames,
      durationSec: timeline.totalDurationSec,
      exportedAt: new Date().toISOString(),
    },
  };

  root.file('project.json', JSON.stringify(cleanProject, null, 2));
  root.file('narration.txt', formatNarrationTxt(blocks, project.exportSettings.includeLabelsInTxt));
  root.file('subtitles.srt', formatNarrationSrt(blocks));
  root.file('narration.json', formatNarrationJson(blocks));
  root.file('chapters.txt', formatChaptersTxt(timeline));

  // Audio folder + audio-map.json
  const audioFolder = root.folder('audio')!;
  const audioMap: {
    mode: VideoProject['audio']['mode'];
    offsetSec: number;
    singleFile: string | null;
    bgmFile: string | null;
    bgmVolume: number;
    bgmDuckVolume: number;
    steps: Array<{ stepId: string; file: string; startSec: number; endSec: number; durationSec: number }>;
  } = {
    mode: project.audio.mode,
    offsetSec: project.audio.offsetSec,
    singleFile: null,
    bgmFile: null,
    bgmVolume: project.audio.bgmVolume,
    bgmDuckVolume: project.audio.bgmDuckVolume,
    steps: [],
  };

  let singleAsset = rawAudioBlobs.get('__single__');
  if (!singleAsset && project.audio.mode === 'single' && project.audio.singleAudioUrl) {
    try {
      const resp = await fetch(project.audio.singleAudioUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        singleAsset = {
          fileName: project.audio.singleFileName || 'narration.wav',
          blob,
        };
      }
    } catch {
      // Ignore fetch failure and fall back to audio-less bundle
    }
  }
  if (singleAsset && project.audio.mode === 'single') {
    const safeName = `narration_${singleAsset.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    audioFolder.file(safeName, singleAsset.blob);
    audioMap.singleFile = `audio/${safeName}`;
  }

  const bgmAsset = rawAudioBlobs.get('__bgm__');
  if (bgmAsset) {
    const safeName = `bgm_${bgmAsset.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    audioFolder.file(safeName, bgmAsset.blob);
    audioMap.bgmFile = `audio/${safeName}`;
  }

  if (project.audio.mode === 'per_step') {
    timeline.entries.forEach((entry, idx) => {
      const stepAsset = rawAudioBlobs.get(entry.stepId);
      if (stepAsset) {
        const ext = stepAsset.fileName.split('.').pop() || 'mp3';
        const safeName = `step-${String(idx + 1).padStart(2, '0')}.${ext}`;
        audioFolder.file(safeName, stepAsset.blob);
        audioMap.steps.push({
          stepId: entry.stepId,
          file: `audio/${safeName}`,
          startSec: entry.startSec,
          endSec: entry.endSec,
          durationSec: entry.durationSec,
        });
      }
    });
  }

  root.file('audio-map.json', JSON.stringify(audioMap, null, 2));

  // Build batch.json (either user batch list or current project)
  const batchEntries =
    batchItems && batchItems.length > 0
      ? batchItems.map((item) => {
          const itemProj = buildProjectFromTemplate({
            topicTitle: item.topicTitle,
            template: 'single',
            expressions: [item.expression],
            style: project.style,
            exportSettings: project.exportSettings,
            customSpokenDict: project.customSpokenDict,
          });
          const itemTimeline = computeTimeline(itemProj);
          return {
            id: item.id,
            slug: item.slug,
            fileName: item.fileName,
            topicTitle: item.topicTitle,
            expression: item.expression,
            project: itemProj,
            chapters: formatChaptersTxt(itemTimeline),
            subtitlesSrt: formatNarrationSrt(buildNarrationBlocks(itemProj.steps, itemTimeline)),
            narrationTxt: formatNarrationTxt(buildNarrationBlocks(itemProj.steps, itemTimeline), true),
          };
        })
      : [
          {
            id: project.id,
            slug: fileBaseName,
            fileName: `${fileBaseName}.mp4`,
            topicTitle: project.topicTitle,
            expression: project.expressions[0] ?? '',
            project: cleanProject,
            chapters: formatChaptersTxt(timeline),
            subtitlesSrt: formatNarrationSrt(blocks),
            narrationTxt: formatNarrationTxt(blocks, true),
          },
        ];

  root.file('batch.json', JSON.stringify({ projects: batchEntries }, null, 2));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBlobDownload(blob, `project-bundle-${fileBaseName}.zip`);
  return blob;
}

/**
 * Packages full local deliverable ZIP: video + .txt + .srt + narration.json + chapters.txt + project.json
 */
export async function exportFullDeliverableZip(params: {
  project: VideoProject;
  timeline: Timeline;
  videoBlob?: Blob;
  videoFileName?: string;
  fileBaseName: string;
}): Promise<Blob> {
  const { project, timeline, videoBlob, videoFileName, fileBaseName } = params;
  const zip = new JSZip();
  const blocks = buildNarrationBlocks(project.steps, timeline);

  if (videoBlob && videoFileName) {
    zip.file(videoFileName, videoBlob);
  }
  zip.file(`${fileBaseName}-narration.txt`, formatNarrationTxt(blocks, project.exportSettings.includeLabelsInTxt));
  zip.file(`${fileBaseName}.srt`, formatNarrationSrt(blocks));
  zip.file(`${fileBaseName}-narration.json`, formatNarrationJson(blocks));
  zip.file(`${fileBaseName}-chapters.txt`, formatChaptersTxt(timeline));
  zip.file(`${fileBaseName}-project.json`, JSON.stringify(project, null, 2));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBlobDownload(blob, `${fileBaseName}-complete.zip`);
  return blob;
}

/**
 * Exports narration split into one .txt file per step inside a ZIP.
 */
export async function exportPerStepNarrationZip(
  project: VideoProject,
  timeline: Timeline,
  fileBaseName: string
): Promise<void> {
  const zip = new JSZip();
  const blocks = buildNarrationBlocks(project.steps, timeline);
  blocks.forEach((b, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const content = project.exportSettings.includeLabelsInTxt ? `[${b.label}]\n${b.text}` : b.text;
    zip.file(`shag-${num}.txt`, content);
  });
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBlobDownload(blob, `${fileBaseName}-narration-by-step.zip`);
}

/**
 * Exports all 13 course narration scripts (.txt) with stable slugs + README-AUDIO.txt naming guide.
 */
export async function exportCourseNarrationScriptsZip(params: {
  lessons: CourseLessonSpec[];
  baseProject: VideoProject;
  includeLabels?: boolean;
}): Promise<Blob> {
  const includeLabels =
    params.includeLabels ?? params.baseProject.exportSettings.includeLabelsInTxt;
  const manifest = buildCourseManifest({
    lessons: params.lessons,
    formats: ['desktop'],
    baseStyle: params.baseProject.style,
    baseExportSettings: {
      ...params.baseProject.exportSettings,
      includeLabelsInTxt: includeLabels,
    },
    customSpokenDict: params.baseProject.customSpokenDict,
  });

  const zip = new JSZip();
  const scriptsFolder = zip.folder('course-narration-scripts')!;
  scriptsFolder.file('README-AUDIO.txt', buildCourseAudioReadme(params.lessons));

  for (const entry of manifest.lessons) {
    scriptsFolder.file(`${entry.slug}.txt`, entry.narrationTxt);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBlobDownload(blob, 'algebra-course-narration-scripts.zip');
  return blob;
}

/**
 * Exports `course-bundle-kaggle.zip` containing `course-bundle/course.json`,
 * narration scripts, subtitles, YouTube chapters, audio naming guide, and lesson 13's bundled WAV (if reachable).
 */
export async function exportCloudCourseBundle(params: {
  lessons: CourseLessonSpec[];
  formats: CourseFormat[];
  baseProject: VideoProject;
}): Promise<Blob> {
  const manifest = buildCourseManifest({
    lessons: params.lessons,
    formats: params.formats,
    baseStyle: params.baseProject.style,
    baseExportSettings: params.baseProject.exportSettings,
    customSpokenDict: params.baseProject.customSpokenDict,
  });

  const zip = new JSZip();
  const root = zip.folder('course-bundle')!;
  const scriptsDir = root.folder('scripts')!;
  const subtitlesDir = root.folder('subtitles')!;
  const chaptersDir = root.folder('chapters')!;

  root.file('course.json', JSON.stringify(manifest, null, 2));
  root.file('README-AUDIO.txt', buildCourseAudioReadme(params.lessons));

  for (const entry of manifest.lessons) {
    scriptsDir.file(`${entry.slug}.txt`, entry.narrationTxt);
    subtitlesDir.file(`${entry.slug}.srt`, entry.subtitlesSrt);
    chaptersDir.file(`${entry.slug}-chapters.txt`, entry.chaptersTxt);
  }

  // Embed lesson 13's pre-synced WAV under audio/13-tema-celikom.wav if accessible
  const bundledLesson = manifest.lessons.find((l) => l.hasBundledAudio);
  if (bundledLesson) {
    try {
      const resp = await fetch(BUNDLED_AUDIO_URL);
      if (resp.ok) {
        const audioBlob = await resp.blob();
        root.folder('audio')!.file(`${bundledLesson.slug}.wav`, audioBlob);
      }
    } catch {
      // Kaggle runner will automatically fall back to the WAV committed inside the repo
    }
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  triggerBlobDownload(blob, 'course-bundle-kaggle.zip');
  return blob;
}

