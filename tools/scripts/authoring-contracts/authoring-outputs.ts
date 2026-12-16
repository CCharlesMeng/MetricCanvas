import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizePageDocument, versionPolicy } from '../../../packages/page/src/internal.ts';
import { authoringPresentationPolicy } from './export-authoring-presentation-policy';
import {
  authoredAgentConformance,
  authoredAgentModelDecision,
  authoredAgentStepEvent,
  authoredBusinessTermResolution,
  authoredPageBuildArtifact,
  authoredPageBuildSpec,
  authoredRelayPageArtifactEnvelope,
  authoringContractRoot,
  authoringContractVersion,
  json,
  legacyContract,
  type OutputMap,
  repoRoot,
  sha256,
} from './shared';

const staticAuthoredFiles = [
  'platform-v2-protocol.md',
  'publication-contract.ts',
  'publication-conformance.json',
  'authoring-turn.schema.json',
  'authoring-turn.conformance.json',
  'authoring-turn-contract.ts',
  'authoring-turn-protocol.md',
  'authoring-turn.bytes.json',
  'source-description.schema.json',
  'authoring-data-mapping-protocol.md',
  'source-format.conformance.json',
  'section-patterns.json',
  'page-structure-plan.schema.json',
] as const;

async function buildNormalizedBuildPageConformance(): Promise<string> {
  // 历史预期仍冻结并核验摘要；当前契约显式投影已批准的版本/展示与数值容错差异，
  // 不从 Python 或浏览器构造器的输出反向更新业务预期。
  const buildPageVector: {
    expected: { document: Record<string, unknown> };
    pageValidationErrorCases: Array<{ case: string; expectedIssues: unknown }>;
    pageValidationSuccessCases?: Array<{ case: string }>;
  } = JSON.parse(await legacyContract('build-page-conformance.json'));
  const normalizedBuildPage = normalizePageDocument({
    ...buildPageVector.expected.document,
    schemaVersion: versionPolicy.current,
  });
  if (!normalizedBuildPage.ok) {
    throw new Error(`历史页面期望无法升级: ${JSON.stringify(normalizedBuildPage.errors)}`);
  }
  buildPageVector.expected.document = {
    ...normalizedBuildPage.document,
    schemaVersion: versionPolicy.current,
  };
  // This frozen small-count fixture now declares raw numeric presentation explicitly,
  // so widgets cannot apply legacy implicit 万 scaling. Keep the historical input intact.
  for (const source of Object.values(normalizedBuildPage.document.dataSources) as Array<{
    fields: Record<string, { role: string; type: string; defaultFormat?: string }>;
  }>) {
    for (const field of Object.values(source.fields)) {
      if (field.role === 'measure' && field.type === 'number' && !field.defaultFormat) {
        field.defaultFormat = 'number';
      }
    }
  }
  // 旧版把非空数值度量的 null 和数字字符串当成整页失败；当前两例必须成功。
  const tolerantCases = new Set(['result-row-null-not-allowed', 'result-row-type-mismatch']);
  buildPageVector.pageValidationSuccessCases = buildPageVector.pageValidationErrorCases
    .filter((item: { case: string }): boolean => tolerantCases.has(item.case))
    .map(
      ({ expectedIssues: _historicalErrors, ...item }: { expectedIssues: unknown; case: string }): { case: string } =>
        item,
    );
  buildPageVector.pageValidationErrorCases = buildPageVector.pageValidationErrorCases.filter(
    (item: { case: string }): boolean => !tolerantCases.has(item.case),
  );
  return json(buildPageVector);
}

/** Build authored schemas, exported conformance vectors, and the authoring manifest. */
export async function buildAuthoringOutputs(): Promise<OutputMap> {
  const outputs: OutputMap = new Map();
  const authoredSchema = await readFile(authoredPageBuildSpec, 'utf8');
  const authoredPublishRequest = await readFile(
    path.join(authoringContractRoot, 'authored/publish-request.schema.json'),
    'utf8',
  );
  const authoredLifecycleRequest = await readFile(
    path.join(authoringContractRoot, 'authored/lifecycle-request.schema.json'),
    'utf8',
  );
  const authoredEditRequest = await readFile(
    path.join(authoringContractRoot, 'authored/page-edit-request.schema.json'),
    'utf8',
  );
  const authoredArtifactSchema = await readFile(authoredPageBuildArtifact, 'utf8');
  const authoredRelayArtifactEnvelopeSchema = await readFile(
    authoredRelayPageArtifactEnvelope,
    'utf8',
  );
  const authoredBusinessTermSchema = await readFile(authoredBusinessTermResolution, 'utf8');
  const authoredModelDecisionSchema = await readFile(authoredAgentModelDecision, 'utf8');
  const authoredStepEventSchema = await readFile(authoredAgentStepEvent, 'utf8');
  const authoredConformanceSchema = await readFile(authoredAgentConformance, 'utf8');
  const analysisIntents = await readFile(
    path.join(authoringContractRoot, 'authored/analysis-intents.json'),
    'utf8',
  );
  const buildPageConformance = await buildNormalizedBuildPageConformance();
  const agentConformance = await legacyContract('agent-conformance.json');
  outputs.set('exported/analysis-intents.json', analysisIntents);
  outputs.set(
    'exported/authoring-presentation-policy.json',
    await authoringPresentationPolicy(repoRoot),
  );
  outputs.set('exported/agent-conformance.json', agentConformance);
  outputs.set('exported/build-page-conformance.json', buildPageConformance);

  const staticEntries = await Promise.all(
    staticAuthoredFiles.map(async (name): Promise<{ file: string; sha256: string }> => ({
      file: `authored/${name}`,
      sha256: sha256(await readFile(path.join(authoringContractRoot, 'authored', name), 'utf8')),
    })),
  );
  outputs.set(
    'manifest.json',
    json({
      authoringContractVersion,
      files: [
        ...staticEntries,
        { file: 'authored/analysis-intents.json', sha256: sha256(analysisIntents) },
        { file: 'authored/page-edit-request.schema.json', sha256: sha256(authoredEditRequest) },
        { file: 'authored/lifecycle-request.schema.json', sha256: sha256(authoredLifecycleRequest) },
        { file: 'authored/publish-request.schema.json', sha256: sha256(authoredPublishRequest) },
        { file: 'authored/agent-conformance.schema.json', sha256: sha256(authoredConformanceSchema) },
        { file: 'authored/agent-model-decision.schema.json', sha256: sha256(authoredModelDecisionSchema) },
        { file: 'authored/agent-step-event.schema.json', sha256: sha256(authoredStepEventSchema) },
        { file: 'authored/business-term-resolution.schema.json', sha256: sha256(authoredBusinessTermSchema) },
        { file: 'authored/page-build-artifact.schema.json', sha256: sha256(authoredArtifactSchema) },
        { file: 'authored/relay-page-artifact-envelope.schema.json', sha256: sha256(authoredRelayArtifactEnvelopeSchema) },
        { file: 'authored/page-build-spec.schema.json', sha256: sha256(authoredSchema) },
        { file: 'exported/analysis-intents.json', sha256: sha256(analysisIntents) },
        { file: 'exported/agent-conformance.json', sha256: sha256(agentConformance) },
        { file: 'exported/build-page-conformance.json', sha256: sha256(buildPageConformance) },
      ],
    }),
  );
  return outputs;
}
