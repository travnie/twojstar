"""Muse adapter: generate, check, drift, refusal paths on a fixture repo."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import muse_adapter


def fixture(root: Path) -> Path:
    repo = root / "repo"
    plugin = repo / "plugins/demo"
    (plugin / "skills/hello").mkdir(parents=True)
    (plugin / "skills/hello/SKILL.md").write_text(
        '---\nname: "hello"\ndescription: "Say hello. Use for greetings."\n---\n# Hello\n'
    )
    (plugin / "mcp.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "docs": {
                        "type": "streamable-http",
                        "url": "https://example.com/mcp",
                    }
                }
            }
        )
    )
    reg = repo / ".agents/plugins"
    reg.mkdir(parents=True)
    (reg / "marketplace.json").write_text(
        json.dumps(
            {
                "name": "demo",
                "plugins": [
                    {
                        "name": "demo",
                        "source": {"source": "local", "path": "./plugins/demo"},
                        "category": "Developer Tools",
                    }
                ],
            }
        )
    )
    return repo


class MuseAdapterTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.repo = fixture(root)
        muse_adapter.SKILLS_ROOT = root / "custom-skills"
        muse_adapter.CONNECTORS_ROOT = root / "custom-connectors"
        self.cfg = {
            "repo": str(self.repo),
            "skills": {},
            "mcps": {"enabled": {"demo/docs": {"public": True, "tools": ["search"]}}},
        }

    def tearDown(self):
        self.tmp.cleanup()

    def plan(self):
        plugins = muse_adapter.registry(self.repo)
        return {
            **muse_adapter.skill_plan(self.cfg, plugins),
            **muse_adapter.connector_plan(self.cfg, plugins),
        }

    def test_write_then_check_ok_and_drift_detected(self):
        plan = self.plan()
        self.assertEqual(len(plan), 2)  # one skill + one connector
        self.assertEqual(muse_adapter.do_write(plan), 0)
        self.assertEqual(muse_adapter.do_check(plan), 0)
        skill = muse_adapter.SKILLS_ROOT / "twojstar_demo_hello/SKILL.md"
        skill.write_text(skill.read_text() + "tamper\n")
        self.assertEqual(muse_adapter.do_check(plan), 1)

    def test_refuses_hand_made_dir(self):
        dest = muse_adapter.SKILLS_ROOT / "twojstar_demo_hello"
        dest.mkdir(parents=True)
        (dest / "mine.md").write_text("hand-made")
        self.assertEqual(muse_adapter.do_write(self.plan()), 1)
        self.assertTrue((dest / "mine.md").exists())

    def test_auth_mcp_refused(self):
        self.cfg["mcps"]["enabled"]["demo/docs"] = {"public": False, "tools": []}
        with self.assertRaises(SystemExit):
            self.plan()


if __name__ == "__main__":
    unittest.main()
