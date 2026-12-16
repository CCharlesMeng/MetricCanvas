import { QUERY_LANGUAGES, isQueryLanguage, type QueryLanguage } from '@metriccanvas/page/internal';
import type {
  ColumnCandidatesPage,
  DataGatewayResult,
  FilterCandidatesResult,
  DataGateway,
  DimensionValuesGateway,
  FilterCandidatesGateway,
  DimensionValuesResult,
  RuntimeDataGateway,
} from '../ports';
import { DqeGatewayError } from './dqe';

/**
 * 按 language 注册的执行适配器表:键取 @metriccanvas/page 声明的查询协议
 * 闭集。Record 是全量的——闭集内每个协议都必须注册适配器,新增协议分支
 * 而未注册在编译期即失败关闭。维度候选值端口独立于主查询执行:适配器
 * 可以不实现它(能力缺席,issue #54)。
 */
export type DataGatewayAdapters = Readonly<Record<QueryLanguage, RuntimeDataGateway>>;

/**
 * 数据网关的按 language 分发注册点(ADR-0034/issue #79)。
 *
 * 统一运行时继续只面对一个查询执行端口;生效查询按判别符 language 路由到
 * 对应协议的执行适配器。协议闭集之外的 language(只可能来自类型之外的
 * 不可信输入)失败关闭:按查询声明错误分类拒绝(DQE_CONFIG_ERROR,执行前
 * 即失败,取 issue #51 的查询错误分类封闭集,不新造分类)。
 */
export function createDataGateway(
  adapters: DataGatewayAdapters,
): DataGateway & DimensionValuesGateway & FilterCandidatesGateway {
  return {
    fetchData(query, diagnosticContext, signal): Promise<DataGatewayResult> {
      if (!isQueryLanguage(query.language)) {
        // 不回显集外 language 原文:它是任意不可信内容,错误对象只携带闭集事实。
        return Promise.reject(
          new DqeGatewayError(
            'DQE_CONFIG_ERROR',
            '生效查询的 language 不在受支持的查询协议闭集内',
            { supported: QUERY_LANGUAGES },
          ),
        );
      }
      return adapters[query.language].fetchData(query, diagnosticContext, signal);
    },
    async fetchFilterCandidates(request, options): Promise<FilterCandidatesResult> {
      const capable = [...new Set(QUERY_LANGUAGES.map((language): RuntimeDataGateway => adapters[language]))].filter(
        (adapter): adapter is RuntimeDataGateway & FilterCandidatesGateway =>
          typeof adapter.fetchFilterCandidates === 'function',
      );
      // Candidate ownership must be unambiguous; never union authorization domains.
      if (!capable.length) {
        return { kind: 'unavailable' };
      }
      if (capable.length !== 1) {
        return { kind: 'unconfigured' };
      }
      return capable[0].fetchFilterCandidates(request, options);
    },
    async fetchColumnCandidates(
      request,
      context,
      signal,
      onProgress,
    ): Promise<ColumnCandidatesPage> {
      if (!isQueryLanguage(request.query.language)) {
        throw new DqeGatewayError('DQE_CONFIG_ERROR', '候选查询语言不可用');
      }
      return (
        adapters[request.query.language].fetchColumnCandidates?.(
          request,
          context,
          signal,
          onProgress,
        ) ?? { kind: 'unavailable' }
      );
    },
    async fetchDimensionValues(dimension, options): Promise<DimensionValuesResult> {
      // 维度候选值端口不携带 language:按协议闭集声明顺序询问声明了候选值
      // 能力的适配器并合并去重;没有适配器声明能力,或声明方全部回答不可用
      // 时,如实返回不可用而不是伪装成空结果(issue #54)。
      const capable = QUERY_LANGUAGES.map((language): RuntimeDataGateway => adapters[language]).filter(
        (adapter): adapter is DataGateway & DimensionValuesGateway =>
          typeof adapter.fetchDimensionValues === 'function',
      );
      if (capable.length === 0) {
        return { kind: 'unavailable' };
      }
      const results: DimensionValuesResult[] = await Promise.all(
        capable.map((adapter): Promise<DimensionValuesResult> => adapter.fetchDimensionValues(dimension, options)),
      );
      if (results.every((result): boolean => result.kind === 'unavailable')) {
        return { kind: 'unavailable' };
      }
      const candidates = new Map<string, { value: string; label: string }>();
      for (const result of results) {
        if (result.kind !== 'values') {
          continue;
        }
        for (const candidate of result.candidates) {
          if (!candidates.has(candidate.value)) {
            candidates.set(candidate.value, candidate);
          }
        }
      }
      return { kind: 'values', candidates: [...candidates.values()] };
    },
  };
}
