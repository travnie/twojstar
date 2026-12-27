from __future__ import annotations

import errno
import hashlib
import http.client
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import time
import urllib.parse
import urllib.request
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable, Iterator

from . import __version__
from .paths import (
    _is_safe_backend_executable,
    ensure_private_state_dir,
    managed_backend_path,
    resolve_backend,
    state_dir,
)
from .profiles import default_profile, list_profiles

RELEASES_API = "https://api.github.com/repos/SpaceMolt/client-v2/releases"
VERSION_RE = re.compile(r"SpaceMolt CLI v?([0-9]+(?:\.[0-9]+)+)", re.IGNORECASE)
USER_AGENT = f"spacemolt-smx/{__version__}"
# Last backend release exercised end-to-end, versus newest source-reviewed v2.
# Do not call source review a binary smoke test.
TESTED_BACKEND = "1.5.172"
SOURCE_REVIEWED_BACKEND = "1.5.172"
LOCK_TIMEOUT = 10.0
FILE_RETRY_TIMEOUT = 5.0
DOWNLOAD_TIMEOUT = 180.0
RELEASE_RESPONSE_MAX_BYTES = 5 * 1024 * 1024
RETRY_INTERVAL = 0.1


@dataclass(frozen=True)
class ReleaseAsset:
    name: str
    url: str
    digest: str | None = None
    size: int | None = None


@dataclass(frozen=True)
class ReleaseInfo:
    version: str
    tag: str
    asset: ReleaseAsset

    def as_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["asset"] = asdict(self.asset)
        return payload


def normalize_version(value: str) -> str:
    return value.strip().removeprefix("v")


def version_tuple(value: str) -> tuple[int, ...]:
    normalized = normalize_version(value)
    if not normalized or any(not part.isdigit() for part in normalized.split(".")):
        raise ValueError(f"invalid numeric version: {value!r}")
    return tuple(int(part) for part in normalized.split("."))


def compare_versions(current: str, latest: str) -> int:
    a = version_tuple(current)
    b = version_tuple(latest)
    width = max(len(a), len(b))
    aa = a + (0,) * (width - len(a))
    bb = b + (0,) * (width - len(b))
    return (aa > bb) - (aa < bb)


def platform_asset_name(system: str | None = None, machine: str | None = None) -> str:
    system = (system or platform.system()).casefold()
    machine = (machine or platform.machine()).casefold()

    x64 = machine in {"amd64", "x86_64", "x64"}
    arm64 = machine in {"arm64", "aarch64"}

    if system == "windows" and x64:
        return "spacemolt-client-v2-windows-x64.exe"
    if system == "linux" and x64:
        return "spacemolt-client-v2-linux-x64"
    if system == "linux" and arm64:
        return "spacemolt-client-v2-linux-arm64"
    if system in {"darwin", "macos"} and x64:
        return "spacemolt-client-v2-macos-x64"
    if system in {"darwin", "macos"} and arm64:
        return "spacemolt-client-v2-macos-arm64"
    raise ValueError(f"unsupported platform for managed backend: {system}/{machine}")


def _open_json(url: str, opener: Callable[..., Any] = urllib.request.urlopen) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={"Accept": "application/vnd.github+json", "User-Agent": USER_AGENT},
    )
    with opener(request, timeout=10) as response:
        payload = json.loads(b"".join(_response_chunks(response, 30, max_bytes=RELEASE_RESPONSE_MAX_BYTES)))
    if not isinstance(payload, dict):
        raise ValueError("release API returned a non-object payload")
    return payload


def fetch_release(
    version: str | None = None,
    *,
    asset_name: str | None = None,
    opener: Callable[..., Any] = urllib.request.urlopen,
    system: str | None = None,
    machine: str | None = None,
) -> ReleaseInfo:
    if version is None:
        api_url = f"{RELEASES_API}/latest"
    else:
        version_tuple(version)  # numeric only: nothing else reaches the URL
        api_url = f"{RELEASES_API}/tags/v{urllib.parse.quote(normalize_version(version))}"
    payload = _open_json(api_url, opener)
    tag = payload.get("tag_name")
    if not isinstance(tag, str) or not tag:
        raise ValueError("release has no tag_name")
    wanted = asset_name or platform_asset_name(system, machine)

    assets = payload.get("assets")
    if not isinstance(assets, list):
        raise ValueError("release has no assets")
    for row in assets:
        if not isinstance(row, dict) or row.get("name") != wanted:
            continue
        url = row.get("browser_download_url")
        if not isinstance(url, str) or not url.startswith("https://github.com/SpaceMolt/client-v2/"):
            raise ValueError(f"release asset has an unexpected download URL: {url!r}")
        digest = row.get("digest") if isinstance(row.get("digest"), str) else None
        size = row.get("size") if isinstance(row.get("size"), int) else None
        return ReleaseInfo(
            version=normalize_version(tag),
            tag=tag,
            asset=ReleaseAsset(name=wanted, url=url, digest=digest, size=size),
        )
    raise ValueError(f"release {tag} does not contain {wanted}")


def parse_backend_version(output: str) -> str | None:
    match = VERSION_RE.search(output)
    return match.group(1) if match else None


def backend_version(binary: str | Path) -> str:
    binary_str = str(binary)
    if not _is_safe_backend_executable(binary_str):
        raise RuntimeError(f"refusing to execute unsafe backend path: {binary_str!r}")

    proc = subprocess.run(
        [binary_str, "--version"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        timeout=15,
    )
    combined = f"{proc.stdout}\n{proc.stderr}"
    version = parse_backend_version(combined)
    if proc.returncode != 0 or not version:
        raise RuntimeError(f"could not verify SpaceMolt backend version: {combined.strip() or proc.returncode}")
    return version


def _response_chunks(response: Any, timeout: float, *, max_bytes: int | None = None) -> Iterator[bytes]:
    deadline = time.monotonic() + timeout
    received = 0
    read = getattr(response, "read1", response.read)
    while True:
        if time.monotonic() >= deadline:
            raise TimeoutError("backend HTTP response exceeded its time limit")
        chunk = read(1024 * 1024)
        if time.monotonic() >= deadline:
            raise TimeoutError("backend HTTP response exceeded its time limit")
        if not chunk:
            return
        received += len(chunk)
        if max_bytes is not None and received > max_bytes:
            raise RuntimeError("backend HTTP response exceeded its size limit")
        yield chunk


def _download_path(destination: Path) -> Path:
    if destination.suffix.casefold() == ".exe":
        return destination.with_name(f".{destination.stem}.{os.getpid()}.download.exe")
    return destination.with_name(f".{destination.name}.{os.getpid()}.download")


def download_release_asset(
    release: ReleaseInfo,
    destination: Path,
    *,
    opener: Callable[..., Any] = urllib.request.urlopen,
) -> Path:
    ensure_private_state_dir(destination.parent)
    temporary = _download_path(destination)
    request = urllib.request.Request(release.asset.url, headers={"User-Agent": USER_AGENT})
    hasher = hashlib.sha256()
    written = 0

    try:
        with opener(request, timeout=60) as response, temporary.open("wb") as handle:
            for chunk in _response_chunks(response, DOWNLOAD_TIMEOUT):
                handle.write(chunk)
                hasher.update(chunk)
                written += len(chunk)
                if release.asset.size is not None and written > release.asset.size:
                    raise RuntimeError(f"download exceeds release size for {release.asset.name}")

        if release.asset.size is not None and written != release.asset.size:
            raise RuntimeError(
                f"download size mismatch for {release.asset.name}: expected {release.asset.size}, got {written}"
            )

        digest = release.asset.digest
        if digest and digest.casefold().startswith("sha256:"):
            expected = digest.split(":", 1)[1].casefold()
            actual = hasher.hexdigest().casefold()
            if actual != expected:
                raise RuntimeError(f"SHA-256 mismatch for {release.asset.name}")

        if os.name != "nt":
            mode = temporary.stat().st_mode
            temporary.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        return temporary
    except BaseException:
        _discard_download(temporary)
        raise


def previous_backend_path(destination: Path) -> Path:
    return destination.with_name(f"{destination.stem}.prev{destination.suffix}")


def _sharing_busy(exc: OSError) -> bool:
    return (
        exc.errno in {errno.EAGAIN, errno.EBUSY, getattr(errno, "ETXTBSY", -1)}
        or getattr(exc, "winerror", None) in {32, 33}
    )


def _file_busy(exc: OSError) -> bool:
    return isinstance(exc, PermissionError) or _sharing_busy(exc)


def _retry_file(action: Callable[[], Any], description: str) -> Any:
    deadline = time.monotonic() + FILE_RETRY_TIMEOUT
    while True:
        try:
            return action()
        except OSError as exc:
            if not _file_busy(exc):
                raise
            if time.monotonic() >= deadline:
                raise RuntimeError(
                    f"{description}: file still locked or inaccessible; close the backend and retry"
                ) from exc
            time.sleep(RETRY_INTERVAL)


def _discard_download(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass  # do not mask the original failure; transaction cleanup retries later


@contextmanager
def _maintenance_lock(destination: Path) -> Iterator[None]:
    ensure_private_state_dir(destination.parent)
    lock = destination.with_name(f".{destination.name}.lock")
    # Keep the lock inode: unlinking it allows waiters to lock different files.
    with lock.open("a+b") as handle:
        deadline = time.monotonic() + LOCK_TIMEOUT
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                if not _file_busy(exc) and exc.errno != errno.EDEADLK:
                    raise
                if time.monotonic() >= deadline:
                    raise RuntimeError("another backend maintenance operation holds the lock; retry later") from exc
                time.sleep(RETRY_INTERVAL)
            else:
                break
        yield  # closing the handle releases the OS lock, even after a process crash


def _transaction_dir(destination: Path) -> Path:
    return destination.with_name(f".{destination.name}.transaction")


def _transaction_paths(destination: Path) -> tuple[Path, Path, Path]:
    root = _transaction_dir(destination)
    return root / destination.name, root / previous_backend_path(destination).name, root / "ready"


def _exists_strict(path: Path) -> bool:
    # Path.exists() suppresses unrelated stat errors on Python 3.14.
    # A locked/inaccessible file must never be treated as a consumed stage.
    try:
        path.stat()
    except FileNotFoundError:
        return False
    return True


def _recover_transaction(destination: Path) -> None:
    """Discard uncommitted staging or finish publishing a committed rollback copy."""
    root = _transaction_dir(destination)
    if not _exists_strict(root):
        return
    incoming, backup, ready = _transaction_paths(destination)
    if _exists_strict(ready) and not _exists_strict(incoming):
        # Atomic replacement consumed incoming; do not discard the only old binary.
        if _exists_strict(backup):
            try:
                _retry_file(lambda: os.replace(backup, previous_backend_path(destination)), "publish rollback copy")
            except (OSError, RuntimeError) as exc:
                raise RuntimeError(
                    f"backend already replaced, but rollback copy is pending in {root}; "
                    f"close the backend and run `smx backend recover`: {exc}"
                ) from exc
    # Remove the marker before deleting staging, so interrupted cleanup cannot
    # make an uncommitted transaction look committed.
    _retry_file(lambda: ready.unlink(missing_ok=True), "clear backend transaction marker")
    _retry_file(lambda: shutil.rmtree(root), "clean backend transaction")


def _current_version(destination: Path, version_reader: Callable[[str | Path], str]) -> str | None:
    if not _exists_strict(destination):
        return None
    try:
        return version_reader(destination)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("current backend version check timed out; close the backend and retry") from exc
    except OSError as exc:
        if _sharing_busy(exc):
            raise RuntimeError("current backend is locked; close it and retry") from exc
        # A non-executable/corrupt current binary can still be repaired.
        return None
    except (RuntimeError, subprocess.SubprocessError):
        return None


def _commit_transaction(destination: Path, current: str | None) -> None:
    incoming, backup, ready = _transaction_paths(destination)
    if current is not None:
        _retry_file(lambda: shutil.copy2(destination, backup), "stage rollback copy")
    ready.touch(exist_ok=False)
    _retry_file(lambda: os.replace(incoming, destination), "replace managed backend")


def install_backend(
    version: str | None = None,
    *,
    destination: Path | None = None,
    release: ReleaseInfo | None = None,
    opener: Callable[..., Any] = urllib.request.urlopen,
    version_reader: Callable[[str | Path], str] = backend_version,
) -> dict[str, Any]:
    destination = destination or managed_backend_path()
    with _maintenance_lock(destination):
        _recover_transaction(destination)
        release = release or fetch_release(version, opener=opener)
        if not release.asset.digest or not re.fullmatch(r"sha256:[0-9a-f]{64}", release.asset.digest, re.IGNORECASE):
            raise RuntimeError(f"release asset {release.asset.name} has no valid SHA-256 digest; refusing update")

        current = _current_version(destination, version_reader)
        order = None if current is None else compare_versions(current, release.version)
        if order == 0 or (version is None and order is not None and order > 0):
            return {
                "updated": False, "current": current, "latest": release.version,
                "path": str(destination), "reason": "already current",
            }

        incoming, _, _ = _transaction_paths(destination)
        incoming.parent.mkdir(mode=0o700)
        try:
            temporary = download_release_asset(release, incoming, opener=opener)
            downloaded = version_reader(temporary)
            if compare_versions(downloaded, release.version) != 0:
                raise RuntimeError(
                    f"downloaded backend version {downloaded} does not match release {release.version}"
                )
            _retry_file(lambda: os.replace(temporary, incoming), "stage verified backend")
            _commit_transaction(destination, current)
        except BaseException:
            # Leave recoverable staging on cleanup failure, preserving the original error.
            try:
                _recover_transaction(destination)
            except (OSError, RuntimeError):
                pass
            raise
        _recover_transaction(destination)

        return {
            "updated": True, "previous": current, "current": release.version,
            "latest": release.version, "path": str(destination), "asset": release.asset.name,
            "digest": release.asset.digest,
        }


def rollback_backend(
    *,
    destination: Path | None = None,
    version_reader: Callable[[str | Path], str] = backend_version,
) -> dict[str, Any]:
    """Swap managed and kept binaries, so a second rollback undoes the first."""
    destination = destination or managed_backend_path()
    with _maintenance_lock(destination):
        _recover_transaction(destination)
        previous = previous_backend_path(destination)
        if not _exists_strict(previous):
            raise RuntimeError("no previous backend kept; use `smx backend update --version X`")
        target = version_reader(previous)
        current = _current_version(destination, version_reader)
        incoming, _, _ = _transaction_paths(destination)
        incoming.parent.mkdir(mode=0o700)
        try:
            _retry_file(lambda: shutil.copy2(previous, incoming), "stage previous backend")
            _commit_transaction(destination, current)
        except BaseException:
            try:
                _recover_transaction(destination)
            except (OSError, RuntimeError):
                pass
            raise
        _recover_transaction(destination)
        return {"previous": current, "current": target, "path": str(destination)}


def recover_backend(*, destination: Path | None = None) -> dict[str, Any]:
    """Recover without downloading or accidentally reversing a completed swap."""
    destination = destination or managed_backend_path()
    with _maintenance_lock(destination):
        pending = _exists_strict(_transaction_dir(destination))
        _recover_transaction(destination)
        return {"recovered": pending, "path": str(destination)}


def backend_status(*, online: bool = True) -> dict[str, Any]:
    managed = managed_backend_path()
    resolved = resolve_backend()
    current: str | None = None
    error: str | None = None

    candidate = Path(resolved)
    try:
        if candidate.is_file() or shutil.which(str(candidate)):
            current = backend_version(candidate)
        else:
            error = f"backend not found: {resolved}"
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        error = str(exc)

    maintenance_error: str | None = None
    try:
        maintenance_pending = _exists_strict(_transaction_dir(managed))
    except OSError as exc:
        maintenance_pending = True  # cannot rule out an interrupted transaction
        maintenance_error = str(exc)

    payload: dict[str, Any] = {
        "resolved": resolved,
        "managed": str(managed),
        "managed_exists": managed.is_file(),
        "maintenance_pending": maintenance_pending,
        "current": current,
        "tested": TESTED_BACKEND,
        "source_reviewed": SOURCE_REVIEWED_BACKEND,
        "newer_than_tested": current is not None and compare_versions(current, TESTED_BACKEND) > 0,
        "error": error,
    }
    if maintenance_error is not None:
        payload["maintenance_error"] = maintenance_error
    if online:
        try:
            latest = fetch_release()
            payload["latest"] = latest.version
            payload["asset"] = latest.asset.name
            payload["update_available"] = current is None or compare_versions(current, latest.version) < 0
        except (OSError, RuntimeError, ValueError, http.client.HTTPException) as exc:
            payload["check_error"] = str(exc)
    return payload


def doctor_report(*, online: bool = False) -> dict[str, Any]:
    state = state_dir()
    profiles = list_profiles()
    backend = backend_status(online=online)
    session_errors = [str(row["name"]) for row in profiles if not row.get("session")]

    checks = [
        {
            "name": "backend",
            "ok": backend.get("error") is None,
            "detail": backend.get("error") or f"SpaceMolt CLI v{backend.get('current')}",
        },
        {
            "name": "state",
            "ok": state.is_dir(),
            "detail": str(state),
        },
        {
            "name": "profiles",
            "ok": not session_errors,
            "detail": (
                f"{len(profiles)} profile(s)"
                if not session_errors
                else f"profiles without session: {', '.join(session_errors)}"
            ),
            "warning": not profiles,
        },
    ]

    if backend.get("maintenance_pending"):
        checks.append({
            "name": "backend maintenance",
            "ok": True,
            "warning": True,
            "detail": (
                f"transaction state inaccessible: {backend['maintenance_error']}"
                if backend.get("maintenance_error")
                else "transaction active or interrupted; run `smx backend recover` when idle"
            ),
        })
    if backend.get("check_error"):
        checks.append({
            "name": "backend release check",
            "ok": False,
            "detail": backend["check_error"],
        })
    if backend.get("newer_than_tested"):
        advice = (
            "`smx backend rollback` undoes the last update"
            if backend["resolved"] == backend["managed"]
            and previous_backend_path(Path(backend["managed"])).is_file()
            else "`smx backend update --version X` installs another release"
        )
        checks.append(
            {
                "name": "backend version",
                "ok": True,
                "warning": True,
                "detail": f"v{backend.get('current')} is newer than tested v{TESTED_BACKEND}; {advice}",
            }
        )
    if os.environ.get("SPACEMOLT_SESSION"):
        checks.append(
            {
                "name": "session override",
                "ok": True,
                "warning": True,
                "detail": "SPACEMOLT_SESSION is set; profile isolation is bypassed for ordinary commands",
            }
        )
    if os.environ.get("SMX_BACKEND"):
        checks.append(
            {
                "name": "backend override",
                "ok": True,
                "warning": True,
                "detail": "SMX_BACKEND is set; managed backend updates will not change the active backend",
            }
        )

    healthy = all(check.get("ok", False) for check in checks if not check.get("warning"))
    return {
        "healthy": healthy,
        "state_dir": str(state),
        "default_profile": default_profile(),
        "profiles": profiles,
        "backend": backend,
        "checks": checks,
    }
