"""Short text view of the official mission responses. `--json` stays the full payload.

Fields follow the schemas' primary display set. An unrecognised shape is printed
as JSON, so nothing disappears silently.
"""
from __future__ import annotations

import json
from typing import Any, TypeGuard

from .fieldtools import clean
from .projection import unwrap_payload


def _text(value: Any) -> str:
    """One line of server text; player factions write mission boards."""
    return " ".join(clean(str(value)).split())


def _raw(payload: Any) -> list[str]:
    return [json.dumps(unwrap_payload(payload), indent=2, ensure_ascii=False)]


def _is_rows(node: Any) -> TypeGuard[list[dict[str, Any]]]:
    return isinstance(node, list) and all(
        isinstance(row, dict) and "mission_id" in row and "title" in row for row in node)


def _has(node: dict[str, Any], key: str) -> bool:
    """A null or blank value counts as absent: no "None", no dangling separator."""
    value = node.get(key)
    return value is not None and bool(_text(value))


def _entry(row: dict[str, Any]) -> list[str]:
    facts: list[str] = []
    if _has(row, "type"):
        facts.append(_text(row["type"]))
    if _has(row, "difficulty"):
        facts.append(f"difficulty {_text(row['difficulty'])}")
    if _has(row, "percent_complete"):
        facts.append(f"{_text(row['percent_complete'])}% done")
    # Active missions define 0 (no_expiry covers "none"); the board schema does not,
    # and standing offers arrive with 0, so say nothing about those.
    if row.get("no_expiry") is True:
        facts.append("no deadline")
    elif _has(row, "expires_in_ticks") and (row["expires_in_ticks"] != 0 or _has(row, "percent_complete")):
        facts.append(f"expires in {_text(row['expires_in_ticks'])} ticks")
    rewards = row.get("rewards")
    if isinstance(rewards, dict) and _has(rewards, "credits"):
        facts.append(f"reward {_text(rewards['credits'])}cr")

    lines = [f"  {_text(row['title'])}  [{_text(row['mission_id'])}]"]
    if facts:
        lines.append("    " + " · ".join(facts))
    objectives = row.get("objectives")
    for objective in objectives if isinstance(objectives, list) else []:
        # Board objectives carry no progress; only active ones do.
        if not isinstance(objective, dict) or "current" not in objective:
            continue
        mark = "x" if objective.get("completed") is True else " "
        shown = {key: _text(objective[key]) if _has(objective, key) else "?"
                 for key in ("description", "current", "required")}
        lines.append(f"    [{mark}] {shown['description']} ({shown['current']}/{shown['required']})")
    return lines


def render_active(payload: Any) -> list[str]:
    data = unwrap_payload(payload)
    missions = data.get("missions") if isinstance(data, dict) else None
    rows = missions.get("active") if isinstance(missions, dict) else None
    if not isinstance(missions, dict) or not _is_rows(rows):
        return ["ACTIVE MISSIONS", *_raw(payload)]
    limit = missions.get("max_missions")
    count = f"{len(rows)}/{_text(limit)}" if limit is not None else str(len(rows))
    lines = [f"ACTIVE MISSIONS ({count})"]
    for row in rows:
        lines.extend(_entry(row))
    return lines if rows else [*lines, "  none"]


def render_available(payload: Any, *, no_board: bool = False) -> list[str]:
    if no_board:
        return ["AVAILABLE MISSIONS", "  no mission board here"]
    data = unwrap_payload(payload)
    rows = data.get("missions") if isinstance(data, dict) else None
    if not isinstance(data, dict) or not _is_rows(rows):
        return ["AVAILABLE MISSIONS", *_raw(payload)]
    base = data.get("base_name")
    lines = [f"AVAILABLE MISSIONS{f' at {_text(base)}' if base else ''} ({len(rows)})"]
    for row in rows:
        lines.extend(_entry(row))
    return lines if rows else [*lines, "  none"]
