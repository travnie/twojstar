#!/usr/bin/env python3
"""CLI for one hosted MCP server (Streamable HTTP), configured below.

Adapted from the Muse custom-connector MCP template. Uses requests instead of
urllib because urllib responses from some Cloudflare-fronted MCP hosts arrive
truncated through the egress proxy (IncompleteRead), while requests reads
them whole. Credential handling is unchanged: the surrogate comes from
dynamic_credentials.py and Muse swaps in the real credential only on an
approved request to the registered host. No redirects, no retries.
"""

import argparse
import json
import re
import sys
import urllib.parse
from pathlib import Path

import requests

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import DynamicCredentialError, dynamic_credential_entry

PROVIDER = "custom.context7"
ENDPOINT = "https://mcp.context7.com/mcp"
AUTHENTICATED = False
ALLOWED_TOOLS = {"query-docs", "resolve-library-id"}
PROTOCOLS = {"2025-11-25", "2025-06-18", "2025-03-26"}
MAX_RESPONSE_BYTES = 10_000_000  # bound buffering of untrusted server output


class McpError(RuntimeError):
    """A transport or protocol failure with no automatic replay."""


class Client:
    def __init__(self):
        endpoint = urllib.parse.urlsplit(ENDPOINT)
        if (
            not PROVIDER.startswith("custom.")
            or endpoint.scheme != "https"
            or not endpoint.hostname
            or endpoint.username
            or endpoint.password
            or endpoint.query
            or endpoint.fragment
            or endpoint.port not in (None, 443)
        ):
            raise McpError(
                "Configure a registered provider and its fixed HTTPS endpoint"
            )
        self.host = endpoint.hostname
        self.session = None
        self.protocol = "2025-11-25"
        self.sequence = 0

    def auth_headers(self):
        if not AUTHENTICATED:
            return {}
        entry = dynamic_credential_entry(PROVIDER)
        surrogate = str(entry["surrogate"]).strip()
        placement = entry.get("placement")
        if placement == "bearer_header":
            return {"Authorization": f"Bearer {surrogate}"}
        if isinstance(placement, dict) and isinstance(
            placement.get("custom_header"), str
        ):
            return {placement["custom_header"]: surrogate}
        raise DynamicCredentialError(f"unsupported credential placement: {placement!r}")

    def send(self, method, params, *, notification=False):
        self.sequence += 1
        request_id = None if notification else self.sequence
        body = {"jsonrpc": "2.0", "method": method, "params": params}
        if request_id is not None:
            body["id"] = request_id
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": self.protocol,
            # Honest client identity. Some Cloudflare-fronted MCP hosts ban
            # the default Python library signatures (error 1010).
            "User-Agent": "muse-custom-connector/1.0",
            **self.auth_headers(),
        }
        if self.session:
            headers["Mcp-Session-Id"] = self.session
        try:
            response = requests.post(
                ENDPOINT,
                json=body,
                headers=headers,
                timeout=45,
                allow_redirects=False,
                stream=True,
            )
        except requests.RequestException:
            raise McpError(
                "MCP request did not complete; check any write before retrying"
            ) from None
        with response:
            if 300 <= response.status_code < 400:
                raise McpError(
                    "MCP endpoint redirected; verify the endpoint before continuing"
                )
            session = response.headers.get("Mcp-Session-Id")
            if session:
                if not all(33 <= ord(c) <= 126 for c in session):
                    raise McpError("MCP server returned an invalid session header")
                self.session = session
            if notification:
                if response.status_code in (200, 202, 204):
                    return None
                raise McpError(
                    f"MCP server did not accept the initialization notification "
                    f"(HTTP {response.status_code})"
                )
            if response.status_code != 200:
                raise McpError(
                    f"MCP returned HTTP {response.status_code}; the operation was not replayed"
                )
            return self.read_result(response, request_id)

    @staticmethod
    def decode(payload, request_id):
        message = json.loads(payload)
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            raise McpError("MCP returned an invalid JSON-RPC message")
        if type(message.get("id")) is not int or message["id"] != request_id:
            return None
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {}
            detail = str(error.get("message", ""))[:200]
            raise McpError(f"MCP returned a JSON-RPC error: {detail}")
        if not isinstance(message.get("result"), dict):
            raise McpError("MCP returned no result object")
        return message["result"]

    @staticmethod
    def capped_lines(response):
        """Yield response lines (CR, LF or CRLF), refusing unbounded buffering.

        Each chunk is scanned once; a CR at a chunk boundary sets skip_lf so
        a CRLF split across chunks stays one separator, while CR-only event
        streams still produce their blank line.
        """
        parts = []
        size = 0
        total = 0
        skip_lf = False
        for chunk in response.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_RESPONSE_BYTES:
                raise McpError("MCP response exceeded the size limit")
            base = 1 if skip_lf and chunk.startswith(b"\n") else 0
            skip_lf = False
            prev = base
            for m in re.finditer(rb"\r\n|\r|\n", chunk[base:]):
                parts.append(chunk[prev : base + m.start()])
                yield b"".join(parts)
                parts, size = [], 0
                prev = base + m.end()
                if m.group() == b"\r" and prev == len(chunk):
                    skip_lf = True
            parts.append(chunk[prev:])
            size += len(chunk) - prev
            if size > MAX_RESPONSE_BYTES:
                raise McpError("MCP response line exceeded the size limit")
        if size:
            yield b"".join(parts)

    @classmethod
    def read_result(cls, response, request_id):
        content_type = response.headers.get("Content-Type", "").split(";")[0].strip()
        if content_type == "application/json":
            payload = b"\n".join(cls.capped_lines(response))
            result = cls.decode(payload, request_id)
            if result is None:
                raise McpError("MCP returned the wrong request ID")
            return result
        if content_type != "text/event-stream":
            raise McpError("MCP returned an unsupported content type")
        data = []
        data_bytes = 0
        for raw_line in cls.capped_lines(response):
            line = raw_line.rstrip(b"\r")
            if line.startswith(b"data:"):
                part = line[5:].lstrip(b" ")
                data_bytes += len(part) + 1
                if data_bytes > MAX_RESPONSE_BYTES:
                    raise McpError("MCP event exceeded the size limit")
                data.append(part)
            elif not line and data:
                result = cls.decode(b"\n".join(data), request_id)
                data.clear()
                data_bytes = 0
                if result is not None:
                    return result
        raise McpError("MCP event stream ended before the matching result")

    def initialize(self):
        result = self.send(
            "initialize",
            {
                "protocolVersion": self.protocol,
                "capabilities": {},
                "clientInfo": {"name": "muse-custom-connector", "version": "1"},
            },
        )
        protocol = result.get("protocolVersion")
        capabilities = result.get("capabilities")
        if (
            not isinstance(protocol, str)
            or protocol not in PROTOCOLS
            or not isinstance(capabilities, dict)
            or not isinstance(capabilities.get("tools"), dict)
        ):
            raise McpError("MCP server did not negotiate a supported tool protocol")
        self.protocol = protocol
        self.send("notifications/initialized", {}, notification=True)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    listing = subparsers.add_parser("list-tools")
    listing.add_argument("--cursor")
    calling = subparsers.add_parser("call-tool")
    calling.add_argument("--name", required=True)
    calling.add_argument("--arguments-file", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "call-tool":
        if args.name not in ALLOWED_TOOLS:
            parser.error(
                "Inspect this operation's schema and add its exact name to ALLOWED_TOOLS"
            )
        arguments = json.loads(args.arguments_file.read_bytes())
        if not isinstance(arguments, dict):
            parser.error("arguments must be a JSON object")
    client = Client()
    client.initialize()
    if args.command == "list-tools":
        result = client.send(
            "tools/list", {"cursor": args.cursor} if args.cursor else {}
        )
    else:
        result = client.send("tools/call", {"name": args.name, "arguments": arguments})
    print(json.dumps(result, ensure_ascii=False))
    return 1 if result.get("isError") else 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (McpError, DynamicCredentialError, ValueError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        raise SystemExit(1)
