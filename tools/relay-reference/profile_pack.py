"""Profile-scoped Relay pack helpers (`report` and `dashboard`).

Builds slimmed `mc-content/` (~350 KB / ~520 KB) and minimal runtime `mc-tools/resources/`
while preserving core same-source deterministic Python + Node operators under `mc-tools/cli.py`.
Legacy v1 ops (`results.normalize`, `page.compose`, `page.edit`) and host state checks
(`results.check`, `work.check`, `receipt.check`) are pruned from new profile packs.
"""
from __future__ import annotations

import json
from pathlib import Path
import shutil

from release import digest, read_json, require

PROFILE_OPERATIONS = {
    "report": frozenset(
        {
            "content.read",
            "query.prepare",
            "results.normalize.v2",
            "page.compose.v2",
            "page.edit.v2",
            "page.project",
            "page.scan",
            "page.analyze",
            "page.rebind",
            "page.parameters",
            "page.presentation",
            "page.validate",
            "page.upgrade",
            "page.lint",
        }
    ),
    "dashboard": frozenset(
        {
            "content.read",
            "query.prepare",
            "results.normalize.v2",
            "page.project",
            "page.scan",
            "page.analyze",
            "page.rebind",
            "page.parameters",
            "page.presentation",
            "page.validate",
            "page.upgrade",
            "page.lint",
            "table.scaffold",
        }
    ),
}

PROFILE_PYTHON_MODULES = {
    "report": (
        "metriccanvas_authoring.data.product_operations",
        "metriccanvas_authoring.data.presentation_operations",
        "metriccanvas_authoring.pages.multislot_operations",
    ),
    "dashboard": (
        "metriccanvas_authoring.data.product_operations",
        "metriccanvas_authoring.data.presentation_operations",
    ),
}

MINIMAL_SNAPSHOT_FILES = (
    "page/schema.json",
    "page/schema.authoring.json",
    "page/component-catalog.json",
    "page/map-regions.json",
    "page/error-types.json",
    "data-context/schema.json",
    "authoring/publication.schema.json",
)

MINIMAL_EXPORTED_CONTRACTS = (
    "exported/analysis-intents.json",
    "exported/authoring-presentation-policy.json",
)


def _pretty_json(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def _copy_dir(source: Path, target: Path):
    if not source.is_dir():
        return
    for item in sorted(source.rglob("*")):
        require(not item.is_symlink(), "PRODUCT_PATH_INVALID", str(item))
        if item.is_file() and "__pycache__" not in item.parts and item.suffix != ".pyc":
            dest = target / item.relative_to(source)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(item, dest)


def _build_content_index(content_dir: Path):
    index = {}
    for file in sorted(content_dir.rglob("*")):
        if not file.is_file():
            continue
        rel = file.relative_to(content_dir).as_posix()
        if rel in {"index.json", "mc-content.version.json"}:
            continue
        parts = rel.split("/")
        if len(parts) == 1:
            index.setdefault("root", {})[file.stem] = rel
        else:
            topic = parts[0]
            key = "/".join(parts[1:]).rsplit(".", 1)[0]
            index.setdefault(topic, {})[key] = rel
    return index


def build_profile_content(root: Path, target: Path, profile: str, node_bundle: Path):
    source_dir = root / "tools" / "authoring-governance" / profile
    require(source_dir.is_dir(), "PRODUCT_RESOURCE_MISSING", str(source_dir))
    content_dir = target / "mc-content"
    content_dir.mkdir(parents=True, exist_ok=True)
    for sub in ("workflows", "patterns", "components", "specs", "examples"):
        _copy_dir(source_dir / sub, content_dir / sub)
    shutil.copyfile(source_dir / "catalog.json", content_dir / "catalog.json")
    shutil.copyfile(source_dir / "mc-content.md", target / "mc-content.md")

    schema_name = f"schema.authoring.{profile}.json"
    shutil.copyfile(node_bundle / schema_name, content_dir / schema_name)
    protocols_dir = content_dir / "protocols"
    protocols_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(node_bundle / "version-policy.json", protocols_dir / "version-policy.json")

    index = _build_content_index(content_dir)
    (content_dir / "index.json").write_bytes(_pretty_json(index))
    files = [
        {"file": f.relative_to(content_dir).as_posix(), "sha256": digest(f.read_bytes())}
        for f in sorted(content_dir.rglob("*"))
        if f.is_file() and f.name != "mc-content.version.json"
    ]
    content_sha = digest(_pretty_json(files))
    manifest = {
        "format": "metriccanvas-profile-content/1",
        "profile": profile,
        "contentVersion": "1-" + content_sha[:16],
        "contentSha256": content_sha,
        "files": files,
    }
    (content_dir / "mc-content.version.json").write_bytes(_pretty_json(manifest))


def copy_minimal_resources(bundle: Path, target: Path):
    """Copy only runtime-required contract files; exclude 14 MB conformance & reference trees."""
    _copy_dir(bundle / "contracts" / "authored", target / "contracts" / "authored")
    for rel in MINIMAL_EXPORTED_CONTRACTS:
        src = bundle / "contracts" / rel
        if src.is_file():
            dst = target / "contracts" / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
    for rel in MINIMAL_SNAPSHOT_FILES:
        src = bundle / "contract-snapshot" / rel
        require(src.is_file(), "PRODUCT_RESOURCE_MISSING", str(src))
        dst = target / "contract-snapshot" / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    for name in ("bundle.json", "contract-lock.json"):
        shutil.copyfile(bundle / name, target / name)
    scripts_dir = target / "scripts"
    scripts_dir.mkdir(parents=True, exist_ok=True)
    for name in ("page-validation-bridge.mjs", "PAGE-VALIDATOR-LICENSES.md"):
        shutil.copyfile(bundle / "scripts" / name, scripts_dir / name)


def write_profile_tools_guide(target: Path, profile: str, operations: dict):
    label = "Report（报告）" if profile == "report" else "Dashboard（报表）"
    lines = [
        f"# MC 产品工具（{label} Profile）",
        "",
        "固定离线入口：`python3 mc-tools/cli.py <command>`（标准信封 `metriccanvas-mc-request/1`，零网络副作用）。",
        "",
        "## 固定命令",
        "",
        "- `python3 mc-tools/cli.py describe`：输出本 Profile 的 `interface.json`",
        "- `python3 mc-tools/cli.py check-release`：校验四项包文件集与 SHA-256 摘要",
        "- `python3 mc-tools/cli.py self-test`：运行全部注册算子的离线自检向量",
        "- `python3 mc-tools/cli.py invoke <operation>`：从 stdin 读取标准信封并输出结构化回执",
        "",
        f"## 本 Profile 注册算子（{len(operations)} 项）",
        "",
    ]
    for name in sorted(operations):
        lines.append(f"- `{name}`")
    lines.append("")
    (target / "mc-tools.md").write_text("\n".join(lines), encoding="utf-8")


def filter_operations_and_samples(profile: str, descriptions: dict, samples: list):
    allow = PROFILE_OPERATIONS[profile]
    filtered_ops = {k: v for k, v in descriptions.items() if k in allow}
    filtered_samples = [s for s in samples if s["operation"] in allow]
    return filtered_ops, filtered_samples
