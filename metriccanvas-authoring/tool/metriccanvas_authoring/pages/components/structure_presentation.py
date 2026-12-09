from metriccanvas_authoring.pages.components.field_bindings import binding_keys
"""Shared, bounded presentation compilation for both creation and revision."""
from copy import deepcopy

PRESENTATION_COMPONENTS = {
    'metric-summary': 'metricCard',
    'bar-comparison': 'barChart',
    'record-list': 'table',
    'ranking-detail': 'rankingDetailCard',
}


def purpose_intent(purpose):
    return {'primary-value':'single_value', 'change':'single_value', 'trend':'trend',
            'comparison':'comparison', 'distribution':'proportion', 'ranking':'ranking',
            'reconciliation':'detail'}.get(purpose, 'detail')


def capabilities():
    # Derived from the actual input contract and explicit implemented families.
    from metriccanvas_authoring.pages.composition.page_structure import PLAN_SCHEMA, CURRENT_PLAN_SCHEMA
    block = CURRENT_PLAN_SCHEMA['properties']['sections']['items']['properties']['blocks']['items']['oneOf'][1]
    return {'versions':[s['properties']['version']['const'] for s in PLAN_SCHEMA['oneOf']],
            'preferredVersion':'3', 'presentations':[
                {'kind':s['properties']['kind'].get('const', s['properties']['kind'].get('enum', [None])[0]),
                 'component':PRESENTATION_COMPONENTS[s['properties']['kind'].get('const', s['properties']['kind'].get('enum', [None])[0])],
                 'options':{k:deepcopy(v.get('enum',v.get('type'))) for k,v in s['properties'].items() if k!='kind'}
                } for s in block['properties']['presentation']['oneOf']],
            'purposes':block['properties']['purpose']['enum'],
            'widths':block['properties']['width']['enum']}


def _apply_ranking_detail_presentation(presentation, source, props, field_id):
    fields = source['fields']
    for key in ('nameField', 'valueField', 'changeField', 'descriptionField'):
        if key in presentation:
            props[key] = field_id(fields, presentation[key])
    if 'badgeFields' in presentation:
        props['badgeFields'] = [field_id(fields, ref) for ref in presentation['badgeFields']]
    elif 'descriptionField' in presentation and 'badgeFields' in props:
        remaining = [f for f in props['badgeFields'] if f != props['descriptionField'] and f != props.get('nameField')]
        if remaining:
            props['badgeFields'] = remaining
        else:
            props.pop('badgeFields', None)
    for key in ('tone', 'metricLabel', 'variant'):
        if key in presentation:
            props[key] = presentation[key]


def _record_list_column_overrides(p, source, props, field_id, StructureError):
    overrides = {}
    displayed = {field for column in props['columns'] for slot, field in binding_keys(column['field']) if slot == 'main'}
    for column in p.get('columns', []):
        key = field_id(source['fields'], column['field'])
        if key not in displayed or key in overrides:
            raise StructureError('STRUCTURE_COLUMN_REFERENCE_INVALID', '/presentation/columns')
        overrides[key] = {k: v for k, v in column.items() if k != 'field'}
    return overrides


def _apply_record_list_columns(source, props, overrides, StructureError):
    for column in props['columns']:
        keys = [field for slot, field in binding_keys(column['field']) if slot == 'main']
        if all(source['fields'][field]['role'] == 'measure' for field in keys):
            column['align'] = 'right'
        changes = [overrides[field] for field in keys if field in overrides]
        if changes and any(change != changes[0] for change in changes):
            raise StructureError('STRUCTURE_COLUMN_REFERENCE_INVALID', '/presentation/columns')
        if changes:
            column.update(changes[0])


def _apply_record_list_presentation(p, source, props, field_id, StructureError):
    if p.get('density') == 'compact':
        props['variant'] = 'reportCompact'
    if 'subtitle' in p:
        props['subtitle'] = p['subtitle']
    if 'toolbar' in p:
        toolbar = deepcopy(p['toolbar'])
        if 'search' in toolbar:
            toolbar['search']['fields'] = [field_id(source['fields'], field) for field in toolbar['search']['fields']]
        props['toolbar'] = toolbar
    overrides = _record_list_column_overrides(p, source, props, field_id, StructureError)
    _apply_record_list_columns(source, props, overrides, StructureError)


def apply_presentation(block, source, component):
    from metriccanvas_authoring.pages.composition.page_structure import field_id, StructureError
    p=block.get('presentation')
    if not p: return component
    if PRESENTATION_COMPONENTS.get(p['kind']) != component['type']:
        raise StructureError('STRUCTURE_PRESENTATION_UNSUPPORTED', '/presentation')
    props=component['props']
    if p['kind']=='bar-comparison':
        props.update({k:p[k] for k in ('horizontal','stacked') if k in p})
    elif p['kind']=='ranking-detail':
        _apply_ranking_detail_presentation(p, source, props, field_id)
    elif p['kind']=='record-list':
        _apply_record_list_presentation(p, source, props, field_id, StructureError)
    return component


def preserve_unedited(actual, old, new):
    """Three-way merge: only explicit plan changes replace manual presentation."""
    if old == new: return deepcopy(actual)
    if isinstance(actual,dict) and isinstance(old,dict) and isinstance(new,dict):
        result={k:deepcopy(v) for k,v in actual.items() if k not in old}
        for key,value in new.items():
            result[key]=preserve_unedited(actual[key],old[key],value) if key in actual and key in old else deepcopy(value)
        return result
    if all(isinstance(x,list) for x in (actual,old,new)) and len(actual)==len(old)==len(new):
        # Only align arrays whose identity/order is unchanged (e.g. table columns).
        def identity(item):
            return item.get('field',item.get('valueField')) if isinstance(item,dict) else item
        if [identity(x) for x in actual]==[identity(x) for x in old]==[identity(x) for x in new]:
            return [preserve_unedited(a,o,n) for a,o,n in zip(actual,old,new)]
    return deepcopy(new)
