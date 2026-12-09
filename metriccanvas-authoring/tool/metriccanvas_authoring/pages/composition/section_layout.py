from __future__ import annotations

from collections.abc import Collection, Sequence
from typing import Any


SECTION_COLUMN_COUNT = 12
METRIC_CARD_MAX_SPAN = 4


def metric_card_group_spans(count: int) -> list[int]:
    """Deterministic 1-A card layout: max 4 cols/card, 4/row default, no orphan single-card row."""
    if count <= 0:
        return []
    if count <= 3:
        return [METRIC_CARD_MAX_SPAN] * count
    if count == 4:
        return [3, 3, 3, 3]
    rows = (count + 3) // 4
    base, extra = divmod(count, rows)
    spans: list[int] = []
    for row_index in range(rows):
        row_size = base + (1 if row_index < extra else 0)
        spans.extend([3] * row_size if row_size == 4 else [METRIC_CARD_MAX_SPAN] * row_size)
    return spans


def pack_section_spans(
    ratios: Sequence[int], column_count: int = SECTION_COLUMN_COUNT
) -> list[int]:
    spans: list[int] = []
    for row in _rows_of(ratios):
        spans.extend(_fill_row(row, column_count))
    return spans


def pack_section_components(
    components: Sequence[dict[str, Any]],
    *,
    pinned_ids: Collection[str] = (),
    fill_pinned_non_cards: bool = False,
    cap_metric_cards: bool = False,
) -> list[dict[str, Any]]:
    """Apply 1-A grouping to contiguous metricCards and fill incomplete non-card rows."""
    pinned = set(pinned_ids)
    changes: list[dict[str, Any]] = []
    for is_cards, segment in _split_card_segments(components):
        if is_cards:
            _pack_card_segment(segment, pinned, cap_metric_cards, changes)
        else:
            _pack_non_card_segment(segment, pinned, fill_pinned_non_cards, changes)
    return changes


def _split_card_segments(
    components: Sequence[dict[str, Any]],
) -> list[tuple[bool, list[dict[str, Any]]]]:
    segments: list[tuple[bool, list[dict[str, Any]]]] = []
    for component in components:
        is_card = component.get("type") == "metricCard"
        if not segments or segments[-1][0] != is_card:
            segments.append((is_card, [component]))
        else:
            segments[-1][1].append(component)
    return segments


def _pack_card_segment(
    segment: Sequence[dict[str, Any]],
    pinned: set[str],
    cap_metric_cards: bool,
    changes: list[dict[str, Any]],
) -> None:
    if not any(component["id"] in pinned for component in segment):
        for component, span in zip(segment, metric_card_group_spans(len(segment)), strict=True):
            if component["layout"]["span"] != span:
                component["layout"]["span"] = span
                changes.append({"code": "METRIC_CARD_GROUP_PACKED", "objectId": component["id"], "span": span})
        return
    if not cap_metric_cards:
        return
    for component in segment:
        if component["layout"]["span"] > METRIC_CARD_MAX_SPAN:
            component["layout"]["span"] = METRIC_CARD_MAX_SPAN
            changes.append({"code": "METRIC_CARD_SPAN_CAPPED", "objectId": component["id"], "span": METRIC_CARD_MAX_SPAN})


def _pack_non_card_segment(
    segment: Sequence[dict[str, Any]],
    pinned: set[str],
    fill_pinned_non_cards: bool,
    changes: list[dict[str, Any]],
) -> None:
    row: list[dict[str, Any]] = []
    used = 0
    for component in segment:
        span = component["layout"]["span"]
        if row and used + span > SECTION_COLUMN_COUNT:
            _flush_non_card_row(row, pinned, fill_pinned_non_cards, changes)
            row = []
            used = 0
        row.append(component)
        used += span
    if row:
        _flush_non_card_row(row, pinned, fill_pinned_non_cards, changes)


def _flush_non_card_row(
    row: Sequence[dict[str, Any]],
    pinned: set[str],
    fill_pinned_non_cards: bool,
    changes: list[dict[str, Any]],
) -> None:
    total = sum(component["layout"]["span"] for component in row)
    if total == SECTION_COLUMN_COUNT:
        return
    has_pinned = any(component["id"] in pinned for component in row)
    if has_pinned and not fill_pinned_non_cards:
        return
    for component, span in zip(row, _fill_row([c["layout"]["span"] for c in row], SECTION_COLUMN_COUNT), strict=True):
        if component["layout"]["span"] != span:
            component["layout"]["span"] = span
            changes.append({
                "code": "INCOMPLETE_ROW_PACKED",
                "objectId": component["id"],
                "span": span,
                "pinnedOverridden": has_pinned,
            })


def _rows_of(ratios: Sequence[int]) -> list[list[int]]:
    rows: list[list[int]] = []
    row: list[int] = []
    filled = 0
    for ratio in ratios:
        if row and filled + ratio > SECTION_COLUMN_COUNT:
            rows.append(row)
            row = []
            filled = 0
        row.append(ratio)
        filled += ratio
    if row:
        rows.append(row)
    return rows


def _fill_row(row: Sequence[int], column_count: int) -> list[int]:
    total = sum(row)
    exact = [(ratio * column_count) / total for ratio in row]
    spans = [max(1, int(value)) for value in exact]
    leftover = column_count - sum(spans)
    by_remainder = sorted(
        range(len(exact)),
        key=lambda index: (-(exact[index] - int(exact[index])), index),
    )
    for given in range(leftover):
        spans[by_remainder[given % len(by_remainder)]] += 1
    return spans
