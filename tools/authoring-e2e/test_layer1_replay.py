"""Unit & integration test for Layer 1 deterministic offline replay."""
from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from layer1_replay import build_profile, run_dashboard_chain, run_report_chain, verify_mapping_and_protocols
from mock_dqe import execute_prepared_queries_raw_dqe


class Layer1ReplayTest(unittest.TestCase):
    def test_raw_dqe_mock_produces_native_envelope_shape(self):
        prepared = {
            "units": [
                {
                    "query": {
                        "body": {
                            "dsl_list": [
                                {"output_dims": ["区域"], "output_metrics": ["Tokens请求量"]}
                            ]
                        }
                    }
                }
            ]
        }
        raw_items = execute_prepared_queries_raw_dqe(prepared)
        self.assertEqual(len(raw_items), 1)
        item = raw_items[0]
        self.assertEqual(item["code"], "SUCCESS")
        self.assertEqual(item["total_count"], 3)
        self.assertEqual(len(item["data"]), 3)
        self.assertIn("dqe", item)
        self.assertEqual(item["dqe"]["output_dims"], ["区域"])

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
            controls = verify_mapping_and_protocols(dashboard_pack, report_pack)
            self.assertTrue(all(controls.values()), controls)


if __name__ == "__main__":
    unittest.main()
