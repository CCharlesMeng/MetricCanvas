"""Versioned authoring structure, expanded into the ordinary page protocol."""
from copy import deepcopy
from metriccanvas_authoring.work.diagnostics import public_issue
import json
from jsonschema import Draft202012Validator

from metriccanvas_authoring.runtime_assets import bundle_root
from metriccanvas_authoring.build_issues import PageBuildingIssue
from metriccanvas_authoring.data.executable_units import ExecutableUnit, UnitScope
from metriccanvas_authoring.pages.components.capabilities import ASSEMBLED_COMPONENT_TYPES
from metriccanvas_authoring.pages.composition.page_building import (
    build_data_component as _component_for,
)
from metriccanvas_authoring.data.execution import DqeExecutionResult

# Re-export existing names for callers; the build exporter shares this active contract.
from metriccanvas_authoring.pages.compose_contract import (
    ROOT, PATTERNS, PLAN_SCHEMA, CURRENT_PLAN_SCHEMA, SECTION, BLOCK,
    TEXT_BLOCK, DATA_BLOCK, ID, TEXT, NAME, obj,
)


class StructureError(Exception):
    def __init__(self, code, path='', message=None, *, reason=None, candidates=()):
        super().__init__(message or code)
        self.code, self.path, self.reason = code, path, reason
        self.candidates = candidates

    def issue(self):
        value = public_issue(self)
        if self.candidates:
            value['candidates'] = list(self.candidates)[:10]
        return value


def _validate_plan_presentations(sections):
    from metriccanvas_authoring.pages.components.structure_presentation import PRESENTATION_COMPONENTS
    for section_index, section in enumerate(sections):
        for block_index, block in enumerate(section['blocks']):
            presentation = block.get('presentation')
            if not presentation:
                continue
            expected = PRESENTATION_COMPONENTS.get(presentation.get('kind'))
            if block.get('type') != 'data' or expected is None or ('component' in block and block['component'] != expected):
                raise StructureError('STRUCTURE_PRESENTATION_UNSUPPORTED', f'/sections/{section_index}/blocks/{block_index}/presentation')


def validate_plan(plan):
    errors = list(Draft202012Validator(PLAN_SCHEMA).iter_errors(plan))
    if errors:
        error = errors[0]
        raise StructureError('STRUCTURE_PLAN_INVALID', '/' + '/'.join(map(str, error.absolute_path)), error.message)
    sources = [r['dataSourceId'] for r in plan['dataRequests']]
    sections = [s['id'] for s in plan['sections']]
    blocks = [b for s in plan['sections'] for b in s['blocks']]
    ids = [b['id'] for b in blocks]
    if len(sources) != len(set(sources)) or len(sections) != len(set(sections)) or len(ids) != len(set(ids)):
        raise StructureError('STRUCTURE_ID_CONFLICT')
    generated_ids = {'page-header'} | {'structure-missing-' + i for i in ids} | {'structure-scope-' + i for i in sections}
    if 'header' in sections or set(ids) & generated_ids:
        raise StructureError('STRUCTURE_RESERVED_ID')
    if len(blocks) > 50:
        raise StructureError('STRUCTURE_BLOCK_BUDGET')
    used = {b['source'] for b in blocks if b['type'] == 'data'}
    if not used <= set(sources):
        raise StructureError('STRUCTURE_SOURCE_NOT_FOUND')
    if used != set(sources):
        raise StructureError('STRUCTURE_UNUSED_DATA_REQUEST')
    _validate_plan_presentations(plan['sections'])


def field_id(fields, reference):
    found = [key for key, field in fields.items()
             if reference in (key, field.get('queryField'), field.get('label'))]
    if len(found) != 1:
        raise StructureError('STRUCTURE_FIELD_AMBIGUOUS' if found else 'STRUCTURE_FIELD_NOT_FOUND', message=reference)
    return found[0]



def select_metric_row(block, fields, rows, count):
    """One completeness/uniqueness decision shared by every metric-card presentation."""
    if count is None or count != len(rows):
        raise StructureError('STRUCTURE_ROW_SELECTION_UNVERIFIED', '/match')
    match = block.get('match')
    match_id = field_id(fields, match['field']) if match else None
    if match and fields[match_id]['role'] != 'dimension':
        raise StructureError('STRUCTURE_ROW_SELECTION_UNVERIFIED', '/match/field')
    selected = [row for row in rows if row.get(fields[match_id].get('queryField', match_id)) == match['equals']] if match else rows
    if len(selected) != 1:
        raise StructureError('STRUCTURE_ROW_SELECTION_AMBIGUOUS', '/match')
    return match_id, selected



def paged_table_component(block, source, keys):
    if block.get('component', 'table') != 'table':
        raise StructureError('STRUCTURE_COMPONENT_INVALID')
    props = {'rowKey': source['source']['rowKey'], 'pagination': {'mode': 'query'},
             'columns': [{'field': field, 'sortable': field in source['source']['ordering']['sortableFields']} for field in keys]}
    if 'title' in block:
        props['title'] = block['title']
    return {'id': block['id'], 'type': 'table', 'data': {'main': block['source']}, 'layout': {'span': 12}, 'props': props}


def validate_chart_evidence(component_type, fields, rows, count):
    if component_type in {'barChart', 'lineChart'}:
        measures = [f for f in fields.values() if f['role'] == 'measure']
        units = {(f.get('unit'), f.get('currency'), f.get('scale')) for f in measures}
        if len(units) > 1:
            raise StructureError('STRUCTURE_MIXED_MEASURE_UNITS')
    if component_type == 'pieChart' and count != len(rows):
        raise StructureError('STRUCTURE_INCOMPLETE_PROPORTION')


def component_span(block, pattern, component_type):
    recipe = PATTERNS['patterns'][pattern]
    default = (PATTERNS['presentations']['metric-summary']['metricSpan'] if block.get('presentation', {}).get('kind') == 'metric-summary'
               else recipe['metricSpan'] if component_type == 'metricCard' else recipe['defaultSpan'])
    if component_type in {'table', 'lineChart'}:
        default = 12
    return {'full': 12, 'half': 6, 'third': 4, 'two-thirds': 8}.get(block.get('width'), default)



def component_rows(source, evidence):
    if evidence is not None:
        return evidence['rows'], evidence['totalCount']
    raw = source['source']
    initial = raw if raw['type'] == 'inline' else raw.get('initial', {})
    rows = initial.get('rows', [])
    count = initial.get('totalCount', len(rows) if raw['type'] == 'inline' else None)
    return rows, count


def _enforce_ranking_type(component_type, fields, candidates):
    if component_type not in {'pieChart', 'lineChart'}:
        return component_type
    dims = sum(1 for f in fields.values() if f['role'] == 'dimension')
    measures = sum(1 for f in fields.values() if f['role'] == 'measure')
    if (dims > 1 or measures > 1) and 'rankingDetailCard' in candidates:
        return 'rankingDetailCard'
    return 'barChart' if 'barChart' in candidates else component_type


def _enforced_chart_type(component_type, purpose, fields, rows, count):
    from metriccanvas_authoring.pages.components.component_selection import is_time_dimension, recommend_components
    candidates = {c.component_type for c in recommend_components(fields, row_count=count, intent=None, pinned=None, rows=rows) if c.ok}
    if purpose == 'trend' and component_type in {'pieChart', 'rankingCard', 'rankingDetailCard'}:
        has_time = any(is_time_dimension(fid, f) for fid, f in fields.items())
        return 'lineChart' if has_time and 'lineChart' in candidates else component_type
    if purpose == 'distribution' and component_type == 'lineChart':
        if 'pieChart' in candidates and count == len(rows):
            return 'pieChart'
        return 'barChart' if 'barChart' in candidates else component_type
    if purpose == 'ranking':
        return _enforce_ranking_type(component_type, fields, candidates)
    return component_type


def _auto_select_component_type(block, fields, rows, count):
    from metriccanvas_authoring.pages.components.structure_presentation import PRESENTATION_COMPONENTS, purpose_intent
    from metriccanvas_authoring.pages.components.component_selection import recommend_components
    if block.get('presentation'):
        return PRESENTATION_COMPONENTS[block['presentation']['kind']]
    if block.get('match'):
        return 'metricCard'
    intent = block.get('intent', purpose_intent(block.get('purpose')))
    candidates = recommend_components(fields, row_count=count, intent=intent, pinned=None, rows=rows)
    selected = next((c for c in candidates if c.recommended), None)
    if selected is None:
        raise StructureError('COMPONENT_GATE_REJECTED')
    if selected.component_type == 'pieChart' and count != len(rows):
        fallback = next((c for c in candidates if c.ok and c.component_type in {'barChart', 'table'}), None)
        return fallback.component_type if fallback is not None else selected.component_type
    return selected.component_type


def _resolve_component_type(block, fields, rows, count, adjustments, block_path):
    explicit = block.get('component')
    if explicit is None:
        return _auto_select_component_type(block, fields, rows, count)
    if block.get('presentation') or block.get('match'):
        return explicit
    enforced = _enforced_chart_type(explicit, block.get('purpose'), fields, rows, count)
    if enforced != explicit and adjustments is not None:
        adjustments.append({
            'code': 'CHART_TYPE_RULE_ENFORCED',
            'path': (block_path or '') + '/component',
            'blockId': block['id'],
            'from': explicit,
            'to': enforced,
            'purpose': block.get('purpose'),
        })
    return enforced


def block_component(block, sources, pattern='custom', *, relations=(), evidence=None, evidence_records=None,
                    layout=None, adjustments=None, block_path=None):
    """Reuse executed sources, never execute queries or aggregate result rows."""
    if block['type'] == 'text':
        props = {'body': block['body']}
        for key in ('title', 'bodyFormat', 'variant'):
            if key in block:
                props[key] = block[key]
        return {'id': block['id'], 'type': 'text', 'layout': {'span': 12}, 'props': props}
    if 'tableSlots' in block:
        from metriccanvas_authoring.pages.components.multislot_table import build_multislot_table
        return build_multislot_table(block, sources, evidence_records or {}, pattern)
    return _single_source_block(block, sources, pattern, relations, evidence, layout=layout, adjustments=adjustments, block_path=block_path)


def _single_source_block(block, sources, pattern, relations, evidence, *, layout=None, adjustments=None, block_path=None):
    source = sources.get(block['source'])
    if source is None:
        raise StructureError('STRUCTURE_SOURCE_NOT_FOUND', '/source', candidates=tuple(sources))
    keys = [field_id(source['fields'], name) for name in block['fields']]
    if len(keys) != len(set(keys)):
        raise StructureError('STRUCTURE_DUPLICATE_FIELD')
    fields = {key: deepcopy(source['fields'][key]) for key in keys}
    rows, count = component_rows(source, evidence)
    if source['source']['type'] == 'pagedJoin':
        return paged_table_component(block, source, keys)
    component_type = _resolve_component_type(block, fields, rows, count, adjustments, block_path)
    match = block.get('match')
    if match and component_type != 'metricCard':
        raise StructureError('STRUCTURE_MATCH_UNSUPPORTED', '/match')
    if component_type == 'metricCard':
        match_id, rows = select_metric_row(block, source['fields'], rows, count)
        count = 1
    validate_chart_evidence(component_type, fields, rows, count)
    from metriccanvas_authoring.pages.components.structure_presentation import purpose_intent
    unit = ExecutableUnit(block['source'], block['title'], fields, {}, block.get('intent', purpose_intent(block.get('purpose'))),
                          component_type, UnitScope('', (), '', '', ()), ())
    try:
        component = _component_for(unit, DqeExecutionResult(rows=rows, total_count=count), 0, layout=layout)
    except PageBuildingIssue as error:
        raise StructureError(error.code, error.path, error.message) from error
    component['id'] = block['id']
    if block.get('presentation', {}).get('kind') == 'metric-summary':
        from metriccanvas_authoring.pages.components.section_presentation import present_metric_summary
        component = present_metric_summary(block, source, component, relations, match_id=match_id)
    elif match:
        for row in component['props']['rows']:
            row['valueField'] = {'data': 'main', 'field': row['valueField'],
                                 'match': {'field': match_id, 'equals': match['equals']}}
    from metriccanvas_authoring.pages.components.structure_presentation import apply_presentation
    component = apply_presentation(block, source, component)
    component['layout']['span'] = component_span(block, pattern, component_type)
    return component


def scope_note(request):
    time = request.get('time') or {}
    group = '、'.join(request['groupBy']) or '总量'
    period = f"{time.get('start', '未指定')} 至 {time.get('end', '未指定')}"
    filters = '；'.join(f"{f['dimension']}={','.join(f['values'])}" for f in request['filters'])
    return f"{request['businessDomain']}；{period}；{time.get('granularity', '未指定粒度')}；按{group}" + (f"；{filters}" if filters else '')


def scope_notes(requests):
    """Deduplicate program-generated notes by scope facts, never human text."""
    seen, notes = set(), []
    for request in requests:
        time = request.get('time') or {}
        signature = (request['businessDomain'], tuple(sorted(request['groupBy'])),
                     tuple(sorted((f['dimension'], tuple(sorted(f['values']))) for f in request['filters'])),
                     time.get('start'), time.get('end'), time.get('granularity'))
        if signature not in seen:
            seen.add(signature)
            notes.append(scope_note(request))
    return notes
