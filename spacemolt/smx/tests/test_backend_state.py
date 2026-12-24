import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from smx.cli import Backend, main


class BackendStateTests(unittest.TestCase):
    def test_backend_injects_private_session_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "state"
            captured = {}

            class Proc:
                returncode = 0
                stdout = ""
                stderr = ""

            def fake_run(command, **kwargs):
                captured["command"] = command
                captured["env"] = kwargs["env"]
                return Proc()

            with patch.dict(os.environ, {"SMX_STATE_DIR": str(state)}, clear=True):
                with patch("smx.cli.subprocess.run", side_effect=fake_run):
                    Backend(binary="spacemolt").run(["get_status"])

            self.assertEqual(
                captured["env"]["SPACEMOLT_SESSION"],
                str((state / "spacemolt-session.json").resolve()),
            )
            self.assertTrue(state.is_dir())


    def test_profile_gets_its_own_session_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "state"
            captured = {}

            class Proc:
                returncode = 0
                stdout = ""
                stderr = ""

            def fake_run(command, **kwargs):
                captured["env"] = kwargs["env"]
                return Proc()

            with patch.dict(os.environ, {"SMX_STATE_DIR": str(state)}, clear=True):
                with patch("smx.cli.subprocess.run", side_effect=fake_run):
                    Backend(binary="spacemolt", profile="Claude").run(["get_status"])

            self.assertEqual(
                captured["env"]["SPACEMOLT_SESSION"],
                str((state / "profiles" / "claude" / "session.json").resolve()),
            )

    def test_explicit_session_path_is_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            wanted = str(Path(tmp) / "mine.json")
            captured = {}

            class Proc:
                returncode = 0
                stdout = ""
                stderr = ""

            def fake_run(command, **kwargs):
                captured["env"] = kwargs["env"]
                return Proc()

            with patch.dict(os.environ, {"SPACEMOLT_SESSION": wanted}, clear=True):
                with patch("smx.cli.subprocess.run", side_effect=fake_run):
                    Backend(binary="spacemolt").run(["get_status"])

            self.assertEqual(captured["env"]["SPACEMOLT_SESSION"], wanted)

    def test_backend_output_is_decoded_as_utf8(self):
        captured = {}

        class Proc:
            returncode = 0
            stdout = ""
            stderr = ""

        def fake_run(command, **kwargs):
            captured.update(kwargs)
            return Proc()

        with tempfile.TemporaryDirectory() as tmp:
            session = str(Path(tmp) / "s.json")
            with patch.dict(os.environ, {"SPACEMOLT_SESSION": session}, clear=True), \
                    patch("smx.cli.subprocess.run", side_effect=fake_run):
                Backend(binary="spacemolt").run(["get_guide"])

        self.assertEqual(captured["encoding"], "utf-8")

    def test_output_survives_an_ansi_redirect(self):
        raw = io.BytesIO()
        ansi = io.TextIOWrapper(raw, encoding="cp1252")
        with patch("sys.stdout", ansi), patch("smx.cli._main", side_effect=lambda argv: print("Sol → Sirius") or 0):
            self.assertEqual(main([]), 0)
            ansi.flush()

        self.assertIn("Sol → Sirius", raw.getvalue().decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
