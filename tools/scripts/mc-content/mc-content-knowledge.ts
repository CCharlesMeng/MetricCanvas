import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  versionPolicy,
  requiredMinorVersion,
  pageCapabilities,
} from '../../../packages/page/src/version';
import { type OutputMap as Outputs, requiredOutput } from '../authoring-contracts/output-map';
import {
  localPageReference,
  referenceProjection,
} from '../local-authoring/local-authoring-projection';
import { localAuthoringKnowledge } from '../local-authoring/local-authoring-knowledge';
import {
  decodeKnowledge,
  knowledgeSelection,
} from '../local-authoring/local-authoring-knowledge-core';

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Both consumers use the product reference, never an installed Skill directory. */
export async function addMcKnowledge(
  root: string,
  outputs: Outputs,
  product: Outputs,
  raw: {
    componentCatalog: Array<{ type: string }>;
    authoringCapabilities: Record<string, object>;
  },
): Promise<void> {
  const reference = localPageReference(referenceProjection(product));
  for (const [file, text] of reference) {
    outputs.set(`references/page-metadata/${file}`, text);
  }
  const knowledge = await localAuthoringKnowledge(root, reference);
  for (const [file, text] of knowledge) {
    outputs.set(file, text);
  }
  for (const scene of ['business-report', 'usage-report']) {
    const page: unknown = JSON.parse(
      await readFile(
        path.join(root, `packages/page/fixtures/compat/mc-layout-${scene}.json`),
        'utf8',
      ),
    );
    const projected = referenceProjection(
      new Map([[`page/reference/examples/${scene}.json`, json(page)]]),
    );
    outputs.set(`examples/${scene}.json`, requiredOutput(projected, `examples/${scene}.json`));
  }
  const model = decodeKnowledge(requiredOutput(knowledge, 'references/authoring-knowledge/model.json'));
  for (const id of Object.keys(model.topics)) {
    outputs.set(`knowledge/${id}.json`, json(knowledgeSelection(model, [id])));
  }
  for (const entry of raw.componentCatalog) {
    const id = entry.type;
    const topic = `${id}.overview`;
    if (!Object.hasOwn(model.topics, topic) || !model.topics[topic]) {
      throw new Error(`Component knowledge missing: ${id}`);
    }
    outputs.set(
      `components/${id}.json`,
      json({
        ...entry,
        renderable: true,
        ...raw.authoringCapabilities[id],
        knowledge: topic,
        reference: model.modules[id].file,
        versionPolicy: 'protocol/version-policy',
        currentWriter: model.schemaVersion,
        exampleVersionRequirements: model.modules[id].examples.map((file): object =>
          exampleVersion(outputs, file),
        ),
        note: 'Renderable, assembled and data_editable are independent. Product capability floors are checked by inspect_schema.',
      }),
    );
  }
}

/** Independent denominator: the maintained product map, not generated output keys. */
export async function knowledgeDenominator(root: string): Promise<unknown> {
  return JSON.parse(
    await readFile(path.join(root, 'docs/page-metadata/reference-map.json'), 'utf8'),
  );
}

function exampleVersion(outputs: Outputs, file: string): object {
  const document: unknown = JSON.parse(requiredOutput(outputs, file));
  return {
    file,
    requiredVersion: `${versionPolicy.major}.${requiredMinorVersion(document)}`,
    capabilities: Object.entries(pageCapabilities)
      .filter(([, capability]): number => capability.usedAt(document).length)
      .map(([id, capability]): { id: string; minor: number; description: string } => ({
        id,
        minor: capability.minor,
        description: capability.description,
      })),
    scope:
      'complete example; actual used fields determine the floor, independently of readableVersions',
  };
}
