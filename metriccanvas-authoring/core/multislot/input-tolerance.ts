import type { BLOCK_SCHEMA, COMPOSE_SCHEMA, SECTION_SCHEMA } from './contracts';
import { clone, isList, isPlainObject, isSchemaValid, type JsonRecord } from './shared';

type BlockSchema = (typeof BLOCK_SCHEMA.oneOf)[number];
type StyleSchema = NonNullable<BlockSchema['properties']['presentation']>['oneOf'][number];

function applyOptionalRule(
  target: JsonRecord,
  key: string,
  {
    rule,
    path,
    adjustments,
    defaultValue,
  }: { rule: JsonRecord; path: string; adjustments: JsonRecord[]; defaultValue?: unknown },
): void {
  if (key in target && !isSchemaValid(rule, target[key])) {
    delete target[key];
    if (defaultValue !== undefined) {
      target[key] = defaultValue;
    }
    adjustments.push({ code: 'PRESENTATION_DEFAULTED', path: `${path}/${key}` });
  }
}

function normalizePresentationColumns(
  columns: unknown,
  styleProps: StyleSchema['properties'],
  blockPath: string,
  adjustments: JsonRecord[],
): void {
  if (!isList(columns) || styleProps.columns === undefined) {
    return;
  }
  const colProps = styleProps.columns.items.properties;
  for (let ci = 0; ci < columns.length; ci++) {
    const col = columns[ci];
    if (!isPlainObject(col)) {
      continue;
    }
    const colPath = `${blockPath}/presentation/columns/${ci}`;
    applyOptionalRule(col, 'align', { rule: colProps.align, path: colPath, adjustments });
    applyOptionalRule(col, 'visual', { rule: colProps.visual, path: colPath, adjustments });
  }
}

function normalizeBlockPresentation(
  block: JsonRecord,
  variant: BlockSchema,
  blockPath: string,
  adjustments: JsonRecord[],
): void {
  const presentation = block.presentation;
  if (isPlainObject(presentation) && variant.properties.presentation !== undefined) {
    const styles = variant.properties.presentation.oneOf;
    const style = styles.find(
      (item): boolean => item.properties?.kind?.const === presentation.kind,
    );
    if (style !== undefined) {
      for (const key of ['variant', 'density', 'horizontal', 'stacked'] as const) {
        const rule = style.properties[key];
        if (rule !== undefined) {
          applyOptionalRule(presentation, key, {
            rule,
            path: `${blockPath}/presentation`,
            adjustments,
          });
        }
      }
      normalizePresentationColumns(presentation.columns, style.properties, blockPath, adjustments);
    }
  }
  if ('presentation' in block && block.presentation === null) {
    delete block.presentation;
    adjustments.push({ code: 'OPTIONAL_NULL_OMITTED', path: `${blockPath}/presentation` });
  }
}

function hasFallbackableComponent(block: JsonRecord): boolean {
  if (block.type !== 'data' || Boolean(block.match)) {
    return false;
  }
  return 'component' in block && block.component !== undefined;
}

function normalizeBlock(
  bi: number,
  block: unknown,
  variants: BlockSchema[],
  sectionPath: string,
  adjustments: JsonRecord[],
): void {
  if (!isPlainObject(block)) {
    return;
  }
  const blockPath = `${sectionPath}/blocks/${bi}`;
  const variant = variants.find((item): boolean => item.properties?.type?.const === block.type);
  if (!variant) {
    return;
  }
  for (const key of ['width', 'purpose', 'bodyFormat', 'variant'] as const) {
    const rule = variant.properties[key];
    if (rule !== undefined) {
      applyOptionalRule(block, key, {
        rule,
        path: blockPath,
        adjustments,
      });
    }
  }
  if (
    hasFallbackableComponent(block) &&
    variant.properties.component !== undefined &&
    !isSchemaValid(variant.properties.component, block.component)
  ) {
    block.component = 'table';
    adjustments.push({ code: 'COMPONENT_FALLBACK_TABLE', path: `${blockPath}/component` });
  }
  normalizeBlockPresentation(block, variant, blockPath, adjustments);
}

function normalizeSection(
  si: number,
  section: unknown,
  sectionSchema: typeof SECTION_SCHEMA,
  variants: BlockSchema[],
  adjustments: JsonRecord[],
): void {
  if (!isPlainObject(section)) {
    return;
  }
  const path = `/sections/${si}`;
  if (!('pattern' in section)) {
    section.pattern = 'custom';
    adjustments.push({ code: 'PRESENTATION_DEFAULTED', path: `${path}/pattern` });
  }
  applyOptionalRule(section, 'pattern', {
    rule: sectionSchema.properties.pattern,
    path,
    adjustments,
    defaultValue: 'custom',
  });
  applyOptionalRule(section, 'container', {
    rule: sectionSchema.properties.container,
    path,
    adjustments,
    defaultValue: 'panel',
  });
  for (const key of ['title', 'businessQuestion', 'businessObject', 'distinctFrom'] as const) {
    if (key in section && section[key] === null) {
      delete section[key];
      adjustments.push({ code: 'OPTIONAL_NULL_OMITTED', path: `${path}/${key}` });
    }
  }
  if (isList(section.blocks)) {
    for (let bi = 0; bi < section.blocks.length; bi++) {
      normalizeBlock(bi, section.blocks[bi], variants, path, adjustments);
    }
  }
}

export function normalizeCompose(
  request: unknown,
  schema: typeof COMPOSE_SCHEMA,
): { value: unknown; adjustments: JsonRecord[] } {
  const value = clone(request);
  const adjustments: JsonRecord[] = [];
  if (!isPlainObject(value)) {
    return { value, adjustments };
  }
  applyOptionalRule(value, 'layout', {
    rule: schema.properties.layout,
    path: '',
    adjustments,
    defaultValue: 'report',
  });
  const sectionSchema = schema.properties.sections.items;
  const variants: BlockSchema[] = sectionSchema.properties.blocks.items.oneOf;
  if (isList(value.sections)) {
    for (let si = 0; si < value.sections.length; si++) {
      normalizeSection(si, value.sections[si], sectionSchema, variants, adjustments);
    }
  }
  return { value, adjustments };
}

export function composeEnvelope(schema: typeof COMPOSE_SCHEMA): JsonRecord {
  const value = clone(schema);
  const blocks: JsonRecord = value.properties.sections.items.properties.blocks;
  blocks.items = {
    type: 'object',
    properties: { id: clone(schema.properties.sections.items.properties.id) },
    required: ['id'],
  };
  return value;
}

function isAddBlockOperation(op: unknown): op is JsonRecord & { block: JsonRecord } {
  if (!isPlainObject(op)) {
    return false;
  }
  if (op.type !== 'add_result_component' && op.type !== 'add_source_component') {
    return false;
  }
  return isPlainObject(op.block);
}

export function normalizeEdit(
  request: unknown,
  composeSchema: typeof COMPOSE_SCHEMA,
): { value: unknown; adjustments: JsonRecord[] } {
  const value = clone(request);
  const adjustments: JsonRecord[] = [];
  if (!isPlainObject(value) || !isList(value.operations)) {
    return { value, adjustments };
  }
  for (let index = 0; index < value.operations.length; index++) {
    const op = value.operations[index];
    if (!isAddBlockOperation(op)) {
      continue;
    }
    const changes: JsonRecord[] = [];
    const variants = composeSchema.properties.sections.items.properties.blocks.items.oneOf;
    normalizeBlock(0, op.block, variants, '/sections/0', changes);
    if (!('purpose' in op.block)) {
      op.block.purpose = 'reconciliation';
      changes.push({ code: 'PRESENTATION_DEFAULTED', path: '/sections/0/blocks/0/purpose' });
    }
    for (const change of changes) {
      change.path = String(change.path).replace(
        '/sections/0/blocks/0',
        `/operations/${index}/block`,
      );
      adjustments.push(change);
    }
  }
  return { value, adjustments };
}
