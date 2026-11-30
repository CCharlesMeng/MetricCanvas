"""End-to-end tests for converged `report` and `dashboard` Relay 4-artifact packs."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from build import build_profile
from profile_pack import PROFILE_OPERATIONS

PRUNED_LEGACY_OPS = {
    "results.normalize",
    "page.compose",
    "page.edit",
    "results.check",
    "work.check",
    "receipt.check",
}


def _invoke_cli(pack_dir: Path, args: list[str], payload: dict | None = None):
    stdin = json.dumps(payload, ensure_ascii=False) if payload is not None else None
    proc = subprocess.run(
        [sys.executable, str(pack_dir / "mc-tools" / "cli.py"), *args],
        input=stdin,
        text=True,
        capture_output=True,
        timeout=60,
    )
    return proc.returncode, json.loads(proc.stdout)


def _dir_bytes(path: Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


class ProfileRelayPackTest(unittest.TestCase):
    def test_report_and_dashboard_packs_are_sealed_slim_and_pruned(self):
        with tempfile.TemporaryDirectory(prefix="mc-relay-profile-test-") as tmp:
            base = Path(tmp)
            for profile, max_content_bytes in (("report", 450_000), ("dashboard", 650_000)):
                out_a = base / f"{profile}-a"
                out_b = base / f"{profile}-b"
                build_profile(out_a, profile, root=ROOT)
                build_profile(out_b, profile, root=ROOT)

                code, check_a = _invoke_cli(out_a, ["check-release"])
                self.assertEqual(code, 0)
                self.assertEqual(check_a["status"], "ok")
                _, check_b = _invoke_cli(out_b, ["check-release"])
                self.assertEqual(check_a["releaseId"], check_b["releaseId"])

                content_bytes = _dir_bytes(out_a / "mc-content")
                self.assertLessEqual(content_bytes, max_content_bytes)

                code, iface = _invoke_cli(out_a, ["describe"])
                self.assertEqual(code, 0)
                ops = set(iface["operations"].keys())
                self.assertEqual(ops, set(PROFILE_OPERATIONS[profile]))
                self.assertTrue(ops.isdisjoint(PRUNED_LEGACY_OPS))

                code, self_test = _invoke_cli(out_a, ["self-test"])
                self.assertEqual(code, 0)
                self.assertEqual(self_test["status"], "ok")

                # Verify pruned legacy op is rejected cleanly
                code, rejected = _invoke_cli(
                    out_a,
                    ["invoke", "page.compose"],
                    {"format": "metriccanvas-mc-request/1", "requestId": "r-legacy", "input": {}},
                )
                self.assertEqual(code, 2)
                self.assertEqual(rejected["diagnostics"][0]["code"], "PRODUCT_OPERATION_UNKNOWN")

                # Verify simplified direct content.read works on components/index
                code, content_res = _invoke_cli(
                    out_a,
                    ["invoke", "content.read"],
                    {"format": "metriccanvas-mc-request/1", "requestId": "r-read", "input": {"topic": "components", "key": "index"}},
                )
                self.assertEqual(code, 0)
                self.assertEqual(content_res["status"], "ok")
                self.assertIn("1:1", content_res["data"]["content"])


if __name__ == "__main__":
    unittest.main()
