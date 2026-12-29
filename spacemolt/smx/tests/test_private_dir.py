import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from smx.paths import _is_elevated_windows, make_private_dir


class PrivateDirTests(unittest.TestCase):
    def mode_used(self, *, elevated: bool) -> int:
        with mock.patch("smx.paths._is_elevated_windows", return_value=elevated):
            with mock.patch.object(Path, "mkdir") as mkdir:
                make_private_dir(Path("profile"))
        return mkdir.call_args.kwargs["mode"]

    def test_elevated_windows_inherits_permissions(self):
        self.assertEqual(self.mode_used(elevated=True), 0o777)

    def test_otherwise_the_directory_is_owner_only(self):
        self.assertEqual(self.mode_used(elevated=False), 0o700)

    @unittest.skipUnless(_is_elevated_windows(), "needs an elevated Windows process")
    def test_elevated_leaves_the_account_its_own_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "profile"
            make_private_dir(path)
            (path / "session.json").write_text("{}", encoding="utf-8")
            listing = subprocess.run(
                ["icacls", str(path / "session.json")], capture_output=True, check=True, text=True, errors="replace"
            ).stdout.lower()
            account = f"{os.environ['USERDOMAIN']}\\{os.environ['USERNAME']}".lower()
            self.assertIn(account, listing)


if __name__ == "__main__":
    unittest.main()
