import type { TemporalEvaluation } from '../page/evaluation-context';
import { blockTextComponent, buildSingleSourceBlock } from './component-building';
import {
  addQueryTablePagination,
  buildPagedJoin,
  packDefaultWidths,
  referencedDefinitions,
} from './component-selection';
import { COMPOSE_SCHEMA, MULTISLOT_BLOCK, RESULT_SECTION } from './contracts';
import { composeEnvelope, normalizeCompose } from './input-tolerance';
import { applyPageOperation } from './interaction-editing';
import { buildMultislotTable, slotCoverage } from './multislot-table';
import {
  clone,
  isSchemaValid,
  StructureError,
  validatePageDocument,
  type JsonRecord,
  type PageContractIssue,
} from './shared';

class ComponentValidationError extends StructureError {
  readonly validationIssues: readonly PageContractIssue[];

  constructor(issues: readonly PageContractIssue[]) {
    super('STRUCTURE_COMPONENT_INVALID');
    this.validationIssues = issues;
  }
}

export function incompleteInitial(source: JsonRecord, record: JsonRecord): boolean {
  const initial = source.source.initial ?? {};
  return record.totalCount === null || (initial.rows ?? []).length !== record.totalCount;
}

export function blockComponent(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  pattern = 'custom',
  options: {
    relations?: readonly JsonRecord[];
    evidence?: JsonRecord | null;
    evidenceRecords?: Record<string, JsonRecord | null | undefined>;
    adjustments?: JsonRecord[];
    blockPath?: string;
  } = {},
): JsonRecord {
  if (block.type === 'text') {
    return blockTextComponent(block);
  }
  if ('tableSlots' in block) {
    return buildMultislotTable(block, sources, options.evidenceRecords ?? {}, pattern);
  }
  return buildSingleSourceBlock(
    block,
    sources,
    pattern,
    options.relations ?? [],
    options.evidence,
    options.adjustments,
    options.blockPath,
  );
}

function validationDiagnostics(
  issues: readonly PageContractIssue[],
  blockId?: string,
): JsonRecord[] {
  return issues.map((issue): { blockId?: string | undefined; code: string; path: string; message: string; pathScope: string } => ({
    code: issue.type,
    path: issue.path,
    message: issue.message,
    pathScope: 'document',
    ...(blockId !== undefined ? { blockId } : {}),
  }));
}

function failedBlockOutcome(
  blockId: string,
  error: StructureError,
  sectionIndex: number,
  blockIndex: number,
): JsonRecord {
  const path = error.path.startsWith('/sections/')
    ? error.path
    : `/sections/${sectionIndex}/blocks/${blockIndex}${error.path}`;
  const issues: JsonRecord[] = [{ ...error.issue(), path, pathScope: 'input', blockId }];
  if (error instanceof ComponentValidationError) {
    issues.push(...validationDiagnostics(error.validationIssues, blockId));
  }
  return {
    id: blockId,
    status: 'failed',
    component: { id: `structure-missing-${blockId}`, type: 'text' },
    issues,
    adjustments: [],
  };
}

function failedCompose(
  code: string,
  path = '',
  operations: JsonRecord[] = [],
  validationIssues: readonly PageContractIssue[] = [],
): JsonRecord {
  return {
    status: 'failed',
    document: null,
    operations,
    issues: [{ code, path }, ...validationDiagnostics(validationIssues)],
  };
}

function structureIdsValid(sections: JsonRecord[]): boolean {
  const ids = sections.flatMap((sec): string[] => (sec.blocks as JsonRecord[]).map((b): string => b.id as string));
  const sectionIds = sections.map((sec): string => sec.id as string);
  const generated = new Set<string>([
    'page-header',
    ...sectionIds.map((id): string => `structure-scope-${id}`),
    ...ids.map((id): string => `structure-missing-${id}`),
  ]);
  return (
    ids.length === new Set(ids).size &&
    sectionIds.length === new Set(sectionIds).size &&
    !sectionIds.includes('header') &&
    !ids.some((id): boolean => generated.has(id)) &&
    ids.length <= 50
  );
}

function trialComponent(
  document: JsonRecord,
  target: JsonRecord,
  component: JsonRecord,
  sources: Record<string, JsonRecord>,
  combinations: Record<string, JsonRecord>,
  evaluation?: TemporalEvaluation,
): void {
  const trial = clone(document);
  for (const [key, value] of Object.entries(sources)) {
    if (!(key in combinations)) {
      trial.dataSources[key] = clone(value);
    }
  }
  for (const existing of [...(target.components as JsonRecord[]), component]) {
    const root: string | undefined = existing.data?.main;
    if (root && root in combinations) {
      Object.assign(trial.dataSources, referencedDefinitions(sources, root));
    }
  }
  trial.sections.push({
    ...clone(target),
    components: [...clone(target.components), clone(component)],
  });
  const issues = validatePageDocument(trial, evaluation);
  if (issues.length > 0) {
    throw new ComponentValidationError(issues);
  }
}

function composeBlock(
  document: JsonRecord,
  target: JsonRecord,
  section: JsonRecord,
  block: JsonRecord,
  si: number,
  bi: number,
  sources: Record<string, JsonRecord>,
  combinations: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
  evaluation: TemporalEvaluation | undefined,
  multislot: boolean,
  composeAdjustments: JsonRecord[],
): JsonRecord {
  const schema =
    multislot && 'tableSlots' in block ? MULTISLOT_BLOCK : RESULT_SECTION.properties.blocks.items;
  if (!isSchemaValid(schema, block)) {
    throw new StructureError('STRUCTURE_BLOCK_INVALID');
  }
  const record = block.source ? records[block.source] : undefined;
  const blockAdjustments: JsonRecord[] = [];
  const component = blockComponent(block, sources, section.pattern, {
    relations: record?.relations ?? [],
    evidence: record,
    evidenceRecords: records,
    adjustments: blockAdjustments,
    blockPath: `/sections/${si}/blocks/${bi}`,
  });
  trialComponent(document, target, component, sources, combinations, evaluation);
  target.components.push(component);
  if (
    (component.type === 'pieChart' || block.match) &&
    record &&
    incompleteInitial(sources[block.source], record)
  ) {
    delete sources[block.source].source.initial;
  }
  const adjustments = [
    ...blockAdjustments,
    ...('tableSlots' in block
      ? [{ code: 'TABLE_SLOT_ALIGNMENT_COVERAGE', slots: slotCoverage(block, sources, records) }]
      : []),
  ];
  composeAdjustments.push(...blockAdjustments);
  return {
    id: block.id,
    status: 'applied',
    component: { id: component.id, type: component.type },
    issues: [],
    adjustments,
  };
}

function composeSection(
  document: JsonRecord,
  section: JsonRecord,
  si: number,
  sources: Record<string, JsonRecord>,
  combinations: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
  evaluation: TemporalEvaluation | undefined,
  multislot: boolean,
  composeAdjustments: JsonRecord[],
): JsonRecord[] {
  const target: JsonRecord = { id: clone(section.id) };
  if ('title' in section) {
    target.title = clone(section.title);
  }
  target.container = section.container ?? 'panel';
  target.components = [];

  const outcomes: JsonRecord[] = [];
  const used: string[] = [];
  for (let bi = 0; bi < section.blocks.length; bi++) {
    const block = section.blocks[bi];
    try {
      outcomes.push(
        composeBlock(
          document,
          target,
          section,
          block,
          si,
          bi,
          sources,
          combinations,
          records,
          evaluation,
          multislot,
          composeAdjustments,
        ),
      );
      const last = target.components[target.components.length - 1];
      used.push(...(Object.values(last.data ?? {}) as string[]));
    } catch (error) {
      if (error instanceof StructureError) {
        outcomes.push(failedBlockOutcome(block.id, error, si, bi));
        target.components.push({
          id: `structure-missing-${block.id}`,
          type: 'text',
          layout: { span: 12 },
          props: { body: `未生成「${block.title ?? block.id}」：${error.code}。` },
        });
      } else {
        throw error;
      }
    }
  }
  for (const key of used) {
    Object.assign(document.dataSources, referencedDefinitions(sources, key));
  }
  packDefaultWidths(target.components, section.blocks, {
    layout: document.layout,
    adjustments: composeAdjustments,
    sectionIndex: si,
  });
  document.sections.push(target);
  return outcomes;
}

function composeSources(
  records: Record<string, JsonRecord | null | undefined>,
  combinations: Record<string, JsonRecord>,
): Record<string, JsonRecord> {
  const sources: Record<string, JsonRecord> = {};
  for (const [key, value] of Object.entries(records)) {
    if (value !== null && value !== undefined) {
      sources[key] = clone(value.source);
    }
  }
  for (const [key, spec] of Object.entries(combinations)) {
    sources[key] = buildPagedJoin(sources, spec);
  }
  return sources;
}

function applyComposeDateFilters(
  document: JsonRecord,
  dateFilters: JsonRecord[],
  evaluation: TemporalEvaluation | undefined,
): JsonRecord | null {
  let current = document;
  for (const op of dateFilters) {
    const { candidate } = applyPageOperation(clone(current), op);
    if (!candidate || validatePageDocument(candidate, evaluation).length > 0) {
      return null;
    }
    current = candidate;
  }
  return current;
}

export function composeCandidate(
  pageId: string,
  schemaVersion: string,
  rawRequest: unknown,
  records: Record<string, JsonRecord | null | undefined>,
  options: { evaluation?: TemporalEvaluation; composeSchema?: JsonRecord } = {},
): JsonRecord {
  const composeSchema = options.composeSchema ?? COMPOSE_SCHEMA;
  const multislot = composeSchema !== COMPOSE_SCHEMA;
  const { value: request, adjustments } = normalizeCompose(rawRequest, composeSchema);
  if (!isSchemaValid(composeEnvelope(composeSchema), request)) {
    return failedCompose('COMPOSE_REQUEST_INVALID');
  }
  if (!structureIdsValid(request.sections)) {
    return failedCompose('STRUCTURE_ID_CONFLICT');
  }
  const combinations: Record<string, JsonRecord> = request.pagedJoins ?? {};
  let sources: Record<string, JsonRecord>;
  try {
    sources = composeSources(records, combinations);
  } catch {
    return failedCompose('COMPOSE_REQUEST_INVALID', '/pagedJoins');
  }
  let document: JsonRecord = {
    id: pageId,
    schemaVersion,
    layout: request.layout ?? 'report',
    dataSources: {},
    sections: [
      {
        id: 'header',
        container: 'plain',
        components: [
          {
            id: 'page-header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: request.title },
          },
        ],
      },
    ],
  };
  const outcomes: JsonRecord[] = [];
  for (let si = 0; si < request.sections.length; si++) {
    outcomes.push(
      ...composeSection(
        document,
        request.sections[si],
        si,
        sources,
        combinations,
        records,
        options.evaluation,
        multislot,
        adjustments,
      ),
    );
  }
  const filtered = applyComposeDateFilters(document, request.dateFilters ?? [], options.evaluation);
  if (!filtered) {
    return failedCompose('COMPOSE_DATE_FILTER_INVALID', '/dateFilters', outcomes);
  }
  document = filtered;
  addQueryTablePagination(document);
  if (!outcomes.some((item): boolean => item.status === 'applied')) {
    return failedCompose('COMPOSE_RESULT_INVALID', '', outcomes);
  }
  const finalIssues = validatePageDocument(document, options.evaluation);
  if (finalIssues.length > 0) {
    return failedCompose('COMPOSE_RESULT_INVALID', '', outcomes, finalIssues);
  }
  return {
    status: outcomes.some((item): boolean => item.status === 'failed') ? 'partial' : 'changed',
    document,
    operations: outcomes,
    issues: [],
    adjustments,
    scopeAnnotations: {},
  };
}
