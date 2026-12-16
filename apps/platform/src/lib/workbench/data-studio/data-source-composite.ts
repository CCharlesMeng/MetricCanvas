import {
  asObject,
  fieldLabelOf,
  KIND_LABELS,
  resolveDataSourceKind,
  type DataSourceCompositeMember,
  type DataSourceFieldItem,
} from './data-source-types';

type CompositeMetadata = {
  compositeMode: 'pagedJoin' | 'pagedUnion';
  compositeMembers: DataSourceCompositeMember[];
  compositeOrdering: string | undefined;
  compositePageSize: number | undefined;
  effectiveBindings: Record<string, unknown>;
};

function readCompositeMemberColumns(
  source: Record<string, unknown>,
  memberKey: string,
  memberObj: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): string[] {
  const labelOf = (fid: string): string => fields.find((f): boolean => f.fieldId === fid)?.label ?? fid;
  if (source.type === 'pagedJoin') {
    const proj = asObject(source.projection) ?? {};
    return Object.entries(proj)
      .filter(([, raw]): boolean => asObject(raw)?.member === memberKey)
      .map(([fid]): string => labelOf(fid));
  }
  const memberProj = asObject(memberObj.projection) ?? {};
  return Object.keys(memberProj).map(labelOf);
}

function readCompositeMembers(
  doc: Record<string, unknown>,
  source: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): DataSourceCompositeMember[] {
  if (source.type !== 'pagedJoin' && source.type !== 'pagedUnion') {
    return [];
  }
  const membersObj = asObject(source.members) ?? {};
  const allSources = asObject(doc.dataSources) ?? {};
  return Object.entries(membersObj).map(([memberKey, rawMember]): DataSourceCompositeMember => {
    const m = asObject(rawMember) ?? {};
    const sourceId = String(m.source ?? '');
    const childDs = asObject(allSources[sourceId]);
    const childSource = asObject(childDs?.source);
    const childDslList = Array.isArray(asObject(asObject(childSource?.query)?.body)?.dsl_list)
      ? (asObject(asObject(childSource?.query)?.body)?.dsl_list as unknown[])
      : [];
    const childDsl = asObject(childDslList[0]) ?? {};
    const childKind = resolveDataSourceKind(String(childSource?.type ?? 'inline'), childDsl);
    const keyObj = asObject(m.key);
    const joinKey = typeof keyObj?.queryField === 'string' ? keyObj.queryField : undefined;
    let roleLabel: string;
    if (source.type === 'pagedJoin') {
      if (memberKey === source.domainMember) {
        roleLabel = '主表';
      } else {
        roleLabel = '关联表';
      }
    } else {
      roleLabel = '合并来源';
    }
    const columnLabels = readCompositeMemberColumns(source, memberKey, m, fields);
    return {
      memberKey,
      sourceId,
      roleLabel,
      kind: childKind,
      kindLabel: KIND_LABELS[childKind],
      objectType: childKind === 'object' ? String(childDsl.object_type ?? '') : undefined,
      joinKey,
      columnLabels,
      fieldCount: Object.keys(asObject(childDs?.fields) ?? {}).length,
    };
  });
}

function readCompositeOrderingText(
  source: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): string | undefined {
  const ordering = asObject(source.ordering);
  const first = Array.isArray(ordering?.default) ? asObject(ordering.default[0]) : null;
  if (!first || typeof first.field !== 'string') {
    return undefined;
  }
  const label = fieldLabelOf(fields, first.field);
  const dir = first.direction === 'asc' ? '从低到高' : '从高到低';
  return `${label}（${dir}）`;
}

function collectCompositeFilterBindings(
  doc: Record<string, unknown>,
  members: DataSourceCompositeMember[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  const allSources = asObject(doc.dataSources) ?? {};
  for (const member of members) {
    const childDs = asObject(allSources[member.sourceId]);
    const childBindings = asObject(asObject(asObject(childDs?.source)?.query)?.filterBindings) ?? {};
    for (const [fid, binding] of Object.entries(childBindings)) {
      if (!(fid in merged)) {
        merged[fid] = binding;
      }
    }
  }
  return merged;
}

export function buildCompositeMetadata(
  doc: Record<string, unknown>,
  source: Record<string, unknown>,
  sourceType: string,
  fields: DataSourceFieldItem[],
): CompositeMetadata {
  const compositeMembers = readCompositeMembers(doc, source, fields);
  const pageSize = asObject(source.pagination)?.pageSize;
  return {
    compositeMode: (sourceType === 'pagedUnion' ? 'pagedUnion' : 'pagedJoin') as 'pagedJoin' | 'pagedUnion',
    compositeMembers,
    compositeOrdering: readCompositeOrderingText(source, fields),
    compositePageSize: typeof pageSize === 'number' ? pageSize : undefined,
    effectiveBindings: collectCompositeFilterBindings(doc, compositeMembers),
  };
}
