/** Explicit service/confirmation substitute; dev lab dynamically imports this module. */
import { canonicalizeJson, type PageDocument, resolvePageParams } from '@metriccanvas/page';
import vectors from '../../../../metriccanvas-authoring/contracts/authored/publication-conformance.json';
import {
  type Candidate,
  type Confirmation,
  candidateReviewPayload,
  type LookupOutcome,
  type MutationRequest,
} from '../../../../metriccanvas-authoring/contracts/authored/publication-contract';
import type {
  HumanConfirmationPort,
  PublicationPort,
} from '../../src/lib/workbench/publishing/authoring-publication';
import { requireFixtureValue } from '../support/require-fixture-value';

type FixtureSources = Record<
  string,
  { source: { type: string; query: { paramBindings: Record<string, unknown> } } }
>;

interface PublicationFixture {
  port: PublicationPort;
  human: HumanConfirmationPort;
  identity: { actorId: string; workspaceId: string };
  ref: Candidate['ref']['source'];
  document: PageDocument;
  setMode: (value: string) => void;
  counts: () => Record<'prepare' | 'revise' | 'publish' | 'human' | 'lookup' | 'release', number>;
  advanceHead: () => void;
}

const clone = <T>(v: T): T => structuredClone(v);
const hash = (v: unknown): string => canonicalizeJson(v);

function applyParameterSelection(
  candidate: Candidate,
  selection: { parameterId: string; selected: boolean },
): void {
  const summary = requireFixtureValue(
    candidate.parameterSummary.find((p): boolean => p.parameterId === selection.parameterId),
    '参数摘要',
  );
  const dataSources = candidate.document.dataSources as FixtureSources;
  if (!selection.selected) {
    summary.selected = false;
    summary.valueState = 'not-selected';
    delete summary.defaultValue;
    candidate.document.params = (candidate.document.params as Array<{ id: string }>).filter(
      (p): boolean => p.id !== selection.parameterId,
    );
    for (const ds of Object.values(dataSources)) {
      if (ds.source.query?.paramBindings) {
        delete ds.source.query.paramBindings[selection.parameterId];
      }
    }
    return;
  }
  if (summary.selected) {
    return;
  }
  const originalCandidate = publicationExample();
  Object.assign(
    summary,
    clone(
      requireFixtureValue(
        originalCandidate.parameterSummary.find(
          (p): boolean => p.parameterId === selection.parameterId,
        ),
        '原始参数摘要',
      ),
    ),
  );
  (candidate.document.params as unknown[]).push(
    clone(
      requireFixtureValue(
        (originalCandidate.document.params as Array<{ id: string }>).find(
          (p): boolean => p.id === selection.parameterId,
        ),
        '原始参数声明',
      ),
    ),
  );
  const originalSources = originalCandidate.document.dataSources as FixtureSources;
  for (const [id, ds] of Object.entries(dataSources)) {
    const binding = originalSources[id].source.query?.paramBindings?.[selection.parameterId];
    if (binding) {
      ds.source.query.paramBindings[selection.parameterId] = clone(binding);
    }
  }
}

function clearRetainedDimensionDefaults(candidate: Candidate): void {
  if (candidate.retainDimensionValues) {
    return;
  }
  for (const p of candidate.parameterSummary.filter((item): boolean => item.selected)) {
    p.valueState = 'missing';
    delete p.defaultValue;
    const declaration = (
      candidate.document.params as Array<{ id: string; default?: unknown }>
    ).find((d): boolean => d.id === p.parameterId);
    if (declaration) {
      delete declaration.default;
    }
  }
}

export function publicationExample(id = 'candidate-dimension-bindings'): Candidate {
  return clone(
    requireFixtureValue(
      vectors.cases.find((v): boolean => v.id === id),
      '发布用例',
    ).input,
  ) as Candidate;
}
export function createPublicationFixture(): PublicationFixture {
  let candidate = publicationExample();
  let version = 0;
  let token = 0;
  let mode = 'success';
  let latest = clone(candidate.ref.source);
  const original = clone(candidate.document);
  const identity = { actorId: 'developer-1', workspaceId: 'local' };
  const proofs = new Map<string, Confirmation>();
  const results = new Map<string, { request: MutationRequest; result: LookupOutcome }>();
  const counts = {
    prepare: 0,
    revise: 0,
    publish: 0,
    human: 0,
    lookup: 0,
    release: 0,
  };
  function seal(c: Candidate): Candidate {
    c.contentHash = hash(c.document);
    c.canonicalization = 'fixture-json/1';
    c.reviewCanonicalization = 'fixture-json/1';
    c.reviewHash = hash(candidateReviewPayload(c));
    return c;
  }
  seal(candidate);
  const port: PublicationPort = {
    available: true,
    async readSource(ref): ReturnType<PublicationPort['readSource']> {
      if (hash(ref) !== hash(latest)) {
        throw Error('REVISION_CONFLICT');
      }
      return { ref: clone(ref), document: clone(original) };
    },
    async verifyCandidate(c): Promise<boolean> {
      return (
        !['expired', 'forbidden', 'lease'].includes(mode) &&
        hash(c.ref) === hash(candidate.ref) &&
        c.contentHash === hash(c.document) &&
        c.reviewHash === hash(candidateReviewPayload(c))
      );
    },
    async verifyResult(req, result): Promise<boolean> {
      const saved = results.get(req.context.operationId);
      return (
        mode !== 'bad-result' &&
        !!saved &&
        hash(saved.request) === hash(req) &&
        hash(saved.result) === hash(result)
      );
    },
    async mutate(request): Promise<LookupOutcome> {
      const old = results.get(request.context.operationId);
      if (old) {
        return clone(old.result);
      }
      counts[request.kind]++;
      let result: LookupOutcome;
      if (mode === 'conflict') {
        result = {
          status: 'rejected',
          operationKind: request.kind,
          operationId: request.context.operationId,
          code: 'REVISION_CONFLICT',
          retryable: false,
        };
      } else if (request.kind === 'publish') {
        const proof = proofs.get(request.confirmationToken);
        result =
          !proof ||
          hash(proof.candidate) !== hash(candidate.ref) ||
          ['expired', 'lease'].includes(mode)
            ? {
                status: 'rejected',
                operationKind: 'publish',
                operationId: request.context.operationId,
                code: 'CONFIRMATION_INVALID',
                retryable: false,
              }
            : {
                status: 'completed',
                operationKind: 'publish',
                operationId: request.context.operationId,
                template: {
                  templateId: 'immutable-template',
                  templateRevisionId: 'template-version',
                  source: clone(candidate.ref.source),
                },
              };
      } else {
        if (request.kind === 'prepare') {
          candidate = publicationExample(
            mode === 'blocking' ? 'blocking-candidate-readable' : 'candidate-dimension-bindings',
          );
          candidate.retainDimensionValues = request.retainDimensionValues;
        } else {
          if (request.corrections.retainDimensionValues !== undefined) {
            candidate.retainDimensionValues = request.corrections.retainDimensionValues;
          }
          // Canned provider corrections for tests; production never imports this logic.
          for (const selection of request.corrections.parameterSelections ?? []) {
            applyParameterSelection(candidate, selection);
          }
        }
        clearRetainedDimensionDefaults(candidate);
        candidate.ref.candidateVersion = `version-${++version}`;
        seal(candidate);
        result = {
          status: 'completed',
          operationKind: request.kind,
          operationId: request.context.operationId,
          candidate: clone(candidate),
        };
      }
      results.set(request.context.operationId, { request: clone(request), result: clone(result) });
      if (mode === 'lost-ack') {
        throw Error('回执丢失');
      }
      return clone(result);
    },
    async lookup(req): Promise<LookupOutcome> {
      counts.lookup++;
      return clone(
        results.get(req.context.operationId)?.result ?? {
          status: 'not-applied',
          operationKind: req.kind,
          operationId: req.context.operationId,
          retrySafe: true,
        },
      );
    },
    async release(): Promise<void> {
      counts.release++;
    },
    execution: {
      async execute(req): ReturnType<PublicationPort['execution']['execute']> {
        const declarations = candidate.document.params as Array<{
          id: string;
          required: boolean;
          default?: unknown;
        }>;
        if (
          declarations.some(
            (p): boolean =>
              p.required && req.explicitInputs[p.id] === undefined && p.default === undefined,
          )
        ) {
          return { status: 'rejected', code: 'EXECUTION_REJECTED' };
        }
        const appliedInputs = Object.fromEntries(
          declarations
            .filter(
              (p): boolean => req.explicitInputs[p.id] !== undefined || p.default !== undefined,
            )
            .map((p): [string, unknown] => [p.id, req.explicitInputs[p.id] ?? p.default]),
        );
        const resolved = resolvePageParams(candidate.document, appliedInputs);
        if (!resolved.ok) {
          return { status: 'rejected', code: 'EXECUTION_REJECTED' };
        }
        const sources = Object.entries(candidate.document.dataSources as FixtureSources).filter(
          ([, ds]): boolean => ds.source.type === 'query',
        );
        return {
          status: 'success',
          target: clone(req.target),
          operationId: req.operationId,
          executionId: 'fixture-execution',
          conditionKey: 'fixture-condition',
          document: resolved.document,
          appliedInputs,
          filterValues: {
            'region-filter': {
              type: 'dimension',
              dimension: 'region',
              values: appliedInputs.regions ?? [],
            },
          },
          dataSources: Object.fromEntries(
            sources.map(
              ([id]): [
                string,
                { status: string; rows: never[]; totalCount: number; conditionKey: string },
              ] => [
                id,
                { status: 'success', rows: [], totalCount: 0, conditionKey: 'fixture-condition' },
              ],
            ),
          ),
        };
      },
    },
  };
  const human: HumanConfirmationPort = {
    async confirm(c, who): ReturnType<HumanConfirmationPort['confirm']> {
      counts.human++;
      const proof: Confirmation = {
        ...who,
        candidate: clone(c.ref),
        source: clone(c.ref.source),
        retainDimensionValues: c.retainDimensionValues,
        contentHash: c.contentHash,
        canonicalization: c.canonicalization,
        reviewHash: c.reviewHash,
        reviewCanonicalization: c.reviewCanonicalization,
        leaseId: c.leaseId,
        expiresAt: c.expiresAt,
        proof: `fixture-proof-${++token}`,
      };
      proofs.set(proof.proof, proof);
      return { token: proof.proof, confirmation: clone(proof) };
    },
    async verify(proof, c, who): Promise<boolean> {
      return (
        mode !== 'bad-proof' &&
        hash(proofs.get(proof.proof)) === hash(proof) &&
        hash(who) === hash(identity) &&
        hash(proof.candidate) === hash(c.ref)
      );
    },
  };
  return {
    port,
    human,
    identity,
    ref: clone(latest),
    document: clone(original) as unknown as PageDocument,
    setMode: (v: string): void => {
      mode = v;
    },
    counts: (): typeof counts => clone(counts),
    advanceHead: (): void => {
      latest = { ...latest, revisionId: 'other-window' };
    },
  };
}
