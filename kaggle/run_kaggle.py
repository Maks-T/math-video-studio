#!/usr/bin/env python3
"""
АлгебраСтудия — Автономный скрипт для Kaggle Notebook (одиночный ролик и полный курс 16:9 + 9:16).

Клонирует репозиторий https://github.com/Maks-T/math-video-studio.git (ветка main),
подготавливает зависимости (Playwright, Chromium, ffmpeg), при необходимости собирает
render-dist/ и поддерживает два режима:
  1. --mode single (по умолчанию): рендерит 1 проект из /kaggle/input/* или kaggle/default-bundle/ -> result.zip
  2. --mode course (ALGEBRA_MODE=course): рендерит полный курс из 13 уроков (12 тем + обзор)
     в форматах desktop-16x9 (1920x1080) и mobile-9x16 (1080x1920) с авто-подхватом ваших
     аудиофайлов по именам уроков (<slug>.wav/.mp3/.m4a/.ogg/.flac), авто-синхронизацией
     шагов по паузам и возобновлением при обрыве 12-часовой сессии Kaggle.

Пример запуска полного курса в 1 ячейке Kaggle:
    !git clone --depth 1 --branch main https://github.com/Maks-T/math-video-studio.git /kaggle/working/math-video-studio
    !ALGEBRA_MODE=course ALGEBRA_FORMATS=desktop,mobile ALGEBRA_LESSONS=1-13 \
        python /kaggle/working/math-video-studio/kaggle/run_kaggle.py --mode course
"""
from __future__ import annotations

import argparse
import array
import base64
import concurrent.futures
import copy
import functools
import hashlib
import http.server
import json
import logging
import math
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

# ============================================================================
# Настройки (можно переопределить через переменные окружения и CLI-флаги)
# ============================================================================
REPO_URL = os.environ.get("ALGEBRA_REPO_URL", "https://github.com/Maks-T/math-video-studio.git")
REPO_BRANCH = os.environ.get("ALGEBRA_REPO_BRANCH", "main")
BOOK_REPO_URL = os.environ.get("ALGEBRA_BOOK_REPO_URL", "https://github.com/Maks-T/pdf-book-splitter.git")
BUNDLED_WAV_REL = Path("public/assets/aistudio/Generated_Audio_December_06__2026_-_11_52AM_6834b124.wav")
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".aac"}

WORK_ROOT = Path(
    os.environ.get(
        "ALGEBRA_WORK_ROOT",
        "/kaggle/working" if Path("/kaggle/working").exists() else str(Path.cwd() / "kaggle_work"),
    )
)
REPO_DIR = Path(os.environ.get("ALGEBRA_REPO_DIR", str(WORK_ROOT / "math-video-studio")))

CONFIG: Dict[str, Any] = {
    "mode": os.environ.get("ALGEBRA_MODE", "single"),  # single | course
    "formats": os.environ.get("ALGEBRA_FORMATS", "desktop,mobile"),
    "lessons": os.environ.get("ALGEBRA_LESSONS", "1-13"),
    "skip_without_audio": os.environ.get("ALGEBRA_SKIP_WITHOUT_AUDIO", "0") == "1",
    "resume_from_input": os.environ.get("ALGEBRA_RESUME_FROM_INPUT", "1") != "0",
    "fetch_textbook_pdfs": os.environ.get("ALGEBRA_FETCH_TEXTBOOK_PDFS", "0") == "1",
    "zip_course": os.environ.get("ALGEBRA_ZIP_COURSE", "0") == "1",
    "dataset_hint": os.environ.get("ALGEBRA_DATASET_HINT", ""),
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "workers": os.environ.get("ALGEBRA_WORKERS", "auto"),
    "segment_seconds": int(os.environ.get("ALGEBRA_SEGMENT_SEC", "10")),
    "encoder_mode": os.environ.get("ALGEBRA_ENCODER", "auto"),  # auto | nvenc | cpu
    "nvenc_cq": 19,
    "x264_crf": 18,
    "x264_preset": "veryfast",
    "audio_bitrate": "192k",
    "frame_format": os.environ.get("ALGEBRA_FRAME_FORMAT", "png"),  # png | jpeg
    "jpeg_quality": 0.94,
    "burn_subtitles": False,
    "audio_mode_override": None,
    "batch_mode": os.environ.get("ALGEBRA_BATCH_MODE", "0") == "1",
    "max_retries": 3,
    "frame_timeout_ms": 15000,
    "min_free_gb": 1.2,
}


# ============================================================================
# 1. Клонирование / обновление репозитория Maks-T/math-video-studio (main)
# ============================================================================
def ensure_repo_cloned(repo_url: str = REPO_URL, branch: str = REPO_BRANCH, repo_dir: Path = REPO_DIR) -> Path:
    """Клонирует репозиторий или обновляет его до origin/<branch>."""
    script_repo = Path(__file__).resolve().parent.parent if "__file__" in globals() else None
    if script_repo and (script_repo / "package.json").exists() and (script_repo / "kaggle").exists():
        print(f"[OK] Используем текущий репозиторий: {script_repo}")
        return script_repo

    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    if (repo_dir / ".git").exists():
        print(f"[GIT] Обновляем {repo_dir} из {repo_url} ({branch})...")
        subprocess.check_call(["git", "-C", str(repo_dir), "fetch", "--depth", "1", "origin", branch])
        subprocess.check_call(["git", "-C", str(repo_dir), "checkout", branch])
        subprocess.check_call(["git", "-C", str(repo_dir), "reset", "--hard", f"origin/{branch}"])
    else:
        if repo_dir.exists():
            shutil.rmtree(repo_dir, ignore_errors=True)
        print(f"[GIT] Клонируем {repo_url} (ветка {branch}) -> {repo_dir}...")
        subprocess.check_call(["git", "clone", "--depth", "1", "--branch", branch, repo_url, str(repo_dir)])

    print(f"[OK] Репозиторий готов: {repo_dir}")
    return repo_dir


def maybe_fetch_textbook_pdfs(course_manifest: Dict[str, Any], output_dir: Path) -> None:
    """Опционально клонирует Maks-T/pdf-book-splitter и копирует PDF учебника/конспектов/СР к урокам."""
    if not CONFIG["fetch_textbook_pdfs"]:
        return
    book_repo = WORK_ROOT / "pdf-book-splitter"
    try:
        if not (book_repo / ".git").exists():
            print(f"[GIT] Клонируем материалы учебника: {BOOK_REPO_URL}...")
            subprocess.check_call(["git", "clone", "--depth", "1", "--branch", "main", BOOK_REPO_URL, str(book_repo)])
        materials_root = output_dir / "materials"
        copied = 0
        for lesson in course_manifest.get("lessons", []):
            sources = lesson.get("sources") or {}
            lesson_dir = materials_root / lesson["slug"]
            for key in ("textbookPdf", "conspectPdf", "controlPdf"):
                rel = sources.get(key)
                if not rel:
                    continue
                src = book_repo / rel
                if src.exists():
                    lesson_dir.mkdir(parents=True, exist_ok=True)
                    dst = lesson_dir / src.name
                    if not dst.exists():
                        shutil.copy2(src, dst)
                        copied += 1
        print(f"[OK] Материалы учебника скопированы ({copied} PDF-файлов) -> {materials_root}")
    except Exception as exc:
        print(f"[ВНИМАНИЕ] Не удалось скачать PDF учебника из {BOOK_REPO_URL}: {exc}")


# ============================================================================
# 2. Проверка среды и установка зависимостей
# ============================================================================
def run_cmd(cmd: List[str], timeout: int = 20) -> Tuple[int, str, str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    except Exception as exc:
        return -1, "", str(exc)


def check_internet(host: str = "github.com", port: int = 443, timeout: float = 3.0) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def detect_gpus() -> List[Dict[str, Any]]:
    rc, out, _ = run_cmd([
        "nvidia-smi",
        "--query-gpu=index,name,memory.total,driver_version",
        "--format=csv,noheader,nounits",
    ])
    if rc != 0 or not out:
        return []
    gpus: List[Dict[str, Any]] = []
    for line in out.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 4:
            gpus.append({
                "index": int(parts[0]),
                "name": parts[1],
                "memory_mb": int(float(parts[2])),
                "driver": parts[3],
            })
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

    WORK_ROOT.mkdir(parents=True, exist_ok=True)
    free_gb = shutil.disk_usage(WORK_ROOT).free / (1024 ** 3)
    gpus = detect_gpus()
    internet_ok = check_internet()

    ffmpeg_path = shutil.which("ffmpeg")
    codecs = {"h264_nvenc": False, "libx264": False, "aac": False}
    if ffmpeg_path:
        _, enc_out, _ = run_cmd(["ffmpeg", "-hide_banner", "-encoders"])
        for name in codecs:
            codecs[name] = name in enc_out

    report = {
        "python": platform.python_version(),
        "cpu_count": cpu_count,
        "ram_gb": round(ram_gb, 1),
        "free_disk_gb": round(free_gb, 2),
        "gpus": gpus,
        "ffmpeg": bool(ffmpeg_path),
        "codecs": codecs,
        "internet": internet_ok,
    }
    print(
        f"[ENV] Python {report['python']} | CPU: {cpu_count} | RAM: {report['ram_gb']} ГБ | "
        f"Диск: {report['free_disk_gb']} ГБ | GPU: {len(gpus)} | Internet: {internet_ok}"
    )
    return report


def ensure_dependencies(env_report: Dict[str, Any]) -> None:
    internet_ok = env_report.get("internet", False)
    try:
        import playwright  # noqa: F401
        import tqdm  # noqa: F401
        from PIL import Image  # noqa: F401
        need_pip = False
    except ImportError:
        need_pip = True

    if need_pip:
        if not internet_ok:
            raise RuntimeError("Включите Internet On в настройках Kaggle Notebook для установки playwright, tqdm и pillow.")
        print("[SETUP] Устанавливаем playwright, tqdm, pillow...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "playwright", "tqdm", "pillow"])

    if not shutil.which("ffmpeg"):
        if not internet_ok:
            raise RuntimeError("ffmpeg не найден, а интернет выключен.")
        print("[SETUP] Устанавливаем ffmpeg...")
        subprocess.check_call(["apt-get", "update", "-qq"])
        subprocess.check_call(["apt-get", "install", "-y", "-qq", "ffmpeg"])

    from playwright.sync_api import sync_playwright

    def can_launch() -> bool:
        try:
            with sync_playwright() as p:
                b = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
                b.close()
            return True
        except Exception:
            return False

    if not can_launch():
        if not internet_ok:
            raise RuntimeError("Chromium для Playwright не установлен, а интернет выключен.")
        print("[SETUP] Скачиваем Chromium для Playwright...")
        subprocess.check_call([sys.executable, "-m", "playwright", "install", "chromium"])
        subprocess.run([sys.executable, "-m", "playwright", "install-deps", "chromium"], check=False)
        if not can_launch():
            raise RuntimeError("Не удалось запустить Chromium после установки.")
    print("[OK] Зависимости (Playwright, Chromium, tqdm, Pillow, ffmpeg) готовы.")


def ensure_render_dist(repo_dir: Path) -> Path:
    """Находит render-dist/ в /kaggle/input или в репозитории; при отсутствии собирает через npm run build:render."""
    candidates = [repo_dir / "render-dist"]
    kaggle_input = Path("/kaggle/input")
    if kaggle_input.exists():
        for p in kaggle_input.rglob("index.html"):
            if "render-dist" in p.parts:
                candidates.append(p.parent)

    for c in candidates:
        if (c / "index.html").exists():
            print(f"[OK] Найден render-dist: {c}")
            return c

    if not shutil.which("npm"):
        print("[SETUP] npm не найден — устанавливаем Node.js 20...")
        subprocess.check_call("curl -fsSL https://deb.nodesource.com/setup_20.x | bash -", shell=True)
        subprocess.check_call(["apt-get", "install", "-y", "-qq", "nodejs"])

    print("[BUILD] Собираем render-dist через npm install && npm run build:render...")
    subprocess.check_call(["npm", "install", "--no-audit", "--no-fund"], cwd=str(repo_dir))
    subprocess.check_call(["npm", "run", "build:render"], cwd=str(repo_dir))
    out_dir = repo_dir / "render-dist"
    if not (out_dir / "index.html").exists():
        raise FileNotFoundError("Сборка render-dist не создала render-dist/index.html.")
    return out_dir


# ============================================================================
# 3. Авто-поиск проектов, курсов и озвучки + синхронизация шагов по паузам
# ============================================================================
def parse_lesson_selection(spec: str, max_index: int) -> Set[int]:
    """Разбирает строку вида '1-13', '1-7', '1,3,13' или '1-5,10-13' в множество номеров уроков."""
    selected: Set[int] = set()
    cleaned = (spec or "").strip().lower()
    if not cleaned or cleaned == "all":
        return set(range(1, max_index + 1))
    for part in cleaned.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a_str, b_str = part.split("-", 1)
            try:
                a = max(1, int(a_str.strip()))
                b = min(max_index, int(b_str.strip()))
                if a <= b:
                    selected.update(range(a, b + 1))
            except ValueError:
                continue
        else:
            try:
                val = int(part)
                if 1 <= val <= max_index:
                    selected.add(val)
            except ValueError:
                continue
    return selected or set(range(1, max_index + 1))


def parse_formats(spec: str) -> List[str]:
    raw = [p.strip().lower() for p in (spec or "desktop,mobile").split(",") if p.strip()]
    out: List[str] = []
    for item in raw:
        if item in ("desktop", "16:9", "16x9", "desktop-16x9") and "desktop" not in out:
            out.append("desktop")
        elif item in ("mobile", "9:16", "9x16", "mobile-9x16", "phone") and "mobile" not in out:
            out.append("mobile")
    return out or ["desktop", "mobile"]


def resolve_project_bundle(repo_dir: Path) -> Path:
    """Ищет одиночный project-bundle в /kaggle/input/* или использует kaggle/default-bundle."""
    kaggle_input = Path("/kaggle/input")
    hint = CONFIG["dataset_hint"]

    if kaggle_input.exists():
        for p in kaggle_input.rglob("project.json"):
            if hint and hint not in str(p):
                continue
            print(f"[OK] Используем project-bundle из Kaggle Input: {p.parent}")
            return p.parent

        for zp in kaggle_input.rglob("project-bundle*.zip"):
            if hint and hint not in str(zp):
                continue
            target = WORK_ROOT / "unpacked_bundle"
            target.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zp, "r") as zf:
                zf.extractall(target)
            for pj in target.rglob("project.json"):
                print(f"[OK] Распакован project-bundle из {zp.name}: {pj.parent}")
                return pj.parent

    default_bundle = repo_dir / "kaggle" / "default-bundle"
    if (default_bundle / "project.json").exists():
        prepared = WORK_ROOT / "active_bundle"
        if prepared.exists():
            shutil.rmtree(prepared, ignore_errors=True)
        shutil.copytree(default_bundle, prepared)

        audio_map_path = prepared / "audio-map.json"
        if audio_map_path.exists():
            audio_map = json.loads(audio_map_path.read_text(encoding="utf-8"))
            repo_wav = repo_dir / BUNDLED_WAV_REL
            if repo_wav.exists() and audio_map.get("mode") == "single":
                audio_dir = prepared / "audio"
                audio_dir.mkdir(parents=True, exist_ok=True)
                target_wav = audio_dir / repo_wav.name
                shutil.copy2(repo_wav, target_wav)
                audio_map["singleFile"] = f"audio/{repo_wav.name}"
                audio_map_path.write_text(json.dumps(audio_map, ensure_ascii=False, indent=2), encoding="utf-8")

        print(f"[OK] Используем встроенный проект + озвучку из репозитория: {prepared}")
        return prepared

    raise FileNotFoundError("Не найден project-bundle/project.json ни в /kaggle/input/, ни в kaggle/default-bundle/.")


def resolve_course_bundle(repo_dir: Path) -> Tuple[Path, Dict[str, Any]]:
    """
    Ищет course.json (или course-bundle*.zip) в /kaggle/input/*;
    при отсутствии использует встроенный kaggle/default-course/course.json из репозитория.
    """
    kaggle_input = Path("/kaggle/input")
    hint = CONFIG["dataset_hint"]

    if kaggle_input.exists():
        for p in kaggle_input.rglob("course.json"):
            if hint and hint not in str(p):
                continue
            print(f"[OK] Используем course.json из Kaggle Input: {p}")
            return p.parent, json.loads(p.read_text(encoding="utf-8"))

        for zp in kaggle_input.rglob("course-bundle*.zip"):
            if hint and hint not in str(zp):
                continue
            target = WORK_ROOT / "unpacked_course"
            target.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zp, "r") as zf:
                zf.extractall(target)
            for cj in target.rglob("course.json"):
                print(f"[OK] Распакован пакет курса из {zp.name}: {cj}")
                return cj.parent, json.loads(cj.read_text(encoding="utf-8"))

    default_course = repo_dir / "kaggle" / "default-course"
    if (default_course / "course.json").exists():
        print(f"[OK] Используем встроенный полный курс из репозитория: {default_course / 'course.json'}")
        return default_course, json.loads((default_course / "course.json").read_text(encoding="utf-8"))

    raise FileNotFoundError(
        "Не найден course.json ни в /kaggle/input/, ни в kaggle/default-course/course.json."
    )


def collect_audio_candidates(course_bundle_dir: Path, repo_dir: Path) -> List[Path]:
    """Собирает все пользовательские аудиофайлы из /kaggle/input/** и папок аудио в репозитории."""
    roots = [
        Path("/kaggle/input"),
        course_bundle_dir / "audio",
        repo_dir / "public" / "assets" / "course-audio",
        repo_dir / "course-audio",
        repo_dir / "kaggle" / "default-course" / "audio",
        repo_dir / "audio",
    ]
    found: List[Path] = []
    seen: Set[Path] = set()
    for root in roots:
        if not root.exists():
            continue
        for p in sorted(root.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in AUDIO_EXTS:
                continue
            if "tmp" in p.parts:
                continue
            resolved = p.resolve()
            if resolved not in seen:
                seen.add(resolved)
                found.append(p)
    return found


def find_lesson_audio(
    lesson: Dict[str, Any],
    candidates: List[Path],
    repo_dir: Path,
) -> Tuple[Optional[Path], bool]:
    """
    Находит аудиофайл для урока по точному slug (например 03-minus-pered-skobkoy.wav)
    или по номеру урока (03.mp3, 03-*.wav, 3_*.m4a).
    Возвращает (path, use_prebaked_markers).
    """
    slug = str(lesson["slug"]).lower()
    idx = int(lesson["index"])
    num2 = f"{idx:02d}"

    # 1. Точное совпадение по slug
    for p in candidates:
        if p.stem.lower() == slug:
            return p, bool(lesson.get("hasBundledAudio") and p.stem.lower() == slug and "course-bundle" in str(p))

    # 2. Совпадение по числовому префиксу (01-..., 01_..., 01.wav, 1-..., 1.mp3)
    prefix_re = re.compile(rf"^(?:0?{idx})(?:$|[-_.\s])", re.IGNORECASE)
    for p in candidates:
        if prefix_re.match(p.stem.lower()):
            # Не путаем 01 с 10/11/12/13 (regex уже гарантирует разделитель или конец строки)
            return p, False

    # 3. Встроенная озвучка 5:12 для 13-го обзорного урока
    if lesson.get("hasBundledAudio"):
        repo_wav = repo_dir / BUNDLED_WAV_REL
        if repo_wav.exists():
            return repo_wav, True

    return None, False


def probe_audio_duration(audio_path: Path) -> float:
    raw = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(audio_path),
        ],
        text=True,
    ).strip()
    return max(0.5, float(raw))


def detect_silence_midpoints_ffmpeg(audio_path: Path, frame_ms: int = 50, min_silence_sec: float = 0.24) -> Tuple[float, List[float]]:
    """
    Декодирует аудио (wav/mp3/m4a/ogg/flac) в 16кГц моно PCM через ffmpeg pipe
    и находит середины пауз тишины без внешних библиотек.
    """
    sample_rate = 16000
    duration_sec = probe_audio_duration(audio_path)
    proc = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", str(audio_path),
            "-ac", "1", "-ar", str(sample_rate), "-f", "s16le", "-",
        ],
        capture_output=True,
    )
    if proc.returncode != 0 or not proc.stdout:
        return duration_sec, []

    samples = array.array("h")
    samples.frombytes(proc.stdout[: len(proc.stdout) - (len(proc.stdout) % 2)])
    if not samples:
        return duration_sec, []

    hop = max(1, int(sample_rate * frame_ms / 1000))
    rms_values: List[float] = []
    peak_rms = 1.0
    for i in range(0, len(samples), hop):
        chunk = samples[i : i + hop]
        if not chunk:
            continue
        mean_sq = sum(s * s for s in chunk) / len(chunk)
        rms = math.sqrt(mean_sq)
        rms_values.append(rms)
        if rms > peak_rms:
            peak_rms = rms

    threshold = max(180.0, peak_rms * 0.045)
    min_frames = max(2, int(round(min_silence_sec * 1000 / frame_ms)))
    midpoints: List[float] = []
    run_start: Optional[int] = None

    for idx, rms in enumerate(rms_values):
        if rms < threshold:
            if run_start is None:
                run_start = idx
        else:
            if run_start is not None and (idx - run_start) >= min_frames:
                mid_idx = (run_start + idx) / 2.0
                t_sec = round(mid_idx * frame_ms / 1000.0, 2)
                if 0.8 < t_sec < duration_sec - 0.8:
                    midpoints.append(t_sec)
            run_start = None

    return duration_sec, midpoints


def compute_synced_markers(steps: List[Dict[str, Any]], audio_path: Path, existing_markers: List[Dict[str, Any]], use_prebaked: bool) -> Tuple[float, List[Dict[str, Any]]]:
    """
    Возвращает (duration_sec, markers[{stepId, timeSec}]) для всех шагов урока.
    Если use_prebaked=True и количество маркеров совпадает — сохраняет точные ручные маркеры.
    Иначе выравнивает пропорциональные границы по ближайшим паузам речи.
    """
    duration_sec = probe_audio_duration(audio_path)
    step_ids = [str(s["id"]) for s in steps]
    if use_prebaked and len(existing_markers) == len(step_ids):
        if all(existing_markers[i].get("stepId") == step_ids[i] for i in range(len(step_ids))):
            return round(duration_sec, 3), existing_markers

    duration_sec, pauses = detect_silence_midpoints_ffmpeg(audio_path)
    weights = [max(1.2, float(s.get("customDurationSec") or s.get("durationSec") or 4.0)) for s in steps]
    total_w = sum(weights) or 1.0

    markers: List[Dict[str, Any]] = [{"stepId": step_ids[0], "timeSec": 0.0}]
    cum_w = 0.0
    prev_t = 0.0
    used_pauses: Set[int] = set()

    for i in range(1, len(step_ids)):
        cum_w += weights[i - 1]
        target_t = duration_sec * (cum_w / total_w)
        remaining_steps = len(step_ids) - i
        min_allowed = prev_t + 1.05
        max_allowed = max(min_allowed, duration_sec - remaining_steps * 1.05)

        step_span = duration_sec * (weights[i - 1] / total_w)
        search_window = max(1.2, step_span * 0.42)

        best_t = min(max(target_t, min_allowed), max_allowed)
        best_dist = search_window + 1.0
        best_p_idx: Optional[int] = None
        for p_idx, pt in enumerate(pauses):
            if p_idx in used_pauses:
                continue
            if pt < min_allowed or pt > max_allowed:
                continue
            dist = abs(pt - target_t)
            if dist < best_dist:
                best_dist = dist
                best_t = pt
                best_p_idx = p_idx

        if best_p_idx is not None:
            used_pauses.add(best_p_idx)
        best_t = round(best_t, 2)
        markers.append({"stepId": step_ids[i], "timeSec": best_t})
        prev_t = best_t

    return round(duration_sec, 3), markers


def format_srt_time(sec: float) -> str:
    total_ms = max(0, int(round(sec * 1000)))
    h = total_ms // 3_600_000
    m = (total_ms % 3_600_000) // 60_000
    s = (total_ms % 60_000) // 1000
    ms = total_ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_synced_srt(steps: List[Dict[str, Any]], markers: List[Dict[str, Any]], total_dur: float) -> str:
    """Пересчитывает .srt субтитры под реальные маркеры аудиофайла."""
    lines: List[str] = []
    idx = 1
    for i, step in enumerate(steps):
        start_s = float(markers[i]["timeSec"]) if i < len(markers) else 0.0
        end_s = float(markers[i + 1]["timeSec"]) if i + 1 < len(markers) else total_dur
        text = str(step.get("narration") or "").strip()
        if not text:
            continue
        lines.append(f"{idx}\n{format_srt_time(start_s)} --> {format_srt_time(max(start_s + 0.5, end_s))}\n{text}\n")
        idx += 1
    return "\n".join(lines)


def apply_audio_sync_to_project_json(
    project_obj: Dict[str, Any],
    audio_path: Optional[Path],
    duration_sec: Optional[float],
    markers: Optional[List[Dict[str, Any]]],
) -> Dict[str, Any]:
    """Применяет синхронизированное аудио (или режим субтитров) к копии project.json."""
    proj = copy.deepcopy(project_obj)
    fps = int(proj.get("exportSettings", {}).get("fps", 30))
    if audio_path and duration_sec and markers:
        audio = proj.setdefault("audio", {})
        audio["mode"] = "single"
        audio["singleFileName"] = audio_path.name
        audio["singleDurationSec"] = duration_sec
        audio["markers"] = markers
        audio["offsetSec"] = 0
        meta = proj.setdefault("_meta", {})
        meta["durationSec"] = duration_sec
        meta["totalFrames"] = max(1, int(round(duration_sec * fps)))
    return proj


# ============================================================================
# 4. Рендер сегментов (Playwright -> ffmpeg pipe) и сведение звука
# ============================================================================
def auto_worker_count(ram_gb: float, cpu_count: int) -> int:
    by_cpu = max(1, cpu_count - 1)
    by_ram = max(1, int((ram_gb - 2.0) // 1.0)) if ram_gb > 3 else 2
    return max(1, min(by_cpu, by_ram, 8))


def build_video_codec_args(
    encoder: str,
    nvenc_cq: int = 19,
    x264_crf: int = 18,
    x264_preset: str = "veryfast",
    gpu_index: Optional[int] = None,
) -> List[str]:
    if encoder == "h264_nvenc":
        args = ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", str(nvenc_cq), "-b:v", "0"]
        if gpu_index is not None:
            args += ["-gpu", str(gpu_index)]
        return args
    return ["-c:v", "libx264", "-preset", x264_preset, "-crf", str(x264_crf)]


def benchmark_encoders(width: int, height: int, fps: int, has_nvenc: bool) -> Tuple[str, Dict[str, float]]:
    timings: Dict[str, float] = {}
    candidates = ["h264_nvenc", "libx264"] if has_nvenc else ["libx264"]
    for enc in candidates:
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"testsrc2=size={width}x{height}:rate={fps}:duration=4",
            *build_video_codec_args(enc),
            "-pix_fmt", "yuv420p", "-f", "null", "-",
        ]
        t0 = time.perf_counter()
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode == 0:
            timings[enc] = round(time.perf_counter() - t0, 3)
    if not timings:
        return "libx264", {}
    best = min(timings, key=timings.get)  # type: ignore[arg-type]
    return best, timings


@dataclass
class SegmentTask:
    seg_index: int
    start_frame: int
    end_frame: int
    url: str
    project_json_path: str
    out_mp4_path: str
    done_json_path: str
    width: int
    height: int
    fps: int
    encoder: str
    nvenc_cq: int
    x264_crf: int
    x264_preset: str
    gpu_index: Optional[int]
    frame_format: str
    jpeg_quality: float
    max_retries: int
    frame_timeout_ms: int
    log_path: str


def render_segment_worker(task: SegmentTask) -> Dict[str, Any]:
    from playwright.sync_api import sync_playwright

    out_mp4 = Path(task.out_mp4_path)
    done_json = Path(task.done_json_path)

    if done_json.exists() and out_mp4.exists() and out_mp4.stat().st_size > 1024:
        meta = json.loads(done_json.read_text(encoding="utf-8"))
        return {"seg_index": task.seg_index, "skipped": True, "frames": task.end_frame - task.start_frame, "meta": meta}

    project_text = Path(task.project_json_path).read_text(encoding="utf-8")
    last_err: Optional[Exception] = None

    for attempt in range(1, task.max_retries + 1):
        t0 = time.perf_counter()
        tmp_mp4 = out_mp4.with_suffix(".tmp.mp4")
        img_codec = "mjpeg" if task.frame_format == "jpeg" else "png"

        ffmpeg_cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "image2pipe", "-vcodec", img_codec, "-r", str(task.fps), "-i", "-",
            *build_video_codec_args(task.encoder, task.nvenc_cq, task.x264_crf, task.x264_preset, task.gpu_index),
            "-pix_fmt", "yuv420p", "-r", str(task.fps), "-movflags", "+faststart", str(tmp_mp4),
        ]

        env = os.environ.copy()
        if task.gpu_index is not None and task.encoder == "h264_nvenc":
            env["CUDA_VISIBLE_DEVICES"] = str(task.gpu_index)

        proc: Optional[subprocess.Popen[bytes]] = None
        try:
            proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
            assert proc.stdin is not None

            with sync_playwright() as p:
                browser = p.chromium.launch(
                    headless=True,
                    args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu-sandbox"],
                )
                page = browser.new_page(viewport={"width": task.width, "height": task.height}, device_scale_factor=1)
                page.set_default_timeout(task.frame_timeout_ms)
                page.goto(task.url, wait_until="networkidle")
                page.wait_for_function("() => window.__renderReady === true", timeout=task.frame_timeout_ms)
                page.evaluate("(raw) => window.__render.loadProject(raw)", project_text)

                for frame_idx in range(task.start_frame, task.end_frame):
                    b64: str = page.evaluate(
                        "([idx, fmt, q]) => window.__render.getFrameBlob(idx, fmt, q)",
                        [frame_idx, task.frame_format, task.jpeg_quality],
                    )
                    proc.stdin.write(base64.b64decode(b64))

                browser.close()

            proc.stdin.close()
            stderr_bytes = proc.stderr.read() if proc.stderr else b""
            rc = proc.wait(timeout=120)
            if rc != 0:
                raise RuntimeError(f"ffmpeg exited {rc}: {stderr_bytes.decode('utf-8', errors='ignore')}")

            tmp_mp4.replace(out_mp4)
            elapsed = round(time.perf_counter() - t0, 3)
            done_payload = {
                "seg_index": task.seg_index,
                "start_frame": task.start_frame,
                "end_frame": task.end_frame,
                "frames": task.end_frame - task.start_frame,
                "encoder": task.encoder,
                "elapsed_sec": elapsed,
            }
            done_json.write_text(json.dumps(done_payload, indent=2), encoding="utf-8")
            return {"seg_index": task.seg_index, "skipped": False, "frames": done_payload["frames"], "meta": done_payload}

        except Exception as exc:
            last_err = exc
            if proc and proc.poll() is None:
                proc.kill()
            if tmp_mp4.exists():
                tmp_mp4.unlink(missing_ok=True)
            time.sleep(1.5)

    raise RuntimeError(f"Segment {task.seg_index} failed after {task.max_retries} attempts: {last_err}")


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        return


def start_static_server(directory: Path) -> Tuple[http.server.ThreadingHTTPServer, str]:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    handler = functools.partial(_QuietHandler, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/index.html?render=1"
    with urllib.request.urlopen(url, timeout=5) as resp:
        assert resp.status == 200
    return server, url


def render_single_video_pipeline(
    *,
    job_id: str,
    project_json_path: Path,
    render_url: str,
    width: int,
    height: int,
    fps: int,
    workers: int,
    encoder: str,
    gpus: List[Dict[str, Any]],
    out_mp4: Path,
    audio_file: Optional[Path] = None,
    bundle_dir: Optional[Path] = None,
    cleanup_tmp: bool = True,
) -> Dict[str, Any]:
    """Универсальный рендер 1 MP4 (сегменты -> склейка -> сведение звука -> ffprobe QC)."""
    from playwright.sync_api import sync_playwright
    from tqdm.auto import tqdm

    t0 = time.perf_counter()
    free_gb = shutil.disk_usage(WORK_ROOT).free / (1024 ** 3)
    if free_gb < CONFIG["min_free_gb"]:
        raise RuntimeError(f"Недостаточно места на диске ({free_gb:.2f} ГБ < {CONFIG['min_free_gb']} ГБ).")

    project_text = project_json_path.read_text(encoding="utf-8")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": width, "height": height})
        page.goto(render_url, wait_until="networkidle")
        page.wait_for_function("() => window.__renderReady === true", timeout=20000)
        render_meta = page.evaluate("(raw) => window.__render.loadProject(raw)", project_text)
        browser.close()

    total_frames = int(render_meta["totalFrames"])
    duration_sec = float(render_meta["durationSec"])
    tmp_dir = WORK_ROOT / "tmp" / job_id
    tmp_dir.mkdir(parents=True, exist_ok=True)
    log_path = WORK_ROOT / "render.log"

    seg_frames = max(fps * 2, int(CONFIG["segment_seconds"] * fps))
    tasks: List[SegmentTask] = []
    seg_files: List[Path] = []

    for seg_idx, start in enumerate(range(0, total_frames, seg_frames)):
        end = min(total_frames, start + seg_frames)
        seg_mp4 = tmp_dir / f"seg_{seg_idx:04d}.mp4"
        done_json = tmp_dir / f"seg_{seg_idx:04d}.done.json"
        gpu_id = (
            gpus[seg_idx % len(gpus)]["index"]
            if (encoder == "h264_nvenc" and len(gpus) > 1)
            else (gpus[0]["index"] if gpus and encoder == "h264_nvenc" else None)
        )
        tasks.append(
            SegmentTask(
                seg_index=seg_idx,
                start_frame=start,
                end_frame=end,
                url=render_url,
                project_json_path=str(project_json_path),
                out_mp4_path=str(seg_mp4),
                done_json_path=str(done_json),
                width=width,
                height=height,
                fps=fps,
                encoder=encoder,
                nvenc_cq=CONFIG["nvenc_cq"],
                x264_crf=CONFIG["x264_crf"],
                x264_preset=CONFIG["x264_preset"],
                gpu_index=gpu_id,
                frame_format=CONFIG["frame_format"],
                jpeg_quality=CONFIG["jpeg_quality"],
                max_retries=CONFIG["max_retries"],
                frame_timeout_ms=CONFIG["frame_timeout_ms"],
                log_path=str(log_path),
            )
        )
        seg_files.append(seg_mp4)

    print(f"[RENDER] {job_id} | {width}x{height}@{fps} | {total_frames} кадров ({duration_sec:.1f} с) | {workers} воркеров")
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(render_segment_worker, t): t for t in tasks}
        with tqdm(total=total_frames, unit="кадр", desc=f"Рендер {job_id}") as bar:
            for fut in concurrent.futures.as_completed(futures):
                res = fut.result()
                bar.update(res["frames"])

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    if bundle_dir is not None:
        mux_res = concat_and_mux(job_id, seg_files, bundle_dir, duration_sec, out_mp4, encoder)
    else:
        mux_res = concat_and_mux_direct(job_id, seg_files, audio_file, duration_sec, out_mp4)

    probe_raw = subprocess.check_output(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(out_mp4)],
        text=True,
    )
    probe = json.loads(probe_raw)
    streams = probe.get("streams", [])
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), {})
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    v_dur = float(v_stream.get("duration") or probe.get("format", {}).get("duration") or duration_sec)
    a_dur = float(a_stream.get("duration")) if a_stream and a_stream.get("duration") else None
    av_diff = round(abs(v_dur - a_dur), 3) if a_dur is not None else 0.0

    if cleanup_tmp:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    return {
        "job_id": job_id,
        "output_path": str(out_mp4),
        "width": int(v_stream.get("width") or width),
        "height": int(v_stream.get("height") or height),
        "fps": fps,
        "total_frames": total_frames,
        "duration_sec": round(v_dur, 2),
        "has_audio": bool(mux_res["has_audio"]),
        "audio_file": audio_file.name if audio_file else None,
        "av_sync_diff_sec": av_diff,
        "size_mb": round(out_mp4.stat().st_size / (1024 * 1024), 2),
        "encoder": encoder,
        "elapsed_sec": round(time.perf_counter() - t0, 2),
    }


def concat_and_mux_direct(
    job_id: str,
    segment_files: List[Path],
    audio_file: Optional[Path],
    duration_sec: float,
    out_video_path: Path,
) -> Dict[str, Any]:
    """Склейка сегментов (-c copy) и сведение с одним аудиофайлом (для режима курса)."""
    tmp_dir = WORK_ROOT / "tmp" / job_id
    concat_list = tmp_dir / "concat.txt"
    concat_list.write_text("\n".join(f"file '{p.as_posix()}'" for p in segment_files), encoding="utf-8")

    raw_video = tmp_dir / "video_no_audio.mp4"
    subprocess.check_call([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", str(concat_list),
        "-c", "copy", "-movflags", "+faststart", str(raw_video),
    ])

    mixed_audio: Optional[Path] = None
    if audio_file and audio_file.exists() and CONFIG["audio_mode_override"] != "silent":
        voice_wav = tmp_dir / "voice_mix.wav"
        subprocess.check_call([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(audio_file),
            "-af", f"apad=whole_dur={duration_sec:.3f}",
            "-t", f"{duration_sec:.3f}",
            "-ar", "48000", "-ac", "2",
            str(voice_wav),
        ])
        mixed_audio = voice_wav

    tmp_out = out_video_path.with_suffix(".tmp.mp4")
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(raw_video)]
    if mixed_audio and mixed_audio.exists():
        cmd += ["-i", str(mixed_audio), "-c:v", "copy", "-c:a", "aac", "-b:a", CONFIG["audio_bitrate"], "-shortest"]
    else:
        cmd += ["-c:v", "copy", "-an"]
    cmd += ["-movflags", "+faststart", str(tmp_out)]
    subprocess.check_call(cmd)
    tmp_out.replace(out_video_path)
    return {"has_audio": bool(mixed_audio)}


def concat_and_mux(
    project_slug: str,
    segment_files: List[Path],
    bundle_dir: Path,
    duration_sec: float,
    out_video_path: Path,
    encoder: str,
) -> Dict[str, Any]:
    tmp_dir = WORK_ROOT / "tmp" / project_slug
    concat_list = tmp_dir / "concat.txt"
    concat_list.write_text("\n".join(f"file '{p.as_posix()}'" for p in segment_files), encoding="utf-8")

    raw_video = tmp_dir / "video_no_audio.mp4"
    subprocess.check_call([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", str(concat_list),
        "-c", "copy", "-movflags", "+faststart", str(raw_video),
    ])

    audio_map_path = bundle_dir / "audio-map.json"
    audio_map = json.loads(audio_map_path.read_text(encoding="utf-8")) if audio_map_path.exists() else {"mode": "none"}
    if CONFIG["audio_mode_override"] == "silent":
        audio_map = {"mode": "none"}

    mixed_audio: Optional[Path] = None
    mode = audio_map.get("mode", "none")
    offset_sec = float(audio_map.get("offsetSec", 0.0))
    voice_wav = tmp_dir / "voice_mix.wav"

    if mode == "single" and audio_map.get("singleFile"):
        src = bundle_dir / audio_map["singleFile"]
        if src.exists():
            delay_ms = max(0, int(offset_sec * 1000))
            af = (
                f"adelay={delay_ms}|{delay_ms},apad=whole_dur={duration_sec:.3f}"
                if offset_sec >= 0
                else f"atrim=start={abs(offset_sec):.3f},asetpts=PTS-STARTPTS,apad=whole_dur={duration_sec:.3f}"
            )
            subprocess.check_call([
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(src), "-af", af, "-t", f"{duration_sec:.3f}", "-ar", "48000", "-ac", "2", str(voice_wav),
            ])
            mixed_audio = voice_wav

    elif mode == "per_step" and audio_map.get("steps"):
        inputs: List[str] = []
        filter_parts: List[str] = []
        labels: List[str] = []
        for idx, item in enumerate(audio_map["steps"]):
            f_path = bundle_dir / item["file"]
            if not f_path.exists():
                continue
            inputs += ["-i", str(f_path)]
            delay_ms = max(0, int((float(item["startSec"]) + offset_sec) * 1000))
            lbl = f"a{idx}"
            filter_parts.append(f"[{len(labels)}:a]adelay={delay_ms}|{delay_ms}[{lbl}]")
            labels.append(f"[{lbl}]")
        if labels:
            fc = ";".join(filter_parts) + f";{''.join(labels)}amix=inputs={len(labels)}:normalize=0,apad=whole_dur={duration_sec:.3f}[vout]"
            subprocess.check_call([
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                *inputs, "-filter_complex", fc, "-map", "[vout]", "-t", f"{duration_sec:.3f}", "-ar", "48000", "-ac", "2", str(voice_wav),
            ])
            mixed_audio = voice_wav

    bgm_rel = audio_map.get("bgmFile")
    if bgm_rel and (bundle_dir / bgm_rel).exists():
        bgm_src = bundle_dir / bgm_rel
        bgm_vol = float(audio_map.get("bgmVolume", 0.2))
        final_wav = tmp_dir / "final_audio.wav"
        if mixed_audio and mixed_audio.exists():
            fc = (
                f"[1:a]volume={bgm_vol:.2f}[bgm];"
                "[0:a]asplit=2[voice][sc];"
                "[bgm][sc]sidechaincompress=threshold=0.03:ratio=6:attack=30:release=250[ducked];"
                "[voice][ducked]amix=inputs=2:duration=first:normalize=0[out]"
            )
            subprocess.check_call([
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(mixed_audio), "-stream_loop", "-1", "-i", str(bgm_src),
                "-filter_complex", fc, "-map", "[out]", "-t", f"{duration_sec:.3f}", "-ar", "48000", "-ac", "2", str(final_wav),
            ])
        else:
            subprocess.check_call([
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-stream_loop", "-1", "-i", str(bgm_src), "-af", f"volume={bgm_vol:.2f}",
                "-t", f"{duration_sec:.3f}", "-ar", "48000", "-ac", "2", str(final_wav),
            ])
        mixed_audio = final_wav

    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(raw_video)]
    if mixed_audio and mixed_audio.exists():
        cmd += ["-i", str(mixed_audio)]

    srt_path = bundle_dir / "subtitles.srt"
    if CONFIG["burn_subtitles"] and srt_path.exists():
        cmd += [
            "-vf", f"subtitles='{srt_path.as_posix()}'",
            *build_video_codec_args(encoder, CONFIG["nvenc_cq"], CONFIG["x264_crf"], CONFIG["x264_preset"]),
            "-pix_fmt", "yuv420p",
        ]
    else:
        cmd += ["-c:v", "copy"]

    if mixed_audio and mixed_audio.exists():
        cmd += ["-c:a", "aac", "-b:a", CONFIG["audio_bitrate"], "-shortest"]
    else:
        cmd += ["-an"]

    cmd += ["-movflags", "+faststart", str(out_video_path)]
    subprocess.check_call(cmd)
    return {"has_audio": bool(mixed_audio)}


# ============================================================================
# 5. Режим полного курса (--mode course): 13 уроков × (desktop-16x9 + mobile-9x16)
# ============================================================================
def preseed_resume_from_kaggle_input(output_dir: Path) -> int:
    """Подхватывает уже отрендеренные MP4 и .done.json из прошлого Output Dataset в /kaggle/input/**."""
    if not CONFIG["resume_from_input"]:
        return 0
    kaggle_input = Path("/kaggle/input")
    if not kaggle_input.exists():
        return 0
    restored = 0
    for folder_name in ("desktop-16x9", "mobile-9x16"):
        dst_dir = output_dir / folder_name
        dst_dir.mkdir(parents=True, exist_ok=True)
        for src_dir in kaggle_input.rglob(folder_name):
            if not src_dir.is_dir():
                continue
            for done_file in src_dir.glob("*.done.json"):
                slug = done_file.name[: -len(".done.json")]
                mp4_file = src_dir / f"{slug}.mp4"
                dst_mp4 = dst_dir / f"{slug}.mp4"
                dst_done = dst_dir / done_file.name
                if mp4_file.exists() and mp4_file.stat().st_size > 10240 and not dst_done.exists():
                    shutil.copy2(mp4_file, dst_mp4)
                    shutil.copy2(done_file, dst_done)
                    restored += 1
    if restored:
        print(f"[RESUME] Восстановлено готовых видео из /kaggle/input: {restored}")
    return restored


def run_course_mode(
    *,
    repo_dir: Path,
    env_report: Dict[str, Any],
    render_url: str,
    workers: int,
    encoder: str,
) -> None:
    t_course0 = time.perf_counter()
    course_bundle_dir, manifest = resolve_course_bundle(repo_dir)
    all_lessons = manifest.get("lessons", [])
    selected_indices = parse_lesson_selection(CONFIG["lessons"], len(all_lessons))
    target_formats = parse_formats(CONFIG["formats"])
    audio_candidates = collect_audio_candidates(course_bundle_dir, repo_dir)

    output_dir = WORK_ROOT / "course-output"
    desktop_dir = output_dir / "desktop-16x9"
    mobile_dir = output_dir / "mobile-9x16"
    subtitles_dir = output_dir / "subtitles"
    scripts_dir = output_dir / "scripts"
    chapters_dir = output_dir / "chapters"
    for d in (desktop_dir, mobile_dir, subtitles_dir, scripts_dir, chapters_dir):
        d.mkdir(parents=True, exist_ok=True)

    # A previous dataset can contain videos made with different animation code.
    renderer = hashlib.sha256((ensure_render_dist(repo_dir) / "index.html").read_bytes()).hexdigest()
    preseed_resume_from_kaggle_input(output_dir)
    maybe_fetch_textbook_pdfs(manifest, output_dir)

    print(
        f"\n=== ПОЛНЫЙ КУРС: {len(selected_indices)} из {len(all_lessons)} уроков | "
        f"Форматы: {', '.join(target_formats)} | Найдено аудиофайлов: {len(audio_candidates)} ==="
    )

    manifest_out_path = output_dir / "course-manifest.json"
    summary_records: List[Dict[str, Any]] = []
    gpus = env_report.get("gpus", [])

    def save_progress_manifest() -> None:
        payload = {
            "courseTitle": manifest.get("courseTitle"),
            "bookRepoUrl": manifest.get("bookRepoUrl", BOOK_REPO_URL),
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "formats": target_formats,
            "lessonsFilter": CONFIG["lessons"],
            "completedVideos": sum(1 for r in summary_records if r.get("status") in ("done", "resumed")),
            "totalElapsedSec": round(time.perf_counter() - t_course0, 2),
            "videos": summary_records,
        }
        manifest_out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    for lesson in all_lessons:
        idx = int(lesson["index"])
        if idx not in selected_indices:
            continue

        slug = str(lesson["slug"])
        audio_path, use_prebaked = find_lesson_audio(lesson, audio_candidates, repo_dir)

        if audio_path is None and CONFIG["skip_without_audio"]:
            print(f"[SKIP] {slug}: аудиофайл не найден (ALGEBRA_SKIP_WITHOUT_AUDIO=1).")
            for fmt in target_formats:
                summary_records.append({"lessonIndex": idx, "slug": slug, "format": fmt, "status": "skipped_no_audio"})
            save_progress_manifest()
            continue

        # Вычисляем общие синхронизированные маркеры ОДИН раз для обеих версий (16:9 и 9:16)
        desktop_proj_raw = lesson["desktopProject"]
        synced_dur: Optional[float] = None
        synced_markers: Optional[List[Dict[str, Any]]] = None
        if audio_path is not None:
            existing_markers = desktop_proj_raw.get("audio", {}).get("markers") or []
            synced_dur, synced_markers = compute_synced_markers(
                desktop_proj_raw["steps"], audio_path, existing_markers, use_prebaked
            )
            print(f"[AUDIO] {slug} -> {audio_path.name} ({synced_dur:.2f} с, {len(synced_markers)} маркеров)")
        else:
            print(f"[AUDIO] {slug} -> без аудио (рендер с субтитрами по расчётному таймингу)")

        # Сохраняем тексты, субтитры и главы
        (scripts_dir / f"{slug}.txt").write_text(str(lesson.get("narrationTxt", "")), encoding="utf-8")
        (chapters_dir / f"{slug}-chapters.txt").write_text(str(lesson.get("chaptersTxt", "")), encoding="utf-8")
        if audio_path and synced_dur and synced_markers:
            srt_text = build_synced_srt(desktop_proj_raw["steps"], synced_markers, synced_dur)
        else:
            srt_text = str(lesson.get("subtitlesSrt", ""))
        (subtitles_dir / f"{slug}.srt").write_text(srt_text, encoding="utf-8")

        for fmt in target_formats:
            is_mobile = fmt == "mobile"
            out_dir = mobile_dir if is_mobile else desktop_dir
            out_mp4 = out_dir / f"{slug}.mp4"
            done_json = out_dir / f"{slug}.done.json"

            base_proj = lesson["mobileProject"] if is_mobile else lesson["desktopProject"]
            synced_proj = apply_audio_sync_to_project_json(base_proj, audio_path, synced_dur, synced_markers)
            digest = hashlib.sha256(renderer.encode())
            digest.update(json.dumps(synced_proj, sort_keys=True).encode())
            digest.update(str((encoder, CONFIG["segment_seconds"], CONFIG["frame_format"],
                               CONFIG["jpeg_quality"], CONFIG["nvenc_cq"], CONFIG["x264_crf"])).encode())
            if audio_path:
                with audio_path.open("rb") as voice:
                    for chunk in iter(lambda: voice.read(1024 * 1024), b""):
                        digest.update(chunk)
            key = digest.hexdigest()
            prev_meta = json.loads(done_json.read_text(encoding="utf-8")) if done_json.exists() else {}
            if prev_meta.get("render_key") == key and out_mp4.exists() and out_mp4.stat().st_size > 10240:
                print(f"[SKIP] Уже готово: {out_dir.name}/{out_mp4.name} ({prev_meta.get('size_mb', '?')} МБ)")
                summary_records.append({
                    "lessonIndex": idx,
                    "slug": slug,
                    "format": fmt,
                    "status": "resumed",
                    **prev_meta, "output_path": str(out_mp4),
                })
                save_progress_manifest()
                continue

            meta = synced_proj.get("_meta", {})
            width = int(meta.get("width", 1080 if is_mobile else 1920))
            height = int(meta.get("height", 1920 if is_mobile else 1080))
            fps = int(meta.get("fps", CONFIG["fps"]))

            job_id = f"{slug}-{'9x16' if is_mobile else '16x9'}"
            job_id += "-" + key[:16]
            job_tmp = WORK_ROOT / "tmp" / job_id
            job_tmp.mkdir(parents=True, exist_ok=True)
            job_json = job_tmp / "project.json"
            job_json.write_text(json.dumps(synced_proj, ensure_ascii=False), encoding="utf-8")

            report = render_single_video_pipeline(
                job_id=job_id,
                project_json_path=job_json,
                render_url=render_url,
                width=width,
                height=height,
                fps=fps,
                workers=workers,
                encoder=encoder,
                gpus=gpus,
                out_mp4=out_mp4,
                audio_file=audio_path,
                bundle_dir=None,
                cleanup_tmp=True,
            )
            report["render_key"] = key
            done_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            summary_records.append({
                "lessonIndex": idx,
                "slug": slug,
                "format": fmt,
                "status": "done",
                **report,
            })
            save_progress_manifest()

    if CONFIG["zip_course"]:
        for folder_name in ("desktop-16x9", "mobile-9x16"):
            src = output_dir / folder_name
            files = [Path(r["output_path"]) for r in summary_records
                     if r["status"] in ("done", "resumed") and Path(r["output_path"]).parent == src]
            if not files:
                continue
            need_bytes = sum(f.stat().st_size for f in files)
            free_bytes = shutil.disk_usage(WORK_ROOT).free
            if free_bytes > need_bytes * 1.6:
                zp = WORK_ROOT / f"course-{folder_name}.zip"
                with zipfile.ZipFile(zp, "w", compression=zipfile.ZIP_STORED) as zf:
                    for f in files:
                        zf.write(f, arcname=f"{folder_name}/{f.name}")
                print(f"[ZIP] Создан архив: {zp} ({zp.stat().st_size / (1024 * 1024):.1f} МБ)")

    if not any(r["status"] in ("done", "resumed") for r in summary_records):
        raise RuntimeError("Нет готовых видео. Проверьте номера уроков и имена файлов озвучки.")
    total_min = (time.perf_counter() - t_course0) / 60.0
    print(f"\n[ГОТОВО] Полный курс собран в {output_dir} за {total_min:.1f} мин. Сводка: {manifest_out_path}")


# ============================================================================
# 6. Точка входа
# ============================================================================
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="АлгебраСтудия — Kaggle рендер видеоуроков и полного курса")
    parser.add_argument("--mode", choices=["single", "course"], default=CONFIG["mode"])
    parser.add_argument("--formats", default=CONFIG["formats"], help="desktop,mobile | desktop | mobile")
    parser.add_argument("--lessons", default=CONFIG["lessons"], help="Диапазон уроков, напр. 1-13 или 1-7")
    parser.add_argument("--skip-without-audio", action="store_true", default=CONFIG["skip_without_audio"])
    parser.add_argument("--no-resume-from-input", action="store_true", default=not CONFIG["resume_from_input"])
    parser.add_argument("--fetch-textbook-pdfs", action="store_true", default=CONFIG["fetch_textbook_pdfs"])
    parser.add_argument("--zip-course", action="store_true", default=CONFIG["zip_course"])
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    CONFIG["mode"] = args.mode
    CONFIG["formats"] = args.formats
    CONFIG["lessons"] = args.lessons
    CONFIG["skip_without_audio"] = args.skip_without_audio
    CONFIG["resume_from_input"] = not args.no_resume_from_input
    CONFIG["fetch_textbook_pdfs"] = args.fetch_textbook_pdfs
    CONFIG["zip_course"] = args.zip_course

    t_start = time.perf_counter()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

    env_report = inspect_environment()
    repo_dir = ensure_repo_cloned()
    ensure_dependencies(env_report)
    render_dist_dir = ensure_render_dist(repo_dir)

    workers = (
        auto_worker_count(env_report["ram_gb"], env_report["cpu_count"])
        if CONFIG["workers"] == "auto"
        else int(CONFIG["workers"])
    )
    has_nvenc = bool(env_report["codecs"].get("h264_nvenc") and len(env_report["gpus"]) > 0)
    if CONFIG["encoder_mode"] == "auto":
        encoder, bench = benchmark_encoders(1920, 1080, CONFIG["fps"], has_nvenc)
        print(f"[OK] Кодек выбран автоматически: {encoder} (замер: {bench})")
    elif CONFIG["encoder_mode"] == "nvenc" and has_nvenc:
        encoder = "h264_nvenc"
    else:
        encoder = "libx264"

    server, render_url = start_static_server(render_dist_dir)
    print(f"[OK] Статический сервер запущен: {render_url}")

    try:
        if CONFIG["mode"] == "course":
            run_course_mode(
                repo_dir=repo_dir,
                env_report=env_report,
                render_url=render_url,
                workers=workers,
                encoder=encoder,
            )
            return

        # Одиночный режим (обратная совместимость)
        bundle_dir = resolve_project_bundle(repo_dir)
        project_json_path = bundle_dir / "project.json"
        project_data = json.loads(project_json_path.read_text(encoding="utf-8"))
        meta_hint = project_data.get("_meta", {})
        width = int(meta_hint.get("width", CONFIG["width"]))
        height = int(meta_hint.get("height", CONFIG["height"]))
        fps = int(meta_hint.get("fps", CONFIG["fps"]))
        slug = project_data.get("id", "algebra-lesson")

        output_dir = WORK_ROOT / "output"
        output_dir.mkdir(parents=True, exist_ok=True)
        final_mp4 = output_dir / f"{slug}.mp4"

        report = render_single_video_pipeline(
            job_id=slug,
            project_json_path=project_json_path,
            render_url=render_url,
            width=width,
            height=height,
            fps=fps,
            workers=workers,
            encoder=encoder,
            gpus=env_report.get("gpus", []),
            out_mp4=final_mp4,
            bundle_dir=bundle_dir,
            cleanup_tmp=True,
        )

        for extra in ("subtitles.srt", "narration.txt", "chapters.txt", "narration.json"):
            src = bundle_dir / extra
            if src.exists():
                shutil.copy2(src, output_dir / extra)

        report["project"] = project_data.get("name")
        report["workers"] = workers
        report["total_elapsed_sec"] = round(time.perf_counter() - t_start, 2)
        (output_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

        result_zip = WORK_ROOT / "result.zip"
        with zipfile.ZipFile(result_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for f in sorted(output_dir.rglob("*")):
                if f.is_file():
                    zf.write(f, arcname=f.relative_to(output_dir))

        print(f"[ГОТОВО] {result_zip} ({result_zip.stat().st_size / (1024 * 1024):.2f} МБ) за {report['total_elapsed_sec']} с")
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
