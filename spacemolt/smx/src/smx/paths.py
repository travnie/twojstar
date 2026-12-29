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


def own_what_we_create() -> None:
    """On Windows, make new files and directories belong to the account, also when elevated.

    Mode 0o700 allows SYSTEM, Administrators and the owner only. An elevated process owns what it creates
    as Administrators, so the same account could not open it unelevated.
    """
    if os.name != "nt":
        return
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi32.GetTokenInformation.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
    ]
    advapi32.SetTokenInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]

    token_query, token_adjust_default, token_user, token_owner = 0x0008, 0x0080, 1, 4
    token = wintypes.HANDLE()
    access = token_query | token_adjust_default
    if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), access, ctypes.byref(token)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        user = ctypes.create_string_buffer(256)  # TOKEN_USER and its SID
        size = wintypes.DWORD()
        if not advapi32.GetTokenInformation(token, token_user, user, len(user), ctypes.byref(size)):
            raise ctypes.WinError(ctypes.get_last_error())
        # TOKEN_OWNER is one SID pointer, the first field of TOKEN_USER
        if not advapi32.SetTokenInformation(token, token_owner, user, ctypes.sizeof(ctypes.c_void_p)):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        kernel32.CloseHandle(token)


def make_private_dir(path: Path, *, parents: bool = False, exist_ok: bool = False) -> None:
    """Create a 0o700 directory that its account can open, elevated or not."""
    own_what_we_create()
    path.mkdir(parents=parents, exist_ok=exist_ok, mode=0o700)


def ensure_private_state_dir(path: Path) -> None:
    make_private_dir(path, parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            path.chmod(0o700)
        except OSError:
            pass
