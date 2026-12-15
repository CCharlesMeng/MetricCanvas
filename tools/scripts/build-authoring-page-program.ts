import { requiredOutput } from './authoring-contracts/output-map';
import { localValidatorOutputs } from './local-authoring/local-authoring-projection';
import { pageSchema } from '../../packages/page/src/schema';
import { deriveProfileAuthoringSchema } from '../../packages/page/src/schema-profile';
import { supportedVersions, versionPolicy } from '../../packages/page/src/version';
import {
  OPERATIONS,
  SELF_TESTS,
  EVALUATION_SCHEMA,
} from '../../metriccanvas-authoring/core/page/product-contract';
import {
  GOVERNANCE_OPERATIONS,
  GOVERNANCE_SELF_TESTS,
} from '../../metriccanvas-authoring/core/page/governance-operations';
import { EXTENSION_OPERATIONS } from '../../metriccanvas-authoring/core/page/extension-contract';
import { extensionSelfTests } from './authoring-extension-self-tests';
import {
  PRESENTATION_OPERATIONS,
  PRESENTATION_SELF_TESTS,
} from '../../metriccanvas-authoring/core/presentation/contract';

/** Build-time only. Reuse stable module IDs, dependency closure and license capture. */
export async function authoringPageProgramOutputs(root: string): Promise<Map<string, string>> {
  const outputs = await localValidatorOutputs(
    root,
    'tools/scripts/authoring-page-program.ts',
    'scripts/authoring-page-program.mjs',
  );
  const licenses = requiredOutput(outputs, 'scripts/THIRD-PARTY-LICENSES.md');
  outputs.delete('scripts/THIRD-PARTY-LICENSES.md');
  outputs.set('scripts/AUTHORING-PAGE-LICENSES.md', licenses);
  outputs.set('evaluation-schema.json', `${JSON.stringify(EVALUATION_SCHEMA, null, 2)}\n`);
  outputs.set(
    'program-info.json',
    `${JSON.stringify({ schemaVersion: versionPolicy.current, node: '>=22' }, null, 2)}\n`,
  );
  outputs.set(
    'version-policy.json',
    JSON.stringify(
      { current: versionPolicy.current, readableVersions: supportedVersions(versionPolicy) },
      null,
      2,
    ) + '\n',
  );
  outputs.set(
    'schema.authoring.report.json',
    JSON.stringify(
      deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, 'report'),
      null,
      2,
    ) + '\n',
  );
  outputs.set(
    'schema.authoring.dashboard.json',
    JSON.stringify(
      deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, 'dashboard'),
      null,
      2,
    ) + '\n',
  );
  outputs.set(
    'operations.json',
    JSON.stringify(
      { ...OPERATIONS, ...EXTENSION_OPERATIONS, ...PRESENTATION_OPERATIONS },
      null,
      2,
    ) + '\n',
  );
  outputs.set(
    'self-tests.json',
    JSON.stringify([...SELF_TESTS, ...extensionSelfTests(), ...PRESENTATION_SELF_TESTS], null, 2) +
      '\n',
  );
  outputs.set('governance-operations.json', `${JSON.stringify(GOVERNANCE_OPERATIONS, null, 2)}\n`);
  outputs.set('governance-self-tests.json', `${JSON.stringify(GOVERNANCE_SELF_TESTS, null, 2)}\n`);
  return outputs;
}

/** Node-only local authoring projection; no Python, repository or runtime npm dependency. */
export async function localAssociationOutputs(root: string): Promise<Map<string, string>> {
  return localValidatorOutputs(
    root,
    'tools/scripts/local-authoring/local-authoring-association.ts',
    'scripts/associate-data.mjs',
  );
}
