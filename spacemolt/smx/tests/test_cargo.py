import contextlib
import io
import unittest
from unittest.mock import patch

from smx.cli import BackendResult, _passthrough, cmd_watch

BROKEN = "Cargo: 0/0 used, 0 available.\nitem\tqty\tsize\nFuel Cell\t10\t1"


class FakeBackend:
    profile = None

    def __init__(self, payload, code=0):
        self.payload = payload
        self.code = code
        self.run_calls = []
        self.json_calls = []

    def run(self, args, *, json_output=False, timeout=None):
        self.run_calls.append(args)
        return BackendResult(0, "raw\n", "")

    def json(self, args, *, timeout=None):
        self.json_calls.append(args)
        streams = ("official error\n", "retry warning\n") if self.code else ("", "")
        return BackendResult(self.code, *streams), self.payload


def payload(text=BROKEN, **extra):
    return {"result": text, "structuredContent": {"ship": {"cargo_used": 10, "cargo_capacity": 108}}, **extra}


def run(backend, argv, call=_passthrough):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = call(backend, argv)
    return code, out.getvalue(), err.getvalue()


class CargoTests(unittest.TestCase):
    def test_header_uses_ship_block(self):
        backend = FakeBackend(payload())
        code, out, _ = run(backend, ["cargo"])
        self.assertEqual(code, 0)
        self.assertEqual(out, BROKEN.replace("0/0 used, 0", "10/108 used, 98") + "\n")
        self.assertEqual((backend.json_calls, backend.run_calls), ([["get_cargo"]], []))

    def test_correct_header_and_missing_ship_stay_as_sent(self):
        for body in (payload("Cargo: 10/108 used, 98 available."), {"result": BROKEN}):
            _, out, _ = run(FakeBackend(body), ["cargo"])
            self.assertEqual(out, body["result"] + "\n")

    def test_overloaded_hold_has_no_negative_space(self):
        body = {"result": BROKEN, "structuredContent": {"ship": {"cargo_used": 120, "cargo_capacity": 100}}}
        _, out, _ = run(FakeBackend(body), ["cargo"])
        self.assertIn("120/100 used, 0 available.", out)

    def test_notifications_are_kept(self):
        rows = [
            {"msg_type": "chat_message", "data": {"sender": "Musek", "content": "hi\x1b"}},
            {"msg_type": "system", "data": {"message": "Docked"}},
        ]
        _, out, _ = run(FakeBackend(payload(notifications=rows)), ["cargo"])
        self.assertIn('[chat_message] {"sender": "Musek"', out)
        self.assertIn("[system] Docked\n", out)
        self.assertNotIn("\x1b", out)

    def test_failure_keeps_exit_code_and_message(self):
        code, out, err = run(FakeBackend({"error": {"code": "x"}}, code=1), ["cargo"])
        self.assertEqual((code, out), (1, "official error\n"))
        self.assertIn("retry warning", err)

    def test_explicit_and_json_forms_stay_passthrough(self):
        for argv in (["get_cargo"], ["cargo", "--json"]):
            backend = FakeBackend(payload())
            _, out, _ = run(backend, argv)
            self.assertEqual(out, "raw\n")
            self.assertEqual(backend.json_calls, [])

    def test_watch_cargo_is_corrected(self):
        with patch("smx.cli.time.sleep"):
            code, out, _ = run(FakeBackend(payload()), ["cargo", "--count", "1"], cmd_watch)
        self.assertEqual(code, 0)
        self.assertIn("10/108 used, 98 available.", out)


if __name__ == "__main__":
    unittest.main()
