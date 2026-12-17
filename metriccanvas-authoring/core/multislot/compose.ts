import type { Edit } from './edit-types';
import type {
  Block,
  CandidateResult,
  Component,
  DataSource,
  DraftPage,
  OperationOutcome,
  PagedJoin,
  PendingSection,
  Records,
  ResultRecord,
  Section,
  Sources,
  TableBlock,
} from './model';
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
  ownValue,
  writeEntry,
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

export function incompleteInitial(source: DataSource, record: ResultRecord): boolean {
  const initial = source.source.type === 'query' ? source.source.initial : undefined;
  return record.totalCount === null || (initial?.rows ?? []).length !== record.totalCount;
}

export function blockComponent(
  block: Block,
  sources: Sources,
  pattern = 'custom',
  options: {
    relations?: readonly JsonRecord[];
    evidence?: ResultRecord | null;
    evidenceRecords?: Records;
    adjustments?: JsonRecord[];
    blockPath?: string;
  } = {},
): Component {
  if (block.type === 'text') {
    return blockTextComponent(block);
  }
  if ('tableSlots' in block) {
    return buildMultislotTable(block, sources, options.evidenceRecords ?? {}, pattern);
  }
  return buildSingleSourceBlock(block, sources, pattern, {
    relations: options.relations ?? [],
    evidence: options.evidence,
    adjustments: options.adjustments,
    blockPath: options.blockPath,
  });
}

function validationDiagnostics(
  issues: readonly PageContractIssue[],
  blockId?: string,
): JsonRecord[] {
  return issues.map(
    (
      issue,
    ): {
      blockId?: string;
      code: string;
      path: string;
      message: string;
      pathScope: string;
    } => ({
      code: issue.type,
      path: issue.path,
      message: issue.message,
      pathScope: 'document',
      ...(blockId !== undefined ? { blockId } : {}),
    }),
  );
}

function failedBlockOutcome(
  blockId: string,
  error: StructureError,
  sectionIndex: number,
  blockIndex: number,
): OperationOutcome {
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
  operations: OperationOutcome[] = [],
  validationIssues: readonly PageContractIssue[] = [],
): CandidateResult {
  return {
    status: 'failed',
    document: null,
    operations,
    issues: [{ code, path }, ...validationDiagnostics(validationIssues)],
  };
}

function structureIdsValid(sections: PendingSection[]): boolean {
  const ids = sections.flatMap((sec): string[] => sec.blocks.map((b): string => b.id));
  const sectionIds = sections.map((sec): string => sec.id);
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

interface CompositionContext {
  sources: Sources;
  combinations: Record<string, PagedJoin>;
  records: Records;
  evaluation: unknown;
  multislot: boolean;
  composeAdjustments: JsonRecord[];
}

function trialComponent(
  document: DraftPage,
  target: Section,
  component: Component,
  { sources, combinations, evaluation }: CompositionContext,
): void {
  const trial = clone(document);
  for (const [key, value] of Object.entries(sources)) {
    if (!Object.hasOwn(combinations, key)) {
      writeEntry(trial.dataSources, key, clone(value));
    }
  }
  for (const existing of [...target.components, component]) {
    const root: string | undefined = existing.data?.main;
    if (root !== undefined && root.length > 0 && Object.hasOwn(combinations, root)) {
      trial.dataSources = { ...trial.dataSources, ...referencedDefinitions(sources, root) };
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

function isTableBlock(block: Block): block is TableBlock {
  return 'tableSlots' in block;
}

function validBlock(schema: object, value: unknown): value is Block {
  return isSchemaValid(schema, value);
}

function dropIncompleteInitialIfNeeded(
  block: Block,
  component: Component,
  sources: Sources,
  record?: ResultRecord | null,
): void {
  if (block.type !== 'data' || record == null) {
    return;
  }
  const needsComplete = component.type === 'pieChart' || block.match !== undefined;
  if (!needsComplete || !incompleteInitial(sources[block.source], record)) {
    return;
  }
  const raw = sources[block.source].source;
  if (raw.type === 'query') {
    delete raw.initial;
  }
}

function composeBlock(
  document: DraftPage,
  target: Section,
  {
    section,
    block,
    si,
    bi,
  }: { section: PendingSection; block: PendingSection['blocks'][number]; si: number; bi: number },
  context: CompositionContext,
): OperationOutcome {
  const { sources, records, multislot, composeAdjustments } = context;
  const schema =
    multislot && 'tableSlots' in block ? MULTISLOT_BLOCK : RESULT_SECTION.properties.blocks.items;
  if (!validBlock(schema, block)) {
    throw new StructureError('STRUCTURE_BLOCK_INVALID');
  }
  const record = block.type === 'data' ? ownValue(records, block.source) : undefined;
  const blockAdjustments: JsonRecord[] = [];
  const component = blockComponent(block, sources, section.pattern, {
    relations: record?.relations ?? [],
    evidence: record,
    evidenceRecords: records,
    adjustments: blockAdjustments,
    blockPath: `/sections/${si}/blocks/${bi}`,
  });
  trialComponent(document, target, component, context);
  target.components.push(component);
  dropIncompleteInitialIfNeeded(block, component, sources, record);
  const adjustments = [
    ...blockAdjustments,
    ...(isTableBlock(block)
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
  document: DraftPage,
  section: PendingSection,
  si: number,
  context: CompositionContext,
): OperationOutcome[] {
  const { sources, composeAdjustments } = context;
  const target: Section = {
    id: clone(section.id),
    ...('title' in section ? { title: clone(section.title) } : {}),
    container: section.container ?? 'panel',
    components: [],
  };

  const outcomes: OperationOutcome[] = [];
  const used: string[] = [];
  for (let bi = 0; bi < section.blocks.length; bi++) {
    const block = section.blocks[bi];
    try {
      outcomes.push(composeBlock(document, target, { section, block, si, bi }, context));
      const last = target.components[target.components.length - 1];
      used.push(...Object.values(last.data ?? {}));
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
    document.dataSources = { ...document.dataSources, ...referencedDefinitions(sources, key) };
  }
  packDefaultWidths(target.components, section.blocks, {
    layout: document.layout,
    adjustments: composeAdjustments,
    sectionIndex: si,
  });
  document.sections.push(target);
  return outcomes;
}

function composeSources(records: Records, combinations: Record<string, PagedJoin>): Sources {
  const sources: Sources = {};
  for (const [key, value] of Object.entries(records)) {
    if (value !== null && value !== undefined) {
      writeEntry<DataSource>(sources, key, clone(value.source));
    }
  }
  for (const [key, spec] of Object.entries(combinations)) {
    writeEntry(sources, key, buildPagedJoin(sources, spec));
  }
  return sources;
}

function applyComposeDateFilters(
  document: DraftPage,
  dateFilters: Edit<'add_date_filter'>[],
  evaluation: unknown,
): DraftPage | null {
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

interface ComposeRequest {
  title: string;
  layout?: string;
  sections: PendingSection[];
  dateFilters?: Edit<'add_date_filter'>[];
  pagedJoins?: Record<string, PagedJoin>;
}

function validComposeRequest(
  schema: typeof COMPOSE_SCHEMA,
  value: unknown,
): value is ComposeRequest {
  return isSchemaValid(composeEnvelope(schema), value);
}

export function composeCandidate(
  pageId: string,
  schemaVersion: string,
  rawRequest: unknown,
  records: Records,
  options: { evaluation?: unknown; composeSchema?: typeof COMPOSE_SCHEMA } = {},
): CandidateResult {
  const composeSchema = options.composeSchema ?? COMPOSE_SCHEMA;
  const multislot = composeSchema !== COMPOSE_SCHEMA;
  const { value: request, adjustments } = normalizeCompose(rawRequest, composeSchema);
  if (!validComposeRequest(composeSchema, request)) {
    return failedCompose('COMPOSE_REQUEST_INVALID');
  }
  if (!structureIdsValid(request.sections)) {
    return failedCompose('STRUCTURE_ID_CONFLICT');
  }
  const combinations: Record<string, PagedJoin> = request.pagedJoins ?? {};
  let sources: Sources;
  try {
    sources = composeSources(records, combinations);
  } catch {
    return failedCompose('COMPOSE_REQUEST_INVALID', '/pagedJoins');
  }
  let document: DraftPage = {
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
  const outcomes: OperationOutcome[] = [];
  const context: CompositionContext = {
    sources,
    combinations,
    records,
    evaluation: options.evaluation,
    multislot,
    composeAdjustments: adjustments,
  };
  for (let si = 0; si < request.sections.length; si++) {
    outcomes.push(...composeSection(document, request.sections[si], si, context));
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
