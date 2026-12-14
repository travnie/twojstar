"""Muse adapter: generate, check, drift, refusal paths on a fixture repo."""

from __future__ import annotations

import ast
import json
import re
import runpy
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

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

    def test_registry_path_escape_refused(self):
        reg = self.repo / ".agents/plugins/marketplace.json"
        data = json.loads(reg.read_text())
        data["plugins"][0]["source"]["path"] = "../outside"
        reg.write_text(json.dumps(data))
        with self.assertRaises(SystemExit):
            muse_adapter.registry(self.repo)

    def test_frontmatter_description_variants(self):
        skill = self.repo / "plugins/demo/skills/hello/SKILL.md"
        skill.write_text("---\ndescription: 'Single quoted.'\n---\n# Hi\n")
        self.assertEqual(muse_adapter.frontmatter_description(skill), "Single quoted.")
        skill.write_text(
            "---\ndescription: >\n  Folded line one\n  line two.\n---\n# Hi\n"
        )
        self.assertEqual(
            muse_adapter.frontmatter_description(skill), "Folded line one line two."
        )

    def test_symlink_and_source_skill_yaml(self):
        hello = self.repo / "plugins/demo/skills/hello"
        outside = Path(self.tmp.name) / "outside.txt"
        outside.write_text("secret")
        (hello / "link.txt").symlink_to(outside)
        (hello / "skill.yaml").write_text('name: "authored"\n')
        plan = self.plan()
        files = next(v["files"] for v in plan.values() if v["meta"]["kind"] == "skill")
        self.assertNotIn("link.txt", files)
        self.assertEqual(files["skill.yaml"], b'name: "authored"\n')

    def test_unknown_skill_plugin_refused(self):
        self.cfg["skills"] = {"plugins": ["nope"]}
        with self.assertRaises(SystemExit):
            muse_adapter.skill_plan(self.cfg, muse_adapter.registry(self.repo))

    def test_block_description_blank_line_and_agents_resources(self):
        hello = self.repo / "plugins/demo/skills/hello"
        (hello / "SKILL.md").write_text(
            "---\ndescription: |\n  Line one.\n\n  Line two.\n---\n# Hi\n"
        )
        self.assertEqual(
            muse_adapter.frontmatter_description(hello / "SKILL.md"),
            "Line one. Line two.",
        )
        (hello / "agents").mkdir()
        (hello / "agents/grader.md").write_text("grade")
        (hello / "agents/openai.yaml").write_text("host: meta")
        plan = self.plan()
        files = next(v["files"] for v in plan.values() if v["meta"]["kind"] == "skill")
        self.assertIn("agents/grader.md", files)
        self.assertNotIn("agents/openai.yaml", files)

    def test_load_config_outside_repo_and_bad_shapes(self):
        good = Path(self.tmp.name) / "muse-adapter.json"
        good.write_text('{"skills_root": "elsewhere"}')
        self.assertEqual(muse_adapter.load_config(good)["skills_root"], "elsewhere")
        for name, content in [("list.json", "[]"), ("bad.json", "{nope")]:
            bad = Path(self.tmp.name) / name
            bad.write_text(content)
            with self.assertRaises(SystemExit):
                muse_adapter.load_config(bad)
        with self.assertRaises(SystemExit):
            muse_adapter.load_config(Path(self.tmp.name) / "missing.json")

    def test_unknown_skill_filters_refused(self):
        for scfg in (
            {"plugins": ["all"]},
            {"plugins": "demo"},
            {"exclude": ["demo/nope"]},
            {"exclude": "demo/hello"},
        ):
            self.cfg["skills"] = scfg
            with self.subTest(scfg=scfg), self.assertRaises(SystemExit):
                self.plan()

    def test_generated_client_accepts_endpoint_query(self):
        mcp = self.repo / "plugins/demo/mcp.json"
        mcp.write_text(mcp.read_text().replace("/mcp", "/mcp?preset=full"))
        source = next(
            v["files"]["bin/client.py"].decode()
            for v in self.plan().values()
            if v["meta"]["kind"] == "connector"
        )
        creds = types.ModuleType("dynamic_credentials")
        creds.DynamicCredentialError = RuntimeError
        creds.dynamic_credential_entry = None
        stubs = {"requests": types.ModuleType("requests"), "dynamic_credentials": creds}
        client = Path(self.tmp.name) / "client.py"
        client.write_text(source)
        with (
            mock.patch.dict(sys.modules, stubs),
            mock.patch.object(sys, "path", [*sys.path]),
        ):
            ns = runpy.run_path(str(client))
        self.assertEqual(ns["Client"]().host, "example.com")

    def test_description_backslash_yaml_safe(self):
        hello = self.repo / "plugins/demo/skills/hello"
        (hello / "SKILL.md").write_text(
            '---\ndescription: "Match \\d digits."\n---\n# Hi\n'
        )
        plan = self.plan()
        files = next(v["files"] for v in plan.values() if v["meta"]["kind"] == "skill")
        self.assertIn(b"\\\\d", files["skill.yaml"])

    def test_load_config_expands_tilde(self):
        home_cfg = Path(self.tmp.name) / "tilde.json"
        home_cfg.write_text('{"skills_root": "tilde"}')
        with mock.patch.dict("os.environ", {"HOME": self.tmp.name}):
            cfg = muse_adapter.load_config(Path("~/tilde.json"))
        self.assertEqual(cfg["skills_root"], "tilde")

    def test_auth_mcp_refused(self):
        self.cfg["mcps"]["enabled"]["demo/docs"] = {"public": False, "tools": []}
        with self.assertRaises(SystemExit):
            self.plan()

    def test_default_root_helper_tilde_unquoted(self):
        muse_adapter.CONNECTORS_ROOT = muse_adapter.DEFAULT_CONNECTORS_ROOT
        plan = self.plan()
        doc = next(
            entry["files"]["CONNECTOR.md"].decode()
            for dest, entry in plan.items()
            if dest.name.startswith("custom.")
        )
        self.assertIn(
            "python3 ~/workspace/custom-connectors/"
            "custom.twojstar-demo-docs/bin/client.py list-tools",
            doc,
        )
        self.assertNotIn("'~/", doc)

    def test_load_config_refused_cleanly(self):
        bad = Path(self.tmp.name) / "bad.json"
        bad.write_text("[1, 2]")
        with self.assertRaises(SystemExit):
            muse_adapter.load_config(bad)
        bad.write_text("{nope")
        with self.assertRaises(SystemExit):
            muse_adapter.load_config(bad)
        with self.assertRaises(SystemExit):
            muse_adapter.load_config(Path(self.tmp.name) / "missing.json")

    def test_malformed_registry_entry_refused_cleanly(self):
        reg = self.repo / ".agents/plugins/marketplace.json"
        reg.write_text(json.dumps({"plugins": [{"name": "demo"}]}))
        with self.assertRaises(SystemExit):
            muse_adapter.registry(self.repo)

    def test_capped_lines_cr_lf_crlf_and_chunk_splits(self):
        # The template imports requests/dynamic_credentials, unavailable in
        # CI, so lift capped_lines out of its source and run it standalone.
        source = Path(muse_adapter.__file__).parent / "muse_client_template.py"
        tree = ast.parse(source.read_text())
        fn = next(
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.FunctionDef) and node.name == "capped_lines"
        )
        fn.decorator_list = []
        ns = {"re": re, "MAX_RESPONSE_BYTES": 1_000_000, "McpError": RuntimeError}
        exec(compile(ast.Module([fn], []), str(source), "exec"), ns)  # noqa: S102 - own template source, see above

        class Response:
            def __init__(self, chunks):
                self.chunks = chunks

            def iter_content(self, chunk_size):
                return iter(self.chunks)

        lines = ns["capped_lines"]
        self.assertEqual(list(lines(Response([b"data: x\r\r"]))), [b"data: x", b""])
        self.assertEqual(
            list(lines(Response([b"a\r", b"\nb\nc\r", b"d"]))),
            [b"a", b"b", b"c", b"d"],
        )
        self.assertEqual(list(lines(Response([b"x\n" * 5000]))), [b"x"] * 5000)


if __name__ == "__main__":
    unittest.main()
