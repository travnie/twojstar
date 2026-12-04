import contextlib
import io
import json
import unittest

from smx.cli import (Backend, BackendResult, assess_threat, cmd_missions, cmd_nearby,
                     cmd_sell_all, extract_cargo_items, extract_global_profile,
                     normalize_command, parse_help_commands, suggest)


class CliTests(unittest.TestCase):

    def test_json_drops_session_from_payload_and_raw_stdout(self):
        envelope = {"error": {"code": "x"}, "session": {"id": "fake-session-id"}}

        class Fake(Backend):
            def __init__(self):
                pass

            def run(self, args, *, json_output=False, timeout=None):
                return BackendResult(1, json.dumps(envelope), "")

        result, payload = Fake().json(["get_status"])
        self.assertEqual(payload, {"error": {"code": "x"}})
        # Composed commands echo stdout on failure.
        self.assertNotIn("fake-session-id", result.stdout)
        self.assertEqual(result.returncode, 1)

    def test_composed_json_output_has_no_session(self):
        envelope = {"structuredContent": {"nearby": []}, "session": {"id": "fake-session-id"}}

        class Fake(Backend):
            def __init__(self):
                pass

            def run(self, args, *, json_output=False, timeout=None):
                return BackendResult(0, json.dumps(envelope), "")

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_nearby(Fake(), ["--json"]), 0)
        self.assertNotIn("fake-session-id", output.getvalue())

    def test_extracts_global_profile_before_command(self):
        profile, argv = extract_global_profile(["-p", "Gremlin", "status"])
        self.assertEqual(profile, "gremlin")
        self.assertEqual(argv, ["status"])

    def test_normalizes_kebab_case(self):
        self.assertEqual(normalize_command("get-map"), "get_map")
        self.assertEqual(normalize_command("market/view-market"), "market/view_market")

    def test_parses_official_help_groups(self):
        commands = parse_help_commands("core: get_status, get_ship, get_map\nmarket: view_market, create_sell_order\n")
        self.assertIn("get_status", commands)
        self.assertIn("view_market", commands)
        self.assertIn("sell-all", commands)

    def test_fuzzy_suggestion(self):
        matches = suggest("get-stauts", {"get_status", "get_ship", "get_map"})
        self.assertEqual(matches[0], "get_status")

    def test_extracts_cargo_without_duplicates(self):
        payload = {
            "result": {
                "cargo": [
                    {"item_id": "ore_iron", "quantity": 12},
                    {"item_id": "fuel_cell", "quantity": 3},
                    {"item_id": "quest", "quantity": 1, "quest_item": True},
                ]
            }
        }
        self.assertEqual(extract_cargo_items(payload), [("fuel_cell", 3), ("ore_iron", 12)])

    def test_nearby_includes_current_v2_pirates_and_empire_npcs(self):
        calls = []

        class Backend:
            @staticmethod
            def json(args):
                calls.append(args)
                return BackendResult(0, "", ""), {
                    "structuredContent": {
                        "nearby": [{"player_id": "p1", "username": "Scout"}],
                        "pirates": [{"pirate_id": "pir1", "name": "Raider", "tier": 2}],
                        "empire_npcs": [{"npc_id": "npc1", "name": "Patrol", "role": "guard"}],
                    }
                }

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_nearby(Backend(), ["--json"]), 0)
        self.assertEqual(calls, [["get_nearby"]])
        rows = json.loads(output.getvalue())["assessment"]
        self.assertEqual({row["kind"]: row["name"] for row in rows}, {
            "player": "Scout", "pirate": "Raider", "empire NPC": "Patrol",
        })
        self.assertGreater(next(row["score"] for row in rows if row["kind"] == "pirate"), 0)

    def test_threat_scores_boss_pirates_and_ignores_offline_players(self):
        boss, _, reasons = assess_threat({"kind": "pirate", "is_boss": True})
        regular, _, _ = assess_threat({"kind": "pirate"})
        self.assertGreater(boss, regular)
        self.assertIn("boss", reasons)
        self.assertEqual(assess_threat({"kind": "player", "offline": True, "in_combat": True})[0], 0)

    def test_nearby_folds_only_quiet_docked_and_offline_players(self):
        content = {
            "nearby": [
                {"player_id": "p1", "username": "Parked", "docked": True},
                {"player_id": "p2", "username": "Away", "offline": True},
                {"player_id": "p3", "username": "Loitering"},
                {"player_id": "p4", "username": "Brawler", "docked": True, "in_combat": True},
                {"player_id": "p5", "username": "Evil\x1b[2J\nName"},
                {"player_id": "p6", "username": "Ghost", "offline": True, "in_combat": True},
            ],
            "empire_npcs": [{"npc_id": "n1", "name": "Patrol", "docked": True}],
            "offline_collapsed": 12,
        }

        class Backend:
            @staticmethod
            def json(args):
                return BackendResult(0, "", ""), {"structuredContent": content}

        def run(*argv):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(cmd_nearby(Backend(), list(argv)), 0)
            return output.getvalue()

        short = run()
        for shown in ("Loitering", "Brawler", "Ghost", "Patrol", "Evil[2J Name"):
            self.assertIn(shown, short)
        self.assertNotIn("Parked", short)
        self.assertNotIn("Away", short)
        self.assertIn("Players not shown: 1 docked, 1 offline (--all lists them).", short)
        self.assertIn("Also 12 offline players the server did not list.", short)
        everything = run("--all")
        self.assertIn("Parked", everything)
        self.assertIn("Away", everything)
        self.assertNotIn("Players not shown", everything)
        self.assertEqual(len(json.loads(run("--json"))["assessment"]), 7)

    def test_nearby_reports_server_collapsed_players_when_none_are_listed(self):
        class Backend:
            @staticmethod
            def json(args):
                return BackendResult(0, "", ""), {"structuredContent": {"nearby": [], "offline_collapsed": 12}}

        for argv in ([], ["--all"]):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(cmd_nearby(Backend(), argv), 0)
            self.assertEqual(output.getvalue().splitlines(), [
                "No visible nearby actors.", "Also 12 offline players the server did not list."])

    def test_nearby_reports_players_cut_by_the_list_cap(self):
        content = {
            "nearby": [{"player_id": "p1", "username": "Scout"}],
            "count": 50, "offline_collapsed": 5, "total_players": 62,
        }

        class Backend:
            @staticmethod
            def json(args):
                return BackendResult(0, "", ""), {"structuredContent": content}

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_nearby(Backend(), []), 0)
        lines = output.getvalue().splitlines()
        self.assertIn("Also 5 offline players the server did not list.", lines)
        self.assertIn("Also 7 players cut by the server's 50-player list cap.", lines)

    def test_nearby_ignores_missing_or_consistent_totals(self):
        def backend_for(content):
            class Backend:
                @staticmethod
                def json(args):
                    return BackendResult(0, "", ""), {"structuredContent": content}
            return Backend()

        for content in ({"nearby": [{"player_id": "p1", "username": "Scout"}]},
                        {"nearby": [{"player_id": "p1", "username": "Scout"}], "count": 1, "total_players": 1},
                        {"nearby": [], "total_players": True}):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(cmd_nearby(backend_for(content), []), 0)
            self.assertNotIn("list cap", output.getvalue())

    def test_nearby_lists_repeaters_and_flags_the_fighting_ones(self):
        content = {"nearby": [], "repeaters": [
            {"repeater_id": "r1", "name": "Relay", "ship_class": "node", "in_battle": False},
            {"repeater_id": "r2", "name": "Relay", "ship_class": "node", "in_battle": True},
        ]}

        class Backend:
            @staticmethod
            def json(args):
                return BackendResult(0, "", ""), {"structuredContent": content}

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_nearby(Backend(), []), 0)
        lines = output.getvalue().splitlines()
        # Same name, different IDs: both stay, the fighting one first.
        self.assertIn("Relay [repeater] \u00b7 node \u00b7 in combat", lines[0])
        self.assertIn("Relay [repeater] \u00b7 node \u00b7 no visible threat signals", lines[1])
        self.assertNotIn("Players not shown", output.getvalue())

    def test_nearby_reports_unknown_signature(self):
        class Backend:
            @staticmethod
            def json(_args):
                return BackendResult(0, "", ""), {"structuredContent": {"nearby": [], "unknown_signature": True}}

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_nearby(Backend(), []), 0)
        self.assertIn("Unknown signature", output.getvalue())

    def test_missions_keeps_active_when_board_unavailable(self):
        class Backend:
            @staticmethod
            def json(args):
                if args == ["get_active_missions"]:
                    return BackendResult(0, "", ""), {"structuredContent": {"missions": [{"id": "m1"}]}}
                error = {"error": {"code": "no_mission_service", "message": "no board"}}
                return BackendResult(1, json.dumps(error), ""), error

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_missions(Backend(), ["--json"]), 0)
        combined = json.loads(output.getvalue())
        self.assertEqual(combined["active"]["structuredContent"]["missions"], [{"id": "m1"}])
        self.assertEqual(combined["available"]["error"]["code"], "no_mission_service")

    def test_missions_fails_on_other_board_errors(self):
        class Backend:
            @staticmethod
            def json(args):
                if args == ["get_active_missions"]:
                    return BackendResult(0, "", ""), {"structuredContent": {"missions": []}}
                error = {"error": {"code": "rate_limited", "message": "slow down"}}
                return BackendResult(1, json.dumps(error), ""), error

        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(cmd_missions(Backend(), ["--json"]), 1)

    def test_sell_all_reports_actual_fill_and_unsold_items(self):
        calls = []

        class Backend:
            @staticmethod
            def json(args):
                calls.append(args)
                if args == ["get_cargo"]:
                    return BackendResult(0, "", ""), {"structuredContent": {
                        "cargo": [{"item_id": "iron_ore", "quantity": 12}]
                    }}
                return BackendResult(0, "", ""), {"structuredContent": {
                    "details": {"quantity_sold": 4, "unsold": 8}
                }}

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(cmd_sell_all(Backend(), ["--json"]), 0)
        self.assertEqual(calls, [["get_cargo"], ["sell", "id=iron_ore", "quantity=12"]])
        result = json.loads(output.getvalue())
        self.assertEqual(result["sold"][0]["quantity"], 4)
        self.assertEqual(result["unfilled"], [{"item_id": "iron_ore", "quantity": 8}])

    def test_threat_marks_pirate_combat_ship(self):
        score, marker, reasons = assess_threat(
            {"kind": "pirate", "ship_class": "Raider Gunship", "tier": "elite", "in_combat": True}
        )
        self.assertGreaterEqual(score, 7)
        self.assertEqual(marker, "☠️")
        self.assertIn("pirate", reasons)
        self.assertIn("tier elite", reasons)

    def test_civilian_defaults_low(self):
        score, marker, reasons = assess_threat({"kind": "player", "ship_class": "Cargo Hauler"})
        self.assertEqual(score, 0)
        self.assertEqual(marker, "⬜")
        self.assertEqual(reasons, [])


if __name__ == "__main__":
    unittest.main()
