"""Unit & integration test for Layer 2 Mini-Relay A/B harness (offline script driver)."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tools" / "relay-reference"))

from build import build_profile
from layer2_mini_relay import MiniRelaySession, run_ab_eval


class Layer2MiniRelayTest(unittest.TestCase):
    def test_ab_cases_inventory_and_mini_relay_session(self):
        cases = json.loads((HERE / "ab_cases.json").read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 15)
        dash_cases = [c for c in cases if c["profile"] == "dashboard"][:4]
        with tempfile.TemporaryDirectory(prefix="mc-layer2-test-") as tmp:
            dash_pack = Path(tmp) / "dashboard"
            rep_pack = Path(tmp) / "report"
            build_profile(dash_pack, "dashboard", root=ROOT)
            build_profile(rep_pack, "report", root=ROOT)

            session = MiniRelaySession(dash_pack)
            dqe = session.mock_dqe_query([{"output_dims": ["区域"], "output_metrics": ["收入"]}])
            self.assertEqual(dqe["status"], "ok")
            self.assertEqual(len(dqe["results"][0]["rows"]), 3)

            report = run_ab_eval(dash_pack, dash_pack, dash_cases, driver="script")
            self.assertEqual(report["armB"]["firstTurnPassRate"], 1.0)
            self.assertEqual(report["armB"]["finalPassRate"], 1.0)
            self.assertEqual(report["armB"]["avgRepairRounds"], 0.0)
            self.assertIsNone(report["armB"]["avgTotalTokens"])


if __name__ == "__main__":
    unittest.main()
