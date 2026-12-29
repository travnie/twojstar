from __future__ import annotations

import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any, Mapping

APP_NAME = "smx"

_BACKEND_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def _is_safe_backend_executable(value: str) -> bool:
    if not value or any(ch in value for ch in ("\x00", "\n", "\r")):
        return False
    if value in {".", ".."}:
        return False
    if any(ch in value for ch in ('"', "'", "`", ";", "&", "|", "$", ">", "<")):
        return False

    path = Path(value)
    if path.name != value:
        return True

    return bool(_BACKEND_SAFE_NAME_RE.fullmatch(value))


def _expanded(value: str) -> Path:
    return Path(os.path.expandvars(os.path.expanduser(value))).resolve()


def state_dir(
    env: Mapping[str, str] | None = None,
    *,
    platform: str | None = None,
    home: Path | None = None,
) -> Path:
    env = os.environ if env is None else env
    override = env.get("SMX_STATE_DIR")
    if override:
        return _expanded(override)

    platform = sys.platform if platform is None else platform
    home = Path.home() if home is None else home

    if platform.startswith("win"):
        root = env.get("LOCALAPPDATA") or env.get("APPDATA")
        return Path(root) / APP_NAME if root else home / "AppData" / "Local" / APP_NAME
    if platform == "darwin":
        return home / "Library" / "Application Support" / APP_NAME

    xdg = env.get("XDG_STATE_HOME")
    return Path(xdg) / APP_NAME if xdg else home / ".local" / "state" / APP_NAME


def session_path(env: Mapping[str, str] | None = None, **kwargs: Any) -> Path:
    env = os.environ if env is None else env
    override = env.get("SPACEMOLT_SESSION")
    if override:
        return _expanded(override)
    return state_dir(env, **kwargs) / "spacemolt-session.json"


def managed_bin_dir(env: Mapping[str, str] | None = None, **kwargs: Any) -> Path:
    return state_dir(env, **kwargs) / "bin"


def managed_backend_path(env: Mapping[str, str] | None = None, **kwargs: Any) -> Path:
    platform = kwargs.get("platform")
    current_platform = sys.platform if platform is None else str(platform)
    name = "spacemolt.exe" if current_platform.startswith("win") else "spacemolt"
    return managed_bin_dir(env, **kwargs) / name


def resolve_backend(
    binary: str | None = None,
    env: Mapping[str, str] | None = None,
    **kwargs: Any,
) -> str:
    env = os.environ if env is None else env
    if binary and _is_safe_backend_executable(binary):
        return binary

    candidate = env.get("SMX_BACKEND")
    if candidate and _is_safe_backend_executable(candidate):
        return candidate

    managed = managed_backend_path(env, **kwargs)
    if managed.is_file():
        managed_str = str(managed)
        if _is_safe_backend_executable(managed_str):
            return managed_str

    found = shutil.which("spacemolt")
    if found and _is_safe_backend_executable(found):
        return found
    return "spacemolt"


def _is_elevated_windows() -> bool:
    if os.name != "nt":
        return False
    import ctypes

    return bool(ctypes.windll.shell32.IsUserAnAdmin())


def make_private_dir(path: Path, *, parents: bool = False, exist_ok: bool = False) -> None:
    """Create a private directory that its account can still open unelevated."""
    # On Windows, mode 0o700 allows SYSTEM, Administrators and the owner only. An elevated process owns
    # what it creates as Administrators, so it inherits the parent's permissions instead.
    mode = 0o777 if _is_elevated_windows() else 0o700
    path.mkdir(parents=parents, exist_ok=exist_ok, mode=mode)


def ensure_private_state_dir(path: Path) -> None:
    make_private_dir(path, parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            path.chmod(0o700)
        except OSError:
            pass
