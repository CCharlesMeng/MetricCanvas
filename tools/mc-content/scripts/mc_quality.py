"""Deterministic Stage 6 quality checkers and DQE equivalence comparators.

Standard library only. Shared by mc_inspection (authoring quality gate) and EDD evaluators.
"""
from __future__ import annotations

import json
import math
import re
from typing import Any

_UNORDERED_QUERY_LISTS = frozenset({'output_dims', 'output_metrics', 'output_fields'})
_UNORDERED_FILTER_LISTS = frozenset({'dims', 'metrics', 'fields', 'conditions'})
_UNORDERED_VALUE_KEYS = frozenset({'dim_value_list', 'value_list', 'values'})
_RANGE_OPERATORS = frozenset({'between', 'not_between', 'range'})
_DIRECTION_KEYS = frozenset({'direction', 'order', 'order_type', 'sort'})
_OPERATOR_ALIASES = {
    'eq': '=',
    'ne': '!=',
    'neq': '!=',
    'gt': '>',
    'gte': '>=',
    'lt': '<',
    'lte': '<=',
    'not in': 'not_in',
}

_DATE_SLASH_RE = re.compile(r'^((?:19|20)\d{2})[/.](\d{1,2})(?:[/.](\d{1,2}))?$')
_HTML_TAG_RE = re.compile(r'<[^>]+>')
_MASK_PATTERNS = (
    re.compile(r'\b(?:19|20)\d{2}\s*[-/.]\s*\d{1,2}(?:\s*[-/.]\s*\d{1,2})?(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b'),
    re.compile(r'(?:19|20)\d{2}\s*[至到\-~—–]\s*(?:19|20)\d{2}\s*年'),
    re.compile(r'(?:(?:19|20)\d{2}\s*年\s*)?\d{1,2}\s*[至到\-~—–]\s*\d{1,2}\s*月'),
    re.compile(r'(?:19|20)\d{2}\s*年(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?)?'),
    re.compile(r'(?<!\d)\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?'),
    re.compile(r'(?<!\d)\d{1,2}\s*[日号]'),
    re.compile(r'(?:19|20)\d{2}\s*[QqHh][1-4]'),
    re.compile(r'\b[Qq][1-4]\b|\b[Hh][12]\b'),
    re.compile(r'第\s*\d+\s*[章节部分条项季度周月年名位]'),
    re.compile(r'(?:^|[\n\r])\s*\d+(?:\.\d+)*\s*[.、)\）]'),
    re.compile(r'[（(]\s*\d{1,2}\s*[)）]'),
    re.compile(r'(?i)\bTop\s*\d+\b'),
    re.compile(r'\b[A-Za-z][A-Za-z0-9_]*[-_]?\d+(?:\.\d+)*\b'),
)
_NUMBER_CLAIM_RE = re.compile(
    r'(?<![A-Za-z0-9_.])([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(千万|百万|亿|万|千|[KkMmBb]|%|％)?'
)
_NEGATIVE_CONTEXT_RE = re.compile(r'(?:下降|减少|降低|下滑|回落|跌幅|亏损|缩减)\s*$')

_SCALE_UNITS: dict[str, float] = {
    '千': 1_000.0,
    'k': 1_000.0,
    '万': 10_000.0,
    '百万': 1_000_000.0,
    'm': 1_000_000.0,
    '千万': 10_000_000.0,
    '亿': 100_000_000.0,
    'b': 1_000_000_000.0,
}
_PERCENT_NAME_HINTS = (
    '率', '占比', '同比', '环比', '比例', '份额',
    'rate', 'ratio', 'percent', 'pct', 'share', 'yoy', 'mom', 'growth',
)
_PERCENT_FORMAT_PREFIXES = ('percent', 'yoy', 'points')
_CURRENCY_FORMAT_PREFIXES = ('cny', 'usd')
_NUMERIC_FORMAT_PREFIXES = ('percent', 'cny', 'usd', 'compact-', 'number', 'points', 'yoy')
_MULTI_SERIES_CHARTS = frozenset({'lineChart', 'barChart', 'barLineChart'})
_MAX_PIE_CATEGORIES = 12
_SCALE_DISPARITY_RATIO = 10.0


def _canonical_sort_key(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def _is_empty_noise(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return value.strip() == ''
    if isinstance(value, (list, dict)):
        return len(value) == 0
    return False


def _clean_string(value: str) -> str:
    text = value.strip()
    match = _DATE_SLASH_RE.match(text)
    if not match:
        return text
    year, month, day = match.groups()
    if day is not None:
        return f'{year}-{int(month):02d}-{int(day):02d}'
    return f'{year}-{int(month):02d}'


def _normalize_operator(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    lowered = re.sub(r'\s+', ' ', value.strip()).lower()
    return _OPERATOR_ALIASES.get(lowered, lowered)


def _normalize_generic(value: Any) -> Any:
    if isinstance(value, str):
        return _clean_string(value)
    if isinstance(value, list):
        cleaned = [_normalize_generic(item) for item in value]
        return [item for item in cleaned if not _is_empty_noise(item)]
    if isinstance(value, dict):
        result = {}
        for key in sorted(value):
            item = _normalize_generic(value[key])
            if not _is_empty_noise(item):
                result[key] = item
        return result
    return value


def _normalize_sorted_list(items: Any) -> list[Any]:
    if not isinstance(items, list):
        return []
    cleaned = [_normalize_generic(item) for item in items]
    filtered = [item for item in cleaned if not _is_empty_noise(item)]
    return sorted(filtered, key=_canonical_sort_key)


def _normalize_filter_predicate(item: Any) -> Any:
    if not isinstance(item, dict):
        return _normalize_generic(item)
    operator = _normalize_operator(item.get('operator'))
    is_range = isinstance(operator, str) and operator in _RANGE_OPERATORS
    result: dict[str, Any] = {}
    for key in sorted(item):
        raw = item[key]
        if key == 'operator':
            normalized = operator
        elif key in _UNORDERED_VALUE_KEYS and isinstance(raw, list) and not is_range:
            normalized = _normalize_sorted_list(raw)
        else:
            normalized = _normalize_generic(raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_time_filter(time_filter: Any) -> Any:
    if not isinstance(time_filter, dict):
        return _normalize_generic(time_filter)
    result: dict[str, Any] = {}
    for key in sorted(time_filter):
        raw = time_filter[key]
        if key in {'granularity', 'time_granularity', 'unit'} and isinstance(raw, str):
            normalized: Any = raw.strip().lower()
        else:
            normalized = _normalize_generic(raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_filter(filter_obj: Any) -> Any:
    if not isinstance(filter_obj, dict):
        return _normalize_generic(filter_obj)
    result: dict[str, Any] = {}
    for key in sorted(filter_obj):
        raw = filter_obj[key]
        if key == 'time':
            normalized: Any = _normalize_time_filter(raw)
        elif key in _UNORDERED_FILTER_LISTS and isinstance(raw, list):
            preds = [_normalize_filter_predicate(item) for item in raw]
            normalized = sorted(
                [item for item in preds if not _is_empty_noise(item)],
                key=_canonical_sort_key,
            )
        else:
            normalized = _normalize_generic(raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_order_entry(entry: Any) -> Any:
    if not isinstance(entry, dict):
        return _normalize_generic(entry)
    result: dict[str, Any] = {}
    for key in sorted(entry):
        raw = entry[key]
        if key in _DIRECTION_KEYS and isinstance(raw, str):
            normalized: Any = raw.strip().lower()
        else:
            normalized = _normalize_generic(raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_order_value(key: str, raw: Any) -> Any:
    if key in _DIRECTION_KEYS and isinstance(raw, str):
        return raw.strip().lower()
    if key in {'order_by', 'sort_by', 'sorts'} and isinstance(raw, list):
        entries = [_normalize_order_entry(item) for item in raw]
        return [item for item in entries if not _is_empty_noise(item)]
    return _normalize_generic(raw)


def _normalize_order(order_obj: Any) -> Any:
    if not isinstance(order_obj, dict):
        return _normalize_generic(order_obj)
    result: dict[str, Any] = {}
    for key in sorted(order_obj):
        raw = order_obj[key]
        if key == 'offset' and type(raw) is int and raw == 0:
            continue
        normalized = _normalize_order_value(key, raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_dsl_item(item: Any) -> Any:
    if not isinstance(item, dict):
        return _normalize_generic(item)
    result: dict[str, Any] = {}
    for key in sorted(item):
        raw = item[key]
        if key in _UNORDERED_QUERY_LISTS and isinstance(raw, list):
            normalized: Any = _normalize_sorted_list(raw)
        elif key == 'filter':
            normalized = _normalize_filter(raw)
        elif key == 'order':
            normalized = _normalize_order(raw)
        else:
            normalized = _normalize_generic(raw)
        if not _is_empty_noise(normalized):
            result[key] = normalized
    return result


def _normalize_dsl_wrapper(query: dict) -> dict:
    items = [_normalize_dsl_item(item) for item in query['dsl_list']]
    rest = {key: value for key, value in query.items() if key != 'dsl_list'}
    result = _normalize_generic(rest)
    result['dsl_list'] = [item for item in items if not _is_empty_noise(item)]
    return dict(sorted(result.items()))


def _normalize_body_wrapper(query: dict) -> dict:
    rest = {key: value for key, value in query.items() if key != 'body'}
    result = _normalize_generic(rest)
    result['body'] = normalize_dqe_query(query['body'])
    return dict(sorted(result.items()))


def normalize_dqe_query(query: dict) -> dict:
    """Normalize a single DQE query item or a wrapper containing dsl_list."""
    if not isinstance(query, dict):
        raise TypeError('DQE query must be a dict')
    if isinstance(query.get('dsl_list'), list):
        return _normalize_dsl_wrapper(query)
    body = query.get('body')
    if isinstance(body, dict) and 'dsl_list' in body:
        return _normalize_body_wrapper(query)
    return _normalize_dsl_item(query)


def _scalars_equal(left: Any, right: Any) -> bool:
    if isinstance(left, bool) != isinstance(right, bool):
        return False
    return left == right


def _diff_canonical(expected: Any, actual: Any, path: str = '') -> list[dict]:
    if isinstance(expected, dict) and isinstance(actual, dict):
        diffs: list[dict] = []
        for key in sorted(set(expected) | set(actual)):
            child_path = f'{path}/{key}'
            if key not in actual:
                diffs.append({'path': child_path, 'kind': 'missing', 'expected': expected[key], 'actual': None})
            elif key not in expected:
                diffs.append({'path': child_path, 'kind': 'extra', 'expected': None, 'actual': actual[key]})
            else:
                diffs.extend(_diff_canonical(expected[key], actual[key], child_path))
        return diffs
    if isinstance(expected, list) and isinstance(actual, list):
        return _diff_lists(expected, actual, path)
    if _scalars_equal(expected, actual):
        return []
    return [{'path': path or '/', 'kind': 'changed', 'expected': expected, 'actual': actual}]


def _diff_lists(expected: list, actual: list, path: str) -> list[dict]:
    diffs: list[dict] = []
    for index in range(max(len(expected), len(actual))):
        child_path = f'{path}/{index}'
        if index >= len(actual):
            diffs.append({'path': child_path, 'kind': 'missing', 'expected': expected[index], 'actual': None})
        elif index >= len(expected):
            diffs.append({'path': child_path, 'kind': 'extra', 'expected': None, 'actual': actual[index]})
        else:
            diffs.extend(_diff_canonical(expected[index], actual[index], child_path))
    return diffs


def compare_dqe_equivalence(expected: dict, actual: dict) -> dict:
    """Compare two DQE queries after canonical normalization."""
    expected_canonical = normalize_dqe_query(expected)
    actual_canonical = normalize_dqe_query(actual)
    diffs = _diff_canonical(expected_canonical, actual_canonical)
    return {
        'equivalent': len(diffs) == 0,
        'diffs': diffs,
        'expectedCanonical': expected_canonical,
        'actualCanonical': actual_canonical,
    }


def _flatten_fields(fields_obj: Any) -> dict[str, dict]:
    if not isinstance(fields_obj, dict):
        return {}
    if _is_grouped_fields(fields_obj):
        flat: dict[str, dict] = {}
        for role_key, role_name in (('dimensions', 'dimension'), ('measures', 'measure')):
            group = fields_obj.get(role_key)
            if isinstance(group, dict):
                for field_id, definition in group.items():
                    if isinstance(definition, dict):
                        flat[field_id] = {'role': role_name, **definition}
        return flat
    return {fid: fdef for fid, fdef in fields_obj.items() if isinstance(fdef, dict)}


def _is_grouped_fields(fields_obj: dict) -> bool:
    if not fields_obj:
        return False
    if not set(fields_obj).issubset({'dimensions', 'measures'}):
        return False
    return all(isinstance(val, dict) and 'type' not in val for val in fields_obj.values())


def _merge_explicit_evidence(
    rows_by_source: dict[str, list[dict]],
    evidence_rows: dict[str, list[dict]] | None,
) -> None:
    if not isinstance(evidence_rows, dict):
        return
    for source_id, rows in evidence_rows.items():
        if isinstance(rows, list):
            rows_by_source[source_id] = [row for row in rows if isinstance(row, dict)]


def _collect_evidence(
    document: dict,
    evidence_rows: dict[str, list[dict]] | None,
) -> tuple[dict[str, list[dict]], dict[str, dict[str, dict]]]:
    rows_by_source: dict[str, list[dict]] = {}
    fields_by_source: dict[str, dict[str, dict]] = {}
    data_sources = document.get('dataSources') if isinstance(document, dict) else None
    if isinstance(data_sources, dict):
        for source_id, ds in data_sources.items():
            if not isinstance(ds, dict):
                continue
            fields_by_source[source_id] = _flatten_fields(ds.get('fields'))
            extracted = _extract_source_rows(ds.get('source'))
            if extracted:
                rows_by_source[source_id] = extracted
    _merge_explicit_evidence(rows_by_source, evidence_rows)
    return rows_by_source, fields_by_source


def _dict_rows(items: Any) -> list[dict]:
    if not isinstance(items, list):
        return []
    return [row for row in items if isinstance(row, dict)]


def _extract_source_rows(source: Any) -> list[dict]:
    if not isinstance(source, dict):
        return []
    source_type = source.get('type')
    if source_type == 'inline':
        return _dict_rows(source.get('rows'))
    if source_type == 'query':
        initial = source.get('initial')
        if isinstance(initial, dict):
            return _dict_rows(initial.get('rows'))
        return _dict_rows(initial)
    return []


def _parse_numeric_cell(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, str):
        text = value.strip().replace(',', '').rstrip('%％').strip()
        try:
            parsed = float(text)
            return parsed if math.isfinite(parsed) else None
        except ValueError:
            return None
    return None


def _unit_is_percent(unit: str) -> bool:
    return '%' in unit or '％' in unit or unit in {'百分点', 'pp', 'P'}


def _field_has_percent_semantics(field_id: str, field_def: dict) -> bool:
    if _unit_is_percent(str(field_def.get('unit') or '')):
        return True
    default_format = field_def.get('defaultFormat')
    if isinstance(default_format, str) and default_format.startswith(_PERCENT_FORMAT_PREFIXES):
        return True
    if field_def.get('scale') == 'percent':
        return True
    names = (field_id, str(field_def.get('label') or ''), str(field_def.get('queryField') or ''))
    return any(_name_hints_percent(name) for name in names)


def _name_hints_percent(name: str) -> bool:
    lowered = name.lower()
    return any(hint in lowered for hint in _PERCENT_NAME_HINTS)


def _has_percentage_evidence(
    document: dict,
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
    scoped_sources: list[str] | None = None,
) -> bool:
    source_ids = scoped_sources or list(set(rows_by_source) | set(fields_by_source))
    for source_id in source_ids:
        for field_id, field_def in fields_by_source.get(source_id, {}).items():
            if _field_has_percent_semantics(field_id, field_def):
                return True
        if _compute_has_ratio(document, source_id):
            return True
        if _rows_hint_percent(rows_by_source.get(source_id, [])):
            return True
    return False


def _compute_has_ratio(document: dict, source_id: str) -> bool:
    data_sources = document.get('dataSources') if isinstance(document, dict) else None
    ds = data_sources.get(source_id) if isinstance(data_sources, dict) else None
    compute = ds.get('compute') if isinstance(ds, dict) else None
    if not isinstance(compute, list):
        return False
    return any(isinstance(step, dict) and step.get('type') == 'ratio' for step in compute)


def _rows_hint_percent(rows: list[dict]) -> bool:
    for row in rows:
        for col, value in row.items():
            if isinstance(col, str) and _name_hints_percent(col):
                return True
            if isinstance(value, str) and value.strip().endswith(('%', '％')):
                return True
    return False


def _iter_components(document: dict):
    sections = document.get('sections') if isinstance(document, dict) else None
    if not isinstance(sections, list):
        return
    for section_idx, section in enumerate(sections):
        if not isinstance(section, dict):
            continue
        components = section.get('components')
        if not isinstance(components, list):
            continue
        yield from _walk_component_list(components, f'/sections/{section_idx}/components')


def _walk_component_list(components: list, base_path: str):
    for comp_idx, component in enumerate(components):
        if not isinstance(component, dict):
            continue
        path = f'{base_path}/{comp_idx}'
        yield path, component
        props = component.get('props')
        if not isinstance(props, dict):
            continue
        comp_type = component.get('type')
        if comp_type == 'compositeCard' and isinstance(props.get('components'), list):
            yield from _walk_component_list(props['components'], f'{path}/props/components')
        elif comp_type == 'tabContainer' and isinstance(props.get('tabs'), list):
            yield from _walk_tabs(props['tabs'], f'{path}/props/tabs')


def _walk_tabs(tabs: list, base_path: str):
    for tab_idx, tab in enumerate(tabs):
        if not isinstance(tab, dict):
            continue
        if isinstance(tab.get('components'), list):
            yield from _walk_component_list(tab['components'], f'{base_path}/{tab_idx}/components')
        elif isinstance(tab.get('component'), dict):
            yield from _walk_component_list([tab['component']], f'{base_path}/{tab_idx}/component')


def _extract_body_texts(body: Any) -> list[str]:
    if isinstance(body, str) and body.strip():
        return [body]
    if isinstance(body, dict) and isinstance(body.get('parts'), list):
        return [part for part in body['parts'] if isinstance(part, str) and part.strip()]
    return []


def _extract_parts_texts(parts: Any) -> list[str]:
    if not isinstance(parts, list):
        return []
    texts: list[str] = []
    for item in parts:
        text = item.get('text') if isinstance(item, dict) else None
        if isinstance(text, str) and text.strip():
            texts.append(text)
    return texts


def _extract_prose_texts(component: dict) -> list[str]:
    props = component.get('props')
    if not isinstance(props, dict):
        return []
    comp_type = component.get('type')
    if comp_type == 'aiSummary':
        body = props.get('body')
        return [body] if isinstance(body, str) and body.strip() else []
    if comp_type != 'text':
        return []
    return [*_extract_body_texts(props.get('body')), *_extract_parts_texts(props.get('parts'))]


def _extract_numeric_claims(text: str) -> list[dict]:
    plain = _HTML_TAG_RE.sub(' ', text)
    masked = plain
    for pattern in _MASK_PATTERNS:
        masked = pattern.sub(lambda m: ' ' * len(m.group(0)), masked)
    claims: list[dict] = []
    for match in _NUMBER_CLAIM_RE.finditer(masked):
        num_str, unit = match.group(1), match.group(2)
        value = float(num_str.replace(',', ''))
        decimals = len(num_str.split('.')[1]) if '.' in num_str else 0
        prefix = masked[max(0, match.start() - 12):match.start()]
        claims.append({
            'raw': match.group(0).strip(),
            'value': value,
            'unit': unit,
            'decimals': decimals,
            'explicitNegative': num_str.startswith('-'),
            'negativeContext': bool(_NEGATIVE_CONTEXT_RE.search(prefix)),
        })
    return claims


def _collect_numeric_pool(
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
    scoped_sources: list[str] | None,
) -> tuple[list[float], dict[str, list[float]]]:
    source_ids = scoped_sources or list(rows_by_source)
    all_values: list[float] = []
    unit_values: dict[str, list[float]] = {}
    for source_id in source_ids:
        fields = fields_by_source.get(source_id, {})
        unit_by_col = _column_units(fields)
        for row in rows_by_source.get(source_id, []):
            for col, raw_val in row.items():
                num = _parse_numeric_cell(raw_val)
                if num is None:
                    continue
                all_values.append(num)
                col_unit = unit_by_col.get(col)
                if col_unit:
                    unit_values.setdefault(col_unit, []).append(num)
    return all_values, unit_values


def _column_units(fields: dict[str, dict]) -> dict[str, str]:
    mapping: dict[str, str] = {}
    for field_id, fdef in fields.items():
        unit = fdef.get('unit')
        if not isinstance(unit, str) or not unit.strip():
            continue
        mapping[field_id] = unit.strip()
        query_field = fdef.get('queryField')
        if isinstance(query_field, str) and query_field.strip():
            mapping[query_field.strip()] = unit.strip()
    return mapping


def _matches_value(target: float, tolerance: float, candidates: list[float], allow_negated: bool) -> bool:
    for value in candidates:
        if abs(value - target) <= tolerance:
            return True
        if allow_negated and abs(value + target) <= tolerance:
            return True
    return False


def _matches_declared_unit_value(
    value: float,
    unit: str,
    decimals: int,
    unit_values: dict[str, list[float]],
    allow_neg: bool,
) -> bool:
    unscaled_tol = max(0.5 * (10 ** (-decimals)) * 1.05, 1e-6)
    unit_lower = unit.lower()
    for declared_unit, nums in unit_values.items():
        if unit_lower in declared_unit.lower() and _matches_value(value, unscaled_tol, nums, allow_neg):
            return True
    return False


def _is_claim_grounded(
    claim: dict,
    all_values: list[float],
    unit_values: dict[str, list[float]],
) -> bool:
    if not all_values:
        return False
    value, unit, decimals = claim['value'], claim['unit'], claim['decimals']
    allow_neg = not claim['explicitNegative'] and claim['negativeContext']
    if unit in {'%', '％'}:
        tol = max(0.5 * (10 ** (-decimals)) * 1.05, 1e-6)
        return _matches_value(value, tol, all_values, allow_neg) or _matches_value(
            value / 100.0, tol / 100.0, all_values, allow_neg
        )
    scale = _SCALE_UNITS.get(unit.lower(), 1.0) if isinstance(unit, str) else 1.0
    tol = max(0.5 * (10 ** (-decimals)) * scale * 1.05, 1e-6)
    if _matches_value(value * scale, tol, all_values, allow_neg):
        return True
    if isinstance(unit, str) and scale > 1.0:
        return _matches_declared_unit_value(value, unit, decimals, unit_values, allow_neg)
    return False


def _scoped_sources_for_component(component: dict, rows_by_source: dict[str, list[dict]]) -> list[str] | None:
    if component.get('type') != 'aiSummary':
        return None
    related = component.get('props', {}).get('relatedDataSources')
    if not isinstance(related, list):
        return None
    available = [sid for sid in related if isinstance(sid, str) and sid in rows_by_source]
    return available or None


def verify_report_numbers(
    document: dict,
    evidence_rows: dict[str, list[dict]] | None = None,
    *,
    allow_derived_percentages: bool = False,
) -> dict:
    """Verify numeric claims in text and static aiSummary components against evidence rows."""
    rows_by_source, fields_by_source = _collect_evidence(document, evidence_rows)
    issues: list[dict] = []
    checked_claims = 0
    for path, component in _iter_components(document):
        texts = _extract_prose_texts(component)
        if not texts:
            continue
        scoped = _scoped_sources_for_component(component, rows_by_source)
        all_values, unit_values = _collect_numeric_pool(rows_by_source, fields_by_source, scoped)
        has_percent = _has_percentage_evidence(document, rows_by_source, fields_by_source, scoped)
        comp_id = str(component.get('id') or '')
        for text in texts:
            for claim in _extract_numeric_claims(text):
                checked_claims += 1
                finding = _check_single_claim(
                    claim, path, comp_id, all_values, unit_values, has_percent, allow_derived_percentages
                )
                if finding is not None:
                    issues.append(finding)
    return {'status': 'fail' if issues else 'pass', 'issues': issues, 'checkedClaims': checked_claims}


def _check_single_claim(
    claim: dict,
    path: str,
    component_id: str,
    all_values: list[float],
    unit_values: dict[str, list[float]],
    has_percent_evidence: bool,
    allow_derived_percentages: bool,
) -> dict | None:
    is_percent = claim['unit'] in {'%', '％'}
    if is_percent and not has_percent_evidence:
        if allow_derived_percentages:
            return None
        return {
            'code': 'UNAPPROVED_DERIVED_PERCENTAGE',
            'path': path,
            'componentId': component_id,
            'claim': claim['raw'],
            'message': f"Unapproved derived percentage '{claim['raw']}' without percentage evidence field.",
        }
    if not _is_claim_grounded(claim, all_values, unit_values):
        return {
            'code': 'REPORT_NUMBER_UNGROUNDED',
            'path': path,
            'componentId': component_id,
            'claim': claim['raw'],
            'message': f"Numeric claim '{claim['raw']}' could not be grounded in evidence rows.",
        }
    return None


def _resolve_field_ref(binding: Any, default_slot: str = 'main') -> tuple[str, str] | None:
    if isinstance(binding, str) and binding.strip():
        return default_slot, binding.strip()
    if isinstance(binding, dict):
        field = binding.get('field')
        if isinstance(field, str) and field.strip():
            slot = binding.get('data') if isinstance(binding.get('data'), str) else default_slot
            return slot, field.strip()
    return None


def _extract_field_numbers(
    rows: list[dict],
    field_id: str,
    field_def: dict | None,
) -> list[float]:
    candidate_keys = [field_id]
    if isinstance(field_def, dict):
        qfield = field_def.get('queryField')
        if isinstance(qfield, str) and qfield and qfield not in candidate_keys:
            candidate_keys.append(qfield)
    values: list[float] = []
    for row in rows:
        for key in candidate_keys:
            if key in row:
                parsed = _parse_numeric_cell(row[key])
                if parsed is not None:
                    values.append(parsed)
                break
    return values


def _has_dual_axis_split(props: dict) -> bool:
    if props.get('dualAxis') is True:
        return True
    echarts = props.get('echartsOption')
    if isinstance(echarts, dict) and isinstance(echarts.get('yAxis'), list) and len(echarts['yAxis']) >= 2:
        return True
    return False


def _group_series_by_axis(props: dict) -> dict[str, list[dict]]:
    series_list = props.get('series')
    if not isinstance(series_list, list):
        return {}
    field_series = [item for item in series_list if isinstance(item, dict) and 'field' in item]
    if len(field_series) < 2:
        return {}
    has_explicit_axis = any('axis' in item or 'yAxisIndex' in item for item in field_series)
    if not has_explicit_axis and _has_dual_axis_split(props):
        return {}
    groups: dict[str, list[dict]] = {}
    for item in field_series:
        axis_key = str(item.get('axis', item.get('yAxisIndex', 'primary')))
        groups.setdefault(axis_key, []).append(item)
    return groups


def _series_max_scales(
    group: list[dict],
    data_slots: dict,
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
) -> list[tuple[str, float]]:
    scales: list[tuple[str, float]] = []
    for item in group:
        ref = _resolve_field_ref(item.get('field'))
        if ref is None:
            continue
        source_id = data_slots.get(ref[0])
        if not isinstance(source_id, str):
            continue
        nums = _extract_field_numbers(
            rows_by_source.get(source_id, []),
            ref[1],
            fields_by_source.get(source_id, {}).get(ref[1]),
        )
        max_abs = max((abs(num) for num in nums), default=0.0)
        if max_abs > 0.0:
            scales.append((ref[1], max_abs))
    return scales


def _check_series_scale_disparity(
    path: str,
    component: dict,
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
) -> list[dict]:
    props = component.get('props')
    data_slots = component.get('data') if isinstance(component.get('data'), dict) else {}
    if not isinstance(props, dict):
        return []
    gaps: list[dict] = []
    for axis_key, group in _group_series_by_axis(props).items():
        if len(group) < 2:
            continue
        scales = _series_max_scales(group, data_slots, rows_by_source, fields_by_source)
        if len(scales) < 2:
            continue
        min_item = min(scales, key=lambda pair: pair[1])
        max_item = max(scales, key=lambda pair: pair[1])
        ratio = max_item[1] / min_item[1]
        if ratio >= _SCALE_DISPARITY_RATIO:
            gaps.append({
                'code': 'SERIES_SCALE_DISPARITY',
                'path': path,
                'componentId': str(component.get('id') or ''),
                'axis': axis_key,
                'ratio': round(ratio, 2),
                'largestSeries': {'field': max_item[0], 'maxAbs': max_item[1]},
                'smallestSeries': {'field': min_item[0], 'maxAbs': min_item[1]},
                'message': f"Series '{max_item[0]}' and '{min_item[0]}' differ in scale by {ratio:.2f}x on axis '{axis_key}'.",
            })
    return gaps


def _check_pie_negative_gap(
    path: str,
    comp_id: str,
    props: dict,
    data_slots: dict,
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
) -> dict | None:
    ref = _resolve_field_ref(props.get('valueField'))
    if ref is None:
        return None
    val_source = data_slots.get(ref[0])
    if not isinstance(val_source, str):
        return None
    nums = _extract_field_numbers(
        rows_by_source.get(val_source, []),
        ref[1],
        fields_by_source.get(val_source, {}).get(ref[1]),
    )
    if not any(num < 0 for num in nums):
        return None
    return {
        'code': 'PIE_DATA_MISMATCH',
        'path': path,
        'componentId': comp_id,
        'reason': 'negative_value',
        'field': ref[1],
        'message': f"pieChart valueField '{ref[1]}' contains negative values.",
    }


def _check_pie_data_mismatch(
    path: str,
    component: dict,
    rows_by_source: dict[str, list[dict]],
    fields_by_source: dict[str, dict[str, dict]],
) -> list[dict]:
    props = component.get('props')
    data_slots = component.get('data') if isinstance(component.get('data'), dict) else {}
    if not isinstance(props, dict):
        return []
    comp_id = str(component.get('id') or '')
    gaps: list[dict] = []
    source_id = data_slots.get('main')
    rows = rows_by_source.get(source_id, []) if isinstance(source_id, str) else []
    if len(rows) > _MAX_PIE_CATEGORIES:
        gaps.append({
            'code': 'PIE_DATA_MISMATCH',
            'path': path,
            'componentId': comp_id,
            'reason': 'too_many_categories',
            'categoryCount': len(rows),
            'maxCategories': _MAX_PIE_CATEGORIES,
            'message': f'pieChart has {len(rows)} category rows, exceeding maximum {_MAX_PIE_CATEGORIES}.',
        })
    neg_gap = _check_pie_negative_gap(path, comp_id, props, data_slots, rows_by_source, fields_by_source)
    if neg_gap is not None:
        gaps.append(neg_gap)
    return gaps


def _money_format_conflict(currency: Any, fmt: str) -> str | None:
    if fmt.startswith(_PERCENT_FORMAT_PREFIXES):
        return 'money_field_bound_to_percent_format'
    if currency == 'CNY' and fmt.startswith('usd'):
        return 'cny_field_bound_to_usd_format'
    if currency == 'USD' and fmt.startswith('cny'):
        return 'usd_field_bound_to_cny_format'
    return None


def _format_conflict_reason(field_def: dict, fmt: str) -> str | None:
    field_type = field_def.get('type')
    if field_type == 'money':
        return _money_format_conflict(field_def.get('currency'), fmt)
    unit = str(field_def.get('unit') or '')
    if ('%' in unit or '％' in unit) and fmt.startswith(_CURRENCY_FORMAT_PREFIXES):
        return 'percent_unit_field_bound_to_currency_format'
    if field_type in {'string', 'boolean', 'date', 'datetime'} and fmt.startswith(_NUMERIC_FORMAT_PREFIXES):
        return f'{field_type}_field_bound_to_numeric_format'
    return None


def _iter_formatted_bindings(node: Any, path: str):
    if isinstance(node, dict):
        field = node.get('field')
        fmt = node.get('format')
        if isinstance(field, str) and isinstance(fmt, str):
            slot = node.get('data') if isinstance(node.get('data'), str) else 'main'
            yield path, slot, field, fmt
        for key, value in node.items():
            if isinstance(value, (dict, list)):
                yield from _iter_formatted_bindings(value, f'{path}/{key}')
    elif isinstance(node, list):
        for index, item in enumerate(node):
            if isinstance(item, (dict, list)):
                yield from _iter_formatted_bindings(item, f'{path}/{index}')


def _check_default_format_conflicts(fields_by_source: dict[str, dict[str, dict]]) -> list[dict]:
    gaps: list[dict] = []
    for source_id, fields in fields_by_source.items():
        for field_id, fdef in fields.items():
            default_fmt = fdef.get('defaultFormat')
            if not isinstance(default_fmt, str):
                continue
            reason = _format_conflict_reason(fdef, default_fmt)
            if reason is not None:
                gaps.append({
                    'code': 'FIELD_FORMAT_CONFLICT',
                    'path': f'/dataSources/{source_id}/fields/{field_id}',
                    'source': source_id,
                    'field': field_id,
                    'fieldType': fdef.get('type'),
                    'format': default_fmt,
                    'reason': reason,
                    'message': f"Field '{field_id}' ({fdef.get('type')}) conflicts with defaultFormat '{default_fmt}'.",
                })
    return gaps


def _check_component_format_conflicts(
    path: str,
    component: dict,
    fields_by_source: dict[str, dict[str, dict]],
) -> list[dict]:
    props = component.get('props')
    data_slots = component.get('data') if isinstance(component.get('data'), dict) else {}
    if not isinstance(props, dict) or not data_slots:
        return []
    gaps: list[dict] = []
    comp_id = str(component.get('id') or '')
    for binding_path, slot, field_id, fmt in _iter_formatted_bindings(props, f'{path}/props'):
        source_id = data_slots.get(slot)
        if not isinstance(source_id, str):
            continue
        fdef = fields_by_source.get(source_id, {}).get(field_id)
        if not isinstance(fdef, dict):
            continue
        reason = _format_conflict_reason(fdef, fmt)
        if reason is not None:
            gaps.append({
                'code': 'FIELD_FORMAT_CONFLICT',
                'path': binding_path,
                'componentId': comp_id,
                'source': source_id,
                'field': field_id,
                'fieldType': fdef.get('type'),
                'format': fmt,
                'reason': reason,
                'message': f"Field '{field_id}' ({fdef.get('type')}) conflicts with bound format '{fmt}'.",
            })
    return gaps


def _check_empty_sections(document: dict) -> list[dict]:
    sections = document.get('sections') if isinstance(document, dict) else None
    if not isinstance(sections, list):
        return []
    gaps: list[dict] = []
    for index, section in enumerate(sections):
        if not isinstance(section, dict):
            continue
        components = section.get('components')
        if not isinstance(components, list) or len(components) == 0:
            gaps.append({
                'code': 'EMPTY_SECTION_GAP',
                'path': f'/sections/{index}',
                'sectionId': str(section.get('id') or ''),
                'message': f"Section '{section.get('id') or index}' has no components.",
            })
    return gaps


_LAYOUT_FORBIDDEN_COMPONENTS: dict[str, frozenset[str]] = {
    'dashboard': frozenset({'aiSummary'}),
    'report': frozenset({'iocHeader'}),
}


def _check_layout_component_compatibility(document: dict) -> list[dict]:
    layout = document.get('layout') if isinstance(document, dict) else None
    forbidden = _LAYOUT_FORBIDDEN_COMPONENTS.get(str(layout or ''))
    if not forbidden:
        return []
    gaps: list[dict] = []
    for path, component in _iter_components(document):
        comp_type = component.get('type')
        if comp_type in forbidden:
            gaps.append({
                'code': 'LAYOUT_COMPONENT_MISMATCH',
                'path': path,
                'componentId': str(component.get('id') or ''),
                'layout': layout,
                'componentType': comp_type,
                'message': f"Component '{comp_type}' is not allowed in '{layout}' layout.",
            })
    return gaps


def inspect_component_presentation(
    document: dict,
    evidence_rows: dict[str, list[dict]] | None = None,
) -> dict:
    """Inspect multi-series scale disparity, chart/data mismatches, empty sections, layout rules, and format conflicts."""
    rows_by_source, fields_by_source = _collect_evidence(document, evidence_rows)
    gaps: list[dict] = []
    gaps.extend(_check_empty_sections(document))
    gaps.extend(_check_layout_component_compatibility(document))
    gaps.extend(_check_default_format_conflicts(fields_by_source))
    for path, component in _iter_components(document):
        comp_type = component.get('type')
        if comp_type in _MULTI_SERIES_CHARTS:
            gaps.extend(_check_series_scale_disparity(path, component, rows_by_source, fields_by_source))
        elif comp_type == 'pieChart':
            gaps.extend(_check_pie_data_mismatch(path, component, rows_by_source, fields_by_source))
        gaps.extend(_check_component_format_conflicts(path, component, fields_by_source))
    return {'status': 'gap' if gaps else 'pass', 'gaps': gaps}


def evaluate_stage6_quality(
    document: dict,
    evidence_rows: dict[str, list[dict]] | None = None,
    *,
    allow_derived_percentages: bool = False,
) -> dict:
    """Run Stage 6 deterministic quality checks combining number verification and presentation rules."""
    number_check = verify_report_numbers(
        document,
        evidence_rows,
        allow_derived_percentages=allow_derived_percentages,
    )
    presentation_check = inspect_component_presentation(document, evidence_rows)
    gaps = [*number_check['issues'], *presentation_check['gaps']]
    return {
        'status': 'gap' if gaps else 'ok',
        'gaps': gaps,
        'numberCheck': number_check,
        'presentationCheck': presentation_check,
    }
