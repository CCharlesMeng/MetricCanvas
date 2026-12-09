"""Layered work state ledger (L0/L1/L2) for long-chain report authoring."""
from __future__ import annotations

from copy import deepcopy
import time
from typing import Any, Callable, Iterable, Mapping

from metriccanvas_authoring.canonical import canonical_json, canonical_sha256
from metriccanvas_authoring.work.content_ports import ContentBaselineError
from metriccanvas_authoring.work.state import StateStore, require

FORMAT_VERSION = '1.0'
LEDGER_NAMESPACE = 'report_ledger'
SECTION_STATUSES = frozenset({'planned', 'ready', 'partial', 'failed'})
SCOPE_FIELDS = (
    'period',
    'organizationScope',
    'businessDomains',
    'confirmedDefinitions',
    'exclusions',
)
_SECTION_FIELDS = ('id', 'title', 'goal', 'status', 'resultRefs', 'notes')
_EVIDENCE_INDEX_FIELDS = (
    'resultRef',
    'sourceId',
    'rowCount',
    'coverage',
    'truncated',
    'verifiedStatus',
)

__all__ = [
    'ContentBaselineError',
    'FORMAT_VERSION',
    'LEDGER_NAMESPACE',
    'ReportLedger',
    'SCOPE_FIELDS',
    'SECTION_STATUSES',
    'detect_scope_drift',
    'project_model_summary',
]


def _require_non_empty_str(value: Any, code: str) -> str:
    require(isinstance(value, str) and bool(value.strip()), code)
    return value.strip()


def _extract_binding(prepared: Any) -> dict[str, Any]:
    binding = getattr(prepared, 'binding', None)
    require(isinstance(binding, Mapping), 'WORK_SCOPE_MISMATCH')
    return dict(binding)


def _empty_ledger(binding: Mapping[str, Any]) -> dict[str, Any]:
    return {
        'formatVersion': FORMAT_VERSION,
        'binding': deepcopy(dict(binding)),
        'ledgerVersion': 0,
        'globalScope': None,
        'sections': [],
        'evidenceIndex': {},
        'evidenceDetails': {},
        'updatedAt': None,
    }


def _normalize_period(value: Any) -> dict[str, Any] | str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return _require_non_empty_str(value, 'GLOBAL_SCOPE_INVALID')
    if isinstance(value, Mapping):
        require(bool(value), 'GLOBAL_SCOPE_INVALID')
        return deepcopy(dict(value))
    require(False, 'GLOBAL_SCOPE_INVALID')
    return None


def _normalize_org_scope(value: Any) -> dict[str, Any] | list[str] | str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return _require_non_empty_str(value, 'GLOBAL_SCOPE_INVALID')
    if isinstance(value, Mapping):
        return deepcopy(dict(value))
    if isinstance(value, (list, tuple, set)):
        return sorted({_require_non_empty_str(item, 'GLOBAL_SCOPE_INVALID') for item in value})
    require(False, 'GLOBAL_SCOPE_INVALID')
    return None


def _normalize_business_domains(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [_require_non_empty_str(value, 'GLOBAL_SCOPE_INVALID')]
    require(isinstance(value, (list, tuple, set)), 'GLOBAL_SCOPE_INVALID')
    return sorted({_require_non_empty_str(item, 'GLOBAL_SCOPE_INVALID') for item in value})


def _normalize_definitions(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    require(isinstance(value, Mapping), 'GLOBAL_SCOPE_INVALID')
    return deepcopy(dict(value))


def _normalize_exclusions(value: Any) -> list[Any]:
    if value is None:
        return []
    require(isinstance(value, (list, tuple)), 'GLOBAL_SCOPE_INVALID')
    deduped: dict[str, Any] = {}
    for raw in value:
        item = _require_non_empty_str(raw, 'GLOBAL_SCOPE_INVALID') if isinstance(raw, str) else deepcopy(raw)
        deduped[canonical_json(item)] = item
    return [deduped[key] for key in sorted(deduped)]


_SCOPE_NORMALIZERS: dict[str, Callable[[Any], Any]] = {
    'period': _normalize_period,
    'organizationScope': _normalize_org_scope,
    'businessDomains': _normalize_business_domains,
    'confirmedDefinitions': _normalize_definitions,
    'exclusions': _normalize_exclusions,
}


def _normalize_global_scope(scope: Mapping[str, Any]) -> dict[str, Any]:
    require(isinstance(scope, Mapping), 'GLOBAL_SCOPE_INVALID')
    return {field: _SCOPE_NORMALIZERS[field](scope.get(field)) for field in SCOPE_FIELDS}


def _normalize_ordered_refs(value: Any, code: str) -> list[str]:
    if value is None:
        return []
    require(isinstance(value, (list, tuple)), code)
    refs: list[str] = []
    seen: set[str] = set()
    for raw in value:
        ref = _require_non_empty_str(raw, code)
        if ref not in seen:
            seen.add(ref)
            refs.append(ref)
    return refs


def _normalize_notes(value: Any) -> str | list[str]:
    if value is None:
        return ''
    if isinstance(value, str):
        return value
    require(
        isinstance(value, (list, tuple)) and all(isinstance(item, str) for item in value),
        'LEDGER_SECTION_INVALID',
    )
    return list(value)


def _normalize_section(section: Mapping[str, Any]) -> dict[str, Any]:
    require(isinstance(section, Mapping), 'LEDGER_SECTION_INVALID')
    section_id = _require_non_empty_str(section.get('id'), 'LEDGER_SECTION_INVALID')
    title = _require_non_empty_str(section.get('title'), 'LEDGER_SECTION_INVALID')
    goal = section.get('goal', '')
    require(isinstance(goal, str), 'LEDGER_SECTION_INVALID')
    status = section.get('status', 'planned')
    require(isinstance(status, str) and status in SECTION_STATUSES, 'LEDGER_SECTION_STATUS_INVALID')
    result_refs = _normalize_ordered_refs(section.get('resultRefs'), 'LEDGER_SECTION_INVALID')
    notes = _normalize_notes(section.get('notes'))
    return {
        'id': section_id,
        'title': title,
        'goal': goal,
        'status': status,
        'resultRefs': result_refs,
        'notes': notes,
    }


def _normalize_evidence_summary(ref: str, summary: Mapping[str, Any]) -> dict[str, Any]:
    require(isinstance(summary, Mapping), 'LEDGER_EVIDENCE_INVALID')
    source_id = _require_non_empty_str(summary.get('sourceId'), 'LEDGER_EVIDENCE_INVALID')
    row_count = summary.get('rowCount', 0)
    require(type(row_count) is int and row_count >= 0, 'LEDGER_EVIDENCE_INVALID')
    truncated = summary.get('truncated', False)
    require(isinstance(truncated, bool), 'LEDGER_EVIDENCE_INVALID')
    verified_status = _require_non_empty_str(
        summary.get('verifiedStatus', 'unverified'),
        'LEDGER_EVIDENCE_INVALID',
    )
    return {
        'resultRef': ref,
        'sourceId': source_id,
        'rowCount': row_count,
        'coverage': deepcopy(summary.get('coverage')),
        'truncated': truncated,
        'verifiedStatus': verified_status,
    }


def _project_l1_section(section: Mapping[str, Any]) -> dict[str, Any]:
    return {field: deepcopy(section.get(field)) for field in _SECTION_FIELDS}


def _project_l1_evidence(entry: Mapping[str, Any]) -> dict[str, Any]:
    return {field: deepcopy(entry.get(field)) for field in _EVIDENCE_INDEX_FIELDS}


def _collect_l2_refs(
    sections: list[Mapping[str, Any]],
    active_section_id: str | None,
    include_l2_refs: Iterable[str],
) -> list[str]:
    refs: list[str] = []
    seen: set[str] = set()
    if active_section_id is not None:
        target_id = _require_non_empty_str(active_section_id, 'LEDGER_PROJECTION_INVALID')
        for section in sections:
            if section.get('id') == target_id:
                for ref in section.get('resultRefs') or ():
                    if isinstance(ref, str) and ref not in seen:
                        seen.add(ref)
                        refs.append(ref)
                break
    for raw in include_l2_refs:
        ref = _require_non_empty_str(raw, 'LEDGER_PROJECTION_INVALID')
        if ref not in seen:
            seen.add(ref)
            refs.append(ref)
    return refs


def _bound_row_list(
    projected: dict[str, Any],
    row_key: str,
    max_l2_rows: int,
    prior_total: int,
    prior_truncated: bool,
) -> None:
    raw_rows = projected[row_key]
    total_rows = max(len(raw_rows), prior_total)
    sliced = raw_rows[:max_l2_rows]
    rows_truncated = len(raw_rows) > max_l2_rows or total_rows > len(sliced)
    projected[row_key] = sliced
    projected['returnedRows'] = len(sliced)
    projected['totalRows'] = total_rows
    projected['truncated'] = bool(rows_truncated or prior_truncated)


def _bound_l2_detail(
    ref: str,
    detail: Mapping[str, Any],
    index_entry: Mapping[str, Any] | None,
    max_l2_rows: int,
) -> dict[str, Any]:
    projected = deepcopy(dict(detail))
    projected['resultRef'] = ref
    index_total = index_entry.get('rowCount', 0) if isinstance(index_entry, Mapping) else 0
    index_truncated = bool(index_entry.get('truncated', False)) if isinstance(index_entry, Mapping) else False
    raw_detail_total = projected.get('totalRows', 0)
    detail_total = raw_detail_total if type(raw_detail_total) is int and raw_detail_total >= 0 else 0
    prior_total = max(detail_total, index_total if type(index_total) is int else 0)
    prior_truncated = bool(projected.get('truncated', False)) or index_truncated

    if isinstance(projected.get('rows'), list):
        _bound_row_list(projected, 'rows', max_l2_rows, prior_total, prior_truncated)
    elif isinstance(projected.get('sampleRows'), list):
        _bound_row_list(projected, 'sampleRows', max_l2_rows, prior_total, prior_truncated)
    else:
        projected['returnedRows'] = 0
        projected['totalRows'] = prior_total
        projected['truncated'] = prior_truncated
    return projected


def project_model_summary(
    ledger: Mapping[str, Any],
    *,
    active_section_id: str | None = None,
    include_l2_refs: Iterable[str] = (),
    max_l2_rows: int = 20,
) -> dict[str, Any]:
    """Project L0 + L1 + on-demand bounded L2 summary for model consumption."""
    require(isinstance(ledger, Mapping), 'LEDGER_INVALID')
    require(type(max_l2_rows) is int and max_l2_rows >= 0, 'LEDGER_PROJECTION_INVALID')

    sections = list(ledger.get('sections') or ())
    evidence_index = ledger.get('evidenceIndex') or {}
    evidence_details = ledger.get('evidenceDetails') or {}
    target_refs = _collect_l2_refs(sections, active_section_id, include_l2_refs)

    l2_details: dict[str, dict[str, Any]] = {}
    for ref in target_refs:
        detail = evidence_details.get(ref)
        if isinstance(detail, Mapping):
            l2_details[ref] = _bound_l2_detail(ref, detail, evidence_index.get(ref), max_l2_rows)

    return {
        'formatVersion': ledger.get('formatVersion', FORMAT_VERSION),
        'ledgerVersion': ledger.get('ledgerVersion', 0),
        'activeSectionId': active_section_id,
        'globalScope': deepcopy(ledger.get('globalScope')),
        'sections': [_project_l1_section(section) for section in sections],
        'evidenceIndex': {
            ref: _project_l1_evidence(entry)
            for ref, entry in evidence_index.items()
            if isinstance(entry, Mapping)
        },
        'l2Details': l2_details,
        'expandedRefs': list(l2_details.keys()),
    }


def detect_scope_drift(
    ledger: Mapping[str, Any],
    candidate_scope: Mapping[str, Any] | None,
) -> list[dict[str, Any]]:
    """Compare candidate scope fields against locked L0 globalScope."""
    require(isinstance(ledger, Mapping), 'LEDGER_INVALID')
    locked = ledger.get('globalScope')
    if locked is None or candidate_scope is None:
        return []
    require(isinstance(candidate_scope, Mapping), 'GLOBAL_SCOPE_INVALID')

    drifts: list[dict[str, Any]] = []
    for field in SCOPE_FIELDS:
        if field not in candidate_scope:
            continue
        normalizer = _SCOPE_NORMALIZERS[field]
        expected = normalizer(locked.get(field))
        actual = normalizer(candidate_scope.get(field))
        if canonical_sha256(expected) != canonical_sha256(actual):
            drifts.append({
                'field': field,
                'failureTag': 'context_drift',
                'expected': deepcopy(expected),
                'actual': deepcopy(actual),
                'reason': f'{field}_mismatch',
            })
    return drifts


class ReportLedger:
    """CAS-backed layered report plan & analysis evidence ledger scoped per authoring turn binding."""

    namespace = LEDGER_NAMESPACE

    def __init__(self, store: StateStore, clock: Callable[[], float] = time.time):
        self.store = store
        self.clock = clock

    def key(self, prepared: Any) -> str:
        return canonical_sha256(_extract_binding(prepared))

    async def read(self, prepared: Any) -> tuple[int, dict[str, Any]]:
        require(self.store is not None, 'WORK_STORE_UNAVAILABLE')
        binding = _extract_binding(prepared)
        version, record = await self.store.read(self.namespace, canonical_sha256(binding))
        if record is None:
            return version, _empty_ledger(binding)
        require(
            isinstance(record, Mapping) and record.get('formatVersion') == FORMAT_VERSION,
            'LEDGER_FORMAT_VERSION_INVALID',
        )
        require(record.get('binding') == binding, 'WORK_SCOPE_MISMATCH')
        return version, deepcopy(dict(record))

    async def _commit(
        self,
        prepared: Any,
        version: int,
        ledger: dict[str, Any],
        expected_version: int | None,
    ) -> dict[str, Any]:
        if expected_version is not None:
            require(version == expected_version, 'WORK_VERSION_CONFLICT')
        updated = deepcopy(ledger)
        updated['ledgerVersion'] = version + 1
        updated['updatedAt'] = self.clock()
        swapped = await self.store.compare_and_swap(
            self.namespace,
            self.key(prepared),
            version,
            updated,
        )
        require(swapped, 'WORK_VERSION_CONFLICT')
        return deepcopy(updated)

    async def lock_global_scope(
        self,
        prepared: Any,
        scope: Mapping[str, Any],
        *,
        allow_override: bool = False,
        expected_version: int | None = None,
    ) -> dict[str, Any]:
        version, ledger = await self.read(prepared)
        if expected_version is not None:
            require(version == expected_version, 'WORK_VERSION_CONFLICT')
        normalized = _normalize_global_scope(scope)
        current = ledger.get('globalScope')
        if current is not None:
            existing = {field: current.get(field) for field in SCOPE_FIELDS}
            if canonical_sha256(existing) == canonical_sha256(normalized):
                return ledger
            require(allow_override, 'GLOBAL_SCOPE_LOCKED')
        ledger['globalScope'] = {**normalized, 'lockedAt': self.clock()}
        return await self._commit(prepared, version, ledger, expected_version)

    async def upsert_section(
        self,
        prepared: Any,
        section: Mapping[str, Any],
        *,
        expected_version: int | None = None,
    ) -> dict[str, Any]:
        version, ledger = await self.read(prepared)
        normalized = _normalize_section(section)
        sections = ledger.setdefault('sections', [])
        for idx, existing in enumerate(sections):
            if existing.get('id') == normalized['id']:
                sections[idx] = normalized
                break
        else:
            sections.append(normalized)
        return await self._commit(prepared, version, ledger, expected_version)

    async def register_evidence(
        self,
        prepared: Any,
        result_ref: str,
        summary: Mapping[str, Any],
        detail: Mapping[str, Any] | None = None,
        *,
        expected_version: int | None = None,
    ) -> dict[str, Any]:
        version, ledger = await self.read(prepared)
        ref = _require_non_empty_str(result_ref, 'LEDGER_EVIDENCE_INVALID')
        ledger.setdefault('evidenceIndex', {})[ref] = _normalize_evidence_summary(ref, summary)
        if detail is not None:
            require(isinstance(detail, Mapping), 'LEDGER_EVIDENCE_DETAIL_INVALID')
            ledger.setdefault('evidenceDetails', {})[ref] = deepcopy(dict(detail))
        return await self._commit(prepared, version, ledger, expected_version)
