import type { ExecutionBootstrap, ExecutionPort } from '@metriccanvas/engine';
import {
  canonicalizeJson,
  normalizePageDocument,
  resolvePageParams,
  validate,
} from '@metriccanvas/page';
import {
  type Candidate,
  type CandidateRef,
  type Confirmation,
  type Corrections,
  type DraftRef,
  type LookupOutcome,
  type MutationRequest,
  type TemplateRef,
  type VerifiedSource,
  validateCandidateRelations,
  validateConfirmationRelations,
  validateCorrectionsRelations,
  validatePublicationStructure,
  validateResultRelations,
} from '../../../../../../metriccanvas-authoring/contracts/authored/publication-contract';

export type {
  Candidate,
  CandidateRef,
  Confirmation,
  Corrections,
  DraftRef,
  LookupOutcome,
  MutationRequest,
  TemplateRef,
  VerifiedSource,
};

export interface PublicationIdentity {
  actorId: string;
  workspaceId: string;
}

/** Explicit trusted adapters. No production HTTP/proof/hash/clock implementation is inferred. */
export interface PublicationPort {
  available: boolean;
  execution: ExecutionPort;
  readSource: (ref: DraftRef, signal: AbortSignal) => Promise<VerifiedSource>;
  mutate: (request: MutationRequest, signal: AbortSignal) => Promise<LookupOutcome>;
  lookup: (request: MutationRequest, signal: AbortSignal) => Promise<LookupOutcome>;
  verifyCandidate: (
    candidate: Candidate,
    source: VerifiedSource,
    signal: AbortSignal,
  ) => Promise<boolean>;
  verifyResult: (
    request: MutationRequest,
    result: LookupOutcome,
    signal: AbortSignal,
  ) => Promise<boolean>;
  release: (ref: CandidateRef) => Promise<void>;
}

export interface HumanConfirmationPort {
  /** Called only by the explicit review confirmation action, never a chat affirmative. */
  confirm: (
    candidate: Candidate,
    identity: PublicationIdentity,
    signal: AbortSignal,
  ) => Promise<{ token: string; confirmation: Confirmation }>;
  verify: (
    confirmation: Confirmation,
    candidate: Candidate,
    identity: PublicationIdentity,
    signal: AbortSignal,
  ) => Promise<boolean>;
}

const unavailable = async (): Promise<never> => {
  throw Error('CAPABILITY_UNAVAILABLE：发布管理服务尚未接通。');
};

export const unavailablePublicationPort: PublicationPort = {
  available: false,
  readSource: unavailable,
  mutate: unavailable,
  lookup: unavailable,
  verifyCandidate: unavailable,
  verifyResult: unavailable,
  release: unavailable,
  execution: { execute: unavailable },
};

export const unavailableHumanConfirmation: HumanConfirmationPort = {
  confirm: unavailable,
  verify: unavailable,
};

export interface PublicationSnapshot {
  phase: 'idle' | 'busy' | 'review' | 'unknown' | 'published' | 'stale' | 'error';
  message: string;
  candidate: Candidate | null;
  preview: ExecutionBootstrap | null;
  published: TemplateRef | null;
}

export interface AuthoringPublicationOptions {
  port: PublicationPort;
  human: HumanConfirmationPort;
  id?: () => string;
  identity: () => PublicationIdentity;
  synchronizedRef: () => DraftRef;
  scope: () => string;
}

export function sameCanonicalJson(a: unknown, b: unknown): boolean {
  return canonicalizeJson(a) === canonicalizeJson(b);
}

export function isValidPageStructure(value: unknown): boolean {
  return validate(value).length === 0;
}

export const publicationStructureOptions = { validatePageStructure: isValidPageStructure };

export function requireNoPublicationIssues(issues: Array<{ code: string; path: string }>): void {
  if (issues.length) {
    throw Error(`${issues[0].code}：${issues[0].path}`);
  }
}

export function assertValidCorrections(corrections: Corrections, candidate: Candidate): void {
  requireNoPublicationIssues(validatePublicationStructure('Corrections', corrections));
  requireNoPublicationIssues(validateCorrectionsRelations(corrections, candidate));
}

export function assertValidCandidateAgainstSource(
  candidate: Candidate,
  source: VerifiedSource,
): void {
  if (!sameCanonicalJson(source.ref, candidate.ref.source)) {
    throw Error('SOURCE_MISMATCH');
  }
  requireNoPublicationIssues(
    validateCandidateRelations(candidate, { validatePage: isValidPageStructure, source }),
  );
}

export function assertValidOutcomeForRequest(
  request: MutationRequest,
  result: LookupOutcome,
): void {
  requireNoPublicationIssues(
    validatePublicationStructure('LookupOutcome', result, publicationStructureOptions),
  );
  requireNoPublicationIssues(validateResultRelations(request, result));
}

export function assertValidHumanConfirmation(
  confirmation: Confirmation,
  token: string,
  candidate: Candidate,
  identity: PublicationIdentity,
): void {
  if (!token) {
    throw Error('缺少可信人工确认证明。');
  }
  requireNoPublicationIssues(validatePublicationStructure('Confirmation', confirmation));
  requireNoPublicationIssues(validateConfirmationRelations(confirmation, candidate, identity));
}

export function assertPreviewMatchesCandidate(
  candidate: Candidate,
  result: ExecutionBootstrap,
): void {
  const original = normalizePageDocument(candidate.document);
  const rendered = normalizePageDocument(result.document);
  const expectedPreview =
    candidate.document.schemaVersion === '6.5'
      ? resolvePageParams(candidate.document, Object.fromEntries(result.params))
      : null;
  const expectedDocument = expectedPreview?.ok
    ? normalizePageDocument(expectedPreview.document)
    : original;
  if (!original.ok || !rendered.ok || !expectedDocument.ok) {
    throw Error('候选预览内容与评审版本不一致。');
  }
  if (expectedPreview && !expectedPreview.ok) {
    throw Error('候选预览内容与评审版本不一致。');
  }
  if (!sameCanonicalJson(expectedDocument.document, rendered.document)) {
    throw Error('候选预览内容与评审版本不一致。');
  }
}

export function formatPublicationError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
