import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import type { JsonObject } from '../packages/page/src/query';
import { pageSchema, validate } from '../packages/page/src/internal';
import {
  buildPublicationSchema,
  publicationSchemaId,
  validatePublicationStructure,
  validateCandidateRelations,
  validateConfirmationRelations,
  validateCorrectionsRelations,
  validateResultRelations,
  candidateReviewPayload,
  reviewFields,
  type Candidate,
  type Confirmation,
  type Corrections,
  type LookupOutcome,
  type MutationRequest,
  type VerifiedSource,
  type DefinitionName,
  type Request,
} from '../metriccanvas-authoring/contracts/authored/publication-contract';
const require = createRequire(new URL('../packages/page/package.json', import.meta.url));
const Ajv: typeof import('ajv/dist/2020.js').default = require('ajv/dist/2020.js').default;
const ajv = new Ajv({ strict: false, allErrors: true });
const schema = buildPublicationSchema(pageSchema);
ajv.addSchema(schema);
const PageAjv: typeof import('ajv').default = require('ajv').default;
const pageCheck = new PageAjv({ strict: false }).compile(pageSchema);
interface PublicationCase {
  id: string;
  definition: DefinitionName;
  input: JsonObject;
  expected: { structure: boolean; relations?: boolean };
  context?: {
    source?: VerifiedSource;
    candidate?: Candidate;
    identity?: { actorId: string; workspaceId: string };
    request?: MutationRequest;
  };
}
type CorruptedCandidate = { [K in keyof Candidate]: Candidate[K] | null };

const vectors: { cases: PublicationCase[] } = JSON.parse(
  readFileSync('metriccanvas-authoring/contracts/authored/publication-conformance.json', 'utf8'),
);
const validatePage = (value: unknown): boolean => validate(value).length === 0;
const example = {
  kind: 'read',
  ref: {
    candidateId: 'c',
    candidateVersion: 'v',
    source: { pageId: 'p', revisionId: 'r', resourceId: 's' },
  },
} satisfies Request;

describe('publication/1 single-author contract', (): void => {
  it('retains inferred consumer types and exact emitted snapshots', (): void => {
    expect(validatePublicationStructure('Request', example)).toEqual([]);
    expect(
      JSON.parse(readFileSync('contracts/metriccanvas/authoring/publication.schema.json', 'utf8')),
    ).toEqual(schema);
    expect(
      readFileSync('contracts/metriccanvas/authoring/publication-conformance.json', 'utf8'),
    ).toEqual(
      readFileSync(
        'metriccanvas-authoring/contracts/authored/publication-conformance.json',
        'utf8',
      ),
    );
    expect(
      readFileSync(
        'metriccanvas-authoring/contract-snapshot/authoring/publication.schema.json',
        'utf8',
      ),
    ).toEqual(readFileSync('contracts/metriccanvas/authoring/publication.schema.json', 'utf8'));
  });
  for (const vector of vectors.cases) {
    it(vector.id, (): void => {
      const check = ajv.compile({ $ref: `${publicationSchemaId}#/$defs/${vector.definition}` });
      expect(Boolean(check(vector.input)), JSON.stringify(check.errors)).toBe(
        vector.expected.structure,
      );
      expect(
        validatePublicationStructure(vector.definition, vector.input, {
          validatePageStructure: pageCheck,
        }).length === 0,
      ).toBe(vector.expected.structure);
      if (vector.expected.relations === undefined) {
        return;
      }
      // Relationship fixtures have passed the structural checks above.
      const context: NonNullable<PublicationCase['context']> = vector.context ?? {};
      let errors: ReturnType<typeof validateCandidateRelations>;
      if (vector.definition === 'Candidate') {
        errors = validateCandidateRelations(vector.input as Candidate, {
          validatePage,
          ...context,
        });
      } else if (vector.definition === 'Confirmation') {
        errors = validateConfirmationRelations(
          vector.input as Confirmation,
          requiredFixture(context.candidate, 'confirmation candidate'),
          requiredFixture(context.identity, 'confirmation identity'),
        );
      } else if (vector.definition === 'Corrections') {
        errors = validateCorrectionsRelations(
          vector.input as Corrections,
          requiredFixture(context.candidate, 'corrections candidate'),
        );
      } else {
        errors = validateResultRelations(
          requiredFixture(context.request, 'mutation request'),
          vector.input as LookupOutcome,
        );
      }
      expect(errors.length === 0, JSON.stringify(errors)).toBe(vector.expected.relations);
    });
  }
  it('review payload includes all eleven frozen fields and excludes document/hash outputs', (): void => {
    const candidate = requiredFixture(
      vectors.cases.find((v: { id: string }): boolean => v.id === 'candidate-dimension-bindings'),
      'candidate-dimension-bindings',
    ).input as Candidate;
    const payload = candidateReviewPayload(candidate);
    expect(Object.keys(payload)).toEqual([...reviewFields]);
    expect(reviewFields).toHaveLength(11);
    for (const key of reviewFields) {
      const changed = structuredClone(candidate);
      (changed as CorruptedCandidate)[key] = null;
      expect(candidateReviewPayload(changed)).not.toEqual(payload);
    }
    for (const key of ['document', 'reviewHash', 'reviewCanonicalization'] as const) {
      const changed = structuredClone(candidate);
      (changed as CorruptedCandidate)[key] = null;
      expect(candidateReviewPayload(changed)).toEqual(payload);
    }
    payload.ref.candidateId = 'changed';
    expect(candidate.ref.candidateId).toBe('candidate-1');
  });
});
