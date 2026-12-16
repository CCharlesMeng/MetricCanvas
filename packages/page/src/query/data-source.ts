import type { PagedUnionDataSource } from './paged-union';
import type { PagedJoinDataSource } from './paged-join';
import type { ComputeOperator } from '../compute';
import {
  hasQueryFieldMapping,
  type DataRow,
  type FieldDefinition,
  type QueryDataSourceFieldDefinition,
  type ResolvedFieldDefinition,
  type ScalarFieldDefinition,
} from '../fields/field';
import type { PageQuery } from './query-primitives';
import type { CellFallbacks, QueryRowNormalizationWarning } from './snapshot-types';

export interface InlineSource {
  type: 'inline';
  rows: DataRow[];
}

export interface EmbeddedInitialRows {
  cellFallbacks?: CellFallbacks;
  warnings?: QueryRowNormalizationWarning[];
  /** PageDocument 解析后已经按 queryField 归一化为稳定页面字段。 */
  capturedAt: string;
  rows: DataRow[];
  totalCount?: number;
}

export interface QuerySource {
  /** 完整结果声明；跨源计算必须同时拒绝分页窗口和运行时截断。 */
  resultScope?: 'complete';
  type: 'query';
  initial?: EmbeddedInitialRows;
  /** 以 language 为判别符的页面查询定义(判别联合,ADR-0034)。 */
  query: PageQuery;
}

export interface DataSourceRowFilterRule {
  field: string;
  in: string;
}

export interface InlineDataSource {
  fields: Record<string, FieldDefinition>;
  /** 受控计算阶段（ADR-0046）；inline 与 query 都在同一位置声明。 */
  compute?: ComputeOperator[];
  /** 完整结果数据源的命名白名单行过滤（6.151）；与宿主 valueSets 或 IOC region 候选树对齐。 */
  rowFilter?: DataSourceRowFilterRule[];
  source: InlineSource;
}

export interface QueryDataSource {
  fields: Record<string, QueryDataSourceFieldDefinition>;
  compute?: ComputeOperator[];
  /** 完整结果数据源的命名白名单行过滤（6.151）；与宿主 valueSets 或 IOC region 候选树对齐。 */
  rowFilter?: DataSourceRowFilterRule[];
  source: QuerySource;
}

export type DataSource =
  | InlineDataSource
  | QueryDataSource
  | PagedJoinDataSource
  | PagedUnionDataSource;
export type DataSources = Record<string, DataSource>;
export type DataSourceMode = 'inline' | 'query' | 'mixed';

export function dataSourceMode(dataSources: DataSources): DataSourceMode {
  const kinds = new Set(
    Object.values(dataSources).map((dataSource): 'query' | 'inline' =>
      dataSource.source.type === 'inline' ? 'inline' : 'query',
    ),
  );
  if (kinds.size > 1) {
    return 'mixed';
  }
  return kinds.has('query') ? 'query' : 'inline';
}

export function isInlineDataSource(dataSource: DataSource): dataSource is InlineDataSource {
  return dataSource.source.type === 'inline';
}

export function isQueryDataSource(dataSource: DataSource): dataSource is QueryDataSource {
  return dataSource.source.type === 'query';
}

export function dataSourceRowFilter(
  dataSource: DataSource | undefined,
): readonly DataSourceRowFilterRule[] | undefined {
  if (!dataSource || (!isInlineDataSource(dataSource) && !isQueryDataSource(dataSource))) {
    return undefined;
  }
  return dataSource.rowFilter?.length ? dataSource.rowFilter : undefined;
}

export function hasRowFilter(dataSource: DataSource | undefined): boolean {
  return Boolean(dataSourceRowFilter(dataSource));
}

export function resolveDataSourceFields(
  dataSource: DataSource,
): Record<string, ResolvedFieldDefinition> {
  if (isInlineDataSource(dataSource)) {
    return Object.fromEntries(
      Object.entries(dataSource.fields).map(
        ([fieldId, definition]): [string, ResolvedFieldDefinition] => [fieldId, { ...definition }],
      ),
    );
  }
  return Object.fromEntries(
    Object.entries(dataSource.fields).map(
      ([fieldId, definition]): [string, ResolvedFieldDefinition] => {
        // 计算阶段产出字段本就没有外部响应字段名，直接原样交付。
        if (!hasQueryFieldMapping(definition)) {
          return [fieldId, { ...definition }];
        }
        if (definition.type !== 'recordList') {
          const { queryField: _scalarQueryField, ...scalarField } = definition;
          return [fieldId, scalarField];
        }
        const { queryField: _queryField, ...field } = definition;
        return [
          fieldId,
          {
            ...field,
            items: {
              fields: Object.fromEntries(
                Object.entries(definition.items.fields).map(
                  ([itemFieldId, itemDefinition]): [string, ScalarFieldDefinition] => {
                    const { queryField: _itemQueryField, ...itemField } = itemDefinition;
                    return [itemFieldId, itemField];
                  },
                ),
              ),
            },
          },
        ];
      },
    ),
  );
}

export function isPagedJoinDataSource(source: DataSource): source is PagedJoinDataSource {
  return source.source.type === 'pagedJoin';
}

/** Windowed sources reuse member definitions without publishing member reads. */
export function isCombinedDataSource(
  source: DataSource | undefined,
): source is PagedJoinDataSource | PagedUnionDataSource {
  return source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion';
}
