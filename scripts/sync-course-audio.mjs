import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac']);
const repoRoot = process.cwd();
const courseAudioDir = path.join(repoRoot, 'public', 'assets', 'course-audio');
const defaultCourseJson = path.join(repoRoot, 'kaggle', 'default-course', 'course.json');
const manifestPath = path.join(courseAudioDir, 'index.json');

fs.mkdirSync(courseAudioDir, { recursive: true });

const courseData = fs.existsSync(defaultCourseJson)
  ? JSON.parse(fs.readFileSync(defaultCourseJson, 'utf-8'))
  : { lessons: [] };

const filesInDir = fs
  .readdirSync(courseAudioDir)
  .filter((name) => AUDIO_EXTS.has(path.extname(name).toLowerCase()))
  .sort();

const mapping = {};

for (const lesson of courseData.lessons || []) {
  const slug = String(lesson.slug).toLowerCase();
  const idx = Number(lesson.index);
  const exact = filesInDir.find((f) => path.basename(f, path.extname(f)).toLowerCase() === slug);
  if (exact) {
    mapping[lesson.slug] = `/assets/course-audio/${exact}`;
    continue;
  }
  const prefixRe = new RegExp(`^(?:0?${idx})(?:$|[-_.\\s])`, 'i');
  const byPrefix = filesInDir.find((f) => prefixRe.test(path.basename(f, path.extname(f))));
  if (byPrefix) {
    mapping[lesson.slug] = `/assets/course-audio/${byPrefix}`;
    continue;
  }
  if (lesson.hasBundledAudio) {
    mapping[lesson.slug] = '/assets/aistudio/Generated_Audio_December_06__2026_-_11_52AM_6834b124.wav';
  }
}

const payload = {
  description:
    'Manifest of lesson audio files committed in the repository for web-studio auto-load. Run `npm run sync:audio` after adding files to public/assets/course-audio/.',
  files: mapping,
};

fs.writeFileSync(manifestPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
console.log(
  `[sync:audio] Updated ${path.relative(repoRoot, manifestPath)} (${Object.keys(mapping).length} matched lessons)`
);
