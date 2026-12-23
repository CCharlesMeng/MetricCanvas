/**
 * Page semantic linter entry point (`lintPageTables` retained for compatibility).
 *
 * Separates findings into two distinct layers so AI / maintainers never confuse
 * fixable JSON cross-node issues with external DQE / gateway prerequisites:
 *  - `warnings`: static cross-node configuration risks with `relatedPaths` and `fixOptions`
 *  - `runtimePreconditions`: external DQE / gateway requirements that JSON edits cannot satisfy
 */
import { lintCrossNodeRulesWithIndex } from './cross-node-rules';
import {
  createPageLintIndex,
  isRecord,
  type TableLintFinding,
  type TableLintReport,
  type TableLintSeverity,
} from './page-lint-index';
import { lintTableCapabilities } from './component-diagnostics/table-rules';

export type { TableLintFinding, TableLintReport, TableLintSeverity };

export function lintPage(document: unknown): TableLintReport {
  const warnings: TableLintFinding[] = [];
  const runtimePreconditions: TableLintFinding[] = [];
  const advisories: TableLintFinding[] = [];
  if (!isRecord(document)) {
    return { ok: true, warnings, runtimePreconditions };
  }

  const index = createPageLintIndex(document);
  lintTableCapabilities(index, warnings, runtimePreconditions);
  lintCrossNodeRulesWithIndex(index, warnings, advisories);

  return {
    ok: warnings.length === 0,
    warnings,
    runtimePreconditions,
    ...(advisories.length > 0 ? { advisories } : {}),
  };
}
