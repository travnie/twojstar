#!/usr/bin/env python3
"""Validate and reproducibly package a portable skill + MCP plugin."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import runpy
import stat
import struct
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlparse

import yaml

FIXED_TIME = (1980, 1, 1, 0, 0, 0)
WRITE_OVERLAYS = runpy.run_path(str(Path(__file__).with_name("host_overlays.py")))["write_overlays"]


class StrictSafeLoader(yaml.SafeLoader):
    """Safe YAML loader that rejects duplicate and non-string mapping keys."""

    def construct_mapping(self, node, deep=False):
        if isinstance(node, yaml.MappingNode):
            seen: set[str] = set()
            for key, _value in node.value:
                if not isinstance(key, yaml.ScalarNode) or key.tag != "tag:yaml.org,2002:str":
                    raise ValueError("YAML mapping keys must be strings")
                if key.value in seen:
                    raise ValueError(f"duplicate YAML key: {key.value}")
                seen.add(key.value)
        return super().construct_mapping(node, deep=deep)


def load_yaml(text: str):
    loader = StrictSafeLoader(text)
    try:
        return loader.get_single_data()
    finally:
        loader.dispose()


def safe_asset(root: Path, value: str) -> Path:
    if not isinstance(value, str) or not value.startswith("./") or "\\" in value or ".." in value.split("/"):
        raise ValueError(f"unsafe asset path: {value!r}")
    path = root / value[2:]
    path.resolve().relative_to(root.resolve())
    if not path.is_file() or path.is_symlink():
        raise ValueError(f"missing or unsafe asset: {value}")
    return path


def read_skill_frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        raise ValueError(f"missing skill frontmatter: {path}")
    end = text.find("\n---\n", 4)
    if end < 0:
        raise ValueError(f"unterminated skill frontmatter: {path}")
    data = load_yaml(text[4:end])
    if not isinstance(data, dict):
        raise ValueError(f"skill frontmatter must be a mapping: {path}")
    return data


def validate(root: Path) -> tuple[dict, dict | None]:
    manifest = json.loads((root / "plugin.json").read_text(encoding="utf-8"))
    if manifest.get("$schema") != "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json":
        raise ValueError("expected Agent Plugins 1.0 manifest")
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", manifest.get("name", "")):
        raise ValueError("invalid plugin name")
    if not re.fullmatch(r"\d+\.\d+\.\d+", manifest.get("version", "")):
        raise ValueError("plugin version must be strict semver")

    interface = manifest.get("extensions", {}).get("com.openai", {}).get("interface")
    if not isinstance(interface, dict):
        raise ValueError("missing OpenAI interface metadata")
    for key in ("displayName", "shortDescription", "longDescription", "developerName", "category"):
        if not isinstance(interface.get(key), str) or not interface[key].strip():
            raise ValueError(f"missing interface field: {key}")
    if len(interface["shortDescription"]) > 30:
        raise ValueError("shortDescription exceeds 30 characters")
    for key in ("logo", "composerIcon"):
        value = interface.get(key)
        if not isinstance(value, str):
            raise ValueError(f"missing interface asset: {key}")
        safe_asset(root, value)
    # Claude directory listing icon; Claude Code ignores it at load time.
    if not isinstance(manifest.get("icon"), str):
        raise ValueError("missing Claude icon")
    icon_data = safe_asset(root, manifest["icon"]).read_bytes()
    if len(icon_data) > 5 * 1024 * 1024 or icon_data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
        raise ValueError("Claude icon must be a PNG under 5 MB")
    icon_w, icon_h = struct.unpack(">II", icon_data[16:24])
    if icon_w != icon_h or not 256 <= icon_w <= 4096:
        raise ValueError("Claude icon must be square, 256-4096 px")

    # mcp.json is optional: a skills-only plugin has none (Agent Plugins 1.0).
    mcp_path = root / "mcp.json"
    mcp = json.loads(mcp_path.read_text(encoding="utf-8")) if mcp_path.is_file() else None
    if mcp is not None and mcp.get("$schema") != "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json":
        raise ValueError("expected portable MCP schema")
    servers = mcp.get("mcpServers") if mcp is not None else {}
    if mcp is not None and (not isinstance(servers, dict) or not servers):
        raise ValueError("mcp.json must declare at least one MCP server")
    for name, server in servers.items():
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", name):
            raise ValueError(f"invalid MCP server name: {name}")
        if not isinstance(server, dict) or server.get("type") != "streamable-http":
            raise ValueError(f"{name}: expected streamable-http transport")
        url = server.get("url")
        parsed = urlparse(url) if isinstance(url, str) else None
        if not parsed or parsed.scheme != "https" or not parsed.netloc:
            raise ValueError(f"{name}: MCP URL must be HTTPS")
        validate_headers(name, server.get("headers"))

    skills = root / "skills"
    if not skills.is_dir():
        raise ValueError("missing skills directory")
    names: set[str] = set()
    for child in sorted(skills.iterdir()):
        if not child.is_dir() or child.is_symlink():
            raise ValueError(f"invalid skill directory: {child.name}")
        front = read_skill_frontmatter(child / "SKILL.md")
        name = front.get("name")
        if name != child.name or name in names:
            raise ValueError(f"invalid or duplicate skill: {child.name}")
        names.add(name)
        metadata_path = child / "agents/openai.yaml"
        if not metadata_path.is_file():
            raise ValueError(f"missing OpenAI skill metadata: {child.name}")
        metadata = load_yaml(metadata_path.read_text(encoding="utf-8"))
        if not isinstance(metadata, dict) or not isinstance(metadata.get("interface"), dict):
            raise ValueError(f"invalid OpenAI skill metadata: {child.name}")
        policy = metadata.get("policy")
        if not isinstance(policy, dict) or set(policy) - {"products", "allow_implicit_invocation"}:
            raise ValueError(f"invalid skill policy: {child.name}")
        products = policy.get("products")
        if not isinstance(products, list) or set(products) != {"CHAT", "CODEX"} or len(products) != 2:
            raise ValueError(f"skill must target CHAT and CODEX: {child.name}")
        if not isinstance(policy.get("allow_implicit_invocation"), bool):
            raise ValueError(f"skill must declare allow_implicit_invocation: {child.name}")

    if not any(path.is_file() for path in root.rglob("LICENSE*")):
        raise ValueError("plugin package must include license text")
    return manifest, mcp


HEADER_NAME = re.compile(r"[A-Za-z0-9-]+")
# Static, public request options only (e.g. X-MCP-Toolsets); credentials belong to host auth.
SECRET_HEADERS = {"authorization", "proxy-authorization", "cookie", "x-api-key"}


def validate_headers(name: str, headers) -> None:
    if headers is None:
        return
    if not isinstance(headers, dict) or not headers:
        raise ValueError(f"{name}: headers must be a non-empty object")
    for key, value in headers.items():
        if not HEADER_NAME.fullmatch(key) or not isinstance(value, str) or not value or "${" in value:
            raise ValueError(f"{name}: invalid header {key!r}")
        lowered = key.lower()
        if lowered in SECRET_HEADERS or any(word in lowered for word in ("token", "secret", "password")):
            raise ValueError(f"{name}: credential header {key!r} is not allowed")


def claude_server(server: dict) -> dict:
    """Claude `.mcp.json` entry: transport `http`, static headers carried through."""
    out = {"type": "http", "url": server["url"]}
    if server.get("headers"):
        out["headers"] = dict(server["headers"])
    return out


# asdk_app stays strict (typo guard); the other two documented prefixes have no fixed length.
APP_ID = re.compile(r"(?:plugin_)?(?:asdk_app_[0-9a-f]{32}|(?:connector|templated_apps)_[A-Za-z0-9][A-Za-z0-9_-]*)")


def stage(
    source: Path,
    target: Path,
    app_id: str | None = None,
    extra_mcp: dict[str, str] | None = None,
    app_bindings: dict[str, str] | None = None,
) -> None:
    source = source.resolve()
    for path in sorted(source.rglob("*")):
        rel = path.relative_to(source)
        if path.is_symlink():
            raise ValueError(f"symlink is not packageable: {rel}")
        if path.is_dir() or "tests" in rel.parts or any(part in {"__pycache__", ".git", "node_modules"} for part in rel.parts):
            continue
        if not path.is_file():
            raise ValueError(f"unexpected package member: {rel}")
        if path.name.startswith(".env") or path.suffix.lower() in {".pyc", ".pem", ".key", ".p12", ".pfx"}:
            raise ValueError(f"secret/transient-shaped file: {rel}")
        dest = target / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(path.read_bytes())

    manifest, mcp = validate(target)
    if extra_mcp:
        # Private builds only: personal servers that must not live in the public source.
        mcp = mcp or {"$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", "mcpServers": {}}
        for name, url in extra_mcp.items():
            parsed = urlparse(url)
            if (
                name in mcp["mcpServers"]
                or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", name)
                or parsed.scheme != "https"
                or not parsed.netloc
            ):
                raise ValueError(f"--extra-mcp needs a new name and an https URL: {name}")
            mcp["mcpServers"][name] = {"type": "streamable-http", "url": url}
        (target / "mcp.json").write_text(json.dumps(mcp, indent=2) + "\n", encoding="utf-8")
        claude = target / ".claude-plugin/plugin.json"
        if claude.is_file():
            data = json.loads(claude.read_text(encoding="utf-8"))
            data["mcpServers"] = {name: claude_server(server) for name, server in mcp["mcpServers"].items()}
            claude.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if app_id is not None:
        if app_bindings:
            raise ValueError("use either --app-id or --app-binding")
        if mcp is None or len(mcp["mcpServers"]) != 1:
            raise ValueError("the --app-id shortcut requires exactly one declared MCP server")
        app_bindings = {next(iter(mcp["mcpServers"])): app_id}
    if app_bindings:
        declared = mcp["mcpServers"] if mcp is not None else {}
        for alias, ident in app_bindings.items():
            if alias not in declared:
                raise ValueError(f"no declared MCP server named {alias}")
            if not APP_ID.fullmatch(ident):
                raise ValueError("app ID must be an existing asdk_app, connector or templated_apps connection ID")
        apps = {alias: {"id": ident.removeprefix("plugin_")} for alias, ident in app_bindings.items()}
        if len({app["id"] for app in apps.values()}) != len(apps):
            raise ValueError("distinct MCP aliases need distinct registered Apps")
        manifest["extensions"]["com.openai"]["apps"] = "./.app.json"
        (target / "plugin.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        (target / ".app.json").write_text(json.dumps({"apps": apps}, indent=2) + "\n", encoding="utf-8")
    overlay = {key: value for key, value in manifest.items() if key not in {"$schema", "extensions", "icon"}}
    overlay.update(manifest["extensions"]["com.openai"])
    overlay.update(skills="./skills/")
    if mcp is not None:
        overlay["mcpServers"] = "./.mcp.json"
    (target / ".codex-plugin").mkdir(exist_ok=True)
    (target / ".codex-plugin/plugin.json").write_text(json.dumps(overlay, indent=2) + "\n", encoding="utf-8")
    if mcp is not None:
        legacy = {"mcpServers": {name: claude_server(server) for name, server in mcp["mcpServers"].items()}}
        (target / ".mcp.json").write_text(json.dumps(legacy, indent=2) + "\n", encoding="utf-8")
    WRITE_OVERLAYS(target, manifest, mcp["mcpServers"] if mcp is not None else None)


def package(
    source: Path,
    output: Path,
    app_id: str | None = None,
    extra_mcp: dict[str, str] | None = None,
    app_bindings: dict[str, str] | None = None,
) -> dict:
    source = source.resolve()
    output = output.resolve()
    if output == source or output.is_relative_to(source):
        raise ValueError("archive must be outside plugin source")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as directory:
        staged = Path(directory) / source.name
        staged.mkdir()
        stage(source, staged, app_id, extra_mcp, app_bindings)
        temp = output.with_suffix(output.suffix + ".tmp")
        try:
            with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
                for path in sorted(staged.rglob("*")):
                    if not path.is_file():
                        continue
                    name = path.relative_to(staged).as_posix()
                    info = zipfile.ZipInfo(name, FIXED_TIME)
                    info.create_system = 3
                    info.external_attr = (stat.S_IFREG | 0o644) << 16
                    archive.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
            # The ChatGPT ZIP importer inspects plugin files at archive root.
            # A parent directory would hide plugin.json and skills/ from it.
            with zipfile.ZipFile(temp) as built:
                members = set(built.namelist())
                required = {"plugin.json", ".codex-plugin/plugin.json"} | ({"mcp.json"} if (source / "mcp.json").is_file() else set())
                if not required.issubset(members) or not any(
                    name.startswith("skills/") and name.endswith("/SKILL.md") and name.count("/") == 2 for name in members
                ):
                    raise ValueError("plugin ZIP does not contain root-level manifests and skills")
            temp.replace(output)
        finally:
            temp.unlink(missing_ok=True)
    return {
        "archive": str(output),
        "bytes": output.stat().st_size,
        "sha256": hashlib.sha256(output.read_bytes()).hexdigest(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--app-id",
        help="Existing registered MCP app connection-page ID; adds an optional private binding",
    )
    parser.add_argument(
        "--app-binding",
        action="append",
        default=[],
        metavar="MCP_ALIAS=REGISTERED_APP_ID",
        help="Private builds only: bind one registered app per declared MCP server (repeatable)",
    )
    parser.add_argument(
        "--extra-mcp",
        action="append",
        default=[],
        metavar="NAME=URL",
        help="Private builds only: add a personal remote MCP server (repeatable)",
    )
    args = parser.parse_args()
    bindings: dict[str, str] = {}
    for item in args.app_binding:
        alias, separator, ident = item.partition("=")
        if not separator or not alias or alias in bindings:
            parser.error("--app-binding needs unique MCP_ALIAS=REGISTERED_APP_ID values")
        bindings[alias] = ident
    extra: dict[str, str] = {}
    for item in args.extra_mcp:
        name, separator, url = item.partition("=")
        if not separator or not name or name in extra:
            parser.error("--extra-mcp needs unique NAME=URL values")
        extra[name] = url
    try:
        result = package(args.source, args.output, args.app_id, extra, bindings)
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2))
