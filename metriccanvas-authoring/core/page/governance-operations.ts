/**
 * Profile-pack Node operations (`page.lint` and `table.scaffold`) sharing the exact
 * product validator, Table Capability Linter, and deterministic table scaffold.
 */
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { validate } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import {
  scaffoldTablePage,
  type TableScaffoldIntent,
  type TableScaffoldKind,
} from './table-scaffold';

export interface OperationReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

const VALID_SCAFFOLD_KINDS = new Set<TableScaffoldKind>([
  'multi-metric-paged-join',
  'multi-metric-record-join',
  'multi-object-paged-union',
  'pinned-summary',
]);

const FINDING_SCHEMA = {
  type: 'object',
  properties: {
    severity: { enum: ['warning', 'precondition'] },
    code: { type: 'string' },
    path: { type: 'string' },
    message: { type: 'string' },
    relatedPaths: { type: 'array', items: { type: 'string' } },
    fixOptions: { type: 'array', items: { type: 'string' } },
  },
  required: ['severity', 'code', 'path', 'message'],
};

export const GOVERNANCE_OPERATIONS = {
  'page.lint': {
    inputSchema: {
      type: 'object',
      properties: { document: {} },
      required: ['document'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'warnings', 'runtimePreconditions'],
    },
    errorCodes: ['INVALID_REQUEST', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
  'table.scaffold': {
    inputSchema: {
      type: 'object',
      properties: {
        kind: { enum: [...VALID_SCAFFOLD_KINDS] },
        pageId: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        mainObjectType: { type: 'string', minLength: 1 },
        supplementObjectType: { type: 'string', minLength: 1 },
        joinKey: {
          type: 'object',
          properties: {
            field: { type: 'string', minLength: 1 },
            queryField: { type: 'string', minLength: 1 },
            label: { type: 'string', minLength: 1 },
          },
          required: ['field', 'queryField'],
          additionalProperties: false,
        },
        recordKey: {
          type: 'object',
          properties: {
            field: { type: 'string', minLength: 1 },
            queryField: { type: 'string', minLength: 1 },
            label: { type: 'string', minLength: 1 },
          },
          required: ['field', 'queryField'],
          additionalProperties: false,
        },
        searchField: { type: 'string', minLength: 1 },
        defaultSortField: { type: 'string', minLength: 1 },
        pageSize: { type: 'integer', minimum: 1 },
        columns: { type: 'array', items: { type: 'object' } },
      },
      required: ['kind', 'pageId', 'title'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { const: true },
        schemaVersion: { type: 'string' },
        document: { type: 'object' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'schemaVersion', 'document', 'warnings', 'runtimePreconditions'],
    },
    errorCodes: ['INVALID_REQUEST', 'SCAFFOLD_VALIDATION_FAILED'],
    sideEffects: 'none' as const,
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function runPageLint(input: Record<string, unknown>): OperationReceipt {
  if (!isObject(input.document)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'INVALID_REQUEST', path: '/document', message: 'Expected a page document object' }],
    };
  }
  const report = lintPageTables(input.document);
  const diagnostics = report.warnings.map((w) => ({
    code: w.code,
    path: w.path,
    message: w.message,
    ...(w.relatedPaths ? { relatedPaths: [...w.relatedPaths] } : {}),
    ...(w.fixOptions ? { fixOptions: [...w.fixOptions] } : {}),
  }));
  return {
    status: report.ok ? 'ok' : 'partial',
    data: {
      ok: report.ok,
      warnings: report.warnings,
      runtimePreconditions: report.runtimePreconditions,
    },
    diagnostics,
  };
}

function runTableScaffold(input: Record<string, unknown>): OperationReceipt {
  const kind = input.kind;
  const pageId = input.pageId;
  const title = input.title;
  if (
    typeof kind !== 'string' ||
    !VALID_SCAFFOLD_KINDS.has(kind as TableScaffoldKind) ||
    typeof pageId !== 'string' ||
    !pageId.trim() ||
    typeof title !== 'string' ||
    !title.trim()
  ) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/',
          message:
            'kind must be one of multi-metric-paged-join | multi-metric-record-join | multi-object-paged-union | pinned-summary, and pageId/title must be non-empty strings',
        },
      ],
    };
  }
  const document = scaffoldTablePage(input as unknown as TableScaffoldIntent);
  const errors = validate(document);
  if (errors.length > 0) {
    return {
      status: 'error',
      data: {},
      diagnostics: errors.map((e) => ({ code: 'SCAFFOLD_VALIDATION_FAILED', path: e.path, message: e.message })),
    };
  }
  const lint = lintPageTables(document);
  return {
    status: 'ok',
    data: {
      ok: true,
      schemaVersion: versionPolicy.current,
      document,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
    },
    diagnostics: [],
  };
}

export function runGovernanceOperation(
  operation: string,
  input: Record<string, unknown>,
): OperationReceipt {
  if (operation === 'page.lint') return runPageLint(input ?? {});
  if (operation === 'table.scaffold') return runTableScaffold(input ?? {});
  return {
    status: 'error',
    data: {},
    diagnostics: [{ code: 'INVALID_REQUEST', path: '/', message: `Unknown operation: ${operation}` }],
  };
}

const cleanLintPage = {
  schemaVersion: versionPolicy.current,
  id: 'lint-self-test',
  layout: 'dashboard',
  dataSources: {},
  sections: [{ id: 's1', components: [{ id: 't1', type: 'text', props: { body: 'ok' }, layout: { span: 12 } }] }],
};

export const GOVERNANCE_SELF_TESTS = [
  { operation: 'page.lint', input: { document: cleanLintPage }, expectedStatus: 'ok' },
  { operation: 'page.lint', input: { document: null }, expectedStatus: 'error' },
  {
    operation: 'table.scaffold',
    input: { kind: 'multi-metric-paged-join', pageId: 'self-test-join', title: '自检多指标联查表' },
    expectedStatus: 'ok',
  },
  {
    operation: 'table.scaffold',
    input: { kind: 'unknown-kind', pageId: 'bad', title: 'bad' },
    expectedStatus: 'error',
  },
];
