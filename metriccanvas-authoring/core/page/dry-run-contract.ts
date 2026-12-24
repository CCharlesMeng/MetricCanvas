/**
 * Operation descriptor for `page.dry-run` (kept separate from runtime execution so
 * bundled `cli.mjs` does not carry JSON Schema descriptor prose).
 */
export const DRY_RUN_OPERATION = {
  'page.dry-run': {
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        patch: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              op: { enum: ['add', 'remove', 'replace', 'move', 'copy', 'test'] },
              path: { type: 'string' },
              from: { type: 'string' },
              value: {},
            },
            required: ['op', 'path'],
          },
        },
        expectedLayout: { enum: ['dashboard', 'report'] },
        evaluation: {
          type: 'object',
          properties: { instant: { type: 'string' }, timeZone: { type: 'string' } },
          required: ['instant', 'timeZone'],
          additionalProperties: false,
        },
        sampleRowsBySource: {
          type: 'object',
          additionalProperties: { type: 'array', items: { type: 'object' } },
        },
        intentCheck: { type: 'object' },
        returnDocument: { type: 'boolean' },
        includeNormalizedPreview: { type: 'boolean' },
      },
      required: ['document'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        patchApplied: { type: 'boolean' },
        schemaVersion: { type: 'string' },
        summary: { type: 'object' },
        findings: { type: 'array', items: { type: 'object' } },
        document: { type: 'object' },
        mapCoverage: { type: 'array', items: { type: 'object' } },
        normalizedAdjustments: { type: 'array', items: { type: 'object' } },
      },
      required: ['ok', 'patchApplied', 'schemaVersion', 'summary', 'findings'],
    },
    errorCodes: ['INVALID_REQUEST', 'PATCH_APPLY_FAILED', 'SCHEMA_ERROR', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
};
