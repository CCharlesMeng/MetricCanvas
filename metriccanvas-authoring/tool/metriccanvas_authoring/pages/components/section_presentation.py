"""Expand semantic metric groups into existing renderer contracts; no query or inference."""
from copy import deepcopy
from metriccanvas_authoring.pages.composition.page_structure import StructureError, field_id



def require_change_field(auxiliary, fields, allowed, consumed, path):
    if auxiliary not in allowed:
        raise StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, reason='field_not_declared')
    if auxiliary in consumed:
        raise StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, reason='field_already_consumed')
    if fields[auxiliary]['role'] != 'measure':
        raise StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, reason='field_not_measure')


def present_metric_summary(block, source, component, relations, *, match_id):
    fields = source['fields']
    match = block.get('match')
    allowed = {field_id(fields, ref) for ref in block['fields']}

    def binding(key):
        value = {'data': 'main', 'field': key}
        if match:
            value['match'] = {'field': match_id, 'equals': match['equals']}
        if fields[key].get('defaultFormat'):
            value['format'] = fields[key]['defaultFormat']
        return value

    metrics, consumed = [], set()
    def build_metric_row(item, metric_index):
        primary = field_id(fields, item['field'])
        if primary not in allowed or fields[primary]['role'] != 'measure' or primary in consumed:
            raise StructureError('STRUCTURE_PRIMARY_FIELD_INVALID')
        consumed.add(primary)
        row = {'label': item.get('label', fields[primary].get('label', primary)), 'valueField': binding(primary)}
        changes = []
        def build_change(change, change_index):
            auxiliary = field_id(fields, change['field'])
            path = f'/presentation/metrics/{metric_index}/changes/{change_index}/field'
            require_change_field(auxiliary, fields, allowed, consumed, path)
            raw_primary = fields[primary].get('queryField', primary)
            raw_auxiliary = fields[auxiliary].get('queryField', auxiliary)
            matching = [r for r in relations if r['evidenceRef'] == change['evidenceRef']
                        and r['primaryField'] == raw_primary and r['changeField'] == raw_auxiliary
                        and (not r.get('match') or (match and r['match'] == {
                            'field': fields[match_id].get('queryField', match_id), 'equals': match['equals']}))]
            if len(matching) != 1:
                raise StructureError('STRUCTURE_CHANGE_RELATION_UNVERIFIED')
            if fields[auxiliary].get('unit') != '%' or fields[auxiliary].get('type') != 'number':
                raise StructureError('STRUCTURE_CHANGE_UNIT_INVALID')
            consumed.add(auxiliary)
            changes.append({'label': change['label'], 'field': binding(auxiliary)})

        for change_index, change in enumerate(item.get('changes', [])):
            build_change(change, change_index)
        if changes:
            row['changes'] = changes
        metrics.append(row)

    for metric_index, item in enumerate(block['presentation']['metrics']):
        build_metric_row(item, metric_index)
    if consumed != allowed:
        raise StructureError('STRUCTURE_PRESENTATION_FIELDS_UNUSED')
    from metriccanvas_authoring.pages.composition.page_structure import PATTERNS
    recipe = PATTERNS['presentations'][block['presentation']['kind']]
    result = deepcopy(component)
    result['props'] = {'variant': block['presentation'].get('variant', recipe['variant']), 'rows': metrics}
    # Exact same-level automatic labels may be suppressed; explicitly authored row labels stay.
    if not (len(metrics) == 1 and metrics[0]['label'] == block['title']
            and 'label' not in block['presentation']['metrics'][0]):
        result['props']['title'] = block['title']
    return result


def pack_section(components, blocks):
    """Apply 1-A grouping for metricCards and fill unpinned non-card rows, preserving order."""
    from metriccanvas_authoring.pages.composition.section_layout import pack_section_components
    pinned = {b['id'] for b in blocks if 'width' in b}
    changes = pack_section_components(components, pinned_ids=pinned)
    return [
        {
            'rule': 'metric-card-group-packing' if change['code'].startswith('METRIC_CARD_') else 'proportional-row-packing',
            'objectId': change['objectId'],
            'span': change['span'],
        }
        for change in changes
    ]
