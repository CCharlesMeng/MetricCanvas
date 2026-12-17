import { upgradePageDocument } from '../../../packages/page/src/upgrade/upgrade-document';

export const featureConformancePages = ['business-result-metrics', 'rep-business-result'] as const;

// Published resource IDs survive migration of the source page to the component envelope.
const retainedIocComponentFixtures = new Set([
  'key-office-filter-demo',
  'key-office-filter-target',
  'key-office-priority-demo',
  'key-office-priority-target',
]);

export function appendIocComponentFixtures(
  fixtures: Map<string, unknown>,
  outputs: Map<string, string>,
): void {
  // Exercise every existing IOC property through the new envelope as well as legacy input.
  for (const [name, document] of Array.from(fixtures)) {
    if (
      !(document as { iocHeader?: unknown }).iocHeader &&
      !retainedIocComponentFixtures.has(name)
    ) {
      continue;
    }
    const upgraded = upgradePageDocument(document);
    if (!upgraded.ok) {
      throw Error(JSON.stringify(upgraded.errors));
    }
    const key = `ioc-component-${name}`;
    fixtures.set(key, upgraded.document);
    outputs.set(
      `page/conformance/valid/${key}.json`,
      `${JSON.stringify(upgraded.document, null, 2)}\n`,
    );
  }
}
