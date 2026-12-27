import errno
import hashlib
import io
import json
import multiprocessing
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from smx.maintenance import (
    backend_status,
    _maintenance_lock,
    _transaction_paths,
    ReleaseAsset,
    ReleaseInfo,
    compare_versions,
    doctor_report,
    download_release_asset,
    fetch_release,
    install_backend,
    parse_backend_version,
    platform_asset_name,
    previous_backend_path,
    recover_backend,
    rollback_backend,
)


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def _probe_lock(destination):
    with patch("smx.maintenance.LOCK_TIMEOUT", 0):
        try:
            with _maintenance_lock(destination):
                pass
        except RuntimeError as exc:
            if "holds the lock" in str(exc):
                raise SystemExit(7) from exc
            raise


def _hold_lock(destination, ready, release):
    with _maintenance_lock(destination):
        ready.set()
        release.wait(60)


class MaintenanceTests(unittest.TestCase):
    def test_selects_platform_assets(self):
        self.assertEqual(
            platform_asset_name("Windows", "AMD64"),
            "spacemolt-client-v2-windows-x64.exe",
        )
        self.assertEqual(
            platform_asset_name("Linux", "aarch64"),
            "spacemolt-client-v2-linux-arm64",
        )
        self.assertEqual(
            platform_asset_name("Darwin", "arm64"),
            "spacemolt-client-v2-macos-arm64",
        )

    def test_compares_numeric_versions(self):
        self.assertLess(compare_versions("1.5.64", "1.5.65"), 0)
        self.assertEqual(compare_versions("v1.5.65", "1.5.65"), 0)
        self.assertGreater(compare_versions("1.6.0", "1.5.65"), 0)

    def test_parses_official_version_output(self):
        self.assertEqual(
            parse_backend_version("SpaceMolt CLI v1.5.65 (game API v2.0.0)"),
            "1.5.65",
        )

    def test_fetches_expected_release_asset(self):
        payload = {
            "tag_name": "v1.5.65",
            "assets": [
                {
                    "name": "spacemolt-client-v2-windows-x64.exe",
                    "browser_download_url": "https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-windows-x64.exe",
                    "digest": "sha256:abc",
                    "size": 123,
                }
            ],
        }

        def opener(*args, **kwargs):
            return Response(json.dumps(payload).encode())

        release = fetch_release(
            asset_name="spacemolt-client-v2-windows-x64.exe",
            opener=opener,
        )
        self.assertEqual(release.version, "1.5.65")
        self.assertEqual(release.asset.digest, "sha256:abc")
        self.assertEqual(release.asset.size, 123)

    def test_release_manifest_size_limit(self):
        with patch("smx.maintenance.RELEASE_RESPONSE_MAX_BYTES", 8), \
             self.assertRaisesRegex(RuntimeError, "exceeded its size limit"):
            fetch_release(opener=lambda *a, **k: Response(b" " * 9))

    def test_download_verifies_sha256_and_size(self):
        data = b"official-client"
        digest = hashlib.sha256(data).hexdigest()
        release = ReleaseInfo(
            version="1.5.65",
            tag="v1.5.65",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-windows-x64.exe",
                url="https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-windows-x64.exe",
                digest=f"sha256:{digest}",
                size=len(data),
            ),
        )

        def opener(*args, **kwargs):
            return Response(data)

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt.exe"
            downloaded = download_release_asset(release, destination, opener=opener)
            self.assertEqual(downloaded.read_bytes(), data)
            downloaded.unlink()

    def test_download_rejects_bad_digest_and_cleans_temp(self):
        data = b"tampered"
        release = ReleaseInfo(
            version="1.5.65",
            tag="v1.5.65",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-linux-x64",
                url="https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-linux-x64",
                digest="sha256:" + "0" * 64,
                size=len(data),
            ),
        )

        def opener(*args, **kwargs):
            return Response(data)

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            with self.assertRaises(RuntimeError):
                download_release_asset(release, destination, opener=opener)
            self.assertEqual(list(Path(tmp).iterdir()), [])


    def test_install_verifies_version_before_atomic_replace(self):
        data = b"verified-backend"
        digest = hashlib.sha256(data).hexdigest()
        release = ReleaseInfo(
            version="1.5.65",
            tag="v1.5.65",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-windows-x64.exe",
                url="https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-windows-x64.exe",
                digest=f"sha256:{digest}",
                size=len(data),
            ),
        )

        def opener(*args, **kwargs):
            return Response(data)

        def version_reader(path):
            return "1.5.65"

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt.exe"
            result = install_backend(
                destination=destination,
                release=release,
                opener=opener,
                version_reader=version_reader,
            )
            self.assertTrue(result["updated"])
            self.assertEqual(destination.read_bytes(), data)
            self.assertEqual(result["current"], "1.5.65")

    def test_install_skips_when_managed_backend_is_current(self):
        release = ReleaseInfo(
            version="1.5.65",
            tag="v1.5.65",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-linux-x64",
                url="https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-linux-x64",
                digest="sha256:" + "1" * 64,
            ),
        )

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"old-but-version-reader-says-current")

            def opener(*args, **kwargs):
                raise AssertionError("download should not run")

            result = install_backend(
                destination=destination,
                release=release,
                opener=opener,
                version_reader=lambda path: "1.5.65",
            )
            self.assertFalse(result["updated"])
            self.assertEqual(result["reason"], "already current")


    def test_status_reports_active_override_even_when_managed_backend_exists(self):
        with tempfile.TemporaryDirectory() as tmp:
            managed = Path(tmp) / "managed"
            override = Path(tmp) / "override"
            managed.write_bytes(b"managed")
            override.write_bytes(b"override")
            with patch("smx.maintenance.managed_backend_path", return_value=managed), \
                 patch("smx.maintenance.resolve_backend", return_value=str(override)), \
                 patch("smx.maintenance.backend_version", return_value="1.5.67") as reader:
                status = backend_status(online=False)
            reader.assert_called_once_with(override)
            self.assertEqual(status["resolved"], str(override))
            self.assertTrue(status["managed_exists"])

    def test_install_refuses_release_without_sha256(self):
        release = ReleaseInfo(
            version="1.5.65",
            tag="v1.5.65",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-linux-x64",
                url="https://github.com/SpaceMolt/client-v2/releases/download/v1.5.65/spacemolt-client-v2-linux-x64",
                digest=None,
            ),
        )
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            with self.assertRaises(RuntimeError):
                install_backend(
                    destination=destination,
                    release=release,
                    opener=lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("download should not run")),
                )

    @staticmethod
    def _release(version, data):
        digest = hashlib.sha256(data).hexdigest()
        return ReleaseInfo(
            version=version,
            tag=f"v{version}",
            asset=ReleaseAsset(
                name="spacemolt-client-v2-linux-x64",
                url="https://github.com/SpaceMolt/client-v2/releases/download/x/spacemolt-client-v2-linux-x64",
                digest=f"sha256:{digest}",
                size=len(data),
            ),
        )

    def test_fetch_exact_version_uses_tag_endpoint(self):
        urls = []
        payload = {
            "tag_name": "v1.5.80",
            "assets": [{
                "name": "spacemolt-client-v2-linux-x64",
                "browser_download_url": "https://github.com/SpaceMolt/client-v2/releases/download/v1.5.80/spacemolt-client-v2-linux-x64",
            }],
        }

        def opener(request, **kwargs):
            urls.append(request.full_url)
            return Response(json.dumps(payload).encode())

        release = fetch_release("v1.5.80", asset_name="spacemolt-client-v2-linux-x64", opener=opener)
        self.assertEqual(release.version, "1.5.80")
        self.assertTrue(urls[0].endswith("/releases/tags/v1.5.80"))

    def test_fetch_rejects_non_numeric_version_before_network(self):
        def opener(*args, **kwargs):
            raise AssertionError("network must not run")

        with self.assertRaises(ValueError):
            fetch_release("1.5.80/../../x", opener=opener)

    def test_exact_version_downgrades_and_keeps_previous(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"new")
            versions = {destination.read_bytes(): "1.5.93", b"old": "1.5.80"}
            result = install_backend(
                "1.5.80",
                destination=destination,
                release=self._release("1.5.80", b"old"),
                opener=lambda *a, **k: Response(b"old"),
                version_reader=lambda path: versions[Path(path).read_bytes()],
            )
            self.assertTrue(result["updated"])
            self.assertEqual(destination.read_bytes(), b"old")
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"new")

    def test_latest_never_downgrades(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"new")

            def opener(*args, **kwargs):
                raise AssertionError("download should not run")

            result = install_backend(
                destination=destination,
                release=self._release("1.5.80", b"old"),
                opener=opener,
                version_reader=lambda path: "1.5.93",
            )
            self.assertFalse(result["updated"])

    def test_unreadable_backend_does_not_replace_kept_previous(self):
        def reader(path):
            if Path(path).read_bytes() == b"broken":
                raise RuntimeError("broken")
            return "1.5.93"

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"broken")
            previous_backend_path(destination).write_bytes(b"good")
            install_backend(
                destination=destination,
                release=self._release("1.5.93", b"fresh"),
                opener=lambda *a, **k: Response(b"fresh"),
                version_reader=reader,
            )
            self.assertEqual(destination.read_bytes(), b"fresh")
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"good")

    def test_rollback_swaps_and_is_reversible(self):
        versions = {b"new": "1.5.93", b"old": "1.5.80"}

        def reader(path):
            return versions[Path(path).read_bytes()]

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"new")
            previous_backend_path(destination).write_bytes(b"old")

            result = rollback_backend(destination=destination, version_reader=reader)
            self.assertEqual((result["previous"], result["current"]), ("1.5.93", "1.5.80"))
            self.assertEqual(destination.read_bytes(), b"old")

            rollback_backend(destination=destination, version_reader=reader)
            self.assertEqual(destination.read_bytes(), b"new")
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), [".spacemolt.lock", "spacemolt", "spacemolt.prev"])

    def test_failed_replace_keeps_old_rollback_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            previous_backend_path(destination).write_bytes(b"older")
            with patch("smx.maintenance.os.replace", side_effect=OSError("busy")), \
                 self.assertRaises(OSError):
                install_backend(
                    destination=destination,
                    release=self._release("1.5.93", b"fresh"),
                    opener=lambda *a, **k: Response(b"fresh"),
                    version_reader=lambda path: "1.5.93" if Path(path).read_bytes() == b"fresh" else "1.5.80",
                )
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"older")
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), [".spacemolt.lock", "spacemolt", "spacemolt.prev"])

    def test_interrupted_rollback_keeps_only_copy_of_current(self):
        real_replace = os.replace
        calls = []

        def replace(source, target):
            calls.append(source)
            if len(calls) == 2:
                raise OSError("busy")
            real_replace(source, target)

        versions = {b"new": "1.5.93", b"old": "1.5.80"}
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"new")
            previous_backend_path(destination).write_bytes(b"old")
            with patch("smx.maintenance.os.replace", side_effect=replace), self.assertRaisesRegex(RuntimeError, "rollback copy is pending"):
                rollback_backend(
                    destination=destination,
                    version_reader=lambda path: versions[Path(path).read_bytes()],
                )
            self.assertEqual(destination.read_bytes(), b"old")
            self.assertEqual(Path(calls[1]).read_bytes(), b"new")
            self.assertTrue(recover_backend(destination=destination)["recovered"])
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"new")
            self.assertFalse(recover_backend(destination=destination)["recovered"])
            rollback_backend(destination=destination, version_reader=lambda path: versions[Path(path).read_bytes()])
            self.assertEqual(destination.read_bytes(), b"new")

    def _run_lock_probe(self, destination):
        process = multiprocessing.get_context("spawn").Process(target=_probe_lock, args=(destination,))
        process.start()
        try:
            process.join(10)
            self.assertFalse(process.is_alive(), "lock probe timed out")
            return process.exitcode
        finally:
            if process.is_alive():
                process.terminate()
                process.join(5)
            process.close()

    def test_lock_excludes_another_process_and_is_reusable(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            with _maintenance_lock(destination):
                self.assertEqual(self._run_lock_probe(destination), 7)
            self.assertEqual(self._run_lock_probe(destination), 0)

    def test_lock_releases_after_process_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            context = multiprocessing.get_context("spawn")
            ready, release = context.Event(), context.Event()
            process = context.Process(target=_hold_lock, args=(destination, ready, release))
            process.start()
            try:
                self.assertTrue(ready.wait(10), "child never acquired the lock")
                process.terminate()
                process.join(10)
                self.assertFalse(process.is_alive())
                self.assertNotEqual(process.exitcode, 0)
                with patch("smx.maintenance.LOCK_TIMEOUT", 0):
                    self.assertFalse(recover_backend(destination=destination)["recovered"])
            finally:
                if process.is_alive():
                    process.terminate()
                    process.join(5)
                process.close()

    def test_transient_replace_lock_is_retried(self):
        versions = {b"new": "1.5.93", b"old": "1.5.80"}
        real_replace = os.replace
        attempts = 0
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"old")

            def replace(source, target):
                nonlocal attempts
                if Path(target) == destination:
                    attempts += 1
                    if attempts == 1:
                        raise PermissionError("sharing violation")
                real_replace(source, target)

            with patch("smx.maintenance.os.replace", side_effect=replace), patch("smx.maintenance.time.sleep"):
                result = install_backend(
                    destination=destination, release=self._release("1.5.93", b"new"),
                    opener=lambda *a, **k: Response(b"new"),
                    version_reader=lambda p: versions[Path(p).read_bytes()],
                )
            self.assertTrue(result["updated"])
            self.assertEqual(attempts, 2)
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"old")

    def test_persistent_replace_lock_preserves_both_versions(self):
        versions = {b"new": "1.5.93", b"old": "1.5.80"}
        real_replace = os.replace
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"old")
            previous_backend_path(destination).write_bytes(b"older")

            def replace(source, target):
                if Path(target) == destination:
                    raise PermissionError("sharing violation")
                real_replace(source, target)

            with patch("smx.maintenance.os.replace", side_effect=replace), \
                 patch("smx.maintenance.FILE_RETRY_TIMEOUT", 0), \
                 self.assertRaisesRegex(RuntimeError, "still locked"):
                install_backend(
                    destination=destination, release=self._release("1.5.93", b"new"),
                    opener=lambda *a, **k: Response(b"new"),
                    version_reader=lambda p: versions[Path(p).read_bytes()],
                )
            self.assertEqual(destination.read_bytes(), b"old")
            self.assertEqual(previous_backend_path(destination).read_bytes(), b"older")
            self.assertFalse(recover_backend(destination=destination)["recovered"])

    @staticmethod
    def _stage_interrupted_transaction(destination, *, committed=False):
        incoming, backup, ready = _transaction_paths(destination)
        incoming.parent.mkdir()
        if not committed:
            incoming.write_bytes(b"new")
        backup.write_bytes(b"old" if committed else b"current")
        ready.touch()
        return incoming, backup, ready

    def test_crash_recovery_discards_uncommitted_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            previous = previous_backend_path(destination)
            previous.write_bytes(b"older")
            incoming, _, _ = self._stage_interrupted_transaction(destination)
            self.assertTrue(recover_backend(destination=destination)["recovered"])
            self.assertEqual(destination.read_bytes(), b"current")
            self.assertEqual(previous.read_bytes(), b"older")
            self.assertFalse(incoming.parent.exists())

    def test_recovery_does_not_treat_inaccessible_stage_as_missing(self):
        real_stat = Path.stat
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            previous = previous_backend_path(destination)
            previous.write_bytes(b"older")
            incoming, _, ready = self._stage_interrupted_transaction(destination)

            def locked_stat(path, *args, **kwargs):
                if path == incoming:
                    raise PermissionError("locked stage")
                return real_stat(path, *args, **kwargs)

            with patch.object(Path, "stat", locked_stat), self.assertRaises(PermissionError):
                recover_backend(destination=destination)
            self.assertEqual(previous.read_bytes(), b"older")
            self.assertEqual(destination.read_bytes(), b"current")
            self.assertTrue(ready.is_file())
            self.assertTrue(recover_backend(destination=destination)["recovered"])

    def test_install_recovers_committed_transaction_before_current_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"new")
            previous = previous_backend_path(destination)
            previous.write_bytes(b"older")
            incoming, _, _ = self._stage_interrupted_transaction(destination, committed=True)
            result = install_backend(
                destination=destination, release=self._release("1.5.93", b"new"),
                version_reader=lambda p: "1.5.93",
                opener=lambda *a, **k: self.fail("already current; no asset download"),
            )
            self.assertFalse(result["updated"])
            self.assertEqual(previous.read_bytes(), b"old")
            self.assertFalse(incoming.parent.exists())

    def test_download_timeout_preserves_current_and_previous(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            previous = previous_backend_path(destination)
            previous.write_bytes(b"older")
            with patch("smx.maintenance.DOWNLOAD_TIMEOUT", 0), self.assertRaises(TimeoutError):
                install_backend(
                    destination=destination, release=self._release("1.5.93", b"new"),
                    opener=lambda *a, **k: Response(b"new"),
                    version_reader=lambda p: "1.5.80",
                )
            self.assertEqual(destination.read_bytes(), b"current")
            self.assertEqual(previous.read_bytes(), b"older")
            self.assertFalse(_transaction_paths(destination)[0].parent.exists())

    def test_update_repairs_non_executable_backend_without_losing_previous(self):
        def reader(path):
            if Path(path).read_bytes() == b"broken":
                raise PermissionError(errno.EACCES, "not executable")
            return "1.5.93"

        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"broken")
            previous = previous_backend_path(destination)
            previous.write_bytes(b"good")
            result = install_backend(
                destination=destination, release=self._release("1.5.93", b"new"),
                opener=lambda *a, **k: Response(b"new"), version_reader=reader,
            )
            self.assertTrue(result["updated"])
            self.assertEqual(destination.read_bytes(), b"new")
            self.assertEqual(previous.read_bytes(), b"good")

    def test_version_probe_sharing_violation_aborts_update(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")

            def reader(path):
                raise OSError(errno.EBUSY, "sharing violation")

            with self.assertRaisesRegex(RuntimeError, "current backend is locked"):
                install_backend(
                    destination=destination, release=self._release("1.5.93", b"new"),
                    opener=lambda *a, **k: self.fail("should not download"), version_reader=reader,
                )
            self.assertEqual(destination.read_bytes(), b"current")

    def test_version_probe_timeout_preserves_backend(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            with self.assertRaisesRegex(RuntimeError, "version check timed out"):
                install_backend(
                    destination=destination, release=self._release("1.5.93", b"new"),
                    opener=lambda *a, **k: self.fail("should not download"),
                    version_reader=lambda p: (_ for _ in ()).throw(subprocess.TimeoutExpired("backend", 15)),
                )
            self.assertEqual(destination.read_bytes(), b"current")

    def test_status_reports_inaccessible_transaction_state(self):
        real_stat = Path.stat
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            transaction = _transaction_paths(destination)[0].parent

            def locked_stat(path, *args, **kwargs):
                if path == transaction:
                    raise PermissionError("locked transaction")
                return real_stat(path, *args, **kwargs)

            with patch("smx.maintenance.managed_backend_path", return_value=destination), \
                 patch("smx.maintenance.resolve_backend", return_value=str(destination)), \
                 patch("smx.maintenance.backend_version", return_value="1.5.80"), \
                 patch.object(Path, "stat", locked_stat):
                result = backend_status(online=False)
            self.assertTrue(result["maintenance_pending"])
            self.assertIn("locked transaction", result["maintenance_error"])
            self.assertEqual(result["current"], "1.5.80")

    def test_online_check_failure_preserves_local_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "spacemolt"
            destination.write_bytes(b"current")
            with patch("smx.maintenance.resolve_backend", return_value=str(destination)), \
                 patch("smx.maintenance.backend_version", return_value="1.5.80"), \
                 patch("smx.maintenance.fetch_release", side_effect=TimeoutError("offline")):
                result = backend_status()
            self.assertEqual(result["current"], "1.5.80")
            self.assertEqual(result["check_error"], "offline")

    def test_doctor_offers_rollback_only_when_copy_exists(self):
        def advice(kept, override=None):
            with tempfile.TemporaryDirectory() as tmp:
                managed = Path(tmp) / "spacemolt"
                if kept:
                    previous_backend_path(managed).write_bytes(b"old")
                status = {"managed": str(managed), "resolved": override or str(managed),
                          "current": "999.0.0", "newer_than_tested": True}
                with patch("smx.maintenance.backend_status", return_value=status), \
                     patch("smx.maintenance.list_profiles", return_value=[]):
                    checks = doctor_report()["checks"]
            return {check["name"]: check["detail"] for check in checks}["backend version"]

        self.assertIn("backend rollback", advice(True))
        self.assertNotIn("backend rollback", advice(False))
        self.assertNotIn("backend rollback", advice(True, override="/opt/spacemolt"))

    def test_rollback_without_previous_fails_clearly(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(RuntimeError, "no previous backend"):
            rollback_backend(destination=Path(tmp) / "spacemolt")

    def test_previous_path_stays_executable_on_windows(self):
        self.assertEqual(previous_backend_path(Path("spacemolt.exe")).name, "spacemolt.prev.exe")

    def test_status_flags_backend_newer_than_tested(self):
        with tempfile.TemporaryDirectory() as tmp:
            backend = Path(tmp) / "spacemolt"
            backend.write_bytes(b"x")
            with (
                patch("smx.maintenance.resolve_backend", return_value=str(backend)),
                patch.multiple("smx.maintenance", TESTED_BACKEND="1.5.100", SOURCE_REVIEWED_BACKEND="1.5.101"),
                patch("smx.maintenance.backend_version", return_value="1.5.100") as version,
            ):
                self.assertFalse(backend_status(online=False)["newer_than_tested"])
                version.return_value = "1.5.101"
                status = backend_status(online=False)
            self.assertTrue(status["newer_than_tested"])
            self.assertEqual(status["tested"], "1.5.100")
            self.assertEqual(status["source_reviewed"], "1.5.101")


if __name__ == "__main__":
    unittest.main()
