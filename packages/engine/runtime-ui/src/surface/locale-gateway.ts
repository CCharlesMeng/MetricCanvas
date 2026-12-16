import type {
  ColumnCandidatesPage,
  DataGatewayResult,
  DimensionValuesResult,
  FilterCandidatesResult,
  MetricDefinition,
} from '@metriccanvas/data-execution';
import {
  inheritFinalizationCache,
  inheritMembershipCandidates,
} from '@metriccanvas/data-execution/runtime';
import type { QueryDiagnosticContext, RuntimeDataGateway } from '../../../runtime/src';

function withLocaleDiagnostic(
  context: QueryDiagnosticContext | undefined,
  locale: string | undefined,
): QueryDiagnosticContext | undefined {
  if (!locale || context?.locale) {
    return context;
  }
  return { ...context, locale };
}

/**
 * Wraps a RuntimeDataGateway once at the surface boundary so every data,
 * candidate, and metric-definition call carries the active locale while
 * preserving membership-candidate and finalization-cache identity.
 */
export function withLocaleGateway(
  base: RuntimeDataGateway,
  getLocale: (() => string | undefined) | undefined,
): RuntimeDataGateway {
  if (!getLocale) {
    return base;
  }
  const {
    fetchColumnCandidates,
    fetchDimensionValues,
    fetchFilterCandidates,
    fetchMetricDefinitions,
  } = base;
  const wrapped: RuntimeDataGateway = {
    fetchData(query, diagnosticContext, signal): Promise<DataGatewayResult> {
      return base.fetchData(query, withLocaleDiagnostic(diagnosticContext, getLocale()), signal);
    },
    ...(fetchColumnCandidates
      ? {
          fetchColumnCandidates(request, context, signal, onProgress): Promise<ColumnCandidatesPage> {
            return fetchColumnCandidates.call(
              base,
              request,
              withLocaleDiagnostic(context, getLocale()),
              signal,
              onProgress,
            );
          },
        }
      : {}),
    ...(fetchDimensionValues
      ? {
          fetchDimensionValues(dimension, options): Promise<DimensionValuesResult> {
            const locale = options?.locale ?? getLocale();
            return fetchDimensionValues.call(
              base,
              dimension,
              locale ? { ...options, locale } : options,
            );
          },
        }
      : {}),
    ...(fetchFilterCandidates
      ? {
          fetchFilterCandidates(request, options): Promise<FilterCandidatesResult> {
            const locale = request.locale ?? getLocale();
            return fetchFilterCandidates.call(
              base,
              locale && !request.locale ? { ...request, locale } : request,
              options,
            );
          },
        }
      : {}),
    ...(fetchMetricDefinitions
      ? {
          fetchMetricDefinitions(metricCodes, options): Promise<MetricDefinition[]> {
            const locale = options?.locale ?? getLocale();
            return fetchMetricDefinitions.call(
              base,
              metricCodes,
              locale ? { ...options, locale } : options,
            );
          },
        }
      : {}),
  };
  if (base.finalizationSource !== undefined) {
    Object.defineProperty(wrapped, 'finalizationSource', {
      enumerable: true,
      get: (): RuntimeDataGateway['finalizationSource'] => base.finalizationSource,
    });
  }
  inheritMembershipCandidates(wrapped, base);
  inheritFinalizationCache(wrapped, base);
  return wrapped;
}
