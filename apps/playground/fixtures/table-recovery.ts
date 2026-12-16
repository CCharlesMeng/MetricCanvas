import { iocRegionCandidates } from '../../../tools/dqe-sim/fixtures/ioc-region-candidates.mjs';
import type { DataGatewayResult, FilterCandidatesResult } from '@metriccanvas/engine';
import type { PreviewFilterGateway } from './gateway-types';
import { createUnionPreview } from './decision-opinion/union-gateway';
import { createRejectionPreview } from './rejection-details/gateway';

/** Only synthetic fixtures: switch to ready to demonstrate recovery after data preparation. */
export function createTableRecoveryPreview(state = 'mixed'): {
  dataGateway: PreviewFilterGateway;
} {
  const healthy = state === 'ready';
  const union = createUnionPreview({
    generatedCount: 0,
    rowFailure: healthy ? undefined : 'duplicate',
  });
  const records = createRejectionPreview({ rows: 8, duplicateBasic: !healthy });
  const dataGateway: PreviewFilterGateway = {
    async fetchFilterCandidates(request, { signal }): Promise<FilterCandidatesResult> {
      signal.throwIfAborted();
      return iocRegionCandidates(request) ?? { kind: 'unconfigured' };
    },
    async fetchData(query, diagnostics, signal): Promise<DataGatewayResult> {
      const isUnion = Object.keys(query.fieldMappings).some(
        (field): boolean => field.startsWith('contract-') || field.startsWith('commercial-'),
      );
      const result = await (isUnion ? union.dataGateway : records.dataGateway).fetchData(
        query,
        diagnostics,
        signal,
      );
      if (!healthy && 'contract-localRowId' in query.fieldMappings && result.rows.length > 1) {
        delete result.rows[0]['contract-approver'];
        result.rows[0]['contract-office'] = { invalid: true } as never;
        result.rows[1] = null as never;
      }
      return result;
    },
  };
  return { dataGateway };
}
