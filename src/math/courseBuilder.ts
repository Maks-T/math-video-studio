import type {
  BatchItem,
  ExportSettings,
  SceneStyle,
  TemplateType,
  Timeline,
  VideoProject,
} from '../types/algebra';
import {
  applyBundledAudioToProject,
  BUNDLED_AUDIO_FILE_NAME,
  BUNDLED_EXPRESSIONS,
  BUNDLED_TOPIC_TITLE,
} from '../audio/bundledAudio';
import { TEXTBOOK_PRESETS } from './presets';
import {
  buildProjectFromTemplate,
  computeTimeline,
  createDefaultExportSettings,
  createDefaultStyle,
  getResolutionDimensions,
} from './projectBuilder';
import {
  buildNarrationBlocks,
  formatChaptersTxt,
  formatNarrationSrt,
  formatNarrationTxt,
} from './spokenMath';

export type CourseFormat = 'desktop' | 'mobile';

export interface CourseLessonSources {
  textbookPdf: string;
  conspectPdf: string;
  controlPdf: string;
}

export interface CourseLessonSpec {
  index: number;
  slug: string;
  title: string;
  topicTitle: string;
  template: TemplateType;
  expressions: string[];
  level: 1 | 2 | 3 | 4 | 5;
  hasBundledAudio: boolean;
  bundledAudioFileName?: string;
  sources: CourseLessonSources;
}

export interface SerializedCloudProject extends Record<string, unknown> {
  id: string;
  name: string;
  topicTitle: string;
  template: TemplateType;
  expressions: string[];
  _meta: {
    schemaVersion: string;
    width: number;
    height: number;
    aspectRatio: '16:9' | '9:16';
    fps: number;
    totalFrames: number;
    durationSec: number;
    exportedAt: string;
  };
}

export interface CourseLessonManifestEntry {
  index: number;
  slug: string;
  title: string;
  topicTitle: string;
  template: TemplateType;
  expressions: string[];
  level: 1 | 2 | 3 | 4 | 5;
  hasBundledAudio: boolean;
  bundledAudioFileName?: string;
  expectedAudioBaseName: string;
  sources: CourseLessonSources;
  stepCount: number;
  estimatedDurationSec: number;
  desktopProject: SerializedCloudProject;
  mobileProject: SerializedCloudProject;
  narrationTxt: string;
  subtitlesSrt: string;
  chaptersTxt: string;
}

export interface CourseManifest {
  schemaVersion: '1.0';
  courseTitle: string;
  bookRepoUrl: string;
  generatedAt: string;
  formats: CourseFormat[];
  lessonCount: number;
  totalVideos: number;
  lessons: CourseLessonManifestEntry[];
}

export const COURSE_TITLE = 'Алгебра 7 класс — Полный курс (учебник «Народная асвета»)';
export const BOOK_SPLITTER_REPO_URL = 'https://github.com/Maks-T/pdf-book-splitter.git';

const PDF_SOURCES_BY_PRESET_ID: Record<string, CourseLessonSources> = {
  'minus-basic': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'minus-unary': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'minus-with-num': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'plus-brackets': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'dist-neg-pos': {
    textbookPdf: 'output/algebra_7/14_(91-97)_10_Умножение_и_деление_многочлена_на_одночлен.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/08_(40-45)_СР_2_4_Умножение_и_деление_многочлена_на_одночлен_Умножение_многочленов.pdf',
  },
  'mono-poly-neg': {
    textbookPdf: 'output/algebra_7/14_(91-97)_10_Умножение_и_деление_многочлена_на_одночлен.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/08_(40-45)_СР_2_4_Умножение_и_деление_многочлена_на_одночлен_Умножение_многочленов.pdf',
  },
  'mono-poly-3': {
    textbookPdf: 'output/algebra_7/14_(91-97)_10_Умножение_и_деление_многочлена_на_одночлен.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/08_(40-45)_СР_2_4_Умножение_и_деление_многочлена_на_одночлен_Умножение_многочленов.pdf',
  },
  'like-terms-1': {
    textbookPdf: 'output/algebra_7/12_(78-83)_8_Многочлен.pdf',
    conspectPdf: 'output/algebra_conspect_7/06_(14-16)_Многочлен.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'like-terms-neg1': {
    textbookPdf: 'output/algebra_7/12_(78-83)_8_Многочлен.pdf',
    conspectPdf: 'output/algebra_conspect_7/06_(14-16)_Многочлен.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'nested-brackets': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/07_(34-39)_СР_2_3_Многочлен_Сложение_и_вычитание_многочленов.pdf',
  },
  'poly-times-poly': {
    textbookPdf: 'output/algebra_7/15_(98-104)_11_Умножение_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/08_(40-45)_СР_2_4_Умножение_и_деление_многочлена_на_одночлен_Умножение_многочленов.pdf',
  },
  'textbook-abc': {
    textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
    conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
    controlPdf: 'output/algebra_control_7/12_(64-69)_КР_2_Выражения_и_их_преобразования.pdf',
  },
};

const DEFAULT_SOURCES: CourseLessonSources = {
  textbookPdf: 'output/algebra_7/13_(84-90)_9_Сложение_и_вычитание_многочленов.pdf',
  conspectPdf: 'output/algebra_conspect_7/07_(17-19)_Действия_с_многочленами.pdf',
  controlPdf: 'output/algebra_control_7/12_(64-69)_КР_2_Выражения_и_их_преобразования.pdf',
};

/**
 * Deterministic 13-lesson course catalog:
 * - Lessons 01..12: All 12 textbook topics from TEXTBOOK_PRESETS (template: 'single')
 * - Lesson 13: Full overview lesson «Тема целиком» (template: 'full_topic') with pre-synced 5:12 WAV
 */
export function buildFullCourseCatalog(): CourseLessonSpec[] {
  const textbookLessons: CourseLessonSpec[] = TEXTBOOK_PRESETS.map((preset, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    return {
      index: idx + 1,
      slug: `${num}-${preset.slug}`,
      title: preset.title,
      topicTitle: preset.topic,
      template: 'single',
      expressions: [preset.expression],
      level: preset.level,
      hasBundledAudio: false,
      sources: PDF_SOURCES_BY_PRESET_ID[preset.id] ?? DEFAULT_SOURCES,
    };
  });

  const overviewLesson: CourseLessonSpec = {
    index: textbookLessons.length + 1,
    slug: `${String(textbookLessons.length + 1).padStart(2, '0')}-tema-celikom`,
    title: 'Тема целиком (4 примера + шпаргалка + викторина)',
    topicTitle: BUNDLED_TOPIC_TITLE,
    template: 'full_topic',
    expressions: [...BUNDLED_EXPRESSIONS],
    level: 5,
    hasBundledAudio: true,
    bundledAudioFileName: BUNDLED_AUDIO_FILE_NAME,
    sources: DEFAULT_SOURCES,
  };

  return [...textbookLessons, overviewLesson];
}

export function courseCatalogToBatchItems(
  catalog: CourseLessonSpec[],
  videoFormat: 'mp4' | 'webm' = 'mp4'
): BatchItem[] {
  return catalog.map((lesson) => ({
    id: `course-${lesson.slug}`,
    slug: lesson.slug,
    fileName: `${lesson.slug}.${videoFormat}`,
    topicTitle: lesson.topicTitle,
    expression: lesson.expressions[0] ?? '',
    template: lesson.template,
    expressions: [...lesson.expressions],
    hasBundledAudio: lesson.hasBundledAudio,
    status: 'pending',
  }));
}

export function buildCourseLessonProject(
  lesson: CourseLessonSpec,
  format: CourseFormat,
  options?: {
    baseStyle?: Partial<SceneStyle>;
    baseExportSettings?: Partial<ExportSettings>;
    customSpokenDict?: Record<string, string>;
  }
): VideoProject {
  const aspectRatio: '16:9' | '9:16' = format === 'mobile' ? '9:16' : '16:9';
  const resolution: ExportSettings['resolution'] = format === 'mobile' ? '9:16-1080' : '1080p';
  const defaultStyle = createDefaultStyle(aspectRatio);
  const defaultExport = createDefaultExportSettings(aspectRatio);

  let project = buildProjectFromTemplate({
    id: `${lesson.slug}-${format === 'mobile' ? '9x16' : '16x9'}`,
    name: `${lesson.title} (${aspectRatio})`,
    topicTitle: lesson.topicTitle,
    template: lesson.template,
    expressions: lesson.expressions,
    style: {
      ...defaultStyle,
      ...options?.baseStyle,
      aspectRatio,
    },
    exportSettings: {
      ...defaultExport,
      ...options?.baseExportSettings,
      resolution,
      fps: 30,
    },
    customSpokenDict: options?.customSpokenDict,
  });

  if (lesson.hasBundledAudio) {
    project = applyBundledAudioToProject(project);
  }

  return project;
}

export function sanitizeProjectForCloud(
  project: VideoProject,
  timeline: Timeline
): SerializedCloudProject {
  const dims = getResolutionDimensions(project);
  return {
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
      aspectRatio: project.style.aspectRatio,
      fps: timeline.fps,
      totalFrames: timeline.totalFrames,
      durationSec: timeline.totalDurationSec,
      exportedAt: new Date().toISOString(),
    },
  };
}

export function buildCourseManifest(options?: {
  lessons?: CourseLessonSpec[];
  formats?: CourseFormat[];
  baseStyle?: Partial<SceneStyle>;
  baseExportSettings?: Partial<ExportSettings>;
  customSpokenDict?: Record<string, string>;
}): CourseManifest {
  const lessons = options?.lessons ?? buildFullCourseCatalog();
  const formats: CourseFormat[] =
    options?.formats && options.formats.length > 0 ? options.formats : ['desktop', 'mobile'];

  const entries: CourseLessonManifestEntry[] = lessons.map((lesson) => {
    const desktopProj = buildCourseLessonProject(lesson, 'desktop', options);
    const mobileProj = buildCourseLessonProject(lesson, 'mobile', options);
    const desktopTl = computeTimeline(desktopProj);
    const mobileTl = computeTimeline(mobileProj);
    const blocks = buildNarrationBlocks(desktopProj.steps, desktopTl);
    const includeLabels = desktopProj.exportSettings.includeLabelsInTxt;

    return {
      index: lesson.index,
      slug: lesson.slug,
      title: lesson.title,
      topicTitle: lesson.topicTitle,
      template: lesson.template,
      expressions: [...lesson.expressions],
      level: lesson.level,
      hasBundledAudio: lesson.hasBundledAudio,
      bundledAudioFileName: lesson.bundledAudioFileName,
      expectedAudioBaseName: lesson.slug,
      sources: lesson.sources,
      stepCount: desktopProj.steps.length,
      estimatedDurationSec: desktopTl.totalDurationSec,
      desktopProject: sanitizeProjectForCloud(desktopProj, desktopTl),
      mobileProject: sanitizeProjectForCloud(mobileProj, mobileTl),
      narrationTxt: formatNarrationTxt(blocks, includeLabels),
      subtitlesSrt: formatNarrationSrt(blocks),
      chaptersTxt: formatChaptersTxt(desktopTl),
    };
  });

  return {
    schemaVersion: '1.0',
    courseTitle: COURSE_TITLE,
    bookRepoUrl: BOOK_SPLITTER_REPO_URL,
    generatedAt: new Date().toISOString(),
    formats,
    lessonCount: entries.length,
    totalVideos: entries.length * formats.length,
    lessons: entries,
  };
}

export function buildCourseAudioReadme(lessons: CourseLessonSpec[]): string {
  const lines: string[] = [
    'АЛГЕБРАСТУДИЯ — ПАМЯТКА ПО ОЗВУЧКЕ ПОЛНОГО КУРСА ДЛЯ KAGGLE',
    '============================================================',
    '',
    '1. В этом архиве лежат чистые тексты для озвучки всех уроков курса (01..13).',
    '2. Вставьте каждый .txt файл в ваш синтезатор речи и сохраните готовое аудио',
    '   в любом формате (.wav, .mp3, .m4a, .ogg или .flac) с ТЕМ ЖЕ именем файла:',
    '',
  ];

  for (const lesson of lessons) {
    const note = lesson.hasBundledAudio
      ? '  [УЖЕ ВСТРОЕНО В РЕПОЗИТОРИЙ: 5:12 WAV — можно не перезаписывать]'
      : '';
    lines.push(`   ${lesson.slug}.wav   (${lesson.title})${note}`);
  }

  lines.push(
    '',
    '   Совет: скрипт Kaggle также понимает короткие имена по номеру урока,',
    '   например 01.mp3, 02-minus.wav или 03_primer.m4a.',
    '',
    '3. Загрузите папку с готовыми аудиофайлами в Kaggle как отдельный Dataset',
    '   (например, course-audio) и подключите его к ноутбуку Kaggle (Add Input),',
    '   либо положите файлы в репозиторий в папку public/assets/course-audio/.',
    '',
    '4. Запустите скрипт курса в Kaggle: одна звуковая дорожка урока автоматически',
    '   синхронизируется по паузам речи и сводится сразу в две версии видео:',
    '   - desktop-16x9/<slug>.mp4  (1920x1080)',
    '   - mobile-9x16/<slug>.mp4   (1080x1920)',
    ''
  );

  return lines.join('\n');
}

export function buildKaggleCourseSnippet(params: {
  formats: CourseFormat[];
  lessonsRange?: string;
  skipWithoutAudio?: boolean;
  resumeFromInput?: boolean;
}): string {
  const fmtStr = (params.formats.length > 0 ? params.formats : ['desktop', 'mobile']).join(',');
  const lessonsStr = (params.lessonsRange || '1-13').trim() || '1-13';
  const skipFlag = params.skipWithoutAudio ? '1' : '0';
  const resumeFlag = params.resumeFromInput === false ? '0' : '1';

  return [
    'import os, subprocess, sys',
    'from pathlib import Path',
    '',
    'REPO_URL = "https://github.com/Maks-T/math-video-studio.git"',
    'BRANCH = "main"',
    'REPO_DIR = Path("/kaggle/working/math-video-studio")',
    '',
    'if REPO_DIR.exists():',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "fetch", "--depth", "1", "origin", BRANCH])',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "checkout", BRANCH])',
    '    subprocess.check_call(["git", "-C", str(REPO_DIR), "reset", "--hard", f"origin/{BRANCH}"])',
    'else:',
    '    subprocess.check_call(["git", "clone", "--depth", "1", "--branch", BRANCH, REPO_URL, str(REPO_DIR)])',
    '',
    'env = os.environ.copy()',
    'env["ALGEBRA_MODE"] = "course"',
    `env["ALGEBRA_FORMATS"] = "${fmtStr}"`,
    `env["ALGEBRA_LESSONS"] = "${lessonsStr}"`,
    `env["ALGEBRA_SKIP_WITHOUT_AUDIO"] = "${skipFlag}"`,
    `env["ALGEBRA_RESUME_FROM_INPUT"] = "${resumeFlag}"`,
    '',
    'os.chdir(REPO_DIR)',
    'subprocess.check_call([sys.executable, str(REPO_DIR / "kaggle" / "run_kaggle.py"), "--mode", "course"], env=env)',
  ].join('\n');
}
