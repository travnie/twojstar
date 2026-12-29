import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from smx.paths import make_private_dir

ENV = {"USERNAME": "test", "USERDOMAIN": "BOX"}


class PrivateDirTests(unittest.TestCase):
    def test_windows_grants_the_current_account_once(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, ENV):
            path = Path(tmp) / "profile"
            done = subprocess.CompletedProcess([], 0)
            with mock.patch("smx.paths.subprocess.run", return_value=done) as run:
                make_private_dir(path, exist_ok=True, platform="win32")
                make_private_dir(path, exist_ok=True, platform="win32")
            run.assert_called_once()
            self.assertEqual(run.call_args.args[0][1:], [str(path), "/grant", "BOX\\test:(OI)(CI)F"])

    def test_other_platforms_run_nothing(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch("smx.paths.subprocess.run") as run:
            make_private_dir(Path(tmp) / "profile", platform="linux")
            run.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "needs NTFS permissions")
    def test_the_account_has_its_own_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "profile"
            make_private_dir(path)
            (path / "session.json").write_text("{}", encoding="utf-8")
            account = f"{os.environ['USERDOMAIN']}\\{os.environ['USERNAME']}".lower()
            for target in (path, path / "session.json"):
                listing = subprocess.run(
                    ["icacls", str(target)], capture_output=True, check=True, text=True, errors="replace"
                ).stdout
                self.assertIn(account, listing.lower())


if __name__ == "__main__":
    unittest.main()
