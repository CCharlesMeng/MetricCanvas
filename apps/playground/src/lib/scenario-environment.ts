import { createKeylessChildPreview } from '../../fixtures/child-keyless';
import { createIndependentRequestsPreview } from '../../fixtures/independent-query-preview';
import { createFinalizationPreview } from '../../fixtures/finalization';
import { createObjectPeriodPreview } from '../../fixtures/object-period-query';
import { createIocHeaderControlsPreview } from '../../fixtures/ioc-header-controls';
import { createFilterBindingWhenPreview } from '../../fixtures/filter-binding-when';
import { createPeriodAggregationPreview } from '../../fixtures/period-aggregation';
import { createSourceCandidatesPreview } from '../../fixtures/source-candidates';
import { createRegionURLGateway } from '../../fixtures/region-url';
import { createGlobalBenchmarkPreview } from '../../fixtures/global-benchmark';
import { createCustomerSeriesPreview } from '../../fixtures/customer-series';
import { createRowCachePreview } from '../../fixtures/row-expansion-cache';
import { createPeriodComparisonPreview } from '../../fixtures/period-comparison';
import { createQueryComparisonPreview } from '../../fixtures/query-comparison-gateway';
import { createPagedJoinPreview } from '../../fixtures/query-join-gateway';
import { createFullQueryCandidatesPreview } from '../../fixtures/full-query-candidates';
import { withIocRegionCandidates } from './ioc-region-preview';
import {
  createKeyOfficeGateway,
  createKeyOfficePriorityGateway,
} from '../../fixtures/key-office-filter/gateway';
import { createZeroTotalPreview } from '../../fixtures/zero-total-gateway';
import { createPartnerHealthUnionPreview } from '../../fixtures/organization-union/gateway';
import { createTableRecoveryPreview } from '../../fixtures/table-recovery';
import { createHierarchyGateway } from '../../fixtures/hierarchy-gateway';
import { createRejectionPreview } from '../../fixtures/rejection-details/gateway';
import { createUnionPreview } from '../../fixtures/decision-opinion/union-gateway';
import { createIocHeaderPreview } from './ioc-header-preview-inputs';
import { createVisibilityDemoInputs } from './visibility-inputs';
import {
  pageExternalInputs,
  rejectionPreviewRowCount,
  rejectionPreviewDelay,
} from '../../fixtures/preview-inputs';
import { iocSelectionGateway } from '../../fixtures/selection-gateway';
import { createDecisionOpinionPreview } from '../../fixtures/decision-opinion/preview';
import { dataGateway } from './services';
import { createMetricDefinitionPreview } from '../../fixtures/metric-definition-tip';
import { createGoldenL1Preview } from '../../fixtures/golden-l1-preview';
import { createL2DataGateway } from '../../fixtures/l2-preview';

import type { DataGateway, DisplayInputs } from '@metriccanvas/engine';

export interface ScenarioEnvironment {
  dataGateway: DataGateway;
  displayInputs?: DisplayInputs;
  setFact?: (status: 'allow' | 'deny' | 'pending' | 'error' | 'revision') => void;
}

function l2ScenarioEnv(state: string, kind?: string): ScenarioEnvironment | undefined {
  if (kind === 'l2-data') {
    const comparison = createPeriodComparisonPreview(state);
    return {
      dataGateway: createL2DataGateway(
        {
          baseGateway: dataGateway,
          state,
          origin: 'http://localhost',
          catalogMode: true,
          comparisonGateway: comparison.dataGateway,
        },
        kind,
      ),
      displayInputs: comparison.displayInputs,
    };
  }
  if (kind === 'l2-filters-controls' || kind === 'l2-report') {
    const visibility = createVisibilityDemoInputs();
    return {
      dataGateway: createL2DataGateway(
        {
          baseGateway: dataGateway,
          state,
          origin: 'http://localhost',
          catalogMode: true,
        },
        kind,
      ),
      displayInputs: visibility.source,
      setFact: visibility.publish,
    };
  }
  const l2 = createL2DataGateway(
    {
      baseGateway: dataGateway,
      state,
      origin: 'http://localhost',
      catalogMode: true,
    },
    kind,
  );
  return l2 ? { dataGateway: l2 } : undefined;
}

function legacyScenarioEnv(
  exampleId: string,
  state: string,
  kind?: string,
): ScenarioEnvironment {
  if (kind === 'organization-union') {
    return createPartnerHealthUnionPreview(state);
  }
  if (kind === 'table-recovery') {
    return createTableRecoveryPreview(state);
  }
  if (kind === 'ioc-region' || kind === 'ioc-region-dept') {
    return { dataGateway: withIocRegionCandidates(dataGateway, kind === 'ioc-region') };
  }
  if (kind === 'zero-total') {
    return createZeroTotalPreview();
  }
  if (kind === 'record-join') {
    return createRejectionPreview({
      rows: rejectionPreviewRowCount(exampleId, 'catalog'),
      delayMs: rejectionPreviewDelay(exampleId),
    });
  }
  if (kind === 'ioc-header') {
    return createIocHeaderPreview();
  }
  if (kind === 'paged-union') {
    return createUnionPreview();
  }
  if (kind === 'decision-opinion') {
    return createDecisionOpinionPreview({});
  }
  if (kind === 'visibility') {
    const visibility = createVisibilityDemoInputs();
    return { dataGateway, displayInputs: visibility.source, setFact: visibility.publish };
  }
  return { dataGateway };
}

/** Called only with an example ID resolved from the trusted scenario index, never from edited JSON. */
export function scenarioEnvironment(exampleId: string, state = 'ready'): ScenarioEnvironment {
  const kind = pageExternalInputs(exampleId);
  return (
    l2ScenarioEnv(state, kind) ??
    simpleGatewayPreview(kind) ??
    tablePreview(state, kind) ??
    legacyScenarioEnv(exampleId, state, kind)
  );
}

function simpleGatewayPreview(kind?: string): ScenarioEnvironment | undefined {
  switch (kind) {
    case 'golden-l1':
      return createGoldenL1Preview();
    case 'metric-definition-tip':
      return {
        dataGateway: createMetricDefinitionPreview(
          globalThis.location?.origin ?? 'http://localhost',
        ),
      };
    case 'hierarchy':
      return { dataGateway: createHierarchyGateway() };
    case 'selection':
      return { dataGateway: iocSelectionGateway };
    default:
      return undefined;
  }
}

function tablePreview(state: string, kind?: string): ScenarioEnvironment | undefined {
  if (kind === 'independent-requests') {
    return createIndependentRequestsPreview();
  }
  if (kind === 'child-keyless') {
    return createKeylessChildPreview();
  }
  const period = periodQueryPreview(state, kind);
  if (period) {
    return period;
  }
  if (kind === 'header-controls') {
    return createIocHeaderControlsPreview();
  }
  if (kind === 'source-candidates') {
    return createSourceCandidatesPreview(state);
  }
  if (kind === 'global-benchmark') {
    return createGlobalBenchmarkPreview(state);
  }
  if (kind === 'key-office') {
    return { dataGateway: createKeyOfficeGateway() };
  }
  if (kind === 'key-office-priority') {
    return { dataGateway: createKeyOfficePriorityGateway() };
  }
  if (kind === 'region-url') {
    return { dataGateway: createRegionURLGateway() };
  }
  if (kind === 'row-cache') {
    return createRowCachePreview();
  }

  if (kind === 'query-comparison') {
    return createQueryComparisonPreview(state);
  }
  if (kind === 'period-comparison') {
    return createPeriodComparisonPreview(state);
  }
  if (kind === 'query-join') {
    return createPagedJoinPreview();
  }
  if (kind === 'full-query-candidates') {
    return createFullQueryCandidatesPreview(state);
  }
  return undefined;
}

function periodQueryPreview(
  state: string,
  kind?: string,
): ScenarioEnvironment | undefined {
  if (kind === 'async-preparation') {
    return createAsyncPreparationPreview(state);
  }
  if (kind === 'customer-series') {
    return createCustomerSeriesPreview(state);
  }
  if (kind === 'finalization') {
    return createFinalizationPreview(state);
  }
  if (kind === 'object-period') {
    return createObjectPeriodPreview(state);
  }
  if (kind === 'binding-when') {
    return createFilterBindingWhenPreview(state);
  }
  if (kind === 'period-aggregation') {
    return createPeriodAggregationPreview(state);
  }
  return undefined;
}
import { createAsyncPreparationPreview } from '../../fixtures/async-preparation';
