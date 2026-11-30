"""Unit & integration test for Layer 1 deterministic offline replay."""
from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tools" / "relay-reference"))

from build import build_profile
from layer1_replay import run_dashboard_chain, run_report_chain


class Layer1ReplayTest(unittest.TestCase):
    def test_report_and_dashboard_deterministic_chains(self):
        with tempfile.TemporaryDirectory(prefix="mc-layer1-test-") as tmp:
            report_pack = Path(tmp) / "report"
            dashboard_pack = Path(tmp) / "dashboard"
            build_profile(report_pack, "report", root=ROOT)
            build_profile(dashboard_pack, "dashboard", root=ROOT)

            rep = run_report_chain(report_pack)
            self.assertTrue(rep["ok"], rep)

            dash = run_dashboard_chain(dashboard_pack)
            self.assertTrue(dash["ok"], dash)


if __name__ == "__main__":
    unittest.main()
