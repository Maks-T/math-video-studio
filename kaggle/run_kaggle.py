#!/usr/bin/env python3
"""
АлгебраСтудия — Автономный скрипт для Kaggle Notebook.

Клонирует репозиторий https://github.com/Maks-T/math-video-studio.git (ветка mini),
подготавливает зависимости (Playwright, Chromium, ffmpeg), при необходимости собирает
render-dist/, берёт project-bundle из /kaggle/input/* (или встроенный проект + WAV-озвучку
из репозитория), рендерит видео 1080p/30fps в несколько процессов, сводит звук и
сохраняет итоговый архив в /kaggle/working/result.zip.
По умолчанию рендерит ОБЕ версии темы: desktop 16:9 (1920x1080) и mobile 9:16 (1080x1920).

Использование в ячейке Kaggle (достаточно вставить и запустить):
    !git clone --depth 1 --branch mini https://github.com/Maks-T/math-video-studio.git /kaggle/working/math-video-studio
    !python /kaggle/working/math-video-studio/kaggle/run_kaggle.py
"""
from __future__ import annotations

import base64
import concurrent.futures
import functools
import http.server
import json
import logging
import os
import platform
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
from typing import Any, Dict, List, Optional, Tuple

# ============================================================================
# Настройки (можно переопределить через переменные окружения)
# ============================================================================
REPO_URL = os.environ.get("ALGEBRA_REPO_URL", "https://github.com/Maks-T/math-video-studio.git")
REPO_BRANCH = os.environ.get("ALGEBRA_REPO_BRANCH", "mini")
WORK_ROOT = Path(
    os.environ.get(
        "ALGEBRA_WORK_ROOT",
        "/kaggle/working" if Path("/kaggle/working").exists() else str(Path.cwd() / "kaggle_work"),
    )
)
REPO_DIR = Path(os.environ.get("ALGEBRA_REPO_DIR", str(WORK_ROOT / "math-video-studio")))

CONFIG: Dict[str, Any] = {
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
    # Какие версии рендерить: desktop (1920x1080), mobile (1080x1920), source (как в бандле); через запятую
    "variants": os.environ.get("ALGEBRA_VARIANTS", "desktop,mobile"),
    "max_retries": 3,
    "frame_timeout_ms": 15000,
    "min_free_gb": 1.5,
}


# ============================================================================
# 1. Клонирование / обновление репозитория Maks-T/math-video-studio (mini)
# ============================================================================
def ensure_repo_cloned(repo_url: str = REPO_URL, branch: str = REPO_BRANCH, repo_dir: Path = REPO_DIR) -> Path:
    """Клонирует репозиторий или обновляет его до origin/<branch>."""
    # Если скрипт уже запущен внутри клонированного репозитория — используем его
    script_repo = Path(__file__).resolve().parent.parent if "__file__" in globals() else None
    if script_repo and (script_repo / "package.json").exists() and (script_repo / "kaggle").exists():
        print(f"[OK] Используем текущий репозиторий: {script_repo}")
        return script_repo

    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    if (repo_dir / ".git").exists():
        print(f"[GIT] Обновляем {repo_dir} из {repo_url} ({branch})...")
        subprocess.check_call(["git", "-C", str(repo_dir), "fetch", "--depth", "1", "origin", branch])
        subprocess.check_call(["git", "-C", str(repo_dir), "checkout", "-B", branch, "FETCH_HEAD"])
        subprocess.check_call(["git", "-C", str(repo_dir), "reset", "--hard", "FETCH_HEAD"])
    else:
        if repo_dir.exists():
            shutil.rmtree(repo_dir, ignore_errors=True)
        print(f"[GIT] Клонируем {repo_url} (ветка {branch}) -> {repo_dir}...")
        subprocess.check_call(["git", "clone", "--depth", "1", "--branch", branch, repo_url, str(repo_dir)])

    print(f"[OK] Репозиторий готов: {repo_dir}")
    return repo_dir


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
    print(f"[ENV] Python {report['python']} | CPU: {cpu_count} | RAM: {report['ram_gb']} ГБ | Диск: {report['free_disk_gb']} ГБ | GPU: {len(gpus)} | Internet: {internet_ok}")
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
                candidates.insert(0, p.parent)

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


def resolve_project_bundle(repo_dir: Path) -> Path:
    """
    Ищет project-bundle в /kaggle/input/* (папка или project-bundle*.zip).
    Если пользователь не подключал свой Dataset — использует встроенный kaggle/default-bundle
    вместе с WAV-озвучкой из репозитория.
    """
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
        # Копируем в рабочую папку и прикрепляем встроенный WAV из public/assets/aistudio/
        prepared = WORK_ROOT / "active_bundle"
        if prepared.exists():
            shutil.rmtree(prepared, ignore_errors=True)
        shutil.copytree(default_bundle, prepared)

        audio_map_path = prepared / "audio-map.json"
        if audio_map_path.exists():
            audio_map = json.loads(audio_map_path.read_text(encoding="utf-8"))
            repo_wav = repo_dir / "public" / "assets" / "aistudio" / "Generated_Audio_December_06__2026_-_11_52AM_6834b124.wav"
            if repo_wav.exists() and audio_map.get("mode") == "single":
                audio_dir = prepared / "audio"
                audio_dir.mkdir(parents=True, exist_ok=True)
                target_wav = audio_dir / repo_wav.name
                shutil.copy2(repo_wav, target_wav)
                audio_map["singleFile"] = f"audio/{repo_wav.name}"
                audio_map_path.write_text(json.dumps(audio_map, ensure_ascii=False, indent=2), encoding="utf-8")

        print(f"[OK] Используем встроенный проект + озвучку из репозитория: {prepared}")
        return prepared

    raise FileNotFoundError(
        "Не найден project-bundle/project.json ни в /kaggle/input/, ни в kaggle/default-bundle/."
    )


# ============================================================================
# 3. Рендер сегментов (Playwright -> ffmpeg pipe) и сведение звука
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


def _read_tail(path: Path, limit: int = 1500) -> str:
    """Последние символы лога ffmpeg (настоящая причина падения)."""
    try:
        text = Path(path).read_text(encoding="utf-8", errors="ignore").strip()
    except OSError:
        return "<лог ffmpeg недоступен>"
    return text[-limit:] if text else "<ffmpeg ничего не написал в stderr>"


def preflight_pipe_encode(
    encoder: str,
    width: int,
    height: int,
    fps: int,
    frame_format: str,
    parallel: int = 1,
    gpu_indices: Optional[List[int]] = None,
) -> Tuple[bool, str]:
    """
    Реальная проверка схемы «кадры -> pipe -> ffmpeg» (как в рендере), в `parallel` процессов сразу.
    Лавфи-бенчмарк не ловит проблемы NVENC при параллельных сессиях и при вводе через image2pipe.
    """
    import io
    from PIL import Image

    buf = io.BytesIO()
    img = Image.new("RGB", (width, height), (30, 60, 120))
    if frame_format == "jpeg":
        img.save(buf, "JPEG", quality=90)
        codec = "mjpeg"
    else:
        img.save(buf, "PNG")
        codec = "png"
    frame = buf.getvalue()

    env = os.environ.copy()

    procs: List[subprocess.Popen] = []
    for i in range(max(1, parallel)):
        gpu_index = gpu_indices[i % len(gpu_indices)] if (gpu_indices and encoder == "h264_nvenc") else None
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "image2pipe", "-vcodec", codec, "-r", str(fps), "-i", "-",
            *build_video_codec_args(encoder, gpu_index=gpu_index),
            "-pix_fmt", "yuv420p", "-f", "null", "-",
        ]
        procs.append(subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env))

    for pr in procs:
        try:
            assert pr.stdin is not None
            for _ in range(15):
                pr.stdin.write(frame)
            pr.stdin.close()
        except (BrokenPipeError, OSError):
            pass  # ffmpeg уже завершился — причину прочитаем из stderr ниже

    errors: List[str] = []
    for pr in procs:
        err = pr.stderr.read().decode("utf-8", errors="ignore").strip() if pr.stderr else ""
        try:
            rc = pr.wait(timeout=120)
        except subprocess.TimeoutExpired:
            pr.kill()
            rc = -1
        if rc != 0:
            errors.append(err[-800:] or f"ffmpeg rc={rc}")
    return (not errors), "\n".join(errors)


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

        # Выбор GPU только через "-gpu N". Нельзя одновременно ставить CUDA_VISIBLE_DEVICES:
        # тогда виден один девайс с индексом 0, а "-gpu 1" даёт "No capable devices found".
        env = os.environ.copy()

        err_log = out_mp4.with_suffix(".ffmpeg.log")
        err_fh: Optional[Any] = None
        proc: Optional[subprocess.Popen[bytes]] = None
        try:
            err_fh = open(err_log, "wb")
            proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stderr=err_fh, env=env)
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
                    try:
                        proc.stdin.write(base64.b64decode(b64))
                    except (BrokenPipeError, OSError) as pipe_exc:
                        try:
                            proc.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            pass
                        raise RuntimeError(
                            f"ffmpeg закрыл канал на кадре {frame_idx} (rc={proc.poll()}, кодек {task.encoder}): "
                            f"{_read_tail(err_log)}"
                        ) from pipe_exc

                browser.close()

            proc.stdin.close()
            rc = proc.wait(timeout=120)
            err_fh.close()
            if rc != 0:
                raise RuntimeError(f"ffmpeg exited {rc}: {_read_tail(err_log)}")
            err_log.unlink(missing_ok=True)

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
            print(f"[WARN] Сегмент {task.seg_index}, попытка {attempt}/{task.max_retries}: {exc}", flush=True)
            if proc and proc.poll() is None:
                proc.kill()
            if err_fh and not err_fh.closed:
                err_fh.close()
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


VARIANT_SPECS: Dict[str, Dict[str, Any]] = {
    "desktop": {"aspect": "16:9", "resolution": "1080p", "width": 1920, "height": 1080},
    "mobile": {"aspect": "9:16", "resolution": "9:16-1080", "width": 1080, "height": 1920},
}
VARIANT_ALIASES = {
    "pc": "desktop", "16:9": "desktop", "horizontal": "desktop",
    "phone": "mobile", "9:16": "mobile", "vertical": "mobile", "short": "mobile",
    "original": "source",
}


def parse_variants(raw: str) -> List[str]:
    """'desktop,mobile' | 'all' | 'mobile' | 'source' -> список уникальных вариантов по порядку."""
    names: List[str] = []
    for part in raw.replace(";", ",").split(","):
        name = part.strip().lower()
        if not name:
            continue
        if name in ("all", "both"):
            candidates = ["desktop", "mobile"]
        else:
            candidates = [VARIANT_ALIASES.get(name, name)]
        for c in candidates:
            if c not in VARIANT_SPECS and c != "source":
                raise ValueError(f"Неизвестный вариант '{c}'. Допустимо: desktop, mobile, source (или all).")
            if c not in names:
                names.append(c)
    return names or ["desktop", "mobile"]


def make_variant_project(project_data: Dict[str, Any], variant: str, bundle_project_path: Path) -> Tuple[Path, int, int]:
    """
    Делает project.json под нужный формат: те же шаги, озвучка и тайминги, меняются только
    style.aspectRatio и exportSettings.resolution (по ним рендерер выбирает 1920x1080 или 1080x1920).
    """
    meta = project_data.get("_meta", {})
    if variant == "source":
        return bundle_project_path, int(meta.get("width", CONFIG["width"])), int(meta.get("height", CONFIG["height"]))

    spec = VARIANT_SPECS[variant]
    data = json.loads(json.dumps(project_data))
    data.setdefault("style", {})["aspectRatio"] = spec["aspect"]
    data.setdefault("exportSettings", {})["resolution"] = spec["resolution"]
    vmeta = data.setdefault("_meta", {})
    vmeta["width"], vmeta["height"] = spec["width"], spec["height"]

    out_dir = WORK_ROOT / "variants" / variant
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "project.json"
    out_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return out_path, spec["width"], spec["height"]


def render_variant(
    variant: str,
    project_data: Dict[str, Any],
    bundle_dir: Path,
    render_url: str,
    encoder: str,
    workers: int,
    gpus: List[Dict[str, Any]],
    output_dir: Path,
) -> Dict[str, Any]:
    from playwright.sync_api import sync_playwright
    from tqdm.auto import tqdm

    t_var = time.perf_counter()
    slug = project_data.get("id", "algebra-lesson")
    var_slug = f"{slug}-{variant}"
    project_json_path, width, height = make_variant_project(project_data, variant, bundle_dir / "project.json")
    fps = int(project_data.get("_meta", {}).get("fps", CONFIG["fps"]))

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": width, "height": height})
        page.goto(render_url, wait_until="networkidle")
        page.wait_for_function("() => window.__renderReady === true", timeout=20000)
        render_meta = page.evaluate("(raw) => window.__render.loadProject(raw)", project_json_path.read_text(encoding="utf-8"))
        browser.close()

    # Размер и fps берём у самого рендерера — это то, что реально будет нарисовано
    width = int(render_meta.get("width", width))
    height = int(render_meta.get("height", height))
    fps = int(render_meta.get("fps", fps))
    total_frames = int(render_meta["totalFrames"])
    duration_sec = float(render_meta["durationSec"])

    tmp_dir = WORK_ROOT / "tmp" / var_slug
    tmp_dir.mkdir(parents=True, exist_ok=True)
    log_path = WORK_ROOT / "render.log"
    seg_frames = max(fps * 2, int(CONFIG["segment_seconds"] * fps))
    tasks: List[SegmentTask] = []
    seg_files: List[Path] = []

    for seg_idx, start in enumerate(range(0, total_frames, seg_frames)):
        end = min(total_frames, start + seg_frames)
        out_mp4 = tmp_dir / f"seg_{seg_idx:04d}.mp4"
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
                out_mp4_path=str(out_mp4),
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
        seg_files.append(out_mp4)

    print(f"[RENDER:{variant}] {project_data.get('name', slug)} | {width}x{height}@{fps} | {total_frames} кадров ({duration_sec:.1f}с) | {workers} воркеров")
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(render_segment_worker, t): t for t in tasks}
        with tqdm(total=total_frames, unit="кадр", desc=f"Рендер {var_slug}") as bar:
            try:
                for fut in concurrent.futures.as_completed(futures):
                    res = fut.result()
                    bar.update(res["frames"])
            except BaseException:
                for f in futures:
                    f.cancel()
                raise

    final_mp4 = output_dir / f"{slug}_{variant}_{width}x{height}.mp4"
    mux_res = concat_and_mux(var_slug, seg_files, bundle_dir, duration_sec, final_mp4, encoder)

    probe_raw = subprocess.check_output(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(final_mp4)],
        text=True,
    )
    probe = json.loads(probe_raw)
    v_stream = next((st for st in probe.get("streams", []) if st.get("codec_type") == "video"), {})
    report = {
        "variant": variant,
        "file": final_mp4.name,
        "resolution": f"{v_stream.get('width', width)}x{v_stream.get('height', height)}",
        "fps": fps,
        "frames": total_frames,
        "duration_sec": round(duration_sec, 2),
        "has_audio": mux_res["has_audio"],
        "video_size_mb": round(final_mp4.stat().st_size / (1024 * 1024), 2),
        "elapsed_sec": round(time.perf_counter() - t_var, 2),
    }
    print(f"[OK:{variant}] {final_mp4.name} | {report['resolution']} | {report['video_size_mb']} МБ | {report['elapsed_sec']} с")
    shutil.rmtree(tmp_dir, ignore_errors=True)  # освобождаем место перед следующим вариантом
    return report


def main() -> None:
    t_start = time.perf_counter()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

    env_report = inspect_environment()
    repo_dir = ensure_repo_cloned()
    ensure_dependencies(env_report)

    render_dist_dir = ensure_render_dist(repo_dir)
    bundle_dir = resolve_project_bundle(repo_dir)
    project_json_path = bundle_dir / "project.json"
    project_data = json.loads(project_json_path.read_text(encoding="utf-8"))
    slug = project_data.get("id", "algebra-lesson")

    variants = parse_variants(str(CONFIG["variants"]))
    print(f"[PLAN] Тема: {project_data.get('name', slug)} | варианты: {', '.join(variants)}")

    # Размеры первого варианта — для выбора кодека и проверки pipe-кодирования
    _, width, height = make_variant_project(project_data, variants[0], project_json_path)
    fps = int(project_data.get("_meta", {}).get("fps", CONFIG["fps"]))
    workers = (
        auto_worker_count(env_report["ram_gb"], env_report["cpu_count"])
        if CONFIG["workers"] == "auto"
        else int(CONFIG["workers"])
    )

    has_nvenc = bool(env_report["codecs"].get("h264_nvenc") and len(env_report["gpus"]) > 0)
    if CONFIG["encoder_mode"] == "auto":
        encoder, bench = benchmark_encoders(width, height, fps, has_nvenc)
        print(f"[OK] Кодек выбран автоматически: {encoder} (замер: {bench})")
    elif CONFIG["encoder_mode"] == "nvenc" and has_nvenc:
        encoder = "h264_nvenc"
    else:
        encoder = "libx264"

    gpus = env_report.get("gpus", [])
    if encoder == "h264_nvenc" and workers > 2:
        workers = 2  # лимит одновременных NVENC-сессий / стабильность
        print("[INFO] NVENC: ограничиваем число воркеров до 2.")

    pre_gpus = [g["index"] for g in gpus] if (gpus and encoder == "h264_nvenc") else None
    ok, pre_err = preflight_pipe_encode(encoder, width, height, fps, CONFIG["frame_format"], parallel=max(workers, len(pre_gpus or [])), gpu_indices=pre_gpus)
    if not ok and encoder == "h264_nvenc":
        print(f"[WARN] NVENC не прошёл проверку pipe-кодирования, переключаемся на libx264:\n{pre_err}")
        encoder = "libx264"
        ok, pre_err = preflight_pipe_encode(encoder, width, height, fps, CONFIG["frame_format"], parallel=workers)
    if not ok:
        raise RuntimeError(
            f"ffmpeg ({encoder}) не смог закодировать тестовые кадры из pipe:\n{pre_err}\n"
            "Попробуйте ALGEBRA_WORKERS=1 и ALGEBRA_FRAME_FORMAT=jpeg."
        )
    print(f"[OK] Проверка pipe-кодирования пройдена: {encoder}, параллельно {workers}")

    server, render_url = start_static_server(render_dist_dir)
    print(f"[OK] Статический сервер запущен: {render_url}")

    output_dir = WORK_ROOT / "output"
    if output_dir.exists():
        shutil.rmtree(output_dir, ignore_errors=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    reports: List[Dict[str, Any]] = []
    for variant in variants:
        try:
            reports.append(render_variant(variant, project_data, bundle_dir, render_url, encoder, workers, gpus, output_dir))
        except RuntimeError as exc:
            if encoder != "h264_nvenc":
                raise
            # NVENC упал посреди рендера: сегменты разных кодеков склеивать нельзя — начинаем вариант заново на CPU
            print(f"[WARN] NVENC не справился ({str(exc)[:300]}). Перерендериваем '{variant}' на libx264.", flush=True)
            shutil.rmtree(WORK_ROOT / "tmp" / f"{slug}-{variant}", ignore_errors=True)
            encoder = "libx264"
            reports.append(render_variant(variant, project_data, bundle_dir, render_url, encoder, workers, [], output_dir))

    for extra in ("subtitles.srt", "narration.txt", "chapters.txt", "narration.json"):
        src = bundle_dir / extra
        if src.exists():
            shutil.copy2(src, output_dir / extra)

    summary = {
        "project": project_data.get("name"),
        "encoder": encoder,
        "workers": workers,
        "variants": reports,
        "elapsed_sec": round(time.perf_counter() - t_start, 2),
    }
    (output_dir / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    result_zip = WORK_ROOT / "result.zip"
    with zipfile.ZipFile(result_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(output_dir.rglob("*")):
            if f.is_file():
                zf.write(f, arcname=f.relative_to(output_dir))

    shutil.rmtree(WORK_ROOT / "tmp", ignore_errors=True)
    shutil.rmtree(WORK_ROOT / "variants", ignore_errors=True)
    server.shutdown()
    print("[ГОТОВО] Файлы в /kaggle/working/output/:")
    for r in reports:
        print(f"   • {r['file']}  ({r['resolution']}, {r['video_size_mb']} МБ)")
    print(f"[ГОТОВО] {result_zip} ({result_zip.stat().st_size / (1024 * 1024):.2f} МБ) за {summary['elapsed_sec']} с")


if __name__ == "__main__":
    main()
