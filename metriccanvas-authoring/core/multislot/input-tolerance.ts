import { clone, isPlainObject, isSchemaValid, type JsonRecord } from './shared';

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
  styleProps: JsonRecord,
  blockPath: string,
  adjustments: JsonRecord[],
): void {
  if (!Array.isArray(columns) || !('columns' in styleProps)) {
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
  variant: JsonRecord,
  blockPath: string,
  adjustments: JsonRecord[],
): void {
  const presentation = block.presentation;
  if (isPlainObject(presentation) && 'presentation' in variant.properties) {
    const styles: JsonRecord[] = variant.properties.presentation.oneOf;
    const style = styles.find(
      (item): boolean => item.properties?.kind?.const === presentation.kind,
    );
    if (style) {
      for (const key of ['variant', 'density', 'horizontal', 'stacked'] as const) {
        if (key in style.properties) {
          applyOptionalRule(presentation, key, {
            rule: style.properties[key],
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

function normalizeBlock(
  bi: number,
  block: unknown,
  variants: JsonRecord[],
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
    if (key in variant.properties) {
      applyOptionalRule(block, key, {
        rule: variant.properties[key],
        path: blockPath,
        adjustments,
      });
    }
  }
  if (
    block.type === 'data' &&
    'component' in block &&
    block.component !== undefined &&
    !block.match
  ) {
    if (!isSchemaValid(variant.properties.component, block.component)) {
      block.component = 'table';
      adjustments.push({ code: 'COMPONENT_FALLBACK_TABLE', path: `${blockPath}/component` });
    }
  }
  normalizeBlockPresentation(block, variant, blockPath, adjustments);
}

function normalizeSection(
  si: number,
  section: unknown,
  sectionSchema: JsonRecord,
  variants: JsonRecord[],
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
  if (Array.isArray(section.blocks)) {
    for (let bi = 0; bi < section.blocks.length; bi++) {
      normalizeBlock(bi, section.blocks[bi], variants, path, adjustments);
    }
  }
}

export function normalizeCompose(
  request: unknown,
  schema: JsonRecord,
): { value: JsonRecord; adjustments: JsonRecord[] } {
  const value = clone(request) as JsonRecord;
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
  const variants: JsonRecord[] = sectionSchema.properties.blocks.items.oneOf;
  if (Array.isArray(value.sections)) {
    for (let si = 0; si < value.sections.length; si++) {
      normalizeSection(si, value.sections[si], sectionSchema, variants, adjustments);
    }
  }
  return { value, adjustments };
}

export function composeEnvelope(schema: JsonRecord): JsonRecord {
  const value = clone(schema);
  value.properties.sections.items.properties.blocks.items = {
    type: 'object',
    properties: { id: clone(schema.properties.sections.items.properties.id) },
    required: ['id'],
  };
  return value;
}

export function normalizeEdit(
  request: unknown,
  composeSchema: JsonRecord,
): { value: JsonRecord; adjustments: JsonRecord[] } {
  const value = clone(request) as JsonRecord;
  const adjustments: JsonRecord[] = [];
  if (!isPlainObject(value) || !Array.isArray(value.operations)) {
    return { value, adjustments };
  }
  for (let index = 0; index < value.operations.length; index++) {
    const op = value.operations[index];
    if (
      !isPlainObject(op) ||
      (op.type !== 'add_result_component' && op.type !== 'add_source_component') ||
      !isPlainObject(op.block)
    ) {
      continue;
    }
    const { value: normalized, adjustments: changes } = normalizeCompose(
      { sections: [{ pattern: 'custom', blocks: [op.block] }] },
      composeSchema,
    );
    op.block = normalized.sections[0].blocks[0];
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
