"""Verify Python page validation matches the @metriccanvas/page TypeScript SSOT.

Run with metriccanvas-authoring/tool/.venv/bin/python.
Evaluates page fixtures and conformance vectors directly through @metriccanvas/page
(`parsePage`) and verifies exact ordered issue parity, zero environment errors, and
input immutability across both persistent Node session and default bundle bridge modes.
"""
from __future__ import annotations

from copy import deepcopy
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any, Iterator

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "metriccanvas-authoring/tool"))

from metriccanvas_authoring.pages.validation.node_validator import (  # noqa: E402
    NodeValidationResources,
    compose_validation_session,
    validate_batch_with_node,
)
from metriccanvas_authoring.pages.validation.page_validation import (  # noqa: E402
    is_environment_issue,
    validate_page_document,
)

EVALUATION_CONTEXT = {"instant": "2026-11-03T00:00:00Z", "timeZone": "Asia/Shanghai"}
FOLDERS = ("packages/page/fixtures", "metriccanvas-authoring/contract-snapshot/page/conformance")
BRIDGE_SAMPLE_LIMIT = 24

_TS_VALIDATE_SCRIPT = """
import { parsePage } from './packages/page/src/validate.ts';
const chunks = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const results = payload.documents.map((doc) => {
  const parsed = parsePage(doc, { evaluation: payload.evaluation });
  return parsed.ok ? [] : parsed.errors;
});
process.stdout.write(JSON.stringify(results));
"""

_BUILD_PROGRAM_SCRIPT = """
import { authoringPageProgramOutputs } from './tools/scripts/build-authoring-page-program.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
for (const [file, content] of await authoringPageProgramOutputs(process.cwd())) {
  const target = join(process.argv[1], file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
"""


def page_inputs(value: Any, label: str) -> Iterator[tuple[str, dict[str, Any]]]:
    if not isinstance(value, dict):
        return
    if "sections" in value and "dataSources" in value:
        yield label, value
    if "input" in value:
        yield from page_inputs(value["input"], label + ":input")
    for index, case in enumerate(value.get("cases", [])):
        yield from page_inputs(case, f"{label}:{index}")


def collect_vectors() -> list[tuple[str, dict[str, Any]]]:
    vectors: list[tuple[str, dict[str, Any]]] = []
    for folder in FOLDERS:
        for path in sorted((ROOT / folder).rglob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            vectors.extend(page_inputs(data, str(path.relative_to(ROOT))))
    return vectors


def typescript_ssot_errors(documents: list[dict[str, Any]]) -> list[list[dict[str, str]]]:
    completed = subprocess.run(
        ["node", "--import", "tsx", "-e", _TS_VALIDATE_SCRIPT],
        cwd=ROOT,
        input=json.dumps({"documents": documents, "evaluation": EVALUATION_CONTEXT}, ensure_ascii=False),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return json.loads(completed.stdout)


def build_program_resources(target: Path) -> NodeValidationResources:
    subprocess.run(
        ["node", "--import", "tsx", "-e", _BUILD_PROGRAM_SCRIPT, str(target)],
        cwd=ROOT,
        check=True,
    )
    program = target / "scripts/authoring-page-program.mjs"
    version = json.loads((target / "program-info.json").read_text(encoding="utf-8"))["schemaVersion"]
    return NodeValidationResources(
        program=program,
        sha256=hashlib.sha256(program.read_bytes()).hexdigest(),
        schema_version=version,
        evaluation=EVALUATION_CONTEXT,
    )


def verify_session_parity(
    vectors: list[tuple[str, dict[str, Any]]],
    expected_list: list[list[dict[str, str]]],
) -> None:
    with tempfile.TemporaryDirectory(prefix="mc-parity-program-") as tmp:
        resources = build_program_resources(Path(tmp))
        with compose_validation_session(resources) as session:
            for (label, value), expected in zip(vectors, expected_list):
                original = deepcopy(value)
                issues = validate_page_document(value, node_resources=session)
                if any(is_environment_issue(issue) for issue in issues):
                    raise SystemExit(f"Validator environment error on {label}: {issues}")
                actual = [asdict(issue) for issue in issues]
                if actual != expected or original != value:
                    raise SystemExit(
                        f"Session SSOT parity/immutability failed for {label}:\n"
                        f"expected={expected}\nactual={actual}"
                    )


def verify_bundle_bridge_sample(
    vectors: list[tuple[str, dict[str, Any]]],
    expected_list: list[list[dict[str, str]]],
) -> int:
    valid_sample = [(v, e) for v, e in zip(vectors, expected_list) if not e][: BRIDGE_SAMPLE_LIMIT // 2]
    invalid_sample = [(v, e) for v, e in zip(vectors, expected_list) if e][: BRIDGE_SAMPLE_LIMIT // 2]
    sample = [*valid_sample, *invalid_sample]
    originals = [deepcopy(value) for (_, value), _ in sample]
    results = validate_batch_with_node([value for (_, value), _ in sample])
    for ((label, value), expected), original, issues in zip(sample, originals, results):
        if any(is_environment_issue(issue) for issue in issues):
            raise SystemExit(f"Bundle bridge environment error on {label}: {issues}")
        actual = [asdict(issue) for issue in issues]
        if actual != expected or original != value:
            raise SystemExit(
                f"Bundle bridge SSOT parity/immutability failed for {label}:\n"
                f"expected={expected}\nactual={actual}"
            )
    return len(sample)


def main() -> None:
    vectors = collect_vectors()
    if not vectors:
        raise SystemExit("No page vectors found")
    expected_list = typescript_ssot_errors([value for _, value in vectors])
    verify_session_parity(vectors, expected_list)
    bridge_count = verify_bundle_bridge_sample(vectors, expected_list)
    print(
        f"{len(vectors)} valid/invalid page inputs verified against @metriccanvas/page SSOT "
        f"(plus {bridge_count} standalone bundle bridge checks): full ordered issues identical; inputs unchanged"
    )


if __name__ == "__main__":
    main()
