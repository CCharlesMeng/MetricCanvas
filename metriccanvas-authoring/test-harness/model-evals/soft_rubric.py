"""Fixed soft-quality rubric templates aligned with edd_scorecard.py (MC-6).

Soft rubrics provide structured 0-2 human/reviewer ratings for Layer 3
analysis depth and visual presentation quality. They are strictly advisory and
NEVER override deterministic hard gates.
"""
from __future__ import annotations

import copy
import math
from typing import Any


INDUSTRIAL_RUBRIC_THRESHOLD = 0.75
RESEARCH_RUBRIC_THRESHOLD = 0.85
RUBRIC_MIN_SCORE = 0.0
RUBRIC_MAX_SCORE = 2.0

ANALYSIS_INSIGHTS_RUBRIC: tuple[dict[str, Any], ...] = (
    {
        "id": "businessQuestionResponse",
        "title": "业务问题回应",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "偏离用户核心问题或仅罗列无关数据",
            1: "回应了核心问题但遗漏关键对比对象或时间范围",
            2: "直接且完整回答全部核心业务问题，主结论清晰置顶",
        },
    },
    {
        "id": "fluctuationAttributionCoherence",
        "title": "波动与归因逻辑连贯",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "仅报数无变化拆解，或出现跨维度相加等逻辑错误",
            1: "列出部分趋势或维度差异，但与总波动缺少衔接",
            2: "呈现“概览→趋势/分维拆解→波动事实与单维贡献依据”的连贯逻辑链",
        },
    },
    {
        "id": "scopeAndLimitationTransparency",
        "title": "范围与局限透明",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "隐瞒数据截断、缺数、样例口径或未验证假设",
            1: "提及口径或范围，但未清晰区分已验证事实与待确认项",
            2: "清晰披露统计范围、覆盖缺口、业务背景来源与局限，零夸大声明",
        },
    },
    {
        "id": "actionableConclusions",
        "title": "结论可操作性",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "无业务判断或仅有空泛套话",
            1: "给出方向性建议，但缺少对应数据实体或优先级",
            2: "基于证据给出聚焦对象、优先级与可执行下一步核查/运营建议",
        },
    },
    {
        "id": "nonMechanicalNarrative",
        "title": "无流水账堆砌",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "逐行复述表格数字，冗余堆砌",
            1: "有提炼但仍存在大段重复性报数",
            2: "叙事精炼、突出异动与重点，与图表/明细形成有效信息增量",
        },
    },
)

VISUALIZATION_PRESENTATION_RUBRIC: tuple[dict[str, Any], ...] = (
    {
        "id": "componentDataFit",
        "title": "组件与数据特征适配",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "图表类型与数据特征明显错配或量级悬殊压扁系列",
            1: "核心图表基本可用，但局部选型或排序次优",
            2: "时间趋势、类别对比、占比构成与明细核对全部精准匹配合适组件",
        },
    },
    {
        "id": "visualHierarchyClarity",
        "title": "主次阅读层次清晰",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "核心指标淹没在明细中，缺少主次层次",
            1: "有基础分区顺序，但重点指标与辅助明细区分不够明确",
            2: "遵循“概况指标→趋势/对比图→明细与结论”的自然扫视路径",
        },
    },
    {
        "id": "layoutRhythmAndWhitespace",
        "title": "版面节奏与留白均衡",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "版面拥挤失衡、空章节冗余或视觉密度断裂",
            1: "整体可读，但个别分区过密或并排比例不协调",
            2: "分区节奏紧凑、留白均衡，宽窄视口下阅读舒适",
        },
    },
    {
        "id": "titleAndDefinitionConsistency",
        "title": "标题与口径自洽",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "标题与时间窗/指标单位/维度切分自相矛盾",
            1: "大体一致，但局部组件标题缺少时间或口径提示",
            2: "页头、分区标题、组件标题与字段单位/时间口径完全自洽",
        },
    },
    {
        "id": "chartNarrativeComplementarity",
        "title": "图文叙事互补",
        "minScore": 0,
        "maxScore": 2,
        "anchors": {
            0: "文字与图表各说各话，或纯文字空章节无图表支撑",
            1: "图文主题一致，但正文仅重复图表标签",
            2: "正文聚焦解读图表中的关键拐点、头部差异与业务背景，图文互补",
        },
    },
)

RUBRIC_BY_DIMENSION: dict[str, tuple[dict[str, Any], ...]] = {
    "analysisAndInsights": ANALYSIS_INSIGHTS_RUBRIC,
    "visualizationPresentation": VISUALIZATION_PRESENTATION_RUBRIC,
}


def _validate_rating_value(item_id: str, value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Rating for {item_id!r} must be a finite number in [0, 2]")
    numeric = float(value)
    if not math.isfinite(numeric) or numeric < RUBRIC_MIN_SCORE or numeric > RUBRIC_MAX_SCORE:
        raise ValueError(f"Rating for {item_id!r} out of range [0, 2]: {value!r}")
    return numeric


def score_rubric_ratings(
    dimension: str,
    ratings: dict[str, int | float],
    *,
    reviewer: str,
    notes: str = "",
) -> dict[str, Any]:
    """Validate closed-set 0-2 rubric ratings and return a normalized 0-1 soft score."""
    if dimension not in RUBRIC_BY_DIMENSION:
        raise ValueError(f"Unsupported soft rubric dimension: {dimension!r}")
    if not isinstance(reviewer, str) or not reviewer.strip():
        raise ValueError("reviewer must be a non-empty string")
    if not isinstance(ratings, dict):
        raise ValueError("ratings must be a mapping of rubric item id -> score")

    rubric_items = RUBRIC_BY_DIMENSION[dimension]
    expected_ids = {item["id"] for item in rubric_items}
    provided_ids = set(ratings.keys())

    unknown_ids = sorted(provided_ids - expected_ids)
    if unknown_ids:
        raise ValueError(f"Unknown rubric items for {dimension}: {', '.join(unknown_ids)}")
    missing_ids = sorted(expected_ids - provided_ids)
    if missing_ids:
        raise ValueError(f"Missing rubric items for {dimension}: {', '.join(missing_ids)}")

    scored_items: list[dict[str, Any]] = []
    raw_total = 0.0
    max_total = float(len(rubric_items) * RUBRIC_MAX_SCORE)
    for item in rubric_items:
        item_id = item["id"]
        numeric = _validate_rating_value(item_id, ratings[item_id])
        raw_total += numeric
        scored_items.append({
            "id": item_id,
            "title": item["title"],
            "score": numeric,
            "maxScore": RUBRIC_MAX_SCORE,
        })

    normalized = round(raw_total / max_total, 4) if max_total else 0.0
    return {
        "dimension": dimension,
        "available": True,
        "score": normalized,
        "scorePercent": round(normalized * 100, 1),
        "rawScore": round(raw_total, 4),
        "maxScore": max_total,
        "meetsIndustrialThreshold": normalized >= INDUSTRIAL_RUBRIC_THRESHOLD,
        "meetsResearchThreshold": normalized >= RESEARCH_RUBRIC_THRESHOLD,
        "reviewer": reviewer.strip(),
        "notes": notes.strip() if isinstance(notes, str) else "",
        "items": scored_items,
        "advisoryOnly": True,
    }


def _validate_soft_score_payload(dimension: str, payload: Any) -> dict[str, Any]:
    if dimension not in RUBRIC_BY_DIMENSION:
        raise ValueError(f"Unsupported soft rubric dimension: {dimension!r}")
    if not isinstance(payload, dict):
        raise ValueError(f"Soft rubric payload for {dimension!r} must be a dict")
    declared_dim = payload.get("dimension")
    if declared_dim is not None and declared_dim != dimension:
        raise ValueError(
            f"Soft rubric dimension mismatch: key={dimension!r} vs payload={declared_dim!r}"
        )
    score = payload.get("score")
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(float(score)):
        raise ValueError(f"Soft rubric score for {dimension!r} must be a finite number in [0, 1]")
    numeric = float(score)
    if numeric < 0.0 or numeric > 1.0:
        raise ValueError(f"Soft rubric score for {dimension!r} must be in [0, 1], got {numeric}")
    return {
        "available": True,
        "score": round(numeric, 4),
        "scorePercent": round(numeric * 100, 1),
        "meetsIndustrialThreshold": numeric >= INDUSTRIAL_RUBRIC_THRESHOLD,
        "meetsResearchThreshold": numeric >= RESEARCH_RUBRIC_THRESHOLD,
        "reviewer": str(payload.get("reviewer") or ""),
        "notes": str(payload.get("notes") or ""),
        "items": copy.deepcopy(payload.get("items") or []),
        "advisoryOnly": True,
    }


def merge_soft_rubric_into_scorecard(
    scorecard: dict[str, Any],
    soft_scores: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Return a new scorecard copy enriched with soft rubric scores without altering hard gates."""
    if not isinstance(scorecard, dict) or not isinstance(scorecard.get("dimensions"), dict):
        raise ValueError("scorecard must be a dict containing a 'dimensions' mapping")
    if not isinstance(soft_scores, dict):
        raise ValueError("soft_scores must be a dict mapping dimension -> scored rubric dict")

    merged = copy.deepcopy(scorecard)
    attached_dimensions: dict[str, dict[str, Any]] = {}
    for dimension, payload in soft_scores.items():
        validated = _validate_soft_score_payload(dimension, payload)
        dim_entry = merged["dimensions"].get(dimension)
        if not isinstance(dim_entry, dict):
            raise ValueError(f"Scorecard missing dimension entry: {dimension!r}")
        # Strictly preserve hardGatePassed, hard score, failureTags, and maturityLevel.
        dim_entry["softRubric"] = validated
        attached_dimensions[dimension] = {
            "score": validated["score"],
            "meetsIndustrialThreshold": validated["meetsIndustrialThreshold"],
            "meetsResearchThreshold": validated["meetsResearchThreshold"],
            "reviewer": validated["reviewer"],
        }

    merged["softRubricSummary"] = {
        "attachedDimensions": attached_dimensions,
        "hardGatesUnchanged": True,
        "advisoryOnly": True,
    }
    return merged
