from __future__ import annotations

import argparse
import difflib
import getpass
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any, Iterable

from .fieldtools import (clean, cmd_dry_run, cmd_ids, cmd_inbox, cmd_where_can_i,
                         id_suggestions)
from .fleet import (error_status, fleet_check_ok, render_fleet,
                    status_from_payload)
from .knowledge import (GUIDES, guide_json, list_guides, load_guide,
                        search_guides)
from .maintenance import backend_status, doctor_report, install_backend, recover_backend, rollback_backend
from .mcp_profiles import PROFILES, profiles_json
from .missions import render_active, render_available
from .paths import (ensure_private_state_dir, managed_backend_path,
                    resolve_backend, state_dir)
from .profiles import (add_profile, canonical_profile, default_profile,
                       list_profiles, migrate_legacy_session, remove_profile,
                       selected_session_path, set_default_profile)
from .projection import parse_fields, project_fields, unwrap_payload
from .route import cmd_route
from .safety import cmd_autodock, cmd_survive

ANSI_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
ALIASES = {
    "status": "get_status",
    "state": "get_status",
    "ship": "get_ship",
    "cargo": "get_cargo",
    "system": "get_system",
    "poi": "get_poi",
    "map": "get_map",
    "skills": "get_skills",
    "notifications": "get_notifications",
}
LOCAL_COMMANDS = {
    "nearby", "near", "sell-all", "sellall", "missions", "route", "survive", "autodock", "guide", "mcp", "paths",
    "profile", "profiles", "fleet", "watch", "doctor", "backend", "ids", "where-can-i", "inbox",
}


@dataclass
class BackendResult:
    returncode: int
    stdout: str
    stderr: str


class Backend:
    def __init__(self, binary: str | None = None, profile: str | None = None, *, interactive: bool = True) -> None:
        self.requested = binary
        self.binary = resolve_backend(binary)
        self.profile = canonical_profile(profile) if profile else None
        self.interactive = interactive

    def _offer_install(self) -> bool:
        """Terminal users only: an agent must never get a surprise binary download."""
        if (not self.interactive or self.requested or os.environ.get("SMX_BACKEND")
                or not (sys.stdin.isatty() and sys.stderr.isatty())):
            return False
        self.interactive = False  # one offer per process
        print("smx: official SpaceMolt v2 CLI not found. Install verified latest release? [Y/n] ",
              end="", file=sys.stderr, flush=True)
        answer = sys.stdin.readline()
        if not answer or answer.strip().casefold() not in {"", "y", "yes"}:  # empty string is EOF, not Enter
            return False
        try:
            payload = install_backend()
        except Exception as exc:
            print(f"smx: backend install failed: {exc}", file=sys.stderr)
            return False
        print(f"smx: installed official backend v{payload['current']}", file=sys.stderr)
        self.binary = resolve_backend(self.requested)
        return True

    def run(self, args: list[str], *, json_output: bool = False, timeout: float | None = None) -> BackendResult:
        command = [self.binary, *args]
        if json_output and "--json" not in args:
            command.append("--json")
        env = os.environ.copy()
        env.setdefault("NO_COLOR", "1")
        if "SPACEMOLT_SESSION" not in env:
            session = selected_session_path(self.profile, env)
            ensure_private_state_dir(session.parent)
            env["SPACEMOLT_SESSION"] = str(session)
        try:
            # The official client writes UTF-8; the Windows locale codec would garble it.
            # argv list without a shell; passing the user's arguments to the client is the point.
            proc = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace",  # nosec B603  # nosemgrep
                                  env=env, check=False, timeout=timeout)
        except subprocess.TimeoutExpired:
            return BackendResult(124, "", "smx: official SpaceMolt CLI timed out.\n")
        except FileNotFoundError:
            if self._offer_install():
                return self.run(args, json_output=json_output, timeout=timeout)
            return BackendResult(
                127,
                "",
                f"smx: SpaceMolt v2 CLI not found: {self.binary!r}. Run `smx backend update` "
                "or set SMX_BACKEND to its executable path.\n",
            )
        except OSError as exc:
            return BackendResult(127, "", f"smx: could not start SpaceMolt v2 CLI: {exc}\n")
        return BackendResult(proc.returncode, proc.stdout, proc.stderr)

    def json(self, args: list[str], *, timeout: float | None = None) -> tuple[BackendResult, Any | None]:
        result = self.run(args, json_output=True, timeout=timeout)
        if not result.stdout.strip():
            return result, None
        try:
            payload = json.loads(result.stdout)
        except json.JSONDecodeError:
            return result, None
        # The envelope's session id is a bearer token. Composed commands print payloads,
        # and raw stdout on errors, so drop it from both. Passthrough uses run().
        if isinstance(payload, dict) and "session" in payload:
            del payload["session"]
            result = BackendResult(result.returncode, json.dumps(payload, ensure_ascii=False) + "\n",
                                   result.stderr)
        return result, payload


def normalize_command(command: str) -> str:
    if command.startswith("-"):
        return command
    if "/" in command:
        group, action = command.split("/", 1)
        return f"{group.replace('-', '_')}/{action.replace('-', '_')}"
    return command.replace("-", "_")


def strip_ansi(text: str) -> str:
    return ANSI_RE.sub("", text)


def parse_help_commands(text: str) -> set[str]:
    commands: set[str] = set()
    for line in strip_ansi(text).splitlines():
        match = re.match(r"^\s*([\w-]+):\s+(.+)$", line)
        if not match:
            continue
        group, raw_commands = match.groups()
        if group.lower() in {"usage", "examples", "flags", "help", "account"}:
            continue
        for token in raw_commands.split(","):
            token = token.strip().split()[0]
            if not token:
                continue
            commands.add(token)
            if "/" not in token:
                commands.add(normalize_command(token))
    commands.update(ALIASES)
    commands.update(LOCAL_COMMANDS)
    return commands


def suggest(command: str, choices: Iterable[str]) -> list[str]:
    normalized = normalize_command(command)
    normalized_choices = sorted(set(choices))
    return difflib.get_close_matches(normalized, normalized_choices, n=3, cutoff=0.62)


def _first_list(node: Any, keys: tuple[str, ...]) -> list[Any] | None:
    if isinstance(node, dict):
        for key in keys:
            value = node.get(key)
            if isinstance(value, list):
                return value
            if isinstance(value, dict):
                nested = value.get("items")
                if isinstance(nested, list):
                    return nested
        for value in node.values():
            found = _first_list(value, keys)
            if found is not None:
                return found
    elif isinstance(node, list):
        for value in node:
            found = _first_list(value, keys)
            if found is not None:
                return found
    return None


def _item_id(item: dict[str, Any]) -> str | None:
    for key in ("item_id", "type_id", "id", "item"):
        value = item.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def _quantity(item: dict[str, Any]) -> int:
    for key in ("quantity", "qty", "count", "amount"):
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.isdigit():
            return int(value)
    return 0


def extract_cargo_items(payload: Any) -> list[tuple[str, int]]:
    rows = _first_list(payload, ("cargo", "items")) or []
    found: dict[str, int] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        item_id = _item_id(row)
        quantity = _quantity(row)
        if not item_id or quantity <= 0:
            continue
        if row.get("tradable") is False or row.get("sellable") is False or row.get("quest_item") is True:
            continue
        found[item_id] = max(found.get(item_id, 0), quantity)
    return sorted(found.items())


def _entity_rows(payload: Any) -> list[tuple[str, dict[str, Any]]]:
    content = unwrap_payload(payload)
    if not isinstance(content, dict):
        return []
    groups = (
        ("nearby", "player"),
        ("players", "player"),
        ("pirates", "pirate"),
        ("empire_npcs", "empire NPC"),
        ("arena_npcs", "arena NPC"),
        ("repeaters", "repeater"),
        ("npcs", "NPC"),
        ("creatures", "creature"),
        ("prizes", "prize"),
    )
    rows: list[tuple[str, dict[str, Any]]] = []
    seen: set[tuple[str, str]] = set()
    for field, kind in groups:
        entries = content.get(field)
        if not isinstance(entries, list):
            continue
        for entity in entries:
            if not isinstance(entity, dict):
                continue
            entity_id = next(
                (str(entity[key]) for key in ("player_id", "pirate_id", "npc_id", "creature_id", "actor_id", "repeater_id", "id") if entity.get(key)),
                None,
            )
            identity = (kind, entity_id) if entity_id else None
            if identity is not None and identity in seen:
                continue
            if identity is not None:
                seen.add(identity)
            rows.append((kind, entity))
    return rows


def assess_threat(entity: dict[str, Any]) -> tuple[int, str, list[str]]:
    score = 0
    reasons: list[str] = []
    kind = str(entity.get("kind") or entity.get("type") or "").lower()
    text = " ".join(str(entity.get(k, "")) for k in ("name", "ship_class", "ship_class_name", "role", "species")).lower()

    if entity.get("offline") is True:
        return 0, "⬜", ["offline"]
    if "pirate" in kind or "pirate" in text:
        score += 3
        reasons.append("pirate")
    if entity.get("is_boss") is True:
        score += 3
        reasons.append("boss")
    # Repeaters report in_battle; every other kind reports in_combat.
    if entity.get("in_combat") is True or entity.get("in_battle") is True:
        score += 2
        reasons.append("in combat")
    if any(word in text for word in ("combat", "fighter", "gunship", "bomber", "warship", "raider")):
        score += 2
        reasons.append("combat hull")

    tier = entity.get("tier")
    if tier not in (None, ""):
        reasons.append(f"tier {tier}")

    if score >= 7:
        marker = "☠️"
    elif score >= 4:
        marker = "🟥"
    elif score >= 2:
        marker = "🟧"
    elif score == 1:
        marker = "🟨"
    else:
        marker = "⬜"
    return score, marker, reasons


def _entity_name(entity: dict[str, Any]) -> str:
    return str(entity.get("name") or entity.get("username") or entity.get("ship_name") or entity.get("id") or entity.get("player_id") or "unknown")


def _quiet_state(row: dict[str, Any]) -> str | None:
    """Why a player's line may be folded away: a game-state flag, never the threat score alone."""
    entity = row["entity"]
    # assess_threat zeroes offline players before looking at combat, so check it here.
    if row["kind"] != "player" or row["score"] or entity.get("in_combat") is True:
        return None
    if entity.get("offline") is True:
        return "offline"
    return "docked" if entity.get("docked") is True else None


def _cap_cut_players(content: Any) -> int:
    """Server v0.747: nearby lists at most 50; total_players - count - offline_collapsed were cut."""
    if not isinstance(content, dict):
        return 0
    total = content.get("total_players")
    if not isinstance(total, int) or isinstance(total, bool):
        return 0
    listed = content.get("count")
    if not isinstance(listed, int) or isinstance(listed, bool):
        nearby = content.get("nearby")
        listed = len(nearby) if isinstance(nearby, list) else 0
    collapsed = content.get("offline_collapsed")
    collapsed = collapsed if isinstance(collapsed, int) and not isinstance(collapsed, bool) else 0
    return max(total - listed - collapsed, 0)


def _one_line(value: Any) -> str:
    """Names are player-written."""
    return " ".join(clean(str(value)).split())


def cmd_nearby(backend: Backend, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx nearby", add_help=True)
    parser.add_argument("--all", action="store_true", help="also list quiet docked and offline players")
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    result, payload = backend.json(["get_nearby"])
    if result.returncode != 0 or payload is None:
        sys.stderr.write(result.stderr or result.stdout)
        return result.returncode or 1

    assessments: list[dict[str, Any]] = []
    for kind, entity in _entity_rows(payload):
        score, marker, reasons = assess_threat({**entity, "kind": kind})
        assessments.append({"name": _entity_name(entity), "kind": kind, "score": score, "marker": marker, "reasons": reasons, "entity": entity})
    assessments.sort(key=lambda row: row["score"], reverse=True)

    content = unwrap_payload(payload)
    unknown_signature = isinstance(content, dict) and content.get("unknown_signature") is True
    if ns.json:
        print(json.dumps({"assessment": assessments, "unknown_signature": unknown_signature, "source": payload}, indent=2, ensure_ascii=False))
        return 0

    if unknown_signature:
        print("❔ Unknown signature at this POI (not listed below).")
    collapsed = content.get("offline_collapsed") if isinstance(content, dict) else None
    unlisted_lines = []
    if isinstance(collapsed, int) and not isinstance(collapsed, bool) and collapsed > 0:
        unlisted_lines.append(f"Also {collapsed} offline players the server did not list.")
    capped = _cap_cut_players(content)
    if capped:
        unlisted_lines.append(f"Also {capped} players cut by the server's 50-player list cap.")
    unlisted = "\n".join(unlisted_lines) or None
    if not assessments:
        print("No visible nearby actors.")
        if unlisted:
            print(unlisted)
        return 0
    hidden: dict[str, int] = {}
    for row in assessments:
        state = None if ns.all else _quiet_state(row)
        if state:
            hidden[state] = hidden.get(state, 0) + 1
            continue
        entity = row["entity"]
        kind = row["kind"]
        ship = entity.get("ship_class_name") or entity.get("ship_class")
        details = _one_line(", ".join(row["reasons"])) or "no visible threat signals"
        suffix = f" · {_one_line(ship)}" if ship else ""
        print(f"{row['marker']} {_one_line(row['name'])} [{kind}]{suffix} · {details}")
    if hidden:
        counts = ", ".join(f"{count} {state}" for state, count in sorted(hidden.items()))
        print(f"Players not shown: {counts} (--all lists them).")
    if unlisted:
        print(unlisted)
    print("\nHeuristic only; SpaceMolt live data remains authoritative. Use `smx scan <id>` for more detail.")
    return 0


def cmd_missions(backend: Backend, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx missions", add_help=True)
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    active_result, active = backend.json(["get_active_missions"])
    available_result, available = backend.json(["get_missions"])
    if active_result.returncode != 0:
        sys.stderr.write(active_result.stderr or active_result.stdout)
        return active_result.returncode
    no_board = False
    if available_result.returncode != 0:
        # Small POIs have no board (no_mission_service); keep active missions visible there.
        error = available.get("error") if isinstance(available, dict) else None
        if not (isinstance(error, dict) and error.get("code") == "no_mission_service"):
            sys.stderr.write(available_result.stderr or available_result.stdout)
            return available_result.returncode
        no_board = True

    combined = {"active": active, "available": available}
    if ns.json:
        print(json.dumps(combined, indent=2, ensure_ascii=False))
    else:
        print("\n".join(render_active(active)))
        print()
        print("\n".join(render_available(available, no_board=no_board)))
    return 0


def cmd_sell_all(backend: Backend, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx sell-all", add_help=True)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--keep", action="append", default=[], metavar="ITEM[,ITEM...]")
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    keep = {part.strip() for value in ns.keep for part in value.split(",") if part.strip()}
    cargo_result, cargo = backend.json(["get_cargo"])
    if cargo_result.returncode != 0 or cargo is None:
        sys.stderr.write(cargo_result.stderr or cargo_result.stdout)
        return cargo_result.returncode or 1

    items = [(item_id, qty) for item_id, qty in extract_cargo_items(cargo) if item_id not in keep]
    if not items:
        if ns.json:
            print(json.dumps({"sold": [], "skipped": sorted(keep), "message": "No sellable cargo found."}))
        else:
            print("No sellable cargo found.")
        return 0

    if ns.dry_run:
        if ns.json:
            print(json.dumps({"dry_run": True, "would_sell": [{"item_id": i, "quantity": q} for i, q in items]}, indent=2))
        else:
            for item_id, qty in items:
                print(f"would sell {item_id} × {qty}")
        return 0

    sold: list[dict[str, Any]] = []
    unfilled: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    for item_id, qty in items:
        result, payload = backend.json(["sell", f"id={item_id}", f"quantity={qty}"])
        row = {"item_id": item_id, "quantity": qty, "response": payload}
        if result.returncode == 0:
            content = unwrap_payload(payload)
            details = content.get("details") if isinstance(content, dict) else None
            quantity_sold = details.get("quantity_sold") if isinstance(details, dict) else None
            if not isinstance(quantity_sold, int) or isinstance(quantity_sold, bool) or not 0 <= quantity_sold <= qty:
                row["error"] = "successful sell response has no valid details.quantity_sold"
                failed.append(row)
                if not ns.json:
                    print(f"✗ {item_id} × {qty}: {row['error']}", file=sys.stderr)
                continue
            if quantity_sold:
                sold.append({**row, "quantity": quantity_sold})
            if quantity_sold < qty:
                unfilled.append({"item_id": item_id, "quantity": qty - quantity_sold})
            if not ns.json:
                print(f"✓ sold {item_id} × {quantity_sold} (unfilled {qty - quantity_sold})")
        else:
            row["error"] = (result.stderr or result.stdout).strip()
            failed.append(row)
            if not ns.json:
                print(f"✗ {item_id} × {qty}: {row['error']}", file=sys.stderr)

    if ns.json:
        print(json.dumps({"sold": sold, "unfilled": unfilled, "failed": failed, "kept": sorted(keep)}, indent=2, ensure_ascii=False))
    return 1 if failed else 0



def cmd_guide(backend: Backend, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx guide", add_help=True)
    parser.add_argument("topic", nargs="?")
    parser.add_argument("--list", action="store_true", help="list bundled field cards")
    parser.add_argument("--search", metavar="TEXT", help="search bundled field cards")
    parser.add_argument("--live", action="store_true", help="require the current in-game guide")
    parser.add_argument("--offline", action="store_true", help="use bundled field cards only")
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    if ns.live and ns.offline:
        parser.error("--live and --offline are mutually exclusive")
    if ns.search and ns.live:
        parser.error("--search searches local cards; omit --live")

    if (ns.list and not ns.live) or (not ns.topic and not ns.search and not ns.live):
        guides = list_guides()
        if ns.json:
            print(json.dumps(guides, indent=2, ensure_ascii=False))
        else:
            for row in guides:
                live = f" · live: {row['live']}" if row["live"] else ""
                print(f"{row['topic']:<12} {row['summary']}{live}")
            print("For all current server guides: smx guide --live")
        return 0

    if ns.search:
        hits = search_guides(ns.search)
        if ns.json:
            print(json.dumps({"query": ns.search, "hits": hits}, indent=2, ensure_ascii=False))
        else:
            if not hits:
                print(f'No local guide hits for "{ns.search}".')
            for hit in hits:
                print(f"{hit['topic']}:{hit['line']}: {hit['text']}")
        return 0

    topic = str(ns.topic).casefold() if ns.topic else ""

    def show_local(fallback_reason: str | None = None) -> int:
        if ns.json:
            payload = json.loads(guide_json(topic))
            payload["source"] = "bundled"
            payload["fallback"] = fallback_reason is not None
            if fallback_reason is not None:
                payload["fallback_reason"] = fallback_reason[:240]
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        else:
            print(load_guide(topic))
        return 0

    if ns.offline:
        if topic not in GUIDES:
            print(f'smx: no bundled card for "{topic}". Use smx guide {topic} to query the server.', file=sys.stderr)
            return 2
        return show_local()

    # Let the official CLI resolve guides, including newly added upstream topics.
    # These mappings are ergonomic aliases, not a frozen catalog.
    live_guide = GUIDES[topic]["live"] if topic in GUIDES else topic
    # Unmapped local topics can still exist in the live game.
    # Omitting id lists live guides; supported by official client-v2.
    args = ["get_guide"] + ([f"id={live_guide or topic}"] if topic else [])
    result = backend.run(args, json_output=ns.json, timeout=20.0)
    if result.returncode == 0 and result.stdout.strip():
        sys.stdout.write(result.stdout)
        if result.stderr:
            sys.stderr.write(result.stderr)
        return 0

    if topic in GUIDES and not ns.live:
        reason = (result.stderr or result.stdout).strip() or "empty live guide response"
        print(
            f'smx: live guide unavailable for "{topic}" ({reason[:120]}); '
            "using bundled field card (may be stale).",
            file=sys.stderr,
        )
        return show_local(reason)

    if result.stdout:
        sys.stdout.write(result.stdout)
    if result.stderr:
        sys.stderr.write(result.stderr)
    if not topic:
        print("smx: could not fetch the live guide index.", file=sys.stderr)
    elif topic not in GUIDES:
        matches = difflib.get_close_matches(topic, sorted(GUIDES), n=3, cutoff=0.55)
        suffix = f" Local cards: {', '.join(matches)}." if matches else ""
        print(f'smx: no live guide for "{topic}".{suffix}', file=sys.stderr)
    elif result.returncode == 0 and not result.stdout.strip():
        print(f'smx: live guide "{topic}" returned no content.', file=sys.stderr)
    return result.returncode or 1




def _fleet_profile_status(profile: str):
    backend = Backend(profile=profile, interactive=False)  # parallel workers must not prompt
    result, payload = backend.json(["get_status"])
    if result.returncode != 0:
        return error_status(profile, result.stderr or result.stdout or f"backend exited {result.returncode}")
    if payload is None:
        return error_status(profile, "backend returned no JSON status payload")
    return status_from_payload(profile, payload)


def cmd_fleet(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx fleet", add_help=True)
    parser.add_argument("action", nargs="?", choices=("status", "check"), default="status")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--only-undocked", action="store_true")
    ns = parser.parse_args(argv)

    if os.environ.get("SPACEMOLT_SESSION"):
        print(
            "smx: fleet needs isolated profile sessions; unset SPACEMOLT_SESSION and use smx profiles.",
            file=sys.stderr,
        )
        return 2

    profile_rows = list_profiles()
    if not profile_rows:
        payload = {"ok": False, "profiles": [], "error": "no smx profiles configured"}
        if ns.json:
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        else:
            print("No smx profiles configured.")
        return 1 if ns.action == "check" else 0

    rows_by_name = {}
    runnable = []
    for profile in profile_rows:
        name = str(profile["name"])
        if not profile.get("session"):
            rows_by_name[name] = error_status(name, "profile has no session")
        else:
            runnable.append(name)

    if runnable:
        workers = min(8, len(runnable))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="smx-fleet") as pool:
            futures = {pool.submit(_fleet_profile_status, name): name for name in runnable}
            for future in as_completed(futures):
                name = futures[future]
                try:
                    rows_by_name[name] = future.result()
                except Exception as exc:
                    rows_by_name[name] = error_status(name, f"status collection failed: {exc}")

    rows = [rows_by_name[str(profile["name"])] for profile in profile_rows]
    ok = fleet_check_ok(rows)
    shown = [row for row in rows if not row.docked or not row.ok] if ns.only_undocked else rows

    if ns.json:
        print(
            json.dumps(
                {"ok": ok, "profiles": [row.as_dict() for row in shown]},
                indent=2,
                ensure_ascii=False,
            )
        )
    else:
        if shown:
            print(render_fleet(shown))
        elif ns.only_undocked:
            print("All profiles are docked.")
        if ns.action == "check":
            docked = sum(1 for row in rows if row.ok and row.docked)
            print(f"\nfleet check: {docked}/{len(rows)} docked" + (" ✓" if ok else " ✗"))

    if ns.action == "check" and not ok:
        return 1
    return 0




def _print_check_rows(checks: list[dict[str, Any]]) -> None:
    for check in checks:
        if check.get("warning"):
            marker = "!"
        else:
            marker = "✓" if check.get("ok") else "✗"
        print(f"{marker} {check.get('name', 'check')}: {check.get('detail', '')}")


def cmd_doctor(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx doctor", add_help=True)
    parser.add_argument("--online", action="store_true", help="also check latest official backend release")
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    try:
        report = doctor_report(online=ns.online)
    except Exception as exc:
        print(f"smx: doctor failed: {exc}", file=sys.stderr)
        return 1

    if ns.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        _print_check_rows(report["checks"])
        backend = report["backend"]
        if backend.get("tested"):
            print(f"  compatibility: last tested v{backend['tested']}; "
                  f"source-reviewed v{backend.get('source_reviewed') or '?'}")
        if ns.online and backend.get("latest"):
            suffix = "update available" if backend.get("update_available") else "current"
            print(f"  official backend: {backend.get('current') or '?'} -> {backend['latest']} ({suffix})")
    return 0 if report.get("healthy") else 1


def _backend_status(ns: argparse.Namespace) -> int:
    payload = backend_status(online=ns.action == "check")
    if ns.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(f"active    {payload['resolved']}")
        print(f"managed   {payload['managed']}")
        print(f"version   {payload.get('current') or '?'}")
        print(f"tested    {payload.get('tested') or '?'}")
        print(f"reviewed  {payload.get('source_reviewed') or '?'}")
        if payload.get("error"):
            print(f"error     {payload['error']}")
        if payload.get("maintenance_pending"):
            if payload.get("maintenance_error"):
                print(f"warning   backend maintenance state inaccessible: {payload['maintenance_error']}")
            else:
                print("warning   backend maintenance active or interrupted; run `smx backend recover` when idle")
        if ns.action == "check":
            if payload.get("check_error"):
                print(f"check error: {payload['check_error']}")
            else:
                print(f"latest    {payload.get('latest') or '?'}")
                print(f"update    {'yes' if payload.get('update_available') else 'no'}")
    return 0 if not (payload.get("error") or payload.get("check_error")) else 1


def _backend_update(ns: argparse.Namespace) -> int:
    payload = install_backend(ns.version)
    if ns.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    elif payload.get("updated"):
        print(f"updated official backend: {payload.get('previous') or 'missing'} -> {payload['current']}")
        print(f"path: {payload['path']}")
        print(f"verified: {payload.get('digest') or 'sha256'}")
    else:
        print(f"official backend already at: {payload['current']}")
        print(f"path: {payload['path']}")
    return 0


def _backend_rollback(ns: argparse.Namespace) -> int:
    payload = rollback_backend()
    if ns.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(f"rolled back official backend: {payload.get('previous') or 'unreadable'} -> {payload['current']}")
        print(f"path: {payload['path']}")
    return 0


def _backend_recover(ns: argparse.Namespace) -> int:
    payload = recover_backend()
    if ns.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    elif payload["recovered"]:
        print(f"recovered backend maintenance: {payload['path']}")
    else:
        print("no pending backend maintenance")
    return 0


def cmd_backend(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx backend", add_help=True)
    sub = parser.add_subparsers(dest="action", required=True)

    status = sub.add_parser("status", help="show active/managed backend without network access")
    status.add_argument("--json", action="store_true")

    check = sub.add_parser("check", help="compare backend with the latest official release")
    check.add_argument("--json", action="store_true")

    update = sub.add_parser("update", help="download and verify an official managed backend")
    update.add_argument("--version", help="exact official release, also for downgrades (default: latest)")
    update.add_argument("--json", action="store_true")

    rollback = sub.add_parser("rollback", help="swap back to the backend kept by the last update")
    rollback.add_argument("--json", action="store_true")

    recover = sub.add_parser("recover", help="recover interrupted maintenance without downloading")
    recover.add_argument("--json", action="store_true")

    ns = parser.parse_args(argv)
    handlers = {"status": _backend_status, "check": _backend_status,
                "update": _backend_update, "rollback": _backend_rollback, "recover": _backend_recover}
    try:
        code = handlers[ns.action](ns)
    except KeyboardInterrupt:
        print("smx: backend maintenance interrupted; use `smx backend recover` if needed", file=sys.stderr)
        return 130
    except Exception as exc:
        print(f"smx: backend {ns.action} failed: {exc}", file=sys.stderr)
        return 1
    if ns.action in {"update", "rollback"} and os.environ.get("SMX_BACKEND") and not ns.json:
        print("warning: SMX_BACKEND is set, so the managed backend may not be the active backend.", file=sys.stderr)
    return code


def cmd_mcp(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx mcp", add_help=True)
    parser.add_argument("profile", nargs="?", choices=sorted(PROFILES))
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    if ns.json:
        print(profiles_json(ns.profile))
        return 0

    if ns.profile:
        profile = PROFILES[ns.profile]
        role = "gameplay" if profile["runtime"] else "development only"
        print(f"{ns.profile}: {profile['endpoint']}")
        print(f"{profile['purpose']} ({role})")
        return 0

    print(f"gameplay  {PROFILES['gameplay']['endpoint']}")
    print("          complete v2 MCP tool set for playing")
    print(f"docs      {PROFILES['docs']['endpoint']}")
    print("          read-only contract docs for developing smx; not a gameplay dependency")
    return 0





def extract_smx_globals(argv: list[str]) -> tuple[str | None, list[str], list[str]]:
    profile: str | None = None
    field_values: list[str] = []
    rest = list(argv)

    while rest:
        token = rest[0]
        if token in {"-p", "--profile"}:
            if len(rest) < 2:
                raise ValueError(f"{token} requires a profile name")
            profile = canonical_profile(rest[1])
            rest = rest[2:]
            continue
        if token.startswith("--profile="):
            profile = canonical_profile(token.split("=", 1)[1])
            rest = rest[1:]
            continue
        if token in {"--fields", "--field"}:
            if len(rest) < 2:
                raise ValueError(f"{token} requires a field path")
            field_values.append(rest[1])
            rest = rest[2:]
            continue
        if token.startswith("--fields=") or token.startswith("--field="):
            field_values.append(token.split("=", 1)[1])
            rest = rest[1:]
            continue
        break

    return profile, parse_fields(field_values), rest


def _project_backend_payload(backend: Backend, args: list[str], fields: list[str]) -> int:
    result, payload = backend.json(args)
    if result.returncode != 0:
        sys.stderr.write(result.stderr or result.stdout)
        for hint in id_suggestions(backend.profile, args[1:]):
            print(hint, file=sys.stderr)
        return result.returncode
    if payload is None:
        print("smx: backend returned no JSON payload to project.", file=sys.stderr)
        return 1

    projected, missing = project_fields(payload, fields)
    if missing:
        print(f"smx: fields not found: {', '.join(missing)}", file=sys.stderr)
        return 2
    print(json.dumps(projected, indent=2, ensure_ascii=False))
    return 0


WATCH_SAFE_EXACT = {"accounts", "catalog", "help", "storage/view", "spacemolt_storage/view"}
WATCH_SAFE_PREFIXES = ("get_", "list_", "view_", "find_", "search_")
# Prefix matches that are live mutations (docs MCP marks them [mutation]).
WATCH_UNSAFE_EXACT = {"list_for_sale", "list_ship_for_sale"}
# Server v0.734.2: repeated unchanged same-tick reads of these return read_repeat_limited.
# get_status is the official alias of get_state; view_storage of storage/view.
TICK_LIMITED_READS = {"get_state", "get_status", "get_ship", "get_cargo", "storage/view", "view_storage"}
TICK_SECONDS = 10.0


def is_tick_limited_read(command: str) -> bool:
    normalized = ALIASES.get(normalize_command(command), normalize_command(command))
    group, _, action = normalized.rpartition("/")
    group = group.removeprefix("spacemolt_").removeprefix("spacemolt")
    return (f"{group}/{action}" if group else action) in TICK_LIMITED_READS


def watch_command_is_read_only(command: str, args: Iterable[str] = ()) -> bool:
    normalized = ALIASES.get(normalize_command(command), normalize_command(command))
    action = normalized.split("/", 1)[-1]
    if action in WATCH_UNSAFE_EXACT:
        return False
    if action == "get_notifications":
        # get_notifications drains the queue unless clear=false is passed; the last clear= wins.
        clears = [arg.split("=", 1)[1].strip() for arg in args if arg.lower().startswith("clear=")]
        return bool(clears) and clears[-1] == "false"
    return normalized in WATCH_SAFE_EXACT or action in WATCH_SAFE_EXACT or action.startswith(WATCH_SAFE_PREFIXES)


def _parse_watch_args(argv: list[str]) -> tuple[float, int | None, list[str], list[str]]:
    interval = 10.0
    count: int | None = None
    field_values: list[str] = []
    command_args: list[str] = []
    i = 0
    passthrough = False

    while i < len(argv):
        token = argv[i]
        if passthrough:
            command_args.append(token)
            i += 1
            continue
        if token == "--":
            passthrough = True
            i += 1
            continue
        if token in {"-n", "--interval"}:
            if i + 1 >= len(argv):
                raise ValueError(f"{token} requires seconds")
            interval = float(argv[i + 1])
            i += 2
            continue
        if token.startswith("--interval="):
            interval = float(token.split("=", 1)[1])
            i += 1
            continue
        if token in {"-c", "--count"}:
            if i + 1 >= len(argv):
                raise ValueError(f"{token} requires a positive integer")
            count = int(argv[i + 1])
            i += 2
            continue
        if token.startswith("--count="):
            count = int(token.split("=", 1)[1])
            i += 1
            continue
        if token in {"--fields", "--field"}:
            if i + 1 >= len(argv):
                raise ValueError(f"{token} requires a field path")
            field_values.append(argv[i + 1])
            i += 2
            continue
        if token.startswith("--fields=") or token.startswith("--field="):
            field_values.append(token.split("=", 1)[1])
            i += 1
            continue
        command_args.append(token)
        i += 1

    if interval < 1:
        raise ValueError("watch interval must be at least 1 second")
    if count is not None and count < 1:
        raise ValueError("watch count must be at least 1")
    if not command_args:
        raise ValueError("watch requires a read-only command")
    return interval, count, parse_fields(field_values), command_args


def cmd_watch(backend: Backend, argv: list[str]) -> int:
    try:
        interval, count, fields, command_args = _parse_watch_args(argv)
    except (TypeError, ValueError) as exc:
        print(f"smx: {exc}", file=sys.stderr)
        return 2

    command = command_args[0]
    normalized = ALIASES.get(normalize_command(command), normalize_command(command))
    official_args = [normalized, *command_args[1:]]
    if not watch_command_is_read_only(command, command_args[1:]):
        print(
            f'smx: refusing to watch potentially mutating command "{command}". '
            "Use watch only with read-only get/list/view/find/search commands "
            "(get_notifications only with clear=false).",
            file=sys.stderr,
        )
        return 2
    if interval < TICK_SECONDS and is_tick_limited_read(command):
        print(
            f"smx: {normalized} is limited to one unchanged read per tick; "
            f"using --interval {TICK_SECONDS:g}.",
            file=sys.stderr,
        )
        interval = TICK_SECONDS

    iteration = 0
    try:
        while True:
            iteration += 1
            if iteration > 1:
                if sys.stdout.isatty():
                    print("\x1b[2J\x1b[H", end="")
                else:
                    print(f"\n--- refresh {iteration} ---")

            if fields:
                rc = _project_backend_payload(backend, official_args, fields)
                if rc != 0:
                    return rc
            else:
                result = _cargo_text(backend) if command_args == ["cargo"] else backend.run(official_args)
                if result.stdout:
                    sys.stdout.write(result.stdout)
                    if not result.stdout.endswith("\n"):
                        print()
                if result.stderr:
                    sys.stderr.write(result.stderr)
                if result.returncode != 0:
                    return result.returncode

            if count is not None and iteration >= count:
                return 0
            time.sleep(interval)
    except KeyboardInterrupt:
        return 130



def extract_global_profile(argv: list[str]) -> tuple[str | None, list[str]]:
    if not argv:
        return None, argv
    token = argv[0]
    if token in {"-p", "--profile"}:
        if len(argv) < 2:
            raise ValueError(f"{token} requires a profile name")
        return canonical_profile(argv[1]), argv[2:]
    if token.startswith("--profile="):
        return canonical_profile(token.split("=", 1)[1]), argv[1:]
    return None, argv


def cmd_profiles(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx profiles", add_help=True)
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)
    rows = list_profiles()
    if ns.json:
        print(json.dumps(rows, indent=2, ensure_ascii=False))
        return 0
    if not rows:
        print("No smx profiles yet.")
        return 0
    for row in rows:
        marker = "*" if row["default"] else " "
        session = "session" if row["session"] else "empty"
        print(f"{marker} {row['name']:<16} {session}")
    return 0


def cmd_profile(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="smx profile", add_help=True)
    sub = parser.add_subparsers(dest="action", required=True)

    add = sub.add_parser("add", help="create an isolated profile")
    add.add_argument("name")
    add.add_argument("--use", action="store_true", help="make it the default profile")

    use = sub.add_parser("use", help="set the default profile")
    use.add_argument("name")

    login = sub.add_parser("login", help="login into one isolated profile")
    login.add_argument("name")
    login.add_argument("username")
    login.add_argument("--use", action="store_true", help="make it the default profile")
    login.add_argument("--password-stdin", action="store_true")

    migrate = sub.add_parser("migrate", help="move the old flat session into a profile")
    migrate.add_argument("name")

    remove = sub.add_parser("remove", help="delete a profile and its session")
    remove.add_argument("name")
    remove.add_argument("--yes", action="store_true", help="confirm credential/session deletion")

    ns = parser.parse_args(argv)
    try:
        name = canonical_profile(ns.name)
    except ValueError as exc:
        print(f"smx: {exc}", file=sys.stderr)
        return 2

    if ns.action == "add":
        path = add_profile(name)
        if ns.use:
            set_default_profile(name)
        print(f"{name}: {path}")
        return 0

    if ns.action == "use":
        known = {row["name"] for row in list_profiles()}
        if name not in known:
            print(f'smx: profile "{name}" does not exist; run `smx profile add {name}` first.', file=sys.stderr)
            return 2
        set_default_profile(name)
        print(f"default profile: {name}")
        return 0

    if ns.action == "login":
        add_profile(name)
        if ns.password_stdin:
            password = sys.stdin.readline().rstrip("\r\n")
        else:
            password = getpass.getpass(f"SpaceMolt password for {ns.username}: ")
        if not password:
            print("smx: empty password refused.", file=sys.stderr)
            return 2
        backend = Backend(profile=name)
        result = backend.run(["login", ns.username, password])
        if result.stdout:
            sys.stdout.write(result.stdout)
        if result.stderr:
            sys.stderr.write(result.stderr)
        if result.returncode == 0 and ns.use:
            set_default_profile(name)
        return result.returncode

    if ns.action == "migrate":
        try:
            destination = migrate_legacy_session(name)
        except (ValueError, FileNotFoundError, FileExistsError) as exc:
            print(f"smx: {exc}", file=sys.stderr)
            return 2
        print(f"migrated legacy session -> {destination}")
        print(f"default profile: {name}")
        return 0

    if ns.action == "remove":
        if not ns.yes:
            print("smx: refusing to delete profile credentials without --yes.", file=sys.stderr)
            return 2
        try:
            remove_profile(name)
        except FileNotFoundError as exc:
            print(f"smx: {exc}", file=sys.stderr)
            return 2
        print(f"removed profile: {name}")
        return 0

    return 2


def cmd_paths(argv: list[str], profile: str | None = None) -> int:
    parser = argparse.ArgumentParser(prog="smx paths", add_help=True)
    parser.add_argument("--json", action="store_true")
    ns = parser.parse_args(argv)

    selected = profile or default_profile()
    payload = {
        "profile": selected,
        "state_dir": str(state_dir()),
        "session_file": str(selected_session_path(profile)),
        "managed_backend": str(managed_backend_path()),
        "resolved_backend": resolve_backend(),
    }
    if ns.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(f"profile   {payload['profile'] or '(legacy/default)'}")
        print(f"state     {payload['state_dir']}")
        print(f"session   {payload['session_file']}")
        print(f"backend   {payload['resolved_backend']}")
        print(f"managed   {payload['managed_backend']}")
    return 0


def print_help() -> None:
    print(
        """smx — ergonomic companion shell for the official SpaceMolt v2 CLI

Usage:
  smx [-p PROFILE] <command> [args...]  run with an isolated gameplay profile
  smx <command> [args...]               pass through to `spacemolt`
  smx nearby [--all] [--json]   visible-threat summary from get_nearby
  smx missions [--json]         active + available missions
  smx route ID [--reserve N] [--check]   preview route + fuel safety
  smx survive [--check] [--json]          read-only combat and survival triage
  smx autodock [--target ID] [--execute] guarded same-system docking
  smx sell-all [options]        sell current cargo through v2
  smx ids [KIND] [--refresh]    IDs seen in official responses (per profile)
  smx where-can-i ITEM          markets where an item was last seen locally
  smx inbox [--peek] [--all]    notifications with routine events collapsed
  smx --dry-run <command>       preview a command; it is not sent
  smx guide [topic]             fetch live game guide (offline card fallback)
  smx mcp [gameplay|docs]       print canonical MCP endpoints and roles
  smx paths                      show backend, profile and state locations
  smx profiles                   list isolated gameplay profiles
  smx fleet [check]               show/check every gameplay profile
  smx watch [options] <command>     refresh a read-only command safely
  smx doctor [--online]              diagnose local smx/backend/profile state
  smx backend <status|check|update|rollback>   manage official CLI (update --version X pins)
  smx profile <action>           add/use/login/migrate/remove profiles

Conveniences:
  status, ship, cargo, system, poi, map, skills, notifications
  kebab-case is accepted: get-map -> get_map
  failed typo commands get fuzzy suggestions, never auto-executed
  --fields a,b projects selected JSON paths from official command output
  guide --search TEXT finds narrow advice without dumping every card

sell-all options:
  --dry-run                     preview only
  --keep ITEM[,ITEM...]         exclude cargo IDs (repeatable)
  --json                        machine-readable aggregate output

Environment:
  SMX_PROFILE=name                  choose the gameplay profile by default
  SMX_BACKEND=/path/to/spacemolt  override the official client executable
  SMX_STATE_DIR=/path/to/state      override smx private state directory
  SPACEMOLT_SESSION=/path/file.json override the official session file
"""
    )


# Server renders `result` as "Cargo: 0/0 used, 0 available." on every ship; the official CLI prints it verbatim.
CARGO_HEADER_RE = re.compile(r"^Cargo: \d+/\d+ used, \d+ available\.", re.MULTILINE)


def _cargo_header(payload: dict[str, Any], text: str) -> str:
    content = unwrap_payload(payload)
    ship = content.get("ship") if isinstance(content, dict) else None
    if not isinstance(ship, dict):
        return text
    used, capacity = ship.get("cargo_used"), ship.get("cargo_capacity")
    if type(used) is not int or type(capacity) is not int:
        return text
    return CARGO_HEADER_RE.sub(f"Cargo: {used}/{capacity} used, {max(capacity - used, 0)} available.", text, count=1)


def _cargo_text(backend: Backend) -> BackendResult:
    """Text `cargo` with the header taken from the same response's ship block."""
    result, payload = backend.json(["get_cargo"])
    if result.returncode != 0 or (isinstance(payload, dict) and payload.get("error")):
        return BackendResult(result.returncode or 1, result.stdout, result.stderr)
    text = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(text, str):
        return result
    # JSON mode skips the official notification printing; keep every event.
    lines = []
    for row in payload.get("notifications") or []:
        if not isinstance(row, dict):
            continue
        data = row.get("data")
        message = data.get("message") if isinstance(data, dict) else None
        if not isinstance(message, str) or not message:
            message = json.dumps(data, ensure_ascii=False)
        lines.append(f"[{clean(str(row.get('msg_type') or row.get('type') or 'unknown'))}] {clean(message)}")
    lines.append(_cargo_header(payload, text))
    return BackendResult(0, "\n".join(lines) + "\n", result.stderr)


def _passthrough(backend: Backend, argv: list[str], fields: list[str] | None = None) -> int:
    command = normalize_command(argv[0])
    command = ALIASES.get(command, command)
    if fields:
        return _project_backend_payload(backend, [command, *argv[1:]], fields)
    result = _cargo_text(backend) if argv == ["cargo"] else backend.run([command, *argv[1:]])
    if result.stdout:
        sys.stdout.write(result.stdout)
    if result.stderr:
        sys.stderr.write(result.stderr)
    if result.returncode == 0:
        return 0

    for hint in id_suggestions(backend.profile, argv[1:]):
        print(hint, file=sys.stderr)
    combined = f"{result.stdout}\n{result.stderr}".lower()
    if "unknown command" in combined or "unknown help topic" in combined:
        help_result = backend.run(["help"])
        candidates = parse_help_commands(help_result.stdout)
        matches = suggest(command, candidates)
        if matches:
            print(f"smx: did you mean {', '.join(matches)}?", file=sys.stderr)
    return result.returncode


def _utf8_output() -> None:
    # Redirected Windows streams default to the ANSI code page, which cannot hold all game text.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def main(argv: list[str] | None = None) -> int:
    _utf8_output()
    try:
        return _main(argv)
    except BrokenPipeError:
        # Output piped into head/less that closed early; exit quietly like coreutils.
        devnull = os.open(os.devnull, os.O_WRONLY)
        try:
            os.dup2(devnull, sys.stdout.fileno())
        finally:
            os.close(devnull)
        return 141


def _main(argv: list[str] | None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    try:
        profile, fields, argv = extract_smx_globals(argv)
    except ValueError as exc:
        print(f"smx: {exc}", file=sys.stderr)
        return 2
    if not argv or argv[0] in {"-h", "--help", "help"} and len(argv) == 1:
        print_help()
        return 0

    backend = Backend(profile=profile)
    head = argv[: argv.index("--")] if "--" in argv else argv
    if "--dry-run" in head:
        rest = [arg for arg in head if arg != "--dry-run"] + argv[len(head):]
        if not rest:
            print("smx: --dry-run requires a command", file=sys.stderr)
            return 2
        if rest[0] not in LOCAL_COMMANDS:
            normalized = normalize_command(rest[0])
            return cmd_dry_run(backend, ALIASES.get(normalized, normalized), rest[1:], watch_command_is_read_only)
        if rest[0] not in {"sell-all", "sellall"}:
            print(f"smx: --dry-run is not available for local command `{rest[0]}`; nothing was run", file=sys.stderr)
            return 2
        argv = [*rest, "--dry-run"]
    command = argv[0]
    rest = argv[1:]
    if fields and command in LOCAL_COMMANDS:
        print("smx: --fields is supported for official passthrough commands; use the local command's own --json option otherwise.", file=sys.stderr)
        return 2
    if command in {"nearby", "near"}:
        return cmd_nearby(backend, rest)
    if command in {"sell-all", "sellall"}:
        return cmd_sell_all(backend, rest)
    if command == "missions":
        return cmd_missions(backend, rest)
    if command == "ids":
        return cmd_ids(backend, rest)
    if command == "where-can-i":
        return cmd_where_can_i(backend, rest)
    if command == "inbox":
        return cmd_inbox(backend, rest)
    if command == "route":
        return cmd_route(backend, rest)
    if command == "survive":
        return cmd_survive(backend, rest)
    if command == "autodock":
        return cmd_autodock(backend, rest)
    if command == "guide":
        return cmd_guide(backend, rest)
    if command == "mcp":
        return cmd_mcp(rest)
    if command == "fleet":
        return cmd_fleet(rest)
    if command == "paths":
        return cmd_paths(rest, profile)
    if command == "profiles":
        return cmd_profiles(rest)
    if command == "profile":
        return cmd_profile(rest)
    if command == "watch":
        return cmd_watch(backend, rest)
    if command == "doctor":
        return cmd_doctor(rest)
    if command == "backend":
        return cmd_backend(rest)
    return _passthrough(backend, argv, fields)


if __name__ == "__main__":
    raise SystemExit(main())
