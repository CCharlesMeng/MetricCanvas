import { identifyFinalizationCache } from '../finalization/finalization-cache';
import type {
  ColumnCandidatesPage,
  DataGatewayResult,
  DimensionValuesResult,
  DataGateway,
  DimensionValuesGateway,
  FilterCandidatesGateway,
  RuntimeDataGateway,
} from '../ports';
import {
  createInMemoryDqeDiagnostics,
  type DqeDiagnosticRecord,
  type DqeDiagnostics,
  type DqeDiagnosticStatus,
  type InMemoryDqeDiagnostics,
} from './http-gateway/diagnostics';
import { dimensionValuesDqeItem, effectiveDqeItem } from './encode';
import { DqeGatewayError, isAbortError } from './errors';
import { dimensionFilterCandidates } from './filter-candidates';
import {
  createDqeTransportContext,
  DEFAULT_DQE_ENDPOINT,
  type DqeGatewayConfig,
  dqeFinalizationIdentity,
  enqueueFetchData,
  fetchColumnCandidatesWithGateway,
  fetchDimensionValuesOnce,
} from './http-gateway/transport';

export {
  createInMemoryDqeDiagnostics,
  DEFAULT_DQE_ENDPOINT,
  dimensionValuesDqeItem,
  DqeGatewayError,
  effectiveDqeItem,
  isAbortError,
};
export type {
  DqeDiagnosticRecord,
  DqeDiagnostics,
  DqeDiagnosticStatus,
  DqeGatewayConfig,
  InMemoryDqeDiagnostics,
};

/**
 * DQE 数据网关 Adapter。
 *
 * 外部 interface 仍是一条生效查询进、标准化数据行出；批量信封、并发、错误信封、
 * 字段映射和筛选覆盖全部隐藏在实现中。
 *
 * 同时实现独立的维度候选值端口(issue #54):候选值查询是单项 DQE 执行,
 * 返回真实去重候选值;上游明确拒答该查询时按能力不可用返回,不伪装成空结果。
 */
export function createDqeGateway(
  config: DqeGatewayConfig = {},
): DataGateway &
  DimensionValuesGateway &
  FilterCandidatesGateway &
  Pick<RuntimeDataGateway, 'finalizationSource'> {
  const ctx = createDqeTransportContext(config);

  const gateway: DataGateway & DimensionValuesGateway & FilterCandidatesGateway = {
    fetchData(query, diagnosticContext, signal): Promise<DataGatewayResult> {
      return enqueueFetchData(ctx, query, diagnosticContext, signal);
    },
    fetchColumnCandidates(request, context, signal, onProgress): Promise<ColumnCandidatesPage> {
      return fetchColumnCandidatesWithGateway(
        config,
        gateway.fetchData,
        request,
        context,
        signal,
        onProgress,
      );
    },
    fetchFilterCandidates: dimensionFilterCandidates(
      (dimension, options): Promise<DimensionValuesResult> =>
        fetchDimensionValuesOnce(
          ctx,
          dimension,
          options?.signal,
          options?.constraints,
          options?.locale,
        ),
    ),
    fetchDimensionValues(dimension, options): Promise<DimensionValuesResult> {
      return fetchDimensionValuesOnce(ctx, dimension, options?.signal, options?.constraints, options?.locale);
    },
  };

  identifyFinalizationCache(
    gateway,
    (): readonly string[] | undefined =>
      config.finalizationCacheIdentity ?? dqeFinalizationIdentity(ctx.endpoint, ctx.headers),
  );
  return Object.defineProperty(gateway, 'finalizationSource', {
    enumerable: true,
    get: (): DqeGatewayConfig['finalizationSource'] => config.finalizationSource,
  });
}
