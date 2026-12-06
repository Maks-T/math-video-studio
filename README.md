# АлгебраСтудия — Видеоуроки по алгебре 7 класса

## Короткая серия для TikTok

Откройте «TikTok · 13 задач» в студии или добавьте `?shorts` к её адресу. Выберите А или Б, чтобы сразу увидеть проверку. При обычном просмотре на решение отводится 6 секунд. Затем появляются промежуточное действие и ответ. В MP4 зритель выбирает мысленно.

Для экспорта загрузите [tiktok.ipynb](kaggle/tiktok.ipynb) в Kaggle, включите Internet и нажмите Run All. В Output появится `algebra-shorts.zip` с 13 отдельными MP4 (1080×1920, 30 кадров/с, 16 секунд) и текстами для публикации и озвучки. Для пробы задайте `LESSONS = "1"`. Ноутбук читает актуальную сборку из ветки `feat/tiktok-algebra`.

По умолчанию звучат короткие сигналы. Можно прикрепить Dataset с записями `short-01.wav` … `short-13.wav` (поддерживаются также MP3 и M4A). Запишите вопрос с начала, объяснение с 6-й секунды, ответ с 10-й. Длинные записи полных уроков остаются в исходных проектах. Для выпуска 12 взят сокращённый пример на группировку, для выпуска 13 — итоговая задача.

Для локальной сборки нужны Python 3.10+, FFmpeg и Chromium.

```bash
npm install
npm run build:render
python -m pip install playwright
python -m playwright install chromium
python kaggle/shorts.py --lessons 1,2 --voices ./voices --output ./kaggle_work/shorts
```

После изменения сценариев в `src/shorts/episodes.ts` пересоберите и сохраните `render-dist`. При повторном рендере в ту же папку готовые ролики используются снова, если сборка, скрипт и аудио совпадают.

Веб-приложение для создания пошаговых анимированных видеоуроков по алгебре 7 класса (программа Республики Беларусь, учебник «Народная асвета»): раскрытие скобок (особенно со знаком «минус» перед скобкой), приведение подобных слагаемых, умножение одночленов и многочленов.

Всё работает в браузере без сервера и API-ключей, а для тяжёлого пакетного рендера предусмотрен готовый облачный пайплайн на **Kaggle Notebook** (`kaggle/algebra_video_render.ipynb`).

## Быстрый запуск серии с готовой озвучкой

1. Импортируйте [course.ipynb](kaggle/course.ipynb) в Kaggle и включите Internet.
2. Через Add Input подключите записи по одной на урок. Подойдут имена `01.wav`, `02.mp3`, `03.m4a` или полные имена уроков. В репозитории уже есть голос для №13. Для внешних записей границы шагов оцениваются по паузам, проверьте их на слух.
3. Нажмите Run All. По умолчанию блокнот собирает озвученные уроки в 16:9 и 9:16. Для пробного запуска задайте `LESSONS = "13"` и `FORMATS = "desktop"`.
4. Результаты лежат в `/kaggle/working/course-output`. В `course-manifest.json` видно, какие уроки пропущены. Чтобы продолжить в другой сессии, сохраните Output и подключите его через Add Input. Сохраните рядом с MP4 соответствующие файлы `.done.json`. После изменения сборки, проекта или голоса курс пересчитывает затронутые видео.

В студии кнопка **«Решить самому»** под видео ставит просмотр на паузу. Выберите ответ, попробуйте ещё раз или откройте разбор с начала шага. В MP4 вопрос и последовательное раскрытие ответа входят в кадр. Для дополнительного времени поставьте видео на паузу.

После правок отрисовки выполните `npm run build:render` и сохраните новую сборку в Git вместе с исходниками. Скрипт курса сначала ищет сборку в репозитории.

---

## 1. Запуск, тесты и сборка

```bash
# Установка зависимостей
npm install

# Локальный запуск (порт 3000)
npm run dev

# Юнит-тесты математического ядра, spokenMath и таймлайна (Vitest)
npm test

# Обычная сборка фронтенда (dist/)
npm run build

# Статическая сборка для облачного рендера в Kaggle (render-dist/ с относительными путями и локальными шрифтами)
npm run build:render
```

### Архитектура файлов

- `src/types/algebra.ts` — все типы данных (`Expr`, `Monomial`, `Polynomial`, `Step`, `Scene`, `Timeline`, `NarrationBlock`, `AudioTrack`, `VideoProject`, `ExportSettings`, `ErrorDiagnosis`, `RuleDefinition`).
- `src/math/rational.ts`, `parser.ts`, `polynomial.ts` — точная арифметика дробей, парсер с понятными русскими ошибками, нормализация многочленов и 20-точечная проверка эквивалентности `exprBefore ≡ exprAfter`.
- `src/math/rules.ts`, `stepGenerator.ts`, `mistakes.ts`, `spokenMath.ts`, `presets.ts`, `projectBuilder.ts` — расширяемый реестр правил, генератор шагов и 6 типов типичных ошибок, конвертер формул в русскую речь `spokenMath`, 4 шаблона роликов (A/B/C/D) и единый расчёт таймлайна.
- `src/canvas/mathDraw.ts`, `renderFrame.ts`, `cheatSheet.ts` — собственный рендерер формул на HTML5 Canvas (степени, вертикальные дроби, знаки `−`, `·`, масштабируемые скобки), чистая детерминированная функция `renderFrame(ctx, project, timeline, tSec)` и генератор PNG-шпаргалки.
- `src/audio/audioManager.ts` — декодирование аудио, авто-расстановка маркеров по паузам, сведение голоса и фоновой музыки с приглушением (ducking), черновая озвучка через `speechSynthesis`.
- `src/export/videoExporter.ts`, `bundleExporter.ts` — покадровый экспорт MP4 (WebCodecs + `mp4-muxer`) / WebM, упаковка ZIP и `project-bundle.zip` для Kaggle.
- `src/render/RenderModeApp.tsx` — headless-режим `index.html?render=1` с `window.__render` и `window.__renderReady`.
- `kaggle/algebra_video_render.ipynb` — готовый ноутбук для облачного рендера (ячейки 0–10).

---

## 2. Как добавить новое правило или тему

Реестр правил находится в `src/math/rules.ts`. Каждое правило соответствует интерфейсу `RuleDefinition`:

```ts
const diffOfSquaresRule: RuleDefinition = {
  id: 'diff_of_squares',
  stepType: 'distribute', // или добавьте новый StepType в src/types/algebra.ts
  name: 'Разность квадратов',
  shortRule: '(a − b)(a + b) = a² − b²',
  sceneTemplate: 'distribute_arcs',
  narrationTemplates: [
    'Здесь работает формула разности квадратов: произведение разности и суммы равно разности квадратов.',
  ],
  match(expr) {
    // Проверка структуры AST
    return false;
  },
  apply(expr) {
    // Возвращает { nextExpr, step } — инвариант exprBefore ≡ exprAfter проверится автоматически
    return null;
  },
};
```

Чтобы добавить новую тему (например, **формулы сокращённого умножения**, **разложение на множители** или **линейные уравнения**):
1. Опишите правило по шаблону выше и добавьте его в массив `ALGEBRA_RULES` в `src/math/rules.ts` в нужном приоритете.
2. При необходимости добавьте тип анимации в `SceneAnimationType` (`src/types/algebra.ts`) и отрисовку в `src/canvas/renderFrame.ts`.
3. Добавьте примеры новой темы в `TEXTBOOK_PRESETS` (`src/math/presets.ts`) и юнит-тесты в `src/math/algebra.test.ts`.

---

## 3. Как подготовить озвучку и свести звук

1. На вкладке **«Сценарий»** введите выражение (или выберите из учебника) и нажмите **«Построить сценарий»**.
2. Перейдите во вкладку **«Озвучка»**:
   - Нажмите **«Прослушать черновик»**, чтобы оценить темп речи голосом браузера.
   - При необходимости подправьте словарь произношения букв или переключите формулировку.
   - Скопируйте или скачайте текст в `.txt` (одним файлом или ZIP «по файлу на шаг»), а также `.srt` / `.json`.
3. Вставьте текст в ваш сторонний синтезатор речи и сохраните аудио (`mp3`/`wav`/`m4a`).
4. Загрузите готовое аудио обратно на вкладке **«Озвучка»**:
   - **Один файл на весь ролик** — нажмите **«Авто по паузам»** и при необходимости подвиньте слайдеры границ шагов.
   - **Набор файлов по шагам** — выберите сразу все `shag-01.mp3 …`, длительность каждого шага пересчитается автоматически.
   - При желании добавьте фоновую музыку (приглушается автоматически во время речи) и подгоните общий сдвиг озвучки (±2 с).
5. Проверьте синхронизацию в предпросмотре и перейдите во вкладку **«Экспорт»** для локального рендера или **«Экспорт для облака»**.

---

## 4. Облачный рендер в Kaggle Notebook

### Быстрый запуск в 1 ячейку (клон из GitHub `Maks-T/math-video-studio`, ветка `main`)

Включите **Internet On** (и при желании **GPU T4 x2 / P100**) в настройках ноутбука Kaggle, вставьте этот код в одну ячейку и нажмите **Run**:

```python
import os, subprocess, sys
from pathlib import Path

REPO_URL = "https://github.com/Maks-T/math-video-studio.git"
BRANCH = "main"
REPO_DIR = Path("/kaggle/working/math-video-studio")

if REPO_DIR.exists():
    subprocess.check_call(["git", "-C", str(REPO_DIR), "fetch", "origin", BRANCH])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "checkout", BRANCH])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "reset", "--hard", f"origin/{BRANCH}"])
else:
    subprocess.check_call(["git", "clone", "--depth", "1", "--branch", BRANCH, REPO_URL, str(REPO_DIR)])

os.chdir(REPO_DIR)
subprocess.check_call([sys.executable, str(REPO_DIR / "kaggle" / "run_kaggle.py")])
```

Скрипт сам склонирует `Maks-T/math-video-studio` (`main`), проверит зависимости, возьмёт ваш `project-bundle` из `/kaggle/input/*` (или встроенный проект с WAV-озвучкой из репозитория), отрендерит 1080p MP4 со звуком и соберёт `/kaggle/working/result.zip`.

### Генерация полного курса для десктопа (16:9) и телефона (9:16) в Kaggle

Включите **Internet On** (и при желании **GPU T4 x2 / P100**) в Kaggle Notebook. Чтобы добавить свою озвучку прямо в репозиторий `Maks-T/math-video-studio`:
1. Положите готовые аудиофайлы (`.mp3`/`.wav`/`.m4a`/`.ogg`/`.flac`) в папку **`public/assets/course-audio/`** (имена `01-minus-pered-skobkoy-bazovyy.mp3` … `12-uchebnik-minus-a-plus-b-minus-c.mp3`, или коротко `01.mp3`, `02.wav` … — полный список в `public/assets/course-audio/README.md`). Для 13-го обзорного урока встроенная озвучка `5:12` уже лежит в репозитории и подхватывается автоматически.
2. Запустите `npm run sync:audio` (обновит манифест для веб-студии) и запушьте `public/assets/course-audio/` в ветку `main` — тогда Kaggle заберёт все аудиофайлы сам при `git clone`, отдельный Kaggle Dataset не нужен (но при желании аудио можно подключить и через Kaggle Dataset).
3. Тексты всех 13 уроков можно копировать по одному во вкладке **«Пакет»** (кнопки «Копировать» / «Текст») или скачать архивом «Все тексты озвучки (.zip)».

Вставьте в одну ячейку Kaggle и запустите:

```python
import os, subprocess, sys
from pathlib import Path

REPO_URL = "https://github.com/Maks-T/math-video-studio.git"
BRANCH = "main"
REPO_DIR = Path("/kaggle/working/math-video-studio")

if REPO_DIR.exists():
    subprocess.check_call(["git", "-C", str(REPO_DIR), "fetch", "--depth", "1", "origin", BRANCH])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "checkout", BRANCH])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "reset", "--hard", f"origin/{BRANCH}"])
else:
    subprocess.check_call(["git", "clone", "--depth", "1", "--branch", BRANCH, REPO_URL, str(REPO_DIR)])

env = os.environ.copy()
env["ALGEBRA_MODE"] = "course"
env["ALGEBRA_FORMATS"] = "desktop,mobile"  # desktop-16x9 (1920x1080) и mobile-9x16 (1080x1920)
env["ALGEBRA_LESSONS"] = "1-13"            # можно разбить по сессиям: "1-7", затем "8-13"
env["ALGEBRA_SKIP_WITHOUT_AUDIO"] = "0"    # "1" — пропускать уроки без аудио
env["ALGEBRA_RESUME_FROM_INPUT"] = "1"     # подхватывать готовые MP4/.done.json из прошлого Output

os.chdir(REPO_DIR)
subprocess.check_call([sys.executable, str(REPO_DIR / "kaggle" / "run_kaggle.py"), "--mode", "course"], env=env)
```

Готовый курс сохраняется в `/kaggle/working/course-output/`:
- `desktop-16x9/` — 13 роликов `1920×1080` + `.done.json` для возобновления при обрыве сессии;
- `mobile-9x16/` — 13 полных вертикальных роликов `1080×1920` с тем же таймингом и озвучкой;
- `subtitles/`, `scripts/`, `chapters/`, `course-manifest.json` — субтитры, тексты, главы YouTube и сводка QC.
- При `ALGEBRA_FETCH_TEXTBOOK_PDFS=1` дополнительно подтягиваются PDF-материалы учебника, конспектов и контрольных из [`Maks-T/pdf-book-splitter`](https://github.com/Maks-T/pdf-book-splitter) (`output/algebra_7`, `output/algebra_conspect_7`, `output/algebra_control_7`).

### Пошаговый ноутбук (`kaggle/algebra_video_render.ipynb`)
1. Загрузите `kaggle/algebra_video_render.ipynb` в Kaggle Notebooks.
2. В правой панели **Notebook options** включите **Internet On** и выберите **Accelerator** (`GPU T4 x2` / `P100` или CPU).
3. Для рендера всего курса включите `CONFIG["course_mode"] = True` в Ячейке 2 и запустите Ячейку 8 (или подключите свой `project-bundle.zip` для одиночного урока).
4. Запустите **Ячейки 0А → 9** по порядку и скачайте `/kaggle/working/course-output/` или `/kaggle/working/result.zip` на вкладке **Output**.

### Решение типовых проблем в Kaggle
- **«Интернет выключен» в Ячейке 1:** включите *Internet On* в правой панели *Session options* и перезапустите Ячейки 0 и 1.
- **Нет места на диске `/kaggle/working`:** Ячейка 9 автоматически очищает `/kaggle/working/tmp`. Если прерывали рендер вручную, выполните `!rm -rf /kaggle/working/tmp` перед новым запуском или уменьшите `segment_seconds` в `CONFIG`.
- **Не запускается Chromium:** запустите Ячейку 1 повторно; убедитесь, что в аргументах запуска есть `--no-sandbox --disable-dev-shm-usage` (уже включено в коде).
- **Нет `h264_nvenc`:** Ячейка 4 автоматически проверит наличие NVENC и переключится на `libx264 -preset veryfast -crf 18` без ручных правок.
- **Рассинхрон звука:** проверьте `av_sync_diff_sec` в Ячейке 7; при необходимости скорректируйте `offsetSec` во вкладке «Озвучка» перед экспортом `project-bundle.zip`.

---

## 5. Код всех ячеек Kaggle Notebook (дубликат `kaggle/algebra_video_render.ipynb`)

### Ячейка 0 — Проверка среды
```python
from __future__ import annotations
import os, platform, shutil, socket, subprocess
from pathlib import Path
from typing import Any, Dict, List

def run_cmd(cmd: List[str], timeout: int = 15) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    except Exception as exc:
        return -1, "", str(exc)

def check_internet(host: str = "pypi.org", port: int = 443, timeout: float = 3.0) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False

def detect_gpus() -> List[Dict[str, Any]]:
    rc, out, _ = run_cmd([
        "nvidia-smi", "--query-gpu=index,name,memory.total,driver_version", "--format=csv,noheader,nounits"
    ])
    if rc != 0 or not out:
        return []
    gpus = []
    for line in out.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 4:
            gpus.append({"index": int(parts[0]), "name": parts[1], "memory_mb": int(float(parts[2])), "driver": parts[3]})
    return gpus

def inspect_environment() -> Dict[str, Any]:
    cpu_count = os.cpu_count() or 2
    ram_gb = 0.0
    try:
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                ram_gb = int(line.split()[1]) / (1024 * 1024)
                break
    except OSError:
        pass
    work_dir = Path("/kaggle/working") if Path("/kaggle/working").exists() else Path.cwd()
    free_gb = shutil.disk_usage(work_dir).free / (1024 ** 3)
    gpus = detect_gpus()
    internet_ok = check_internet()
    ffmpeg_path = shutil.which("ffmpeg")
    codecs = {"h264_nvenc": False, "libx264": False, "aac": False}
    if ffmpeg_path:
        _, enc_out, _ = run_cmd(["ffmpeg", "-hide_banner", "-encoders"])
        for name in codecs:
            codecs[name] = name in enc_out
    report = {
        "python": platform.python_version(), "cpu_count": cpu_count, "ram_gb": round(ram_gb, 1),
        "free_disk_gb": round(free_gb, 2), "gpus": gpus, "ffmpeg": bool(ffmpeg_path),
        "codecs": codecs, "internet": internet_ok,
    }
    print(report)
    return report

ENV_REPORT = inspect_environment()
```

### Ячейка 1 — Установка зависимостей (Playwright, Chromium, tqdm, Pillow, ffmpeg)
```python
import shutil, subprocess, sys

def ensure_dependencies() -> None:
    internet_ok = ENV_REPORT.get("internet", False)
    try:
        import playwright, tqdm  # noqa: F401
        from PIL import Image  # noqa: F401
    except ImportError:
        if not internet_ok:
            raise RuntimeError("Включите Internet On в настройках ноутбука Kaggle и перезапустите Ячейку 0 и 1.")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "playwright", "tqdm", "pillow"])

    if not shutil.which("ffmpeg"):
        if not internet_ok:
            raise RuntimeError("ffmpeg не найден, а интернет выключен.")
        subprocess.check_call(["apt-get", "update", "-qq"])
        subprocess.check_call(["apt-get", "install", "-y", "-qq", "ffmpeg"])

    from playwright.sync_api import sync_playwright
    def test_launch() -> bool:
        try:
            with sync_playwright() as p:
                b = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
                b.close()
            return True
        except Exception:
            return False

    if not test_launch():
        if not internet_ok:
            raise RuntimeError("Chromium не установлен, а интернет выключен.")
        subprocess.check_call([sys.executable, "-m", "playwright", "install", "chromium"])
        subprocess.run([sys.executable, "-m", "playwright", "install-deps", "chromium"], check=False)
        assert test_launch(), "Chromium не запустился."
    print("[OK] Зависимости готовы.")

ensure_dependencies()
```

### Ячейка 2 — Пульт `CONFIG`, запись `algebra_render_lib.py` и поиск входных данных
Полный код записи `algebra_render_lib.py` (функции `auto_worker_count`, `benchmark_encoders`, `render_segment_worker` с пайпом в `ffmpeg`, возобновлением через `done.json`, ретраями и контролем памяти) и автопоиска `/kaggle/input/*` находится в Ячейке 2 файла `kaggle/algebra_video_render.ipynb`.

### Ячейка 3 — Статический HTTP-сервер
```python
import functools, http.server, socket, threading, urllib.request

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args): return

def start_static_server(directory: Path):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(QuietHandler, directory=str(directory)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/index.html?render=1"
    with urllib.request.urlopen(url, timeout=5) as resp:
        assert resp.status == 200
    return server, url

STATIC_SERVER, RENDER_URL = start_static_server(RENDER_DIST_DIR)
```

### Ячейка 4 — Тестовый кадр, проверка детерминизма и бенчмарк кодеков (5 с) + рендера (3 с)
Выбирает самый быстрый кодек (`h264_nvenc` или `libx264`), рендерит контрольный кадр дважды и проверяет побитовое совпадение, замеряет скорость 1 воркера на 90 кадрах и выводит прогноз времени + превью кадра в ноутбук.

### Ячейка 5 — Параллельный возобновляемый рендер сегментов (`ProcessPoolExecutor` + `tqdm`)
Делит видео на сегменты по 10 секунд (`seg_XXXX.mp4` + `seg_XXXX.done.json`), распределяет по N воркерам (и по 2 GPU при наличии 2×T4), перезапускает Chromium после каждого сегмента, проверяет свободное место на диске.

### Ячейка 6 — Склейка без перекодирования (`-f concat -c copy`) и сведение звука
Объединяет сегменты, сводит единый или пошаговый звук по `audio-map.json` с учётом сдвига `offsetSec`, добавляет фоновую музыку с `sidechaincompress` (авто-приглушение на речи), при флаге `burn_subtitles` вшивает `.srt`, и кодирует звук в AAC 192 кбит/с.

### Ячейка 7 — Контроль качества (QC)
Запускает `ffprobe`, проверяет синхронизацию видео и аудио (≤ 0.1 с), проверяет `blackdetect` и `freezedetect`, извлекает 9 контрольных кадров и отображает их сеткой в ноутбуке.

### Ячейка 8 — Пакетный режим (`batch.json`)
При `CONFIG["batch_mode"] = True` прогоняет все проекты из `batch.json` и выводит сводную таблицу (файл, длительность, время рендера, размер, статус).

### Ячейка 9 — Упаковка `result.zip` и очистка `/kaggle/working/tmp`
Копирует видео, `.srt`, `.txt`, `chapters.txt` и `report.json` в `/kaggle/working/output/`, пакует `/kaggle/working/result.zip`, удаляет временные сегменты и выводит разбор времени по этапам.

### Ячейка 10 — Диагностика (`diagnostics_bundle.txt`)
Сохраняет `ENV_REPORT`, `CONFIG`, `nvidia-smi`, `ffmpeg -version` и `render.log` в один файл для отладки.
