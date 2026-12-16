import { createHash } from 'node:crypto';
import { pageSchema } from '../../packages/page/src/schema';
import { parsePage } from '../../packages/page/src/validate';
import { evaluationContextIssue } from '../../metriccanvas-authoring/core/page/evaluation-context';
import { analyzePageData } from '../../metriccanvas-authoring/core/page/analysis-report';
import { rebindPageSource } from '../../metriccanvas-authoring/core/page/source-rebind';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import {
  issue,
  isRecord,
  type AnalysisDocument,
  type AnalysisInput,
  type AnalysisIssue,
  type AnalysisReport,
  type Json,
} from '../../metriccanvas-authoring/core/page/analysis-types';

import type { AnalysisPayload, checkAnalysisInput } from '../../metriccanvas-authoring/core/page/extension-input';
import type { Page } from '../../packages/page/src/page';

type CheckedOperation = Exclude<ReturnType<typeof checkAnalysisInput>, { diagnostics: AnalysisIssue[] }>;

export function rawSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// parsePage already validated the full page. Keep raw grouped declarations for round trips.
function hasDocumentFields(document: Json): document is AnalysisDocument {
  return typeof document.id === 'string' && isRecord(document.dataSources) &&
    Object.values(document.dataSources).every((definition): boolean =>
      isRecord(definition) && isRecord(definition.fields) && isRecord(definition.source),
    );
}

/** Byte hashing and parsing are adapters, kept out of the page-domain pure modules. */
export function prepareAnalysisInput(input: AnalysisPayload):
  | { issues: Json[] }
  | { issues: []; value: AnalysisInput; page: Page } {
  let document: unknown;
  try {
    document = JSON.parse(input.documentJson);
  } catch {
    return {
      issues: [
        issue(
          'ANALYSIS_DOCUMENT_INVALID',
          '/documentJson',
          'The complete original page must be valid JSON',
        ),
      ],
    };
  }
  if (!isRecord(document)) {
    return {
      issues: [
        issue('ANALYSIS_DOCUMENT_INVALID', '/documentJson', 'A complete page object is required'),
      ],
    };
  }
  if (
    input.baseline.source === 'working-copy' &&
    (input.baseline.binding === undefined || input.baseline.workVersion === undefined)
  ) {
    return {
      issues: [
        issue(
          'ANALYSIS_BASELINE_MISMATCH',
          '/baseline',
          'A working-copy baseline requires its full binding and workVersion',
        ),
      ],
    };
  }
  if (rawSha256(input.documentJson) !== input.baseline.documentSha256) {
    return {
      issues: [
        issue(
          'ANALYSIS_BASELINE_MISMATCH',
          '/baseline/documentSha256',
          'Raw UTF-8 bytes differ; a reserialized document hash cannot stand in for the original bytes',
        ),
      ],
    };
  }
  if (
    input.baseline.binding &&
    input.context &&
    canonicalizeJson(input.baseline.binding) !== canonicalizeJson(input.context.binding)
  ) {
    return {
      issues: [
        issue(
          'RESULT_SCOPE_MISMATCH',
          '/context/binding',
          'Page baseline and result context belong to different bindings',
        ),
      ],
    };
  }
  const temporal = evaluationContextIssue('page.validate', {
    document,
    evaluation: input.evaluation,
  });
  if (temporal) {
    return { issues: [temporal] };
  }
  const parsed = parsePage(document, { evaluation: input.evaluation });
  if (!parsed.ok) {
    return { issues: parsed.errors.map((error): Json => ({ ...error })) };
  }
  if (!hasDocumentFields(document)) {
    return { issues: [issue('ANALYSIS_DOCUMENT_INVALID', '/documentJson', 'A complete page object is required')] };
  }
  return {
    issues: [],
    page: parsed.page,
    value: {
      ...input,
      document,
      schema: pageSchema,
      baseline: {
        ...input.baseline,
        pageId: document.id,
        schemaSha256: rawSha256(JSON.stringify(pageSchema)),
        schemaSerialization: 'JSON.stringify(product-page-schema)',
        materialSha256: input.materialText === undefined ? null : rawSha256(input.materialText),
      },
    },
  };
}

type AnalysisResult =
  | { status: 'error'; data: Record<string, never>; diagnostics: Json[] | AnalysisIssue[] }
  | { status: 'error' | 'ok'; data: ReturnType<typeof rebindPageSource>; diagnostics: Json[] }
  | { status: 'error' | 'partial' | 'ok'; data: AnalysisReport; diagnostics: Json[] };

export function invokeAnalysisOperation(checked: CheckedOperation): AnalysisResult {
  const prepared = prepareAnalysisInput(checked.input);
  if (!('value' in prepared)) {
    return { status: 'error', data: {}, diagnostics: prepared.issues };
  }
  try {
    if (checked.operation === 'page.rebind') {
      const data = rebindPageSource({ ...checked.input, ...prepared.value, page: prepared.page });
      return { status: data.issues.length > 0 ? 'error' : 'ok', data, diagnostics: data.issues };
    }
    const { report, issues } = analyzePageData(prepared.value);
    let status: 'error' | 'partial' | 'ok';
    if (issues.length > 0) {
      status = 'error';
    } else if (report.gaps.length > 0 || report.diagnostics.length > 0) {
      status = 'partial';
    } else {
      status = 'ok';
    }
    return { status, data: report, diagnostics: report.diagnostics };
  } catch (cause) {
    return {
      status: 'error',
      data: {},
      diagnostics: [issue('ANALYSIS_INPUT_INVALID', '', String(cause))],
    };
  }
}
