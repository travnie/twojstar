import unittest

from smx.missions import render_active, render_available


def active(rows):
    return {"structuredContent": {"missions": {"active": rows, "max_missions": 5}}}


class MissionViewTests(unittest.TestCase):
    def test_active_mission_shows_progress_and_no_deadline(self):
        row = {
            "mission_id": "m-1", "title": "Haul", "type": "delivery", "difficulty": 2,
            "percent_complete": 50, "no_expiry": True, "expires_in_ticks": 0,
            "rewards": {"credits": 900},
            "objectives": [{"description": "Deliver ore", "current": 5, "required": 10, "completed": False}],
        }
        text = "\n".join(render_active(active([row])))
        self.assertIn("ACTIVE MISSIONS (1/5)", text)
        self.assertIn("Haul  [m-1]", text)
        self.assertIn("delivery · difficulty 2 · 50% done · no deadline · reward 900cr", text)
        self.assertIn("[ ] Deliver ore (5/10)", text)
        self.assertNotIn("0 ticks", text)

    def test_board_text_cannot_control_the_terminal_or_add_lines(self):
        payload = {"structuredContent": {"base_name": "Hub", "missions": [
            {"mission_id": "m-2", "title": "bad\x1b[2J\nname", "expires_in_ticks": 7}]}}
        lines = render_available(payload)
        self.assertEqual(lines[0], "AVAILABLE MISSIONS at Hub (1)")
        self.assertEqual(lines[1], "  bad[2J name  [m-2]")
        self.assertEqual(lines[2], "    expires in 7 ticks")

    def test_zero_ticks_is_silent_on_the_board_only(self):
        row = {"mission_id": "m-3", "title": "T", "type": "combat", "expires_in_ticks": 0}
        board = render_available({"structuredContent": {"missions": [row]}})
        self.assertEqual(board[2], "    combat")
        nulled = render_available({"structuredContent": {"missions": [{**row, "percent_complete": None}]}})
        self.assertEqual(nulled[2], "    combat")
        mine = render_active(active([{**row, "percent_complete": 0}]))
        self.assertIn("expires in 0 ticks", mine[2])

    def test_bare_or_null_fields_add_no_empty_or_none_text(self):
        row = {"mission_id": "m-4", "title": "T", "type": "", "difficulty": None,
               "expires_in_ticks": None, "rewards": {"credits": None}}
        board = render_available({"structuredContent": {"missions": [row]}})
        self.assertEqual(board[1:], ["  T  [m-4]"])
        objective = {"description": None, "current": 0, "required": None}
        mine = render_active(active([{**row, "percent_complete": None, "objectives": [objective]}]))
        self.assertEqual(mine[1:], ["  T  [m-4]", "    [ ] ? (0/?)"])

    def test_empty_and_missing_board(self):
        self.assertEqual(render_active(active([])), ["ACTIVE MISSIONS (0/5)", "  none"])
        self.assertEqual(render_available(None, no_board=True),
                         ["AVAILABLE MISSIONS", "  no mission board here"])

    def test_unknown_shape_is_shown_as_json(self):
        text = "\n".join(render_active({"structuredContent": {"missions": [{"id": "m1"}]}}))
        self.assertIn('"id": "m1"', text)
        text = "\n".join(render_available({"structuredContent": {"missions": [{"new_key": 1}]}}))
        self.assertIn('"new_key": 1', text)


if __name__ == "__main__":
    unittest.main()
