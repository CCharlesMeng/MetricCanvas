import { walkPageComponents } from '../../../packages/page/src/components/component-walk';
import { tableAlignedSlots, tablePinnedSlots } from '../../../packages/page/src/table/table-pinned';
import type { Page } from '../../../packages/page/src/index';
import {
  issue,
  ownValue,
  type BoundRecord,
  type Json,
  type AnalysisIssue,
  type AnalysisReport,
} from './analysis-types';

export function consumerRowKeys(document: Page, sourceId: string): string[] {
  const keys = new Set<string>();
  walkPageComponents(document, (component): void => {
    if (
      component.type === 'table' &&
      tableAlignedSlots(component).some(([, id]): boolean => id === sourceId) &&
      typeof component.props?.rowKey === 'string'
    ) {
      keys.add(component.props.rowKey);
    }
  });
  return [...keys];
}

export function pinnedConsumerIssues(
  document: Page,
  sourceId: string,
  record: BoundRecord,
): AnalysisIssue[] {
  const locations: string[] = [];
  walkPageComponents(document, (component, path): void => {
    if (
      component.type === 'table' &&
      tablePinnedSlots(component.props).some((slot): boolean => component.data?.[slot] === sourceId)
    ) {
      locations.push(`${path}/props/pinnedTop`);
    }
  });
  if (!locations.length) {
    return [];
  }
  const complete =
    Array.isArray(record.rows) &&
    record.rows.length <= 1 &&
    record.totalCount === record.rows.length;
  return complete
    ? []
    : locations.map((path): AnalysisIssue =>
        issue(
          'REBIND_PINNED_EVIDENCE_INVALID',
          path,
          'An independent pinned source requires explicit complete zero/one-row evidence; it does not inherit the main rowKey',
        ),
      );
}

export function nestedConsumerIssues(document: Page, sourceId: string): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  walkPageComponents(document, (component, path): void => {
    if (
      component.type === 'table' &&
      component.props.rowExpansion?.data.type === 'query' &&
      component.props.rowExpansion.data.source === sourceId
    ) {
      issues.push(
        issue(
          'REBIND_CONTEXT_UNSUPPORTED',
          `${path}/props/rowExpansion/data`,
          'A row-expansion source needs per-parent context evidence; one ordinary record cannot attest every parent',
        ),
      );
    }
  });
  return issues;
}

export function rowKeyIssues(
  document: Page,
  sourceId: string,
  record: BoundRecord,
  fieldMap: Record<string, string>,
): AnalysisIssue[] {
  const fields = consumerRowKeys(document, sourceId);
  if (!fields.length) {
    return [];
  }
  if (!Array.isArray(record.rows) || record.totalCount !== record.rows.length) {
    return [
      issue(
        'REBIND_ROW_KEY_UNPROVEN',
        '/resultRef',
        'Row identity needs complete supplied result evidence; unknown/partial counts do not prove uniqueness',
      ),
    ];
  }
  const issues: AnalysisIssue[] = [];
  for (const field of fields) {
    issues.push(...oneRowKeyIssues(field, record, fieldMap, record.rows));
  }
  return issues;
}

function oneRowKeyIssues(
  field: string,
  record: BoundRecord,
  fieldMap: Record<string, string>,
  rows: Json[],
): AnalysisIssue[] {
  const definition = ownValue(record.source.fields, fieldMap[field]);
  if (!definition) {
    return [
      issue(
        'REBIND_ROW_KEY_UNPROVEN',
        '/fieldMap',
        'The rowKey must map to an explicit result field',
      ),
    ];
  }
  const key = typeof definition.queryField === 'string' ? definition.queryField : fieldMap[field];
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const value = ownValue(row, key);
    const encoded = JSON.stringify(value);
    if (!validRowKey(value)) {
      return [
        issue(
          'REBIND_ROW_KEY_INVALID',
          `/resultRecords/${record.resultRef}/rows/${i}`,
          'The preserved rowKey has a missing or invalid scalar result value',
        ),
      ];
    }
    if (seen.has(encoded)) {
      return [
        issue(
          'REBIND_ROW_KEY_DUPLICATE',
          `/resultRecords/${record.resultRef}/rows/${i}`,
          'The replacement result duplicates a preserved rowKey',
        ),
      ];
    }
    seen.add(encoded);
  }
  return [];
}

function validRowKey(value: unknown): boolean {
  return typeof value === 'string'
    ? value.length > 0
    : typeof value === 'number' && Number.isFinite(value);
}

/** Every consumer is checked, including consumers outside a selected reading scope. */
export function mappedConsumerIssues(
  report: AnalysisReport,
  sourceId: string,
  resultRef: string,
  fieldMap: Record<string, string>,
): AnalysisIssue[] {
  const uses = report.uses.filter(
    (use): use is typeof use & { field: string } => use.source === sourceId && Boolean(use.field),
  );
  return uses
    .filter(
      (use): boolean =>
        !report.links.some(
          (link): boolean =>
            link.useId === use.useId &&
            link.resultRef === resultRef &&
            link.outputField === fieldMap[use.field],
        ),
    )
    .map((use): AnalysisIssue =>
      issue(
        'REBIND_CONSUMER_UNMAPPED',
        use.path,
        'A shared data use has no exact requirement/request/result/output-field association',
      ),
    );
}
