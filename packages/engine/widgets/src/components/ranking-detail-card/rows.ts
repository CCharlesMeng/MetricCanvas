import {
  formatFieldValue,
  formatRowChangeValue,
  formatRowFieldValue,
  rowFieldRawValue,
} from '../../shared/formatting/field-presentation';
import type { DisplayDictionaries } from '../../shared/formatting/display-dictionary';
import { ownEntry } from '@metriccanvas/page/internal';
import type {
  DetailRecord,
  RankingDetailCardProps,
  RecordListFieldDefinition,
  Row,
} from '@metriccanvas/page/internal';
import type { MainDataSlots, ResolvedField } from '../../shared/component-data';
import { resolveField, slotRows } from '../../shared/component-data';
import { valuePolarity, type ValuePolarity } from '../../shared/formatting/value-format';

export interface RankingDetailChange {
  text: string;
  polarity: ValuePolarity;
}

export interface RankingDetailRow {
  rank: number;
  name: string;
  value: string;
  badges: string[];
  change?: RankingDetailChange;
  description?: string;
  semanticDescription?: string;
  details?: {
    defaultExpanded: boolean;
    items: RankingDetailNestedItem[];
  };
}

export interface RankingDetailNestedItem {
  title: string;
  value?: string;
  description?: string;
}

type RecordListDetailsProps = NonNullable<RankingDetailCardProps['details']>;

/** 主数据槽顺序即排行顺序；本函数只映射展示字段，不排序也不截断。 */
export function buildRankingDetailRows(
  data: MainDataSlots,
  props: RankingDetailCardProps,
): RankingDetailRow[] {
  const name = resolveField(props.nameField, data);
  const value = resolveField(props.valueField, data);
  const change = props.changeField ? resolveField(props.changeField, data) : undefined;
  const badges = (props.badgeFields ?? [])
    .slice(0, 2)
    .map((binding): ResolvedField => resolveField(binding, data));
  const description = props.descriptionField
    ? resolveField(props.descriptionField, data)
    : undefined;
  const semanticDescription = props.semanticDescriptionField
    ? resolveField(props.semanticDescriptionField, data)
    : undefined;
  const details = props.details ? resolveField(props.details.field, data) : undefined;

  const dictionaries = data.main.displayDictionaries;
  return slotRows(data.main).map((row, index): RankingDetailRow => ({
    rank: index + 1,
    name: formatRowFieldValue(row, name, { displayDictionaries: dictionaries }),
    value: formatRowFieldValue(row, value, { displayDictionaries: dictionaries }),
    badges: badges.flatMap((field): string[] => badgeText(row, field, dictionaries)),
    ...(change
      ? {
          change: {
            text: formatRowChangeValue(row, change, false, undefined, dictionaries),
            polarity: valuePolarity(ownEntry(row, change.field)),
          },
        }
      : {}),
    ...(description != null && hasDisplayValue(rowFieldRawValue(row, description.field))
      ? {
          description: formatRowFieldValue(row, description, { displayDictionaries: dictionaries }),
        }
      : {}),
    ...(semanticDescription ? buildSemanticDescription(row, semanticDescription) : {}),
    ...(props.details && details ? buildNestedDetails(row, details, props.details) : {}),
  }));
}

function buildSemanticDescription(
  row: Row,
  resolved: ResolvedField,
): Pick<RankingDetailRow, 'semanticDescription'> {
  const value = ownEntry(row, resolved.field);
  if (typeof value !== 'string' || value.trim().length === 0) {
    return {};
  }
  return { semanticDescription: value };
}

function buildNestedDetails(
  row: Row,
  resolved: ResolvedField,
  props: RecordListDetailsProps,
): Pick<RankingDetailRow, 'details'> {
  const value = ownEntry(row, resolved.field);
  if (!Array.isArray(value) || value.length === 0) {
    return {};
  }
  const definition = resolved.definition?.type === 'recordList' ? resolved.definition : undefined;
  const items = value.map((item): RankingDetailNestedItem => nestedItem(item, definition, props));
  return {
    details: {
      defaultExpanded: props.defaultExpanded ?? false,
      items,
    },
  };
}

function nestedItem(
  item: DetailRecord,
  definition: RecordListFieldDefinition | undefined,
  props: RecordListDetailsProps,
): RankingDetailNestedItem {
  const slots = { main: { fields: definition?.items.fields ?? {} } };
  const title = formatFieldValue(ownEntry(item, props.titleField), resolveField(props.titleField, slots));
  const valueField = props.valueField;
  const descriptionField = props.descriptionField;
  return {
    title,
    ...(valueField
      ? {
          value: formatFieldValue(
            ownEntry(item, valueField.field),
            resolveField(
              { data: 'main', field: valueField.field, format: valueField.format },
              slots,
            ),
          ),
        }
      : {}),
    ...(descriptionField && hasDisplayValue(ownEntry(item, descriptionField))
      ? {
          description: formatFieldValue(
            ownEntry(item, descriptionField),
            resolveField(descriptionField, slots),
          ),
        }
      : {}),
  };
}

function badgeText(
  row: Row,
  field: ResolvedField,
  displayDictionaries?: DisplayDictionaries,
): string[] {
  return hasDisplayValue(rowFieldRawValue(row, field.field))
    ? [formatRowFieldValue(row, field, { displayDictionaries })]
    : [];
}

function hasDisplayValue(value: unknown): boolean {
  return value !== null && value !== undefined && String(value).trim().length > 0;
}
