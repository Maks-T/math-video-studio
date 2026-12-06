# ============================================================================
# KAGGLE: одна ячейка — рендер всей темы в двух форматах (desktop 16:9 + mobile 9:16)
# Перед запуском: Notebook options -> Internet On (GPU по желанию).
# ============================================================================
import os, subprocess, sys
from pathlib import Path

REPO_URL = "https://github.com/Maks-T/math-video-studio.git"
BRANCH = "mini"
REPO_DIR = Path("/kaggle/working/math-video-studio")

# ---- Настройки (по умолчанию рендерятся ОБЕ версии) -------------------------
os.environ["ALGEBRA_VARIANTS"] = "desktop,mobile"   # "desktop" | "mobile" | "desktop,mobile" | "source"
os.environ["ALGEBRA_ENCODER"] = "auto"              # "cpu" = libx264, самый надёжный; "auto" сам проверит NVENC
os.environ["ALGEBRA_WORKERS"] = "auto"              # или число, например "2" при нехватке памяти
os.environ["ALGEBRA_FRAME_FORMAT"] = "png"          # "jpeg" — легче по памяти и каналу
os.environ["ALGEBRA_REPO_BRANCH"] = BRANCH

# ---- Клонирование / обновление репозитория -----------------------------------
if (REPO_DIR / ".git").exists():
    subprocess.check_call(["git", "-C", str(REPO_DIR), "fetch", "--depth", "1", "origin", BRANCH])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "checkout", "-B", BRANCH, f"origin/{BRANCH}"])
    subprocess.check_call(["git", "-C", str(REPO_DIR), "reset", "--hard", f"origin/{BRANCH}"])
else:
    subprocess.check_call(["git", "clone", "--depth", "1", "--branch", BRANCH, REPO_URL, str(REPO_DIR)])

os.chdir(REPO_DIR)

# ---- Рендер -------------------------------------------------------------------
subprocess.check_call([sys.executable, str(REPO_DIR / "kaggle" / "run_kaggle.py")])

# ---- Результат: ссылки на скачивание -------------------------------------------
from IPython.display import FileLink, display
out = Path("/kaggle/working/output")
for f in sorted(out.glob("*.mp4")):
    print(f"{f.name}  ({f.stat().st_size / 1024 / 1024:.1f} МБ)")
    display(FileLink(str(f.relative_to("/kaggle/working"))))
display(FileLink("result.zip"))
