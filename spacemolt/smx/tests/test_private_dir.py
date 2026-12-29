import os
import subprocess
import tempfile
import unittest
import uuid
from pathlib import Path

from smx.paths import make_private_dir


@unittest.skipUnless(os.name == "nt", "Windows ownership")
class PrivateDirTests(unittest.TestCase):
    def test_what_is_created_belongs_to_the_account(self):
        # not tempfile.mkdtemp: it makes a 0o700 directory of its own before the process is set up
        path = Path(tempfile.gettempdir()) / f"smx-owner-{uuid.uuid4().hex}"
        make_private_dir(path)
        session = path / "session.json"
        try:
            session.write_text("{}", encoding="utf-8")
            account = f"{os.environ['USERDOMAIN']}\\{os.environ['USERNAME']}".lower()
            # Windows PowerShell cannot load Get-Acl with a PSModulePath inherited from PowerShell 7
            env = {key: value for key, value in os.environ.items() if key.upper() != "PSMODULEPATH"}
            for target in (path, session):
                owner = subprocess.run(
                    ["powershell", "-NoProfile", "-Command", "(Get-Acl -LiteralPath $env:SMX_TARGET).Owner"],
                    capture_output=True,
                    check=True,
                    env={**env, "SMX_TARGET": str(target)},
                    text=True,
                ).stdout.strip()
                self.assertEqual(owner.lower(), account)
        finally:
            session.unlink(missing_ok=True)
            path.rmdir()


if __name__ == "__main__":
    unittest.main()
