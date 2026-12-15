from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


BUNDLE_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BUNDLE_ROOT.parent
CONTRACT_ROOT = BUNDLE_ROOT / "contract-snapshot"
PENDING_PATH = BUNDLE_ROOT / "test-harness" / "fixtures" / "page-conformance-pending.json"
sys.path.insert(0, str(BUNDLE_ROOT / "tool"))

from metriccanvas_authoring.pages.validation.node_validator import (  # noqa: E402
    NodeValidationResources,
    _issue_from_item,
    compose_validation_session,
    validate_batch_with_node,
)
from metriccanvas_authoring.pages.validation.page_validation import (  # noqa: E402
    VALIDATOR_ENVIRONMENT_ERROR,
    is_environment_issue,
    normalize_page_document,
    validate_page_document,
)


def _load_pending() -> tuple[frozenset[str], frozenset[str]]:
    registry = json.loads(PENDING_PATH.read_text(encoding="utf-8"))
    return frozenset(registry["pendingValid"]), frozenset(registry["pending"])


def _issue_keys(issues) -> set[tuple[str, str]]:
    return {(issue.type, issue.path) for issue in issues}


def _build_session_resources() -> tuple[tempfile.TemporaryDirectory, NodeValidationResources] | None:
    builder = REPO_ROOT / "tools/scripts/build-authoring-page-program.ts"
    if not builder.is_file():
        return None
    directory = tempfile.TemporaryDirectory(prefix="mc-page-validation-session-")
    root = Path(directory.name)
    script = (
        "import {authoringPageProgramOutputs} from './tools/scripts/build-authoring-page-program.ts';"
        "import {mkdirSync,writeFileSync} from 'node:fs';"
        "import {dirname,join} from 'node:path';"
        "for(const [file,content] of await authoringPageProgramOutputs(process.cwd())){"
        "const target=join(process.argv[1],file);"
        "mkdirSync(dirname(target),{recursive:true});"
        "writeFileSync(target,content);}"
    )
    subprocess.run(["node", "--import", "tsx", "-e", script, str(root)], cwd=REPO_ROOT, check=True)
    program = root / "scripts/authoring-page-program.mjs"
    version = json.loads((root / "program-info.json").read_text(encoding="utf-8"))["schemaVersion"]
    resources = NodeValidationResources(
        program=program,
        sha256=hashlib.sha256(program.read_bytes()).hexdigest(),
        schema_version=version,
        evaluation={"instant": "2026-11-03T00:00:00Z", "timeZone": "Asia/Shanghai"},
    )
    return directory, resources


class PageContractConformanceTest(unittest.TestCase):
    """
    共享 conformance 向量由 TypeScript 单向导出，Python 通过 Node.js 22+ Bridge
    直接复用 @metriccanvas/page 单一真源校验器（Locked Decision D2）。
    """

    @classmethod
    def setUpClass(cls) -> None:
        built = _build_session_resources()
        cls._temp_dir = built[0] if built else None
        cls._session_cm = compose_validation_session(built[1]) if built else None
        cls._session = cls._session_cm.__enter__() if cls._session_cm else None

    @classmethod
    def tearDownClass(cls) -> None:
        if cls._session_cm is not None:
            cls._session_cm.__exit__(None, None, None)
        if cls._temp_dir is not None:
            cls._temp_dir.cleanup()

    def _validate(self, document):
        return validate_page_document(document, node_resources=self._session)

    def _normalize(self, document):
        return normalize_page_document(document, node_resources=self._session)

    def _validate_many(self, documents):
        if self._session is not None:
            return [self._validate(doc) for doc in documents]
        return validate_batch_with_node(documents)

    def test_query_numeric_tolerance_preserves_structural_guards(self) -> None:
        page = json.loads((CONTRACT_ROOT / "page/conformance/valid/query-numeric-tolerance.json").read_text())
        self.assertFalse(self._validate(page))
        for value in ("--", None, "12.5", True, {"invalid": True}, [1, 2]):
            candidate = deepcopy(page)
            row = candidate["dataSources"]["samples"]["source"]["initial"]["rows"][0]
            row["容错数值"] = value
            row["容错明细"][0]["明细数值"] = value
            self.assertFalse(self._validate(candidate))
        row = page["dataSources"]["samples"]["source"]["initial"]["rows"][0]
        row["容错样例"] = None
        self.assertFalse(self._validate(page))
        row["容错样例"] = {"invalid": True}
        self.assertTrue(self._validate(page))
        row["容错样例"] = "正常"
        del row["容错数值"]
        self.assertFalse(self._validate(page))
        del row["容错样例"]
        self.assertTrue(self._validate(page))

    def test_text_composition_required_text_and_optional_parts(self) -> None:
        page = json.loads((CONTRACT_ROOT / "page/conformance/valid/text-composition-page.json").read_text())
        original = deepcopy(page)
        self.assertEqual(self._validate(page), [])
        normalized = self._normalize(page)
        self.assertTrue(normalized["ok"])
        self.assertEqual(normalized["document"]["sections"], original["sections"])
        props = page["sections"][0]["components"][0]["props"]
        props["title"] = {"parts": [""]}
        self.assertIn(("SCHEMA_ERROR", "/sections/0/components/0/props/title"), _issue_keys(self._validate(page)))
        props["title"] = original["sections"][0]["components"][0]["props"]["title"]
        page["params"]["display"][0]["required"] = False
        self.assertIn(("SCHEMA_ERROR", "/sections/0/components/0/props/title"), _issue_keys(self._validate(page)))
        props["title"] = "固定主标题"
        self.assertEqual(self._validate(page), [])

    def test_query_result_shared_vectors(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/query-result-bindings.json").read_text())
        for case in matrix["cases"]:
            with self.subTest(case=case["name"]):
                original = deepcopy(case["input"])
                issues = self._validate(case["input"])
                self.assertEqual(not issues, case["expected"]["ok"])
                if "path" in case["expected"]:
                    self.assertTrue(any(issue.path.startswith(case["expected"]["path"]) for issue in issues), issues)
                self.assertEqual(original, case["input"])

    def test_inline_parameter_shared_vectors(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/inline-params.json").read_text())
        for case in matrix["cases"]:
            with self.subTest(case=case["name"]):
                original = deepcopy(case["input"])
                self.assertEqual(not self._validate(case["input"]), case["expected"]["ok"])
                self.assertEqual(original, case["input"])

    def _assert_normalization_case(self, case_input, expected) -> None:
        original = deepcopy(case_input)
        actual = self._normalize(case_input)
        self.assertEqual(case_input, original)
        self.assertEqual(actual["ok"], expected["ok"])
        if expected["ok"]:
            self.assertEqual(actual["errors"], [])
            self.assertEqual(self._validate(actual["document"]), [])
            self.assertEqual(
                {**actual["document"], "schemaVersion": expected["document"]["schemaVersion"]},
                expected["document"],
            )
            self.assertEqual(self._normalize(actual["document"]), actual)
            return
        self.assertNotIn("document", actual)
        self.assertEqual(
            {(e["type"], e["path"]) for e in actual["errors"]},
            {(e["type"], e["path"]) for e in expected["errors"]},
        )

    def test_normalizes_all_shared_layout_cases_without_mutating_input(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/layout-compatibility.json").read_text())
        self.assertEqual(len(matrix["cases"]), 80)
        for index, case in enumerate(matrix["cases"]):
            with self.subTest(case=index):
                self._assert_normalization_case(case["input"], case["expected"])

    def test_grouped_params_match_typescript_contract(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/grouped-params.json").read_text())
        for case in matrix["cases"]:
            with self.subTest(case=case["name"]):
                self._assert_normalization_case(case["input"], case["expected"])

    def test_filter_text_period_semantics(self) -> None:
        page = json.loads((CONTRACT_ROOT / "page/conformance/valid/report-filter-text-page.json").read_text())
        self.assertFalse(self._validate(page))
        for reference in (
            {"filter": "missing", "format": "period"},
            {"filter": "period-filter", "format": "number-2"},
            {"filter": "period-filter", "format": "period-compact"},
            {"filter": "period-filter", "param": "period"},
        ):
            candidate = deepcopy(page)
            candidate["sections"][0]["components"][0]["props"]["asOf"]["value"] = reference
            self.assertTrue(self._validate(candidate))
        for version in ("6.13", "6.14"):
            candidate = deepcopy(page)
            candidate["schemaVersion"] = version
            self.assertTrue(self._validate(candidate))
        candidate = deepcopy(page)
        candidate["params"]["display"] = [{"id": "numeric", "type": "number", "value": 1}]
        candidate["sections"][0]["components"][0]["props"]["subtitle"] = {"param": "numeric", "format": "period"}
        self.assertTrue(self._validate(candidate))

    def test_million_formats_require_65(self) -> None:
        page = json.loads((CONTRACT_ROOT / "page/conformance/valid/million-formats-page.json").read_text())
        self.assertFalse(self._validate(page))
        page["schemaVersion"] = "6.4"
        self.assertTrue(self._validate(page))

    def test_dimension_param_bindings_match_shared_contract(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/param-bindings.json").read_text())
        self.assertGreaterEqual(len(matrix["cases"]), 12)
        for case in matrix["cases"]:
            with self.subTest(case=case["name"]):
                self._assert_normalization_case(case["input"], case["expected"])

    def test_time_param_bindings_match_typescript_contract(self) -> None:
        matrix = json.loads((CONTRACT_ROOT / "page/conformance/time-param-bindings.json").read_text())
        for case in matrix["cases"]:
            with self.subTest(case=case["name"]):
                self._assert_normalization_case(case["input"], case["expected"])

    def test_normalization_preserves_all_valid_source_content(self) -> None:
        current_version = json.loads((CONTRACT_ROOT / "manifest.json").read_text())["pageSchemaVersion"]
        for path in sorted((CONTRACT_ROOT / "page/conformance/valid").glob("*.json")):
            with self.subTest(fixture=path.name):
                original = json.loads(path.read_text())
                baseline = deepcopy(original)
                expected = deepcopy(original)
                if original["schemaVersion"] not in ("6.5", "6.13", "6.14"):
                    expected["schemaVersion"] = current_version
                expected["layout"] = expected.pop("layoutForm", expected.get("layout", "report"))
                result = self._normalize(original)
                self.assertEqual(result, {"ok": True, "document": expected, "errors": []})
                self.assertEqual(original, baseline)
                result["document"]["sections"][0]["id"] = "changed-after-reading"
                self.assertEqual(original, baseline)

    def test_normalization_rejects_all_invalid_pages_before_transforming(self) -> None:
        for path in sorted((CONTRACT_ROOT / "page/conformance/invalid").glob("*.json")):
            with self.subTest(fixture=path.name):
                case = json.loads(path.read_text())
                original = deepcopy(case["input"])
                result = self._normalize(case["input"])
                self.assertFalse(result["ok"])
                self.assertNotIn("document", result)
                self.assertEqual(case["input"], original)
                self.assertEqual(
                    {(e["type"], e["path"]) for e in result["errors"]},
                    {(e["type"], e["path"]) for e in case["expected"]},
                )

    def test_accepts_every_exported_valid_page(self) -> None:
        pending_valid, _pending = _load_pending()
        self.assertEqual(pending_valid, frozenset(), "page conformance pendingValid 已封闭，不得重新引入豁免")
        paths = sorted((CONTRACT_ROOT / "page" / "conformance" / "valid").glob("*.json"))
        results = self._validate_many([json.loads(p.read_text(encoding="utf-8")) for p in paths])
        for fixture_path, issues in zip(paths, results):
            with self.subTest(fixture=fixture_path.name):
                self.assertEqual(issues, [])

    def test_matches_every_covered_error_type_and_path(self) -> None:
        _pending_valid, pending = _load_pending()
        self.assertEqual(pending, frozenset(), "page conformance pending 已封闭，不得重新引入豁免")
        paths = sorted((CONTRACT_ROOT / "page" / "conformance" / "invalid").glob("*.json"))
        vectors = [json.loads(p.read_text(encoding="utf-8")) for p in paths]
        results = self._validate_many([vector["input"] for vector in vectors])
        for fixture_path, vector, issues in zip(paths, vectors, results):
            expected = {(issue["type"], issue["path"]) for issue in vector["expected"]}
            with self.subTest(fixture=fixture_path.name):
                self.assertEqual(_issue_keys(issues), expected)


class NodeBridgeValidationTest(unittest.TestCase):
    """Verify default bundle bridge SSOT parity, explicit environment errors, and standalone execution."""

    def _valid_page(self, name: str = "query-dashboard.json") -> dict:
        return json.loads((CONTRACT_ROOT / "page/conformance/valid" / name).read_text(encoding="utf-8"))

    def _assert_env_error(self, issues, *, snippet: str | None = None) -> None:
        self.assertEqual(len(issues), 1, issues)
        issue = issues[0]
        self.assertEqual(issue.type, VALIDATOR_ENVIRONMENT_ERROR)
        self.assertNotEqual(issue.type, "SCHEMA_ERROR")
        self.assertTrue(is_environment_issue(issue))
        self.assertEqual(issue.path, "/")
        if snippet is not None:
            self.assertIn(snippet, issue.message)

    def test_default_bundle_bridge_matches_product_ssot_and_preserves_inputs(self) -> None:
        valid_names = (
            "query-dashboard.json",
            "bar-category-order.json",
            "chart-table-unit.json",
            "finalization-date-defaults.json",
            "paged-join-page.json",
        )
        for name in valid_names:
            with self.subTest(valid=name):
                page = self._valid_page(name)
                before = deepcopy(page)
                self.assertEqual(validate_page_document(page), [])
                self.assertEqual(page, before)

        invalid_files = sorted((CONTRACT_ROOT / "page/conformance/invalid").glob("*.json"))[:6]
        for path in invalid_files:
            with self.subTest(invalid=path.name):
                vector = json.loads(path.read_text(encoding="utf-8"))
                before = deepcopy(vector["input"])
                actual = [issue.as_dict() for issue in validate_page_document(vector["input"])]
                self.assertEqual(actual, vector["expected"])
                self.assertEqual(vector["input"], before)

    def test_missing_node_reports_environment_error_not_schema_error(self) -> None:
        with patch("metriccanvas_authoring.pages.validation.node_validator.shutil.which", return_value=None):
            self._assert_env_error(validate_page_document(self._valid_page()), snippet="Node.js 22+")

    def test_node_below_22_reports_environment_error_not_schema_error(self) -> None:
        old_version = subprocess.CompletedProcess(["node", "--version"], 0, stdout="v20.11.0\n", stderr="")
        with patch("metriccanvas_authoring.pages.validation.node_validator.subprocess.run", return_value=old_version):
            self._assert_env_error(validate_page_document(self._valid_page()), snippet="v20.11.0")

    def test_unparseable_node_version_reports_environment_error(self) -> None:
        weird_version = subprocess.CompletedProcess(["node", "--version"], 0, stdout="unknown\n", stderr="")
        with patch("metriccanvas_authoring.pages.validation.node_validator.subprocess.run", return_value=weird_version):
            self._assert_env_error(validate_page_document(self._valid_page()), snippet="Node.js 22+")

    def test_missing_bridge_script_reports_environment_error(self) -> None:
        with tempfile.TemporaryDirectory(prefix="mc-missing-bridge-") as tmp:
            root = Path(tmp)
            shutil.copyfile(BUNDLE_ROOT / "bundle.json", root / "bundle.json")
            shutil.copyfile(BUNDLE_ROOT / "bundle.lock.json", root / "bundle.lock.json")
            shutil.copytree(BUNDLE_ROOT / "bundle-locks", root / "bundle-locks")
            with patch("metriccanvas_authoring.pages.validation.node_validator.bundle_root", return_value=root):
                self._assert_env_error(validate_page_document(self._valid_page()))

    def test_tampered_bridge_script_reports_environment_error(self) -> None:
        with tempfile.TemporaryDirectory(prefix="mc-tampered-bridge-") as tmp:
            root = Path(tmp)
            shutil.copyfile(BUNDLE_ROOT / "bundle.json", root / "bundle.json")
            shutil.copyfile(BUNDLE_ROOT / "bundle.lock.json", root / "bundle.lock.json")
            shutil.copytree(BUNDLE_ROOT / "bundle-locks", root / "bundle-locks")
            shutil.copyfile(BUNDLE_ROOT / "contract-lock.json", root / "contract-lock.json")
            (root / "scripts").mkdir()
            (root / "scripts/page-validation-bridge.mjs").write_text("// tampered\n", encoding="utf-8")
            with patch("metriccanvas_authoring.pages.validation.node_validator.bundle_root", return_value=root):
                self._assert_env_error(validate_page_document(self._valid_page()))

    def test_bridge_crash_and_invalid_json_report_environment_error(self) -> None:
        ok_version = subprocess.CompletedProcess(["node", "--version"], 0, stdout="v22.12.0\n", stderr="")
        cases = (
            ("crash", [ok_version, subprocess.CalledProcessError(2, ["node"], stderr="boom")]),
            ("bad_json", [ok_version, subprocess.CompletedProcess(["node"], 0, stdout="not-json", stderr="")]),
            ("wrong_version", [ok_version, subprocess.CompletedProcess(["node"], 0, stdout='{"ok":true,"schemaVersion":"0.0","errors":[]}', stderr="")]),
        )
        for label, side_effect in cases:
            with self.subTest(case=label):
                with patch("metriccanvas_authoring.pages.validation.node_validator.subprocess.run", side_effect=side_effect):
                    self._assert_env_error(validate_page_document(self._valid_page()))

    def test_standalone_out_of_repo_bundle_validates_valid_and_invalid_pages(self) -> None:
        valid_page = self._valid_page("bar-category-order.json")
        invalid_vector = json.loads(
            sorted((CONTRACT_ROOT / "page/conformance/invalid").glob("*.json"))[0].read_text(encoding="utf-8")
        )
        with tempfile.TemporaryDirectory(prefix="mc-standalone-bundle-") as tmp:
            standalone = Path(tmp) / "bundle"
            standalone.mkdir()
            for name in ("bundle.json", "bundle.lock.json", "contract-lock.json"):
                shutil.copyfile(BUNDLE_ROOT / name, standalone / name)
            shutil.copytree(BUNDLE_ROOT / "bundle-locks", standalone / "bundle-locks")
            (standalone / "scripts").mkdir()
            shutil.copyfile(
                BUNDLE_ROOT / "scripts/page-validation-bridge.mjs",
                standalone / "scripts/page-validation-bridge.mjs",
            )
            with patch.dict(os.environ, {"METRICCANVAS_BUNDLE_ROOT": str(standalone)}, clear=False):
                self.assertEqual(validate_page_document(valid_page), [])
                issues = validate_page_document(invalid_vector["input"])
                self.assertEqual([issue.as_dict() for issue in issues], invalid_vector["expected"])
                self.assertTrue(all(not is_environment_issue(issue) for issue in issues))

    def test_preserves_fix_options_and_related_paths_across_node_bridge(self) -> None:
        vector = json.loads(
            (CONTRACT_ROOT / "page/conformance/invalid/dimension-operator-unknown.json").read_text(
                encoding="utf-8"
            )
        )
        expected_with_fix = [item for item in vector["expected"] if "fixOptions" in item]
        self.assertTrue(expected_with_fix, "conformance vector must carry fixOptions")
        issues = validate_page_document(vector["input"])
        actual_dicts = [issue.as_dict() for issue in issues]
        self.assertEqual(actual_dicts, vector["expected"])
        fix_issues = [issue for issue in issues if issue.fixOptions is not None]
        self.assertEqual(len(fix_issues), len(expected_with_fix))
        self.assertEqual([list(issue.fixOptions) for issue in fix_issues], [item["fixOptions"] for item in expected_with_fix])

        parsed = _issue_from_item(
            {
                "type": "SCHEMA_ERROR",
                "path": "/sections/0/components/0",
                "message": "cross-node conflict",
                "code": "UNKNOWN_FIELD",
                "relatedPaths": ["/dataSources/main/fields/amount"],
                "fixOptions": ['移除未定义字段 "foo"'],
            }
        )
        self.assertEqual(parsed.relatedPaths, ("/dataSources/main/fields/amount",))
        self.assertEqual(parsed.fixOptions, ('移除未定义字段 "foo"',))
        self.assertEqual(
            parsed.as_dict(),
            {
                "type": "SCHEMA_ERROR",
                "path": "/sections/0/components/0",
                "message": "cross-node conflict",
                "code": "UNKNOWN_FIELD",
                "relatedPaths": ["/dataSources/main/fields/amount"],
                "fixOptions": ['移除未定义字段 "foo"'],
            },
        )
        minimal = _issue_from_item({"type": "SCHEMA_ERROR", "path": "/", "message": "plain"})
        self.assertIsNone(minimal.relatedPaths)
        self.assertIsNone(minimal.fixOptions)
        self.assertNotIn("relatedPaths", minimal.as_dict())
        self.assertNotIn("fixOptions", minimal.as_dict())


if __name__ == "__main__":
    unittest.main()
