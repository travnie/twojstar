import io
import os
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

from smx.cli import Backend, cmd_backend, cmd_doctor
from smx.paths import managed_backend_path


class MaintenanceCliTests(unittest.TestCase):
    def test_doctor_returns_success_for_healthy_report(self):
        report = {
            "healthy": True,
            "checks": [{"name": "backend", "ok": True, "detail": "SpaceMolt CLI v1.5.65"}],
            "backend": {"current": "1.5.65"},
        }
        stdout = io.StringIO()
        with patch("smx.cli.doctor_report", return_value=report), redirect_stdout(stdout):
            rc = cmd_doctor([])

        self.assertEqual(rc, 0)
        self.assertIn("backend", stdout.getvalue())

    def test_doctor_online_prints_update_hint(self):
        report = {
            "healthy": True,
            "checks": [{"name": "backend", "ok": True, "detail": "SpaceMolt CLI v1.5.64"}],
            "backend": {
                "current": "1.5.64",
                "latest": "1.5.65",
                "update_available": True,
            },
        }
        stdout = io.StringIO()
        with patch("smx.cli.doctor_report", return_value=report) as doctor, redirect_stdout(stdout):
            rc = cmd_doctor(["--online"])

        self.assertEqual(rc, 0)
        doctor.assert_called_once_with(online=True)
        self.assertIn("update available", stdout.getvalue())

    def test_backend_check_uses_online_status(self):
        payload = {
            "resolved": "spacemolt",
            "managed": "/state/bin/spacemolt",
            "current": "1.5.64",
            "latest": "1.5.65",
            "update_available": True,
            "error": None,
        }
        stdout = io.StringIO()
        with patch("smx.cli.backend_status", return_value=payload) as status, redirect_stdout(stdout):
            rc = cmd_backend(["check"])

        self.assertEqual(rc, 0)
        status.assert_called_once_with(online=True)
        self.assertIn("update    yes", stdout.getvalue())

    def test_newer_backend_status_and_check_are_quiet(self):
        payload = {
            "resolved": "spacemolt", "managed": "/state/backend",
            "current": "1.5.181", "tested": "1.5.172", "source_reviewed": "1.5.172",
            "newer_than_tested": True, "error": None,
        }
        for action in ("status", "check"):
            with self.subTest(action=action):
                stdout, stderr = io.StringIO(), io.StringIO()
                with patch("smx.cli.backend_status", return_value=payload), \
                     redirect_stdout(stdout), redirect_stderr(stderr):
                    rc = cmd_backend([action])
                self.assertEqual(rc, 0)
                self.assertEqual(stderr.getvalue(), "")
                self.assertIn("tested    1.5.172", stdout.getvalue())
                self.assertNotIn("warning", stdout.getvalue())

    def test_doctor_prints_compatibility_baseline_without_warning(self):
        report = {
            "healthy": True,
            "checks": [{"name": "backend", "ok": True, "detail": "SpaceMolt CLI v1.5.181"}],
            "backend": {"current": "1.5.181", "tested": "1.5.172",
                        "source_reviewed": "1.5.172", "newer_than_tested": True},
        }
        stdout = io.StringIO()
        with patch("smx.cli.doctor_report", return_value=report), redirect_stdout(stdout):
            self.assertEqual(cmd_doctor([]), 0)
        self.assertIn("last tested v1.5.172", stdout.getvalue())
        self.assertNotIn("!", stdout.getvalue())

    def test_backend_update_prints_verified_result(self):
        payload = {
            "updated": True,
            "previous": "1.5.64",
            "current": "1.5.65",
            "path": "/state/bin/spacemolt",
            "digest": "sha256:abc",
        }
        stdout = io.StringIO()
        with patch("smx.cli.install_backend", return_value=payload), redirect_stdout(stdout):
            rc = cmd_backend(["update"])

        self.assertEqual(rc, 0)
        self.assertIn("1.5.64 -> 1.5.65", stdout.getvalue())
        self.assertIn("sha256:abc", stdout.getvalue())

    def test_backend_update_reports_failure_cleanly(self):
        stderr = io.StringIO()
        with patch("smx.cli.install_backend", side_effect=RuntimeError("bad digest")), redirect_stderr(stderr):
            rc = cmd_backend(["update"])

        self.assertEqual(rc, 1)
        self.assertIn("bad digest", stderr.getvalue())

    def test_backend_update_passes_exact_version(self):
        payload = {"updated": False, "current": "1.5.80", "path": "/state/bin/spacemolt"}
        with patch("smx.cli.install_backend", return_value=payload) as install, redirect_stdout(io.StringIO()):
            rc = cmd_backend(["update", "--version", "1.5.80"])
        self.assertEqual(rc, 0)
        install.assert_called_once_with("1.5.80")

    def test_backend_rollback_prints_swap(self):
        payload = {"previous": "1.5.93", "current": "1.5.80", "path": "/state/bin/spacemolt"}
        stdout = io.StringIO()
        with patch("smx.cli.rollback_backend", return_value=payload), redirect_stdout(stdout):
            rc = cmd_backend(["rollback"])
        self.assertEqual(rc, 0)
        self.assertIn("1.5.93 -> 1.5.80", stdout.getvalue())

    def test_backend_rollback_reports_failure_cleanly(self):
        stderr = io.StringIO()
        with patch("smx.cli.rollback_backend", side_effect=RuntimeError("no previous backend")), redirect_stderr(stderr):
            rc = cmd_backend(["rollback"])
        self.assertEqual(rc, 1)
        self.assertIn("no previous backend", stderr.getvalue())

    def test_recover_reports_result_without_update(self):
        stdout = io.StringIO()
        with patch("smx.cli.recover_backend", return_value={"recovered": True, "path": "/state/backend"}), \
             patch("smx.cli.install_backend") as install, redirect_stdout(stdout):
            self.assertEqual(cmd_backend(["recover"]), 0)
        install.assert_not_called()
        self.assertIn("recovered backend maintenance", stdout.getvalue())

    def test_online_check_failure_is_visible_with_local_version(self):
        stdout = io.StringIO()
        payload = {"resolved": "spacemolt", "managed": "/state/backend",
                   "current": "1.5.80", "error": None, "check_error": "timeout"}
        with patch("smx.cli.backend_status", return_value=payload), redirect_stdout(stdout):
            self.assertEqual(cmd_backend(["check"]), 1)
        self.assertIn("1.5.80", stdout.getvalue())
        self.assertIn("timeout", stdout.getvalue())

    def test_interrupted_maintenance_returns_130(self):
        stderr = io.StringIO()
        with patch("smx.cli.install_backend", side_effect=KeyboardInterrupt), redirect_stderr(stderr):
            self.assertEqual(cmd_backend(["update"]), 130)
        self.assertIn("backend recover", stderr.getvalue())


class FirstRunTests(unittest.TestCase):
    @staticmethod
    def _run(*, tty, answer="y\n", installed=True, interactive=True):
        missing = FileNotFoundError()
        done = subprocess.CompletedProcess([], 0, "ok\n", "")
        stdin = io.StringIO(answer)
        stdin.isatty = lambda: tty
        stderr = io.StringIO()
        stderr.isatty = lambda: tty
        env = {k: v for k, v in os.environ.items() if k != "SMX_BACKEND"}
        with tempfile.TemporaryDirectory() as tmp, \
             patch.dict(os.environ, {**env, "SMX_STATE_DIR": tmp}, clear=True), \
             patch("sys.stdin", stdin), patch("sys.stderr", stderr), \
             patch("smx.cli.subprocess.run", side_effect=[missing, done]) as run, \
             patch("smx.cli.install_backend") as install:
            managed = managed_backend_path()

            def fake_install():
                if not installed:
                    raise RuntimeError("offline")
                managed.parent.mkdir(parents=True, exist_ok=True)
                managed.touch()
                return {"current": "1.5.93"}

            install.side_effect = fake_install
            result = Backend(interactive=interactive).run(["get_status"])
            retried = run.call_args_list[-1].args[0][0]
            result.retried_managed = retried == str(managed)
        return result, install, run, stderr.getvalue()

    def test_terminal_user_can_install_and_command_retries(self):
        result, install, run, _ = self._run(tty=True)
        self.assertEqual((result.returncode, result.stdout), (0, "ok\n"))
        install.assert_called_once_with()
        self.assertEqual(run.call_count, 2)
        self.assertTrue(result.retried_managed)

    def test_eof_at_prompt_is_not_consent(self):
        result, install, _, _ = self._run(tty=True, answer="")
        self.assertEqual(result.returncode, 127)
        install.assert_not_called()

    def test_declining_keeps_clear_error(self):
        result, install, _, _ = self._run(tty=True, answer="n\n")
        self.assertEqual(result.returncode, 127)
        self.assertIn("smx backend update", result.stderr)
        install.assert_not_called()

    def test_agents_without_terminal_never_download(self):
        result, install, _, output = self._run(tty=False)
        self.assertEqual(result.returncode, 127)
        self.assertEqual(output, "")
        install.assert_not_called()

    def test_parallel_workers_never_prompt(self):
        result, install, _, _ = self._run(tty=True, interactive=False)
        self.assertEqual(result.returncode, 127)
        install.assert_not_called()

    def test_failed_install_keeps_clear_error(self):
        result, _, _, output = self._run(tty=True, installed=False)
        self.assertEqual(result.returncode, 127)
        self.assertIn("offline", output)


if __name__ == "__main__":
    unittest.main()
