"""Closed-whitelist deterministic attribution and statistical operators for authoring time.

All operators follow CONTEXT.md invariants:
- Fluctuation Fact is computed directly from finite numbers and cannot be overwritten by hypotheses.
- Dimension Contribution is scoped to a single dimension, reconciles against total delta, and is
  never summable across parallel dimensions.
- Folding already-returned rows requires declared additivity in {'可加', '半可加'}.
- Attribution Drill stopping enforces platform hard limits ahead of optional Metric Attribution
  Definition business rules, explicitly marking generic degradation when no definition exists.
"""
from __future__ import annotations

import math
from typing import Any, Callable

ATTRIBUTION_OPERATORS: tuple[str, ...] = (
    'fluctuation_fact',
    'dimension_contribution',
    'structure_shift',
    'attribution_stop',
)

FOLDABLE_ADDITIVITY: frozenset[str] = frozenset({'可加', '半可加'})


def _rejected(code: str, message: str, **extra: Any) -> dict[str, Any]:
    result: dict[str, Any] = {'status': 'rejected', 'code': code, 'message': message}
    result.update(extra)
    return result


def _parse_finite_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    numeric = float(value)
    return numeric if math.isfinite(numeric) else None


def _round_value(value: float, precision: int) -> float:
    rounded = round(value, precision)
    return 0.0 if rounded == 0.0 else rounded


def _direction(delta: float) -> str:
    if delta > 0.0:
        return 'up'
    if delta < 0.0:
        return 'down'
    return 'flat'


def _is_valid_precision(precision: Any) -> bool:
    return not isinstance(precision, bool) and isinstance(precision, int) and precision >= 0


def _is_valid_top_k(top_k: Any) -> bool:
    return not isinstance(top_k, bool) and isinstance(top_k, int) and top_k >= 1


def _check_foldable_additivity(
    additivity: str | None,
    *,
    operator: str,
    metric_name: str,
    dimension_field: str,
) -> dict[str, Any] | None:
    if additivity in FOLDABLE_ADDITIVITY:
        return None
    return _rejected(
        'NON_ADDITIVE_METRIC_FOLD_FORBIDDEN',
        '仅可加或半可加指标允许在非时间维度上折叠求和；不可加或缺少可加性声明的指标须在目标粒度重新查询。',
        operator=operator,
        metricName=metric_name,
        dimensionField=dimension_field,
        additivity=additivity,
    )


def _extract_row_entry(
    row: Any,
    *,
    row_index: int,
    dimension_field: str,
    current_field: str,
    baseline_field: str,
    operator: str,
) -> tuple[tuple[str, float, float] | None, dict[str, Any] | None]:
    if not isinstance(row, dict):
        return None, _rejected('INVALID_ROW', '输入行必须为字典对象。', operator=operator, rowIndex=row_index)
    raw_member = row.get(dimension_field)
    if raw_member is None or isinstance(raw_member, (dict, list, tuple, set)):
        return None, _rejected(
            'INVALID_DIMENSION_VALUE',
            f'第 {row_index} 行维度字段 {dimension_field!r} 缺失或非标量值。',
            operator=operator,
            rowIndex=row_index,
            dimensionField=dimension_field,
        )
    current = _parse_finite_number(row.get(current_field))
    baseline = _parse_finite_number(row.get(baseline_field))
    if current is None or baseline is None:
        return None, _rejected(
            'INVALID_NUMERIC_VALUE',
            f'第 {row_index} 行度量字段存在非有限或非数值输入。',
            operator=operator,
            rowIndex=row_index,
        )
    return (str(raw_member), current, baseline), None


def _aggregate_dimension_rows(
    rows: Any,
    *,
    dimension_field: str,
    current_field: str,
    baseline_field: str,
    operator: str,
    reject_negative: bool = False,
) -> tuple[list[tuple[str, float, float]] | None, dict[str, Any] | None]:
    if not isinstance(rows, list):
        return None, _rejected('INVALID_ROWS', 'rows 必须为列表。', operator=operator)
    buckets: dict[str, tuple[list[float], list[float]]] = {}
    for index, row in enumerate(rows):
        entry, error = _extract_row_entry(
            row,
            row_index=index,
            dimension_field=dimension_field,
            current_field=current_field,
            baseline_field=baseline_field,
            operator=operator,
        )
        if error is not None or entry is None:
            return None, error
        member, current, baseline = entry
        if reject_negative and (current < 0.0 or baseline < 0.0):
            return None, _rejected(
                'NEGATIVE_VALUE_FOR_SHARE',
                '当期或基期存在负值，结构占比无意义，已拒绝计算。',
                operator=operator,
                rowIndex=index,
                member=member,
            )
        cur_list, base_list = buckets.setdefault(member, ([], []))
        cur_list.append(current)
        base_list.append(baseline)
    aggregated = [(member, math.fsum(cur_list), math.fsum(base_list)) for member, (cur_list, base_list) in buckets.items()]
    return aggregated, None


def compute_fluctuation_fact(
    *,
    metric_name: str,
    current_value: float,
    baseline_value: float,
    unit: str | None = None,
    baseline_label: str = '比较基线',
    precision: int = 4,
) -> dict[str, Any]:
    """Compute an immutable Fluctuation Fact from finite current and baseline values."""
    if not isinstance(metric_name, str) or not metric_name.strip():
        return _rejected('INVALID_METRIC_NAME', 'metric_name 必须为非空字符串。', operator='fluctuation_fact')
    if not _is_valid_precision(precision):
        return _rejected('INVALID_PRECISION', 'precision 必须为非负整数。', operator='fluctuation_fact')
    current = _parse_finite_number(current_value)
    baseline = _parse_finite_number(baseline_value)
    if current is None or baseline is None:
        invalid_fields = [name for name, parsed in (('current_value', current), ('baseline_value', baseline)) if parsed is None]
        return _rejected(
            'INVALID_NUMERIC_VALUE',
            '波动事实计算仅接受有限数值，已拒绝 NaN/Inf 或非数值输入。',
            operator='fluctuation_fact',
            metricName=metric_name,
            invalidFields=invalid_fields,
        )
    raw_delta = current - baseline
    if baseline == 0.0:
        delta_rate: float | None = None
        rate_undefined_reason: str | None = 'BASELINE_ZERO'
    else:
        delta_rate = _round_value(raw_delta / abs(baseline), precision)
        rate_undefined_reason = None
    return {
        'status': 'ok',
        'operator': 'fluctuation_fact',
        'evidenceTier': 'fluctuation_fact',
        'overridableByHypothesis': False,
        'metricName': metric_name,
        'unit': unit,
        'baselineLabel': baseline_label,
        'currentValue': _round_value(current, precision),
        'baselineValue': _round_value(baseline, precision),
        'delta': _round_value(raw_delta, precision),
        'deltaRate': delta_rate,
        'rateUndefinedReason': rate_undefined_reason,
        'direction': _direction(raw_delta),
    }


def _format_contribution_member(
    member: str,
    cur: float,
    base: float,
    delta: float,
    *,
    total_delta: float,
    precision: int,
) -> dict[str, Any]:
    rate = None if total_delta == 0.0 else _round_value(delta / total_delta, precision)
    return {
        'member': member,
        'currentValue': _round_value(cur, precision),
        'baselineValue': _round_value(base, precision),
        'delta': _round_value(delta, precision),
        'contributionRate': rate,
        'direction': _direction(delta),
    }


def _summarize_contributions(
    aggregated: list[tuple[str, float, float]],
    *,
    top_k: int,
    tolerance: float,
    precision: int,
) -> dict[str, Any]:
    total_current = math.fsum(cur for _, cur, _ in aggregated)
    total_baseline = math.fsum(base for _, _, base in aggregated)
    total_delta = total_current - total_baseline
    raw_members = [(member, cur, base, cur - base) for member, cur, base in aggregated]
    sum_member_delta = math.fsum(delta for _, _, _, delta in raw_members)
    residual = sum_member_delta - total_delta
    raw_members.sort(key=lambda item: (-abs(item[3]), item[0]))
    shown = [
        _format_contribution_member(member, cur, base, delta, total_delta=total_delta, precision=precision)
        for member, cur, base, delta in raw_members[:top_k]
    ]
    return {
        'totalCurrent': _round_value(total_current, precision),
        'totalBaseline': _round_value(total_baseline, precision),
        'totalDelta': _round_value(total_delta, precision),
        'totalMemberCount': len(raw_members),
        'shownMemberCount': len(shown),
        'truncated': len(raw_members) > len(shown),
        'members': shown,
        'reconciliation': {
            'sumMemberDelta': _round_value(sum_member_delta, precision),
            'totalDelta': _round_value(total_delta, precision),
            'residual': _round_value(residual, precision),
            'tolerance': tolerance,
            'reconciled': abs(residual) <= tolerance,
        },
    }


def compute_dimension_contribution(
    rows: list[dict[str, Any]],
    *,
    metric_name: str,
    dimension_field: str,
    current_field: str,
    baseline_field: str,
    additivity: str | None,
    top_k: int = 10,
    tolerance: float = 1e-6,
    precision: int = 6,
) -> dict[str, Any]:
    """Compute single-dimension contribution and strict reconciliation against total delta."""
    additivity_error = _check_foldable_additivity(
        additivity,
        operator='dimension_contribution',
        metric_name=metric_name,
        dimension_field=dimension_field,
    )
    if additivity_error is not None:
        return additivity_error
    parsed_tolerance = _parse_finite_number(tolerance)
    if not _is_valid_top_k(top_k) or not _is_valid_precision(precision) or parsed_tolerance is None or parsed_tolerance < 0.0:
        return _rejected('INVALID_OPERATOR_PARAMETER', 'top_k、precision 或 tolerance 参数无效。', operator='dimension_contribution')
    aggregated, agg_error = _aggregate_dimension_rows(
        rows,
        dimension_field=dimension_field,
        current_field=current_field,
        baseline_field=baseline_field,
        operator='dimension_contribution',
    )
    if agg_error is not None or aggregated is None:
        return agg_error or _rejected('INVALID_ROWS', '输入数据行无效。', operator='dimension_contribution')

    summary = _summarize_contributions(
        aggregated,
        top_k=top_k,
        tolerance=parsed_tolerance,
        precision=precision,
    )
    return {
        'status': 'ok',
        'operator': 'dimension_contribution',
        'evidenceTier': 'analysis_evidence',
        'metricName': metric_name,
        'additivity': additivity,
        'scope': {
            'dimension': dimension_field,
            'crossDimensionSummable': False,
        },
        **summary,
    }


def _score_structure_members(
    aggregated: list[tuple[str, float, float]],
    *,
    total_current: float,
    total_baseline: float,
    top_k: int,
    precision: int,
) -> tuple[list[dict[str, Any]], dict[str, float]]:
    scored = [
        (member, cur, base, cur / total_current, base / total_baseline, (cur / total_current - base / total_baseline) * 100.0)
        for member, cur, base in aggregated
    ]
    scored.sort(key=lambda item: (-abs(item[5]), item[0]))
    top_movers = [
        {
            'member': member,
            'currentValue': _round_value(cur, precision),
            'baselineValue': _round_value(base, precision),
            'currentShare': _round_value(cur_share, precision),
            'baselineShare': _round_value(base_share, precision),
            'shareDeltaPp': _round_value(delta_pp, precision),
            'direction': _direction(delta_pp),
        }
        for member, cur, base, cur_share, base_share, delta_pp in scored[:top_k]
    ]
    reconciliation = {
        'sumCurrentShare': _round_value(math.fsum(item[3] for item in scored), precision),
        'sumBaselineShare': _round_value(math.fsum(item[4] for item in scored), precision),
        'sumShareDeltaPp': _round_value(math.fsum(item[5] for item in scored), precision),
    }
    return top_movers, reconciliation


def compute_structure_shift(
    rows: list[dict[str, Any]],
    *,
    metric_name: str,
    dimension_field: str,
    current_field: str,
    baseline_field: str,
    additivity: str | None,
    top_k: int = 5,
    precision: int = 6,
) -> dict[str, Any]:
    """Compute single-dimension share structure shift in percentage points (pp)."""
    additivity_error = _check_foldable_additivity(
        additivity,
        operator='structure_shift',
        metric_name=metric_name,
        dimension_field=dimension_field,
    )
    if additivity_error is not None:
        return additivity_error
    if not _is_valid_top_k(top_k) or not _is_valid_precision(precision):
        return _rejected('INVALID_OPERATOR_PARAMETER', 'top_k 或 precision 参数无效。', operator='structure_shift')
    aggregated, agg_error = _aggregate_dimension_rows(
        rows,
        dimension_field=dimension_field,
        current_field=current_field,
        baseline_field=baseline_field,
        operator='structure_shift',
        reject_negative=True,
    )
    if agg_error is not None or aggregated is None:
        return agg_error or _rejected('INVALID_ROWS', '输入数据行无效。', operator='structure_shift')

    total_current = math.fsum(cur for _, cur, _ in aggregated)
    total_baseline = math.fsum(base for _, _, base in aggregated)
    if total_current == 0.0 or total_baseline == 0.0:
        return _rejected(
            'ZERO_TOTAL_FOR_SHARE',
            '当期或基期总量为 0，无法计算结构占比变化。',
            operator='structure_shift',
            metricName=metric_name,
            dimensionField=dimension_field,
            totalCurrent=_round_value(total_current, precision),
            totalBaseline=_round_value(total_baseline, precision),
        )

    top_movers, reconciliation = _score_structure_members(
        aggregated,
        total_current=total_current,
        total_baseline=total_baseline,
        top_k=top_k,
        precision=precision,
    )
    return {
        'status': 'ok',
        'operator': 'structure_shift',
        'evidenceTier': 'analysis_evidence',
        'metricName': metric_name,
        'additivity': additivity,
        'scope': {
            'dimension': dimension_field,
            'crossDimensionSummable': False,
        },
        'totalCurrent': _round_value(total_current, precision),
        'totalBaseline': _round_value(total_baseline, precision),
        'totalMemberCount': len(aggregated),
        'shownMemberCount': len(top_movers),
        'truncated': len(aggregated) > len(top_movers),
        'topMovers': top_movers,
        'reconciliation': reconciliation,
    }


def _first_finite_number(mapping: dict[str, Any], keys: tuple[str, ...]) -> float | None:
    for key in keys:
        if key in mapping:
            parsed = _parse_finite_number(mapping[key])
            if parsed is not None:
                return parsed
    return None


def _evaluate_platform_limits(platform_limits: dict[str, Any], state: dict[str, Any]) -> list[str]:
    reasons: list[str] = []
    if bool(state.get('cancelled')) or bool(platform_limits.get('cancelled')):
        reasons.append('CANCELLED')
    if bool(state.get('permissionDenied')) or bool(platform_limits.get('permissionDenied')):
        reasons.append('PERMISSION_DENIED')
    threshold_checks = (
        ('maxQueries', ('queriesUsed', 'queryCount'), 'MAX_QUERIES_REACHED'),
        ('maxDepth', ('depth', 'currentDepth'), 'MAX_DEPTH_REACHED'),
        ('maxSeconds', ('elapsedSeconds', 'secondsElapsed'), 'MAX_SECONDS_REACHED'),
        ('maxRows', ('rowsReturned', 'rowCount', 'totalRows'), 'MAX_ROWS_REACHED'),
    )
    for limit_key, state_keys, reason_code in threshold_checks:
        limit_val = _parse_finite_number(platform_limits.get(limit_key))
        current_val = _first_finite_number(state, state_keys)
        if limit_val is not None and current_val is not None and current_val >= limit_val:
            reasons.append(reason_code)
    return reasons


def _check_numeric_rule(
    rule_value: Any,
    state_value: float | None,
    comparator: Callable[[float, float], bool],
) -> bool:
    threshold = _parse_finite_number(rule_value)
    return threshold is not None and state_value is not None and comparator(state_value, threshold)


def _evaluate_metric_rules(metric_rule: dict[str, Any], state: dict[str, Any]) -> list[str]:
    reasons: list[str] = []
    numeric_checks = (
        ('coverageThreshold', ('coverage', 'explainedCoverage'), lambda cur, lim: cur >= lim, 'COVERAGE_THRESHOLD_REACHED'),
        ('minResidualFluctuation', ('residualFluctuation',), lambda cur, lim: abs(cur) <= lim, 'RESIDUAL_FLUCTUATION_BELOW_THRESHOLD'),
        ('minSampleSize', ('sampleSize',), lambda cur, lim: cur < lim, 'SAMPLE_SIZE_BELOW_MINIMUM'),
    )
    for rule_key, state_keys, comparator, reason_code in numeric_checks:
        if _check_numeric_rule(metric_rule.get(rule_key), _first_finite_number(state, state_keys), comparator):
            reasons.append(reason_code)

    allowed_dimensions = metric_rule.get('allowedDimensions')
    next_dimension = state.get('nextDimension')
    if allowed_dimensions is not None and next_dimension is not None and next_dimension not in allowed_dimensions:
        reasons.append('DIMENSION_NOT_ALLOWED')
    if state.get('canImproveEvidenceQuality') is False:
        reasons.append('EVIDENCE_QUALITY_NOT_IMPROVABLE')
    return reasons


def evaluate_attribution_stop(
    *,
    platform_limits: dict[str, Any],
    state: dict[str, Any],
    metric_rule: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Evaluate two-layer Attribution Drill stop rules (platform hard limits take priority)."""
    if not isinstance(platform_limits, dict) or not isinstance(state, dict) or (metric_rule is not None and not isinstance(metric_rule, dict)):
        return _rejected('INVALID_STOP_EVALUATION_INPUT', 'platform_limits、state 必须为字典，metric_rule 必须为字典或 None。', operator='attribution_stop')

    degraded = metric_rule is None
    platform_reasons = _evaluate_platform_limits(platform_limits, state)
    if platform_reasons:
        return {
            'status': 'ok',
            'operator': 'attribution_stop',
            'shouldStop': True,
            'layer': 'platform',
            'reasons': platform_reasons,
            'degradedToGeneric': degraded,
        }

    if metric_rule is not None:
        metric_reasons = _evaluate_metric_rules(metric_rule, state)
        if metric_reasons:
            return {
                'status': 'ok',
                'operator': 'attribution_stop',
                'shouldStop': True,
                'layer': 'metric_rule',
                'reasons': metric_reasons,
                'degradedToGeneric': False,
            }

    return {
        'status': 'ok',
        'operator': 'attribution_stop',
        'shouldStop': False,
        'layer': None,
        'reasons': [],
        'degradedToGeneric': degraded,
    }


_OPERATOR_SPECS: dict[str, tuple[Callable[..., dict[str, Any]], frozenset[str], frozenset[str]]] = {
    'fluctuation_fact': (
        compute_fluctuation_fact,
        frozenset({'metric_name', 'current_value', 'baseline_value'}),
        frozenset({'unit', 'baseline_label', 'precision'}),
    ),
    'dimension_contribution': (
        compute_dimension_contribution,
        frozenset({'rows', 'metric_name', 'dimension_field', 'current_field', 'baseline_field', 'additivity'}),
        frozenset({'top_k', 'tolerance', 'precision'}),
    ),
    'structure_shift': (
        compute_structure_shift,
        frozenset({'rows', 'metric_name', 'dimension_field', 'current_field', 'baseline_field', 'additivity'}),
        frozenset({'top_k', 'precision'}),
    ),
    'attribution_stop': (
        evaluate_attribution_stop,
        frozenset({'platform_limits', 'state'}),
        frozenset({'metric_rule'}),
    ),
}


def run_attribution_operator(operator_name: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Dispatch a closed-whitelist attribution operator; fail-closed on unknown names."""
    if not isinstance(operator_name, str) or operator_name not in _OPERATOR_SPECS:
        return _rejected(
            'UNKNOWN_ATTRIBUTION_OPERATOR',
            f'未知归因算子: {operator_name!r}，仅允许调用封闭白名单算子。',
            operator=operator_name,
            allowedOperators=list(ATTRIBUTION_OPERATORS),
        )
    if not isinstance(payload, dict):
        return _rejected(
            'INVALID_OPERATOR_PAYLOAD',
            '算子入参 payload 必须为字典对象。',
            operator=operator_name,
        )
    handler, required_keys, optional_keys = _OPERATOR_SPECS[operator_name]
    provided_keys = frozenset(payload.keys())
    missing = sorted(required_keys - provided_keys)
    unknown = sorted(provided_keys - (required_keys | optional_keys))
    if missing or unknown:
        return _rejected(
            'INVALID_OPERATOR_PAYLOAD',
            '算子入参字段不符合契约声明。',
            operator=operator_name,
            missingKeys=missing,
            unknownKeys=unknown,
        )
    return handler(**payload)


__all__ = [
    'ATTRIBUTION_OPERATORS',
    'FOLDABLE_ADDITIVITY',
    'compute_fluctuation_fact',
    'compute_dimension_contribution',
    'compute_structure_shift',
    'evaluate_attribution_stop',
    'run_attribution_operator',
]
