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

    def test_nested_pycache_not_generated(self):
        cache = self.repo / "plugins/demo/skills/hello/scripts/__pycache__"
        cache.mkdir(parents=True)
        (cache / "x.cpython-312.pyc").write_bytes(b"\x00")
        plan = self.plan()
        self.assertEqual(muse_adapter.do_write(plan), 0)
        self.assertEqual(muse_adapter.do_check(plan), 0)

    def test_conflict_preflight_preserves_stale(self):
        plan = self.plan()
        self.assertEqual(muse_adapter.do_write(plan), 0)
        # Drop the connector from the plan (stale) and block the skill dest
        # with a hand-made dir: refused write must delete nothing.
        skill_dest = muse_adapter.SKILLS_ROOT / "twojstar_demo_hello"
        import shutil

        shutil.rmtree(skill_dest)
        skill_dest.mkdir()
        (skill_dest / "mine.md").write_text("hand-made")
        skill_only = {k: v for k, v in plan.items() if "custom-skills" in str(k)}
        self.assertEqual(muse_adapter.do_write(skill_only), 1)
        stale = muse_adapter.CONNECTORS_ROOT / "custom.twojstar-demo-docs"
        self.assertTrue((stale / muse_adapter.MARKER).exists())

    def test_connector_doc_uses_configured_root_and_source(self):
        plugin = self.repo / "plugins/demo"
        (plugin / "mcp.json").rename(plugin / ".mcp.json")
        plan = self.plan()
        self.assertEqual(muse_adapter.do_write(plan), 0)
        doc = (
            muse_adapter.CONNECTORS_ROOT / "custom.twojstar-demo-docs/CONNECTOR.md"
        ).read_text()
        self.assertIn(str(muse_adapter.CONNECTORS_ROOT), doc)
        self.assertIn(".mcp.json", doc)
        self.assertNotIn("~/workspace/custom-connectors", doc)

    def test_unknown_mcp_key_refused_cleanly(self):
        self.cfg["mcps"]["enabled"] = {"nope/docs": {"public": True, "tools": []}}
        with self.assertRaises(SystemExit):
            self.plan()

    def test_auth_mcp_refused(self):
        self.cfg["mcps"]["enabled"]["demo/docs"] = {"public": False, "tools": []}
        with self.assertRaises(SystemExit):
            self.plan()


if __name__ == "__main__":
    unittest.main()
