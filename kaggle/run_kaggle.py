#!/usr/bin/env python3
"""
АлгебраСтудия — Автономный скрипт для Kaggle Notebook.

Клонирует репозиторий https://github.com/Maks-T/math-video-studio.git (ветка main),
подготавливает зависимости (Playwright, Chromium, ffmpeg), при необходимости собирает
render-dist/, берёт project-bundle из /kaggle/input/* (или встроенный проект + WAV-озвучку
из репозитория), рендерит видео 1080p/30fps в несколько процессов, сводит звук и
сохраняет итоговый архив в /kaggle/working/result.zip.

Использование в ячейке Kaggle (достаточно вставить и запустить):
    !git clone --depth 1 --branch main https://github.com/Maks-T/math-video-studio.git /kaggle/working/math-video-studio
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
REPO_BRANCH = os.environ.get("ALGEBRA_REPO_BRANCH", "main")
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
    "max_retries": 3,
    "frame_timeout_ms": 15000,
    "min_free_gb": 1.5,
}


# ============================================================================
# 1. Клонирование / обновление репозитория Maks-T/math-video-studio (main)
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
        subprocess.check_call(["git", "-C", str(repo_dir), "checkout", branch])
        subprocess.check_call(["git", "-C", str(repo_dir), "reset", "--hard", f"origin/{branch}"])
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

    meta_hint = project_data.get("_meta", {})
    width = int(meta_hint.get("width", CONFIG["width"]))
    height = int(meta_hint.get("height", CONFIG["height"]))
    fps = int(meta_hint.get("fps", CONFIG["fps"]))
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

    server, render_url = start_static_server(render_dist_dir)
    print(f"[OK] Статический сервер запущен: {render_url}")

    from playwright.sync_api import sync_playwright
    from tqdm.auto import tqdm

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": width, "height": height})
        page.goto(render_url, wait_until="networkidle")
        page.wait_for_function("() => window.__renderReady === true", timeout=20000)
        render_meta = page.evaluate("(raw) => window.__render.loadProject(raw)", project_json_path.read_text(encoding="utf-8"))
        browser.close()

    total_frames = int(render_meta["totalFrames"])
    duration_sec = float(render_meta["durationSec"])
    slug = project_data.get("id", "algebra-lesson")
    tmp_dir = WORK_ROOT / "tmp" / slug
    tmp_dir.mkdir(parents=True, exist_ok=True)
    log_path = WORK_ROOT / "render.log"

    seg_frames = max(fps * 2, int(CONFIG["segment_seconds"] * fps))
    gpus = env_report.get("gpus", [])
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

    print(f"[RENDER] {project_data.get('name', slug)} | {width}x{height}@{fps} | {total_frames} кадров ({duration_sec:.1f}с) | {workers} воркеров")
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(render_segment_worker, t): t for t in tasks}
        with tqdm(total=total_frames, unit="кадр", desc=f"Рендер {slug}") as bar:
            for fut in concurrent.futures.as_completed(futures):
                res = fut.result()
                bar.update(res["frames"])

    output_dir = WORK_ROOT / "output"
    output_dir.mkdir(parents=True, exist_ok=True)
    final_mp4 = output_dir / f"{slug}.mp4"
    mux_res = concat_and_mux(slug, seg_files, bundle_dir, duration_sec, final_mp4, encoder)

    for extra in ("subtitles.srt", "narration.txt", "chapters.txt", "narration.json"):
        src = bundle_dir / extra
        if src.exists():
            shutil.copy2(src, output_dir / extra)

    probe_raw = subprocess.check_output(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(final_mp4)],
        text=True,
    )
    probe = json.loads(probe_raw)
    report = {
        "project": project_data.get("name"),
        "encoder": encoder,
        "workers": workers,
        "has_audio": mux_res["has_audio"],
        "elapsed_sec": round(time.perf_counter() - t_start, 2),
        "video_size_mb": round(final_mp4.stat().st_size / (1024 * 1024), 2),
        "streams": len(probe.get("streams", [])),
    }
    (output_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    result_zip = WORK_ROOT / "result.zip"
    with zipfile.ZipFile(result_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(output_dir.rglob("*")):
            if f.is_file():
                zf.write(f, arcname=f.relative_to(output_dir))

    shutil.rmtree(WORK_ROOT / "tmp", ignore_errors=True)
    server.shutdown()
    print(f"[ГОТОВО] {result_zip} ({result_zip.stat().st_size / (1024 * 1024):.2f} МБ) за {report['elapsed_sec']} с")


if __name__ == "__main__":
    main()
