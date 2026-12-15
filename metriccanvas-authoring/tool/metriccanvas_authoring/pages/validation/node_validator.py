"""Standardized Node.js 22+ bridge to @metriccanvas/page; no page semantics live here."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from functools import partial
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any, Sequence

from metriccanvas_authoring.bundle_lock import load_bundle_lock
from metriccanvas_authoring.runtime_assets import bundle_root

VALIDATOR_ENVIRONMENT_ERROR = "VALIDATOR_ENVIRONMENT_ERROR"
MIN_NODE_MAJOR = 22
_BRIDGE_RELATIVE_PATH = "scripts/page-validation-bridge.mjs"
_REAL_SUBPROCESS_RUN = subprocess.run
_REAL_SUBPROCESS_POPEN = subprocess.Popen
_NODE_VERSION_CACHE: dict[tuple[str, int, int], int] = {}


class ValidatorEnvironmentError(RuntimeError):
    """Raised when Node.js 22+ or the bundled product validator runtime is unavailable."""

    def __init__(self, reason: str, message: str) -> None:
        self.code = VALIDATOR_ENVIRONMENT_ERROR
        self.reason = reason
        self.message = message
        super().__init__(message)


@dataclass(frozen=True, slots=True)
class NodeValidationResources:
    """Trusted local product resources, resolved by the application, never model input."""

    program: Path
    sha256: str
    schema_version: str
    evaluation: dict[str, str] | None = None


@dataclass(frozen=True, slots=True, kw_only=True)
class _SessionResources(NodeValidationResources):
    process: ValidationProcess


@contextmanager
def compose_validation_session(resources: NodeValidationResources | None):
    if resources is None:
        yield None
        return
    with ValidationProcess(
        resources.program,
        resources.sha256,
        partial(_checked_program, resources),
    ) as process:
        yield _SessionResources(
            resources.program,
            resources.sha256,
            resources.schema_version,
            resources.evaluation,
            process=process,
        )


def _find_node() -> str:
    node = shutil.which("node")
    if not node:
        raise ValidatorEnvironmentError(
            "node_missing",
            "产品页面校验环境不可用：未找到 Node.js，需要 Node.js 22+",
        )
    return node


def _parse_node_major(raw: str) -> int:
    cleaned = raw.strip().lstrip("v")
    head = cleaned.split(".", 1)[0]
    try:
        major = int(head)
    except ValueError as error:
        raise ValidatorEnvironmentError(
            "node_version_unsupported",
            f"产品页面校验环境不可用：无法识别 Node.js 版本({raw.strip() or 'empty'})，需要 Node.js 22+",
        ) from error
    if major < MIN_NODE_MAJOR:
        raise ValidatorEnvironmentError(
            "node_version_unsupported",
            f"产品页面校验环境不可用：当前 Node.js 版本为 v{cleaned}，需要 Node.js 22+",
        )
    return major


def _node_cache_key(node: str) -> tuple[str, int, int] | None:
    if subprocess.run is not _REAL_SUBPROCESS_RUN or subprocess.Popen is not _REAL_SUBPROCESS_POPEN:
        return None
    try:
        stat = os.stat(node)
    except OSError:
        return None
    return (node, stat.st_mtime_ns, stat.st_size)


def _check_node_version(node: str, *, allow_cache: bool) -> int:
    cache_key = _node_cache_key(node) if allow_cache else None
    if cache_key is not None and cache_key in _NODE_VERSION_CACHE:
        return _NODE_VERSION_CACHE[cache_key]
    try:
        completed = subprocess.run(
            [node, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=5,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ValidatorEnvironmentError(
            "bridge_execution_failed",
            "产品页面校验环境不可用：无法执行 Node.js 版本检查，需要 Node.js 22+",
        ) from error
    major = _parse_node_major(completed.stdout)
    if cache_key is not None:
        _NODE_VERSION_CACHE[cache_key] = major
    return major


def _verify_file_digest(path: Path, expected_sha256: str | None, *, label: str) -> None:
    if not path.is_file():
        raise ValidatorEnvironmentError(
            "bridge_missing",
            f"产品页面校验环境不可用：缺少 {label}，需要 Node.js 22+ 与完整校验产物",
        )
    try:
        actual = hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError as error:
        raise ValidatorEnvironmentError(
            "bridge_missing",
            f"产品页面校验环境不可用：无法读取 {label}",
        ) from error
    if not expected_sha256 or actual != expected_sha256:
        raise ValidatorEnvironmentError(
            "bridge_integrity_mismatch",
            f"产品页面校验环境不可用：{label} 完整性校验失败",
        )


def _checked_program(resources: NodeValidationResources) -> str:
    node = _find_node()
    _verify_file_digest(resources.program, resources.sha256, label="本地预构建页面校验程序")
    _check_node_version(node, allow_cache=False)
    return node


def _resolve_bundle_bridge() -> tuple[str, Path, str]:
    node = _find_node()
    _check_node_version(node, allow_cache=True)
    try:
        root = bundle_root()
        bridge = root / _BRIDGE_RELATIVE_PATH
        lock = load_bundle_lock(root)
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        raise ValidatorEnvironmentError(
            "bridge_missing",
            "产品页面校验环境不可用：缺少 Bundle 内的 Node Bridge 或完整性锁文件，需要 Node.js 22+",
        ) from error
    expected = next(
        (item.get("sha256") for item in lock.get("artifacts", []) if item.get("file") == _BRIDGE_RELATIVE_PATH),
        None,
    )
    _verify_file_digest(bridge, expected, label="Bundle 内的 Node Bridge")
    from metriccanvas_authoring.bundle_info import load_bundle_info

    try:
        schema_version = load_bundle_info()["pageSchemaVersion"]
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        raise ValidatorEnvironmentError(
            "bridge_missing",
            "产品页面校验环境不可用：无法读取 Bundle 协议版本信息",
        ) from error
    return node, bridge, schema_version


def _parse_json_output(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError) as error:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Node 校验输出不是合法 JSON",
        ) from error
    if not isinstance(parsed, dict):
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Node 校验返回结构无效",
        )
    return parsed


def _single_validation(request: dict[str, Any], resources: NodeValidationResources):
    node = _checked_program(resources)
    payload = _serialize_request({"operation": "page.validate", "input": request}, allow_nan=False)
    try:
        result = subprocess.run(
            [node, str(resources.program.resolve())],
            input=payload,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ValidatorEnvironmentError(
            "bridge_execution_failed",
            "产品页面校验环境不可用：本地预构建校验程序执行失败或超时",
        ) from error
    if result.returncode not in (0, 2):
        raise ValidatorEnvironmentError(
            "bridge_execution_failed",
            f"产品页面校验环境不可用：本地预构建校验程序异常退出(code={result.returncode})",
        )
    return _parse_json_output(result.stdout), result.returncode


def _serialize_request(payload: dict[str, Any], *, allow_nan: bool) -> str:
    try:
        return json.dumps(payload, ensure_ascii=False, allow_nan=allow_nan)
    except (TypeError, ValueError) as error:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：校验请求无法序列化为 JSON",
        ) from error


def _evaluation_issues(receipt: MappingLike, returncode: int):
    from .page_validation import PageContractIssue

    diagnostics = receipt.get("diagnostics")
    if not isinstance(diagnostics, list) or not diagnostics:
        return None
    allowed = {"EVALUATION_CONTEXT_REQUIRED", "INVALID_EVALUATION_CONTEXT"}
    if any(not isinstance(item, dict) or item.get("code") not in allowed for item in diagnostics):
        return None
    if receipt.get("status") != "error" or returncode != 2:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：时间评估拒绝回执不一致",
        )
    return [PageContractIssue(item["code"], item["path"], item["message"]) for item in diagnostics]


def _issue_from_item(item: Any):
    from .page_validation import PageContractIssue

    if not isinstance(item, dict):
        raise TypeError("invalid error item")
    allowed = item.get("allowedValues")
    allowed_tuple = tuple(allowed) if isinstance(allowed, list) else None
    related = item.get("relatedPaths")
    related_tuple = tuple(related) if isinstance(related, list) else None
    fix_options = item.get("fixOptions")
    fix_options_tuple = tuple(fix_options) if isinstance(fix_options, list) else None
    return PageContractIssue(
        item["type"],
        item["path"],
        item["message"],
        code=item.get("code"),
        expected=item.get("expected"),
        allowedValues=allowed_tuple,
        hint=item.get("hint"),
        relatedPaths=related_tuple,
        fixOptions=fix_options_tuple,
    )


def _receipt_issues(receipt: dict[str, Any]):
    ok = receipt.get("ok")
    raw_errors = receipt.get("errors")
    if not isinstance(ok, bool) or not isinstance(raw_errors, list):
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Node 校验回执缺少 ok/errors 字段",
        )
    try:
        issues = [_issue_from_item(item) for item in raw_errors]
    except (KeyError, TypeError) as error:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Node 校验错误条目结构无效",
        ) from error
    if ok != (not issues):
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Node 校验回执 ok 状态与错误列表不一致",
        )
    return issues


def _validated_product_receipt(receipt: dict[str, Any], returncode: int, resources: NodeValidationResources):
    if returncode not in (0, 2):
        raise ValidatorEnvironmentError(
            "bridge_execution_failed",
            f"产品页面校验环境不可用：本地预构建校验程序异常退出(code={returncode})",
        )
    context_issues = _evaluation_issues(receipt, returncode)
    if context_issues is not None:
        return context_issues
    data = receipt.get("data")
    if not isinstance(data, dict) or data.get("schemaVersion") != resources.schema_version:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：校验程序 Schema 版本与预期不匹配",
        )
    issues = _receipt_issues(data)
    expected_status = "error" if issues else "ok"
    if receipt.get("status") != expected_status or returncode != (2 if issues else 0):
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：校验程序状态与退出码不一致",
        )
    if receipt.get("diagnostics") != data["errors"]:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：校验程序 diagnostics 与 errors 不一致",
        )
    return issues


def validate_with_resources(document: Any, resources: NodeValidationResources):
    """Run an integrity-checked prebuilt product program; no repository, tsx or network."""
    request: dict[str, Any] = {"document": document}
    if resources.evaluation is not None:
        request["evaluation"] = resources.evaluation
    if isinstance(resources, _SessionResources):
        receipt, returncode = resources.process.request({"operation": "page.validate", "input": request})
    else:
        receipt, returncode = _single_validation(request, resources)
    return _validated_product_receipt(receipt, returncode, resources)


def _invoke_bundle_bridge(document: Any):
    node, bridge, expected_version = _resolve_bundle_bridge()
    payload = _serialize_request({"document": document}, allow_nan=True)
    try:
        result = subprocess.run(
            [node, str(bridge)],
            input=payload,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ValidatorEnvironmentError(
            "bridge_execution_failed",
            "产品页面校验环境不可用：Bundle Node Bridge 执行失败或超时",
        ) from error
    receipt = _parse_json_output(result.stdout)
    if receipt.get("schemaVersion") != expected_version:
        raise ValidatorEnvironmentError(
            "bridge_invalid_output",
            "产品页面校验环境不可用：Bundle Node Bridge 协议版本与当前 Bundle 不匹配",
        )
    return _receipt_issues(receipt)


def validate_with_node(document: Any, *, resources: NodeValidationResources | None = None):
    """Validate a page document through @metriccanvas/page; distinguish environment failures."""
    from .page_validation import PageContractIssue

    try:
        if resources is not None:
            return validate_with_resources(document, resources)
        return _invoke_bundle_bridge(document)
    except ValidatorEnvironmentError as error:
        return [PageContractIssue("VALIDATOR_ENVIRONMENT_ERROR", "/", error.message)]


def validate_batch_with_node(
    documents: Sequence[Any],
    *,
    resources: NodeValidationResources | None = None,
    max_workers: int | None = None,
):
    """Validate multiple page documents in order, reusing a session or bounded worker pool."""
    if not documents:
        return []
    if isinstance(resources, _SessionResources) or len(documents) == 1:
        return [validate_with_node(doc, resources=resources) for doc in documents]
    workers = max_workers or min(8, max(2, os.cpu_count() or 4))
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="mc-page-batch") as pool:
        return list(pool.map(lambda doc: validate_with_node(doc, resources=resources), documents))


def edit_presentation_with_node(document: Any, operation: Any):
    """Transport a closed presentation operation to the same product implementation."""
    try:
        node, bridge, expected_version = _resolve_bundle_bridge()
        payload = _serialize_request({"document": document, "operation": operation}, allow_nan=True)
        result = subprocess.run(
            [node, str(bridge)],
            input=payload,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
            check=True,
        )
        receipt = _parse_json_output(result.stdout)
    except (ValidatorEnvironmentError, OSError, subprocess.SubprocessError):
        return None
    if receipt.get("schemaVersion") != expected_version:
        return None
    return receipt


class ValidationProcess:
    def __init__(self, program: Path, sha256: str, checked_node):
        self.program = program
        self.sha256 = sha256
        self.checked_node = checked_node
        self.process = None
        self.executor = None
        self.stderr = None
        self.sequence = 0

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _start(self):
        if self.process is not None:
            return
        node = self.checked_node()
        self.stderr = tempfile.TemporaryFile()
        try:
            self.process = subprocess.Popen(
                [node, str(self.program.resolve()), "--validation-session"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=self.stderr,
                text=True,
                encoding="utf-8",
                bufsize=1,
            )
            self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mc-page-validation")
        except BaseException:
            self.close()
            raise

    def request(self, request: dict[str, Any], *, timeout: float = 20):
        try:
            _verify_file_digest(self.program, self.sha256, label="本地预构建页面校验程序")
            self._start()
            self.sequence += 1
            future = self.executor.submit(self._exchange, self.process, self.sequence, request)
            return future.result(timeout=timeout)
        except FutureTimeout as error:
            self.close()
            raise ValidatorEnvironmentError(
                "bridge_execution_failed",
                "产品页面校验环境不可用：校验会话进程响应超时",
            ) from error
        except ValidatorEnvironmentError:
            self.close()
            raise
        except (OSError, ValueError, TypeError, subprocess.SubprocessError) as error:
            self.close()
            raise ValidatorEnvironmentError(
                "bridge_execution_failed",
                "产品页面校验环境不可用：校验会话进程通信失败",
            ) from error
        except BaseException:
            self.close()
            raise

    @staticmethod
    def _exchange(process, sequence: int, request: dict[str, Any]):
        payload = _serialize_request({"sequence": sequence, "request": request}, allow_nan=False)
        process.stdin.write(payload + "\n")
        process.stdin.flush()
        line = process.stdout.readline()
        if not line:
            raise ValidatorEnvironmentError(
                "bridge_execution_failed",
                "产品页面校验环境不可用：校验会话进程提前退出且未返回回执",
            )
        result = _parse_json_output(line)
        if set(result) != {"sequence", "returncode", "receipt"} or result["sequence"] != sequence:
            raise ValidatorEnvironmentError(
                "bridge_invalid_output",
                "产品页面校验环境不可用：校验会话回执序号或结构不匹配",
            )
        if not isinstance(result["receipt"], dict) or not isinstance(result["returncode"], int):
            raise ValidatorEnvironmentError(
                "bridge_invalid_output",
                "产品页面校验环境不可用：校验会话回执类型无效",
            )
        return result["receipt"], result["returncode"]

    def close(self):
        process, executor, stderr = self.process, self.executor, self.stderr
        self.process = self.executor = self.stderr = None
        if process is not None:
            with suppress(OSError, subprocess.SubprocessError):
                if process.poll() is None:
                    process.kill()
                process.wait(timeout=5)
        if executor is not None:
            executor.shutdown(wait=True, cancel_futures=True)
        if process is not None:
            with suppress(OSError):
                process.stdin.close()
            with suppress(OSError):
                process.stdout.close()
        if stderr is not None:
            stderr.close()


MappingLike = dict[str, Any]
