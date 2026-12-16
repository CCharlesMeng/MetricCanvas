import { cpSync } from 'node:fs';
import { join } from 'node:path';

const browserHelper = 'tests/fixtures/required-fixture.ts';
const uiSpec = 'packages/ui/tests/browser/components.spec.ts';

export const consumerFixturePaths = [
  browserHelper,
  'tools/scripts/page-files.mjs',
  'tools/scripts/page-files.d.mts',
  'packages/metric-canvas/tests/browser',
  'packages/embed/tests/browser',
  'packages/embed/examples',
  // Webpack's large-image probe uses the actual build policy in the isolated host.
  'packages/embed/vite.config.ts',
  'packages/embed/build-tools',
  'packages/embed/tests/serve.mjs',
  'packages/embed/tests/dqe-fixture-endpoint.mjs',
  'tools/dqe-sim/fixtures/ioc-opportunity-list.json',
  'tools/dqe-sim/fixtures/ioc-dimension-values.json',
  'tools/dqe-sim/fixtures/ioc-region-candidates.mjs',
  'tools/dqe-sim/fixtures/ioc-name-filters.mjs',
  'tools/dqe-sim/fixtures/list-filters.mjs',
  'tools/dqe-sim/fixtures/ioc-page-datasets.json',
  'tools/dqe-sim/fixtures/chart-local-filter.json',
  'tools/dqe-sim/fixtures/input-shape.mjs',
  'tools/dqe-sim/fixtures/demo-filter.mjs',
  'tools/dqe-sim/fixtures/ioc-header-query.mjs',
  'packages/embed/tests/fixtures',
  'packages/engine/widgets/tests/responsive-fixtures.ts',
  'contracts/metriccanvas/page/reference/examples',
  'packages/page/fixtures/contract-valid/report-export-buttons.json',
  'packages/page/fixtures/contract-valid/report-export-scale-fallback.json',
  'packages/page/fixtures/contract-valid/table-toolbar-page.json',
  'packages/page/fixtures/contract-valid/detail-views.json',
  'packages/page/fixtures/contract-valid/dimension-params-page.json',
  'pages',
];

/** Copy the complete runnable test host into a consumer with no workspace links. */
export function copyConsumerFixtures(source, consumer) {
  for (const path of consumerFixturePaths) {
    cpSync(join(source, path), join(consumer, path), { recursive: true });
  }
}

/** Keep the same relative imports when only the UI package is installed. */
export function copyUiBrowserFixtures(source, uiOnly) {
  for (const path of [browserHelper, uiSpec]) {
    cpSync(join(source, path), join(uiOnly, path));
  }
  return uiSpec;
}
