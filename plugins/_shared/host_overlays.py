"""Generated adapters for hosts that don't read the portable Agent Plugins manifest.

Sources stay canonical (plugin.json, mcp.json); packagers call write_overlays() on the staged copy.
- Antigravity: .antigravity-plugin/plugin.json wins over root plugin.json (read as Antigravity's own
  schema); MCP only from root mcp_config.json (`serverUrl`; `url` is an alias).
  antigravity.google/docs/build-plugins, antigravity.google/docs/mcp
- Gemini CLI: gemini-extension.json (`httpUrl`). geminicli.com/docs/extensions/reference
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ANTIGRAVITY_SCHEMA = "https://antigravity.google/schemas/v1/plugin.json"
# Antigravity's schema rejects unknown top-level keys; copy only these.
ANTIGRAVITY_KEYS = ("name", "description", "version", "author", "homepage", "repository", "license", "keywords")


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


def _with_headers(entry: dict, server: dict) -> dict:
    # Both hosts take a static `headers` map on remote servers.
    if server.get("headers"):
        entry["headers"] = dict(server["headers"])
    return entry


def overlays(manifest: dict, servers: dict | None) -> dict[str, dict]:
    """Relative path -> JSON document for each generated host adapter."""
    interface = manifest["extensions"]["com.openai"]["interface"]
    agy = {"$schema": ANTIGRAVITY_SCHEMA}
    agy.update({key: manifest[key] for key in ANTIGRAVITY_KEYS if key in manifest})
    agy["displayName"] = interface["displayName"]
    agy["logo"] = interface["logo"].removeprefix("./")
    prompts = interface.get("defaultPrompt") or []
    if isinstance(prompts, str):  # branding validator accepts a single string
        prompts = [prompts]
    if prompts:
        agy["suggestedPrompts"] = prompts[:3]
    out = {".antigravity-plugin/plugin.json": agy}
    gemini = {key: manifest[key] for key in ("name", "version", "description")}
    if servers:
        out["mcp_config.json"] = {"mcpServers": {n: _with_headers({"serverUrl": s["url"]}, s) for n, s in servers.items()}}
        gemini["mcpServers"] = {n: _with_headers({"httpUrl": s["url"]}, s) for n, s in servers.items()}
    out["gemini-extension.json"] = gemini
    return out


def write_overlays(target: Path, manifest: dict, servers: dict | None) -> None:
    for rel, data in overlays(manifest, servers).items():
        path = target / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
