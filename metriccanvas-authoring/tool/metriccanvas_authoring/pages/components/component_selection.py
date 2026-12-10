from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Mapping, Sequence

from metriccanvas_authoring.pages.components.capabilities import product_catalog
from metriccanvas_authoring.runtime_assets import bundle_root


BUNDLE_ROOT = bundle_root()
ANALYSIS_INTENTS_CONTRACT = (
    BUNDLE_ROOT / "contracts" / "exported" / "analysis-intents.json"
)
INTENT_KEYWORDS: Mapping[str, tuple[str, ...]] = {
    "trend": ("趋势",),
    "comparison": ("对比",),
    "proportion": ("占比",),
    "ranking": ("排行",),
    "detail": ("明细",),
    "summary": ("核心指标", "KPI"),
    "profile": ("基本信息", "键值面板"),
}

# Ordered dual-factor intent routing tokens: analytical action verbs take priority
# over ambiguous business metric nouns (e.g. "月度流水走势" -> trend, NOT detail).
_INTENT_PHRASE_PRIORITY: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("trend", ("趋势", "走势", "波动", "演变", "曲线", "逐日", "逐月", "逐季", "周期", "拐点", "trend")),
    ("proportion", ("占比", "构成", "结构", "份额", "比例", "贡献度", "proportion", "composition", "share")),
    ("ranking", ("排行", "排名", "榜单", "top", "头部", "尾部", "领先", "落后", "增长榜", "下降榜", "异动榜", "归因榜", "ranking")),
    ("comparison", ("对比", "比较", "差异", "横向对比", "分区域", "分渠道", "分产品", "分品类", "comparison")),
    ("summary", ("核心指标", "kpi", "总览", "概览", "汇总", "合计", "总流水", "总额", "达成", "完成率", "进度", "达标", "summary", "single_value")),
    ("profile", ("基本信息", "档案", "画像", "详情属性", "属性清单", "profile")),
    ("detail", ("明细", "清单", "台账", "列表", "逐笔", "核对", "账单", "记录表", "预测矩阵", "导出", "交易流水", "订单流水", "审批流水", "资金流水", "detail", "ledger")),
)

PIE_MAX_CATEGORIES = 8
LINE_MAX_SERIES = 6
BAR_HORIZONTAL_MAX_CATEGORIES = 10
BAR_HORIZONTAL_MAX_LABEL_WEIGHT = 6.0
SCALE_RATIO_SPLIT_LIMIT = 10.0
TABLE_LOW_ROW_LIMIT = 3
TABLE_NARROW_FIELD_LIMIT = 4
LINE_MIN_TIME_POINTS = 4


@dataclass(frozen=True, slots=True)
class ResultShape:
    dimension_count: int
    measure_count: int
    row_count: int | None
    has_time_dimension: bool
    has_negative_measure: bool = False
    category_count: int | None = None
    series_count: int | None = None
    max_scale_ratio: float | None = None


@dataclass(frozen=True, slots=True)
class ComponentCandidate:
    component_type: str
    default_span: int
    ok: bool
    pinned: bool
    recommended: bool
    reasons: tuple[str, ...]


def recommend_components(
    fields: Mapping[str, Mapping[str, Any]],
    *,
    row_count: int | None,
    intent: str | None,
    pinned: str | None,
    rows: Sequence[Mapping[str, Any]] | None = None,
) -> tuple[ComponentCandidate, ...]:
    """Apply the machine-readable product catalog gate, then intent ordering."""
    shape = _result_shape(fields, row_count, rows)
    catalog = product_catalog()
    evaluated = [
        ComponentCandidate(
            component_type=str(entry["type"]),
            default_span=int(entry["defaultSpan"]),
            ok=not (reasons := tuple(_hard_gate_reasons(entry, shape))),
            pinned=entry["type"] == pinned,
            recommended=False,
            reasons=reasons,
        )
        for entry in catalog
    ]
    allowed = [candidate for candidate in evaluated if candidate.ok]
    rejected = [candidate for candidate in evaluated if not candidate.ok]
    catalog_order = {
        str(entry["type"]): index for index, entry in enumerate(catalog)
    }
    entry_by_type = {str(entry["type"]): entry for entry in catalog}
    allowed.sort(
        key=lambda candidate: (
            -_candidate_score(
                entry_by_type[candidate.component_type], candidate, shape, intent
            ),
            catalog_order[candidate.component_type],
        )
    )
    pinned_blocked = pinned is not None and not any(
        candidate.pinned for candidate in allowed
    )
    recommended_type = (
        None if pinned_blocked or not allowed else allowed[0].component_type
    )
    return tuple(
        ComponentCandidate(
            component_type=candidate.component_type,
            default_span=candidate.default_span,
            ok=candidate.ok,
            pinned=candidate.pinned,
            recommended=candidate.component_type == recommended_type,
            reasons=candidate.reasons,
        )
        for candidate in [*allowed, *rejected]
    )


def component_default_span(component_type: str) -> int:
    entry = next(
        (
            entry
            for entry in product_catalog()
            if entry["type"] == component_type
        ),
        None,
    )
    if entry is None:
        raise ValueError(f"unknown component type: {component_type}")
    return int(entry["defaultSpan"])


_TIME_GRANULARITY_SUFFIXES = ("(day)", "(week)", "(month)", "(M)", "(quarter)", "(year)")
_TIME_DIMENSION_TOKENS = (
    "日期",
    "月份",
    "月度",
    "季度",
    "年度",
    "年份",
    "周期",
    "账期",
    "时间",
    "统计月",
    "统计日",
    "month",
    "date",
    "quarter",
    "year",
    "week",
    "period",
)


def is_time_dimension(field_id: str, field: Mapping[str, Any]) -> bool:
    if field.get("role") != "dimension":
        return False
    if field.get("type") in {"date", "datetime"}:
        return True
    query_field = str(field.get("queryField") or "")
    if query_field.endswith(_TIME_GRANULARITY_SUFFIXES):
        return True
    combined = f"{field_id} {field.get('label', '')} {query_field}".lower()
    return any(token in combined for token in _TIME_DIMENSION_TOKENS)


def _row_field_value(
    row: Mapping[str, Any], field_id: str, field: Mapping[str, Any]
) -> Any:
    query_field = field.get("queryField")
    if isinstance(query_field, str) and query_field in row:
        return row[query_field]
    return row.get(field_id)


def _label_visual_weight(text: str) -> float:
    return sum(0.5 if ord(ch) < 128 else 1.0 for ch in text)


def _ordered_pair_dimensions(
    dimensions: Sequence[tuple[str, Mapping[str, Any]]],
) -> tuple[tuple[str, Mapping[str, Any]], tuple[str, Mapping[str, Any]]]:
    axis = next(
        (item for item in dimensions if is_time_dimension(item[0], item[1])),
        dimensions[0],
    )
    series = next(item for item in dimensions if item[0] != axis[0])
    return axis, series


def should_use_horizontal_bar(
    dimensions: Sequence[tuple[str, Mapping[str, Any]]],
    rows: Sequence[Mapping[str, Any]] | None,
) -> bool:
    if len(dimensions) != 1 or not rows:
        return False
    field_id, field = dimensions[0]
    values = [
        str(val)
        for row in rows
        if (val := _row_field_value(row, field_id, field)) is not None
    ]
    if len(set(values)) > BAR_HORIZONTAL_MAX_CATEGORIES:
        return True
    return any(
        _label_visual_weight(text) > BAR_HORIZONTAL_MAX_LABEL_WEIGHT
        for text in values
    )


def _has_negative_measure(
    measures: Sequence[tuple[str, Mapping[str, Any]]],
    rows: Sequence[Mapping[str, Any]],
) -> bool:
    for row in rows:
        for field_id, field in measures:
            val = _row_field_value(row, field_id, field)
            if isinstance(val, (int, float)) and not isinstance(val, bool) and val < 0:
                return True
    return False


def _distinct_field_count(
    field_id: str,
    field: Mapping[str, Any],
    rows: Sequence[Mapping[str, Any]],
) -> int:
    return len(
        {
            val
            for row in rows
            if (val := _row_field_value(row, field_id, field)) is not None
        }
    )


def _measure_scale_ratio(
    measures: Sequence[tuple[str, Mapping[str, Any]]],
    rows: Sequence[Mapping[str, Any]] | None,
) -> float | None:
    if len(measures) < 2 or not rows:
        return None
    peaks: list[float] = []
    for field_id, field in measures:
        values = [
            abs(float(val))
            for row in rows
            if isinstance((val := _row_field_value(row, field_id, field)), (int, float))
            and not isinstance(val, bool)
        ]
        peak = max(values, default=0.0)
        if peak > 0.0:
            peaks.append(peak)
    if len(peaks) < 2:
        return None
    return max(peaks) / min(peaks)


def _profile_rows(
    dimensions: Sequence[tuple[str, Mapping[str, Any]]],
    measures: Sequence[tuple[str, Mapping[str, Any]]],
    rows: Sequence[Mapping[str, Any]] | None,
) -> tuple[bool, int | None, int | None]:
    if not rows:
        return False, None, None
    has_negative = _has_negative_measure(measures, rows)
    if len(dimensions) == 1:
        fid, fdef = dimensions[0]
        return has_negative, _distinct_field_count(fid, fdef, rows), None
    if len(dimensions) == 2:
        axis, series = _ordered_pair_dimensions(dimensions)
        return (
            has_negative,
            _distinct_field_count(axis[0], axis[1], rows),
            _distinct_field_count(series[0], series[1], rows),
        )
    return has_negative, None, None


def _result_shape(
    fields: Mapping[str, Mapping[str, Any]],
    row_count: int | None,
    rows: Sequence[Mapping[str, Any]] | None = None,
) -> ResultShape:
    scalar_fields = [
        (field_id, field)
        for field_id, field in fields.items()
        if field["role"] != "detail"
    ]
    dimensions = [item for item in scalar_fields if item[1]["role"] == "dimension"]
    measures = [item for item in scalar_fields if item[1]["role"] == "measure"]
    has_negative, category_count, series_count = _profile_rows(
        dimensions, measures, rows
    )
    return ResultShape(
        dimension_count=len(dimensions),
        measure_count=len(measures),
        row_count=row_count,
        has_time_dimension=any(
            is_time_dimension(field_id, field) for field_id, field in dimensions
        ),
        has_negative_measure=has_negative,
        category_count=category_count,
        series_count=series_count,
        max_scale_ratio=_measure_scale_ratio(measures, rows),
    )


def _check_cartesian_features(
    component_type: str, shape: ResultShape, reasons: list[str]
) -> None:
    if shape.dimension_count == 2:
        if shape.measure_count != 1:
            reasons.append("长表分组（seriesField）模式仅支持 1 个度量字段")
        if (
            component_type == "lineChart"
            and shape.series_count is not None
            and shape.series_count > LINE_MAX_SERIES
        ):
            reasons.append(
                f"多线折线图系列数 {shape.series_count} 超过上限 {LINE_MAX_SERIES}，请改用 Top 5 + 明细表或拆图"
            )
    if (
        shape.measure_count >= 2
        and shape.max_scale_ratio is not None
        and shape.max_scale_ratio >= SCALE_RATIO_SPLIT_LIMIT
    ):
        reasons.append(
            f"同轴多系列量级差 {shape.max_scale_ratio:.1f} 倍达到红线（≥ {int(SCALE_RATIO_SPLIT_LIMIT)} 倍），请拆分为独立图表或主图加明细表"
        )


def _check_chart_data_features(
    component_type: str, shape: ResultShape, reasons: list[str]
) -> None:
    if component_type in {"lineChart", "barChart"}:
        _check_cartesian_features(component_type, shape, reasons)
    if component_type == "pieChart":
        if shape.has_negative_measure:
            reasons.append("度量包含负值，禁止使用饼图（请改用条形图或表格）")
        if (
            shape.category_count is not None
            and shape.category_count > PIE_MAX_CATEGORIES
        ):
            reasons.append(
                f"类别数 {shape.category_count} 超过饼图上限 {PIE_MAX_CATEGORIES}，请改用横向条形图或表格"
            )


def _hard_gate_reasons(
    entry: Mapping[str, Any], shape: ResultShape
) -> list[str]:
    reading = _mapping(entry["authoringShape"])
    data_shape = str(entry["dataShape"])
    if not reading["bindsData"]:
        return [f"数据形状「{data_shape}」不消费页面数据源，不能承载取数单元结果"]

    reasons: list[str] = []
    for semantic in _sequence(reading.get("requiresFieldSemantics", [])):
        reasons.append(
            f"数据形状「{data_shape}」要求「{semantic}」语义，"
            "结果形状不携带字段语义，且不得从样例值推断"
        )
    _check_count(
        reasons,
        data_shape,
        "维度",
        shape.dimension_count,
        reading.get("dimensions"),
    )
    _check_count(
        reasons,
        data_shape,
        "度量",
        shape.measure_count,
        reading.get("measures"),
    )
    _check_chart_data_features(str(entry["type"]), shape, reasons)
    min_scalar_fields = reading.get("minScalarFields")
    if (
        isinstance(min_scalar_fields, int)
        and shape.dimension_count + shape.measure_count < min_scalar_fields
    ):
        reasons.append(
            f"数据形状「{data_shape}」不满足：结果形状不含任何 dimension/measure 标量字段"
        )
    max_rows = reading.get("maxRows")
    if isinstance(max_rows, int):
        if shape.row_count is None:
            reasons.append(
                f"行数未经真实执行证明，无法满足数据形状「{data_shape}」的行数约束"
            )
        elif shape.row_count > max_rows:
            reasons.append(
                f"数据形状「{data_shape}」不满足：结果有 {shape.row_count} 行，"
                f"机器判读上限为 {max_rows} 行"
            )
    for prop in _sequence(entry["requiredProps"]):
        leaf = str(prop).split(".")[-1]
        if not leaf.lower().endswith("field") and leaf not in {"label", "title"}:
            reasons.append(f"必填 props「{prop}」无法由结果字段契约自动补齐")
    return reasons


def _check_count(
    reasons: list[str],
    data_shape: str,
    label: str,
    actual: int,
    raw_constraint: object,
) -> None:
    if raw_constraint is None:
        return
    constraint = _mapping(raw_constraint)
    minimum = int(constraint["min"])
    maximum = constraint.get("max")
    if actual < minimum or (isinstance(maximum, int) and actual > maximum):
        reasons.append(
            f"数据形状「{data_shape}」不满足：结果形状含 {actual} 个{label}字段"
        )


def _is_short_single_dim_time_series(shape: ResultShape) -> bool:
    if shape.dimension_count != 1 or not shape.has_time_dimension:
        return False
    points = shape.category_count if shape.category_count is not None else shape.row_count
    return points is not None and 2 <= points < LINE_MIN_TIME_POINTS


def _table_restraint_adjustment(
    component_type: str,
    shape: ResultShape,
    visualization_intent: str | None,
) -> int:
    total_fields = shape.dimension_count + shape.measure_count
    if shape.row_count == 1:
        if component_type == "table":
            return -12
        if component_type == "keyValuePanel" and shape.dimension_count >= 1:
            return 8
        return 0
    if (
        component_type == "table"
        and shape.row_count is not None
        and 2 <= shape.row_count <= TABLE_LOW_ROW_LIMIT
        and total_fields <= TABLE_NARROW_FIELD_LIMIT
        and visualization_intent != "detail"
    ):
        return -6
    return 0


def _candidate_score(
    entry: Mapping[str, Any],
    candidate: ComponentCandidate,
    shape: ResultShape,
    intent: str | None,
) -> int:
    score = 100 if candidate.pinned else 0
    component_type = candidate.component_type
    visualization_intent = resolve_visualization_intent(intent)
    if visualization_intent is not None:
        catalog_text = "；".join(
            [str(entry["purpose"]), *[str(value) for value in entry["chooseWhen"]]]
        )
        if any(
            keyword in catalog_text
            for keyword in INTENT_KEYWORDS.get(visualization_intent, ())
        ):
            score += 10
    if shape.has_time_dimension and "date" in str(entry["dataShape"]).lower():
        score += 1
    if visualization_intent == "trend" and _is_short_single_dim_time_series(shape):
        if component_type == "barChart":
            score += 14
        elif component_type == "lineChart":
            score -= 2
    score += _table_restraint_adjustment(component_type, shape, visualization_intent)
    return score


@lru_cache(maxsize=1)
def _analysis_intent_mapping() -> Mapping[str, str]:
    raw = json.loads(ANALYSIS_INTENTS_CONTRACT.read_text(encoding="utf-8"))
    mapping = _mapping(raw["visualizationIntentByAnalysisIntent"])
    return {str(key): str(value) for key, value in mapping.items()}


def resolve_visualization_intent(analysis_intent: str | None) -> str | None:
    """Resolve canonical analysis intents and free-text analytical phrases with action-first priority."""
    if not analysis_intent:
        return None
    normalized = analysis_intent.strip()
    if not normalized:
        return None
    mapped = _analysis_intent_mapping().get(normalized)
    if mapped is not None:
        return mapped
    lowered = normalized.lower()
    if lowered in INTENT_KEYWORDS:
        return lowered
    for target, tokens in _INTENT_PHRASE_PRIORITY:
        if any(token in lowered for token in tokens):
            return target
    return normalized


def _visualization_intent(analysis_intent: str) -> str:
    return resolve_visualization_intent(analysis_intent) or analysis_intent


def _mapping(value: object) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise TypeError("expected object")
    return value


def _sequence(value: object) -> Sequence[object]:
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
        raise TypeError("expected array")
    return value
